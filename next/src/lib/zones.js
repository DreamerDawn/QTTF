import { statusLabel, statusVariant } from './format.js';

export const ZONE_TONES = {
  qualify: {
    label: '晋级 / 校运区',
    className: 'qualify',
    swatch: 'qualify',
  },
  playoff: {
    label: '附加赛区',
    className: 'playoff',
    swatch: 'playoff',
  },
  relegation: {
    label: '降级区',
    className: 'relegation',
    swatch: 'relegation',
  },
};

/** 唯一的名次 → 区域匹配入口。 */
export function zoneForRank(zones, rank) {
  if (!Array.isArray(zones) || !Number.isFinite(Number(rank))) return null;
  return (
    zones.find((zone) => Number(rank) >= Number(zone.from) && Number(rank) <= Number(zone.to)) ||
    null
  );
}

export function zoneClassName(zone) {
  if (!zone) return '';
  return ZONE_TONES[zone.tone]?.className || 'qualify';
}

export function zoneBannerClass(zone) {
  if (!zone) return '';
  return `zone-banner zone-banner--${zoneClassName(zone)}`;
}

export function zoneRowClass(zone) {
  if (!zone) return '';
  return `zone-row--${zoneClassName(zone)}`;
}

/**
 * 按名次顺序插入区域顶栏。只有区域发生变化时才插入，避免每行重复。
 *
 * @param {Array<Record<string, unknown>>} rows
 * @param {Array<Record<string, unknown>>} zones
 * @param {{zoneForRow?: (row: any) => any}} [options]
 *   `zoneForRow` 可覆盖默认的「按 row.rank 匹配区域」，
 *   用于联赛里友班选手不占校运名额、需要按本班内部名次判定的场景。
 */
export function buildZoneAwareRows(rows, zones, options = {}) {
  const { zoneForRow } = options;
  const output = [];
  let previousZoneId = null;
  for (const row of rows) {
    const zone = zoneForRow ? zoneForRow(row) : zoneForRank(zones, row.rank);
    const zoneId = zone?.id || null;
    if (zone && zoneId !== previousZoneId) {
      output.push({ kind: 'zone', zone });
    }
    output.push({
      kind: 'row',
      row,
      zone,
      rowClass: zoneRowClass(zone),
      statusLabel: statusLabel(row.status),
      statusVariant: statusVariant(row.status),
    });
    // 只有出现区域时才更新"上一区域"：友班选手夹在同一区域的多人之间时，
    // 不会把区域标题重复插入两次。
    if (zone) previousZoneId = zoneId;
  }
  return output;
}

export function zoneLegend(zones) {
  return (zones || []).map((zone) => ({
    ...zone,
    toneMeta: ZONE_TONES[zone.tone] || ZONE_TONES.qualify,
  }));
}

/**
 * 联赛区域判定。
 *
 * 友班选手不参与校运（附加赛）资格争夺，因此：
 * - 校运类区域（qualify / playoff）按「本班内部名次」判定，名额顺延给后面的本班选手；
 * - 降级区仍按绝对名次，友班选手照常参与。
 */
export function createLeagueZoneResolver(rows, zones, friendClass = []) {
  const friends = new Set(friendClass);
  const eligibleRank = new Map();

  [...rows]
    .sort((a, b) => (a.rank || 0) - (b.rank || 0))
    .forEach((row) => {
      if (friends.has(row.team)) return;
      eligibleRank.set(row.team, eligibleRank.size + 1);
    });

  return {
    /** 本班选手的内部名次（1 起）；友班选手不在表内。 */
    eligibleRank,
    isFriend: (name) => friends.has(name),
    zoneForRow(row) {
      return (zones || []).find((zone) => {
        if (zone.tone === 'relegation') {
          return Number(row.rank) >= Number(zone.from) && Number(row.rank) <= Number(zone.to);
        }
        if (friends.has(row.team)) return false;
        const rank = eligibleRank.get(row.team);
        return rank !== undefined && rank >= Number(zone.from) && rank <= Number(zone.to);
      }) || null;
    },
  };
}

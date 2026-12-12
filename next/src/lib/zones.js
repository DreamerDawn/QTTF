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
 * 有两类选手不参与校运（附加赛）名额争夺，且各自表现不同：
 * - `friendClass`（友班选手）：不占名额，也不标任何资格区域；
 * - `specialQualification`（如女子选手已单独获得资格）：不占名额，
 *   但保留一个专属区域标签，例如「女子校运区」。
 *
 * 两者都会让「本班内部名次」跳过自己，校运名额顺延给后面的本班选手；
 * 降级区仍按绝对名次判定。
 *
 * 区域重叠时的处理（一个选手可能同时命中多个区域）：
 * 每行只显示一个「主区域」色带，优先级为
 *   专属资格 > 降级区 > 校运区 > 附加赛区，
 * 其余命中的区域通过 `extraZones()` 返回，以行内小角标补充显示。
 *
 * @param {Array<object>} rows 已排好序的积分榜行（含 rank）
 * @param {Array<object>} zones 联赛区域定义
 * @param {{friendClass?: string[], specialQualification?: Array<{name:string, zone:string, tone?:string}>}} [options]
 */
export function createLeagueZoneResolver(rows, zones, options = {}) {
  const friendClass = options.friendClass || [];
  const specials = options.specialQualification || [];
  const friends = new Set(friendClass);
  const specialByName = new Map(specials.map((item) => [item.name, item]));
  const isExempt = (name) => friends.has(name) || specialByName.has(name);

  // 本班内部名次：友班与已单独获得资格的选手都不占名额
  const eligibleRank = new Map();
  [...rows]
    .sort((a, b) => (a.rank || 0) - (b.rank || 0))
    .forEach((row) => {
      if (isExempt(row.team)) return;
      eligibleRank.set(row.team, eligibleRank.size + 1);
    });

  const specialZoneOf = (row) => {
    const spec = specialByName.get(row.team);
    if (!spec) return null;
    const base = (zones || []).find((zone) => zone.tone === (spec.tone || 'qualify'));
    return {
      id: `special-${row.team}`,
      name: spec.zone,
      tone: spec.tone || base?.tone || 'qualify',
      order: base?.order,
      special: true,
    };
  };

  const relegationZoneOf = (row) => (zones || []).find((zone) => zone.tone === 'relegation'
    && Number(row.rank) >= Number(zone.from) && Number(row.rank) <= Number(zone.to)) || null;

  const rankZoneOf = (row) => {
    const rank = eligibleRank.get(row.team);
    if (rank === undefined) return null;
    return (zones || []).find((zone) => zone.tone !== 'relegation'
      && rank >= Number(zone.from) && rank <= Number(zone.to)) || null;
  };

  const primaryZoneOf = (row) => {
    const special = specialZoneOf(row);
    if (special) return special;
    const relegation = relegationZoneOf(row);
    if (relegation) return relegation;
    if (friends.has(row.team)) return null;
    return rankZoneOf(row);
  };

  return {
    /** 本班选手的内部名次（1 起）；友班与专属资格选手不在表内。 */
    eligibleRank,
    isFriend: (name) => friends.has(name),
    isExempt,
    specialOf: (name) => specialByName.get(name) || null,
    zoneForRow: primaryZoneOf,
    /** 主区域之外额外命中的区域（用于行内角标）。 */
    extraZones(row) {
      const primary = primaryZoneOf(row);
      const extras = [];
      const relegation = relegationZoneOf(row);
      if (relegation && primary?.id !== relegation.id) extras.push(relegation);
      return extras;
    },
  };
}

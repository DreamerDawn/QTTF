import { openMatchDialog } from '../components/match-dialog.js';

/**
 * 比赛详情深链：`<赛事页>#match=<比赛 id>`。
 *
 * 首页卡片直接带 hash 跳到赛事页，落地后自动打开该场详情；
 * 页面内打开详情时也会把 hash 写回地址栏，便于复制分享。
 */
export function matchHash(matchId) {
  return `#match=${encodeURIComponent(String(matchId))}`;
}

export function readMatchIdFromHash(hash = window.location.hash) {
  const matched = String(hash || '').match(/^#match=(.+)$/);
  if (!matched) return null;
  try {
    return decodeURIComponent(matched[1]);
  } catch {
    return matched[1];
  }
}

function blocksOf(stages) {
  return (stages || []).flatMap((stage) => {
    const blocks = stage.type === 'group' ? (stage.groups || []) : (stage.rounds || []);
    return blocks.map((block) => ({ stage, block }));
  });
}

/** 在赛事对象里按 id 找比赛，并还原详情弹窗需要的轮次上下文。 */
export function findEventMatch(event, matchId) {
  if (!event || !matchId) return null;
  const stages = [
    ...(event.stages || []).map((stage) => ({ stage, category: null })),
    ...(event.categories || []).flatMap((category) =>
      (category.stages || []).map((stage) => ({ stage, category }))),
  ];

  for (const { stage, category } of stages) {
    for (const { block } of blocksOf([stage])) {
      const match = (block.matches || []).find((item) => item?.id === matchId);
      if (match) {
        return {
          match,
          context: {
            stageName: category?.name || stage.name || '',
            roundName: block.name || '',
            date: match.detail?.playedAt,
          },
        };
      }
    }
  }
  return null;
}

/** 在联赛对象里按 id 找比赛（联赛用 rounds 数组）。 */
export function findLeagueMatch(league, matchId) {
  if (!league || !matchId) return null;
  for (const round of league.rounds || []) {
    const match = (round.matches || []).find((item) => item?.id === matchId);
    if (match) {
      return {
        match,
        context: { stageName: league.shortName || '', roundName: round.label || '', date: round.date },
      };
    }
  }
  return null;
}

/**
 * 打开详情并把比赛 id 写进地址栏；关闭时清掉 hash。
 */
export function openMatchWithHash(match, context = {}) {
  const dialog = openMatchDialog(match, context);
  if (!match?.id) return dialog;

  window.history.replaceState(null, '', matchHash(match.id));
  dialog?.addEventListener('close', () => {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }, { once: true });
  return dialog;
}

/**
 * 落地页处理：地址带 #match= 时自动打开对应比赛。
 * @param {(id: string) => ({match: object, context?: object}|null)} finder
 */
export function openMatchFromHash(finder) {
  const matchId = readMatchIdFromHash();
  if (!matchId) return false;
  const found = finder(matchId);
  if (!found?.match) return false;
  openMatchDialog(found.match, found.context || {});
  return true;
}

/**
 * 首页「历史上的今天」与「精彩比赛回顾」的检索逻辑。
 *
 * 纯前端、无后端：把全部赛事的比赛摊平成条目后筛选，
 * 结果只由数据与当天日期决定，因此同一天内所有访客看到的内容一致。
 *
 * 这里不拼接 URL，也不依赖 Vite 的 import.meta，便于在 Node 中直接单测。
 */

/** 这些轮次名虽然含「决赛」，但属于早期轮次，不能算深轮次。 */
const EARLY_ROUND = /^(首轮|次轮|第三轮|十六强|三十二强)|分之一决赛/;

/** 轮次名 → 深轮次程度：3 决赛、2 半决赛/铜牌赛、0 非深轮次。 */
export function deepRoundWeight(name) {
  const label = String(name || '');
  if (!label) return 0;
  if (EARLY_ROUND.test(label)) return 0;
  if (/铜牌|半决赛/.test(label)) return 2;
  if (/决赛/.test(label)) return 3;
  return 0;
}

/** 是否打到了决胜局（仅限 best-of 赛制，如 BO5 的 3–2、BO3 的 2–1）。 */
export function isDecidingGame(match, format) {
  if (format?.type !== 'best-of') return false;
  const games = Number(format.games) || 0;
  if (games < 2) return false;
  const need = Math.ceil(games / 2);
  const won = Number(match?.score?.gamesWon) || 0;
  const lost = Number(match?.score?.gamesLost) || 0;
  const high = Math.max(won, lost);
  const low = Math.min(won, lost);
  return high === need && low === need - 1;
}

/** 把赛事数据摊平成比赛条目，带上赛事、阶段、轮次上下文。 */
export function collectMatchEntries(events) {
  const entries = [];
  (events?.events || []).forEach((event) => {
    const stages = [
      ...(event.stages || []).map((stage) => ({ stage, category: null })),
      ...(event.categories || []).flatMap((category) =>
        (category.stages || []).map((stage) => ({ stage, category }))),
    ];

    stages.forEach(({ stage, category }) => {
      const isGroup = stage.type === 'group';
      const blocks = isGroup ? (stage.groups || []) : (stage.rounds || []);
      blocks.forEach((block, blockIndex) => {
        const roundName = block.name || '';
        const matches = (block.matches || []).filter(Boolean);
        matches.forEach((match) => {
          entries.push({
            event,
            eventId: event.id,
            eventName: event.meta?.name || event.id,
            route: event.route,
            categoryName: category?.name || '',
            stageName: stage.name || '',
            stageType: stage.type,
            roundName,
            roundWeight: isGroup ? 0 : deepRoundWeight(roundName),
            blockIndex,
            blockCount: blocks.length,
            format: stage.format || null,
            match,
            playedAt: match.detail?.playedAt || '',
          });
        });
      });
    });
  });
  return entries;
}

function parts(date) {
  const matched = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!matched) return null;
  return { year: Number(matched[1]), month: Number(matched[2]), day: Number(matched[3]) };
}

function sameMonthDay(a, b) {
  return a.month === b.month && a.day === b.day;
}

function formatDateLabel(date) {
  const parsed = parts(date);
  if (!parsed) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${parsed.year}.${pad(parsed.month)}.${pad(parsed.day)}`;
}

/**
 * 历史上的今天：往年同月同日的比赛。
 * 当天没有往年同日比赛时返回空数组，调用方据此整块隐藏。
 */
export function matchesOnThisDay(events, today = new Date()) {
  const current = { year: today.getFullYear(), month: today.getMonth() + 1, day: today.getDate() };
  return collectMatchEntries(events)
    .filter((entry) => {
      const parsed = parts(entry.playedAt);
      if (!parsed) return false;
      if (parsed.year >= current.year) return false;
      return sameMonthDay(parsed, current);
    })
    .map((entry) => {
      const parsed = parts(entry.playedAt);
      return {
        ...entry,
        dateLabel: formatDateLabel(entry.playedAt),
        yearsAgo: current.year - parsed.year,
        score: entry.match.score || null,
        winner: entry.match.winner || null,
        status: entry.match.status || '',
      };
    })
    .sort((a, b) => b.playedAt.localeCompare(a.playedAt)
      || (a.eventName || '').localeCompare(b.eventName || '', 'zh-Hans-CN'));
}

/** 稳定散列：把比赛 id 打散成固定顺序，供每日轮转使用。 */
function hashSeed(text) {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0;
  }
  return hash;
}

/**
 * 精彩比赛回顾：深轮次或打满决胜局的比赛，每天抽取若干场。
 *
 * 候选池由「深轮次 / 决胜局」筛选；展示时按比赛 id 做稳定散列排序，
 * 再按“当天序号 × 数量”取一个滑动窗口：
 * - 同一天内固定，刷新不变
 * - 相邻两天一定不同，且会把候选池轮一遍后重新开始
 */
export function highlightMatches(events, today = new Date(), limit = 2) {
  const size = Math.max(0, limit);
  const candidates = collectMatchEntries(events)
    .filter((entry) => {
      const status = String(entry.match.status || '').toLowerCase();
      if (status !== 'completed' && status !== 'draw') return false;
      const deciding = isDecidingGame(entry.match, entry.format);
      return entry.roundWeight > 0 || deciding;
    })
    .map((entry) => {
      const deciding = isDecidingGame(entry.match, entry.format);
      const badges = [];
      if (/铜牌/.test(entry.roundName)) badges.push('铜牌赛');
      else if (/半决赛/.test(entry.roundName)) badges.push('半决赛');
      else if (entry.roundWeight >= 3) badges.push('决赛');
      if (deciding) badges.push('决胜局');
      return {
        ...entry,
        deciding,
        weight: entry.roundWeight + (deciding ? 2 : 0),
        badges,
        order: hashSeed(entry.match?.id || entry.route || ''),
        dateLabel: formatDateLabel(entry.playedAt),
        score: entry.match.score || null,
        winner: entry.match.winner || null,
        status: entry.match.status || '',
      };
    })
    .sort((a, b) => a.order - b.order);

  if (!size || candidates.length === 0) return [];
  if (candidates.length <= size) return candidates;

  // 以 1970-01-01 为基点算天数，作为轮转步数。
  const dayIndex = Math.floor(
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000,
  );
  const start = (dayIndex * size) % candidates.length;
  const picked = [];
  for (let offset = 0; offset < size; offset += 1) {
    picked.push(candidates[(start + offset) % candidates.length]);
  }
  return picked;
}

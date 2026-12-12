/** 联赛积分规则：胜 3 分、平 1 分、负 0 分。 */
export const LEAGUE_POINTS = Object.freeze({ win: 3, draw: 1, loss: 0 });

/** 常规赛固定局数：打满 4 局，2–2 为平局。 */
export const LEAGUE_GAMES = 4;

const STATUS_FINISHED = new Set(['completed', 'draw']);
const STATUS_PLAYED = new Set(['completed', 'draw', 'default']);

/** 轮空占位名：沿用赛事惯例 players=[选手,'轮空']，轮空方不计入积分榜。 */
export const BYE_PLACEHOLDER = '轮空';

export function statusOf(match) {
  return String(match?.status || '').toLowerCase();
}

export function isFinishedMatch(match) {
  return STATUS_FINISHED.has(statusOf(match));
}

/** 是否计入积分榜（弃赛算已赛，取消与未开赛不算）。 */
export function isCountedMatch(match) {
  return STATUS_PLAYED.has(statusOf(match));
}

function setsSummary(match) {
  const sets = Array.isArray(match?.detail?.sets) ? match.detail.sets : [];
  let pointsWon = 0;
  let pointsLost = 0;
  sets.forEach((set) => {
    pointsWon += Number(set?.pointsWon) || 0;
    pointsLost += Number(set?.pointsLost) || 0;
  });
  return { pointsWon, pointsLost, games: sets.length };
}

function playedOn(match) {
  return match?.detail?.playedAt || match?.detail?.date || '';
}

/**
 * 单场结果：'W' / 'D' / 'L' / null（未完成）。
 * 弃赛按胜负计，取消与未开赛不计。
 */
export function resultFor(match, name) {
  if (!isCountedMatch(match)) return null;
  const status = statusOf(match);
  if (status === 'default') {
    if (match.winner === name) return 'W';
    return 'L';
  }
  const [a, b] = match.players || [];
  if (name !== a && name !== b) return null;
  const won = Number(match.score?.gamesWon) || 0;
  const lost = Number(match.score?.gamesLost) || 0;
  if (status === 'draw' || (!match.winner && won === lost)) return 'D';
  if (match.winner === name) return 'W';
  return 'L';
}

function emptyRow(team) {
  return {
    team,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    gamesWon: 0,
    gamesLost: 0,
    pointsWon: 0,
    pointsLost: 0,
    points: 0,
  };
}

/**
 * 由逐场比赛实时计算联赛积分榜。
 *
 * 排序依据（与联赛说明一致）：
 *   积分 → a 净胜局 → b 净胜分 → c 相互对阵胜负 → d 相互对阵净胜分
 * e（五局三胜附加赛）无法计算，仍并列时把 tied 置为 true 交由赛程解决。
 *
 * @param {object} options
 * @param {Array<object>} options.matches 该联赛全部比赛（含未开赛）
 * @param {string[]} options.roster 参赛名单（决定表格顺序与零出场选手）
 * @param {{win:number,draw:number,loss:number}} [options.points]
 * @param {number} [options.formLength] 最近状态展示场数
 */
export function computeLeagueStandings({
  matches = [],
  roster = [],
  points = LEAGUE_POINTS,
  formLength = 3,
} = {}) {
  const rows = new Map();
  const history = new Map();
  const ensure = (team) => {
    if (!rows.has(team)) {
      rows.set(team, emptyRow(team));
      history.set(team, []);
    }
    return rows.get(team);
  };

  roster.forEach(ensure);

  const usable = matches.filter(
    (match) => Array.isArray(match?.players) && match.players.length === 2 && statusOf(match) !== 'bye',
  );

  usable.forEach((match) => {
    const [a, b] = match.players;
    if (a === BYE_PLACEHOLDER || b === BYE_PLACEHOLDER) return;
    const rowA = ensure(a);
    const rowB = ensure(b);
    if (!isCountedMatch(match)) return;

    const sum = setsSummary(match);
    const gamesA = Number(match.score?.gamesWon) || 0;
    const gamesB = Number(match.score?.gamesLost) || 0;
    const resultA = resultFor(match, a);
    const resultB = resultFor(match, b);

    rowA.played += 1;
    rowB.played += 1;
    rowA.gamesWon += gamesA;
    rowA.gamesLost += gamesB;
    rowB.gamesWon += gamesB;
    rowB.gamesLost += gamesA;
    rowA.pointsWon += sum.pointsWon;
    rowA.pointsLost += sum.pointsLost;
    rowB.pointsWon += sum.pointsLost;
    rowB.pointsLost += sum.pointsWon;

    if (resultA === 'D') {
      rowA.draws += 1;
      rowB.draws += 1;
      rowA.points += points.draw;
      rowB.points += points.draw;
    } else if (resultA === 'W') {
      rowA.wins += 1;
      rowB.losses += 1;
      rowA.points += points.win;
      rowB.points += points.loss;
    } else if (resultA === 'L') {
      rowB.wins += 1;
      rowA.losses += 1;
      rowB.points += points.win;
      rowA.points += points.loss;
    }

    const pointDiffA = sum.pointsWon - sum.pointsLost;
    const when = playedOn(match);
    history.get(a).push({ opponent: b, result: resultA, pointDiff: pointDiffA, when });
    history.get(b).push({ opponent: a, result: resultB, pointDiff: -pointDiffA, when });
  });

  const ordered = [...rows.values()].map((row) => ({
    ...row,
    gameDifference: row.gamesWon - row.gamesLost,
    pointDifference: row.pointsWon - row.pointsLost,
    lastN: formOf(history.get(row.team), formLength),
  }));

  // 名单顺序即排位种子：积分与各项小分完全相同时，按名单先后稳定排序。
  const seedIndex = new Map(roster.map((team, index) => [team, index]));
  const seedOf = (team) => seedIndex.get(team) ?? Number.MAX_SAFE_INTEGER;
  const sorted = sortWithTiebreak(ordered, history, seedOf);

  return sorted.map((row, index) => ({ ...row, rank: index + 1 }));
}

/** 最近 N 场：按时间正序，左补空字符串到固定长度。 */
function formOf(entries, formLength) {
  const size = Math.max(0, Number(formLength) || 0);
  if (!size) return [];
  const ordered = [...(entries || [])];
  const results = ordered.map((entry) => entry.result || '');
  const tail = results.slice(-size);
  const pad = new Array(Math.max(0, size - tail.length)).fill('');
  return [...pad, ...tail];
}

function comparePrimary(a, b) {
  // 已出赛的一律排在未出赛之前：0 分未出赛不能压过 0 分但已完赛的选手
  const playedA = a.played > 0 ? 1 : 0;
  const playedB = b.played > 0 ? 1 : 0;
  if (playedB !== playedA) return playedB - playedA;
  if (b.points !== a.points) return b.points - a.points;
  if (b.gameDifference !== a.gameDifference) return b.gameDifference - a.gameDifference;
  return b.pointDifference - a.pointDifference;
}

/**
 * 主排序后，对「积分/净胜局/净胜分」完全相同的分组再用相互对阵拆分。
 * 规则 c 相互对阵获胜者、d 相互对阵净胜分。
 */
function sortWithTiebreak(rows, history, seedOf) {
  const sorted = [...rows].sort(
    (a, b) => comparePrimary(a, b) || seedOf(a.team) - seedOf(b.team) || a.team.localeCompare(b.team, 'zh-Hans-CN'),
  );

  const output = [];
  let index = 0;
  while (index < sorted.length) {
    const head = sorted[index];
    let end = index + 1;
    while (
      end < sorted.length
      && comparePrimary(head, sorted[end]) === 0
    ) {
      end += 1;
    }
    const group = sorted.slice(index, end);
    if (group.length === 1) {
      output.push({ ...head, tied: false });
    } else {
      output.push(...breakTie(group, history, seedOf));
    }
    index = end;
  }
  return output;
}

function breakTie(group, history, seedOf) {
  const members = new Set(group.map((row) => row.team));
  const stats = new Map(group.map((row) => [row.team, { wins: 0, pointDiff: 0 }]));

  group.forEach((row) => {
    (history.get(row.team) || []).forEach((entry) => {
      if (!members.has(entry.opponent)) return;
      const bucket = stats.get(row.team);
      if (entry.result === 'W') bucket.wins += 1;
      bucket.pointDiff += entry.pointDiff || 0;
    });
  });

  const sorted = [...group].sort((a, b) => {
    const sa = stats.get(a.team);
    const sb = stats.get(b.team);
    if (sb.wins !== sa.wins) return sb.wins - sa.wins;
    if (sb.pointDiff !== sa.pointDiff) return sb.pointDiff - sa.pointDiff;
    return seedOf(a.team) - seedOf(b.team) || a.team.localeCompare(b.team, 'zh-Hans-CN');
  });

  // 相互战绩仍无法区分 → 需要附加赛；一场未打时不算并列，按名单顺序排列。
  const hasPlayed = group.some((row) => row.played > 0);
  const stillTied = hasPlayed && sorted.length > 1 && sorted.every((row) => {
    const base = stats.get(sorted[0].team);
    const own = stats.get(row.team);
    return own.wins === base.wins && own.pointDiff === base.pointDiff;
  });

  return sorted.map((row) => ({ ...row, tied: stillTied }));
}

/** 从名单中取出全部比赛（用于场次数与状态汇总）；轮空场次不计入总数。 */
export function summarizeMatches(matches = []) {
  const list = matches.filter(
    (match) =>
      Array.isArray(match?.players)
      && match.players.length === 2
      && statusOf(match) !== 'bye',
  );
  const finished = list.filter(isFinishedMatch).length;
  const scheduled = list.filter((match) => statusOf(match) === 'scheduled').length;
  return { total: list.length, finished, scheduled, pending: list.length - finished };
}

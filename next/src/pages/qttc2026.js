import { mountShell, setPageTitle } from '../components/layout.js';
import { createBadge } from '../components/badge.js';
import { createGuTrophy } from '../components/gu-trophy.js';
import { createMatchCard } from '../components/match-card.js';
import { findEventMatch, openMatchFromHash, openMatchWithHash } from '../lib/match-links.js';
import { participantsSection } from '../components/participants.js';
import { createTabs } from '../components/tabs.js';
import { emptyState, loadingState, setError } from '../components/status.js';
import { el } from '../lib/dom.js';
import { currentPath, sitePath } from '../lib/router.js';
import { findEventByRoute, loadEvents } from '../lib/data.js';

function dotDate(value) {
  return String(value || '').replaceAll('-', '.');
}

/** 赛事时间统一写法：mm.dd-mm.dd。 */
function dateRangeTag(event) {
  const short = (value) => {
    const matched = String(value || '').match(/^\d{4}-(\d{2})-(\d{2})$/);
    return matched ? `${matched[1]}.${matched[2]}` : '';
  };
  const start = short(event?.meta?.dateRange?.start);
  const end = short(event?.meta?.dateRange?.end);
  return start && end ? `${start}-${end}` : '';
}

function formatLabel(format) {
  if (!format) return '赛制未设置';
  return format.type === 'fixed' ? `固定 ${format.games} 局` : `BO${format.games}`;
}

/** 单打称「选手 / 人」，双打称「组合 / 对」，避免页面在单打组别里写「对组合」。 */
function unitOf(category) {
  return category?.id === 'doubles'
    ? { head: '组合', amount: '对组合', count: '对' }
    : { head: '选手', amount: '名选手', count: '人' };
}

function eventGroupMatches(event) {
  return (event.categories || [])
    .flatMap((category) => category.stages || [])
    .filter((stage) => stage.type === 'group')
    .flatMap((stage) => stage.groups || [])
    .flatMap((group) => group.matches || []);
}

/** 参赛规模文案：单打论「人」、双打论「对」，不能相加成「人」。 */
function entrantLabel(event) {
  const parts = (event.categories || [])
    .map((category) => {
      const count = (category.participants || []).length;
      if (!count) return null;
      return `${category.name} ${count} ${unitOf(category).count}`;
    })
    .filter(Boolean);
  return parts.join(' · ');
}

function hero(event) {
  const phase = event.meta.phase || 'ongoing';
  const phaseLabel = phase === 'completed' ? '已结束' : phase === 'upcoming' ? '即将开始' : '进行中';
  const meta = event.meta;
  const recordedMatches = eventGroupMatches(event).length;
  const entrants = entrantLabel(event);
  const title = String(meta.fullName || meta.name);
  const titleParts = title.split('暨');

  const heading = el('h1', { class: 'qttc26-hero__title', id: 'event-title' });
  titleParts.forEach((part, index) => {
    heading.append(el('span', { text: index === 0 ? part : `暨${part}` }));
  });

  return el('section', { class: 'event-hero qttc26-hero', 'aria-labelledby': 'event-title' }, [
    el('div', { class: 'qttc26-hero__band', 'aria-hidden': 'true' }),
    el('div', { class: 'qttc26-hero__grid' }, [
      el('div', { class: 'qttc26-hero__copy' }, [
        el('a', { class: 'section__hint', href: sitePath('events/'), text: '← 返回赛事总览' }),
        el('p', { class: 'eyebrow qttc26-hero__eyebrow', text: `${meta.name} · ${dateRangeTag(event) || '日期待定'}` }),
        el('p', { class: 'qttc26-hero__english' }, [
          el('span', { text: 'TWICE THE' }),
          el('br'),
          el('span', { text: 'TRIUMPH' }),
        ]),
        heading,
        el('p', { class: 'qttc26-hero__desc', text: meta.description }),
        el('div', { class: 'badge-row qttc26-hero__badges' }, [
          createBadge(phaseLabel, phase === 'completed' ? 'empty' : 'w'),
          createBadge(meta.format || '小组赛 + 淘汰赛', 'info'),
          createBadge(`${recordedMatches} 场已录入`, recordedMatches ? 'w' : 'empty'),
          entrants ? createBadge(entrants, 'empty') : null,
        ].filter(Boolean)),
      ]),
      el('div', { class: 'qttc26-hero__art', 'aria-hidden': 'true' }, [
        el('span', { class: 'qttc26-art__label', text: 'QTTF / 26' }),
        createGuTrophy({ className: 'qttc26-art__trophy' }),
        el('span', { class: 'qttc26-art__caption', text: 'QTTF Breeze Arena' }),
      ]),
    ]),
  ]);
}

function facts(event) {
  const meta = event.meta;
  const values = [
    ['比赛日期', dateRangeTag(event) || '待定'],
    ['比赛场馆', meta.venue || '待定'],
    ['竞赛组别', '单打 / 双打'],
    // 与「比赛日期」保持同一写法：省略年份，只留 mm.dd。
    ['报名截止', meta.deadline ? dotDate(meta.deadline).slice(5) : '待定'],
  ];
  return el('section', { class: 'qttc26-facts', 'aria-label': '赛事信息' }, values.map(([label, value]) =>
    el('div', { class: 'qttc26-fact' }, [
      el('span', { class: 'qttc26-fact__label', text: label }),
      el('strong', { class: 'qttc26-fact__value', text: value }),
    ]),
  ));
}

function emptyDraw(kind) {
  const isGroup = kind === 'group';
  return el('div', { class: 'qttc26-empty' }, [
    el('div', { class: 'qttc26-empty__mark', 'aria-hidden': 'true', text: isGroup ? '小组' : '淘汰' }),
    el('div', {}, [
      el('h3', { class: 'qttc26-empty__title', text: isGroup ? '小组赛签表待录入' : '淘汰赛签表待录入' }),
      el('p', {
        class: 'qttc26-empty__text',
        text: isGroup
          ? '签表发布后将在此显示小组积分、比赛卡与晋级情况。'
          : '淘汰赛签表发布后将在此显示对阵、比分与晋级路径。',
      }),
    ]),
  ]);
}

/**
 * 小组积分规则（BO 小组）：
 * 胜 3 分、负 1 分、弃赛 0 分。积分是第一排序依据。
 */
const TABLE_POINTS = { win: 3, loss: 1, default: 0 };

function standingsRows(category, group, format) {
  const rows = new Map();
  const fixed = format?.type === 'fixed';
  const tierRank = (tier) => ({ I: 1, II: 2, III: 3, IV: 4 }[tier] ?? 99);
  const ensure = (name) => {
    if (!rows.has(name)) {
      const participant = (category.participants || []).find((item) => item.name === name);
      rows.set(name, {
        name,
        tier: participant?.tier || '—',
        seed: participant?.seed ?? null,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        defaults: 0,
        gamesFor: 0,
        gamesAgainst: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        tablePoints: 0,
      });
    }
    return rows.get(name);
  };

  (category.participants || [])
    .filter((participant) => !participant.group || participant.group === group.name)
    .forEach((participant) => ensure(participant.name));

  (group.matches || []).forEach((match) => {
    const status = String(match.status || '').toLowerCase();
    if (!['completed', 'draw'].includes(status) || match.players?.length !== 2) return;
    const [p1, p2] = match.players;
    const row1 = ensure(p1);
    const row2 = ensure(p2);
    const games1 = Number(match.score?.gamesWon) || 0;
    const games2 = Number(match.score?.gamesLost) || 0;
    const points1 = (match.detail?.sets || []).reduce((sum, set) => sum + (Number(set.pointsWon) || 0), 0);
    const points2 = (match.detail?.sets || []).reduce((sum, set) => sum + (Number(set.pointsLost) || 0), 0);

    row1.played += 1;
    row2.played += 1;
    row1.gamesFor += games1;
    row1.gamesAgainst += games2;
    row2.gamesFor += games2;
    row2.gamesAgainst += games1;
    row1.pointsFor += points1;
    row1.pointsAgainst += points2;
    row2.pointsFor += points2;
    row2.pointsAgainst += points1;

    const draw = status === 'draw' || (!match.winner && games1 === games2);
    if (draw) {
      row1.draws += 1;
      row2.draws += 1;
    } else if (match.winner === p1) {
      row1.wins += 1;
      row2.losses += 1;
      row1.tablePoints += TABLE_POINTS.win;
      row2.tablePoints += TABLE_POINTS.loss;
    } else if (match.winner === p2) {
      row2.wins += 1;
      row1.losses += 1;
      row2.tablePoints += TABLE_POINTS.win;
      row1.tablePoints += TABLE_POINTS.loss;
    }
  });

  // 弃赛单独计分：胜方 3 分，弃赛方 0 分（不计负场 1 分）。
  (group.matches || []).forEach((match) => {
    if (String(match.status || '').toLowerCase() !== 'default') return;
    if (match.players?.length !== 2) return;
    const [p1, p2] = match.players;
    const loser = [p1, p2].find((name) => name !== match.winner);
    if (!loser) return;
    const winnerRow = ensure(match.winner);
    const loserRow = ensure(loser);
    loserRow.defaults = (loserRow.defaults || 0) + 1;
  });

  const headToHead = (a, b) => {
    let score = 0;
    (group.matches || []).forEach((match) => {
      const status = String(match.status || '').toLowerCase();
      if (!['completed', 'draw'].includes(status) || match.players?.length !== 2) return;
      if (!match.players.includes(a.name) || !match.players.includes(b.name)) return;
      if (match.winner === a.name) score += 1;
      else if (match.winner === b.name) score -= 1;
    });
    return score;
  };

  return [...rows.values()]
    .map((row) => ({
      ...row,
      gameDiff: row.gamesFor - row.gamesAgainst,
      pointDiff: row.pointsFor - row.pointsAgainst,
    }))
    .sort((a, b) => {
      if (fixed) {
        if (b.gamesFor !== a.gamesFor) return b.gamesFor - a.gamesFor;
        if (a.gamesAgainst !== b.gamesAgainst) return a.gamesAgainst - b.gamesAgainst;
        if (a.played === 0 && b.played === 0 && a.tier !== b.tier) {
          return tierRank(a.tier) - tierRank(b.tier);
        }
        const direct = headToHead(a, b);
        if (direct !== 0) return -direct;
        if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
        return a.name.localeCompare(b.name, 'zh-Hans-CN');
      }
      if (b.tablePoints !== a.tablePoints) return b.tablePoints - a.tablePoints;
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.gameDiff !== a.gameDiff) return b.gameDiff - a.gameDiff;
      if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
      const direct = headToHead(a, b);
      if (direct !== 0) return -direct;
      if (a.played === 0 && b.played === 0) {
        const seedA = a.seed ?? Number.POSITIVE_INFINITY;
        const seedB = b.seed ?? Number.POSITIVE_INFINITY;
        if (seedA !== seedB) return seedA - seedB;
      }
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    })
    .map((row, index) => ({ ...row, position: index + 1 }));
}

/**
 * 小组赛晋级标注规则（暂定）：
 * - 单打、双打小组前两名 → 晋级区
 * - 仅单打的小组第三 → 晋级待定区（与「小组第三竞速榜」配合）
 */
function zoneOf(category, position) {
  if (position <= 2) return 'advance';
  if (category?.id === 'singles' && position === 3) return 'pending';
  return null;
}

function zoneLabel(zone) {
  if (zone === 'advance') return '晋级区';
  if (zone === 'pending') return '晋级待定区';
  return '';
}

function zoneBadge(zone) {
  if (!zone) return null;
  return el('span', { class: `qttc26-zone qttc26-zone--${zone}`, text: zoneLabel(zone) });
}

function groupStandingsTable(category, group, format) {
  const fixed = format?.type === 'fixed';
  const unit = unitOf(category);
  const rows = standingsRows(category, group, format);
  const signed = (value) => (value >= 0 ? `+${value}` : String(value));
  const wrap = el('div', { class: 'qttc26-standings-wrap' });
  const table = el('table', {
    class: `qttc26-standings-table${fixed ? ' qttc26-standings-table--fixed' : ''}`,
    'aria-label': `${group.name} 小组${fixed ? '排名' : '积分榜'}`,
  });
  const headLabels = fixed
    ? ['排名', unit.head, '档位', '场次', '胜–平–负', '胜局–负局', '得分–失分', '净胜局']
    : ['排名', unit.head, '档位', '场次', '胜–负', '胜局–负局', '得分–失分', '净胜（局/分）', '积分'];
  const head = el('tr');
  headLabels.forEach((label) => {
    head.append(el('th', { scope: 'col', text: label }));
  });
  table.append(el('thead', {}, [head]));
  const body = el('tbody');
  rows.forEach((row) => {
    const record = fixed ? `${row.wins}–${row.draws}–${row.losses}` : `${row.wins}–${row.losses}`;
    const zone = zoneOf(category, row.position);
    const nameCell = el('td', { class: 'qttc26-standings-team' }, [
      el('span', { class: 'qttc26-standings-name', text: row.name }),
      zoneBadge(zone),
    ]);
    const cells = [
      el('td', { class: 'is-number', text: String(row.position) }),
      nameCell,
      el('td', { class: 'qttc26-standings-tier', text: row.tier }),
      el('td', { class: 'is-number', text: String(row.played) }),
      el('td', { class: 'is-number', text: record }),
      el('td', { class: 'is-number', text: `${row.gamesFor}–${row.gamesAgainst}` }),
      el('td', { class: 'is-number', text: `${row.pointsFor}–${row.pointsAgainst}` }),
    ];
    if (fixed) {
      cells.push(el('td', { class: 'is-number', text: signed(row.gameDiff) }));
    } else {
      cells.push(
        el('td', {
          class: 'is-number',
          text: `${signed(row.gameDiff)} / ${signed(row.pointDiff)}`,
        }),
        el('td', { class: 'is-number qttc26-standings-points', text: String(row.tablePoints) }),
      );
    }
    body.append(el('tr', { class: zone ? `is-${zone}` : null }, cells));
  });
  table.append(body);
  wrap.append(table);

  const cards = el('div', { class: 'qttc26-standings-cards' });
  rows.forEach((row) => {
    const record = fixed ? `${row.wins}–${row.draws}–${row.losses}` : `${row.wins}–${row.losses}`;
    const meta = `${row.played}场 · ${record} · 局${row.gamesFor}–${row.gamesAgainst} · 分${row.pointsFor}–${row.pointsAgainst}`;
    const zone = zoneOf(category, row.position);
    cards.append(
      el('div', { class: `qttc26-standings-card${zone ? ` is-${zone}` : ''}` }, [
        el('span', { class: 'qttc26-standings-card__rank', text: String(row.position) }),
        el('div', { class: 'qttc26-standings-card__main' }, [
          el('div', { class: 'qttc26-standings-card__name' }, [
            el('strong', { text: row.name }),
            el('span', { class: 'qttc26-standings-card__tier', text: `${row.tier}档` }),
            zoneBadge(zone),
          ]),
          el('p', { class: 'qttc26-standings-card__meta', text: meta }),
        ]),
        el('span', {
          class: 'qttc26-standings-card__points',
          text: fixed ? `${signed(row.gameDiff)} 局` : `${row.tablePoints} 分`,
        }),
      ]),
    );
  });
  wrap.append(cards);
  return wrap;
}

/**
 * 小组第三竞速榜（仅单打）。
 *
 * 数据口径：只收录「组内全部选手都已出赛」的小组第三，避免未开赛的
 * 小组因为 0 分被排到榜尾、看起来像已经失去机会。
 * 排序：小组积分 → 净胜局 → 净胜分；前两名暂列晋级区。
 */
function thirdPlaceRace(category, groups, format) {
  const entries = [];
  groups.forEach((group) => {
    const rows = standingsRows(category, group, format);
    if (!rows.length) return;
    if (!rows.every((row) => row.played > 0)) return;
    const third = rows.find((row) => row.position === 3);
    if (!third) return;
    entries.push({ ...third, groupName: group.name });
  });
  if (!entries.length) return null;

  const signed = (value) => (value >= 0 ? `+${value}` : String(value));
  const sorted = [...entries].sort(
    (a, b) =>
      b.tablePoints - a.tablePoints
      || b.gameDiff - a.gameDiff
      || b.pointDiff - a.pointDiff
      || a.groupName.localeCompare(b.groupName, 'zh-Hans-CN'),
  );

  const section = el('section', {
    class: 'qttc26-race',
    'aria-labelledby': 'qttc26-race-title',
  });
  section.append(
    el('div', { class: 'qttc26-race-head' }, [
      el('div', {}, [
        el('h3', { class: 'qttc26-race-title', id: 'qttc26-race-title', text: '小组第三竞速榜' }),
        el('p', { class: 'section__hint', text: `${sorted.length} 个小组可比较` }),
      ]),
    ]),
  );

  const wrap = el('div', { class: 'qttc26-standings-wrap' });
  const table = el('table', { class: 'qttc26-standings-table', 'aria-label': '小组第三竞速榜' });
  const head = el('tr');
  ['名次', '选手', '小组', '积分', '胜–负', '胜局–负局', '净胜（局/分）'].forEach((label) => {
    head.append(el('th', { scope: 'col', text: label }));
  });
  table.append(el('thead', {}, [head]));

  const body = el('tbody');
  sorted.forEach((row, index) => {
    const rank = index + 1;
    const zone = rank <= 2 ? 'advance' : null;
    body.append(
      el('tr', { class: zone ? `is-${zone}` : null }, [
        el('td', { class: 'is-number', text: String(rank) }),
        el('td', { class: 'qttc26-standings-team' }, [
          el('span', { class: 'qttc26-standings-name', text: row.name }),
          zoneBadge(zone),
        ]),
        el('td', { class: 'qttc26-race-group', text: row.groupName }),
        el('td', { class: 'is-number qttc26-standings-points', text: String(row.tablePoints) }),
        el('td', { class: 'is-number', text: `${row.wins}–${row.losses}` }),
        el('td', { class: 'is-number', text: `${row.gamesFor}–${row.gamesAgainst}` }),
        el('td', { class: 'is-number', text: `${signed(row.gameDiff)} / ${signed(row.pointDiff)}` }),
      ]),
    );
  });
  table.append(body);
  wrap.append(table);

  const cards = el('div', { class: 'qttc26-standings-cards' });
  sorted.forEach((row, index) => {
    const rank = index + 1;
    const zone = rank <= 2 ? 'advance' : null;
    cards.append(
      el('div', { class: `qttc26-standings-card${zone ? ` is-${zone}` : ''}` }, [
        el('span', { class: 'qttc26-standings-card__rank', text: String(rank) }),
        el('div', { class: 'qttc26-standings-card__main' }, [
          el('div', { class: 'qttc26-standings-card__name' }, [
            el('strong', { text: row.name }),
            el('span', { class: 'qttc26-standings-card__tier', text: row.groupName }),
            zoneBadge(zone),
          ]),
          el('p', {
            class: 'qttc26-standings-card__meta',
            text: `${row.wins}胜${row.losses}负 · 局${row.gamesFor}–${row.gamesAgainst} · 净胜${signed(row.gameDiff)}局/${signed(row.pointDiff)}分`,
          }),
        ]),
        el('span', { class: 'qttc26-standings-card__points', text: `${row.tablePoints} 分` }),
      ]),
    );
  });
  wrap.append(cards);
  section.append(wrap);
  section.append(
    el('p', {
      class: 'qttc26-race-note',
      text: '仅统计小组内三名选手均已出赛的小组；按小组积分、净胜局、净胜分排序。前两名为暂定晋级区，全部小组赛结束后以最终排名为准。',
    }),
  );
  return section;
}

/** 尚无比赛的小组：直接展示签表名单，不显示全 0 的积分榜。 */
function groupDrawList(category, group) {
  const members = (category.participants || []).filter(
    (participant) => participant.group === group.name,
  );
  const tierRank = (tier) => ({ I: 1, II: 2, III: 3, IV: 4 }[tier] ?? 99);
  const sorted = [...members].sort((a, b) => {
    const tierDiff = tierRank(a.tier) - tierRank(b.tier);
    if (tierDiff !== 0) return tierDiff;
    return (a.seed ?? 999) - (b.seed ?? 999) || (a.rank ?? 999) - (b.rank ?? 999);
  });
  const list = el('div', { class: 'qttc26-draw-list', role: 'list' });
  sorted.forEach((participant) => {
    const meta = [
      participant.seed ? `种子 ${participant.seed}` : null,
      participant.rank !== null && participant.rank !== undefined ? `排名 ${participant.rank}` : '暂无排名',
      participant.points !== null && participant.points !== undefined ? `${participant.points} 分` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    list.append(
      el('div', { class: 'qttc26-draw-row', role: 'listitem' }, [
        el('span', { class: 'qttc26-draw-row__tier', text: `${participant.tier} 档` }),
        el('div', { class: 'qttc26-draw-row__main' }, [
          el('strong', { class: 'qttc26-draw-row__name', text: participant.name }),
          el('span', { class: 'qttc26-draw-row__meta', text: meta }),
        ]),
        participant.seed ? el('span', { class: 'qttc26-draw-row__seed', text: `#${participant.seed}` }) : null,
      ]),
    );
  });
  return list;
}

function groupBlock(category, group, format, onOpen) {
  const unit = unitOf(category);
  const groupParticipants = (category.participants || []).filter(
    (participant) => participant.group === group.name,
  );
  const matches = group.matches || [];
  const block = el('div', { class: 'qttc26-group-block' });
  block.append(
    el('div', { class: 'qttc26-group-head' }, [
      el('div', {}, [
        el('h3', { class: 'qttc26-group-title', text: group.name }),
        el('p', {
          class: 'section__hint',
          text: `${groupParticipants.length} ${unit.amount} · ${matches.length ? `${matches.length} 场已录入` : '签表已出，比赛待进行'}`,
        }),      ]),
      createBadge(`${matches.length} 场`, matches.length ? 'w' : 'empty'),
    ]),
    // 有比赛才显示积分榜；未开赛只显示签表，避免整张全 0 的表。
    matches.length ? groupStandingsTable(category, group, format) : groupDrawList(category, group),
  );

  if (matches.length) {
    const matchGrid = el('div', { class: 'match-grid qttc26-match-grid' });
    matches.forEach((match) => {
      matchGrid.append(
        createMatchCard(
          match,
          { stageName: category.name, roundName: group.name, date: match.detail?.playedAt },
          (item, context) => onOpen?.(item, context),
        ),
      );
    });
    const summary = el('summary', { class: 'qttc26-matches-summary' }, [
      el('span', { class: 'qttc26-matches-summary__title', text: '比赛场次' }),
      el('span', { class: 'qttc26-matches-summary__count', text: `${matches.length} 场` }),
      el('span', { class: 'qttc26-matches-summary__chevron', 'aria-hidden': 'true' }),
    ]);
    block.append(
      el('details', { class: 'qttc26-matches-collapse' }, [summary, matchGrid]),
    );
  }

  return block;
}

function groupStageContent(category, event, onOpen) {
  const groupStage = (category.stages || []).find((stage) => stage.type === 'group');
  const groups = groupStage?.groups || [];
  const matches = groups.flatMap((group) => group.matches || []);
  if (!groups.length || (!matches.length && !(category.participants || []).length)) {
    return emptyDraw('group');
  }

  const format = groupStage?.format || { type: 'best-of', games: 5 };
  const stack = el('div', { class: 'qttc26-group-stack' });
  const panels = groups.map((group, index) => {
    const panel = el('div', {
      class: 'qttc26-group-panel',
      id: `qttc26-group-panel-${category.id}-${index}`,
      role: 'tabpanel',
      'aria-labelledby': `tab-qttc26-group-${category.id}-${index}`,
    });
    if (index !== 0) panel.hidden = true;
    panel.append(groupBlock(category, group, format, onOpen));
    return panel;
  });

  const tabs = createTabs({
    items: groups.map((group, index) => ({
      id: `qttc26-group-${category.id}-${index}`,
      label: group.name,
      controls: `qttc26-group-panel-${category.id}-${index}`,
    })),
    initial: `qttc26-group-${category.id}-0`,
    variant: 'subtab',
    label: `${category.name}小组切换`,
    onChange: (id) => {
      const index = Number(id.replace(`qttc26-group-${category.id}-`, ''));
      panels.forEach((panel, panelIndex) => {
        panel.hidden = panelIndex !== index;
      });
    },
  });

  stack.append(el('div', { class: 'qttc26-group-tabs' }, [tabs.element]), ...panels);

  // 单打才有「小组第三竞速榜」：双打小组第三不参与单打晋级。
  if (category.id === 'singles') {
    const race = thirdPlaceRace(category, groups, format);
    if (race) stack.append(race);
  }
  return stack;
}

function categoryPanel(category, index, event, onOpen, initialId) {
  const panel = el('div', {
    class: 'qttc26-category',
    id: `qttc26-category-${category.id}`,
    role: 'tabpanel',
    'aria-labelledby': `tab-qttc26-${category.id}`,
  });
  if (category.id !== initialId) panel.hidden = true;

  const matches = (category.stages || [])
    .filter((stage) => stage.type === 'group')
    .flatMap((stage) => stage.groups || [])
    .flatMap((group) => group.matches || []);
  const stagePrefix = `qttc26-${category.id}-stage`;
  const groupPanel = el('div', {
    class: 'qttc26-stage-panel',
    id: `${stagePrefix}-group`,
    role: 'tabpanel',
    'aria-labelledby': `tab-${category.id}-group`,
  }, [groupStageContent(category, event, onOpen)]);
  const knockoutPanel = el('div', {
    class: 'qttc26-stage-panel',
    id: `${stagePrefix}-knockout`,
    role: 'tabpanel',
    'aria-labelledby': `tab-${category.id}-knockout`,
  }, [emptyDraw('knockout')]);
  knockoutPanel.hidden = true;

  const stageTabs = createTabs({
    items: [
      { id: `${category.id}-group`, label: '小组赛', controls: `${stagePrefix}-group` },
      { id: `${category.id}-knockout`, label: '淘汰赛', controls: `${stagePrefix}-knockout` },
    ],
    initial: `${category.id}-group`,
    label: `${category.name}阶段切换`,
    onChange: (id) => {
      const isGroup = id.endsWith('-group');
      groupPanel.hidden = !isGroup;
      knockoutPanel.hidden = isGroup;
    },
  });

  const entrantCount = (category.participants || []).length;
  const unit = unitOf(category);
  const statusBadge = matches.length
    ? createBadge(`${matches.length} 场已录入`, 'w')
    : entrantCount
      ? createBadge(`${entrantCount} ${unit.amount} · 签表已出`, 'info')
      : createBadge('签表待录入', 'empty');

  panel.append(
    el('div', { class: 'qttc26-category__head' }, [
      el('div', {}, [
        el('p', { class: 'eyebrow', text: category.fullName || category.name }),
        el('h3', { class: 'qttc26-category__title', text: category.name }),
        el('p', { class: 'section__hint', text: `${category.format || '小组赛 + 淘汰赛'} · ${event.meta.venue || '场馆待定'}` }),
      ]),
      statusBadge,
    ]),
    stageTabs.element,
    groupPanel,
    knockoutPanel,
  );
  return panel;
}

function drawSection(event, onOpen) {
  const categories = event.categories || [];
  const totalMatches = eventGroupMatches(event).length;
  const section = el('section', { class: 'section qttc26-draw', 'aria-labelledby': 'qttc26-draw-title' });
  section.append(
    el('div', { class: 'section__header' }, [
      el('div', {}, [
        el('p', { class: 'eyebrow', text: 'Draws & Results' }),
        el('h2', { class: 'section__title', id: 'qttc26-draw-title', text: '赛事签表' }),
      ]),
      el('p', { class: 'section__hint', text: `${categories.length} 个竞赛组别 · ${totalMatches ? `${totalMatches} 场已录入` : '数据待录入'}` }),
    ]),
  );

  if (!categories.length) {
    section.append(emptyState({ title: '赛事签表待录入', text: '分类、小组与淘汰赛数据尚未录入。' }));
    return section;
  }

  // 优先展示「有比赛或已有签表」的组别；都没有时退回第一个组别。
  const initialCategory = categories.find((category) => {
    const groupStage = (category.stages || []).find((stage) => stage.type === 'group');
    const hasMatch = (groupStage?.groups || []).some((group) => (group.matches || []).length > 0);
    return hasMatch || (category.participants || []).length > 0;
  }) || categories[0];
  const panels = categories.map((category, index) =>
    categoryPanel(category, index, event, onOpen, initialCategory.id),
  );
  const tabs = createTabs({
    items: categories.map((category, index) => ({
      id: `qttc26-${category.id}`,
      label: category.name,
      controls: `qttc26-category-${category.id}`,
    })),
    initial: `qttc26-${initialCategory.id}`,
    label: '赛事分类切换',
    onChange: (id) => {
      const target = id.replace('qttc26-', '');
      panels.forEach((panel, index) => {
        panel.hidden = categories[index].id !== target;
      });
    },
  });
  section.append(el('div', { class: 'qttc26-category-tabs' }, [tabs.element]), ...panels);
  return section;
}

function infoSection(event) {
  const recordedMatches = eventGroupMatches(event).length;
  return el('section', { class: 'section qttc26-info' }, [
    el('div', { class: 'qttc26-info__copy' }, [
      el('p', { class: 'eyebrow', text: 'Event notes' }),
      el('h2', { class: 'section__title', text: '赛事说明' }),
      el('p', { class: 'qttc26-info__text', text: event.meta.description }),
    ]),
    el('div', { class: 'qttc26-info__side' }, [
      el('div', { class: 'qttc26-info__line' }, [
        el('span', { text: '主办' }),
        el('strong', { text: event.meta.organizer || '丘班乒乓球联合会' }),
      ]),
      el('div', { class: 'qttc26-info__line' }, [
        el('span', { text: '报名截止' }),
        el('strong', { text: event.meta.deadline ? dotDate(event.meta.deadline) : '待定' }),
      ]),
      el('div', { class: 'qttc26-info__line' }, [
        el('span', { text: '数据状态' }),
        el('strong', { text: recordedMatches ? `${recordedMatches} 场已录入` : '签表待录入' }),
      ]),
    ]),
  ]);
}

function rosterSection(event) {
  const categories = event.categories || [];
  if (!categories.length) return null;
  const multi = categories.length > 1;
  const panels = categories.map((category, index) => {
    const unit = unitOf(category);
    const panel = el('div', {
      class: 'qttc26-roster-panel',
      id: `qttc26-roster-${category.id}`,
      role: 'tabpanel',
      'aria-labelledby': `tab-qttc26-roster-${category.id}`,
    });
    if (index !== 0) panel.hidden = true;
    const section = participantsSection(category.participants, {
      title: `${category.name}参赛名单`,
      unit: unit.amount,
    });
    panel.append(section || el('p', { class: 'section__hint', text: '名单待公布。' }));
    return panel;
  });

  const section = el('section', { class: 'section qttc26-roster', 'aria-labelledby': 'qttc26-roster-title' }, [
    el('div', { class: 'section__header' }, [
      el('div', {}, [
        el('p', { class: 'eyebrow', text: 'Entrants' }),
        el('h2', { class: 'section__title', id: 'qttc26-roster-title', text: '参赛名单' }),
      ]),
      el('p', {
        class: 'section__hint',
        text: multi ? `${categories.length} 个组别` : '排名取 2026 年 11 月快照',
      }),
    ]),
  ]);

  if (multi) {
    const tabs = createTabs({
      items: categories.map((category) => ({
        id: `qttc26-roster-${category.id}`,
        label: category.name,
        controls: `qttc26-roster-${category.id}`,
      })),
      initial: `qttc26-roster-${categories[0].id}`,
      label: '参赛名单组别切换',
      onChange: (id) => {
        const target = id.replace('qttc26-roster-', '');
        panels.forEach((panel, index) => {
          panel.hidden = categories[index].id !== target;
        });
      },
    });
    section.append(el('div', { class: 'qttc26-category-tabs' }, [tabs.element]));
  }
  section.append(...panels);
  return section;
}

function renderEvent(event, container) {
  setPageTitle(event.meta.name);
  const onOpen = (match, context) => openMatchWithHash(match, context);
  container.replaceChildren(
    hero(event),
    facts(event),
    drawSection(event, onOpen),
    rosterSection(event),
    infoSection(event),
    el('p', { class: 'qttc26-back' }, [
      el('a', { class: 'btn btn--secondary', href: sitePath('events/'), text: '返回赛事总览' }),
    ]),
  );
}

async function main() {
  const { container } = mountShell({ activePath: 'events/' });
  container.replaceChildren(loadingState('正在加载 QTTC 2026…'));
  try {
    const events = await loadEvents();
    const event = findEventByRoute(events, currentPath());
    if (!event) {
      container.replaceChildren(
        emptyState({
          title: '未找到 QTTC 2026',
          text: '赛事页面可能尚未发布。',
          action: el('a', { class: 'btn', href: sitePath('events/'), text: '返回赛事总览' }),
        }),
      );
      return;
    }
    renderEvent(event, container);
    // 首页卡片等外链会带 #match=<id> 直达某场比赛
    openMatchFromHash((matchId) => findEventMatch(event, matchId));
  } catch (error) {
    setError(container, error);
  }
}

main();

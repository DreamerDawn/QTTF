import { mountShell, setPageTitle } from '../components/layout.js';
import { createBadge, createFormBadges } from '../components/badge.js';
import { createMatchCard } from '../components/match-card.js';
import { findLeagueMatch, openMatchFromHash, openMatchWithHash } from '../lib/match-links.js';
import { createTable } from '../components/table.js';
import { createTabs } from '../components/tabs.js';
import { emptyState, loadingState, setError } from '../components/status.js';
import { el } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { englishSeason } from '../lib/format.js';
import { currentPath, sitePath } from '../lib/router.js';
import { loadLeagueByRoute } from '../lib/data.js';
import { buildZoneAwareRows, createLeagueZoneResolver, zoneLegend } from '../lib/zones.js';
import {
  LEAGUE_GAMES,
  LEAGUE_POINTS,
  computeLeagueStandings,
  isCountedMatch,
  summarizeMatches,
} from '../lib/league-standings.js';

const SORTABLE = new Set(['rank', 'points', 'gamesWon', 'gameDifference', 'pointDifference']);

/** 手填快照行缺少的字段补 0，保证排序与渲染口径一致。 */
function normalizeSnapshot(row) {
  return {
    ...row,
    pointDifference: Number.isFinite(row.pointDifference) ? row.pointDifference : null,
    tied: false,
  };
}

function leagueMatches(league) {
  return (league.rounds || []).flatMap((round) => round.matches || []);
}

/** 图例：常规区域 + 专属资格区域（如「女子校运区」）。 */
function legendZones(league) {
  const base = zoneLegend(league.zones);
  const specials = (league.specialQualification || []).map((item) => ({
    id: `special-${item.name}`,
    name: item.zone,
    tone: item.tone || 'qualify',
  }));
  return [...base, ...specials];
}

function renderLeague(league, container) {
  const matches = leagueMatches(league);
  const summary = summarizeMatches(matches);
  const computed = league.hasMatchData
    ? computeLeagueStandings({
      matches,
      roster: league.roster || [],
      points: LEAGUE_POINTS,
      formLength: league.formLength,
    })
    : [];

  // 逐场数据未就位时回退到手填快照，并明确标注，避免看起来像计算值。
  const isSnapshot = computed.length === 0;
  const rows = isSnapshot
    ? (league.standings || []).map(normalizeSnapshot)
    : computed;

  const formLength = Math.max(
    Number(league.formLength) || 3,
    ...rows.map((row) => (Array.isArray(row.lastN) ? row.lastN.length : 0)),
    0,
  );
  const originalOrder = [...rows].sort((a, b) => (a.rank || 0) - (b.rank || 0));

  // 区域判定只取决于官方名次，与搜索/排序无关，因此基于完整榜单计算一次
  const zoneResolver = createLeagueZoneResolver(originalOrder, league.zones, {
    friendClass: league.friendClass || [],
    specialQualification: league.specialQualification || [],
  });
  const extraZoneBadges = (row) => zoneResolver.extraZones(row).map((zone) =>
    el('span', { class: `league-zone-badge league-zone-badge--${zone.tone}`, text: zone.name }));

  // ---- 点击选手展开其全部赛程（单排横向滚动） ----
  const roundOrder = new Map((league.rounds || []).map((round, index) => [round.id, index]));
  const matchesByPlayer = new Map();
  (league.rounds || []).forEach((round) => {
    (round.matches || []).forEach((match) => {
      if (!match || typeof match !== 'object' || !Array.isArray(match.players)) return;
      match.players.forEach((name) => {
        if (!matchesByPlayer.has(name)) matchesByPlayer.set(name, []);
        matchesByPlayer.get(name).push({ match, round });
      });
    });
  });
  matchesByPlayer.forEach((list) => {
    list.sort((a, b) => (roundOrder.get(a.round.id) ?? 0) - (roundOrder.get(b.round.id) ?? 0)
      || String(a.match.detail?.playedAt || '').localeCompare(String(b.match.detail?.playedAt || '')));
  });

  let expandedTeam = null;
  let expandedRow = null;

  const panelTitle = el('h3', { class: 'player-schedule__title', id: 'player-schedule-title' });
  const panelMeta = el('p', { class: 'player-schedule__meta' });
  const panelRail = el('div', { class: 'player-schedule__rail', tabindex: '0' });
  // 溢出时的滑动提示：让人一眼知道这一排可以横向拖动
  const panelHint = el('p', { class: 'player-schedule__hint', hidden: '' });
  // 翻页按钮：手势不稳时的保底操作
  const panelPrev = el('button', { class: 'player-schedule__nav-btn', type: 'button', 'aria-label': '上一场', text: '‹' });
  const panelNext = el('button', { class: 'player-schedule__nav-btn', type: 'button', 'aria-label': '下一场', text: '›' });
  const panelNav = el('div', { class: 'player-schedule__nav' }, [panelPrev, panelNext]);
  const panelClose = el('button', {
    class: 'btn btn--ghost btn--small',
    type: 'button',
    text: '收起',
  });
  const playerPanel = el('div', {
    class: 'player-schedule',
    id: 'player-schedule',
    hidden: '',
    'aria-labelledby': 'player-schedule-title',
  }, [
    el('div', { class: 'player-schedule__head' }, [
      el('div', {}, [panelMeta, panelTitle]),
      el('div', { class: 'player-schedule__actions' }, [panelNav, panelClose]),
    ]),
    panelRail,
    panelHint,
  ]);

  const syncPanelHint = (count) => {
    const overflowing = panelRail.scrollWidth - panelRail.clientWidth > 8;
    panelHint.hidden = !overflowing;
    panelHint.textContent = overflowing ? `← 左右滑动或点按箭头查看全部 ${count} 场 →` : '';
    panelNav.hidden = !overflowing;
  };

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const scrollPanel = (direction) => {
    const step = Math.max(200, panelRail.clientWidth * 0.8) * direction;
    panelRail.scrollBy({
      left: step,
      behavior: reduceMotion?.matches ? 'auto' : 'smooth',
    });
  };
  panelPrev.addEventListener('click', () => scrollPanel(-1));
  panelNext.addEventListener('click', () => scrollPanel(1));
  panelRail.addEventListener('scroll', () => {
    const max = panelRail.scrollWidth - panelRail.clientWidth;
    panelPrev.disabled = panelRail.scrollLeft <= 4;
    panelNext.disabled = panelRail.scrollLeft >= max - 4;
  }, { passive: true });

  const markRow = (tr, on) => {
    if (!tr) return;
    tr.classList.toggle('is-expanded', on);
    tr.setAttribute('aria-expanded', on ? 'true' : 'false');
  };

  const closePlayer = () => {
    markRow(expandedRow, false);
    expandedTeam = null;
    expandedRow = null;
    playerPanel.hidden = true;
  };

  const openPlayer = (team, tr) => {
    if (expandedTeam === team) {
      closePlayer();
      return;
    }
    markRow(expandedRow, false);
    expandedTeam = team;
    expandedRow = tr;
    markRow(tr, true);

    const list = matchesByPlayer.get(team) || [];
    const finished = list.filter(({ match }) =>
      ['completed', 'draw'].includes(String(match.status || '').toLowerCase())).length;

    panelTitle.textContent = team;
    panelMeta.textContent = list.length
      ? `赛程 ${list.length} 场 · 已完成 ${finished} 场`
      : '暂无逐场数据';

    if (list.length) {
      panelRail.replaceChildren(...list.map(({ match, round }) => createMatchCard(
        match,
        { stageName: league.shortName, roundName: round.label, date: round.date },
        (item, context) => openMatchWithHash(item, context),
      )));
    } else {
      panelRail.replaceChildren(
        el('p', {
          class: 'player-schedule__empty',
          text: '该选手暂无逐场数据（赛程尚未录入）。',
        }),
      );
    }

    playerPanel.hidden = false;
    syncPanelHint(list.length);
    window.addEventListener('resize', () => syncPanelHint(list.length), { once: true });

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    playerPanel.scrollIntoView({
      block: 'nearest',
      behavior: reduceMotion?.matches ? 'auto' : 'smooth',
    });
  };

  panelClose.addEventListener('click', closePlayer);

  const state = {
    data: originalOrder.slice(),
    sort: { key: null, dir: 1 },
    query: '',
  };

  const dataBadge = isSnapshot
    ? createBadge('手填快照', 'empty')
    : createBadge(`${summary.total} 场已录入`, 'w');

  const header = el('section', { class: 'league-hero' }, [
    el('div', {}, [
      el('a', {
        class: 'section__hint',
        href: sitePath(league.status === 'archived' ? 'events/league/history/' : 'events/'),
        text: league.status === 'archived' ? '← 返回联赛存档' : '← 返回赛事总览',
      }),
      el('p', { class: 'eyebrow mt-4', text: `${league.shortName} · ${league.tier}` }),
      el('h1', { class: 'league-hero__title mt-2', text: league.name }),
      el('div', { class: 'league-hero__meta' }, [
        createBadge(league.round || '轮次待定', 'info'),
        createBadge(englishSeason(league.season), 'empty'),
        createBadge(`更新：${league.lastUpdated || '—'}`, 'empty'),
        createBadge(`常规赛固定 ${LEAGUE_GAMES} 局`, 'empty'),
        dataBadge,
      ]),
    ]),
    el('div', { class: 'stack stack--tight' }, [
      el('p', { class: 'section__hint', text: '区域图例' }),
      el(
        'div',
        { class: 'zone-legend' },
        legendZones(league).map((zone) =>
          el('span', { class: 'zone-legend__item' }, [
            el('span', { class: `zone-legend__swatch zone-legend__swatch--${zone.tone}` }),
            el('span', { text: zone.name }),
          ]),
        ),
      ),
    ]),
  ]);

  const standingsHint = isSnapshot
    ? '当前显示手填快照。逐场比赛录入后，本表将由比赛结果实时计算，快照仅用于校对。'
    : summary.finished === 0
      ? `赛程已发布 ${summary.total} 场，暂无完赛结果 · 胜 ${LEAGUE_POINTS.win} 分、平 ${LEAGUE_POINTS.draw} 分、负 ${LEAGUE_POINTS.loss} 分`
      : `由 ${summary.finished} 场已完赛结果实时计算 · 胜 ${LEAGUE_POINTS.win} 分、平 ${LEAGUE_POINTS.draw} 分、负 ${LEAGUE_POINTS.loss} 分`;

  const search = el('input', {
    type: 'search',
    id: 'league-search',
    placeholder: '搜索选手…',
    'aria-label': '搜索选手',
    autocomplete: 'off',
  });
  const count = el('p', { class: 'section__hint', id: 'league-count' });
  const toolbar = el('div', { class: 'league-toolbar' }, [
    el('div', { class: 'search-field' }, [
      icon('search', 'search-field__icon'),
      search,
    ]),
    count,
  ]);

  const tableMount = el('div', { class: 'table-card league-table-mount' });
  const empty = emptyState({ title: '没有匹配的选手', text: '试试更短的关键词。' });
  empty.hidden = true;

  // 手填快照没有逐局小分，净胜分整列未知时直接不显示，避免满屏「—」。
  const hasPointDiff = rows.some((row) => Number.isFinite(row.pointDifference));

  // 友班选手：不参与校运（附加赛）资格争夺
  const friendSet = new Set(league.friendClass || []);

  const columns = [
    {
      key: 'rank',
      label: '排名',
      className: 'is-number',
      sortable: true,
      render: (row) =>
        el('span', {
          class: `rank-chip${row.rank <= 3 ? ' rank-chip--top' : ''}`,
          text: String(row.rank ?? '—'),
        }),
    },
    {
      key: 'team',
      label: '选手',
      className: 'team-cell',
      render: (row) =>
        el('span', { class: 'league-team' }, [
          el('span', { class: 'league-team__name', text: row.team || '—' }),
          friendSet.has(row.team)
            ? el('span', { class: 'league-friend', text: '友班' })
            : null,
          // 主区域之外额外命中的区域（如既获专属资格又落在降级区）
          ...extraZoneBadges(row),
          row.tied ? el('span', { class: 'league-tied', text: '需附加赛' }) : null,
        ]),
    },
    { key: 'matches', label: '场次', className: 'is-number', render: (row) => String(row.matches ?? row.played ?? '—') },
    { key: 'wins', label: '胜', className: 'is-number', render: (row) => String(row.wins ?? '—') },
    { key: 'draws', label: '平', className: 'is-number', render: (row) => String(row.draws ?? '—') },
    { key: 'losses', label: '负', className: 'is-number', render: (row) => String(row.losses ?? '—') },
    {
      key: 'gamesWon',
      label: '胜局',
      className: 'is-number',
      sortable: true,
      render: (row) => String(row.gamesWon ?? '—'),
    },
    {
      key: 'gamesLost',
      label: '负局',
      className: 'is-number',
      render: (row) => String(row.gamesLost ?? '—'),
    },
    {
      key: 'gameDifference',
      label: '净胜局',
      className: 'is-number',
      sortable: true,
      render: (row) => formatDiff(row.gameDifference),
    },
    ...(hasPointDiff
      ? [{
        key: 'pointDifference',
        label: '净胜分',
        className: 'is-number',
        sortable: true,
        render: (row) => formatDiff(row.pointDifference),
      }]
      : []),
    {
      key: 'points',
      label: '积分',
      className: 'is-number is-points',
      sortable: true,
      render: (row) => String(row.points ?? '—'),
    },
    {
      key: 'lastN',
      label: `最近 ${formLength} 场`,
      className: 'form-column is-right',
      render: (row) => createFormBadges(row.lastN, formLength),
    },
  ];

  function draw() {
    // 表格重建后旧行节点失效，展开状态一并重置
    expandedTeam = null;
    expandedRow = null;
    playerPanel.hidden = true;

    const query = state.query.trim().toLowerCase();
    const filtered = query
      ? state.data.filter((row) => String(row.team || '').toLowerCase().includes(query))
      : state.data.slice();
    count.textContent = query
      ? `显示 ${filtered.length} / ${state.data.length} 人`
      : `共 ${state.data.length} 人`;

    if (filtered.length === 0) {
      tableMount.replaceChildren(empty);
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    // 友班与已单独获得资格的选手不占校运名额：校运类区域按「本班内部名次」顺延，
    // 降级区仍按绝对名次（见 createLeagueZoneResolver）。
    const entries = buildZoneAwareRows(filtered, league.zones, {
      zoneForRow: (row) => zoneResolver.zoneForRow(row),
    }).map((entry) => {
      if (entry.kind === 'zone') return entry;
      return {
        kind: 'row',
        row: entry.row,
        rowClass: entry.rowClass,
      };
    });

    const table = createTable({
      columns,
      rows: entries,
      className: 'data-table league-table',
      label: `${league.name} 积分榜`,
      sort: state.sort,
      // 点击（或键盘回车）选手行 → 展开其全部赛程
      onRowClick: (row, tr) => openPlayer(row.team, tr),
      rowAttributes: (row) => ({
        'aria-controls': 'player-schedule',
        'aria-expanded': expandedTeam === row.team ? 'true' : 'false',
      }),
      onSort: (key) => {
        if (!SORTABLE.has(key)) return;
        if (key === 'rank') {
          state.data = originalOrder.slice();
          state.sort = { key: null, dir: 1 };
          draw();
          return;
        }
        if (state.sort.key !== key) state.sort = { key, dir: -1 };
        else state.sort.dir *= -1;
        const { key: sortKey, dir } = state.sort;
        state.data.sort((a, b) => {
          const delta = (Number(a[sortKey]) || 0) - (Number(b[sortKey]) || 0);
          return dir === -1 ? -delta : delta;
        });
        draw();
      },
    });
    tableMount.replaceChildren(table.wrap);
  }

  search.addEventListener('input', () => {
    state.query = search.value;
    draw();
  });
  draw();

  const standingsSection = el('section', {
    class: 'section league-standings',
    'aria-labelledby': 'league-standings-title',
  }, [
    el('div', { class: 'section__header' }, [
      el('div', {}, [
        el('p', { class: 'eyebrow', text: 'Standings' }),
        el('h2', { class: 'section__title', id: 'league-standings-title', text: '积分榜' }),
      ]),
      el('p', { class: 'section__hint', text: standingsHint }),
    ]),
    toolbar,
    tableMount,
    playerPanel,
  ]);

  // ---- 逐周赛程与赛况 ----
  const rounds = (league.rounds || []).filter(
    (round) => Array.isArray(round.matches) && round.matches.length > 0,
  );

  // 默认展示「最近一个已有完赛结果的轮次」，没有完赛时不筛选
  const isFinishedMatch = (match) =>
    ['completed', 'draw'].includes(String(match?.status || '').toLowerCase());
  const roundsWithResults = rounds.filter((round) => (round.matches || []).some(isFinishedMatch));
  const defaultRoundId = roundsWithResults.length
    ? roundsWithResults[roundsWithResults.length - 1].id
    : 'all';

  const scheduleBody = el('div', {
    class: 'league-matchweeks__body',
    id: 'league-matchweeks-body',
  });

  const scheduleSection = el('section', {
    class: 'section league-matchweeks',
    'aria-labelledby': 'league-matchweeks-title',
  });

  const scheduleHint = el('p', {
    class: 'section__hint',
    text: rounds.length
      ? `${rounds.length} 轮 · ${summary.total} 场 · 已完成 ${summary.finished} 场`
      : '赛程与比分待录入',
  });
  const scheduleAside = el('div', { class: 'section__aside' }, [scheduleHint]);

  const scheduleHeader = el('div', { class: 'section__header' }, [
    el('div', {}, [
      el('p', { class: 'eyebrow', text: 'Schedule & Results' }),
      el('h2', {
        class: 'section__title',
        id: 'league-matchweeks-title',
        text: '逐周赛程与赛况',
      }),
    ]),
    scheduleAside,
  ]);
  scheduleSection.append(scheduleHeader);

  if (rounds.length === 0) {
    scheduleBody.append(
      emptyState({
        title: '赛程数据待录入',
        text: '逐场赛程与比分录入后，将按轮次显示比赛卡片，并自动重算上方积分榜。',
      }),
    );
  } else {
    const grid = el('div', { class: 'match-grid' });
    const renderRound = (roundId) => {
      const selected = roundId === 'all'
        ? rounds
        : rounds.filter((round) => round.id === roundId);
      const cards = selected.flatMap((round) =>
        (round.matches || []).map((match) =>
          createMatchCard(
            match,
            { stageName: league.shortName, roundName: round.label, date: round.date },
            (item, context) => openMatchWithHash(item, context),
          ),
        ),
      );
      grid.replaceChildren(...cards);
    };
    const tabs = createTabs({
      items: [
        { id: 'all', label: '全部' },
        ...rounds.map((round) => ({ id: round.id, label: round.label })),
      ],
      initial: defaultRoundId,
      label: '联赛轮次切换',
      onChange: renderRound,
    });
    scheduleBody.append(tabs.element, grid);
    renderRound(defaultRoundId);

    // 收起 / 展开整块赛程
    const toggle = el('button', {
      class: 'btn btn--ghost btn--small',
      type: 'button',
      'aria-controls': 'league-matchweeks-body',
      'aria-expanded': 'true',
      text: '收起',
    });
    const setCollapsed = (collapsed) => {
      scheduleBody.hidden = collapsed;
      toggle.textContent = collapsed ? '展开' : '收起';
      toggle.setAttribute('aria-expanded', String(!collapsed));
    };
    toggle.addEventListener('click', () => setCollapsed(!scheduleBody.hidden));
    scheduleAside.append(toggle);
  }

  scheduleSection.append(scheduleBody);

  const notes = el('section', { class: 'section' }, [
    el('div', { class: 'section__header' }, [
      el('h2', { class: 'section__title', text: '补充说明' }),
      el('p', { class: 'section__hint', text: '积分、排名与升降级规则' }),
    ]),
    el('div', { class: 'league-note', text: league.notes || '暂无补充说明。' }),
  ]);

  setPageTitle(league.shortName);
  container.replaceChildren(header, standingsSection, scheduleSection, notes);
}

function formatDiff(value) {
  if (!Number.isFinite(Number(value))) return '—';
  const number = Number(value);
  return number >= 0 ? `+${number}` : String(number);
}

async function main() {
  const { container } = mountShell({ activePath: 'events/' });
  container.replaceChildren(loadingState('正在加载联赛积分榜…'));
  try {
    const league = await loadLeagueByRoute(currentPath());
    if (!league) {
      container.replaceChildren(
        emptyState({
          title: '未找到该联赛',
          text: '链接可能已更新，请返回赛事总览。',
          action: el('a', { class: 'btn', href: sitePath('events/'), text: '返回赛事总览' }),
        }),
      );
      return;
    }
    renderLeague(league, container);
    // 带 #match=<id> 时直达该场比赛
    openMatchFromHash((matchId) => findLeagueMatch(league, matchId));
  } catch (error) {
    setError(container, error);
  }
}

main();

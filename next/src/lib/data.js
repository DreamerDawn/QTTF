import siteJson from '../data/site.json';
import { rootPath, sitePath } from './router.js';

/** 站点数据很小，静态导入即可在首屏立即渲染导航和页脚。 */
export const site = siteJson;

/**
 * 数据加载分两层：
 * 1) 元信息（赛事/联赛列表、轮次、名单）首屏内联，体积小，保证列表页立即渲染；
 * 2) 逐场比赛文件按需动态加载，只在打开某场赛事/联赛详情页时拉取，
 *    避免每个页面都下载全站比赛数据（含逐球日志）。
 */
const eventIndexModules = import.meta.glob('../data/events/index.json', {
  eager: true,
  import: 'default',
});
const eventModules = import.meta.glob('../data/events/*/event.json', {
  eager: true,
  import: 'default',
});
const eventMatchLoaders = import.meta.glob('../data/events/*/matches/*.json', {
  import: 'default',
});
const leagueRoundModules = import.meta.glob('../data/leagues/*/rounds.json', {
  eager: true,
  import: 'default',
});
const leagueMatchLoaders = import.meta.glob('../data/leagues/*/matches/*.json', {
  import: 'default',
});

const cache = {
  events: null,
  leagues: null,
  rankings: null,
  /** 详情页数据按 id 缓存，返回已解析的比赛数组 */
  eventDetails: new Map(),
  leagueDetails: new Map(),
};

export function resetDataCache() {
  cache.events = null;
  cache.leagues = null;
  cache.rankings = null;
  cache.eventDetails.clear();
  cache.leagueDetails.clear();
}

/** 把 event.json 里各阶段的比赛 id 摊平出来（兼容已内联成对象的情况）。 */
function stageMatchIds(event) {
  const ids = [];
  const collect = (stages) => (stages || []).forEach((stage) => {
    const blocks = stage.type === 'group' ? stage.groups : stage.rounds;
    (blocks || []).forEach((block) => {
      (block.matches || []).forEach((match) => {
        const id = typeof match === 'string' ? match : match?.id;
        if (id) ids.push(id);
      });
    });
  });
  collect(event.stages);
  (event.categories || []).forEach((category) => collect(category.stages));
  return ids;
}

/** 取出某个目录下的按需加载器，键为文件名（不含 .json）。 */
function loadersUnder(modules, prefix) {
  const map = new Map();
  Object.entries(modules).forEach(([file, load]) => {
    if (!file.startsWith(prefix) || !file.endsWith('.json')) return;
    map.set(file.slice(prefix.length, -'.json'.length), load);
  });
  return map;
}

async function resolveMatches(owner, prefix, ids, modules) {
  const loaders = loadersUnder(modules, prefix);
  const unique = [...new Set(ids)];
  const loaded = await Promise.all(
    unique.map(async (id) => {
      const load = loaders.get(id);
      if (!load) throw new Error(`缺少比赛文件：${prefix}${id}.json（来自 ${owner}）`);
      return [id, await load()];
    }),
  );
  return new Map(loaded);
}

function hydrateEvent(event, matchMap) {
  const hydrateStages = (stages) =>
    (stages || []).map((stage) => {
      const blockKey = stage.type === 'group' ? 'groups' : 'rounds';
      const blocks = (stage[blockKey] || []).map((block) => ({
        ...block,
        matches: (block.matches || []).map((matchId) => {
          const match = matchMap.get(matchId);
          if (!match) throw new Error(`赛事 ${event.id} 缺少比赛文件：${matchId}`);
          return match;
        }),
      }));
      return { ...stage, [blockKey]: blocks };
    });

  return {
    ...event,
    stages: hydrateStages(event.stages),
    categories: (event.categories || []).map((category) => ({
      ...category,
      stages: hydrateStages(category.stages),
    })),
  };
}

/** 已录入场次：按比赛 id 去重统计（不加载比赛内容，元信息即可）。 */
export function countRecordedMatches(event) {
  return new Set(stageMatchIds(event)).size;
}

/** 元信息层：赛事列表、阶段与比赛 id，不加载比赛内容。 */
export async function loadEvents() {
  if (!cache.events) {
    const index = eventIndexModules['../data/events/index.json'];
    if (!index) throw new Error('缺少 events/index.json');
    const events = (index.events || []).map((entry) => {
      const event = eventModules[`../data/events/${entry.file}`];
      if (!event) throw new Error(`缺少赛事文件：${entry.file}`);
      return event;
    });
    cache.events = Promise.resolve({
      schemaVersion: index.schemaVersion,
      groups: index.groups || [],
      events,
    });
  }
  return cache.events;
}

/** 详情层：加载指定赛事的全部比赛并回填到阶段里。 */
export async function loadEventByRoute(route) {
  const data = await loadEvents();
  const event = findEventByRoute(data, route);
  if (!event) return null;
  if (!cache.eventDetails.has(event.id)) {
    const promise = resolveMatches(
      event.id,
      `../data/events/${event.id}/matches/`,
      stageMatchIds(event),
      eventMatchLoaders,
    ).then((matchMap) => hydrateEvent(event, matchMap));
    cache.eventDetails.set(event.id, promise);
  }
  return cache.eventDetails.get(event.id);
}

/** 联赛元信息：轮次里保留比赛 id，不加载比赛内容。 */
function buildLeagueMeta(league, roundModule) {
  const inline = (league.matchweeks || []).map((week, index) => ({
    id: week.id || `week-${index}`,
    label: week.label,
    date: week.date ?? null,
    matches: week.matches || [],
  }));

  const raw = roundModule?.rounds;
  const rounds = Array.isArray(raw) && raw.length ? raw : inline;
  const roster = (league.standings || []).map((row) => row.team).filter(Boolean);

  return {
    ...league,
    rounds,
    roster,
    // 逐场数据是否就位：决定展示计算值还是手填快照
    hasMatchData: rounds.some((round) =>
      (round.matches || []).some((match) => (typeof match === 'string' ? true : Boolean(match?.id)))),
  };
}

export async function loadLeagues() {
  if (!cache.leagues) {
    cache.leagues = import('../data/leagues.json').then((module) => {
      const roundByLeague = new Map();
      Object.entries(leagueRoundModules).forEach(([file, payload]) => {
        const matched = file.match(/\/data\/leagues\/([^/]+)\/rounds\.json$/);
        if (matched) roundByLeague.set(matched[1], payload);
      });

      return {
        ...module.default,
        leagues: (module.default.leagues || []).map((league) =>
          buildLeagueMeta(league, roundByLeague.get(league.id))),
      };
    });
  }
  return cache.leagues;
}

/** 联赛详情：加载该联赛的比赛并回填到轮次里。 */
export async function loadLeagueByRoute(route) {
  const data = await loadLeagues();
  const league = findLeagueByRoute(data, route);
  if (!league) return null;
  if (!cache.leagueDetails.has(league.id)) {
    const ids = (league.rounds || []).flatMap((round) =>
      (round.matches || []).map((match) => (typeof match === 'string' ? match : match?.id)).filter(Boolean));
    const promise = resolveMatches(
      league.id,
      `../data/leagues/${league.id}/matches/`,
      ids,
      leagueMatchLoaders,
    ).then((matchMap) => {
      const rounds = (league.rounds || []).map((round) => ({
        ...round,
        matches: (round.matches || []).map((match) => {
          if (typeof match !== 'string') return match;
          const resolved = matchMap.get(match);
          if (!resolved) throw new Error(`联赛 ${league.id} 缺少比赛文件：${match}`);
          return resolved;
        }),
      }));
      return { ...league, rounds };
    });
    cache.leagueDetails.set(league.id, promise);
  }
  return cache.leagueDetails.get(league.id);
}

export async function loadRankings() {
  if (!cache.rankings) {
    cache.rankings = import('../data/rankings.json').then((module) => module.default);
  }
  return cache.rankings;
}

export async function loadHomeData() {
  const [events, leagues, rankings] = await Promise.all([
    loadEvents(),
    loadLeagues(),
    loadRankings(),
  ]);
  return { events, leagues, rankings };
}

export function normalizeRoute(route = '') {
  return String(route)
    .replace(/^\/+/, '')
    .replace(/index\.html$/, '')
    .replace(/\/?$/, '/');
}

export function findEvent(eventsData, id) {
  return eventsData.events.find((event) => event.id === id) || null;
}

export function findEventByRoute(eventsData, route) {
  const target = normalizeRoute(route);
  return eventsData.events.find((event) => normalizeRoute(event.route) === target) || null;
}

export function findLeague(leaguesData, id) {
  return leaguesData.leagues.find((league) => league.id === id) || null;
}

export function findLeagueByRoute(leaguesData, route) {
  const target = normalizeRoute(route);
  return leaguesData.leagues.find((league) => normalizeRoute(league.route) === target) || null;
}

export function findSnapshot(rankingsData, id) {
  return rankingsData.snapshots.find((snapshot) => snapshot.id === id) || null;
}

export function findSnapshotByRoute(rankingsData, route) {
  const target = normalizeRoute(route);
  return rankingsData.snapshots.find((snapshot) => normalizeRoute(snapshot.route) === target) || null;
}

export function latestSnapshot(rankingsData) {
  return (
    findSnapshot(rankingsData, rankingsData.current) ||
    rankingsData.snapshots.find((snapshot) => snapshot.status === 'published') ||
    rankingsData.snapshots[0] ||
    null
  );
}

export function eventHref(event) {
  return sitePath(event.route);
}

export function leagueHref(league) {
  return sitePath(league.route);
}

export function snapshotHref(snapshot) {
  return sitePath(snapshot.route);
}

export function homeSlides() {
  return site.home.slides.map((slide) => ({
    ...slide,
    href: sitePath(slide.path),
  }));
}

/**
 * 首页「实用工具」清单。
 * 工具本身是独立静态页面，部署在仓库根（next/ 之外），所以用 rootPath 而不是 sitePath。
 */
export function homeTools() {
  const tools = site.home.tools;
  if (!tools?.items?.length) return { ...tools, items: [] };
  return {
    ...tools,
    items: tools.items.map((item) => ({ ...item, href: rootPath(item.path) })),
  };
}

export function seedsFromRankings(rankingsData, limit = site.home.seedCount || 8) {
  const latest = latestSnapshot(rankingsData);
  if (!latest) return [];
  return latest.rows.slice(0, limit).map((row) => ({
    rank: row.rank,
    name: row.player,
    points: row.points,
    movement: row.movement,
  }));
}

/** 赛事总览的四个系列卡片，自动合并同组赛事与联赛。 */
export function groupSummaries(eventsData, leaguesData) {
  return eventsData.groups.map((group) => {
    const events = eventsData.events
      .filter((event) => event.group === group.id)
      .map((event) => ({
        kind: 'event',
        id: event.id,
        title: event.meta.name,
        subtitle: event.meta.fullName,
        description: event.meta.description,
        status: event.status,
        phase: event.meta.phase || null,
        dateRange: event.meta.dateRange,
        href: eventHref(event),
        searchText: [
          event.meta.name,
          event.meta.fullName,
          event.meta.description,
          event.meta.format,
        ]
          .filter(Boolean)
          .join(' '),
      }));

    const leagues = leaguesData.leagues
      .filter((league) => league.group === group.id)
      .map((league) => ({
        kind: 'league',
        id: league.id,
        title: `${league.shortName} · ${league.name}`,
        subtitle: `${league.tier} · ${league.round}`,
        description: '',
        status: league.status,
        dateRange: null,
        href: leagueHref(league),
        searchText: [league.name, league.shortName, league.tier, league.group]
          .filter(Boolean)
          .join(' '),
      }));

    return {
      ...group,
      items: [...leagues, ...events],
    };
  });
}

export function groupItemsSearchText(group) {
  return [group.name, group.description, ...group.items.map((item) => item.searchText)]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

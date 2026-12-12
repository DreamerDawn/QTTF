import { mountShell, setPageTitle } from '../components/layout.js';
import { createGuTrophy } from '../components/gu-trophy.js';
import { createHighlightSection } from '../components/highlight-card.js';
import { highlightMatches, matchesOnThisDay } from '../lib/history-highlights.js';
// 构建期生成的比赛摘要索引（轻量，仅首页使用）
import highlightIndex from '../data/events/highlights.json';
import { createTabs } from '../components/tabs.js';
import { createVisitCounter } from '../components/visit-counter.js';
import { loadingState, setError } from '../components/status.js';
import { el } from '../lib/dom.js';
import { englishSeason } from '../lib/format.js';
import { sitePath } from '../lib/router.js';
import {
  countRecordedMatches,
  homeSlides,
  homeTools,
  latestSnapshot,
  loadHomeData,
  seedsFromRankings,
  site,
} from '../lib/data.js';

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

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** 轮播大卡片的日期写法：DD MON — DD MON，如 08 APR — 21 MAY。 */
function slideDateRange(event) {
  const part = (value) => {
    const matched = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!matched) return '';
    const month = MONTHS[Number(matched[2]) - 1];
    return month ? `${matched[3]} ${month}` : '';
  };
  const start = part(event?.meta?.dateRange?.start);
  const end = part(event?.meta?.dateRange?.end);
  return start && end ? `${start} — ${end}` : '';
}

const DATE_CHIP = /^(\d{2}\.\d{2}-\d{2}\.\d{2}|\d{2} [A-Z]{3} — \d{2} [A-Z]{3})$/;

/**
 * 轮播卡片上的元信息。用实时数据覆盖静态文案，
 * 避免首页写着「1 场已录入」而赛事页已经有 13 场。
 */
function slideMeta(slide, event) {
  const items = [...(slide.meta || [])];
  if (!event) return items;
  if (slide.feature !== 'qttc' && slide.feature !== 'xtcf') return items;
  const range = slideDateRange(event);
  const count = countRecordedMatches(event);
  return items.map((item) => {
    if (DATE_CHIP.test(item) && range) return range;
    if (/场已录入$/.test(item)) return `${count} 场已录入`;
    return item;
  });
}

function card({ title, accent, body, actions, label, index }) {
  return el('article', {
    class: `card feature-card feature-card--${accent}`,
    'aria-label': label || title,
    dataset: { index: String(index).padStart(2, '0') },
  }, [
    el('div', { class: 'feature-card__body' }, [
      el('h2', { class: 'card__title', text: title }),
      el('div', { class: 'card__body mt-2' }, body),
    ]),
    el('div', { class: 'card__footer' }, actions),
  ]);
}

/** 单个工具的详情卡：名称、说明、能力点、打开按钮。 */
function toolPanel(tool) {
  return el('div', { class: `tool-panel tool-panel--${tool.accent || 'blue'}` }, [
    el('div', { class: 'tool-panel__head' }, [
      el('div', {}, [
        el('p', { class: 'eyebrow', text: tool.english || 'QTTF Tool' }),
        el('h3', { class: 'tool-panel__title', text: tool.name }),
      ]),
      el('span', { class: 'tool-panel__badge', text: '纯静态' }),
    ]),
    el('p', { class: 'tool-panel__desc', text: tool.description }),
    (tool.highlights || []).length
      ? el('ul', { class: 'tool-panel__points' }, tool.highlights.map((point) =>
          el('li', { text: point }),
        ))
      : null,
    el('div', { class: 'tool-panel__actions' }, [
      el('a', {
        class: 'btn',
        href: tool.href,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: '打开工具',
      }),
      el('span', { class: 'tool-panel__path', text: tool.path }),
    ]),
  ]);
}

/** 首页「实用工具」板块：一组 tab，每个 tab 放一个工具的入口卡。 */
function toolsSection(tools) {
  const items = tools?.items || [];
  if (!items.length) return null;

  const panels = items.map((tool, index) => {
    const panel = el('div', {
      class: 'tool-panel-wrap',
      id: `tool-panel-${tool.id}`,
      role: 'tabpanel',
      'aria-labelledby': `tab-tool-${tool.id}`,
    });
    if (index !== 0) panel.hidden = true;
    panel.append(toolPanel(tool));
    return panel;
  });

  const tabs = createTabs({
    items: items.map((tool) => ({
      id: `tool-${tool.id}`,
      label: tool.name,
      controls: `tool-panel-${tool.id}`,
    })),
    initial: `tool-${items[0].id}`,
    label: '工具切换',
    onChange: (id) => {
      panels.forEach((panel, index) => {
        panel.hidden = `tool-${items[index].id}` !== id;
      });
    },
  });

  const heading = el('h2', { class: 'section__title', id: 'home-tools-title', text: tools.title || '实用工具' });
  if (tools.titleSuffix) {
    heading.append(el('span', { class: 'home-tools__suffix', text: tools.titleSuffix }));
  }

  return el('section', { class: 'section home-tools', 'aria-labelledby': 'home-tools-title' }, [
    el('div', { class: 'section__header' }, [
      el('div', {}, [
        el('p', { class: 'eyebrow', text: tools.eyebrow || 'Toolbox' }),
        heading,
      ]),
      el('p', { class: 'section__hint', text: tools.hint || '' }),
    ]),
    el('div', { class: 'home-tools__tabs' }, [tabs.element]),
    ...panels,
  ]);
}

/** 首页联赛卡片文案：人数与轮次从数据推导，避免写死后与数据脱节。 */
function qslSummary(league) {
  if (!league) return '积分榜与逐轮赛程同步更新。';
  const players = (league.roster || league.standings || []).length;
  const rounds = (league.rounds || []).length;
  if (players && rounds) return `${players} 位选手、${rounds} 轮单循环，积分榜与逐轮赛程同步更新。`;
  if (players) return `${players} 位选手，积分榜与逐轮赛程同步更新。`;
  return '积分榜与逐轮赛程同步更新。';
}

function renderHome(data, container) {
  const { events, leagues, rankings } = data;
  const slides = homeSlides();
  const latest = latestSnapshot(rankings);
  const seeds = seedsFromRankings(rankings, site.home.seedCount || 8);
  const qttc2026Event = events.events.find((event) => event.id === 'qttc-2026');
  const qttcEvent = events.events.find((event) => event.id === 'qttc-2025');
  const xtcEvent = events.events.find((event) => event.id === 'xtcf-2026');
  const qsl = leagues.leagues.find(
    (league) => league.shortName === 'QSL' && league.status !== 'archived',
  );
  const qcl = leagues.leagues.find(
    (league) => league.shortName === 'QCL' && league.status !== 'archived',
  );

  const carousel = el('section', {
    class: 'hero-carousel',
    'aria-roledescription': 'carousel',
    'aria-label': '首页轮播',
  });
  const track = el('div', { class: 'carousel__track' });
  slides.forEach((slide, index) => {
    const article = el('article', {
      class: `carousel__slide hero--${slide.theme || 'navy'}${index === 0 ? ' is-active' : ''}`,
      'aria-hidden': index === 0 ? 'false' : 'true',
      'aria-label': `${index + 1} / ${slides.length}`,
    });
    if (slide.feature === 'qttc' || slide.feature === 'xtcf') {
      const titleWords = (slide.englishTitle || 'TWICE THE TRIUMPH').split(' ');
      const titleTail = titleWords.pop();
      article.classList.add('carousel__slide--qttc');
      if (slide.feature === 'xtcf') article.classList.add('carousel__slide--xtcf');
      article.append(
        el('div', { class: 'carousel__qttc-copy' }, [
          el('span', { class: 'carousel__eyebrow', text: slide.kicker }),
          el('h2', { class: 'carousel__title carousel__qttc-title' }, [
            el('span', { text: titleWords.join(' ') }),
            el('span', { text: titleTail }),
          ]),
          el('p', { class: 'carousel__desc', text: slide.description }),
          el('div', { class: 'carousel__qttc-meta' }, slideMeta(slide, slide.feature === 'xtcf' ? xtcEvent : qttc2026Event).map((item) =>
            el('span', { class: 'carousel__qttc-chip', text: item }),
          )),
          el('div', { class: 'carousel__actions' }, [
            el('a', { class: 'btn', href: sitePath(slide.path), text: '查看赛事' }),
          ]),
        ]),
        el('div', { class: 'carousel__qttc-art', 'aria-hidden': 'true' },
          slide.feature === 'xtcf'
            ? [
                el('span', { class: 'carousel__xtcf-ball' }),
                el('span', { class: 'carousel__xtcf-year', text: '26' }),
                el('span', { class: 'carousel__qttc-caption', text: 'QTTF / XTC' }),
              ]
            : [
                el('span', { class: 'carousel__qttc-year', text: '26' }),
                createGuTrophy({ className: 'carousel__qttc-trophy' }),
                el('span', { class: 'carousel__qttc-caption', text: 'QTTF / 26' }),
              ],
        ),
      );
    } else {
      article.append(
        el('span', { class: 'carousel__index', text: `0${index + 1}` }),
        el('span', { class: 'carousel__eyebrow', text: 'QTTF 赛事与排名' }),
        el('h2', { class: 'carousel__title', text: slide.title }),
        el('p', { class: 'carousel__desc', text: slide.description }),
        el('div', { class: 'carousel__actions' }, [
          el('a', { class: 'btn', href: sitePath(slide.path), text: '了解更多' }),
        ]),
      );
    }
    track.append(article);
  });

  const prev = el('button', {
    class: 'btn btn--icon',
    type: 'button',
    'aria-label': '上一张',
    text: '‹',
  });
  const next = el('button', {
    class: 'btn btn--icon',
    type: 'button',
    'aria-label': '下一张',
    text: '›',
  });
  const dots = el('div', { class: 'carousel__dots' });
  const dotButtons = slides.map((slide, index) =>
    el('button', {
      class: 'carousel__dot',
      type: 'button',
      'aria-label': `显示第 ${index + 1} 张：${slide.title}`,
      'aria-current': index === 0 ? 'true' : 'false',
    }),
  );
  dotButtons.forEach((dot) => dots.append(dot));
  const controls = el('div', { class: 'carousel__controls' }, [prev, next, dots]);
  carousel.append(track, controls);

  let current = 0;
  let timer = null;
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  const show = (index) => {
    current = (index + slides.length) % slides.length;
    Array.from(track.children).forEach((slide, slideIndex) => {
      const active = slideIndex === current;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    dotButtons.forEach((dot, dotIndex) => {
      dot.setAttribute('aria-current', dotIndex === current ? 'true' : 'false');
    });
  };
  const start = () => {
    if (media.matches) return;
    stop();
    timer = window.setInterval(() => show(current + 1), 8000);
  };
  const stop = () => {
    if (timer) window.clearInterval(timer);
    timer = null;
  };
  prev.addEventListener('click', () => {
    show(current - 1);
    start();
  });
  next.addEventListener('click', () => {
    show(current + 1);
    start();
  });
  dotButtons.forEach((dot, index) =>
    dot.addEventListener('click', () => {
      show(index);
      start();
    }),
  );
  carousel.addEventListener('mouseenter', stop);
  carousel.addEventListener('mouseleave', start);
  carousel.addEventListener('focusin', stop);
  carousel.addEventListener('focusout', start);
  start();

  const eventItems = [qttc2026Event, qttcEvent, xtcEvent].filter(Boolean).map((event) => {
    const group = events.groups.find((item) => item.id === event.group);
    const isQttc2026 = event.id === 'qttc-2026';
    const isXtc = event.id === 'xtcf-2026';
    const rangeTag = dateRangeTag(event);
    return el('div', { class: `event-mini${isQttc2026 ? ' event-mini--qttc' : ''}` }, [
      el('a', {
        class: 'event-mini__title',
        href: sitePath(event.route),
        text: event.meta.name,
      }),
      el('p', {
        class: 'event-mini__desc',
        text: isQttc2026 || isXtc
          ? event.meta.fullName
          : event.status === 'coming-soon'
            ? '档案整理中，稍后开放完整赛果。'
            : group?.description,
      }),
      isQttc2026 && rangeTag
        ? el('span', { class: 'event-mini__tag', text: `${rangeTag} · 进行中` })
        : isXtc && rangeTag
          ? el('span', { class: 'event-mini__tag', text: `${rangeTag} · 已结束` })
          : null,
    ]);
  });

  const featureWho = card({
    title: '我们是谁',
    accent: 'blue',
    label: '我们是谁',
    index: 1,
    body: el('p', { text: site.about.intro }),
    actions: el('a', { class: 'btn', href: sitePath('about/'), text: '了解协会' }),
  });

  const featureEvents = card({
    title: '赛事分类',
    accent: 'forest',
    label: '赛事分类',
    index: 2,
    body: el('div', { class: 'event-mini-list' }, eventItems),
    actions: el('a', { class: 'btn', href: sitePath('events/'), text: '查看全部赛事' }),
  });

  const seedList = el('div', { class: 'seed-list' });
  if (seeds.length) {
    seeds.forEach((seed) => {
      seedList.append(
        el('div', { class: 'seed-row' }, [
          el('span', { class: 'seed-row__rank', text: String(seed.rank) }),
          el('span', { class: 'seed-row__points', text: String(seed.points ?? '—') }),
          el('span', { class: 'seed-row__name', text: seed.name }),
        ]),
      );
    });
  } else {
    seedList.append(el('p', { class: 'muted', text: '暂无排名数据。' }));
  }

  const featureSeeds = card({
    title: '种子选手',
    accent: 'green',
    label: '种子选手',
    index: 3,
    body: el('div', {}, [
      el('p', { class: 'muted', text: latest ? `来自 ${latest.label} 全性别组排名前 ${seeds.length} 名。` : '排名数据待更新。' }),
      seedList,
    ]),
    actions: el('a', { class: 'btn', href: sitePath('rankings/'), text: '查看完整排名' }),
  });

  const featureContact = card({
    title: '联系我们',
    accent: 'amber',
    label: '联系我们',
    index: 4,
    body: el('div', {}, [
      el('p', { text: site.contact.note }),
      el('div', { class: 'contact-lines' }, [
        el('div', {}, [
          el('span', { text: '邮箱：' }),
          el('a', { href: `mailto:${site.contact.email}`, text: site.contact.email }),
        ]),
        el('div', {}, [
          el('span', { text: 'B站：' }),
          el('a', {
            href: site.contact.bilibili,
            target: '_blank',
            rel: 'noopener noreferrer',
            text: site.contact.bilibiliLabel,
          }),
        ]),
      ]),
    ]),
    actions: el('a', { class: 'btn', href: sitePath('contact/'), text: '联系方式' }),
  });

  const features = el('section', { class: 'home-features', 'aria-label': 'QTTF 导览' }, [
    featureWho,
    featureEvents,
    featureSeeds,
    featureContact,
  ]);

  const intro = el('section', { class: 'section', 'aria-label': '当前赛季' }, [
    el('div', { class: 'section__header' }, [
      el('div', {}, [
        el('p', { class: 'eyebrow', text: englishSeason(qsl?.season) }),
        el('h2', { class: 'section__title', text: '赛季进行中' }),
      ]),
      el('p', {
        class: 'section__hint',
        text: qsl ? `${qsl.round} · 更新于 ${qsl.lastUpdated}` : '联赛数据待更新',
      }),
    ]),
    el('div', { class: 'grid grid--two' }, [
      el('a', { class: 'card card--interactive', href: sitePath('events/league/qsl/') }, [
        el('p', { class: 'eyebrow', text: 'QSL · 顶级联赛' }),
        el('h3', { class: 'card__title mt-2', text: '丘超联赛积分榜' }),
        el('p', { class: 'card__body mt-2', text: qslSummary(qsl) }),
      ]),
      el('a', { class: 'card card--interactive', href: sitePath('events/league/qcl/') }, [
        el('p', { class: 'eyebrow', text: 'QCL · 次级联赛' }),
        el('h3', { class: 'card__title mt-2', text: '丘冠联赛积分榜' }),
        el('p', { class: 'card__body mt-2', text: qslSummary(qcl) }),
      ]),
    ]),
  ]);

  setPageTitle('首页');
  container.replaceChildren(
    el('h1', { class: 'visually-hidden', text: `${site.site.name} · ${site.site.fullName}` }),
    carousel,
    ...highlightSections(highlightIndex),
    features,
    toolsSection(homeTools()),
    intro,
  );
}

/**
 * 首页两张滚动大卡片：
 * - 历史上的今天：往年同月同日的比赛，没有则整块不渲染
 * - 精彩比赛回顾：深轮次或打满决胜局的比赛，按当天日期固定一批
 *
 * 数据来自构建期生成的 highlights.json 摘要索引，
 * 比赛详情（含逐球日志）只在打开详情页时才加载。
 */
function highlightSections(entries) {
  const today = new Date();
  const dayLabel = `${today.getMonth() + 1} 月 ${today.getDate()} 日`;

  // 这两块是附加内容：任何异常都不应连累首页其余部分。
  try {
    const history = createHighlightSection({
      variant: 'history',
      eyebrow: 'On This Day',
      title: '历史上的今天',
      hint: `${dayLabel} · 往年的同一天`,
      items: matchesOnThisDay(entries, today),
    });

    const review = createHighlightSection({
      variant: 'review',
      eyebrow: 'Best Matches',
      title: '精彩比赛回顾',
      hint: '每日随机 2 场',
      items: highlightMatches(entries, today, 2),
    });

    return [history, review].filter(Boolean);
  } catch (error) {
    console.warn('首页精选卡片渲染失败，已跳过：', error);
    return [];
  }
}

async function main() {
  const { container } = mountShell({
    activePath: '',
    footerExtras: createVisitCounter(),
  });
  container.replaceChildren(loadingState('正在加载首页…'));
  try {
    const data = await loadHomeData();
    renderHome(data, container);
  } catch (error) {
    setError(container, error);
  }
}

main();

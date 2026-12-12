import { el } from '../lib/dom.js';
import { sitePath } from '../lib/router.js';

function playerRow(name, games, highlight) {
  return el('div', { class: `highlight-tile__player${highlight ? ' is-winner' : ''}` }, [
    el('span', { class: 'highlight-tile__player-name', text: name || '—' }),
    el('span', { class: 'highlight-tile__player-games', text: games === null ? '—' : String(games) }),
  ]);
}

function buildTile(entry, variant) {
  const players = entry.players || [];
  const score = entry.score || {};
  const wonFirst = Number(score.gamesWon);
  const lostFirst = Number(score.gamesLost);
  const isDraw = String(entry.status || '').toLowerCase() === 'draw';

  // 「历史上的今天」用「N 年前」交代时间关系；「精彩比赛回顾」不再挂轮次标签。
  const badges = variant === 'history'
    ? [entry.yearsAgo === 1 ? '1 年前' : `${entry.yearsAgo} 年前`]
    : null;

  const context = [entry.eventName, entry.categoryName].filter(Boolean).join(' · ');

  const meta = variant === 'history'
    ? `${entry.dateLabel} · 同日`
    : `${entry.dateLabel || '日期待定'}${entry.stageName ? ` · ${entry.stageName}` : ''}`;

  // 直接落到该场详情：赛事页读取 #match=<id> 后自动打开弹窗。
  // 这里内联拼 hash，避免把详情弹窗的代码拉进首页包。
  const href = entry.id
    ? `${sitePath(entry.route)}#match=${encodeURIComponent(entry.id)}`
    : sitePath(entry.route);

  return el('a', {
    class: `highlight-tile highlight-tile--${variant}`,
    href,
    'aria-label': `${entry.eventName} ${entry.roundName}，${players.join(' 对 ')}，比分 ${wonFirst ?? 0}–${lostFirst ?? 0}`,
  }, [
    badges?.length
      ? el('span', { class: 'highlight-tile__badges' }, badges.map((badge) =>
        el('span', { class: 'highlight-tile__badge', text: badge })))
      : null,
    el('span', { class: 'highlight-tile__context', text: context }),
    el('span', { class: 'highlight-tile__round', text: entry.roundName || entry.stageName || '比赛' }),
    el('span', { class: 'highlight-tile__board' }, [
      playerRow(players[0], Number.isFinite(wonFirst) ? wonFirst : null, !isDraw && wonFirst > lostFirst),
      playerRow(players[1], Number.isFinite(lostFirst) ? lostFirst : null, !isDraw && lostFirst > wonFirst),
    ]),
    el('span', { class: 'highlight-tile__meta', text: meta }),
  ]);
}

/**
 * 首页横向滚动大卡片：一组可左右滚动的比赛卡片。
 *
 * @param {object} options
 * @param {string} options.variant 'history' | 'review'
 * @param {string} options.eyebrow 小标题
 * @param {string} options.title 标题
 * @param {string} options.hint 右侧说明
 * @param {Array<object>} options.items 已排好序的条目
 */
export function createHighlightSection({ variant, eyebrow, title, hint, items }) {
  if (!Array.isArray(items) || items.length === 0) return null;

  const railLabel = `${title}：可左右滚动浏览`;
  const rail = el('div', {
    class: 'highlight-rail',
    tabindex: '0',
    role: 'group',
    'aria-label': railLabel,
  });
  items.forEach((entry) => rail.append(buildTile(entry, variant)));

  const prev = el('button', {
    class: 'highlight-nav',
    type: 'button',
    'aria-label': '向前浏览',
    text: '‹',
    hidden: '',
  });
  const next = el('button', {
    class: 'highlight-nav',
    type: 'button',
    'aria-label': '向后浏览',
    text: '›',
    hidden: '',
  });

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const scrollByPage = (direction) => {
    const amount = Math.max(240, rail.clientWidth * 0.85) * direction;
    rail.scrollBy({
      left: amount,
      behavior: reduceMotion?.matches ? 'auto' : 'smooth',
    });
  };
  prev.addEventListener('click', () => scrollByPage(-1));
  next.addEventListener('click', () => scrollByPage(1));

  const syncNav = () => {
    const overflowing = rail.scrollWidth - rail.clientWidth > 8;
    prev.hidden = !overflowing || rail.scrollLeft <= 4;
    next.hidden = !overflowing || rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4;
  };
  rail.addEventListener('scroll', syncNav, { passive: true });
  window.addEventListener('resize', syncNav);

  // 标题与内容同处一张卡内，与首页其它卡片（feature-card、tool-panel）保持一致
  const section = el('section', {
    class: `section home-highlights home-highlights--${variant}`,
    'aria-labelledby': `home-highlights-${variant}`,
  }, [
    el('div', { class: 'highlight-card' }, [
      el('div', { class: 'highlight-card__head section__header' }, [
        el('div', {}, [
          el('p', { class: 'eyebrow', text: eyebrow }),
          el('h2', { class: 'section__title', id: `home-highlights-${variant}`, text: title }),
        ]),
        el('p', { class: 'section__hint', text: hint }),
      ]),
      el('div', { class: 'highlight-card__body' }, [
        rail,
        el('div', { class: 'highlight-card__nav' }, [prev, next]),
      ]),
    ]),
  ]);

  // 首次挂载后再判断是否需要显示箭头
  window.requestAnimationFrame(syncNav);

  return section;
}

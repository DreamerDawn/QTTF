import { el } from './dom.js';

/**
 * 站点图标：统一内联 SVG（1em 尺寸、currentColor 描边）。
 *
 * 用 SVG 而不是 emoji/装饰字符，保证跨平台字形一致、可随文字颜色变化，
 * 并且能统一 `aria-hidden`（图标本身不参与朗读，语义靠文字或 aria-label）。
 */
const wrap = (paths) => `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;

export const ICONS = {
  mail: () => wrap('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.6 7.2 8.4 5.6 8.4-5.6"/>'),
  play: () => wrap('<rect x="2.5" y="5" width="19" height="14" rx="3.5"/><path d="m10.4 9.2 4.4 2.8-4.4 2.8z" fill="currentColor" stroke="none"/>'),
  search: () => wrap('<circle cx="11" cy="11" r="6.4"/><path d="m15.8 15.8 4.4 4.4"/>'),
  ball: () => wrap('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16"/><path d="M4.6 9.4c4.9 1.9 9.9 1.9 14.8 0M4.6 14.6c4.9-1.9 9.9-1.9 14.8 0"/>'),
  document: () => wrap('<path d="M14 3.2H7.4A2.2 2.2 0 0 0 5.2 5.4v13.2a2.2 2.2 0 0 0 2.2 2.2h9.2a2.2 2.2 0 0 0 2.2-2.2V8z"/><path d="M13.9 3.4V8h4.6"/><path d="M8.8 13h6.4M8.8 16.6h4.4"/>'),
};

/** 生成携带图标的 span；className 用于复用现有尺寸样式。 */
export function icon(name, className = 'icon') {
  const svg = ICONS[name];
  if (!svg) return null;
  return el('span', { class: className, 'aria-hidden': 'true', html: svg() });
}

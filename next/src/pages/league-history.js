import { mountShell, setPageTitle } from '../components/layout.js';
import { createBadge } from '../components/badge.js';
import { emptyState, loadingState, setError } from '../components/status.js';
import { el } from '../lib/dom.js';
import { sitePath } from '../lib/router.js';
import { leagueHref, loadLeagues } from '../lib/data.js';
import { englishSeason } from '../lib/format.js';

function topRows(league) {
  return [...(league.standings || [])]
    .sort((a, b) => (Number(a.rank) || 0) - (Number(b.rank) || 0))
    .slice(0, 3);
}

function archiveCard(league) {
  const rows = topRows(league);
  const progress = String(league.round || '—').replace(/\s*·\s*已归档$/, '');
  const card = el('a', { class: 'card card--interactive', href: leagueHref(league) }, [
    el('div', { class: 'badge-row' }, [
      createBadge(englishSeason(league.season), 'empty'),
      createBadge('已归档', 'info'),
    ]),
    el('h2', { class: 'card__title mt-2', text: league.name }),
    el('p', {
      class: 'card__body mt-2',
      text: `${league.shortName} · ${league.tier} · ${league.format || '单循环'}`,
    }),
    el('p', {
      class: 'section__hint mt-2',
      text: `存档时进度：${progress} · 存档于 ${league.archivedAt || league.lastUpdated || '—'}`,
    }),
  ]);

  if (rows.length) {
    card.append(
      el('p', { class: 'section__hint mt-4', text: '存档时积分前三' }),
      el(
        'ol',
        { class: 'archive-podium' },
        rows.map((row) =>
          el('li', { class: 'archive-podium__item' }, [
            el('span', { class: 'archive-podium__rank', text: String(row.rank ?? '—') }),
            el('span', { class: 'archive-podium__name', text: row.team || '—' }),
            el('span', { class: 'archive-podium__points', text: `${row.points ?? 0} 分` }),
          ]),
        ),
      ),
    );
  }

  return card;
}

function renderArchive(container, leagues) {
  const archived = (leagues.leagues || []).filter((league) => league.status === 'archived');
  const header = el('section', { class: 'section' }, [
    el('div', { class: 'page-intro' }, [
      el('a', { class: 'section__hint', href: sitePath('events/'), text: '← 返回赛事总览' }),
      el('p', { class: 'eyebrow mt-4', text: 'League Archive' }),
      el('h1', { text: '联赛历史存档' }),
      el('p', {
        text: '已结束赛季的联赛积分榜与赛程整体移入存档，仍可逐场查看。新赛季在赛事总览的「班级联赛」中。',
      }),
    ]),
  ]);

  if (!archived.length) {
    container.replaceChildren(
      header,
      emptyState({ title: '暂无存档联赛', text: '赛季结束后，联赛会整体移入这里。' }),
    );
    return;
  }

  const counts = archived.reduce((sum, league) => sum + (league.standings?.length || 0), 0);
  const list = el(
    'section',
    { class: 'section' },
    [
      el('div', { class: 'section__header' }, [
        el('div', {}, [
          el('p', { class: 'eyebrow', text: 'Archive' }),
          el('h2', { class: 'section__title', text: '已归档赛季' }),
        ]),
        el('p', { class: 'section__hint', text: `${archived.length} 个联赛 · ${counts} 条积分记录` }),
      ]),
      el('div', { class: 'grid grid--two' }, archived.map(archiveCard)),
    ],
  );

  setPageTitle('联赛历史存档');
  container.replaceChildren(header, list);
}

async function main() {
  const { container } = mountShell({ activePath: 'events/' });
  container.replaceChildren(loadingState('正在加载联赛存档…'));
  try {
    const leagues = await loadLeagues();
    renderArchive(container, leagues);
  } catch (error) {
    setError(container, error);
  }
}

main();
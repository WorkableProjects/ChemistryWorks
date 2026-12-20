// The Today strip (#110 8.1): what to do now, on top of the student home. The rules (order, dedupe, limit) are in
// js/lib/today.js buildTodayFull(); this file draws them.
//   - Due and overdue work reuses the Up next row, so a student opens it the same way from either place.
//   - Tutoring and extra credit are links to the page they describe.
//   - Cached data paints first; an item from data that could not be refreshed stays and says "May be out of date".
//   - Empty ("Nothing due today."), loading (a skeleton that keeps the height) and "could not check" (with Retry) states.

import { h, icon, skeleton } from '../../ui.js';
import { buildTodayFull } from '../../lib/today.js';
import { assignmentRow } from './upnext.js';

const KIND_ICON = { tutoring: 'calendar', ec: 'award' };
const NOTE = {
  offline: 'You are offline, so tutoring and extra credit may be out of date.',
  error: 'Tutoring and extra credit could not be checked right now.',
};

const staleChip = () => h('span', { class: 'chip chip--stale', dataset: { testid: 'today-stale' } }, icon('clock', { size: 12 }), 'May be out of date');

function linkRow(ctx, item) {
  const go = (e) => { if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); ctx.navigate(item.view, item.params); };
  return h('li', { class: 'row today-row', dataset: { testid: `today-${item.kind}-${item.id}`, kind: item.kind } },
    h('span', { class: 'today-tile', 'aria-hidden': 'true' }, icon(KIND_ICON[item.kind] || 'list', { size: 18 })),
    h('div', { class: 'row__main' },
      h('span', { class: 'row__title' }, item.title),
      h('span', { class: 'row__meta' }, item.when),
      item.stale ? staleChip() : null),
    h('div', { class: 'row__actions' }, h('a', { href: item.href, class: 'btn btn--ghost btn--sm', on: { click: go }, 'aria-label': `${item.kind === 'tutoring' ? 'Tutoring details' : 'Extra credit'}: ${item.title}` },
      item.kind === 'tutoring' ? 'Details' : 'Open', icon('right', { size: 14 }))));
}

/**
 * The strip. `update(state)` repaints it; it returns the ids it shows so Up next can skip them.
 *   state { upNext: assignments, tutoring, ec, now, stale: { upNext, tutoring, ec }, source: 'loading' | 'ready' | 'unavailable' | 'offline' | 'error', onRetry }
 * `source` is the state of the ChemSIS data (tutoring and extra credit); the assignments come from the profile and are always at hand.
 */
export function todayStrip(ctx) {
  const dateEl = h('span', { class: 'today__date' });
  const body = h('div', { class: 'today__body' });
  const el = h('section', { class: 'today', 'aria-labelledby': 'today-title', dataset: { testid: 'today-strip' } },
    h('header', { class: 'today__head' }, h('h2', { class: 'home-section__title', id: 'today-title' }, 'Today'), dateEl), body);

  function update(state = {}) {
    const now = state.now || Date.now();
    const { items, more } = buildTodayFull({ upNext: state.upNext, tutoring: state.tutoring, ec: state.ec, now, stale: state.stale });
    dateEl.textContent = new Date(now).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    const byId = new Map((state.upNext || []).map((a) => [String(a.id), a]));
    const parts = [];
    if (items.length) {
      parts.push(h('ul', { class: 'rows today__list', dataset: { testid: 'today-list' } }, items.map((it) => {
        const a = it.kind === 'due' || it.kind === 'overdue' ? byId.get(it.id) : null;
        if (!a) return linkRow(ctx, it);
        const row = assignmentRow(ctx, a, { now });
        if (it.stale) row.querySelector('.row__main')?.append(staleChip());
        row.classList.add('today-row', `today-row--${it.kind}`);
        return row;
      })));
      if (more > 0) parts.push(h('a', { class: 'home-more today__more', href: '#home-upnext-list', dataset: { testid: 'today-more' },
        on: { click: (e) => { e.preventDefault(); const t = document.getElementById('home-upnext-list'); if (t) { t.scrollIntoView({ block: 'start' }); t.focus({ preventScroll: true }); } } } }, `+${more} more in Up next`));
    } else if (state.source === 'loading') {
      parts.push(h('div', { class: 'today__loading', 'aria-busy': 'true' }, skeleton(2)));
    } else {
      parts.push(h('p', { class: 'today__empty', dataset: { testid: 'today-empty' } }, icon('check', { size: 16 }), 'Nothing due today.'));
    }
    if (state.source === 'offline' || state.source === 'error') {
      parts.push(h('p', { class: 'today__note', role: 'status', dataset: { testid: 'today-note' } }, NOTE[state.source],
        state.onRetry ? h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'today-retry' }, on: { click: state.onRetry } }, 'Retry') : null));
    }
    body.replaceChildren(...parts);
    return new Set(items.filter((i) => i.kind === 'due' || i.kind === 'overdue').map((i) => i.id));
  }
  return { el, update };
}

// Gradebook filters, sort and the filter bar (docs/old/v9-sis-ui-plan.md 7.6). Pure state functions first, DOM builder last.
import { h, icon } from '../../../ui.js';
import { attentionReasons } from './model.js';
import { GB } from './copy.js';

export const DENSITY_KEY = 'cw:sis:density';
export const VIEW_KEY = 'cw:sis:score-view';
export const DENSITIES = ['comfortable', 'standard', 'compact'];
export const VIEWS = ['points', 'percent', 'both'];

export const emptyFilters = () => ({ q: '', attention: false, missingOnly: false, categories: [] });
export const defaultView = () => ({ density: 'standard', show: 'points', sort: 'name' });

/** Number of active filters (the "Filtered 2" chip). Search counts as one. */
export function activeCount(f) {
  return (f.q.trim() ? 1 : 0) + (f.attention ? 1 : 0) + (f.missingOnly ? 1 : 0) + (f.categories.length ? 1 : 0);
}

/** Columns kept by the category filter (an empty list keeps all). */
export function visibleCols(model, f) {
  if (!f.categories.length) return model.cols;
  const set = new Set(f.categories);
  return model.cols.filter((c) => set.has(c.categoryId));
}

/** Rows kept by search, Needs attention and Missing only (missing is looked for in the visible columns). */
export function visibleRows(model, f, cols = visibleCols(model, f)) {
  const q = f.q.trim().toLowerCase();
  return model.rows.filter((r) => {
    if (q && !(r.name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q))) return false;
    if (f.attention && !attentionReasons(r).length) return false;
    if (f.missingOnly && !cols.some((c) => { const s = model.cell(r.email, c.id); return s && s.kind === 'missing' && s.counts; })) return false;
    return true;
  });
}

const nameCmp = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.email.localeCompare(b.email);

/** sort: 'name' | 'overall' (lowest first, no grade last) | 'missing' (most first) | 'item:<id>' (missing first, then lowest). */
export function sortRows(model, rows, sort) {
  const out = [...rows];
  if (sort === 'overall') return out.sort((a, b) => (a.result.empty - b.result.empty) || (a.result.empty ? 0 : a.result.percent - b.result.percent) || nameCmp(a, b));
  if (sort === 'missing') return out.sort((a, b) => (b.result.missing - a.result.missing) || nameCmp(a, b));
  if (sort.startsWith('item:')) {
    const id = sort.slice(5);
    const rank = (r) => {
      const s = model.cell(r.email, id);
      if (!s) return [3, 0];
      if (s.kind === 'missing') return [0, 0];
      if (s.kind === 'scored' && s.points != null) return [1, s.points];
      return [2, 0];
    };
    return out.sort((a, b) => { const x = rank(a), y = rank(b); return (x[0] - y[0]) || (x[1] - y[1]) || nameCmp(a, b); });
  }
  return out.sort(nameCmp);
}

/** The rows and columns the grid shows for these filters and this sort. */
export function applyView(model, f, sort = 'name') {
  const cols = visibleCols(model, f);
  return { cols, rows: sortRows(model, visibleRows(model, f, cols), sort) };
}

// ---------- persistence (display preferences only; never grades) ----------
export function loadView(storage = globalThis.localStorage) {
  const v = defaultView();
  try {
    const d = storage.getItem(DENSITY_KEY), s = storage.getItem(VIEW_KEY);
    if (DENSITIES.includes(d)) v.density = d;
    if (VIEWS.includes(s)) v.show = s;
  } catch { /* storage blocked: keep defaults */ }
  return v;
}
export function saveView(view, storage = globalThis.localStorage) {
  try { storage.setItem(DENSITY_KEY, view.density); storage.setItem(VIEW_KEY, view.show); } catch { /* ignore */ }
}

// ---------- filter bar ----------
/**
 * @param {{model, filters, view, on: {change(kind), shortcuts()}}} o  `filters` and `view` are mutated, then on.change(kind) runs.
 * Returns { el, sync(), announce(text) }.
 */
export function filterBar({ model, filters, view, on }) {
  const F = GB.filters;
  const search = h('input', { type: 'search', class: 'cs-input sis-fb__search', id: 'sis-gb-search', placeholder: F.searchPlaceholder, autocomplete: 'off',
    'aria-label': F.search, dataset: { testid: 'sis-search' }, on: { input: (e) => { filters.q = e.target.value; on.change('filter'); } } });
  const pill = (key, label, testid) => h('button', { type: 'button', class: 'toggle-pill', 'aria-pressed': 'false', dataset: { testid },
    on: { click: (e) => { filters[key] = !filters[key]; e.currentTarget.setAttribute('aria-pressed', String(filters[key])); on.change('filter'); } } },
  h('span', { class: 'toggle-pill__dot', 'aria-hidden': 'true' }), label);
  const attention = pill('attention', F.attention, 'sis-f-attention');
  const missing = pill('missingOnly', F.missingOnly, 'sis-f-missing');

  // Category multi-select: a disclosure of checkboxes (native, keyboard friendly).
  const catChecks = model.categories.map((c) => h('label', { class: 'sis-fb__opt' },
    h('input', { type: 'checkbox', value: c.id, dataset: { testid: `sis-f-cat-${c.id}` }, on: { change: (e) => {
      const set = new Set(filters.categories);
      if (e.target.checked) set.add(c.id); else set.delete(c.id);
      filters.categories = model.categories.map((x) => x.id).filter((id) => set.has(id));
      on.change('filter');
    } } }), h('span', {}, c.name)));
  const catSummary = h('summary', { class: 'toggle-pill sis-fb__sum', dataset: { testid: 'sis-f-category' } }, icon('tag', { size: 16 }), h('span', { class: 'sis-fb__sumtext' }, F.category), icon('chevron-down', { size: 14 }));
  const catMenu = h('details', { class: 'sis-fb__menu' }, catSummary, h('div', { class: 'sis-fb__pop', role: 'group', 'aria-label': F.category }, catChecks));
  catMenu.addEventListener('keydown', (e) => { if (e.key === 'Escape' && catMenu.open) { catMenu.open = false; catSummary.focus(); e.stopPropagation(); } });
  const closeOnOutside = (e) => { if (catMenu.open && !catMenu.contains(e.target)) catMenu.open = false; };
  document.addEventListener('click', closeOnOutside);

  const select = (label, key, options, testid) => h('label', { class: 'sis-fb__field' }, h('span', { class: 'sis-fb__label' }, label),
    h('select', { class: 'cs-select', dataset: { testid }, on: { change: (e) => { view[key] = e.target.value; on.change(key); } } },
      options.map(([v, t]) => h('option', { value: v }, t))));
  const showSel = select(F.show, 'show', [['points', F.points], ['percent', F.percent], ['both', F.both]], 'sis-view-show');
  const densSel = select(F.density, 'density', [['comfortable', F.comfortable], ['standard', F.standard], ['compact', F.compact]], 'sis-view-density');
  const sortSel = select(F.sort, 'sort', [['name', F.sortName], ['overall', F.sortOverall], ['missing', F.sortMissing],
    ...model.cols.map((c) => [`item:${c.id}`, F.sortItem(c.title)])], 'sis-view-sort');
  const shortcuts = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary sis-fb__short', dataset: { testid: 'sis-shortcuts' }, on: { click: () => on.shortcuts() } }, icon('keyboard', { size: 16 }), F.shortcuts);

  const count = h('span', { class: 'sis-fb__count cs-meta tnum', dataset: { testid: 'sis-count' } });
  const chip = h('span', { class: 'sis-fb__chip', hidden: true, dataset: { testid: 'sis-filtered-chip' } }, icon('filter', { size: 14 }), h('span', { class: 'sis-fb__chiptext' }),
    h('button', { type: 'button', class: 'sis-fb__clear', dataset: { testid: 'sis-clear' }, on: { click: () => clear() } }, F.clear));
  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-gb-live' } });
  const visible = h('p', { class: 'sis-fb__filtered cs-meta', hidden: true, dataset: { testid: 'sis-filtered-note' } });

  const el = h('div', { class: 'sis-fb', role: 'search', 'aria-label': F.label, dataset: { testid: 'sis-filterbar' } },
    h('div', { class: 'sis-fb__row' }, search, attention, missing, catMenu, showSel, densSel, sortSel, shortcuts),
    h('div', { class: 'sis-fb__row sis-fb__row--end' }, chip, count), visible, live);

  function clear() {
    filters.q = ''; filters.attention = false; filters.missingOnly = false; filters.categories = [];
    sync(); on.change('filter'); search.focus();
  }
  function sync(shown, total, cols, allCols) {
    search.value = filters.q;
    attention.setAttribute('aria-pressed', String(filters.attention));
    missing.setAttribute('aria-pressed', String(filters.missingOnly));
    catChecks.forEach((l) => { l.querySelector('input').checked = filters.categories.includes(l.querySelector('input').value); });
    catSummary.querySelector('.sis-fb__sumtext').textContent = filters.categories.length ? F.categoryCount(filters.categories.length) : F.category;
    showSel.querySelector('select').value = view.show;
    densSel.querySelector('select').value = view.density;
    sortSel.querySelector('select').value = view.sort;
    const n = activeCount(filters);
    chip.hidden = n === 0;
    chip.querySelector('.sis-fb__chiptext').textContent = F.filtered(n);
    if (shown != null) {
      count.textContent = F.count(shown, total);
      const msg = n ? F.announce(shown, total, cols, allCols) : F.announceClear(shown, total);
      visible.hidden = n === 0;
      visible.textContent = n ? msg : '';
      live.textContent = msg;
    }
  }
  sync();
  return { el, sync, clear, focusSearch: () => search.focus(), destroy: () => document.removeEventListener('click', closeOnOutside) };
}

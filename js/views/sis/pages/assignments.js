// ChemSIS Assignments (docs/v9-sis-ui-plan.md section 8.4), minimal: the class's assignments with how many scores are in each state,
// and a "Grade in bulk" action per assignment (js/views/sis/bulk/grade-dialog.js). Category editing and the per-item scoring view come later.
// Data: sisGetClass for the class in the command bar (the backend caches it under the data version).
import { h, icon } from '../../../ui.js';
import { BULK } from '../bulk/copy.js';
import { countByStatus } from '../bulk/model.js';
import { openBulkGrade } from '../bulk/grade-dialog.js';
import { shortDay } from '../route.js';

const P = BULK.page;

export async function mount(root, ctx) {
  let alive = true, rec = null, refocus = '';
  const wrap = h('div', { class: 'sis-assign', dataset: { testid: 'sis-assignments' } });
  root.replaceChildren(wrap);

  async function load() {
    ctx.setStatus('loading');
    const r = await ctx.api('sisGetClass', { classId: ctx.classId });
    if (!alive) return;
    if (r.result !== 'success') {
      if (r.error === 'forbidden') return ctx.setStatus('denied');
      return ctx.setStatus(r.offline ? 'offline' : 'error', { retry: load });
    }
    rec = r;
    if (!paint()) ctx.setStatus('ready');
  }

  const categoryName = (id) => ((rec.settings && rec.settings.categories) || []).find((c) => c.id === id)?.name || '';
  const sorted = () => (rec.items || []).slice().sort((a, b) => String(a.dueAt || '9999').localeCompare(String(b.dueAt || '9999')) || String(a.title).localeCompare(String(b.title)));

  const bulkBtn = (it) => h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', 'aria-label': BULK.actionFor(it.title), dataset: { testid: 'sis-bulk-open', itemId: it.id },
    on: { click: () => { refocus = it.id; openBulkGrade(ctx, { itemId: it.id, rec, onDone: (fresh) => { if (!alive) return; rec = fresh; paint(); } }); } } }, icon('check', { size: 16 }), BULK.action);

  const titleCell = (it) => h('span', { class: 'sis-assign__title' }, icon(it.source === 'cw' ? 'layers' : 'pen', { size: 16 }),
    h('span', { class: 'sis-assign__name' }, it.title, it.released === false ? h('span', { class: 'cs-tag sis-chip' }, P.notReleased) : null),
    h('span', { class: 'cs-meta' }, it.source === 'cw' ? P.linked : P.manual));
  const categoryCell = (it) => (it.categoryId ? categoryName(it.categoryId) : h('span', { class: 'cs-tag sis-chip' }, icon('alert', { size: 12 }), P.needsCategory));
  const pointsText = (it) => (Number(it.pointsPossible) > 0 ? String(it.pointsPossible) : P.extraCredit);
  const dueText = (it) => (it.dueAt ? shortDay(it.dueAt) : P.noDue);
  const countsCell = (c) => h('span', { class: 'sis-assign__counts', dataset: { testid: 'sis-assign-counts' } }, h('span', { class: 'sr-only' }, P.countsLabel(c)),
    ...['scored', 'missing', 'notturnedin', 'excused'].map((k) => h('span', { class: 'sis-assign__count', 'aria-hidden': 'true', dataset: { kind: k, n: String(c[k]) } }, h('span', { class: 'cs-num' }, String(c[k])), ' ', P.counts[k])));

  function paint() {
    const items = sorted();
    ctx.setNeedsCategory(items.filter((i) => !i.categoryId).length);
    ctx.setHeader({ meta: P.meta(items.length) });
    if (!items.length) {
      wrap.replaceChildren();
      ctx.setStatus('empty', { title: P.empty.title, body: P.empty.body });
      return true;
    }
    const rows = items.map((it) => ({ it, c: countByStatus(rec, it.id) }));
    const table = h('table', { class: 'cs-table sis-table sis-assign__table', dataset: { testid: 'sis-assign-table' } },
      h('caption', { class: 'sr-only' }, P.title),
      h('thead', {}, h('tr', {}, ...['title', 'category', 'due', 'points', 'counts', 'actions'].map((k) => h('th', { scope: 'col', class: k === 'points' ? 'num' : null }, P.cols[k])))),
      h('tbody', {}, ...rows.map(({ it, c }) => h('tr', { dataset: { testid: 'sis-assign-row', itemId: it.id } },
        h('td', {}, titleCell(it)), h('td', {}, categoryCell(it)), h('td', {}, dueText(it)), h('td', { class: 'num' }, pointsText(it)), h('td', {}, countsCell(c)), h('td', {}, bulkBtn(it))))));
    const cards = h('ul', { class: 'sis-cards sis-assign__cards', dataset: { testid: 'sis-assign-cards' } }, ...rows.map(({ it, c }) => h('li', { class: 'cs-card sis-assigncard', dataset: { itemId: it.id } },
      titleCell(it), h('div', { class: 'cs-meta' }, `${categoryName(it.categoryId) || P.needsCategory} · ${dueText(it)} · ${pointsText(it)}`), countsCell(c), bulkBtn(it))));
    wrap.replaceChildren(table, cards);
    if (refocus) {
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected) wrap.querySelector(`.sis-assign__table [data-item-id="${CSS.escape(refocus)}"] button`)?.focus();
    }
    return false;
  }

  ctx.onChange(() => { load(); });
  await load();
  return () => { alive = false; };
}

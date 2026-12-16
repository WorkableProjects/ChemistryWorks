// ChemSIS Assignments (docs/old/v9-sis-ui-plan.md section 8.4): every ChemWorks and hand-made assignment with its category, due date, points,
// how many scores are in and whether it is released. Filters (search, Needs category, Source), an inline category select per row (and per card
// on phones), a bulk bar to set a category on several at once, "Add assignment" for a manual one, per-row Score / Grade in bulk / Edit / Delete,
// and the per-item scoring view (?item=<id>, js/views/sis/assign/scoring.js).
// Items are shared by every class (SisItems has no class column), so a category set here moves the grade in every class.
// Scores and counts are for one class at a time: the picker on this page ("Scores for"). Data: sisGetClass; writes: sisSaveItem, sisDeleteItem.
import { h, icon, openModal, toast } from '../../../ui.js';
import { BULK } from '../bulk/copy.js';
import { openBulkGrade } from '../bulk/grade-dialog.js';
import { shortDay } from '../route.js';
import { ASSIGN } from '../assign/copy.js';
import { sortItems, filterItems, needsCategoryCount, releaseState, scoredCounts, categoryPlan, undoGroups, categoryNameOf } from '../assign/model.js';
import { openItemDialog, openDeleteItem, openLinkItem } from '../assign/item-dialog.js';
import { openImportDialog } from '../assign/import-dialog.js';
import { mountScoring } from '../assign/scoring.js';
import { fetchClassFresh } from '../assign/save.js';

const P = BULK.page;
const A = ASSIGN;
const UNDO_MS = 12000;
const NONE = '__none';

export async function mount(root, ctx) {
  if (ctx.params && ctx.params.item) {
    return mountScoring(root, ctx, { itemId: ctx.params.item, cls: ctx.classId, back: (cls) => ctx.go('assignments', cls ? { class: cls } : {}) });
  }
  const classes = ctx.classes || [];
  let alive = true, rec = null, refocus = '', first = true;
  let cls = ctx.classId || (classes[0] && classes[0].id) || '';
  const filters = { q: '', needsOnly: false, source: 'all' };
  const selected = new Set();
  const busy = new Set();

  const wrap = h('div', { class: 'sis-assign', dataset: { testid: 'sis-assignments' } });
  root.replaceChildren(wrap);
  const bar = h('div', { class: 'sis-filterbar sis-assign__filters', role: 'search', 'aria-label': A.filters.label });
  const results = h('div', { class: 'sis-assign__results', dataset: { testid: 'sis-assign-results' } });
  const bulkbar = h('div', { class: 'sis-bulkbar', role: 'region', 'aria-label': A.bar.label, hidden: true, dataset: { testid: 'sis-bulkbar' } });
  wrap.append(bar, results, bulkbar);

  const items = () => (rec ? rec.items || [] : []);
  const categories = () => ((rec && rec.settings && rec.settings.categories) || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const catName = (id) => categoryNameOf(rec.settings, id);

  // ----- loading -----
  async function load({ quiet = false } = {}) {
    if (!quiet) ctx.setStatus('loading');
    if (!cls) { ctx.setStatus('error', { retry: () => load() }); return; }
    const r = quiet ? await fetchClassFresh(ctx, cls) : await ctx.api('sisGetClass', { classId: cls });
    if (!alive) return;
    if (r.result !== 'success') {
      if (r.error === 'forbidden') return ctx.setStatus('denied');
      return ctx.setStatus(r.offline ? 'offline' : 'error', { retry: () => load() });
    }
    rec = r;
    if (first) { first = false; filters.needsOnly = needsCategoryCount(items()) > 0; }
    for (const id of [...selected]) if (!items().some((i) => i.id === id)) selected.delete(id);
    if (!paint()) ctx.setStatus('ready');
  }

  // ----- actions -----
  const openAdd = () => openItemDialog(ctx, { settings: rec.settings, onDone: () => load({ quiet: true }) });
  const addButton = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', dataset: { testid: 'sis-assign-add' }, on: { click: openAdd } }, icon('plus', { size: 16 }), A.add);
  const openImport = () => openImportDialog(ctx, { classId: cls, settings: rec && rec.settings, onDone: () => load({ quiet: true }) });
  const importButton = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-assign-import' }, on: { click: openImport } }, icon('download', { size: 16 }), A.import.button);

  async function applyCategory(ids, categoryId, { many = false } = {}) {
    const plan = categoryPlan(items(), ids, categoryId);
    if (!plan.length) return;
    plan.forEach((p) => busy.add(p.id));
    paintResults();
    const body = ids.length === 1 && !many ? { item: { id: ids[0], categoryId } } : { ids: plan.map((p) => p.id), categoryId };
    const r = await ctx.api('sisSaveItem', body);
    plan.forEach((p) => busy.delete(p.id));
    if (!alive) return;
    if (!r || r.result !== 'success') {
      toast(r && r.error === 'bad_category' ? A.badCategory : A.categoryFailed, { type: 'error' });
      paintResults();
      return;
    }
    ctx.api.forget?.();
    await load({ quiet: true });
    const name = categoryId ? catName(categoryId) : '';
    const text = plan.length === 1 ? (categoryId ? A.categorySet(plan[0].title, name) : A.categoryCleared(plan[0].title)) : (categoryId ? A.bar.done(plan.length, name) : A.bar.doneClear(plan.length));
    toast(text, { type: 'success', timeout: UNDO_MS, action: { label: A.undo, onClick: () => undoCategory(plan) } });
  }
  async function undoCategory(plan) {
    let ok = true;
    for (const g of undoGroups(plan)) {
      const r = await ctx.api('sisSaveItem', { ids: g.ids, categoryId: g.categoryId });
      if (!r || r.result !== 'success') { ok = false; break; }
    }
    ctx.api.forget?.();
    if (alive) await load({ quiet: true });
    toast(ok ? A.undone : A.undoFailed, { type: ok ? 'success' : 'error' });
  }

  function confirmBulk(categoryId) {
    const ids = [...selected];
    const plan = categoryPlan(items(), ids, categoryId);
    if (!plan.length) { toast(BULK.nothingChanged, { type: 'info' }); return; }
    const text = categoryId ? A.bar.confirmBody(plan.length, catName(categoryId)) : A.bar.confirmBodyClear(plan.length);
    openModal({
      title: A.bar.confirmTitle, body: h('p', { dataset: { testid: 'sis-bulk-confirm-text' } }, text), testid: 'sis-bulkcat-dialog',
      actions: [
        { label: A.bar.cancel, variant: 'ghost', testid: 'sis-bulkcat-cancel' },
        { label: A.bar.confirm, variant: 'primary', testid: 'sis-bulkcat-confirm', autofocus: true, onClick: (close) => { close(); selected.clear(); paintBulkbar(); applyCategory(plan.map((p) => p.id), categoryId, { many: true }); } },
      ],
    });
  }

  // ----- pieces -----
  const sourceGlyph = (it) => icon(it.source === 'cw' ? 'layers' : 'pen', { size: 16 });
  // Title on its own line; a quieter line under it with where it came from and any chips (Not released, No extra credit).
  const titleCell = (it) => h('span', { class: 'sis-assign__title' }, sourceGlyph(it),
    h('span', { class: 'sis-assign__name' }, it.title),
    h('span', { class: 'sis-assign__sub' },
      h('span', { class: 'cs-meta', title: it.source === 'cw' ? A.linkedLine : '' }, it.source === 'cw' ? (it.classIds && it.classIds.length ? A.importedLine : P.linked) : P.manual),
      it.released === false ? h('span', { class: 'cs-tag sis-chip' }, P.notReleased) : null,
      it.ecSkip === true && rec.settings && rec.settings.ec && rec.settings.ec.enabled ? h('span', { class: 'cs-tag sis-chip', dataset: { testid: 'sis-assign-noec' } }, P.noEc) : null));
  const pointsLabel = (it) => (Number(it.pointsPossible) > 0 ? String(it.pointsPossible) : P.extraCredit);
  const pointsText = (it) => (Number(it.pointsPossible) > 0 ? pointsLabel(it) : h('span', { class: 'sis-assign__ec' }, P.extraCredit));
  const dueText = (it) => (it.dueAt ? shortDay(it.dueAt) : P.noDue);
  const countsCell = (c) => h('span', { class: 'sis-assign__counts', dataset: { testid: 'sis-assign-counts' } }, h('span', { class: 'sr-only' }, P.countsLabel(c)),
    ...['scored', 'missing', 'notturnedin', 'excused'].map((k) => h('span', { class: 'sis-assign__count', 'aria-hidden': 'true', dataset: { kind: k, n: String(c[k]) } }, h('span', { class: 'cs-num' }, String(c[k])), ' ', P.counts[k])));

  function categorySelect(it) {
    const sel = h('select', { class: ['cs-select', 'sis-assign__cat', !it.categoryId && 'is-unset'], 'aria-label': A.categoryFor(it.title), 'aria-busy': busy.has(it.id) ? 'true' : 'false', disabled: busy.has(it.id), dataset: { testid: 'sis-assign-category', itemId: it.id },
      on: { change: () => { refocus = `cat:${it.id}`; applyCategory([it.id], sel.value); } } },
    h('option', { value: '' }, A.chooseCategory), ...categories().map((c) => h('option', { value: c.id }, c.name)));
    sel.value = it.categoryId || '';
    return sel;
  }
  const needsChip = () => h('span', { class: 'cs-tag sis-chip', dataset: { testid: 'sis-needs-chip' } }, icon('alert', { size: 12 }), P.needsCategory);

  const actionBtns = (it, rows) => {
    const c = rows.c;
    const out = [
      h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', 'aria-label': A.openScoringFor(it.title), dataset: { testid: 'sis-assign-score', itemId: it.id },
        on: { click: () => ctx.go('assignments', { item: it.id, class: cls }) } }, icon('sheet', { size: 16 }), A.openScoring),
      h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', 'aria-label': BULK.actionFor(it.title), dataset: { testid: 'sis-bulk-open', itemId: it.id },
        on: { click: () => { refocus = it.id; openBulkGrade({ ...ctx, classId: cls }, { itemId: it.id, rec, onDone: (fresh) => { if (!alive) return; rec = fresh; paint(); } }); } } }, icon('check', { size: 16 }), BULK.action),
    ];
    const editBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-assign__icon', 'aria-label': A.editFor(it.title), title: A.edit, dataset: { testid: 'sis-assign-edit', itemId: it.id },
      on: { click: () => { refocus = `edit:${it.id}`; openItemDialog(ctx, { item: it, settings: rec.settings, onDone: () => load({ quiet: true }) }); } } }, icon('pencil', { size: 16 }));
    // ChemWorks items can be edited too while extra credit is on (category and Counts toward extra credit only).
    if (it.source === 'cw' && ((rec.settings && rec.settings.ec && rec.settings.ec.enabled) || (it.classIds && it.classIds.length))) out.push(editBtn);
    if (it.source !== 'cw') {
      out.push(
        editBtn,
        h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-assign__icon', 'aria-label': A.linkFor(it.title), title: A.linkTo, dataset: { testid: 'sis-assign-link', itemId: it.id },
          on: { click: () => openLinkItem(ctx, { item: it, linked: (rec.items || []).filter((x) => x.source === 'cw').map((x) => ({ id: x.id, title: x.title, cwKey: x.cwKey })), onDone: () => load({ quiet: true }) }) } }, icon('link', { size: 16 })),
        h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-assign__icon', 'aria-label': A.removeFor(it.title), title: A.remove, dataset: { testid: 'sis-assign-delete', itemId: it.id },
          on: { click: () => openDeleteItem(ctx, { item: it, scores: c.scored + c.excused + c.unreleased, onDone: () => load({ quiet: true }) }) } }, icon('trash', { size: 16 })));
    }
    // Score and Grade in bulk side by side; the small icon buttons (edit, link, delete) on their own line under them.
    return h('span', { class: 'sis-assign__actions' }, h('span', { class: 'sis-assign__main' }, ...out.slice(0, 2)), out.length > 2 ? h('span', { class: 'sis-assign__icons' }, ...out.slice(2)) : null);
  };

  // ----- filter bar -----
  const search = h('input', { type: 'search', class: 'cs-input sis-filterbar__search', placeholder: A.filters.searchPlaceholder, 'aria-label': A.filters.search, autocomplete: 'off', dataset: { testid: 'sis-assign-search' },
    on: { input: () => { filters.q = search.value; paintResults(); } } });
  const needsBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', 'aria-pressed': 'false', dataset: { testid: 'sis-assign-needs' }, on: { click: () => { filters.needsOnly = !filters.needsOnly; paintBar(); paintResults(); } } });
  const sourceSel = h('select', { class: 'cs-select sis-filterbar__sort', 'aria-label': A.filters.sourceLabel, dataset: { testid: 'sis-assign-source' }, on: { change: () => { filters.source = sourceSel.value; paintResults(); } } },
    ...['all', 'cw', 'manual'].map((k) => h('option', { value: k }, A.filters.source[k])));
  const classSel = classes.length > 1 ? h('select', { class: 'cs-select sis-filterbar__sort', 'aria-label': A.filters.classLabel, dataset: { testid: 'sis-assign-class' }, on: { change: () => { cls = classSel.value; selected.clear(); load({ quiet: true }); } } },
    ...classes.map((c) => h('option', { value: c.id }, `${c.name} · ${c.period ? `Period ${c.period}` : 'No period'}`))) : null;
  if (classSel) classSel.value = cls;
  const count = h('p', { class: 'cs-meta sis-filterbar__count', role: 'status', dataset: { testid: 'sis-assign-count' } });
  bar.append(search, needsBtn, sourceSel, ...(classSel ? [h('span', { class: 'cs-meta' }, A.filters.classLabel), classSel] : []), count);

  function paintBar() {
    const n = needsCategoryCount(items());
    needsBtn.textContent = A.filters.needs(n);
    needsBtn.disabled = n === 0;
    const on = filters.needsOnly && n > 0;
    needsBtn.setAttribute('aria-pressed', String(on));
    needsBtn.classList.toggle('is-on', on);
  }

  // ----- results -----
  const visible = () => sortItems(filterItems(items(), filters));

  function paintBulkbar() {
    const n = selected.size;
    bulkbar.hidden = n === 0;
    if (!n) { bulkbar.replaceChildren(); return; }
    const sel = h('select', { class: 'cs-select sis-bulkbar__cat', 'aria-label': A.bar.setCategory, dataset: { testid: 'sis-bulkbar-category' },
      on: { change: () => { const v = sel.value; sel.value = ''; if (v) confirmBulk(v === NONE ? '' : v); } } },
    h('option', { value: '' }, `${A.bar.setCategory}…`), ...categories().map((c) => h('option', { value: c.id }, c.name)), h('option', { value: NONE }, A.bar.none));
    bulkbar.replaceChildren(h('span', { class: 'sis-bulkbar__n', role: 'status', dataset: { testid: 'sis-bulkbar-count' } }, A.bar.selected(n)), sel,
      h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'sis-bulkbar-clear' }, on: { click: () => { selected.clear(); paintBulkbar(); syncChecks(); } } }, A.bar.clear));
  }
  function syncChecks() {
    results.querySelectorAll('[data-testid="sis-assign-select"]').forEach((cb) => { cb.checked = selected.has(cb.dataset.itemId); });
    const all = results.querySelector('[data-testid="sis-assign-select-all"]');
    if (all) {
      const ids = visible().map((i) => i.id);
      const n = ids.filter((id) => selected.has(id)).length;
      all.checked = n > 0 && n === ids.length;
      all.indeterminate = n > 0 && n < ids.length;
    }
  }
  const toggleSel = (id, on) => { if (on) selected.add(id); else selected.delete(id); paintBulkbar(); syncChecks(); };

  function paintResults() {
    const list = visible();
    const all = items();
    count.textContent = A.filters.count(list.length, all.length);
    if (!list.length) {
      results.replaceChildren(h('div', { class: 'sis-assign__none', dataset: { testid: 'sis-assign-nomatch' } }, h('p', {}, A.filters.noMatch),
        h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-assign-clear' }, on: { click: () => { filters.q = ''; filters.needsOnly = false; filters.source = 'all'; search.value = ''; sourceSel.value = 'all'; paintBar(); paintResults(); search.focus(); } } }, A.filters.clear)));
      return;
    }
    const rows = list.map((it) => ({ it, c: scoredCounts(rec, it.id).counts }));
    const rel = (it, c) => A.released[releaseState(it, c)];
    const selectAll = h('input', { type: 'checkbox', 'aria-label': A.selectAll, dataset: { testid: 'sis-assign-select-all' }, on: { change: () => { rows.forEach(({ it }) => (selectAll.checked ? selected.add(it.id) : selected.delete(it.id))); paintBulkbar(); syncChecks(); } } });
    const table = h('table', { class: 'cs-table sis-table sis-assign__table', dataset: { testid: 'sis-assign-table' } },
      h('caption', { class: 'sr-only' }, P.title),
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col', class: 'sis-assign__sel' }, selectAll),
        ...['title', 'category', 'due', 'points', 'scored', 'released', 'counts', 'actions'].map((k) => h('th', { scope: 'col', class: k === 'points' ? 'num' : null }, A.cols[k] || P.cols[k])))),
      h('tbody', {}, ...rows.map(({ it, c }) => h('tr', { dataset: { testid: 'sis-assign-row', itemId: it.id }, 'aria-selected': selected.has(it.id) ? 'true' : null },
        h('td', { class: 'sis-assign__sel' }, h('input', { type: 'checkbox', 'aria-label': A.selectRow(it.title), checked: selected.has(it.id), dataset: { testid: 'sis-assign-select', itemId: it.id }, on: { change: (e) => { refocus = `sel:${it.id}`; toggleSel(it.id, e.target.checked); } } })),
        h('td', {}, titleCell(it)),
        h('td', {}, categorySelect(it), it.categoryId ? null : needsChip()),
        h('td', {}, dueText(it)),
        h('td', { class: 'num' }, pointsText(it)),
        h('td', { class: 'num', dataset: { testid: 'sis-assign-scored' } }, h('span', { 'aria-hidden': 'true' }, A.scored(c.scored, c.total)), h('span', { class: 'sr-only' }, A.scoredLabel(c.scored, c.total))),
        h('td', { dataset: { testid: 'sis-assign-released' } }, rel(it, c)),
        h('td', {}, countsCell(c)),
        h('td', {}, actionBtns(it, { c }))))));
    const cards = h('ul', { class: 'sis-cards sis-assign__cards', dataset: { testid: 'sis-assign-cards' } }, ...rows.map(({ it, c }) => h('li', { class: 'cs-card sis-assigncard', dataset: { itemId: it.id } },
      titleCell(it),
      h('div', { class: 'cs-meta' }, A.cardMeta(it.categoryId ? catName(it.categoryId) : P.needsCategory, dueText(it), pointsLabel(it))),
      categorySelect(it),
      h('div', { class: 'cs-meta' }, `${A.scored(c.scored, c.total)} · ${rel(it, c)}`),
      countsCell(c), actionBtns(it, { c }))));
    results.replaceChildren(table, cards);
    syncChecks();
    if (refocus) {
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected) {
        const [kind, id] = refocus.includes(':') ? refocus.split(/:(.*)/s) : ['bulk', refocus];
        const sel = { cat: `.sis-assign__table [data-testid="sis-assign-category"][data-item-id="${CSS.escape(id)}"]`, sel: `.sis-assign__table [data-testid="sis-assign-select"][data-item-id="${CSS.escape(id)}"]`,
          edit: `.sis-assign__table [data-testid="sis-assign-edit"][data-item-id="${CSS.escape(id)}"]`, bulk: `.sis-assign__table [data-item-id="${CSS.escape(id)}"] [data-testid="sis-bulk-open"]` }[kind];
        results.querySelector(sel)?.focus();
      }
    }
  }

  /** Repaint everything from `rec`. Returns true when the class has no assignments at all (the empty frame is showing). */
  function paint() {
    const all = items();
    ctx.setNeedsCategory(needsCategoryCount(all));
    ctx.setHeader({ meta: P.meta(all.length), actions: [importButton, addButton] });
    if (!all.length) {
      results.replaceChildren(); bar.hidden = true; paintBulkbar();
      ctx.setStatus('empty', { title: P.empty.title, body: P.empty.body, action: { label: A.add, onClick: openAdd } });
      return true;
    }
    bar.hidden = false;
    paintBar();
    paintResults();
    paintBulkbar();
    return false;
  }

  const onKey = (e) => { if (e.key === 'Escape' && selected.size && !document.querySelector('#modal-root .modal-overlay')) { selected.clear(); paintBulkbar(); syncChecks(); } };
  document.addEventListener('keydown', onKey);
  ctx.onChange(() => { if (ctx.classId && classes.some((c) => c.id === ctx.classId)) { cls = ctx.classId; if (classSel) classSel.value = cls; } load({ quiet: true }); });
  await load();
  return () => { alive = false; document.removeEventListener('keydown', onKey); };
}

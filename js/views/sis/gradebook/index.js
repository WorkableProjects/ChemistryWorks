// ChemSIS Gradebook page (Phase 5 read-only grid, Phase 6 editing). Plan: docs/old/v9-sis-ui-plan.md 7.3, 7.4, 7.6, 8.2, 9.
// Page contract: `mount(root, ctx)`; ctx = { api(action, body), classId, term, classes, settings, go(page, params),
// setStatus(state, msg), onChange(fn), setHeader?({ meta }) }. The shell owns the title, the meta line and the loading / empty /
// error / offline / denied frames; this file fills `root` with the filter bar, the grid (phones: cards) and the legend.
// Returns a cleanup function. Styles: css/sis.css `/* grid */` (loaded by the shell).
import { h, mount as mountNodes, openModal } from '../../../ui.js';
import { GB } from './copy.js';
import { createStore } from './store.js';
import { createEditor } from './editor.js';
import { attachEdit } from './grid-edit.js';
import { createInspector } from './inspector.js';
import { createToolbar } from './toolbar.js';
import { FIRST_ITEM } from './keys.js';
import { applyView, emptyFilters, loadView, saveView, filterBar } from './filters.js';
import { createGrid } from './grid.js';
import { createCards } from './cards.js';
import { legendNode } from './legend.js';
import { openBulkGrade } from '../bulk/grade-dialog.js';
import { registerLeaveGuard } from '../../../lib/app-nav.js';

const POLL_MS = 30000;
const PHONE = '(max-width: 720px)';

const errCode = (e) => String((e && (e.code || e.error || e.message)) || e || '');
function classify(e) {
  const code = errCode(e);
  if (/forbidden|not_staff|denied/i.test(code)) return 'denied';
  if ((typeof navigator !== 'undefined' && navigator.onLine === false) || /failed to fetch|network|offline|load failed/i.test(code) || (e && e.offline)) return 'offline';
  return 'error';
}
const timeText = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };

export async function mount(root, ctx) {
  let classId = ctx.classId;
  let model = null, alive = true, loadSeq = 0, fb = null, laidOut = false;
  // The store and editor are rebuilt for each class; the pieces below hold a proxy so they never keep a stale one.
  const ref = { store: null, editor: null };
  const store = new Proxy({}, { get: (_, k) => ref.store[k] });
  const editor = new Proxy({}, { get: (_, k) => ref.editor[k] });
  const readOnly = () => !!(ref.store && ref.store.record.term && ref.store.record.term.status === 'ended');
  const filters = emptyFilters();
  const view = { ...loadView(), sort: 'name' };
  const mq = window.matchMedia(PHONE);

  // Without a shell header (tests, harness) the page shows its own meta line.
  const ownMeta = typeof ctx.setHeader === 'function' ? null : h('p', { class: 'sis-gb__meta cs-meta tnum', dataset: { testid: 'sis-gb-meta' } });
  const setMeta = (text) => { if (ownMeta) ownMeta.textContent = text; else ctx.setHeader({ meta: text }); };
  const barHost = h('div', { class: 'sis-gb__bar' });
  const body = h('div', { class: 'sis-gb__body' });
  const split = h('div', { class: 'sis-gb__split', dataset: { open: 'false' } }, body);
  const addInspector = () => split.append(inspector.el);
  const grid = createGrid();
  const cards = createCards();
  const toolbar = createToolbar({
    editor: { status: () => (ref.editor ? ref.editor.status() : { state: 'saved', waiting: 0, saving: 0, failed: 0, conflict: 0 }), canUndo: () => !!ref.editor && ref.editor.canUndo(), canRedo: () => !!ref.editor && ref.editor.canRedo(),
      nextUndoLabel: () => (ref.editor ? ref.editor.nextUndoLabel() : ''), nextRedoLabel: () => (ref.editor ? ref.editor.nextRedoLabel() : '') },
    onUndo: () => gridEdit.undo(), onRedo: () => gridEdit.redo(),
    onDetails: () => { const k = focusedKey(); if (k) inspector.open(k); },
    onRetry: () => ref.editor && ref.editor.retry(),
    onReview: () => { const k = ref.editor && ref.editor.conflictKeys()[0]; if (k) inspector.open(k); },
  });
  const inspector = createInspector({
    store, editor, say: (m) => toolbar.say(m), sayError: (m) => toolbar.sayError(m), readOnly,
    onClose: (key, restore) => { split.dataset.open = 'false'; if (restore) focusKey(key); },
  });
  addInspector();
  const gridEdit = attachEdit({
    grid, editor, store, say: (m) => toolbar.say(m), sayError: (m) => toolbar.sayError(m), readOnly,
    openInspector: (key, opts) => { split.dataset.open = 'true'; inspector.open(key, opts); },
    inspectorOpen: () => inspector.isOpen(), closeInspector: () => inspector.close(),
  });
  function focusedKey() {
    const st = grid.state(); const p = grid.getPos();
    if (!st || mq.matches || p.col < FIRST_ITEM) return '';
    const row = st.rows[p.row], col = st.cols[p.col - FIRST_ITEM];
    return row && col ? `${row.email}|${col.id}` : '';
  }
  function focusKey(key) {
    const td = grid.cellFor(key);
    if (td && !mq.matches) grid.setRoving(Number(td.dataset.r), Number(td.dataset.c), { focus: true });
    else if (mq.matches) cards.focusItem(key);
  }
  const openInspector = (key, opts) => { split.dataset.open = 'true'; inspector.open(key, opts); };
  const legend = legendNode();
  const nomatch = h('div', { class: 'sis-gb__nomatch', hidden: true, dataset: { testid: 'sis-gb-nomatch' } },
    h('p', {}, GB.filters.noMatch), h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: () => fb && fb.clear() } }, GB.filters.noMatchAction));
  grid.el.id = 'sis-gb-grid';
  // Header "Grade in bulk" buttons: open the dialog for that item; when it applies something, drop cached reads and reload.
  grid.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-bulk-item]');
    if (!b || !model) return;
    bulkFor(b.dataset.bulkItem);
  });
  // Leaving the grid saves what is waiting (plan 9.4: debounce, or on blur).
  grid.el.addEventListener('focusout', (e) => {
    if (!ref.editor || grid.el.contains(e.relatedTarget)) return;
    // A cell that is replaced while it has focus also blurs; wait a tick and only flush when focus really left the grid.
    setTimeout(() => { if (alive && ref.editor && !grid.el.contains(document.activeElement)) ref.editor.flush(); }, 0);
  });

  const skip = h('a', { class: 'skip-link', href: '#sis-gb-grid', on: { click: (e) => { e.preventDefault(); focusGrid(); } } }, GB.skip);
  mountNodes(root, h('section', { class: 'sis-gb', 'aria-label': GB.title, dataset: { testid: 'sis-gradebook' } }, skip, ownMeta, barHost, toolbar.el, split));
  const focusGrid = () => { if (mq.matches) cards.el.querySelector('.sis-card__head')?.focus(); else grid.focus(); };

  const termLabel = () => (ctx.term && ctx.term.label) || 'this semester';

  // ---------- render ----------
  function fit() {
    // The grid fills the rest of the viewport and scrolls inside its own box (no page scroll behind it).
    const sc = grid.scroll;
    if (!sc.isConnected || mq.matches || !sc.getClientRects().length) { sc.style.maxHeight = ''; return; }
    const top = sc.getBoundingClientRect().top + window.scrollY;
    sc.style.maxHeight = Math.max(320, window.innerHeight - top - legend.offsetHeight - 24) + 'px';
  }

  function layout() {
    fb = filterBar({ model, filters, view, on: { change: onViewChange, shortcuts: showShortcuts } });
    barHost.replaceChildren(fb.el);
    body.replaceChildren(grid.el, cards.el, nomatch, legend);
    laidOut = true;
  }

  function render() {
    if (!ref.store || !laidOut) return 0;
    model = ref.store.model();
    const { rows, cols } = applyView(model, filters, view.sort);
    const phone = mq.matches;
    grid.el.hidden = phone; cards.el.hidden = !phone;
    const state = { model, rows, cols, view, label: GB.gridLabel(model.classInfo.name || 'Class'), onAction: (a) => { if (a === 'search') fb.focusSearch(); else showShortcuts(); },
      cellFlag: (k) => (ref.editor ? ref.editor.flag(k) : ''), onKey: gridEdit.onKey, afterRender: gridEdit.afterRender };
    let changed = 0;
    if (phone) cards.set({ model, rows, cols, flagOf: (k) => (ref.editor ? ref.editor.flag(k) : ''), onOpen: (key) => openInspector(key), onBulk: (itemId) => bulkFor(itemId) }); else changed = grid.set(state);
    nomatch.hidden = rows.length > 0;
    fb.sync(rows.length, model.rows.length, cols.length, model.cols.length);
    setMeta(GB.meta(model.rows.length, model.cols.length, timeText(model.generatedAt)));
    fit();
    return changed;
  }

  function bulkFor(itemId) {
    openBulkGrade(ctx, { itemId, onDone: () => { if (!alive) return; ctx.api.forget?.(); load(); } });
  }

  function onEditorChange() {
    if (!alive) return;
    render();
    toolbar.sync();
    inspector.refresh();
    const ck = ref.editor ? ref.editor.conflictKeys() : [];
    for (const k of [...announced]) if (!ck.includes(k)) announced.delete(k);
    if (ck.length && !inspector.isOpen() && !announced.has(ck[0])) { announced.add(ck[0]); openInspector(ck[0], { focus: false }); toolbar.sayError(GB.edit.status.conflict(ck.length)); }
  }
  const announced = new Set();

  function onViewChange(kind) {
    if (kind !== 'filter') saveView(view);
    render();
  }

  function showShortcuts() {
    const list = h('dl', { class: 'sis-keys' }, GB.shortcuts.flatMap(([k, d]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, d)]));
    openModal({ title: GB.shortcutsTitle, body: list, testid: 'sis-shortcuts-modal', actions: [{ label: GB.close, variant: 'primary', autofocus: true }] });
  }

  // ---------- loading ----------
  async function fetchRecord(since) {
    const reply = await ctx.api('sisGetClass', { classId, ...(since ? { sinceVersion: since } : {}) });
    if (!reply || reply.result === 'error') throw Object.assign(new Error((reply && reply.error) || 'error'), { code: reply && reply.error, offline: !!(reply && reply.offline) });
    return reply;
  }

  async function load() {
    const seq = ++loadSeq;
    ctx.setStatus('loading');
    try {
      const reply = await fetchRecord();
      if (!alive || seq !== loadSeq) return;
      if (ref.editor) { ref.editor.flush(); ref.editor.destroy(); }
      announced.clear();
      inspector.close({ restore: false });
      ref.store = createStore(reply);
      ref.editor = createEditor({ store: ref.store, api: ctx.api, getClassId: () => classId, onChange: onEditorChange });
      model = ref.store.model();
      if (fb) { fb.destroy(); fb = null; }
      laidOut = false;
      if (!model.cols.length) {
        const E = GB.empty(termLabel());
        barHost.replaceChildren(); body.replaceChildren();
        setMeta(GB.meta(model.rows.length, 0, timeText(model.generatedAt)));
        ctx.setStatus('empty', { title: E.body, body: E.why, action: { label: E.action, onClick: () => ctx.go('assignments', { class: classId }) } });
        return;
      }
      layout();
      render();
      toolbar.sync();
      ctx.setStatus('ready');
      requestAnimationFrame(fit); // the content was hidden while loading, so measure once it shows
    } catch (e) {
      if (!alive || seq !== loadSeq) return;
      const kind = classify(e);
      ctx.setStatus(kind, kind === 'denied' ? GB.denied : { retry: load });
    }
  }

  // Poll: merge by cell, never a full re-render, never while the tab is hidden. A failed poll never blanks the grid.
  async function poll() {
    if (!alive || document.hidden || !model || !laidOut || (ref.editor && ref.editor.busy())) return;
    try {
      const reply = await fetchRecord(ref.store.version);
      if (!alive || reply.unchanged || (ref.editor && ref.editor.busy())) return;
      ref.store.adopt(reply);
      const n = render();
      inspector.refresh();
      const live = fb && fb.el.querySelector('[data-testid="sis-gb-live"]');
      if (live && n) live.textContent = GB.updated(n);
    } catch { /* the next poll tries again */ }
  }
  const timer = setInterval(poll, POLL_MS);

  const onMq = () => render();
  mq.addEventListener('change', onMq);
  const onResize = () => fit();
  window.addEventListener('resize', onResize);

  // The shell has already updated ctx.classId. (It may also pass the new value.)
  ctx.onChange((next) => {
    classId = (next && next.classId) || ctx.classId;
    filters.q = ''; filters.attention = false; filters.missingOnly = false; filters.categories = []; view.sort = 'name';
    load();
  });

  await load();

  const onUnload = (e) => { if (ref.editor && ref.editor.dirty()) { e.preventDefault(); e.returnValue = GB.edit.leave; return GB.edit.leave; } };
  window.addEventListener('beforeunload', onUnload);
  const offGuard = registerLeaveGuard(() => (ref.editor && ref.editor.dirty() ? GB.edit.leave : ''));

  return function cleanup() {
    alive = false; clearInterval(timer);
    window.removeEventListener('beforeunload', onUnload);
    offGuard();
    if (ref.editor) { ref.editor.flush(); ref.editor.destroy(); }
    inspector.close({ restore: false }); toolbar.destroy();
    window.removeEventListener('resize', onResize); mq.removeEventListener('change', onMq);
    fb && fb.destroy(); grid.destroy(); cards.destroy();
  };
}

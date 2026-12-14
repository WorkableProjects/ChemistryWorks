// ChemSIS Gradebook page, read-only (Phase 5). Plan: docs/v9-sis-ui-plan.md 7.3, 7.4, 7.6, 8.2, 9.
// Page contract: `mount(root, ctx)`; ctx = { api(action, body), classId, term, classes, settings, go(page, params),
// setStatus(state, msg), onChange(fn), setHeader?({ meta }) }. The shell owns the title, the meta line and the loading / empty /
// error / offline / denied frames; this file fills `root` with the filter bar, the grid (phones: cards) and the legend.
// Returns a cleanup function. Styles: css/sis.css `/* grid */` (loaded by the shell).
import { h, mount as mountNodes, openModal } from '../../../ui.js';
import { GB } from './copy.js';
import { buildModel } from './model.js';
import { applyView, emptyFilters, loadView, saveView, filterBar } from './filters.js';
import { createGrid } from './grid.js';
import { createCards } from './cards.js';
import { legendNode } from './legend.js';
import { openBulkGrade } from '../bulk/grade-dialog.js';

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
  const filters = emptyFilters();
  const view = { ...loadView(), sort: 'name' };
  const mq = window.matchMedia(PHONE);

  // Without a shell header (tests, harness) the page shows its own meta line.
  const ownMeta = typeof ctx.setHeader === 'function' ? null : h('p', { class: 'sis-gb__meta cs-meta tnum', dataset: { testid: 'sis-gb-meta' } });
  const setMeta = (text) => { if (ownMeta) ownMeta.textContent = text; else ctx.setHeader({ meta: text }); };
  const barHost = h('div', { class: 'sis-gb__bar' });
  const body = h('div', { class: 'sis-gb__body' });
  const grid = createGrid();
  const cards = createCards();
  const legend = legendNode();
  const nomatch = h('div', { class: 'sis-gb__nomatch', hidden: true, dataset: { testid: 'sis-gb-nomatch' } },
    h('p', {}, GB.filters.noMatch), h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: () => fb && fb.clear() } }, GB.filters.noMatchAction));
  grid.el.id = 'sis-gb-grid';
  // Header "Grade in bulk" buttons: open the dialog for that item; when it applies something, drop cached reads and reload.
  grid.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-bulk-item]');
    if (!b || !model) return;
    openBulkGrade(ctx, { itemId: b.dataset.bulkItem, onDone: () => { if (!alive) return; ctx.api.forget?.(); load(); } });
  });

  const skip = h('a', { class: 'skip-link', href: '#sis-gb-grid', on: { click: (e) => { e.preventDefault(); focusGrid(); } } }, GB.skip);
  mountNodes(root, h('section', { class: 'sis-gb', 'aria-label': GB.title, dataset: { testid: 'sis-gradebook' } }, skip, ownMeta, barHost, body));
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
    if (!model || !laidOut) return 0;
    const { rows, cols } = applyView(model, filters, view.sort);
    const phone = mq.matches;
    grid.el.hidden = phone; cards.el.hidden = !phone;
    const state = { model, rows, cols, view, label: GB.gridLabel(model.classInfo.name || 'Class'), onAction: (a) => { if (a === 'search') fb.focusSearch(); else showShortcuts(); } };
    let changed = 0;
    if (phone) cards.set({ model, rows, cols }); else changed = grid.set(state);
    nomatch.hidden = rows.length > 0;
    fb.sync(rows.length, model.rows.length, cols.length, model.cols.length);
    setMeta(GB.meta(model.rows.length, model.cols.length, timeText(model.generatedAt)));
    fit();
    return changed;
  }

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
      model = buildModel(reply);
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
    if (!alive || document.hidden || !model || !laidOut) return;
    try {
      const reply = await fetchRecord(model.version);
      if (!alive || reply.unchanged) return;
      model = buildModel(reply);
      const n = render();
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

  return function cleanup() {
    alive = false; clearInterval(timer);
    window.removeEventListener('resize', onResize); mq.removeEventListener('change', onMq);
    fb && fb.destroy(); grid.destroy(); cards.destroy();
  };
}

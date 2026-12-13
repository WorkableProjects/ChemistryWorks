// ChemSIS staff shell (view `sis`): top bar with the command bar (class and quarter), an icon rail, one page at a time.
// Route: ?admin=true&app=sis&page=<home|gradebook|assignments|tutoring|students|reports|setup>&class=<id>&quarter=<q1..q4|year>
// (class and quarter are restored from the URL on load and written back on every change).
//
// PAGE CONTRACT. Each page is a module exporting `async function mount(root, ctx)` that may return a cleanup function:
//   js/views/sis/pages/<page>.js  (the gradebook is js/views/sis/gradebook/index.js)
// The shell owns the h1, the meta line, the page actions, the skeleton / empty / error frames and the footer; the page fills `root`.
//   ctx = { api(action, body) -> Promise<reply>, classId, quarter, classes, quarters, settings, params, go(page, params), setStatus(state, msg),
//           onChange(fn), setHeader({ title?, meta?, actions? }), setNeedsCategory(n) }
//   classId   '' on an all-classes page (Home, Students, Reports) when "All classes" is picked; always a class id on the others.
//   quarter   'q1'..'q4' or 'year'.  quarters = [{ id, label, start, end }] (no 'year').  params = page-owned extras from the URL.
//   setStatus('loading'|'empty'|'error'|'offline'|'denied'|'ready', msg?)  msg: string or { title, body, action: { label, onClick }, retry }.
//   onChange(fn): class or quarter changed. ctx.classId / ctx.quarter are already updated. With no handler the page is re-mounted.
//   If the page renders its own <h1> the shell's header is hidden.
// Contract testids: sis-root, sis-top, sis-menu, sis-rail, sis-nav-<page>, sis-badge-assignments, sis-class, sis-quarter-<id>,
// sis-quarter-select, sis-apps, sis-title, sis-meta, sis-footer, sis-scrim, sis-cmd-toggle.

import { h, mount, icon, themeControl, toast } from '../../ui.js';
import { applyRole } from '../../lib/theme.js';
import { SHELL, COPY } from './copy.js';
import { makeStaffApi } from './api.js';
import { pageFrame } from './parts/frame.js';
import { PAGES, ALL_CLASSES_PAGES, NO_CLASS_PAGES, NO_QUARTER_PAGES, readRoute, buildSearch, defaultQuarter, notStarted } from './route.js';

export const styles = ['scheduler', 'sis'];

const RAIL = [
  ['home', 'home'], ['gradebook', 'sheet'], ['assignments', 'layers'], ['tutoring', 'calendar'], ['students', 'users'], ['reports', 'file-text'], ['setup', 'settings'],
];
const SHAPE = { home: 'table', students: 'table', gradebook: 'grid', assignments: 'list', tutoring: 'list', reports: 'cards', setup: 'cards' };
const PAGE_LOADERS = {
  home: () => import('./pages/home.js'),
  gradebook: () => import('./gradebook/index.js'),
  assignments: () => import('./pages/assignments.js'),
  tutoring: () => import('./pages/tutoring.js'),
  students: () => import('./pages/students.js'),
  reports: () => import('./pages/reports.js'),
  setup: () => import('./pages/setup.js'),
};
const img = (src, cls, alt = '', w, hgt) => h('img', { class: cls, src, alt, width: w, height: hgt });

export function render(host, appCtx, params = {}) {
  applyRole('admin');
  const api = makeStaffApi({ gasUrl: appCtx.config.GAS_WEB_APP_URL });
  const route = readRoute(`?${new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v != null)).toString()}`);
  const state = { page: route.page, classId: route.classId, quarter: route.quarter, extra: route.extra };
  let classes = [], quarters = [], settings = null, needs = 0;
  let sideOpen = false, alive = true, ready = false;
  let mountSeq = 0, cleanup = null, handlers = [], pctx = null, headerObserver = null;

  // ----- frame -----
  const frame = pageFrame({ shape: SHAPE[state.page] || 'table' });
  const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-live' } });
  const titleEl = h('h1', { class: 'sis-head__title', 'data-view-title': '', tabindex: '-1', dataset: { testid: 'sis-title' } }, SHELL.pages[state.page]);
  const metaEl = h('p', { class: 'cs-meta sis-head__meta', dataset: { testid: 'sis-meta' } });
  const actionsEl = h('div', { class: 'sis-head__actions' });
  const head = h('div', { class: 'sis-head' }, h('div', { class: 'sis-head__text' }, titleEl, metaEl), actionsEl);
  const footer = h('p', { class: 'sis-footer', dataset: { testid: 'sis-footer' } }, COPY.footer);

  // ----- command bar -----
  const classSel = h('select', { class: 'cs-select sis-cmd__class', id: 'sis-class', dataset: { testid: 'sis-class' }, on: { change: () => pickClass(classSel.value) } });
  const quarterSeg = h('div', { class: 'seg sis-cmd__seg', role: 'group', 'aria-label': SHELL.quarterLabel, dataset: { testid: 'sis-quarters' } });
  const quarterSel = h('select', { class: 'cs-select sis-cmd__qsel', id: 'sis-quarter', 'aria-label': SHELL.quarterLabel, dataset: { testid: 'sis-quarter-select' }, on: { change: () => pickQuarter(quarterSel.value) } });
  const classField = h('div', { class: 'sis-cmd__field' }, h('label', { class: 'sr-only', for: 'sis-class' }, SHELL.classLabel), classSel);
  const quarterField = h('div', { class: 'sis-cmd__field sis-cmd__field--q' }, quarterSeg, quarterSel);
  const cmd = h('div', { class: 'sis-cmd', role: 'group', 'aria-label': SHELL.classAndQuarter, id: 'sis-cmd', dataset: { testid: 'sis-cmd' } }, classField, quarterField);
  const cmdToggle = h('button', { type: 'button', class: 'sis-icon sis-cmdtoggle', 'aria-expanded': 'false', 'aria-controls': 'sis-cmd', 'aria-label': SHELL.classAndQuarter, title: SHELL.classAndQuarter,
    dataset: { testid: 'sis-cmd-toggle' }, on: { click: () => { const open = !root.classList.contains('sis--cmd-open'); root.classList.toggle('sis--cmd-open', open); cmdToggle.setAttribute('aria-expanded', String(open)); } } },
  icon('filter', { size: 20 }));

  const menuBtn = h('button', { type: 'button', class: 'sis-icon sis-menu', 'aria-expanded': 'false', 'aria-controls': 'sis-rail', 'aria-label': SHELL.openMenu, dataset: { testid: 'sis-menu' },
    on: { click: () => setSide(!sideOpen) } }, icon('menu', { size: 20 }));
  const brand = h('a', { class: 'sis-brand', href: buildSearch({ page: 'home' }), 'aria-label': SHELL.appName, on: { click: (e) => { e.preventDefault(); go('home'); } } },
    img('assets/brand/sis/sis-lockup.svg', 'sis-brand__lockup sis-light', '', 110, 44), img('assets/brand/sis/sis-lockup-dark.svg', 'sis-brand__lockup sis-dark', '', 110, 44),
    img('assets/brand/sis/sis-mark.svg', 'sis-brand__mark sis-light', '', 26, 36), img('assets/brand/sis/sis-mark-dark.svg', 'sis-brand__mark sis-dark', '', 26, 36));
  const appsBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-apps', dataset: { testid: 'sis-apps' }, 'aria-label': SHELL.apps, title: SHELL.apps,
    on: { click: () => appCtx.navigate('apps') } }, icon('grid', { size: 16 }), h('span', { class: 'sis-apps__label' }, SHELL.apps));
  const top = h('header', { class: 'sis-top', dataset: { testid: 'sis-top' } },
    h('div', { class: 'sis-top__left' }, menuBtn, brand),
    cmd,
    h('div', { class: 'sis-top__right' }, cmdToggle, appsBtn, themeControl()));

  // ----- rail -----
  const rail = h('nav', { class: 'sis-rail', id: 'sis-rail', 'aria-label': SHELL.railLabel, dataset: { testid: 'sis-rail' } });
  const scrim = h('div', { class: 'sis-scrim', 'aria-hidden': 'true', dataset: { testid: 'sis-scrim' }, on: { click: () => setSide(false) } });
  const skip = h('a', { class: 'sis-skip', href: '#sis-main', on: { click: (e) => { e.preventDefault(); titleEl.focus(); } } }, SHELL.skipToContent);
  const main = h('div', { class: 'sis-main', id: 'sis-main' }, head, frame.el, footer);
  const root = h('main', { class: ['cs', 'sis-shell'], dataset: { testid: 'sis-root', page: state.page } }, skip, top,
    h('div', { class: 'sis-layout' }, rail, scrim, main), live);
  mount(host, root);

  const onKey = (e) => { if (e.key === 'Escape' && sideOpen) { setSide(false); menuBtn.focus(); } };
  document.addEventListener('keydown', onKey);

  function setSide(open) {
    sideOpen = open;
    root.classList.toggle('sis--side-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) requestAnimationFrame(() => rail.querySelector('a[aria-current="page"], a')?.focus());
  }

  // ----- state helpers -----
  const needsClass = (page) => !ALL_CLASSES_PAGES.has(page) && !NO_CLASS_PAGES.has(page);
  const effectiveClass = (page) => {
    if (NO_CLASS_PAGES.has(page)) return state.classId && classes.some((c) => c.id === state.classId) ? state.classId : '';
    if (state.classId && classes.some((c) => c.id === state.classId)) return state.classId;
    return ALL_CLASSES_PAGES.has(page) ? '' : (classes[0]?.id || '');
  };
  const quarterObj = () => quarters.find((q) => q.id === state.quarter) || null;
  const searchFor = (page, extra = {}) => buildSearch({ page, classId: NO_CLASS_PAGES.has(page) ? '' : effectiveClass(page), quarter: NO_QUARTER_PAGES.has(page) ? '' : state.quarter, extra });
  const writeUrl = () => { if (alive) history.replaceState(null, '', `${location.pathname}${searchFor(state.page, state.extra)}`); };

  function paintRail() {
    const link = (id, ic) => {
      const badge = id === 'assignments' && needs > 0 ? [h('span', { class: 'sis-nav__badge cs-num', 'aria-hidden': 'true', dataset: { testid: 'sis-badge-assignments' } }, String(needs)),
        h('span', { class: 'sr-only' }, SHELL.needsCategoryBadge(needs))] : null;
      return h('a', { class: 'sis-nav', href: searchFor(id), 'aria-current': state.page === id ? 'page' : null, dataset: { testid: `sis-nav-${id}` },
        on: { click: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(id); } } },
      h('span', { class: 'sis-nav__icon' }, icon(ic, { size: 20 }), badge), h('span', { class: 'sis-nav__label' }, SHELL.pages[id]));
    };
    const items = RAIL.map(([id, ic]) => link(id, ic));
    mount(rail, ...items.slice(0, -1), h('span', { class: 'sis-rail__spacer' }), items[items.length - 1]);
  }

  function paintPickers() {
    const page = state.page;
    const cls = effectiveClass(page);
    const withAll = ALL_CLASSES_PAGES.has(page);
    mount(classSel, ...(withAll ? [h('option', { value: '' }, SHELL.allClasses)] : []),
      ...classes.map((c) => h('option', { value: c.id }, `${c.name} · ${COPY_period(c.period)}`)));
    classSel.value = cls;
    classField.hidden = NO_CLASS_PAGES.has(page);
    quarterField.hidden = NO_QUARTER_PAGES.has(page);
    const opts = [...quarters.map((q) => ({ id: q.id, label: q.label, ns: notStarted(q) })), { id: 'year', label: SHELL.year, ns: false }];
    mount(quarterSeg, ...opts.map((o) => h('button', { type: 'button', class: 'seg__btn', 'aria-pressed': String(state.quarter === o.id), 'aria-label': SHELL.quarterOption(o.label, o.ns),
      dataset: { testid: `sis-quarter-${o.id}` }, on: { click: () => pickQuarter(o.id) } }, o.label)));
    mount(quarterSel, ...opts.map((o) => h('option', { value: o.id }, SHELL.quarterOption(o.label, o.ns))));
    quarterSel.value = state.quarter;
    cmdToggle.hidden = NO_CLASS_PAGES.has(page) && NO_QUARTER_PAGES.has(page);
  }
  const COPY_period = (p) => (p ? `Period ${p}` : 'No period');

  function paintChrome() {
    root.dataset.page = state.page;
    titleEl.textContent = SHELL.pages[state.page];
    metaEl.textContent = '';
    actionsEl.replaceChildren();
    head.hidden = false;
    paintRail();
    paintPickers();
    writeUrl();
  }

  // ----- navigation -----
  function go(page, p = {}) {
    if (!PAGES.includes(page)) return;
    const { class: c, quarter: q, ...extra } = p || {};
    if (c !== undefined) state.classId = c;
    if (q) state.quarter = String(q).toLowerCase();
    state.page = page;
    state.extra = extra;
    setSide(false);
    mountPage({ focus: true });
  }
  function pickClass(id) {
    state.classId = id;
    afterPick();
  }
  function pickQuarter(id) {
    if (state.quarter === id) return;
    state.quarter = id;
    afterPick();
  }
  function afterPick() {
    paintChrome();
    root.classList.remove('sis--cmd-open');
    cmdToggle.setAttribute('aria-expanded', 'false');
    if (pctx) { pctx.classId = effectiveClass(state.page); pctx.quarter = state.quarter; }
    if (handlers.length && pctx) { const hs = handlers.slice(); hs.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); } else mountPage();
  }

  // ----- status and header, per mounted page -----
  function makeCtx(seq) {
    const live2 = () => alive && seq === mountSeq;
    const c = {
      api, classes, quarters, settings, params: { ...state.extra },
      classId: effectiveClass(state.page), quarter: state.quarter,
      go: (page, p) => { if (live2()) go(page, p); },
      setStatus(st, msg) {
        if (!live2()) return;
        frame.setState(st, msg);
        if (st === 'denied') { toast(COPY.notAllowed, { type: 'info' }); appCtx.navigate('sisstudent'); }
        if (st === 'ready' || st === 'empty') live.textContent = '';
      },
      onChange(fn) { if (live2() && typeof fn === 'function') handlers.push(fn); },
      setHeader({ title, meta, actions } = {}) {
        if (!live2()) return;
        if (title != null) titleEl.textContent = title;
        if (meta != null) metaEl.textContent = meta;
        if (actions !== undefined) actionsEl.replaceChildren(...[].concat(actions || []).filter(Boolean));
      },
      setNeedsCategory(n) { if (alive && Number.isFinite(n) && n !== needs) { needs = n; paintRail(); } },
    };
    return c;
  }

  const runCleanup = () => { try { cleanup?.(); } catch (e) { console.error(e); } cleanup = null; handlers = []; headerObserver?.disconnect(); headerObserver = null; };

  async function mountPage({ focus = false } = {}) {
    const seq = ++mountSeq;
    runCleanup();
    pctx = null;
    const page = state.page;
    frame.reset();
    frame.setState('loading');
    paintChrome();
    if (focus) { live.textContent = SHELL.pages[page]; titleEl.focus({ preventScroll: true }); }
    if (!ready) return; // bootstrap() mounts the first page once the classes and settings are known
    if (needsClass(page) && !classes.length) {
      frame.setState('empty', { title: SHELL.noClasses.title, body: SHELL.noClasses.body, action: { label: SHELL.noClasses.action, onClick: () => appCtx.navigate('admin') } });
      return;
    }
    let mod;
    try { mod = await PAGE_LOADERS[page](); } catch (e) {
      if (seq !== mountSeq) return;
      console.error(e);
      if (page === 'gradebook') frame.setState('empty', { title: SHELL.comingSoon.title, body: SHELL.comingSoon.gradebook });
      else frame.setState('error', { retry: () => mountPage() });
      return;
    }
    if (seq !== mountSeq) return;
    pctx = makeCtx(seq);
    // A page that draws its own <h1> replaces the shell header.
    headerObserver = new MutationObserver(() => { head.hidden = !!frame.content.querySelector('h1'); });
    headerObserver.observe(frame.content, { childList: true, subtree: true });
    try {
      const res = await mod.mount(frame.content, pctx);
      if (seq !== mountSeq) { if (typeof res === 'function') try { res(); } catch (e) { console.error(e); } return; }
      cleanup = typeof res === 'function' ? res : null;
    } catch (e) {
      console.error(e);
      if (seq === mountSeq) frame.setState('error', { retry: () => mountPage() });
    }
  }

  // ----- bootstrap: settings, class list, quarter -----
  async function bootstrap() {
    frame.setState('loading');
    const s = await api('sisGetSettings');
    if (!alive) return;
    if (s.result !== 'success') return failBoot(s);
    settings = s.settings;
    needs = Number(s.needsCategoryCount) || 0;
    quarters = (settings.quarters || []).map((q) => ({ id: String(q.id).toLowerCase(), label: q.name || String(q.id).toUpperCase(), start: q.start, end: q.end }));
    if (!(state.quarter === 'year' || quarters.some((q) => q.id === state.quarter))) state.quarter = defaultQuarter(quarters);
    const hm = await api('sisHome', { quarter: state.quarter });
    if (!alive) return;
    if (hm.result !== 'success') return failBoot(hm);
    classes = (hm.classes || []).map((c) => ({ id: c.id, name: c.name, period: c.period }));
    needs = Number(hm.needsCategoryCount) || needs;
    ready = true;
    mountPage();
  }
  function failBoot(r) {
    if (r.error === 'forbidden' || r.error === 'not_admin' || r.error === 'invalid_token') {
      frame.setState('denied', { action: { label: SHELL.denied.action, onClick: () => appCtx.navigate('sisstudent') } });
      toast(COPY.notAllowed, { type: 'info' });
      appCtx.navigate('sisstudent');
      return;
    }
    frame.setState(r.offline ? 'offline' : 'error', { retry: () => bootstrap() });
  }

  paintChrome();
  bootstrap();

  return () => {
    alive = false;
    mountSeq++;
    runCleanup();
    frame.dispose();
    document.removeEventListener('keydown', onKey);
  };
}

// Admin panel: library, test builder, grading, settings.
// Sub-views live in js/views/admin/*.js. Builder state is module-level so it survives section switches.

import { h, mount, icon, openModal } from '../ui.js';
import { CONFIG } from '../config.js';
import { load, save, remove } from '../lib/storage.js';
import { S as builderState } from './admin/builder/state.js';
import { renderBuilder, setBuilderTest, newBuilderTest, builderIsDirty, getBuilderTest } from './admin/builder/index.js';
import { renderLibrary, setLibraryQuery } from './admin/library.js';
import { renderGrading, setGradingFocus } from './admin/grading.js';
import { renderDashboard } from './admin/dashboard.js';
import { buildAdminShell, NAV_ITEMS, isAvailable, registerNavItem } from './admin/shell.js';
import { renderClasses } from './admin/classes.js';
import { renderBank } from './admin/bank.js';
import { renderAccommodations } from './admin/accommodations.js';
import { renderLive } from './admin/live.js';
import { renderImport } from './admin/import.js';
import { renderTags } from './admin/tags.js';
import { renderStudent, installStudentLinks } from './admin/student.js';
import { renderMastery } from './admin/mastery.js';
import { renderGuardians } from './admin/guardians.js';

import { renderSettings } from './admin/settings.js';
import { mountPalette } from './admin/palette.js';
import { registerShortcuts, MOD_LABEL } from '../lib/shortcuts.js';
import { clearAdminConfirmed } from '../lib/admin-session.js';

export * from './admin/stats.js';

// `?section=` is the old deep link; `params.tab` wins when a caller passes one.
const requestedTab = (params) => params?.tab || new URLSearchParams(location.search).get('section') || '';

// Tools views in the sidebar shell.
registerNavItem({ id: 'bank', render: (host, ctx, o) => renderBank(host, ctx, o) });
registerNavItem({ id: 'classes', render: (host, ctx, o) => renderClasses(host, ctx, o) });
registerNavItem({ id: 'accommodations', render: (host, ctx, o) => renderAccommodations(host, ctx, o) });
registerNavItem({ id: 'live', render: (host, ctx, o) => renderLive(host, ctx, o) });
registerNavItem({ id: 'tags', render: (host, ctx, o) => renderTags(host, ctx, o) });
registerNavItem({ id: 'import', render: (host, ctx, o) => renderImport(host, ctx, o) });
// Teacher student view: opened by link (?section=student&email=), not listed in the sidebar.
// Chem Scheduler is its own app (view `csadmin`), reached from the teacher launcher or the Apps button in the top bar.
registerNavItem({ id: 'gradebook', label: 'Gradebook', icon: 'sheet', group: 'classes',
  render: (host, ctx) => { let stop; import('./admin/gradebook.js').then((m) => { if (host.isConnected) stop = m.renderGradebook(host, ctx); }); return () => stop?.(); } });
registerNavItem({ id: 'atrisk', label: 'At-risk students', icon: 'alert', group: 'classes',
  render: (host, ctx) => { import('./scheduler/atrisk.js').then((m) => { if (host.isConnected) m.renderAtRisk(host, ctx); }); } });
registerNavItem({ id: 'planner', label: 'Unit planner', icon: 'calendar', group: 'classes',
  render: (host, ctx, o) => { let stop; import('./admin/planner.js').then((m) => { if (host.isConnected) stop = m.renderPlanner(host, ctx, o); }); return () => stop?.(); } });
registerNavItem({ id: 'mastery', label: 'Skills heat map', icon: 'chart', group: 'classes', render: (host, ctx, o) => renderMastery(host, ctx, o) });
registerNavItem({ id: 'announcements', label: 'Announcements', icon: 'send', group: 'tools',
  render: (host, ctx) => { let stop; import('./admin/announcements.js').then((m) => { if (host.isConnected) stop = m.renderAnnouncements(host, ctx); }); return () => stop?.(); } });
registerNavItem({ id: 'guardians', label: 'Guardian updates', icon: 'send', group: 'classes', render: (host, ctx, o) => renderGuardians(host, ctx, o) });
registerNavItem({ id: 'livesession', label: 'Live session', icon: 'monitor', group: 'assess',
  render: (host, ctx, o) => { let stop; import('./admin/live-session.js').then((m) => { if (host.isConnected) stop = m.renderLiveSession(host, ctx, o); }); return () => stop?.(); } });
registerNavItem({ id: 'labs', label: 'Labs', icon: 'flask', group: 'content',
  render: (host, ctx, o) => { let stop; import('./admin/lab-builder.js').then((m) => { if (host.isConnected) stop = m.renderLabs(host, ctx, o); }); return () => stop?.(); } });
registerNavItem({ id: 'student', label: 'Student', icon: 'user', hidden: true, render: (host, ctx, o) => renderStudent(host, ctx, o) });

/* ---------------------------------------------------------------------------------------------------------------
   Sidebar shell: top bar, sidebar, dashboard.
   --------------------------------------------------------------------------------------------------------------- */
/** Stylesheets this view needs; app.js loads them before the first render (js/lib/css-loader.js). */
export const styles = ['admin-shell', 'admin', 'hub-admin', 'classroom', 'admin-student', 'grading', 'item-analysis', 'planner', 'export', 'appearance', 'references', 'runner', 'qtypes', 'diagrams'];

export function render(root, ctx, params = {}) {
  const sectionOk = (id) => NAV_ITEMS.some((t) => t.id === id && isAvailable(t));
  let tab = requestedTab(params) || load('adminTab', 'dashboard', 'session');
  if (!sectionOk(tab)) tab = 'dashboard';
  let tabCleanup = null;

  const sheetLink = CONFIG.SHEET_URL
    ? h('a', { class: 'btn btn--ghost btn--sm', href: CONFIG.SHEET_URL, target: '_blank', rel: 'noopener', 'aria-label': 'Open Google Sheet', dataset: { testid: 'sheet-link' } }, icon('sheet', { size: 16 }), h('span', { class: 'adm-hide-sm' }, 'Open Google Sheet'))
    : h('a', { class: 'btn btn--ghost btn--sm is-disabled', role: 'link', 'aria-disabled': 'true', tabindex: '-1', title: 'Set SHEET_URL in js/config.js to link your Google Sheet', 'aria-label': 'Open Google Sheet (not set up)', dataset: { testid: 'sheet-link' } }, icon('sheet', { size: 16 }), h('span', { class: 'adm-hide-sm' }, 'Open Google Sheet'));
  const lock = () => {
    remove('adminKey', 'session');
    clearAdminConfirmed();
    ctx.navigate('landing');
  };
  const lockBtn = h('button', { class: 'btn btn--subtle btn--sm', type: 'button', 'aria-label': 'Lock', dataset: { testid: 'lock-admin' }, on: { click: lock } }, icon('logout', { size: 16 }), h('span', { class: 'adm-hide-sm' }, 'Lock'));
  const appsBtn = h('button', { class: 'btn btn--subtle btn--sm', type: 'button', title: 'Switch to Chem Scheduler', 'aria-label': 'Chem Scheduler', dataset: { testid: 'open-scheduler' },
    on: { click: () => ctx.navigate('csadmin', { fromApps: true }) } }, icon('calendar', { size: 16 }), h('span', { class: 'ash-hide-md' }, 'Chem Scheduler'));
  const newBtn = h('button', { class: 'btn btn--primary btn--sm', type: 'button', dataset: { testid: 'new-test' }, on: { click: () => startNew() } }, icon('plus', { size: 16 }), h('span', { class: 'ash-newlabel' }, 'New test'));

  const remember = (code) => {
    const c = String(code || '').trim();
    if (!c) return;
    const list = [c, ...load('adminRecent', []).filter((x) => x !== c)].slice(0, 4);
    save('adminRecent', list);
    shell.setRecent(list);
  };

  const shell = buildAdminShell({
    navigate: ctx.navigate,
    items: NAV_ITEMS, current: tab, newBtn, sheetLink: h('span', { class: 'ash-toplinks' }, appsBtn, sheetLink), lockBtn,
    getTestCode: () => { try { return getBuilderTest().code || ''; } catch { return ''; } },
    onHome: () => select('dashboard'),
    onNavigate: (id) => select(id),
    onSignOut: lock,
    onTestTab: (t) => select(t.section, { force: true, testTab: t.id, focus: t.focus }),
    onRecent: (code) => {
      let cur = '';
      try { cur = getBuilderTest().code; } catch { /* none */ }
      if (cur === code) select('builder');
      else { setLibraryQuery(code); select('library', { force: true }); }
    },
  });
  const panel = shell.panel;

  function startNew() {
    const go = () => { newBuilderTest(); select('builder', { force: true }); };
    if (!builderIsDirty()) return go();
    openModal({
      title: 'Start a new test?', testid: 'confirm-new-test',
      body: 'The test currently in the builder will be replaced. Save it as a draft or download it first if you want to keep it.',
      actions: [
        { label: 'Cancel', variant: 'ghost', autofocus: true },
        { label: 'Start new test', variant: 'primary', testid: 'confirm-action', onClick: (close) => { close(); go(); } },
      ],
    });
  }

  const openInBuilder = (test, { questionId } = {}) => {
    setBuilderTest(test);
    // Open the one question the caller named (item analysis "Fix key").
    const q = questionId ? builderState.test.questions.find((x) => String(x.id) === String(questionId)) : null;
    if (q) builderState.open.add(q);
    remember(test && test.code);
    select('builder', { force: true });
  };
  const goSettings = () => select('settings');
  const goGrading = (code) => { setGradingFocus({ code, openFirst: false }); select('grading', { force: true }); };
  const gradeNext = ({ code } = {}) => { setGradingFocus({ code: code || 'all', openFirst: true }); select('grading', { force: true }); };

  function drawTab(opts = {}) {
    try { tabCleanup?.(); } catch (e) { console.error(e); }
    tabCleanup = null;
    panel.setAttribute('aria-label', (NAV_ITEMS.find((t) => t.id === tab) || {}).label || 'Admin');
    panel.classList.remove('adm-panel--in');
    void panel.offsetWidth;
    panel.classList.add('adm-panel--in');
    panel.dataset.tab = tab;
    const host = h('div', { class: 'adm-tabhost', dataset: { tab } });
    mount(panel, host);
    const extra = NAV_ITEMS.find((t) => t.id === tab && typeof t.render === 'function');
    const views = {
      dashboard: () => renderDashboard(host, ctx, { go: select, newTest: startNew, openInBuilder, goSettings, gradeNext }),
      library: () => renderLibrary(host, ctx, { openInBuilder, goSettings, goGrading }),
      builder: () => renderBuilder(host, ctx),
      grading: () => renderGrading(host, ctx, { goSettings, openInBuilder }),
      settings: () => renderSettings(host, ctx, { openInBuilder, go: select }),
    };
    const sub = extra ? () => extra.render(host, ctx, { openInBuilder, goSettings, go: select }) : views[tab];
    const res = sub();
    tabCleanup = typeof res === 'function' ? res : null;
    if (tab === 'builder') remember(getBuilderTest().code);
    if (opts.focus === 'settings') requestAnimationFrame(() => panel.querySelector('[aria-label="Test settings"]')?.scrollIntoView({ block: 'start', behavior: 'auto' }));
  }

  function select(id, { force = false, testTab = '', focus = '' } = {}) {
    if (!sectionOk(id)) return;
    if (id === tab && !force) return;
    tab = id;
    save('adminTab', id, 'session');
    shell.setCurrent(id, { testTab });
    drawTab({ focus });
  }

  mount(root, shell.el);
  // Linked student names open the teacher-only student overview in a slide-in panel.
  const offStudentLinks = installStudentLinks(root, ctx, { go: select });
  drawTab();
  shell.setRecent(load('adminRecent', []));

  // Command palette (Ctrl/Cmd K) and the "G then X" shortcuts; both read NAV_ITEMS, so new sections appear on their own.
  const palette = mountPalette({ ctx, navItems: NAV_ITEMS, isAvailable, select, startNew });
  const offShortcuts = registerShortcuts({
    admin: true,
    actions: {
      grading: () => select('grading'), library: () => select('library'), builder: () => select('builder'), classes: () => select('classes'),
      home: () => select('dashboard'), gradebook: () => select('gradebook'), scheduler: () => ctx.navigate('csadmin', { fromApps: true }),
    },
    page: { title: 'Teacher panel', rows: [{ keys: [MOD_LABEL, 'K'], text: 'Search tests, students, questions and sections' }] },
  });

  return () => {
    offStudentLinks();
    palette?.destroy();
    offShortcuts();
    shell.destroy();
    try { tabCleanup?.(); } catch (e) { console.error(e); }
  };
}

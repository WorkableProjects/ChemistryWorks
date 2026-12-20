// ChemSIS student shell (view `sisstudent`, URL ?view=sis&tab=<dashboard|gradebook|tutoring|profile>[&class=<id>][&missing=1]): the header, four
// tabs, one page at a time. A student reads only their own record (sisMyRecord), fetched once and shared by the four pages.
// The pages live in ./student/. Contract testids: sis-student, sis-student-tab-<id>, sis-student-title, sis-student-footer.
import { h, mount, appHeader, userBadge, appSwitcher } from '../../ui.js';
import { getUser, getIdToken } from '../../lib/auth.js';
import { SHELL, COPY } from './copy.js';
import { STUDENT } from './student/copy.js';
import { classModel } from './student/model.js';
import { mountDashboard } from './student/dashboard.js';
import { mountGradebook } from './student/gradebook.js';
import { mountTutoring } from './student/tutoring.js';
import { mountProfile } from './student/profile.js';
import { pageFrame } from './parts/frame.js';
import { termIndicator, setTerm } from './parts/term.js';
import { publicCall } from '../../lib/api.js';
import { bell } from '../notifications.js';

export const styles = ['scheduler', 'sis', 'sis-student', 'hub'];

const TABS = ['dashboard', 'gradebook', 'tutoring', 'profile'];
const PAGES = { dashboard: mountDashboard, gradebook: mountGradebook, tutoring: mountTutoring, profile: mountProfile };
const SHAPES = { dashboard: 'cards', gradebook: 'table', tutoring: 'list', profile: 'cards' };
const NEEDS_CLASS = new Set(['dashboard', 'gradebook']);

export function render(root, ctx, params = {}) {
  const user = getUser();
  let tab = TABS.includes(params.tab) ? params.tab : 'dashboard';
  let q = { class: params.class || '', missing: params.missing ? String(params.missing) : '' }; // gradebook choices kept in the URL
  const frame = pageFrame({ shape: SHAPES[tab], testid: 'sis-student-frame' });
  const title = h('h1', { class: 'sis-head__title', 'data-view-title': '', tabindex: '-1', dataset: { testid: 'sis-student-title' } }, SHELL.student[tab]);
  const meta = h('p', { class: 'cs-meta sis-head__meta sis-student__meta', dataset: { testid: 'sis-student-meta' } }, STUDENT.pageMeta[tab]);
  const termEl = termIndicator(null, 'sis-term--student');
  let focusEc = params.focus === 'ec' || location.hash === '#extra-credit'; // the home Extra credit button lands on the Profile's extra credit block
  const nav = h('nav', { class: 'cs-tabs sis-student__tabs', 'aria-label': SHELL.appName, dataset: { testid: 'sis-student-tabs' } });

  let record = null, models = null, loading = false, failed = false, alive = true, disposePage = () => {};
  const gasUrl = ctx.config && ctx.config.GAS_WEB_APP_URL;

  const search = (id, extra = {}) => {
    const sp = new URLSearchParams({ view: 'sis' });
    if (id !== 'dashboard') sp.set('tab', id);
    if (id === 'gradebook') { const c = extra.class !== undefined ? extra.class : q.class, m = extra.missing !== undefined ? extra.missing : q.missing; if (c) sp.set('class', c); if (m) sp.set('missing', m); }
    return `?${sp.toString()}`;
  };
  const env = () => ({
    record, models, ctx, user, frame,
    focusEc: () => { const f = focusEc && tab === 'profile'; if (f) focusEc = false; return f; },
    call: (action, body = {}) => (gasUrl ? publicCall(action, { idToken: getIdToken() || undefined, ...body }, { gasUrl }).catch(() => ({ ok: false, error: 'offline' })) : Promise.resolve({ ok: false, error: 'no_backend_url' })),
    params: { class: q.class, missing: q.missing },
    href: (id, extra) => search(id, extra),
    go: (id, extra = {}) => { if (id === 'gradebook') q = { class: extra.class || '', missing: extra.missing ? String(extra.missing) : '' }; show(id, true); },
    setParams: (patch) => { q = { ...q, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v == null ? '' : String(v)])) }; history.replaceState(null, '', `${location.pathname}${search('gradebook')}`); },
  });

  function paintTabs() {
    mount(nav, ...TABS.map((id) => h('a', { class: 'cs-tab sis-student__tab', href: search(id), 'aria-current': tab === id ? 'page' : null, dataset: { testid: `sis-student-tab-${id}` },
      on: { click: (e) => { e.preventDefault(); show(id, true); } } }, SHELL.student[id])));
  }

  function paint() {
    disposePage(); disposePage = () => {};
    frame.reset();
    if (!record) { if (failed) showError(); else frame.setState('loading'); return; }
    if (NEEDS_CLASS.has(tab) && models.size === 0) {
      frame.setState('empty', { title: STUDENT.noClasses.title, body: STUDENT.noClasses.body, action: { label: STUDENT.noClasses.action, onClick: () => ctx.navigate('landing') } });
      return;
    }
    const d = PAGES[tab](frame.content, env());
    if (typeof d === 'function') disposePage = d;
    frame.setState('ready');
  }

  function show(id, focus = false) {
    tab = id;
    history.replaceState(null, '', `${location.pathname}${search(id)}`);
    title.textContent = SHELL.student[id];
    meta.textContent = STUDENT.pageMeta[id];
    main.dataset.tab = id;
    paintTabs();
    paint();
    if (focus) title.focus({ preventScroll: true });
  }

  const showError = () => frame.setState('error', { title: STUDENT.loadFailed, body: STUDENT.loadFailedBody, retry: () => load() });

  async function load() {
    if (loading) return;
    loading = true;
    failed = false;
    if (!record) frame.setState('loading');
    let r = { ok: false, error: 'no_backend_url' };
    if (gasUrl) r = await publicCall('sisMyRecord', { idToken: getIdToken() || undefined }, { gasUrl }).catch(() => ({ ok: false, error: 'offline' }));
    loading = false;
    if (!alive) return;
    if (!r.ok) { failed = true; showError(); return; }
    record = r.data;
    models = new Map((record.classes || []).map((c) => [c.class.id, classModel(c)]));
    if (record.term) setTerm(termEl, record.term);
    paint();
  }

  const bellEl = user ? bell({ ...ctx, user }, () => null) : null; // the same bell as ChemWorks home: ChemSIS items only here
  const header = appHeader({ title: SHELL.appName, onHome: () => ctx.navigate('landing'), right: appSwitcher({ current: 'sis', role: 'student', navigate: ctx.navigate }), account: user ? h('div', { class: 'sis-my-hdr app-header__group' }, bellEl, userBadge(user)) : null });
  const main = h('main', { class: 'sis-student__main', dataset: { tab } },
    h('div', { class: 'sis-head' }, h('div', { class: 'sis-head__text' }, title, meta), termEl),
    nav, frame.el,
    h('p', { class: 'sis-footer', dataset: { testid: 'sis-student-footer' } }, COPY.footer));
  mount(root, h('div', { class: 'cs sis-student', dataset: { testid: 'sis-student' } }, header, main));
  paintTabs();
  paint();
  load();
  return () => { alive = false; disposePage(); frame.dispose(); };
}

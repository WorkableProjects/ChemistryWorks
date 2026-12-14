// ChemSIS student shell (view `sisstudent`, URL ?view=sis&tab=<dashboard|gradebook|tutoring|profile>): the header, four tabs, one page at a time.
// A student reads only their own record (sisMyRecord). The tab pages arrive in Phase 9; until then each shows a "Coming soon" frame.
// Contract testids: sis-student, sis-student-tab-<id>, sis-student-title, sis-student-footer.
import { h, mount, appHeader, userBadge } from '../../ui.js';
import { getUser, getIdToken } from '../../lib/auth.js';
import { SHELL, COPY } from './copy.js';
import { pageFrame } from './parts/frame.js';
import { termIndicator, setTerm } from './parts/term.js';
import { publicCall } from '../../lib/api.js';

export const styles = ['scheduler', 'sis', 'sis-student'];

const TABS = ['dashboard', 'gradebook', 'tutoring', 'profile'];
const SOON = { dashboard: 'studentDashboard', gradebook: 'studentGradebook', tutoring: 'studentTutoring', profile: 'studentProfile' };

export function render(root, ctx, params = {}) {
  const user = getUser();
  let tab = TABS.includes(params.tab) ? params.tab : 'dashboard';
  const frame = pageFrame({ shape: 'cards', testid: 'sis-student-frame' });
  const title = h('h1', { class: 'sis-head__title', 'data-view-title': '', tabindex: '-1', dataset: { testid: 'sis-student-title' } }, SHELL.student[tab]);
  const termEl = termIndicator(null, 'sis-term--student');
  const nav = h('nav', { class: 'cs-tabs sis-student__tabs', 'aria-label': SHELL.appName, dataset: { testid: 'sis-student-tabs' } });

  const href = (id) => `?view=sis${id === 'dashboard' ? '' : `&tab=${id}`}`;
  function paintTabs() {
    mount(nav, ...TABS.map((id) => h('a', { class: 'cs-tab sis-student__tab', href: href(id), 'aria-current': tab === id ? 'page' : null, dataset: { testid: `sis-student-tab-${id}` },
      on: { click: (e) => { e.preventDefault(); show(id, true); } } }, SHELL.student[id])));
  }
  function show(id, focus = false) {
    tab = id;
    history.replaceState(null, '', `${location.pathname}${href(id)}`);
    title.textContent = SHELL.student[id];
    paintTabs();
    frame.reset();
    frame.setState('empty', { title: SHELL.comingSoon.title, body: SHELL.comingSoon[SOON[id]], action: id === 'dashboard' ? null : { label: SHELL.comingSoon.studentAction, onClick: () => show('dashboard', true) } });
    if (focus) title.focus({ preventScroll: true });
  }

  const header = appHeader({ title: SHELL.appName, onHome: () => ctx.navigate('landing'), right: user ? userBadge(user) : null });
  mount(root, h('div', { class: 'cs sis-student', dataset: { testid: 'sis-student' } }, header,
    h('main', { class: 'sis-student__main' },
      h('div', { class: 'sis-head' }, h('div', { class: 'sis-head__text' }, title), termEl),
      nav, frame.el,
      h('p', { class: 'sis-footer', dataset: { testid: 'sis-student-footer' } }, COPY.footer))));
  show(tab);
  // The grading period comes with the student's own record; without a backend or a reply the indicator simply stays out.
  let alive = true;
  const gasUrl = ctx.config && ctx.config.GAS_WEB_APP_URL;
  if (gasUrl) {
    publicCall('sisMyRecord', { idToken: getIdToken() || undefined }, { gasUrl }).then((r) => { if (alive && r.ok && r.data.term) setTerm(termEl, r.data.term); }).catch(() => {});
  }
  return () => { alive = false; frame.dispose(); };
}

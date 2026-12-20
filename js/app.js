// ChemistryWorks entry point: view router + shared context.
//
// View contract: each view module exports `render(root, ctx, params)` which builds its DOM inside
// `root` and may return a cleanup function (remove listeners, stop timers). Views:
//   landing  params: { code?: string, error?: string }

//   game     params: { test, source }     (single-player practice; never submits)
//   runner   params: { test, source, preview?: boolean }
//   results  params: { test, grade, payload, submission, preview?: boolean }
// feedback params: { payload } (a past submission from getLocalResults()) | { test, source, status, canRetake, practiceOnly }
// submitted params: { test, source, status, canRetake } (submitted, not released yet)
//   join     params: { code? }              (student joins a live class session)
//   admin    params: {}                     (ChemWorks teacher panel)
//   apps     params: {}                     (teacher app launcher: ChemWorks or Chem Scheduler)
//   csadmin  params: { fromApps?: boolean } (Chem Scheduler calendar for tutors, owners and viewers)
//   sis      params: { page?, class?, ...page extras } (ChemSIS staff app: ?admin=true&app=sis)
//   sisstudent params: { tab? } (ChemSIS student view: ?view=sis)
//
// URL state: ?code=CHEM101 (or /test?code=CHEM101) opens a test; ?admin=true opens the admin panel.

import { CONFIG, killed } from './config.js';
import { clearStore } from './lib/store.js';
import { getUser, signOut, onAuthChange, googleConfigured, renderGoogleButton, getIdToken, getFreshIdToken, signInWithLauncherToken } from './lib/auth.js';
import { whoAmI, csStudentCall } from './lib/api.js';
import { confirmedAdminEmail, setAdminConfirmed, clearAdminConfirmed, demoAdminAllowed } from './lib/admin-session.js';
import { checkBackendVersion, versionBanner } from './lib/version-check.js';
import { loadTest, normalizeCode } from './lib/tests.js';
import { instantiateTest } from './lib/instantiate.js';
import { windowState, applyAccommodations } from './lib/schedule.js';
import { installErrorReporting } from './lib/errors.js';
import { load, save } from './lib/storage.js';
import { h, mount, icon, openModal, toast, viewTransition, flaskLoader } from './ui.js';
import { checkSubmissionState } from './lib/student-status.js';
import { preloadQuestionTypes } from './lib/qtypes/registry.js';
import { ensureCss, pendingCss } from './lib/css-loader.js';
import { applyRole } from './lib/theme.js';
import { registerShortcuts, installShortcuts, MOD_LABEL } from './lib/shortcuts.js';
import { openShortcutsOverlay } from './views/widgets/shortcuts-overlay.js';
import * as landing from './views/landing.js';
import { setTutorOnly, clearNavRole } from './lib/app-nav.js';

// Rarely needed heavy views are lazy: an entry may be a loader `() => import(...)` that navigate() awaits once.
// Issue #114: the runner, results, feedback and submitted views (and the question types they pull in) are no longer in the
// first-load graph; prefetchTestViews() warms them in idle time after the first paint so opening a test stays instant.
const TEST_VIEWS = {
  runner: () => import('./views/runner/index.js'),
  results: () => import('./views/results.js'),
  feedback: () => import('./views/feedback.js'),
  submitted: () => import('./views/submitted.js'),
};
const VIEWS = {
  landing, ...TEST_VIEWS,
  unavailable: () => import('./views/unavailable.js'),
  game: () => import('./views/game.js'),
  admin: () => import('./views/admin.js'),
  profile: () => import('./views/profile.js'),
  class: () => import('./views/class.js'),
  scheduler: () => import('./views/scheduler/index.js'),
  csadmin: () => import('./views/scheduler/admin.js'),
  sis: () => import('./views/sis/index.js'),
  sisstudent: () => import('./views/sis/student.js'),
  apps: () => import('./views/apps.js'),
  skills: () => import('./views/skills.js'),
  study: () => import('./views/study.js'),
  portfolio: () => import('./views/portfolio.js'),
  explorer: () => import('./views/explorer.js'),
  guardian: () => import('./views/guardian.js'),
  lab: () => import('./views/lab.js'),
  join: () => import('./views/join.js'),
  styleguide: () => import('./views/styleguide.js'),
};
const root = document.getElementById('app');
let cleanup = null;
let currentView = null;
let navSeq = 0;
const loaded = new Map();
const resolveView = (view) => loaded.get(view) || VIEWS[view];

// The Chem Scheduler direct link, /Scheduler/ (Scheduler/index.html with <base href="../">).
const onSchedulerPath = () => /\/scheduler\/?$/i.test(location.pathname);

function setUrl(params) {
  const url = new URL(location.href);
  // Leaving the scheduler from its direct link: back to the app root, so a reload does not reopen the scheduler.
  if (onSchedulerPath() && params.view !== 'scheduler') url.pathname = url.pathname.replace(/scheduler\/?$/i, '');
  url.search = '';
  for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
  if (url.pathname.endsWith('/test') && !params.code) url.pathname = url.pathname.replace(/test$/, '');
  history.replaceState(null, '', url);
}

export const ctx = {
  config: CONFIG,
  get user() { return getUser(); },
  signOut() {
    signOut();
    clearStore();
    clearNavRole();
    navigate('landing');
  },
  navigate,
  openTest,
};

let tutorOnly = false; // a Chem Scheduler tutor in ChemSIS: no route to the ChemWorks admin pages (see openAsTutor)
function navigate(view, params = {}) {
  if (!VIEWS[view]) throw new Error(`Unknown view ${view}`);
  if (tutorOnly && (view === 'apps' || view === 'admin')) { view = 'csadmin'; params = {}; }
  // Single-submission tests may only be started after openTest() has checked this student's submissions;
  // every other route into the runner (back buttons, game mode, stale links) goes back through that check.
  if (view === 'runner' && !params.preview && params.test?.singleSubmission === true && params.cleared !== true) {
    return openTest(params.test.code);
  }
  try { cleanup?.(); } catch (e) { console.error(e); }
  cleanup = null;
  currentView = view;
  document.body.dataset.view = view;
  // Teacher accent in the admin panel and in admin previews of a test; student accent everywhere else.
  applyRole(view === 'admin' || view === 'apps' || view === 'sis' || params.preview ? 'admin' : 'student');
  if (view === 'admin') setUrl({ admin: 'true', app: 'cw' });
  else if (view === 'apps') setUrl({ admin: 'true' });
  else if (view === 'csadmin' && params.fromApps) setUrl({ admin: 'true', app: 'cs' });
  else if (view === 'sis') setUrl({ admin: 'true', app: 'sis', ...params });
  else if (view === 'sisstudent') setUrl({ view: 'sis', tab: params.tab && params.tab !== 'dashboard' ? params.tab : null });
  else if (view === 'game' && /^ADAPTIVE-/i.test(params.test?.code || '')) setUrl({ view: 'skills' }); // a mixed practice set is not a test a link can reopen
  else if ((view === 'runner' || view === 'game') && !params.preview) setUrl({ code: params.test.code });
  else if (view === 'profile') setUrl({ view: 'profile' });
  else if (view === 'skills') setUrl({ view: 'skills', practice: params.practice || null });
  else if (view === 'study') setUrl({ view: 'study', code: params.code || null });
  else if (view === 'portfolio') setUrl({ view: 'portfolio' });
  else if (view === 'explorer') setUrl({ view: 'explorer', tab: params.tab || null, molecule: params.molecule || null, element: params.element || null });
  else if (view === 'join') setUrl({ view: 'join', code: params.code || null });
  else if (view === 'lab' && !params.lab) setUrl({ view: 'lab', code: params.code || null });
  else if (view === 'class') setUrl({ view: 'class', id: params.id });
  else if (view === 'csadmin') setUrl({ view: 'csadmin' });
  else if (view === 'scheduler') setUrl({ view: 'scheduler', from: params.testId ? 'test' : null, id: params.testId || null, topic: params.topic || null });
  else if (view === 'landing') {
    // A signed-out visit to the scheduler keeps its address, so signing in returns there.
    const sp = new URLSearchParams(location.search);
    const keep = !getUser() && (sp.get('view') === 'scheduler' || onSchedulerPath());
    // Likewise a signed-out visit to a live session link (?view=join&code=...).
    const keepJoin = !getUser() && sp.get('view') === 'join';
    // And a signed-out visit to the ChemSIS student view (?view=sis).
    const keepSis = !getUser() && sp.get('view') === 'sis';
    // And a signed-out tutor quick practice link (?view=skills&practice=<topic>).
    const keepSkills = !getUser() && sp.get('view') === 'skills' && !!sp.get('practice');
    setUrl(keep ? { view: 'scheduler', from: sp.get('from'), id: sp.get('id') } : keepJoin ? { view: 'join', code: sp.get('code') } : keepSis ? { view: 'sis', tab: sp.get('tab') } : keepSkills ? { view: 'skills', practice: sp.get('practice') } : { code: params.code || null });
  }
  else if ((view === 'feedback' || view === 'submitted') && params.test?.code) setUrl({ code: params.test.code });
  window.scrollTo({ top: 0 });
  const seq = ++navSeq;
  const swap = () => {
    if (seq !== navSeq) return; // a newer navigation won the race
    const res = resolveView(view).render(root, ctx, params);
    cleanup = typeof res === 'function' ? res : null;
    announceView(view, params, seq);
  };
  const start = () => {
    if (seq !== navSeq) return;
    // The view's stylesheets, and for a view that draws questions the UI module and stylesheets of each question type,
    // load before the first render (each is null when everything is loaded already, so the render stays synchronous).
    const mod = resolveView(view);
    const sheets = pendingCss(typeof mod.styles === 'function' ? mod.styles(params) : mod.styles || []);
    const types = preloadQuestionTypes(params.test?.questions);
    const waits = [sheets, types].filter(Boolean);
    if (waits.length) Promise.all(waits).then(() => { if (seq === navSeq) transition(); });
    else transition();
  };
  const transition = () => {
  root.classList.remove('view-enter');
  // View Transitions API where supported and motion is allowed (skipped under automation so renders stay synchronous);
  // otherwise the CSS view-enter animation.
  if (typeof document.startViewTransition === 'function' && !navigator.webdriver) {
    viewTransition(swap);
  } else {
    void root.offsetWidth; // restart the enter animation
    root.classList.add('view-enter');
    swap();
  }
  };
  const entry = VIEWS[view];
  if (typeof entry === 'function') {
    // Lazy view: load its module first (once), then run the same transition/swap path.
    entry().then((mod) => { loaded.set(view, mod); start(); }).catch((e) => {
      console.error(e);
      if (seq === navSeq) { toast('Could not load this page. Check your connection and try again.', { type: 'error' }); if (view !== 'landing') navigate('landing'); }
    });
  } else {
    start();
  }
}

// The view's title element: an <h1>, or for views whose heading is another element (runner bar, admin) the one
// marked data-view-title, or the first <h2>.
const titleEl = () => root.querySelector('h1, [data-view-title], h2');

function viewAnnouncement(view, params, el) {
  const test = params.test;
  if ((view === 'runner' || view === 'game') && test?.title) {
    const n = Array.isArray(test.questions) ? test.questions.length : 0;
    return `${view === 'game' ? 'Game' : 'Test'}: ${test.title}${n ? `, ${n} question${n === 1 ? '' : 's'}` : ''}`;
  }
  return (el?.textContent || '').trim() || document.title;
}

/** Announce the new view in the polite live region and move focus to its title (unless the view already took focus). */
function announceView(view, params, seq) {
  const live = document.getElementById('view-announcer');
  let tries = 0;
  const attempt = () => {
    if (seq !== navSeq) return;
    const el = titleEl();
    if (!el && tries++ < 30) { setTimeout(attempt, 50); return; }
    if (el) {
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected || !root.contains(active)) el.focus({ preventScroll: true });
    }
    if (live) {
      live.textContent = '';
      setTimeout(() => { if (seq === navSeq) live.textContent = viewAnnouncement(view, params, el); }, 30);
    }
  };
  attempt();
}

/** Load a test by code and open it in the runner (student mode). Errors return to landing. */
async function openTest(code, opts = {}) {
  const c = normalizeCode(code);
  try {
    const idToken = ctx.user?.provider === 'google' ? getIdToken() : null;
    const loaded = await loadTest(c, { config: CONFIG, idToken });
    // Per-student instance (randomized numbers, drawn pool questions), stable across devices.
    let test = instantiateTest(loaded.test, { email: ctx.user?.email || '' });
    const { source } = loaded;
    // Ask the backend whether this student already submitted (fails open when unavailable).
    mount(root, h('div', { class: 'status-check' }, flaskLoader({ size: 88, label: 'Checking your submission…', testid: 'submission-status-check' })));
    const state = await checkSubmissionState(ctx, test);
    // Roster-only and the open/close window (server state wins: it knows this student's extension).
    if (state.roster && state.roster.required && state.roster.ok === false) return navigate('unavailable', { reason: 'not_on_roster', title: test.title, code: test.code });
    const win = state.window || windowState(test, state.accommodations);
    if (win.state === 'before') return navigate('unavailable', { reason: 'not_open', title: test.title, opensAt: win.opensAt, code: test.code });
    if (win.state === 'closed') return navigate('unavailable', { reason: 'closed', title: test.title, closesAt: win.closesAt, code: test.code });
    if (win.state === 'late') test = { ...test, instance: { ...(test.instance || {}), late: true } };
    // A v4 backend answered (it sends the window): the runner may send live-monitor pings.
    if (state.window) test = { ...test, instance: { ...(test.instance || {}), live: true } };
    if (state.accommodations) test = applyAccommodations(test, state.accommodations, test.instance?.seed || ctx.user?.email || '');
    const single = test.singleSubmission === true;
    // Single-submission tests: one attempt, period — "Take again" only when the teacher allowed a retake.
    if (single && state.blocking) {
      if (state.feedback) return navigate('feedback', { test, source, status: state, canRetake: false, practiceOnly: true });
      return navigate('submitted', { test, source, status: state, canRetake: false });
    }
    const canRetake = !single || state.retakeAllowed === true;
    const practiceOnly = false;
    if (state.feedback) return navigate('feedback', { test, source, status: state, canRetake, practiceOnly });
    const showNotice = !single && state.source === 'server' && state.submitted;
    if (showNotice) return navigate('submitted', { test, source, status: state, canRetake });
    // Only tests that explicitly opt in (gameMode === true) offer the Study / Game choice.
    // `cleared` marks that this student passed the submission check (required for single-submission tests).
    // No chooser page — the runner header has the mode switcher. Resume in the mode used last.
    const last = opts.mode || load(`progress:${ctx.user?.email}:${test.code}`, null)?.lastMode; // opts.mode: an assignment's allowed mode
    if (!killed('gameModes') && test.gameMode === true && last && last !== 'study') return navigate('game', { test, source, gameId: last, cleared: true });
    navigate('runner', { test, source, cleared: true });
  } catch (err) {
    if (['not_open', 'closed', 'not_on_roster'].includes(err.code)) return navigate('unavailable', { reason: err.code, title: err.title, opensAt: err.opensAt, closesAt: err.closesAt, code: c });
    navigate('landing', { code: c, error: err.message });
  }
}

// Opens the admin panel and, for admins only, checks the backend version (banner when the Apps Script is older).
// ?admin=true opens the teacher app launcher (ChemWorks, Chem Scheduler or ChemSIS); &app=cw / &app=cs / &app=sis, an old ?section= link
// or #section goes straight to that app. #scheduler is the old link to the scheduler tab, now its own page.
function openAdmin() {
  tutorOnly = false; setTutorOnly(false);
  const sp = new URLSearchParams(location.search);
  const app = sp.get('app') || (location.hash === '#scheduler' ? 'cs' : sp.get('section') ? 'cw' : '');
  if (app === 'cs') return navigate('csadmin', { fromApps: true });
  if (app === 'sis') return openSis();
  navigate(app === 'cw' ? 'admin' : 'apps');
  runVersionCheck();
}

async function runVersionCheck() {
  if (!CONFIG.GAS_WEB_APP_URL) return;
  const info = await checkBackendVersion({ gasUrl: CONFIG.GAS_WEB_APP_URL });
  if (!info.outdated) return;
  for (let i = 0; i < 40 && !((currentView === 'admin' || currentView === 'apps') && loaded.has(currentView) && root.firstChild); i++) await new Promise((r) => setTimeout(r, 50));
  if ((currentView !== 'admin' && currentView !== 'apps') || root.querySelector('[data-testid="version-banner"]')) return;
  root.insertBefore(versionBanner(info), root.firstChild);
}

let adminGateBusy = false; // true while the Google admin sign-in modal is open (the landing sign-in toast stays quiet)

// Admin = a Google account on the Admins sheet (confirmed by `whoami`). With no GOOGLE_CLIENT_ID (local dev, e2e)
// the demo admin opens the panel directly; demoAdminAllowed() is false as soon as a client ID is set.
async function adminGate() {
  if (demoAdminAllowed(CONFIG)) return openAdmin();
  if (!CONFIG.GAS_WEB_APP_URL) return googleGateModal({ notice: 'Admin sign-in needs the Apps Script backend. Set GAS_WEB_APP_URL in js/config.js.' });
  if (confirmedAdminEmail()) return openAdmin();

  const u = getUser();
  if (u && u.provider === 'google') {
    const token = getIdToken() || await getFreshIdToken();
    if (token) {
      const res = await whoAmI({ gasUrl: CONFIG.GAS_WEB_APP_URL, idToken: token });
      if (res.ok && String(res.email).toLowerCase() === String(u.email).trim().toLowerCase()) {
        setAdminConfirmed(res.email);
        return openAdmin();
      }
      clearAdminConfirmed();
      if (res.error === 'not_admin' && await openAsTutor(token)) return;
      return googleGateModal({ notice: gateNotice(res, u.email) });
    }
  }
  return googleGateModal({});
}

// A Chem Scheduler tutor who is not a ChemistryWorks admin gets the scheduler admin on its own (or ChemSIS, see adminGate).
// -> the scheduler role ('owner', 'tutor', 'viewer') or ''.
async function schedulerRole(token) {
  const res = await csStudentCall('csWhoami', { idToken: token }, { gasUrl: CONFIG.GAS_WEB_APP_URL, idToken: token });
  return res.ok && res.data && res.data.role ? String(res.data.role) : '';
}
const sp0 = () => new URLSearchParams(location.search);
// A Chem Scheduler owner or tutor who is not a ChemistryWorks admin: ChemSIS (the backend accepts them as staff) when the link asks for it
// (?admin=true&app=sis), otherwise the scheduler. No ChemWorks admin page opens for them: `tutorOnly` turns every route to the app
// launcher or the ChemWorks admin into the scheduler, and the admin-confirmed flag stays off. -> true when a view was opened.
async function openAsTutor(token) {
  const role = await schedulerRole(token);
  if (!role) return false;
  tutorOnly = true; setTutorOnly(true);
  if (sp0().get('app') === 'sis' && (role === 'owner' || role === 'tutor')) openSis(); else navigate('csadmin');
  return true;
}
function openSis() {
  const p = Object.fromEntries(sp0()); delete p.admin; delete p.app;
  return navigate('sis', p);
}

function gateNotice(res, email) {
  return res.error === 'not_admin'
    ? `${email} is not on the admin list. Ask an owner to add you.`
    : `Could not confirm admin access (${res.error || 'no response'}). Try signing in again.`;
}

function googleGateModal({ notice = '' }) {
  navigate('landing');
  adminGateBusy = true;
  const msgEl = h('p', { class: notice ? 'field-error' : 'muted', role: 'alert', dataset: { testid: 'admin-google-message' } }, notice || 'Sign in with the Google account that is on the admin list.');
  const buttonHost = h('div', { dataset: { testid: 'admin-google-button' } });
  let off = () => {};
  const done = () => { adminGateBusy = false; off(); };
  const m = openModal({
    title: 'Admin access', testid: 'admin-gate', onClose: done,
    body: h('div', { class: 'stack' }, msgEl, buttonHost),
    actions: [{ label: 'Cancel', variant: 'ghost', onClick: (close) => { close(); } }],
  });
  const confirm = async (user) => {
    if (!user || user.provider !== 'google' || !CONFIG.GAS_WEB_APP_URL) return;
    msgEl.className = 'muted';
    msgEl.textContent = 'Checking your admin access…';
    const token = user.idToken || await getFreshIdToken();
    const res = token ? await whoAmI({ gasUrl: CONFIG.GAS_WEB_APP_URL, idToken: token }) : { ok: false, error: 'invalid_token' };
    if (res.ok && String(res.email).toLowerCase() === String(user.email).trim().toLowerCase()) {
      setAdminConfirmed(res.email);
      m.close();
      return openAdmin();
    }
    if (res.error === 'not_admin' && token && await openAsTutor(token)) { m.close(); return; }
    msgEl.className = 'field-error';
    msgEl.textContent = gateNotice(res, user.email);
  };
  off = onAuthChange(confirm);
  renderGoogleButton(buttonHost, CONFIG, { onError: (e) => { msgEl.className = 'field-error'; msgEl.textContent = e; } });
}

// ?view=scheduler&from=test&id=<testId> (Book tutoring) and #sessions (My sessions).
function schedulerParams(params) {
  return { testId: params.get('from') === 'test' ? params.get('id') || '' : '', topic: (params.get('topic') || '').slice(0, 120), tab: location.hash === '#sessions' ? 'sessions' : 'week' };
}

function start() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');

  if (params.get('admin') === 'true') return adminGate();

  // The study hub keeps its own &code= (the test it plans for), so it is checked before a plain ?code= link.
  if (params.get('view') === 'study' && getUser()) return navigate('study', { code: code ? normalizeCode(code) : '' });
  if (params.get('view') === 'portfolio' && getUser()) return navigate('portfolio');
  if (params.get('view') === 'styleguide') return navigate('styleguide'); // admin-only style guide (the view checks admin access itself)
  if (params.get('view') === 'explorer') return navigate('explorer', { tab: params.get('tab') || '', molecule: params.get('molecule') || '', element: params.get('element') || '' });
  if (params.get('view') === 'guardian') return navigate('guardian'); // read-only guardian page: the signed link is the credential, no sign-in
  if (params.get('view') === 'join' && getUser()) return navigate('join', { code: params.get('code') || '' });
  if (params.get('view') === 'sis' && getUser()) return navigate('sisstudent', { tab: params.get('tab') || '' }); // ChemSIS student view: ?view=sis[&tab=...]
  if (params.get('view') === 'lab' && getUser()) return navigate('lab', { code: code || '' }); // lab notebook: ?view=lab&code=<CODE>
  if (code && getUser()) return openTest(code);
  if (params.get('view') === 'profile' && getUser()) return navigate('profile');
  if (params.get('view') === 'skills' && getUser()) return navigate('skills', { practice: params.get('practice') || '' }); // ?practice=<topic> from a tutor's quick practice link
  if (params.get('view') === 'csadmin' && getUser()) return navigate('csadmin');
  if ((params.get('view') === 'scheduler' || onSchedulerPath()) && getUser()) return navigate('scheduler', schedulerParams(params));
  if (params.get('view') === 'class' && params.get('id') && getUser() && !killed('classHub')) return navigate('class', { id: params.get('id') });
  navigate('landing', { code: code ? normalizeCode(code) : undefined });
}

// When a student signs in on the landing screen with a pending ?code=, continue to the test.
onAuthChange((user) => {
  if (!user || currentView !== 'landing' || adminGateBusy) return;
  const sp = new URLSearchParams(location.search);
  const code = sp.get('code');
  toast(`Signed in as ${user.name}`, { type: 'success' });
  if (sp.get('view') === 'study') navigate('study', { code: code ? normalizeCode(code) : '' });
  else if (sp.get('view') === 'portfolio') navigate('portfolio');
  else if (sp.get('view') === 'skills') navigate('skills', { practice: sp.get('practice') || '' });
  else if (sp.get('view') === 'scheduler' || onSchedulerPath()) navigate('scheduler', schedulerParams(sp));
  else if (sp.get('view') === 'join') navigate('join', { code: sp.get('code') || '' });
  else if (sp.get('view') === 'sis') navigate('sisstudent', { tab: sp.get('tab') || '' });
  else if (sp.get('view') === 'lab') navigate('lab', { code: code || '' });
  else if (code) openTest(code);
  else navigate('landing');
});

window.addEventListener('error', (e) => console.error('[ChemistryWorks]', e.error || e.message));
// Opt-in error reports (the backend refuses them unless Settings > Error reports is on).
if (!navigator.webdriver) installErrorReporting(CONFIG);
ensureCss('print', { media: 'print' }); // never blocks rendering; the export and print views rely on it

// Keyboard: "?" opens the shortcut map and "G then X" jumps between screens (js/lib/shortcuts.js); Ctrl/Cmd+K opens the student
// palette (the teacher panel and Chem Scheduler have their own). During a test or a game the letters belong to the page, so all stay off.
registerShortcuts({
  actions: { home: () => navigate('landing'), scheduler: () => { if (getUser()) navigate('scheduler'); } },
  page: { title: 'Home and student pages', rows: [{ keys: [MOD_LABEL, 'K'], text: 'Search assignments, topics, games and pages' }] },
});
installShortcuts({
  isBlocked: () => currentView === 'runner' || currentView === 'game' || !!document.querySelector('#modal-root .modal-overlay.is-open, dialog[open]'),
  openOverlay: () => openShortcutsOverlay(),
});
// Screens where Ctrl/Cmd+K opens the student palette: not a test or a game (focus), not the teacher apps (their own palettes).
const PALETTE_VIEWS = new Set(['landing', 'skills', 'study', 'portfolio', 'explorer', 'join', 'class', 'profile', 'scheduler', 'unavailable', 'results', 'feedback', 'submitted']);
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return;
  if (!PALETTE_VIEWS.has(currentView) || !getUser()) return;
  e.preventDefault();
  import('./views/palette-student.js').then((m) => m.toggleStudentPalette(ctx)).catch((err) => console.error(err));
});
// Workable Launcher (issue #129): the macOS app redeems a sign-in code itself (launcherRedeem) and hands the device
// token to the page with window.ChemistryWorks.launcherSignIn({ token, user }). The page then reloads signed in.
window.ChemistryWorks = Object.assign(window.ChemistryWorks || {}, {
  launcherSignIn(payload) { signInWithLauncherToken(payload); location.reload(); return true; },
  launcherSignedIn: () => Boolean(getUser()?.launcher),
});
start();

// Issue #114: warm the test-taking views in idle time (one at a time) so the first "Open" does not wait on the network.
// Skipped on Save-Data / 2G; never runs before the first view has painted.
(function prefetchTestViews() {
  const c = navigator.connection;
  if (c && (c.saveData || /(^|-)2g$/.test(String(c.effectiveType || '')))) return;
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1500));
  const queue = Object.entries(TEST_VIEWS);
  const next = () => {
    const item = queue.shift();
    if (!item) return;
    const [view, load] = item;
    if (loaded.has(view)) return idle(next);
    load().then((mod) => { if (!loaded.has(view)) loaded.set(view, mod); }).catch(() => {}).finally(() => idle(next));
  };
  setTimeout(() => idle(next), 2000);
})();

// App-wide connection state: a calm notice when the device goes offline, and when it comes back.
window.addEventListener('offline', () => toast('You are offline. Your work is saved on this device and will sync when you reconnect.', { type: 'warning' }));
window.addEventListener('online', () => toast('Back online. Syncing your work.', { type: 'success' }));

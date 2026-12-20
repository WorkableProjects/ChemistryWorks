// Universal navigation (issue #120): the four places a signed-in user can move between, Homepage, ChemWorks, Chem Scheduler
// and ChemSIS, resolved for the role of the current view. Students only ever see student destinations and teachers only teacher
// ones. A Chem Scheduler tutor who is not a ChemistryWorks admin (app.js `openAsTutor`) gets no ChemWorks teacher destination.
//
// The role hint written to sessionStorage (`cw:nav-role`) is one of 'student' | 'teacher' | 'tutor' and nothing else: no email,
// token or account id. The public site reads it to send "Open ChemWorks" to the right place (js/site.js).

export const APPS = ['home', 'cw', 'cs', 'sis'];
export const APP_LABELS = { home: 'Homepage', cw: 'ChemWorks', cs: 'Chem Scheduler', sis: 'ChemSIS' };
const ROLE_KEY = 'cw:nav-role';
const ROLES = new Set(['student', 'teacher', 'tutor']);

let tutorOnly = false;
export function setTutorOnly(v) { tutorOnly = !!v; }
export function isTutorOnly() { return tutorOnly; }

/**
 * -> [{ id, label, href, view, params, external }] for `role` ('student' | 'teacher' | 'tutor').
 * `href` is relative to the app root (index.html); `view`/`params` let the app switch without a reload. Homepage is always a
 * full page load (the public site is not part of the app), and keeps the session: sessionStorage survives the move.
 */
export function appDestinations(role) {
  const home = { id: 'home', label: APP_LABELS.home, href: 'site/', external: true };
  if (role === 'teacher') return [
    home,
    { id: 'cw', label: APP_LABELS.cw, href: '?admin=true&app=cw', view: 'admin', params: {} },
    { id: 'cs', label: APP_LABELS.cs, href: '?admin=true&app=cs', view: 'csadmin', params: { fromApps: true } },
    { id: 'sis', label: APP_LABELS.sis, href: '?admin=true&app=sis', view: 'sis', params: {} },
  ];
  if (role === 'tutor') return [
    home,
    { id: 'cs', label: APP_LABELS.cs, href: '?admin=true&app=cs', view: 'csadmin', params: {} },
    { id: 'sis', label: APP_LABELS.sis, href: '?admin=true&app=sis', view: 'sis', params: {} },
  ];
  return [
    home,
    { id: 'cw', label: APP_LABELS.cw, href: './', view: 'home', params: {} },
    { id: 'cs', label: APP_LABELS.cs, href: '?view=scheduler', view: 'scheduler', params: {} },
    { id: 'sis', label: APP_LABELS.sis, href: '?view=sis', view: 'sisstudent', params: {} },
  ];
}

/** The role for a view: teacher-side views resolve to 'teacher' (or 'tutor' for a tutor-only session), the rest to 'student'. */
export function roleForView(view, { tutor = tutorOnly } = {}) {
  const staff = view === 'admin' || view === 'apps' || view === 'sis' || view === 'csadmin';
  if (!staff) return 'student';
  return tutor ? 'tutor' : 'teacher';
}

export function saveNavRole(role) {
  try { if (ROLES.has(role)) sessionStorage.setItem(ROLE_KEY, role); } catch (e) { /* storage blocked */ }
}
export function readNavRole() {
  try { const r = sessionStorage.getItem(ROLE_KEY); return ROLES.has(r) ? r : ''; } catch (e) { return ''; }
}
export function clearNavRole() {
  try { sessionStorage.removeItem(ROLE_KEY); } catch (e) { /* storage blocked */ }
}

// Unsaved work (issue #110 §6.4): a page with work that would be lost registers a guard; the app switcher asks before leaving.
// guard() -> a message string when leaving would lose work, else '' / null.
const guards = new Set();
export function registerLeaveGuard(guard) { guards.add(guard); return () => guards.delete(guard); }
/** The first pending-work message, or '' when it is safe to leave. */
export function pendingLeaveMessage() {
  for (const g of guards) { try { const m = g(); if (m) return String(m); } catch (e) { /* a broken guard never blocks */ } }
  return '';
}
/** True when there is no pending work, or the user confirms leaving anyway. */
export function confirmLeave(confirmFn = (m) => window.confirm(m)) {
  const m = pendingLeaveMessage();
  return !m || confirmFn(`${m}\n\nLeave anyway?`);
}

// ChemSIS staff route: ?admin=true&app=sis&page=<id>&class=<id> (+ page-owned extras such as &student=<email>).
// One sheet = one semester, so there is no term in the URL; an old `quarter=` is ignored.
// Pure helpers: no DOM, so the shell and tests share one reading of the URL.

export const PAGES = Object.freeze(['home', 'gradebook', 'assignments', 'tutoring', 'students', 'reports', 'setup']);
/** Pages whose class picker offers "All classes". Every other page works on one class (or, for Assignments and Setup, none). */
export const ALL_CLASSES_PAGES = new Set(['home', 'students', 'reports']);
/** Pages that are not about one class: the class picker is hidden. */
export const NO_CLASS_PAGES = new Set(['assignments', 'setup']);
const KEYS = new Set(['admin', 'app', 'page', 'class', 'quarter']); // `quarter` is a retired key: dropped, never rewritten

/** { page, classId, extra } from a search string. Unknown pages fall back to home. */
export function readRoute(search) {
  const sp = new URLSearchParams(search || '');
  const page = PAGES.includes(sp.get('page')) ? sp.get('page') : 'home';
  const extra = {};
  for (const [k, v] of sp) if (!KEYS.has(k) && v !== '') extra[k] = v;
  return { page, classId: sp.get('class') || '', extra };
}

/** The search string for a route. Home and empty values are omitted only where the default restores the same view. */
export function buildSearch({ page = 'home', classId = '', extra = {} } = {}) {
  const sp = new URLSearchParams();
  sp.set('admin', 'true');
  sp.set('app', 'sis');
  sp.set('page', page);
  if (classId) sp.set('class', classId);
  for (const [k, v] of Object.entries(extra)) if (!KEYS.has(k) && v != null && v !== '') sp.set(k, v);
  return `?${sp.toString()}`;
}

/** "Jan 11" / "Oct 13 – Dec 18" from YYYY-MM-DD strings, read as local calendar days. */
export function shortDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
export const dayRange = (q) => (q ? `${shortDay(q.start)} – ${shortDay(q.end)}` : '');

/** "August 6" from a YYYY-MM-DD string (screen-reader text). */
export function longDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : '';
}

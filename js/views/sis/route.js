// ChemSIS staff route: ?admin=true&app=sis&page=<id>&class=<id>&quarter=<q1..q4|year> (+ page-owned extras such as &student=<email>).
// Pure helpers: no DOM, so the shell and tests share one reading of the URL.
import { quarterFor } from '../../lib/sis/quarters.js';

export const PAGES = Object.freeze(['home', 'gradebook', 'assignments', 'tutoring', 'students', 'reports', 'setup']);
/** Pages whose class picker offers "All classes". Every other page works on one class (or, for Assignments and Setup, none). */
export const ALL_CLASSES_PAGES = new Set(['home', 'students', 'reports']);
/** Pages that are not about one class or one quarter: the matching picker is hidden. */
export const NO_CLASS_PAGES = new Set(['assignments', 'setup']);
export const NO_QUARTER_PAGES = new Set(['setup']);
const KEYS = new Set(['admin', 'app', 'page', 'class', 'quarter']);

/** { page, classId, quarter, extra } from a search string. Unknown pages fall back to home; quarter is lower-cased ('' when absent). */
export function readRoute(search) {
  const sp = new URLSearchParams(search || '');
  const page = PAGES.includes(sp.get('page')) ? sp.get('page') : 'home';
  const extra = {};
  for (const [k, v] of sp) if (!KEYS.has(k) && v !== '') extra[k] = v;
  return { page, classId: sp.get('class') || '', quarter: String(sp.get('quarter') || sp.get('q') || '').toLowerCase(), extra };
}

/** The search string for a route. Home and empty values are omitted only where the default restores the same view. */
export function buildSearch({ page = 'home', classId = '', quarter = '', extra = {} } = {}) {
  const sp = new URLSearchParams();
  sp.set('admin', 'true');
  sp.set('app', 'sis');
  sp.set('page', page);
  if (classId) sp.set('class', classId);
  if (quarter) sp.set('quarter', quarter);
  for (const [k, v] of Object.entries(extra)) if (!KEYS.has(k) && v != null && v !== '') sp.set(k, v);
  return `?${sp.toString()}`;
}

/** The quarter to open with: the one holding `today`, else the next one to start, else the last. `quarters` = [{ id, start, end }]. */
export function defaultQuarter(quarters, today = new Date()) {
  if (!quarters || !quarters.length) return 'year';
  const now = quarterFor(today, quarters);
  if (now) return now.id;
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const next = quarters.find((q) => q.start > iso);
  return (next || quarters[quarters.length - 1]).id;
}

/** True when the quarter has not started yet (its first day is after today). 'year' never counts as not started. */
export function notStarted(quarter, today = new Date()) {
  if (!quarter || quarter.id === 'year') return false;
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return quarter.start > iso;
}

/** "Jan 11" / "Oct 13 – Dec 18" from YYYY-MM-DD strings, read as local calendar days. */
export function shortDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
export const dayRange = (q) => (q ? `${shortDay(q.start)} – ${shortDay(q.end)}` : '');

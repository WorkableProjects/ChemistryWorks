// BUSD 2026-27 semesters (grades 9-12). Dates are inclusive, local calendar days as YYYY-MM-DD.
// One spreadsheet = one semester: when Semester 1 ends the teacher starts a new sheet (same setup) for Semester 2.
// Next year's calendar is a settings change: pass a different list as `terms`.
export const TERMS = Object.freeze([
  { id: 's1', label: 'Semester 1', start: '2026-08-06', end: '2026-12-18' },
  { id: 's2', label: 'Semester 2', start: '2027-01-11', end: '2027-06-03' },
].map(Object.freeze));

// Date | ISO string | 'YYYY-MM-DD' -> 'YYYY-MM-DD' (Dates use local calendar day; strings keep their date part).
export function ymd(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    if (isNaN(v)) return null;
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  return m ? m[0] : ymd(new Date(v));
}

export const termById = (id, terms = TERMS) => terms.find((t) => t.id === id) || null;

// The term whose range contains the date (ends inclusive), or null (breaks, summer).
export function termFor(date, terms = TERMS) {
  const d = ymd(date);
  return (d && terms.find((t) => d >= t.start && d <= t.end)) || null;
}

export const inTerm = (date, t) => { const d = ymd(date); return !!d && d >= t.start && d <= t.end; };

const dayNumber = (s) => Math.round(Date.parse(s + 'T00:00:00Z') / 86400000);

// The grading period a sheet shows. The settings term wins; otherwise the term containing today; in a gap the most recent
// term that has ended; before the first term, the first. status: 'upcoming' | 'current' | 'ended'. daysLeft: whole days to the
// last day (0 on it) while current, else null.
export function activeTerm({ settingTerm = '', today = new Date(), terms = TERMS } = {}) {
  const d = ymd(today);
  let term = termById(settingTerm, terms) || termFor(d, terms);
  if (!term) {
    const ended = terms.filter((t) => d > t.end);
    term = ended.length ? ended[ended.length - 1] : terms[0] || null;
  }
  if (!term) return { term: null, status: 'current', daysLeft: null };
  const status = d < term.start ? 'upcoming' : d > term.end ? 'ended' : 'current';
  return { term, status, daysLeft: status === 'current' ? dayNumber(term.end) - dayNumber(d) : null };
}

// BUSD 2026-27 quarters (grades 9-12). Dates are inclusive, local calendar days as YYYY-MM-DD.
// Next year's calendar is a settings change: pass a different list to quarterFor.
export const QUARTERS = Object.freeze([
  { id: 'Q1', label: 'Q1', start: '2026-08-06', end: '2026-10-08' },
  { id: 'Q2', label: 'Q2', start: '2026-10-13', end: '2026-12-18' },
  { id: 'Q3', label: 'Q3', start: '2027-01-11', end: '2027-03-19' },
  { id: 'Q4', label: 'Q4', start: '2027-03-22', end: '2027-06-03' },
].map(Object.freeze));

export const quarterList = (quarters = QUARTERS) => quarters.slice();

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

// The quarter whose range contains the date, or null (breaks, summer).
export function quarterFor(date, quarters = QUARTERS) {
  const d = ymd(date);
  return (d && quarters.find((q) => d >= q.start && d <= q.end)) || null;
}

export const inQuarter = (date, q) => { const d = ymd(date); return !!d && d >= q.start && d <= q.end; };

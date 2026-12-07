// Chem Scheduler time helpers (pure, DOM-free). Times are ISO strings from the backend, shown in the browser's zone.

const pad = (n) => String(n).padStart(2, '0');
/** Local yyyy-mm-dd of a Date or ISO string. */
export const localDate = (v) => { const d = new Date(v); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** The 7 local dates (yyyy-mm-dd) of the booking window starting at `from`. */
export function windowDays(from) {
  const [y, m, d] = from.split('-').map(Number);
  return Array.from({ length: 7 }, (_, i) => localDate(new Date(y, m - 1, d + i)));
}
const dateOf = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d); };
export const fmtTime = (v) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const fmtDay = (v) => (typeof v === 'string' && v.length === 10 ? dateOf(v) : new Date(v)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const fmtWhen = (v) => `${fmtDay(v)} at ${fmtTime(v)}`;
export const minutesBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 60000);

/** Hour rows for the week grid: from the earliest start hour to the latest end hour (default 3–6 PM). */
export function hourRange(items) {
  if (!items.length) return { first: 15, last: 18 };
  let first = 24, last = 0;
  for (const t of items) {
    const s = new Date(t.start), e = new Date(t.end);
    first = Math.min(first, s.getHours());
    last = Math.max(last, e.getHours() + (e.getMinutes() ? 1 : 0));
  }
  return { first, last: Math.max(last, first + 1) };
}
/** CSS placement for a slot: minutes after the first hour row, and length in minutes. */
export function placement(item, firstHour) {
  const s = new Date(item.start);
  return { start: (s.getHours() - firstHour) * 60 + s.getMinutes(), dur: minutesBetween(item.start, item.end) };
}
/** Is a local date inside a holiday / day off? Returns the event or null. */
export const offOn = (ymd, events) => events.find((e) => e.type !== 'event' && ymd >= e.start_date && ymd <= (e.end_date || e.start_date)) || null;

/** Text color for a custom #rrggbb fill: dark on light colors, white on dark ones (WCAG relative luminance). */
export function inkFor(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#111827' : '#ffffff';
}

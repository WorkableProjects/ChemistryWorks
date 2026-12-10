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

// ----- Session length and clock times (custom range, #57) -----
/** Shortest and longest session in minutes. Keep in step with CS_MIN_SLOT_MS / CS_MAX_SLOT_MS in apps-script/Code.gs. */
export const SLOT_MIN = 5;
export const SLOT_MAX = 240;
/** Preset lengths in the "Preset length" mode. */
export const PRESET_LENGTHS = [15, 30, 45, 60, 90, 120];

/** Minutes after midnight from "HH:MM" (or "H:MM"); null when empty or not a clock time. */
export function parseClock(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v == null ? '' : v).trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h > 23 || min > 59 ? null : h * 60 + min;
}
/** "HH:MM" from minutes after midnight (the value an <input type="time"> uses). */
export const clockStr = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
/** "45 min", "1 hr", "1 hr 15 min", "4 hr". */
export function fmtLength(mins) {
  const n = Math.round(Number(mins));
  if (!Number.isFinite(n) || n <= 0) return '0 min';
  const h = Math.floor(n / 60), m = n % 60;
  return [h ? `${h} hr` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}
/** Check a start and end (minutes after midnight, same day). -> { ok, mins } or { ok: false, error, message }. */
export function validateRange(startMin, endMin) {
  if (startMin == null || endMin == null || Number.isNaN(startMin) || Number.isNaN(endMin)) return { ok: false, error: 'missing', message: 'Enter a start and an end time.' };
  if (endMin <= startMin) return { ok: false, error: 'end_before_start', message: 'The end must be after the start. A session cannot run past midnight.' };
  const mins = endMin - startMin;
  if (mins < SLOT_MIN) return { ok: false, error: 'too_short', message: `A session must be at least ${SLOT_MIN} minutes.` };
  if (mins > SLOT_MAX) return { ok: false, error: 'too_long', message: `A session can be at most ${fmtLength(SLOT_MAX)}.` };
  return { ok: true, mins };
}
/** Does a start plus length (minutes) fit before midnight? Back-to-back series use this for their last slot. */
export const fitsInDay = (startMin, len) => startMin >= 0 && startMin + len <= 24 * 60;
/** Does a slot length belong to the preset list? */
export const isPresetLength = (mins) => PRESET_LENGTHS.includes(mins);
/** Round minutes to the nearest `step`. */
export const snapTo = (mins, step) => Math.round(mins / step) * step;
/** Drag step for the time grid: 15 minutes, or 5 while Alt/Option is held. */
export const dragStep = (altKey) => (altKey ? 5 : 15);

/**
 * Local ISO start/end pairs for a new set of sessions. `dates` are yyyy-mm-dd; each date gets `count` back-to-back
 * sessions of `len` minutes, `gap` minutes apart, starting at `startMin`. Every date keeps the same clock times (local
 * wall time), including across a daylight-saving change.
 */
export function buildTimes({ dates, startMin, len, count = 1, gap = 0 }) {
  const out = [];
  for (const d of dates) {
    const [y, m, day] = d.split('-').map(Number);
    for (let i = 0; i < count; i++) {
      const at = startMin + i * (len + gap);
      const start = new Date(y, m - 1, day, 0, at);
      const end = new Date(y, m - 1, day, 0, at + len);
      out.push({ start: start.toISOString(), end: end.toISOString() });
    }
  }
  return out;
}

// ----- Time-grid drags -----
/** Where a moved block starts (minutes from the grid top), kept inside the grid. */
export const clampMove = (startMin, dur, gridMins) => Math.max(0, Math.min(gridMins - dur, startMin));
/** New length when the bottom edge is dragged to `pointerMin`: at least one step, at most SLOT_MAX, never past the grid. */
export const resizeLength = (startMin, pointerMin, step, gridMins) => {
  const end = Math.max(startMin + step, Math.min(startMin + SLOT_MAX, gridMins, pointerMin));
  return end - startMin;
};

// ----- Date phrases for the command palette -----
const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const plusDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const nameIndex = (list, word, min) => (word.length >= min ? list.findIndex((n) => n.startsWith(word)) : -1);
/**
 * A date from a short phrase, or null. Understands: today, tomorrow, yesterday, a weekday ("mon", "friday", "next mon",
 * "this fri"), "in 3 days", "next week", "12/15", "12/15/2026", "dec 15", "december 15 2027", "15 dec", "2026-12-15".
 * A bare weekday means its next occurrence (today counts); "next <weekday>" is that weekday in the following
 * Sunday-to-Saturday week. A month and day that has already passed this year means next year.
 */
export function parseWhen(input, now = new Date()) {
  const q = String(input == null ? '' : input).trim().toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q) return null;
  const today = midnight(now);
  const valid = (y, m, d) => { const dt = new Date(y, m, d); return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d ? dt : null; };
  const roll = (m, d) => { // month/day with no year: this year, or next year when it has passed
    const a = valid(today.getFullYear(), m, d);
    if (!a) return null;
    return a < today ? valid(today.getFullYear() + 1, m, d) : a;
  };
  if (q === 'today' || q === 'now') return today;
  if (q === 'tomorrow' || q === 'tmrw') return plusDays(today, 1);
  if (q === 'yesterday') return plusDays(today, -1);
  let m = /^in (\d{1,3}) days?$/.exec(q);
  if (m) return plusDays(today, Number(m[1]));
  m = /^in (\d{1,2}) weeks?$/.exec(q);
  if (m) return plusDays(today, Number(m[1]) * 7);
  if (q === 'next week') return plusDays(today, 8 - today.getDay()); // the coming Monday
  m = /^(next |this )?([a-z]{3,9})$/.exec(q);
  if (m) {
    const wd = DAY_NAMES.findIndex((n) => n.startsWith(m[2]));
    if (wd >= 0) {
      if (m[1] === 'next ') return plusDays(today, 7 - today.getDay() + wd); // that weekday in the next Sunday-Saturday week
      return plusDays(today, (wd - today.getDay() + 7) % 7);
    }
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q);
  if (m) return valid(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(q);
  if (m) {
    const mo = Number(m[1]) - 1, d = Number(m[2]);
    if (m[3]) return valid(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), mo, d);
    return roll(mo, d);
  }
  m = /^([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(q); // dec 15, december 15 2027
  if (m) {
    const mo = nameIndex(MONTH_NAMES, m[1], 3);
    if (mo >= 0) return m[3] ? valid(Number(m[3]), mo, Number(m[2])) : roll(mo, Number(m[2]));
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9})(?: (\d{4}))?$/.exec(q); // 15 dec
  if (m) {
    const mo = nameIndex(MONTH_NAMES, m[2], 3);
    if (mo >= 0) return m[3] ? valid(Number(m[3]), mo, Number(m[1])) : roll(mo, Number(m[1]));
  }
  return null;
}

// ----- Multi-day banners -----
/**
 * Lay events out as continuous banners over a run of day keys (yyyy-mm-dd, consecutive). -> [{ e, from, to, lane,
 * contFrom, contTo }]: `from`/`to` are column indexes inside `keys`; `contFrom` is true when the event began before the
 * first key, `contTo` when it goes on after the last. Lanes are packed greedily so overlapping events stack.
 */
export function layoutBanners(events, keys) {
  if (!keys.length) return [];
  const first = keys[0], last = keys[keys.length - 1];
  const endOf = (e) => e.end_date || e.start_date;
  const evs = events.filter((e) => e.start_date <= last && endOf(e) >= first)
    .sort((x, y) => (x.start_date < y.start_date ? -1 : x.start_date > y.start_date ? 1 : endOf(y).localeCompare(endOf(x))));
  const lanes = [];
  return evs.map((e) => {
    const from = e.start_date < first ? 0 : keys.indexOf(e.start_date);
    const to = endOf(e) > last ? keys.length - 1 : keys.indexOf(endOf(e));
    let lane = lanes.findIndex((end) => end < from);
    if (lane < 0) { lane = lanes.length; lanes.push(to); } else lanes[lane] = to;
    return { e, from: Math.max(0, from), to: Math.max(from, to), lane, contFrom: e.start_date < first, contTo: endOf(e) > last };
  });
}

// Unit planner logic (pure: no DOM, no storage). Dates are plain calendar days, "YYYY-MM-DD".
//   blockedSet(list)             holidays and days off -> Set of days (ranges expanded; weekends are handled by isSchoolDay)
//   isSchoolDay / nextSchoolDay / prevSchoolDay / addSchoolDays / schoolDaysBetween
//   shiftItems(items, opts)      copy a unit or a year to a new start date, counting school days and skipping blocked days
//   moveItem(date, key)          keyboard moves on the calendar (arrow keys)
//   publishPlan(items)           which items still need an assignment
// The same rules run in the browser only; the backend (apps-script/Planner.gs) just stores the plan.

export const ITEM_KINDS = [
  { id: 'lesson', label: 'Lesson' },
  { id: 'practice', label: 'Practice' },
  { id: 'lab', label: 'Lab' },
  { id: 'quiz', label: 'Quiz' },
  { id: 'test', label: 'Test' },
];
export const KIND_IDS = ITEM_KINDS.map((k) => k.id);
/** Only these kinds can carry a library test and become Class Hub assignments. */
export const ASSIGNABLE_KINDS = ['practice', 'lab', 'quiz', 'test'];
export const MAX_ITEMS = 300;

const DAY = 86400000;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_STEPS = 5000;

/** { y, m, d } for a real calendar day, else null. */
export function parseYmd(s) {
  const m = YMD.exec(String(s || ''));
  if (!m) return null;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { y, m: mo, d } : null;
}
export const isYmd = (s) => parseYmd(s) !== null;
const msOf = (ymd) => { const p = parseYmd(ymd); return p ? Date.UTC(p.y, p.m - 1, p.d) : NaN; };

/** "YYYY-MM-DD" from a Date (its local calendar day) or from UTC milliseconds that sit on midnight. */
export function toYmd(v, { local = true } = {}) {
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return local && v instanceof Date
    ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
    : `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** The day `n` calendar days after `ymd` (n may be negative). '' for a bad date. */
export function addDays(ymd, n) {
  const t = msOf(ymd);
  return Number.isNaN(t) ? '' : toYmd(t + Math.trunc(Number(n) || 0) * DAY, { local: false });
}

/** 0 = Sunday ... 6 = Saturday. */
export const weekday = (ymd) => new Date(msOf(ymd)).getUTCDay();
export const isWeekend = (ymd) => { const w = weekday(ymd); return w === 0 || w === 6; };

/** Whole calendar days from a to b (negative when b is earlier). */
export const daysBetween = (a, b) => Math.round((msOf(b) - msOf(a)) / DAY);

/**
 * Holidays and days off as a Set of days. Accepts "YYYY-MM-DD" strings and Chem Scheduler events
 * ({ type: 'holiday'|'dayoff'|'event', start_date, end_date, tutor_email? }). Plain events and one tutor's day off
 * are not school closures, so they are ignored. A range longer than 400 days is cut.
 */
export function blockedSet(list = []) {
  const out = new Set();
  for (const e of list || []) {
    if (typeof e === 'string') { if (isYmd(e)) out.add(e); continue; }
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'event' || (e.tutor_email && e.type !== 'holiday')) continue;
    const start = String(e.start_date || e.date || '').slice(0, 10);
    if (!isYmd(start)) continue;
    let end = String(e.end_date || start).slice(0, 10);
    if (!isYmd(end) || end < start) end = start;
    const n = Math.min(daysBetween(start, end), 400);
    for (let i = 0; i <= n; i++) out.add(addDays(start, i));
  }
  return out;
}

/** Parse pasted holiday dates: one per line or comma separated; "2026-12-21 to 2027-01-01" (or "2026-12-21..2027-01-01") is a span. -> { days: string[], bad: string[] } */
export function parseHolidayText(text) {
  const days = new Set(); const bad = [];
  for (const raw of String(text || '').split(/[\n,;]+/)) {
    const t = raw.trim();
    if (!t) continue;
    const span = /^(\d{4}-\d{2}-\d{2})\s*(?:to|\.\.|-{2}|–)\s*(\d{4}-\d{2}-\d{2})$/.exec(t);
    if (span && isYmd(span[1]) && isYmd(span[2]) && span[1] <= span[2]) {
      for (let i = 0; i <= Math.min(daysBetween(span[1], span[2]), 400); i++) days.add(addDays(span[1], i));
    } else if (isYmd(t)) days.add(t);
    else bad.push(t);
  }
  return { days: [...days].sort(), bad };
}

export const isSchoolDay = (ymd, blocked) => isYmd(ymd) && !isWeekend(ymd) && !(blocked && blocked.has(ymd));

/** First school day on or after `ymd`. */
export function nextSchoolDay(ymd, blocked) {
  let d = ymd;
  for (let i = 0; i < MAX_STEPS && isYmd(d); i++) { if (isSchoolDay(d, blocked)) return d; d = addDays(d, 1); }
  return isYmd(ymd) ? ymd : '';
}
/** Last school day on or before `ymd`. */
export function prevSchoolDay(ymd, blocked) {
  let d = ymd;
  for (let i = 0; i < MAX_STEPS && isYmd(d); i++) { if (isSchoolDay(d, blocked)) return d; d = addDays(d, -1); }
  return isYmd(ymd) ? ymd : '';
}

/** `n` school days after (or before, when negative) the school day at or after `ymd`. */
export function addSchoolDays(ymd, n, blocked) {
  const steps = Math.trunc(Number(n) || 0);
  let d = steps >= 0 ? nextSchoolDay(ymd, blocked) : prevSchoolDay(ymd, blocked);
  const dir = steps >= 0 ? 1 : -1;
  for (let left = Math.abs(steps), guard = 0; left > 0 && guard < MAX_STEPS * 4; guard++) {
    d = addDays(d, dir);
    if (isSchoolDay(d, blocked)) left--;
  }
  return d;
}

/** School days in [a, b) when a <= b; the negative of the count in [b, a) when b < a. */
export function schoolDaysBetween(a, b, blocked) {
  if (!isYmd(a) || !isYmd(b)) return 0;
  if (b < a) return -schoolDaysBetween(b, a, blocked);
  let n = 0;
  for (let d = a, guard = 0; d < b && guard < MAX_STEPS * 4; d = addDays(d, 1), guard++) if (isSchoolDay(d, blocked)) n++;
  return n;
}

/**
 * Where a day lands when a unit starting on `sourceStart` is copied to a calendar starting on `targetStart`.
 * The distance is counted in school days of the source calendar (`sourceBlocked`), then walked on the target calendar
 * (`targetBlocked`), so a unit that spans a break keeps its pacing. A day that is not a school day in the source
 * (a Sunday due date) lands on the next school day.
 */
export function shiftDate(ymd, { sourceStart, targetStart, sourceBlocked = null, targetBlocked = null } = {}) {
  if (!isYmd(ymd) || !isYmd(sourceStart) || !isYmd(targetStart)) return ymd;
  const offset = schoolDaysBetween(sourceStart, ymd, sourceBlocked);
  return addSchoolDays(targetStart, offset, targetBlocked);
}

/**
 * Copy items to a new start date. `items` carry `date`. Returns new objects (input untouched) with a fresh `date`;
 * published links (`assignmentId`) and ids are dropped so the copy is a new, unpublished plan. Items outside
 * [rangeFrom, rangeTo] (when given) are left out. `idFn` makes new ids.
 */
export function shiftItems(items, { sourceStart, targetStart, sourceBlocked = null, targetBlocked = null, rangeFrom = '', rangeTo = '', idFn = null } = {}) {
  const from = isYmd(rangeFrom) ? rangeFrom : '';
  const to = isYmd(rangeTo) ? rangeTo : '';
  const out = [];
  (items || []).forEach((it, i) => {
    if (!it || !isYmd(it.date)) return;
    if ((from && it.date < from) || (to && it.date > to)) return;
    const { assignmentId, publishedAt, id, ...rest } = it;
    const copy = { ...rest, id: idFn ? idFn(i, it) : `${id || 'item'}-copy`, date: shiftDate(it.date, { sourceStart, targetStart, sourceBlocked, targetBlocked }) };
    if (rest.publishDate && isYmd(rest.publishDate)) copy.publishDate = shiftDate(rest.publishDate, { sourceStart, targetStart, sourceBlocked, targetBlocked });
    out.push(copy);
  });
  return out;
}

/** Earliest item date (the natural start of a unit), '' for none. */
export function firstDate(items) {
  return (items || []).map((i) => i && i.date).filter(isYmd).sort()[0] || '';
}

/** New day for an arrow key on the calendar: left/right = one day, up/down = one week. Null for other keys. */
export function moveByKey(ymd, key) {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[key];
  return step === undefined || !isYmd(ymd) ? null : addDays(ymd, step);
}

/** Days of a month grid: weeks of 7 days starting Monday; includes the days of the neighbouring months that fill the weeks. */
export function monthGrid(year, month /* 1-12 */) {
  const first = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
  const lead = (weekday(first) + 6) % 7; // Monday = 0
  const start = addDays(first, -lead);
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const total = daysBetween(start, next);
  const weeks = Math.ceil(total / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
}

/** The seven days (Monday first) of the week that holds `ymd`. */
export function weekDays(ymd) {
  const start = addDays(ymd, -((weekday(ymd) + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** Local date + "HH:MM" -> ISO instant (the teacher's own time zone). '' when the date is bad. */
export function localIso(ymd, time = '23:59') {
  const p = parseYmd(ymd);
  if (!p) return '';
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || ''));
  const hh = m ? Math.min(23, Number(m[1])) : 23; const mm = m ? Math.min(59, Number(m[2])) : 59;
  return new Date(p.y, p.m - 1, p.d, hh, mm, 0, 0).toISOString();
}

/** Keep only well-formed items: { id, kind, title, date, time?, testCode?, publishDate?, assignmentId? }. */
export function cleanItems(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object' || !isYmd(raw.date)) continue;
    let id = String(raw.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    if (!id || seen.has(id)) id = `i${out.length + 1}-${Math.random().toString(36).slice(2, 7)}`;
    seen.add(id);
    const kind = KIND_IDS.includes(raw.kind) ? raw.kind : 'lesson';
    const item = { id, kind, title: String(raw.title || '').trim().slice(0, 120) || ITEM_KINDS.find((k) => k.id === kind).label, date: raw.date };
    if (/^\d{1,2}:\d{2}$/.test(String(raw.time || ''))) item.time = String(raw.time);
    const code = String(raw.testCode || '').trim().toUpperCase().slice(0, 32);
    if (code && ASSIGNABLE_KINDS.includes(kind)) item.testCode = code;
    if (isYmd(raw.publishDate)) item.publishDate = raw.publishDate;
    if (raw.assignmentId) item.assignmentId = String(raw.assignmentId).slice(0, 64);
    out.push(item);
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

/** What "Publish unit" does: { toPublish: items with a test and no assignment yet, skipped: [{ item, reason }] } */
export function publishPlan(items) {
  const toPublish = []; const skipped = [];
  for (const it of items || []) {
    if (it.assignmentId) skipped.push({ item: it, reason: 'already published' });
    else if (!ASSIGNABLE_KINDS.includes(it.kind)) skipped.push({ item: it, reason: 'not a graded item' });
    else if (!it.testCode) skipped.push({ item: it, reason: 'no test chosen' });
    else toPublish.push(it);
  }
  return { toPublish, skipped };
}

/** The assignment body (without classId) for an item. Visible from `publishDate` (start of that day), due on `date` at `time`. */
export function assignmentFor(item) {
  const a = { testCode: item.testCode, title: item.title, dueAt: localIso(item.date, item.time || '23:59'), lateAllowed: true, required: item.kind !== 'practice', modes: [] };
  a.publishAt = item.publishDate ? localIso(item.publishDate, '00:00') : '';
  return a;
}

// ChemSIS student pages: the pure model (no DOM, no storage, no network). One class of a sisMyRecord reply becomes grade-engine input,
// a computed result and the rows the Gradebook table shows. The engine is js/lib/sis/grade.js (the same code the staff views run).
import { computeGrade, missingCost, formatPoints } from '../../../lib/sis/grade.js';
import { ymd } from '../../../lib/sis/terms.js';
import { shortDay } from '../route.js';
import { STUDENT } from './copy.js';

const P = STUDENT.profile;

const LONG_AGO = '1970-01-01'; // a due date that has certainly passed: the backend already decided this row is Missing

/** Engine input from one `classes[]` entry of the student record. Mirrors Sis.gs sisEngineInput_ so the numbers match the backend. */
export function engineInput(cls) {
  const scoreBy = new Map((cls.scores || []).map((s) => [s.itemId, s]));
  const scores = {};
  const items = (cls.items || []).map((it) => {
    const s = scoreBy.get(it.id);
    const st = s && s.status;
    if (st === 'scored') scores[it.id] = { points: s.points, code: '', isOverride: false };
    else if (st === 'excused') scores[it.id] = { code: 'excused' };
    else if (st === 'missing' && cls.settings && cls.settings.missingZero === false) scores[it.id] = { code: 'na' };
    return { id: it.id, title: it.title, categoryId: it.categoryId || '', pointsPossible: it.pointsPossible, dueAt: st === 'missing' ? LONG_AGO : '', released: true };
  });
  const categories = ((cls.settings && cls.settings.categories) || []).map((c) => ({ ...c }));
  return { categories, items, scores };
}

/** Plain label key for a row: graded, notGradedYet, missing, notTurnedIn, excused. */
export function statusKey(score, categorized) {
  const st = score && score.status;
  if (st === 'scored') return 'graded';
  if (st === 'excused') return 'excused';
  if (st === 'missing') return categorized ? 'missing' : 'notTurnedIn'; // work that cannot count is never called missing
  if (st === 'notTurnedIn' && score.submittedAt) return 'notGradedYet';
  return 'notTurnedIn';
}

const dueKey = (it) => ymd(it.dueAt) || '';

/** Newest due date first by default; work with no due date goes last either way. */
export function sortRows(rows, dir = 'desc') {
  const sign = dir === 'asc' ? 1 : -1;
  return rows.slice().sort((a, b) => {
    const x = dueKey(a.item), y = dueKey(b.item);
    if (x === y) return String(a.item.title).localeCompare(String(b.item.title));
    if (!x) return 1;
    if (!y) return -1;
    return x < y ? -sign : sign;
  });
}

/** The newest scored row: { at, title } or null. Feeds the "Updated 2 h ago: Quiz 4 scored" line. */
export function lastUpdate(cls) {
  const title = new Map((cls.items || []).map((i) => [i.id, i.title]));
  let best = null;
  for (const s of cls.scores || []) {
    if (s.status !== 'scored' || !s.updatedAt) continue;
    const t = Date.parse(s.updatedAt);
    if (Number.isFinite(t) && (!best || t > best.t)) best = { t, at: s.updatedAt, title: title.get(s.itemId) || '' };
  }
  return best ? { at: best.at, title: best.title } : null;
}

/**
 * Everything the pages need for one class.
 * rows: one per released item { item, score, row (engine row), categoryName, categorized, status, cost }.
 */
export function classModel(cls) {
  const input = engineInput(cls);
  const result = computeGrade(input);
  const scoreBy = new Map((cls.scores || []).map((s) => [s.itemId, s]));
  const engineRow = new Map(result.items.map((r) => [r.id, r]));
  const catName = new Map(input.categories.map((c) => [c.id, c.name]));
  const rows = (cls.items || []).map((item) => {
    const score = scoreBy.get(item.id) || null;
    const categorized = !!item.categoryId && catName.has(item.categoryId);
    const status = statusKey(score, categorized);
    const cost = status === 'missing' ? missingCost(input, item.id) : null;
    return { item, score, row: engineRow.get(item.id) || null, categorized, categoryName: categorized ? catName.get(item.categoryId) : '', status, cost };
  });
  const missing = rows.filter((r) => r.row && r.row.status === 'missing').length;
  const notCounted = rows.filter((r) => !r.categorized).length;
  const uncategorizedScored = rows.filter((r) => !r.categorized && r.status === 'graded').length;
  return { cls, input, result, rows, missing, notCounted, uncategorizedScored, update: lastUpdate(cls), catName };
}

/** "18 / 20" pieces for a row: { v, max } as display text. */
export function scoreText(r) {
  const max = formatPoints(r.item.pointsPossible);
  const v = r.score && r.score.status === 'scored' ? formatPoints(r.score.points) : '—';
  return { v, max };
}

/** Booked sessions of the whole record, split into upcoming and past. A cancelled session is always "past". */
export function sessionsOf(record, now = Date.now()) {
  const seen = new Set();
  const all = [];
  for (const c of record.classes || []) {
    const slotBy = new Map((c.slots || []).map((s) => [s.id, s]));
    for (const b of c.bookings || []) {
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      const slot = slotBy.get(b.slotId);
      if (!slot) continue;
      all.push({ id: b.id, status: b.status, attendance: b.attendance || '', start: slot.start, end: slot.end, location: slot.location || '', title: slot.title || '',
        tutorName: slot.tutorName || null, classId: c.class.id, className: c.class.name, topic: b.topic || '' });
    }
  }
  const t = (s) => Date.parse(s.start);
  const upcoming = all.filter((s) => s.status === 'booked' && t(s) > now).sort((a, b) => t(a) - t(b));
  const past = all.filter((s) => !(s.status === 'booked' && t(s) > now)).sort((a, b) => t(b) - t(a));
  return { upcoming, past, all };
}

/** Attendance totals across every class (a booking belongs to one class, so they add up). */
export function attendanceTotal(record) {
  const t = { present: 0, late: 0, absent: 0, cancelled: 0 };
  for (const c of record.classes || []) for (const k of Object.keys(t)) t[k] += Number((c.attendanceTotals || {})[k]) || 0;
  return t;
}

/** The earliest future session across the student's classes, or null. */
export function nextSession(record, now = Date.now()) {
  return sessionsOf(record, now).upcoming[0] || null;
}

/** Plain-language lines for one accommodation row. extraTime 0 (or 1) means none. */
export function accommodationLines(a) {
  const out = [];
  const x = Number(a.extraTime);
  if (x > 1) out.push(P.extraTime(String(x)));
  if (Number(a.extraAttempts) > 0) out.push(P.extraAttempts(Number(a.extraAttempts)));
  if (a.reducedChoices) out.push(P.reducedChoices);
  if (a.readAloud) out.push(P.readAloud);
  const until = ymd(a.extensionUntil);
  if (until) out.push(P.extension(shortDay(until)));
  return out;
}

/** The distinct accommodations across the student's classes: [{ scope, lines }]. */
export function accommodationsOf(record) {
  const seen = new Set();
  const out = [];
  for (const c of record.classes || []) {
    for (const a of c.accommodations || []) {
      const lines = accommodationLines(a);
      if (!lines.length) continue;
      const scope = !a.testCode || a.testCode === '*' ? P.allTests : P.forTest(a.testCode);
      const key = `${scope}|${lines.join('|')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ scope, lines });
    }
  }
  return out;
}


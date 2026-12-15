// ChemSIS student profile model: pure functions from the sisGetStudent reply to what the page draws. No DOM.
// Grades are recomputed with the shared engine (js/lib/sis/grade.js) so the Totals table, trend and cost lines can never disagree with it.
import { computeGrade, trend, missingCost, formatPoints, formatPercent } from '../../../lib/sis/grade.js';
import { ymd } from '../../../lib/sis/terms.js';
import { ecForStudent, finalWithEc } from '../../../lib/sis/ec.js';
import { PROFILE } from './copy.js';

export const TREND_MIN = 10;
export const RECENT_MAX = 8;
export const STRIP_SLOTS = 5;
const DAY = 86400000;

/** Engine input for one class record of the reply, for one student: the same mapping as sisEngineInput_ in apps-script/Sis.gs.
 *  The server decides each row's status (missing, notTurnedIn, excused, notReleased, scored); only rows that count (or are excused) keep their due date, so a not-turned-in item never turns into missing on its own, and the trend can order by date. */
export function engineInput(rec, email) {
  const rows = new Map();
  for (const s of rec.scores || []) if (s.email === email) rows.set(s.itemId, s);
  const missingZero = !rec.settings || rec.settings.missingZero !== false;
  const scores = {};
  const items = (rec.items || []).map((it) => {
    const r = rows.get(it.id);
    const st = r ? r.status : '';
    if (r && st === 'scored') scores[it.id] = { points: r.points, code: '', isOverride: r.isOverride };
    else if (r && st === 'excused') scores[it.id] = { code: 'excused' };
    else if (r && st === 'missing' && !missingZero) scores[it.id] = { code: 'na' };
    else if (r && st === 'missing') scores[it.id] = { code: 'missing' }; // explicit Missing counts even before the due date
    return { id: it.id, title: it.title, categoryId: it.categoryId, pointsPossible: it.pointsPossible, dueAt: st === 'missing' || st === 'scored' || st === 'excused' ? it.dueAt : '', released: it.released !== false && st !== 'notReleased' };
  });
  return { categories: (rec.settings && rec.settings.categories) || [], items, scores, today: rec.generatedAt };
}

const dayNumber = (iso) => Date.parse(`${ymd(iso)}T00:00:00Z`) / DAY;
export const daysLate = (dueAt, today) => (dueAt && today ? Math.max(0, Math.floor(dayNumber(today) - dayNumber(dueAt))) : 0);

/** "2 h ago" style text from two instants (ms). */
export function agoText(thenMs, nowMs) {
  const m = Math.max(0, Math.floor((nowMs - thenMs) / 60000));
  const A = PROFILE.updated.ago;
  if (m < 1) return A.now;
  if (m < 60) return A.min(m);
  if (m < 1440) return A.hr(Math.floor(m / 60));
  return A.day(Math.floor(m / 1440));
}

/** Trend of the running overall. Hidden (shown: false) under TREND_MIN counted items. */
export function trendModel(input) {
  let pts = [];
  try { pts = trend(input); } catch { pts = []; }
  const n = pts.length;
  if (n < TREND_MIN) return { shown: false, n, points: [], label: PROFILE.trend.needs };
  const vals = pts.map((p) => p.percent);
  return { shown: true, n, points: vals, label: PROFILE.trend.aria(pts[0].display, pts[n - 1].display, n) };
}

/** Missing (counted, past due) items with the cost line. Items with no category never appear (they do not count). */
export function missingList(input, result, cls) {
  const today = ymd(input.today || new Date());
  const byId = new Map((input.items || []).map((i) => [i.id, i]));
  const out = [];
  for (const r of result.items) {
    if (r.status !== 'missing' || !r.counts) continue;
    const item = byId.get(r.id);
    const cost = missingCost(input, r.id);
    out.push({
      itemId: r.id, title: item ? item.title : r.id, classId: cls.id, className: cls.name, dueAt: r.dueAt, late: daysLate(r.dueAt, today), possible: r.possible,
      cost: cost ? { text: PROFILE.missing.cost(item.title, cls.name, cost.after.display, cost.after.letter, cost.raises), raises: cost.raises, after: cost.after } : null,
    });
  }
  return out.sort((a, b) => (a.dueAt || '').localeCompare(b.dueAt || ''));
}

/** Last 8 released, scored items, newest due first. */
export function recentScores(rec, email) {
  const items = new Map((rec.items || []).map((i) => [i.id, i]));
  const rows = [];
  for (const s of rec.scores || []) {
    const it = items.get(s.itemId);
    if (s.email !== email || !it || s.status !== 'scored' || s.points == null || s.points === '') continue;
    const possible = Number(it.pointsPossible) || 0;
    rows.push({ itemId: it.id, title: it.title, dueAt: it.dueAt || '', points: s.points, pointsText: formatPoints(s.points), possible, possibleText: formatPoints(possible),
      percentText: possible > 0 ? formatPercent(Number(s.points) / possible * 100) : '—', comment: s.comment || '', updatedAt: s.updatedAt || '' });
  }
  return rows.sort((a, b) => (b.dueAt || '').localeCompare(a.dueAt || '') || a.title.localeCompare(b.title)).slice(0, RECENT_MAX);
}

/** "Quiz 4 scored 2 h ago": the newest scored row's item and time, or null. */
export function updatedModel(rec, email, nowMs) {
  const items = new Map((rec.items || []).map((i) => [i.id, i]));
  let best = null;
  for (const s of rec.scores || []) {
    if (s.email !== email || s.status !== 'scored' || !s.updatedAt || !items.has(s.itemId)) continue;
    const t = Date.parse(s.updatedAt);
    if (Number.isFinite(t) && (!best || t > best.t)) best = { t, title: items.get(s.itemId).title };
  }
  return best ? { text: PROFILE.updated.text(best.title, agoText(best.t, nowMs)), at: best.t } : null;
}

/** The last 5 sessions that already happened (or were cancelled), oldest first, padded with empty slots. Attendance is display only. */
export function stripModel(rec, email, nowMs) {
  const slots = new Map((rec.slots || []).map((s) => [s.id, s]));
  const T = PROFILE.tutoring;
  const label = { present: T.present, late: T.late, absent: T.absent };
  const done = (rec.bookings || []).filter((b) => b.email === email).map((b) => ({ b, s: slots.get(b.slotId) })).filter((x) => x.s)
    .filter((x) => x.b.status === 'cancelled' || Date.parse(x.s.start) <= nowMs)
    .sort((a, b) => Date.parse(a.s.start) - Date.parse(b.s.start)).slice(-STRIP_SLOTS)
    .map(({ b, s }) => {
      const status = b.status === 'cancelled' ? 'cancelled' : b.attendance || 'unmarked';
      return { id: b.id, start: s.start, status, text: status === 'cancelled' ? T.cancelled : label[status] || T.unmarked };
    });
  const tiles = done.slice();
  while (tiles.length < STRIP_SLOTS) tiles.push(null);
  return tiles;
}

const attendanceCounts = (rec, email) => (rec.attendanceTotals && rec.attendanceTotals[email]) || {};

/** Everything the page needs for one class. */
export function classModel(rec, email, nowMs) {
  const input = engineInput(rec, email);
  const result = computeGrade(input);
  const cls = rec.class || {};
  const ec = ecForStudent(rec, email);
  return {
    classId: cls.id, name: cls.name, period: cls.period, input, result,
    overall: { percent: result.percent, display: result.display, letter: result.letter, empty: result.empty },
    trend: trendModel(input), missing: missingList(input, result, cls), recent: recentScores(rec, email),
    updated: updatedModel(rec, email, nowMs), strip: stripModel(rec, email, nowMs), attendance: attendanceCounts(rec, email),
    ec, final: finalWithEc(result.exact, ec), ecFlags: ((rec.students || []).find((s) => s.email === email) || {}).ec || { excluded: false, override: null, reason: '' },
  };
}

const accLine = (a) => {
  const A = PROFILE.acc, parts = [];
  if (Number(a.extraTime) > 1) parts.push(A.extraTime(Number(a.extraTime)));
  if (Number(a.extraAttempts) > 0) parts.push(A.extraAttempts(Number(a.extraAttempts)));
  if (a.reducedChoices) parts.push(A.reduced);
  if (a.readAloud) parts.push(A.readAloud);
  if (a.extensionUntil) parts.push(A.until(ymd(a.extensionUntil)));
  return { scope: !a.testCode || a.testCode === '*' ? A.allTests : a.testCode, parts, notes: a.notes || '', updatedBy: a.updatedBy || '' };
};

/** @param {object} reply sisGetStudent reply */
export function buildProfile(reply, nowMs = Date.now()) {
  const classes = (reply.classes || []).map((rec) => ({ rec, email: reply.student.email })).map(({ rec, email }) => classModel(rec, email, nowMs));
  const first = ((reply.classes || [])[0] || {}).students || [];
  const me = first.find((s) => s.email === reply.student.email) || {};
  return {
    student: reply.student, term: reply.term || null, classes,
    accommodations: (me.accommodations || []).map(accLine),
    notes: [...(me.notes || [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  };
}

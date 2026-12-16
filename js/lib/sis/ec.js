// ChemSIS extra credit (EC), formula v2 (docs/ec-formula-v2.md). Pure: no DOM, no storage, inputs never mutated.
// Mirrored line for line in apps-script/SisGrade.gs (sisEc*_): test/unit/backend-sis-ec.test.mjs runs both over every seeded student.
//
//   EC = max × ( wQ × Quality + wP × Participation )                       defaults wQ 70%, wP 30%
//
//   Quality        the average, over turned-in graded EC assignments, of
//                  qᵢ = wC × ramp(Completionᵢ) + (1 − wC) × ramp(Scoreᵢ)    defaults wC 30% (score 70%)
//                  An assignment under minCompletion (70%) complete has qᵢ = 0. It is still one entry in the average, so it
//                  lowers Quality but never wipes it out: the parts are averaged, then added by weight, never multiplied.
//                  ramp: 0 below rampStart, 1 at rampFull or above, even in between (no cliff). No late factor.
//   Participation  turned in ÷ EC assignments in the semester (excused left out)
//   Effort is not part of the formula: it is the reason a teacher gives a +/- adjustment.
//   A part with no data yet (nothing graded) hands its weight to the other.
// Then the teacher's +/- adjustment, then normal rounding to the nearest `step` (0.5: 1.24 -> 1.0, 1.25 -> 1.5).
// Numbers are kept to 6 decimals (r6) so both sides round identically.
import { rat, ratAdd, toRat, formatPercent, letterFor } from './scale.js';
import { ymd } from './terms.js';

export const EC_DEFAULTS = Object.freeze({
  version: 2, enabled: false, max: 2,
  weights: Object.freeze({ quality: 0.7, participation: 0.3 }),
  completionWeight: 0.3, minCompletion: 0.7, rampStart: 0.5, rampFull: 0.9,
  minParticipation: 0,
  step: 0.5,
  onReports: true,
});
const EPS = 1e-9;

const num = (v, d) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : d; };
const inRange = (v, lo, hi, d) => { const n = num(v, NaN); return n >= lo && n <= hi ? n : d; };
export const r6 = (x) => Math.round(x * 1e6) / 1e6;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Settings as stored (`settings.ec`) -> a complete, safe config. An older config keeps on/off, the cap and reports; a v1
 *  threshold becomes the middle of the ramp (threshold − 20 to threshold + 20). Weights that don't add up to 100% fall back. */
export function normalizeEc(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const D = EC_DEFAULTS;
  const out = { ...D, weights: { ...D.weights }, enabled: r.enabled === true, max: inRange(r.max, 0.01, 10, D.max), onReports: r.onReports !== false };
  if (r.version !== 2) {
    const t = inRange(r.threshold, 0.01, 1, null);
    if (t !== null) { const st = Math.max(0, r6(t - 0.2)), fu = Math.min(1, r6(t + 0.2)); if (fu > st) { out.rampStart = st; out.rampFull = fu; } }
    return out;
  }
  const w = r.weights && typeof r.weights === 'object' ? r.weights : {};
  const weights = { quality: inRange(w.quality, 0, 1, NaN), participation: inRange(w.participation, 0, 1, NaN) };
  if (Number.isFinite(weights.quality) && Number.isFinite(weights.participation) && Math.abs(weights.quality + weights.participation - 1) <= 0.001) out.weights = weights;
  out.completionWeight = inRange(r.completionWeight, 0, 1, D.completionWeight);
  out.minCompletion = inRange(r.minCompletion, 0, 1, D.minCompletion);
  const rs = inRange(r.rampStart, 0, 0.99, D.rampStart), rf = inRange(r.rampFull, 0.01, 1, D.rampFull);
  if (rf > rs) { out.rampStart = rs; out.rampFull = rf; }
  out.minParticipation = inRange(r.minParticipation, 0, 1, D.minParticipation);
  const step = num(r.step, D.step);
  out.step = step === 0 || (step >= 0.01 && step <= 10) ? step : D.step;
  return out;
}

/** 0 below start, 1 at full or above, even in between. */
export const ramp = (x, start, full) => (x === null ? null : r6(clamp01((x - start) / (full - start))));

/** Normal rounding to the nearest multiple of step (halves round up). step 0 = leave it. Never below 0. */
export function roundEc(x, step) {
  if (!step) return r6(Math.max(0, x));
  return r6(Math.floor(r6(Math.max(0, x) / step) + 0.5 + EPS) * step);
}

/**
 * The formula for one student.
 * @param assignments [{ items, answered, points, maxPoints, graded, turnedIn, excused, due }] every EC assignment of the semester
 * @param cfg normalizeEc() config
 */
export function calcEC(assignments, cfg) {
  const list = assignments || [];
  const per = list.map((a) => {
    const T = num(a.items, 0), M = num(a.maxPoints, 0);
    const A = Math.min(Math.max(num(a.answered, 0), 0), T);
    const P = Math.min(Math.max(num(a.points, 0), 0), M);
    const completion = T > 0 ? r6(A / T) : null;
    const correct = M > 0 ? r6(P / M) : null;
    let q = null, belowMin = false;
    if (a.graded && completion !== null && correct !== null) {
      belowMin = completion < cfg.minCompletion - EPS;
      q = belowMin ? 0 : r6(cfg.completionWeight * ramp(completion, cfg.rampStart, cfg.rampFull) + (1 - cfg.completionWeight) * ramp(correct, cfg.rampStart, cfg.rampFull));
    }
    return { completion, correct, turnedIn: !!a.turnedIn, excused: !!a.excused, q, belowMin, qualifies: !!a.turnedIn };
  });
  const counted = list.filter((a) => !a.excused);
  const turnedIn = counted.filter((a) => a.turnedIn).length;
  const dueCount = counted.filter((a) => a.due).length;
  const qs = per.filter((p) => !p.excused && p.q !== null).map((p) => p.q);
  const quality = qs.length ? r6(qs.reduce((x, y) => x + y, 0) / qs.length) : null;
  const participation = counted.length ? r6(turnedIn / counted.length) : null;
  const weights = { quality: cfg.weights.quality, participation: cfg.weights.participation };
  const parts = { quality, participation };
  let sum = 0, wsum = 0;
  for (const k of ['quality', 'participation']) if (parts[k] !== null && weights[k] > 0) { sum += weights[k] * parts[k]; wsum += weights[k]; }
  let score = wsum > 0 ? r6(sum / wsum) : 0;
  const gated = cfg.minParticipation > 0 && participation !== null && participation < cfg.minParticipation - EPS;
  if (gated) score = 0;
  const earned = r6(Math.min(cfg.max, cfg.max * score));
  return { earned, score, parts, weights, gated, turnedIn, total: counted.length, dueCount, perAssignment: per };
}

/** EC points for display: rounded half up to 2 decimals, with a % sign ("1.50%"); an em dash for none. */
export function formatEc(x) {
  if (x === null || x === undefined) return '—';
  const r = toRat(x);
  const h = (r.n * 200n + r.d) / (2n * r.d);
  return `${h / 100n}.${String(h % 100n).padStart(2, '0')}%`;
}

/** One EC assignment from an item and the student's effective score row. */
export function ecAssignment(item, row, today) {
  const scored = !!row && row.status === 'scored';
  const cw = item.source === 'cw';
  const due = ymd(item.dueAt);
  return {
    itemId: item.id, title: item.title,
    items: cw ? num(row && row.questionCount, 0) : 1,
    answered: cw ? num(row && row.answered, 0) : (scored ? 1 : 0),
    points: scored ? num(row.points, 0) : 0,
    maxPoints: num(item.pointsPossible, 0),
    graded: scored && !(row && row.pending),
    turnedIn: scored,
    excused: !!row && row.status === 'excused',
    due: !!due && !!today && due <= today,
    status: !row ? 'notTurnedIn' : scored && row.pending ? 'pending' : String(row.status || 'notTurnedIn'),
  };
}

/** Does an item count toward EC? Assignments worth points that are ticked "Counts toward extra credit" (on by default). */
export const ecEligible = (it) => !!it && Number(it.pointsPossible) > 0 && it.ecSkip !== true;

/** The EC items of a class: due date (undated last), then the items' own order. */
export function eligibleItems(items) {
  const list = (items || []).map((it, i) => ({ it, i })).filter((x) => ecEligible(x.it));
  return list.sort((a, b) => {
    const x = ymd(a.it.dueAt) || '9', y = ymd(b.it.dueAt) || '9';
    return x < y ? -1 : x > y ? 1 : a.i - b.i;
  }).map((x) => x.it);
}

/**
 * EC for one student.
 * @param ec normalizeEc() config (or raw)   @param items the class's items   @param rowOf itemId -> score row
 * @param student { excluded, override, adjust }   @param today 'YYYY-MM-DD'
 */
export function ecResult(ec, items, rowOf, student = {}, today = '') {
  const cfg = normalizeEc(ec);
  if (!cfg.enabled) return { enabled: false };
  const t = ymd(today) || '';
  const list = eligibleItems(items).map((it) => ecAssignment(it, rowOf(it.id) || null, t));
  const calc = calcEC(list, cfg);
  const perItem = list.map((a, i) => ({ itemId: a.itemId, title: a.title, graded: a.graded, status: a.status, completion: calc.perAssignment[i].completion,
    correct: calc.perAssignment[i].correct, q: calc.perAssignment[i].q, belowMin: calc.perAssignment[i].belowMin, qualifies: calc.perAssignment[i].qualifies }));
  const base = { enabled: true, version: 2, required: calc.total, threshold: cfg.minCompletion, max: cfg.max, qualifying: calc.turnedIn, eligibleCount: list.length, items: perItem,
    stillNeeded: Math.max(0, calc.total - calc.turnedIn), dueCount: calc.dueCount, parts: { ...calc.parts }, weights: { ...calc.weights }, gated: calc.gated, score: calc.score, step: cfg.step };
  if (student.excluded) return { ...base, excluded: true, manual: false, adjust: 0, earned: null, earnedDisplay: '—', unrounded: null, unroundedDisplay: '—', ec: null, exact: null, display: '—' };
  const ov = student.override;
  const manual = ov !== null && ov !== undefined && ov !== '' && Number.isFinite(Number(ov));
  const earned = manual ? r6(Number(ov)) : calc.earned;
  const adj = Number.isFinite(Number(student.adjust)) && student.adjust !== null && student.adjust !== '' ? Number(student.adjust) : 0;
  const total = r6(Math.max(0, earned + adj));
  const ecv = roundEc(total, cfg.step);
  return { ...base, excluded: false, manual, adjust: adj, earned, earnedDisplay: formatEc(earned), unrounded: total, unroundedDisplay: formatEc(total), ec: ecv, exact: toRat(ecv), display: formatEc(ecv) };
}

/** Course grade + EC, added once as percentage points. null when either is missing. */
export function finalWithEc(overallExact, ecRes) {
  if (!overallExact || !ecRes || !ecRes.enabled || !ecRes.exact) return null;
  const exact = ratAdd(toRat(overallExact), toRat(ecRes.exact.n !== undefined && typeof ecRes.exact.n === 'string' ? rat(BigInt(ecRes.exact.n), BigInt(ecRes.exact.d)) : ecRes.exact));
  return { exact, percent: Number(exact.n) / Number(exact.d), display: formatPercent(exact), letter: letterFor(exact) };
}

/** EC of one student from a staff merged record (sisGetClass / one class of sisGetStudent). */
export function ecForStudent(rec, email) {
  const ec = rec && rec.settings && rec.settings.ec;
  const rows = new Map();
  for (const s of (rec && rec.scores) || []) if (s.email === email) rows.set(s.itemId, s);
  const st = ((rec && rec.students) || []).find((s) => s.email === email);
  return ecResult(ec, (rec && rec.items) || [], (id) => rows.get(id), (st && st.ec) || {}, rec && (rec.today || rec.generatedAt));
}

/** Plain JSON copy of a result (no BigInt), the shape the backend sends. */
export function ecPlain(r) {
  if (!r || !r.enabled) return { enabled: false };
  const { exact, ...rest } = r;
  return { ...rest, exact: exact ? { n: String(exact.n), d: String(exact.d) } : null };
}

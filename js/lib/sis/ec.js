// ChemSIS extra credit (EC), formula v2 (docs/ec-formula-v2.md). Pure: no DOM, no storage, inputs never mutated.
// Mirrored line for line in apps-script/SisGrade.gs (sisEc*_): test/unit/backend-sis-ec.test.mjs runs both over every seeded student.
//
//   EC = max × ( wQ × Quality + wP × Participation + wE × Effort )        defaults wQ 50%, wP 20%, wE 30%
//
//   Quality        average over turned-in, graded EC assignments of
//                  qᵢ = ( wC × ramp(Completionᵢ) + (1 − wC) × ramp(Scoreᵢ) ) × (late ? lateFactor : 1)
//                  ramp: 0 below rampStart, 1 at rampFull or above, even in between (no cliff)
//   Participation  turned in ÷ EC assignments in the semester (excused left out)
//   Effort         pillars of factors (Getting help 40%, Practice 20%, Work habits 26.7%, Growth 13.3%). A factor that
//                  doesn't apply to the class is skipped, never scored 0. Built so far: A1 Tutoring attended.
//   Taper          from the 7th EC assignment due, Participation's weight shrinks by taperRate per assignment (to taperFloor);
//                  what it loses moves to Effort.
//   A part with no data (nothing graded yet, no factor applies) hands its weight to the others.
// Then the teacher's +/- adjustment, then rounding to `step`: a fraction of a step below roundUpFrom rounds down, from it up
// (step 1, roundUpFrom 0.8: 1.79 -> 1, 1.80 -> 2). Numbers are kept to 6 decimals (r6) so both sides round identically.
import { rat, ratAdd, toRat, formatPercent, letterFor } from './scale.js';
import { ymd } from './terms.js';

export const EC_PILLARS = Object.freeze({ help: ['tutoring'], practice: [], habits: [], growth: [] });
export const EC_DEFAULTS = Object.freeze({
  version: 2, enabled: false, max: 2,
  weights: Object.freeze({ quality: 0.5, participation: 0.2, effort: 0.3 }),
  completionWeight: 0.4, rampStart: 0.5, rampFull: 0.9, lateFactor: 0.75,
  taperFrom: 7, taperRate: 0.025, taperFloor: 0.05,
  pillars: Object.freeze({ help: 0.4, practice: 0.2, habits: 0.266667, growth: 0.133333 }),
  factors: Object.freeze({ tutoring: true }),
  tutoringTarget: 4,
  minParticipation: 0,
  step: 1, roundUpFrom: 0.8,
  onReports: true,
});
const EPS = 1e-9;

const num = (v, d) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : d; };
const inRange = (v, lo, hi, d) => { const n = num(v, NaN); return n >= lo && n <= hi ? n : d; };
export const r6 = (x) => Math.round(x * 1e6) / 1e6;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Settings as stored (`settings.ec`) -> a complete, safe v2 config. A v1 config keeps on/off, the cap and reports, and its
 *  threshold becomes the middle of the ramp (threshold − 20 to threshold + 20). */
export function normalizeEc(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const D = EC_DEFAULTS;
  const base = { enabled: r.enabled === true, max: inRange(r.max, 0.01, 10, D.max), onReports: r.onReports !== false };
  if (r.version !== 2) {
    const t = inRange(r.threshold, 0.01, 1, null);
    const start = t === null ? D.rampStart : Math.max(0, r6(t - 0.2));
    const full = t === null ? D.rampFull : Math.min(1, r6(t + 0.2));
    return { ...D, weights: { ...D.weights }, pillars: { ...D.pillars }, factors: { ...D.factors }, ...base, rampStart: start, rampFull: full > start ? full : D.rampFull };
  }
  const w = r.weights && typeof r.weights === 'object' ? r.weights : {};
  let weights = { quality: inRange(w.quality, 0, 1, D.weights.quality), participation: inRange(w.participation, 0, 1, D.weights.participation), effort: inRange(w.effort, 0, 1, D.weights.effort) };
  if (Math.abs(weights.quality + weights.participation + weights.effort - 1) > 0.001) weights = { ...D.weights };
  const p = r.pillars && typeof r.pillars === 'object' ? r.pillars : {};
  const pillars = {};
  for (const k of Object.keys(D.pillars)) pillars[k] = inRange(p[k], 0, 1, D.pillars[k]);
  const f = r.factors && typeof r.factors === 'object' ? r.factors : {};
  const factors = {};
  for (const k of Object.keys(D.factors)) factors[k] = f[k] !== false;
  const rampStart = inRange(r.rampStart, 0, 0.99, D.rampStart);
  const rampFull = inRange(r.rampFull, 0.01, 1, D.rampFull);
  const step = num(r.step, D.step);
  return {
    ...base, version: 2, weights, pillars, factors,
    completionWeight: inRange(r.completionWeight, 0, 1, D.completionWeight),
    rampStart, rampFull: rampFull > rampStart ? rampFull : D.rampFull,
    lateFactor: inRange(r.lateFactor, 0, 1, D.lateFactor),
    taperFrom: Math.floor(inRange(r.taperFrom, 1, 100, D.taperFrom)),
    taperRate: inRange(r.taperRate, 0, 1, D.taperRate),
    taperFloor: inRange(r.taperFloor, 0, 1, D.taperFloor),
    tutoringTarget: Math.floor(inRange(r.tutoringTarget, 1, 100, D.tutoringTarget)),
    minParticipation: inRange(r.minParticipation, 0, 1, D.minParticipation),
    step: step === 0 || (step >= 0.01 && step <= 10) ? step : D.step,
    roundUpFrom: inRange(r.roundUpFrom, 0.01, 1, D.roundUpFrom),
  };
}

/** 0 below start, 1 at full or above, even in between. */
export const ramp = (x, start, full) => (x === null ? null : clamp01((x - start) / (full - start)));

/** Round to a multiple of step: a fraction below upFrom rounds down, from upFrom up. step 0 = leave it. Never below 0. */
export function roundEc(x, step, upFrom) {
  if (!step) return r6(Math.max(0, x));
  const units = r6(Math.max(0, x) / step);
  const k = Math.floor(units + EPS);
  return r6((units - k >= upFrom - EPS ? k + 1 : k) * step);
}

/** Effort from the student's signals. -> { effort (0..1 or null), pillars: { key: value|null }, factors: { key: { value, applies, ... } } } */
export function effortOf(cfg, signals = {}) {
  const factors = {};
  // A1 Tutoring attended: sessions attended ÷ target, a late arrival counts 0.75. Applies when the class has tutoring.
  const t = signals.tutoring || {};
  const attended = num(t.present, 0) + 0.75 * num(t.late, 0);
  factors.tutoring = { applies: cfg.factors.tutoring !== false && signals.tutoringOffered === true, attended: r6(attended), target: cfg.tutoringTarget,
    value: r6(Math.min(1, attended / cfg.tutoringTarget)) };
  const pillars = {};
  let sum = 0, wsum = 0;
  for (const [k, keys] of Object.entries(EC_PILLARS)) {
    const vals = keys.filter((f) => factors[f] && factors[f].applies).map((f) => factors[f].value);
    pillars[k] = vals.length ? r6(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
    if (pillars[k] !== null && cfg.pillars[k] > 0) { sum += cfg.pillars[k] * pillars[k]; wsum += cfg.pillars[k]; }
  }
  return { effort: wsum > 0 ? r6(sum / wsum) : null, pillars, factors };
}

/**
 * The formula for one student.
 * @param assignments [{ items, answered, points, maxPoints, graded, turnedIn, excused, late, due }] every EC assignment of the semester
 * @param cfg normalizeEc() config   @param signals { tutoring: { present, late, absent }, tutoringOffered }
 */
export function calcEC(assignments, cfg, signals = {}) {
  const list = assignments || [];
  const per = list.map((a) => {
    const T = num(a.items, 0), M = num(a.maxPoints, 0);
    const A = Math.min(Math.max(num(a.answered, 0), 0), T);
    const P = Math.min(Math.max(num(a.points, 0), 0), M);
    const completion = T > 0 ? r6(A / T) : null;
    const correct = M > 0 ? r6(P / M) : null;
    let q = null;
    if (a.graded && completion !== null && correct !== null) {
      const base = cfg.completionWeight * ramp(completion, cfg.rampStart, cfg.rampFull) + (1 - cfg.completionWeight) * ramp(correct, cfg.rampStart, cfg.rampFull);
      q = r6(base * (a.late ? cfg.lateFactor : 1));
    }
    return { completion, correct, late: !!a.late, turnedIn: !!a.turnedIn, excused: !!a.excused, q, qualifies: !!a.turnedIn };
  });
  const counted = list.filter((a) => !a.excused);
  const turnedIn = counted.filter((a) => a.turnedIn).length;
  const dueCount = counted.filter((a) => a.due).length;
  const qs = per.filter((p) => !p.excused && p.q !== null).map((p) => p.q);
  const quality = qs.length ? r6(qs.reduce((a, b) => a + b, 0) / qs.length) : null;
  const participation = counted.length ? r6(turnedIn / counted.length) : null;
  const eff = effortOf(cfg, signals);
  // Taper: from the taperFrom-th assignment due, Participation hands weight to Effort.
  const w0 = cfg.weights;
  const wP = dueCount >= cfg.taperFrom ? Math.max(Math.min(cfg.taperFloor, w0.participation), r6(w0.participation - cfg.taperRate * (dueCount - cfg.taperFrom + 1))) : w0.participation;
  const weights = { quality: w0.quality, participation: r6(wP), effort: r6(w0.effort + (w0.participation - wP)) };
  const parts = { quality, participation, effort: eff.effort };
  let sum = 0, wsum = 0;
  for (const k of ['quality', 'participation', 'effort']) if (parts[k] !== null && weights[k] > 0) { sum += weights[k] * parts[k]; wsum += weights[k]; }
  let score = wsum > 0 ? r6(sum / wsum) : 0;
  const gated = cfg.minParticipation > 0 && participation !== null && participation < cfg.minParticipation - EPS;
  if (gated) score = 0;
  const earned = r6(Math.min(cfg.max, cfg.max * score));
  return { earned, score, parts, weights, gated, turnedIn, total: counted.length, dueCount, perAssignment: per, effort: eff };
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
    late: !!(row && row.late),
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
 * @param student { excluded, override, adjust }   @param signals see calcEC   @param today 'YYYY-MM-DD'
 */
export function ecResult(ec, items, rowOf, student = {}, signals = {}, today = '') {
  const cfg = normalizeEc(ec);
  if (!cfg.enabled) return { enabled: false };
  const t = ymd(today) || '';
  const list = eligibleItems(items).map((it) => ecAssignment(it, rowOf(it.id) || null, t));
  const calc = calcEC(list, cfg, signals);
  const perItem = list.map((a, i) => ({ itemId: a.itemId, title: a.title, graded: a.graded, status: a.status, completion: calc.perAssignment[i].completion,
    correct: calc.perAssignment[i].correct, late: calc.perAssignment[i].late, q: calc.perAssignment[i].q, qualifies: calc.perAssignment[i].qualifies }));
  const factors = {};
  for (const [k, v] of Object.entries(calc.effort.factors)) factors[k] = { ...v };
  const base = { enabled: true, version: 2, required: calc.total, threshold: cfg.rampFull, max: cfg.max, qualifying: calc.turnedIn, eligibleCount: list.length, items: perItem,
    stillNeeded: Math.max(0, calc.total - calc.turnedIn), dueCount: calc.dueCount, parts: { ...calc.parts }, weights: { ...calc.weights }, pillars: { ...calc.effort.pillars },
    factors, gated: calc.gated, score: calc.score, step: cfg.step, roundUpFrom: cfg.roundUpFrom };
  if (student.excluded) return { ...base, excluded: true, manual: false, adjust: 0, earned: null, earnedDisplay: '—', unrounded: null, unroundedDisplay: '—', ec: null, exact: null, display: '—' };
  const ov = student.override;
  const manual = ov !== null && ov !== undefined && ov !== '' && Number.isFinite(Number(ov));
  const earned = manual ? r6(Number(ov)) : calc.earned;
  const adj = Number.isFinite(Number(student.adjust)) && student.adjust !== null && student.adjust !== '' ? Number(student.adjust) : 0;
  const total = r6(Math.max(0, earned + adj));
  const ecv = roundEc(total, cfg.step, cfg.roundUpFrom);
  return { ...base, excluded: false, manual, adjust: adj, earned, earnedDisplay: formatEc(earned), unrounded: total, unroundedDisplay: formatEc(total), ec: ecv, exact: toRat(ecv), display: formatEc(ecv) };
}

/** Course grade + EC, added once as percentage points. null when either is missing. */
export function finalWithEc(overallExact, ecRes) {
  if (!overallExact || !ecRes || !ecRes.enabled || !ecRes.exact) return null;
  const exact = ratAdd(toRat(overallExact), toRat(ecRes.exact.n !== undefined && typeof ecRes.exact.n === 'string' ? rat(BigInt(ecRes.exact.n), BigInt(ecRes.exact.d)) : ecRes.exact));
  return { exact, percent: Number(exact.n) / Number(exact.d), display: formatPercent(exact), letter: letterFor(exact) };
}

/** The signals the formula reads for one student, from a staff merged record (sisGetClass). */
export function ecSignals(rec, email) {
  const t = (rec && rec.attendanceTotals && rec.attendanceTotals[email]) || {};
  return { tutoring: { present: num(t.present, 0), late: num(t.late, 0), absent: num(t.absent, 0) }, tutoringOffered: !!(rec && rec.tutoringOffered) };
}

/** EC of one student from a staff merged record (sisGetClass / one class of sisGetStudent). */
export function ecForStudent(rec, email) {
  const ec = rec && rec.settings && rec.settings.ec;
  const rows = new Map();
  for (const s of (rec && rec.scores) || []) if (s.email === email) rows.set(s.itemId, s);
  const st = ((rec && rec.students) || []).find((s) => s.email === email);
  return ecResult(ec, (rec && rec.items) || [], (id) => rows.get(id), (st && st.ec) || {}, ecSignals(rec, email), rec && (rec.today || rec.generatedAt));
}

/** Plain JSON copy of a result (no BigInt), the shape the backend sends. */
export function ecPlain(r) {
  if (!r || !r.enabled) return { enabled: false };
  const { exact, ...rest } = r;
  return { ...rest, exact: exact ? { n: String(exact.n), d: String(exact.d) } : null };
}

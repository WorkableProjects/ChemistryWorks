// ChemSIS effort-based extra credit (EC). Pure: no DOM, no storage, inputs never mutated. Mirrored in apps-script/SisGrade.gs
// (sisCalcEc_, sisEcAssignments_, sisEcResult_): test/unit/backend-sis-ec-parity.test.mjs runs both over every seeded student.
//
//   EC = MIN( max , max × (1 ÷ R) × Σᵢ₌₁ᴿ [ (Aᵢ ÷ Tᵢ ≥ threshold) × (Pᵢ ÷ Mᵢ ≥ threshold) ] )
//
// Every assignment worth points counts automatically, unless the teacher unchecks "Counts toward extra credit" when editing it
// (item.ecSkip). For each of the first R of them, by due date: did the student finish at least `threshold` of it (Completion %) AND earn at least
// `threshold` of the points (Correct %)? Each yes-and-yes is worth max ÷ R percentage points. Defaults: R 8, threshold 0.70, max 2.0.
// The total (formula or manual amount, plus the teacher's +/- adjustment) is rounded DOWN to `step` (default 0.5: 0, 0.5, 1.0, 1.5, 2.0),
// so 0 to 0.49 counts as 0. Everything else keeps full precision (exact rationals); formatEc rounds to 2 decimals for display only.
import { rat, ratAdd, toRat, formatPercent, letterFor } from './scale.js';
import { ymd } from './terms.js';

export const EC_DEFAULTS = Object.freeze({ enabled: false, required: 8, threshold: 0.7, max: 2, step: 0.5, onReports: true });
const EPS = 1e-9; // a ratio that is exactly the threshold (7 of 10 at 0.70) qualifies; 69.9% does not

const num = (v, d) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : d; };

/** Settings as stored (`settings.ec`) -> a complete, safe config. Unknown or out-of-range values fall back to the defaults. */
export function normalizeEc(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const required = Math.floor(num(r.required, EC_DEFAULTS.required));
  const threshold = num(r.threshold, EC_DEFAULTS.threshold);
  const max = num(r.max, EC_DEFAULTS.max);
  const step = num(r.step, EC_DEFAULTS.step);
  return {
    enabled: r.enabled === true,
    required: required >= 1 && required <= 50 ? required : EC_DEFAULTS.required,
    threshold: threshold > 0 && threshold <= 1 ? threshold : EC_DEFAULTS.threshold,
    max: max > 0 && max <= 10 ? max : EC_DEFAULTS.max,
    step: step === 0 || (step >= 0.01 && step <= 10) ? step : EC_DEFAULTS.step, // 0 = no rounding
    onReports: r.onReports !== false,
  };
}

/** Round a non-negative rational DOWN to a multiple of `step` (0 = leave it). Exact: floor(x / step) × step. */
export function floorToStep(x, step) {
  if (!step) return x;
  const s = toRat(step);
  const k = (x.n * s.d) / (x.d * s.n); // BigInt division truncates; x is never negative
  return rat(k * s.n, s.d);
}

/** The EC points as an exact rational: min(max, max × qualifying ÷ R). */
function ecExact(qualifying, required, max) {
  const m = toRat(max);
  const v = rat(m.n * BigInt(qualifying), m.d * BigInt(required));
  return v.n * m.d > m.n * v.d ? m : v;
}

/**
 * @param assignments [{ items: Tᵢ, answered: Aᵢ, points: Pᵢ, maxPoints: Mᵢ, graded }] in order; only the first `required` count.
 * @returns {{ ec, exact, qualifying, required, perAssignment: [{ completion, correct, qualifies }] }}
 */
export function calcEC(assignments, opts = {}) {
  const required = Math.max(1, Math.floor(num(opts.required, EC_DEFAULTS.required)));
  const threshold = num(opts.threshold, EC_DEFAULTS.threshold);
  const max = num(opts.max, EC_DEFAULTS.max);
  let qualifying = 0;
  const perAssignment = (assignments || []).slice(0, required).map((a) => {
    const T = num(a && a.items, 0), M = num(a && a.maxPoints, 0);
    const A = Math.min(Math.max(num(a && a.answered, 0), 0), T); // clamp: answered can't exceed the items
    const P = Math.min(Math.max(num(a && a.points, 0), 0), M); // clamp: overrides and bonus points can't inflate it
    const completion = T > 0 ? A / T : null;
    const correct = M > 0 ? P / M : null;
    const qualifies = !!(a && a.graded) && completion !== null && correct !== null && completion >= threshold - EPS && correct >= threshold - EPS;
    if (qualifies) qualifying++;
    return { completion, correct, qualifies };
  });
  const exact = ecExact(qualifying, required, max);
  return { ec: Number(exact.n) / Number(exact.d), exact, qualifying, required, perAssignment };
}

/** EC points for display: rounded half up to 2 decimals, with a % sign ("1.50%"); an em dash for none. */
export function formatEc(x) {
  if (x === null || x === undefined) return '—';
  const r = toRat(x);
  const h = (r.n * 200n + r.d) / (2n * r.d); // round half up, in hundredths (EC is never negative)
  return `${h / 100n}.${String(h % 100n).padStart(2, '0')}%`;
}

/**
 * One EC assignment from an item and the student's effective score row (contract "Score row and status").
 * Linked ChemistryWorks items: Tᵢ = questions on the student's test, Aᵢ = questions answered. Manual items: one item, answered when scored.
 * A score still waiting for teacher grading (`pending`) or not scored (missing, excused, not turned in, held back) is not graded.
 */
export function ecAssignment(item, row) {
  const scored = !!row && row.status === 'scored';
  const cw = item.source === 'cw';
  return {
    itemId: item.id, title: item.title,
    items: cw ? num(row && row.questionCount, 0) : 1,
    answered: cw ? num(row && row.answered, 0) : (scored ? 1 : 0),
    points: scored ? num(row.points, 0) : 0,
    maxPoints: num(item.pointsPossible, 0),
    graded: scored && !(row && row.pending),
    status: !row ? 'notTurnedIn' : scored && row.pending ? 'pending' : String(row.status || 'notTurnedIn'),
  };
}

/** Does an item count toward EC? Every assignment worth points does, unless the teacher unchecked it (ecSkip). */
export const ecEligible = (it) => !!it && Number(it.pointsPossible) > 0 && it.ecSkip !== true;

/** The EC items of a class in the order EC reads them: due date (undated last), then the items' own order. */
export function eligibleItems(items) {
  const list = (items || []).map((it, i) => ({ it, i })).filter((x) => ecEligible(x.it));
  return list.sort((a, b) => {
    const x = ymd(a.it.dueAt) || '9', y = ymd(b.it.dueAt) || '9';
    return x < y ? -1 : x > y ? 1 : a.i - b.i;
  }).map((x) => x.it);
}

/**
 * EC for one student.
 * @param ec       normalizeEc() config
 * @param items    the class's items (active term)
 * @param rowOf    itemId -> the student's score row
 * @param student  { excluded, override } (override: number or null; a manual teacher value that wins over the formula)
 * @returns { enabled, excluded, manual, ec, exact, display, qualifying, required, threshold, max, stillNeeded, items: [...] }
 */
export function ecResult(ec, items, rowOf, student = {}) {
  const cfg = normalizeEc(ec);
  if (!cfg.enabled) return { enabled: false };
  const list = eligibleItems(items).map((it) => ecAssignment(it, rowOf(it.id) || null));
  const calc = calcEC(list, cfg);
  const perItem = list.slice(0, cfg.required).map((a, i) => ({ itemId: a.itemId, title: a.title, graded: a.graded, status: a.status, ...calc.perAssignment[i] }));
  const base = { enabled: true, required: cfg.required, threshold: cfg.threshold, max: cfg.max, qualifying: calc.qualifying, eligibleCount: list.length, items: perItem,
    stillNeeded: Math.max(0, cfg.required - calc.qualifying) };
  if (student.excluded) return { ...base, step: cfg.step, excluded: true, manual: false, adjust: 0, earned: null, earnedDisplay: '—', unrounded: null, unroundedDisplay: '—', ec: null, exact: null, display: '—' };
  const ov = student.override;
  const manual = ov !== null && ov !== undefined && ov !== '' && Number.isFinite(Number(ov));
  const earned = manual ? toRat(Number(ov)) : calc.exact;
  // The teacher's +/- adjustment is added on top of what was earned (formula or manual), never below 0 and not capped.
  const adj = Number.isFinite(Number(student.adjust)) ? Number(student.adjust) : 0;
  let total = earned;
  if (adj !== 0) { const sum = ratAdd(earned, toRat(adj)); total = sum.n < 0n ? rat(0n) : sum; }
  const exact = floorToStep(total, cfg.step); // the total counts in whole steps only (0.5: 0.49 -> 0, 1.75 -> 1.5)
  return { ...base, step: cfg.step, excluded: false, manual, adjust: adj, earned: Number(earned.n) / Number(earned.d), earnedDisplay: formatEc(earned),
    unrounded: Number(total.n) / Number(total.d), unroundedDisplay: formatEc(total), ec: Number(exact.n) / Number(exact.d), exact, display: formatEc(exact) };
}

/** Course grade + EC, added once as percentage points. null when either is missing. */
export function finalWithEc(overallExact, ecRes) {
  if (!overallExact || !ecRes || !ecRes.enabled || !ecRes.exact) return null;
  const exact = ratAdd(toRat(overallExact), ecRes.exact);
  return { exact, percent: Number(exact.n) / Number(exact.d), display: formatPercent(exact), letter: letterFor(exact) };
}

/** EC of one student from a staff merged record (sisGetClass / one class of sisGetStudent). */
export function ecForStudent(rec, email) {
  const ec = rec && rec.settings && rec.settings.ec;
  const rows = new Map();
  for (const s of (rec && rec.scores) || []) if (s.email === email) rows.set(s.itemId, s);
  const st = ((rec && rec.students) || []).find((s) => s.email === email);
  return ecResult(ec, (rec && rec.items) || [], (id) => rows.get(id), (st && st.ec) || {});
}

/** Plain JSON copy of a result (no BigInt), the shape the backend sends. */
export function ecPlain(r) {
  if (!r || !r.enabled) return { enabled: false };
  const { exact, ...rest } = r;
  return { ...rest, exact: exact ? { n: String(exact.n), d: String(exact.d) } : null };
}

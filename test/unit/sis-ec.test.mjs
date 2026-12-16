// Extra credit formula v2 (js/lib/sis/ec.js, docs/ec-formula-v2.md): Quality, Participation, Effort, the taper, rounding,
// exclusion, the manual override and the +/- adjustment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcEC, formatEc, ecResult, finalWithEc, normalizeEc, eligibleItems, ecForStudent, roundEc, ramp, effortOf, EC_DEFAULTS } from '../../js/lib/sis/ec.js';
import { rat } from '../../js/lib/sis/scale.js';

const CFG = normalizeEc({ ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true });
const A = (o = {}) => ({ items: 10, answered: 10, points: 10, maxPoints: 10, graded: true, turnedIn: true, due: true, ...o });
const MISSING = { items: 10, answered: 0, points: 0, maxPoints: 10, graded: false, turnedIn: false, due: true };
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-5, `${msg}: ${a} vs ${b}`);

test('defaults: Quality 50, Participation 20, Effort 30; ramp 50 to 90; whole points, up from .80', () => {
  assert.deepEqual(CFG.weights, { quality: 0.5, participation: 0.2, effort: 0.3 });
  assert.equal(CFG.rampStart, 0.5); assert.equal(CFG.rampFull, 0.9); assert.equal(CFG.step, 1); assert.equal(CFG.roundUpFrom, 0.8);
});

test('ramp: no cliff', () => {
  assert.equal(ramp(0.49, 0.5, 0.9), 0); close(ramp(0.7, 0.5, 0.9), 0.5, '70%'); close(ramp(0.8, 0.5, 0.9), 0.75, '80%'); assert.equal(ramp(0.95, 0.5, 0.9), 1);
});

test('rounding: below .80 of a step rounds down, from .80 up', () => {
  assert.deepEqual([0, 0.79, 0.8, 1.42, 1.79, 1.8, 2].map((x) => roundEc(x, 1, 0.8)), [0, 0, 1, 1, 1, 2, 2]);
  assert.equal(roundEc(1.37, 0, 0.8), 1.37, 'step 0 leaves it');
  assert.equal(roundEc(-1, 1, 0.8), 0, 'never below 0');
});

test('the worked example: Quality 0.746, Participation 0.75, tutoring 3 of 4, taper at 8 due', () => {
  const list = [A({ points: 9.2 }), A({ points: 8 }), A({ answered: 9, points: 7, late: true }), A({ answered: 6, points: 5.5 }), A({ points: 9.5 }), A({ points: 8.5 }), MISSING, MISSING];
  const r = calcEC(list, CFG, { tutoring: { present: 3 }, tutoringOffered: true });
  close(r.parts.quality, 0.745833, 'quality'); assert.equal(r.parts.participation, 0.75); assert.equal(r.parts.effort, 0.75);
  assert.deepEqual(r.weights, { quality: 0.5, participation: 0.15, effort: 0.35 }, '8 due: Participation down 2 × 2.5 points, Effort up');
  close(r.earned, 1.495832, 'earned');
  assert.equal(r.turnedIn, 6); assert.equal(r.total, 8);
});

test('taper: full weight up to 6 due, shrinks from the 7th, never below the floor', () => {
  const w = (due) => calcEC(Array.from({ length: 20 }, (_, i) => A({ due: i < due })), CFG).weights.participation;
  assert.equal(w(6), 0.2); assert.equal(w(7), 0.175); assert.equal(w(10), 0.1); assert.equal(w(20), 0.05);
});

test('late work: Quality × 0.75', () => {
  assert.equal(calcEC([A({ late: true })], CFG).perAssignment[0].q, 0.75);
});

test('missing work counts in Participation only; excused leaves both', () => {
  const r = calcEC([A(), MISSING, { ...MISSING, excused: true }], CFG);
  assert.equal(r.parts.quality, 1); assert.equal(r.parts.participation, 0.5); assert.equal(r.total, 2);
});

test('pending (needs grading) counts as turned in but waits for Quality', () => {
  const r = calcEC([A({ graded: false })], CFG);
  assert.equal(r.parts.participation, 1); assert.equal(r.parts.quality, null);
});

test('a part with no data hands its weight to the others; no tutoring in the class -> Effort skipped, not 0', () => {
  const r = calcEC([A(), A()], CFG, { tutoring: { present: 0 }, tutoringOffered: false });
  assert.equal(r.parts.effort, null); assert.equal(r.earned, 2, 'perfect work earns the cap without Effort');
  const z = calcEC([A(), A()], CFG, { tutoring: { present: 0 }, tutoringOffered: true });
  assert.equal(z.parts.effort, 0); close(z.earned, 2 * 0.7, 'tutoring offered but none attended');
});

test('tutoring: late counts 0.75, capped at the target', () => {
  assert.equal(effortOf(CFG, { tutoring: { present: 1, late: 2 }, tutoringOffered: true }).factors.tutoring.value, 0.625);
  assert.equal(effortOf(CFG, { tutoring: { present: 9 }, tutoringOffered: true }).factors.tutoring.value, 1);
});

test('minimum participation gate', () => {
  const r = calcEC([A(), MISSING, MISSING], { ...CFG, minParticipation: 0.5 });
  assert.equal(r.gated, true); assert.equal(r.earned, 0);
});

test('normalizeEc: a v1 config migrates (threshold becomes the middle of the ramp); bad v2 values fall back', () => {
  const m = normalizeEc({ enabled: true, required: 8, threshold: 0.7, max: 1.5, step: 0.5 });
  assert.equal(m.version, 2); assert.equal(m.enabled, true); assert.equal(m.max, 1.5); assert.equal(m.rampStart, 0.5); assert.equal(m.rampFull, 0.9); assert.equal(m.step, 1);
  const b = normalizeEc({ version: 2, enabled: true, weights: { quality: 0.9, participation: 0.9, effort: 0.9 }, rampStart: 0.95, rampFull: 0.5, step: -1 });
  assert.deepEqual(b.weights, EC_DEFAULTS.weights); assert.equal(b.rampFull, 0.9); assert.equal(b.step, 1);
  assert.equal(normalizeEc(null).enabled, false);
});

const items = [
  { id: 'i3', title: 'Three', source: 'manual', pointsPossible: 10, dueAt: '2026-10-03' },
  { id: 'i1', title: 'One', source: 'cw', pointsPossible: 10, dueAt: '2026-10-01' },
  { id: 'i2', title: 'Two', source: 'cw', pointsPossible: 10, dueAt: '' },
  { id: 'i4', title: 'Unticked', source: 'manual', pointsPossible: 10, dueAt: '2026-09-01', ecSkip: true },
  { id: 'i5', title: 'Worth 0 points', source: 'manual', pointsPossible: 0, dueAt: '2026-09-02' },
];
const rows = {
  i1: { status: 'scored', points: 8, questionCount: 10, answered: 9 },
  i2: { status: 'scored', points: 9, questionCount: 10, answered: 10, pending: true },
  i3: { status: 'scored', points: 7, late: true },
};
const cfg = { ...CFG, step: 0 }; // step 0: these check the formula itself, unrounded

test('only ticked assignments worth points count, read by due date (undated last); the whole semester is the denominator', () => {
  assert.deepEqual(eligibleItems(items).map((i) => i.id), ['i1', 'i3', 'i2']);
  const r = ecResult(cfg, items, (id) => rows[id], {}, {}, '2026-10-02');
  assert.equal(r.required, 3); assert.equal(r.qualifying, 3); assert.equal(r.stillNeeded, 0); assert.equal(r.dueCount, 1);
  assert.deepEqual(r.items.map((i) => i.itemId), ['i1', 'i3', 'i2']);
});

test('EC off -> { enabled: false }', () => assert.deepEqual(ecResult({ ...cfg, enabled: false }, items, (id) => rows[id]), { enabled: false }));

test('excluded student -> blank, not an error', () => {
  const r = ecResult(cfg, items, (id) => rows[id], { excluded: true });
  assert.equal(r.excluded, true); assert.equal(r.ec, null); assert.equal(r.display, '—'); assert.equal(finalWithEc(rat(80n), r), null);
});

test('manual override wins, the adjustment goes on top, then rounding', () => {
  const R = (st) => ecResult(CFG, items, (id) => rows[id], st);
  assert.equal(R({ override: 1.75 }).display, '1.00%', '1.75 rounds down (.75 < .80)');
  assert.equal(R({ override: 1.8 }).display, '2.00%');
  assert.equal(R({ override: 1, adjust: 0.85 }).display, '2.00%');
  assert.equal(R({ adjust: -5 }).ec, 0);
  assert.equal(R({ override: 1.25 }).manual, true);
});

test('final grade: 88.41 + 1 = 89.41, 88.67 + 2 = 90.67', () => {
  assert.equal(finalWithEc(rat(8841n, 100n), ecResult(CFG, items, (id) => rows[id], { override: 0.5, adjust: 0.5 })).display, '89.41%');
  assert.equal(finalWithEc(rat(8867n, 100n), ecResult(CFG, items, (id) => rows[id], { override: 2 })).display, '90.67%');
  assert.equal(formatEc(null), '—');
});

test('ecForStudent reads a staff merged record, including tutoring totals and the record date', () => {
  const rec = { settings: { ec: cfg }, items, today: '2026-10-05', tutoringOffered: true, attendanceTotals: { 'a@x': { present: 2, late: 0, absent: 1 } },
    students: [{ email: 'a@x', ec: { excluded: false, override: null } }], scores: Object.entries(rows).map(([itemId, r]) => ({ itemId, email: 'a@x', ...r })) };
  const r = ecForStudent(rec, 'a@x');
  assert.equal(r.qualifying, 3); assert.equal(r.factors.tutoring.value, 0.5); assert.equal(r.dueCount, 2);
  assert.deepEqual(ecForStudent({ settings: {} }, 'a@x'), { enabled: false });
});

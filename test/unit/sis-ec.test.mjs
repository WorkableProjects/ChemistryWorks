// Extra credit formula v2 (js/lib/sis/ec.js, docs/ec-formula-v2.md): Quality 70, Participation 30, the completion minimum, rounding,
// exclusion, the manual override and the +/- adjustment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcEC, formatEc, ecResult, finalWithEc, normalizeEc, eligibleItems, ecForStudent, roundEc, ramp, EC_DEFAULTS } from '../../js/lib/sis/ec.js';
import { rat } from '../../js/lib/sis/scale.js';

const CFG = normalizeEc({ ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true });
const A = (o = {}) => ({ items: 10, answered: 10, points: 10, maxPoints: 10, graded: true, turnedIn: true, due: true, ...o });
const MISSING = { items: 10, answered: 0, points: 0, maxPoints: 10, graded: false, turnedIn: false, due: true };
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-5, `${msg}: ${a} vs ${b}`);

test('defaults: Quality 70, Participation 30; completion 30 / score 70; 0 below 70% complete; nearest 0.5', () => {
  assert.deepEqual(CFG.weights, { quality: 0.7, participation: 0.3 });
  assert.equal(CFG.completionWeight, 0.3); assert.equal(CFG.minCompletion, 0.7); assert.equal(CFG.step, 0.5);
});

test('ramp: no cliff', () => {
  assert.equal(ramp(0.49, 0.5, 0.9), 0); close(ramp(0.7, 0.5, 0.9), 0.5, '70%'); close(ramp(0.8, 0.5, 0.9), 0.75, '80%'); assert.equal(ramp(0.95, 0.5, 0.9), 1);
});

test('rounding: normal rounding to the nearest 0.5', () => {
  assert.deepEqual([0, 0.24, 0.25, 0.74, 0.75, 1.24, 1.25, 1.49, 1.75, 2].map((x) => roundEc(x, 0.5)), [0, 0, 0.5, 0.5, 1, 1, 1.5, 1.5, 2, 2]);
  assert.equal(roundEc(1.37, 0), 1.37, 'step 0 leaves it');
  assert.equal(roundEc(-1, 0.5), 0, 'never below 0');
});

test('assignment Quality: 30% completion credit + 70% score credit', () => {
  const r = calcEC([A({ points: 8 })], CFG); // completion 100% -> 1, score 80% -> 0.75
  close(r.perAssignment[0].q, 0.3 + 0.7 * 0.75, 'q');
});

test('under 70% complete counts as 0 for that assignment, but is one entry in the average (never wipes out Quality)', () => {
  const r = calcEC([A(), A({ answered: 6, points: 6 })], CFG);
  assert.equal(r.perAssignment[1].q, 0); assert.equal(r.perAssignment[1].belowMin, true);
  assert.equal(r.parts.quality, 0.5, '(1 + 0) / 2');
  close(r.earned, 2 * (0.7 * 0.5 + 0.3 * 1), 'still earns from the rest');
});

test('the parts are added by weight, not multiplied: 0% Quality still earns Participation', () => {
  const r = calcEC([A({ answered: 2, points: 1 })], CFG);
  assert.equal(r.parts.quality, 0); assert.equal(r.parts.participation, 1);
  close(r.earned, 2 * 0.3, 'participation only');
});

test('no late factor: a late assignment counts like any other', () => {
  assert.equal(calcEC([A({ late: true })], CFG).perAssignment[0].q, 1);
});

test('worked example: 8 EC assignments, 6 turned in', () => {
  const M = MISSING;
  const list = [A({ points: 9.2 }), A({ points: 8 }), A({ answered: 9, points: 7 }), A({ answered: 6, points: 5.5 }), A({ points: 9.5 }), A({ points: 8.5 }), M, M];
  const r = calcEC(list, CFG);
  // q: 1, 0.825, 0.65, 0 (60% complete), 1, 0.9125 -> average 0.73125
  close(r.parts.quality, 0.73125, 'quality'); assert.equal(r.parts.participation, 0.75);
  close(r.earned, 2 * (0.7 * 0.73125 + 0.3 * 0.75), 'earned'); // 1.47375
  assert.equal(roundEc(r.earned, 0.5), 1.5);
});

test('missing work counts in Participation only; excused leaves both', () => {
  const r = calcEC([A(), MISSING, { ...MISSING, excused: true }], CFG);
  assert.equal(r.parts.quality, 1); assert.equal(r.parts.participation, 0.5); assert.equal(r.total, 2);
});

test('pending (needs grading) counts as turned in but waits for Quality; with no Quality yet, Participation carries it', () => {
  const r = calcEC([A({ graded: false })], CFG);
  assert.equal(r.parts.participation, 1); assert.equal(r.parts.quality, null); assert.equal(r.earned, 2);
});

test('minimum participation gate', () => {
  const r = calcEC([A(), MISSING, MISSING], { ...CFG, minParticipation: 0.5 });
  assert.equal(r.gated, true); assert.equal(r.earned, 0);
});

test('every weight and threshold is a setting', () => {
  const c = normalizeEc({ version: 2, enabled: true, weights: { quality: 0.6, participation: 0.4 }, completionWeight: 0.5, minCompletion: 0.5, rampStart: 0.4, rampFull: 0.8, step: 0.25, max: 3 });
  assert.deepEqual(c.weights, { quality: 0.6, participation: 0.4 }); assert.equal(c.completionWeight, 0.5); assert.equal(c.minCompletion, 0.5);
  assert.equal(c.rampStart, 0.4); assert.equal(c.rampFull, 0.8); assert.equal(c.step, 0.25); assert.equal(c.max, 3);
});

test('normalizeEc: a v1 config migrates; bad values fall back', () => {
  const m = normalizeEc({ enabled: true, required: 8, threshold: 0.7, max: 1.5, step: 0.5 });
  assert.equal(m.version, 2); assert.equal(m.enabled, true); assert.equal(m.max, 1.5); assert.equal(m.rampStart, 0.5); assert.equal(m.rampFull, 0.9); assert.equal(m.step, 0.5);
  const b = normalizeEc({ version: 2, enabled: true, weights: { quality: 0.9, participation: 0.9 }, rampStart: 0.95, rampFull: 0.5, step: -1 });
  assert.deepEqual(b.weights, EC_DEFAULTS.weights); assert.equal(b.rampFull, 0.9); assert.equal(b.step, 0.5);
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
  const r = ecResult(cfg, items, (id) => rows[id], {}, '2026-10-02');
  assert.equal(r.required, 3); assert.equal(r.qualifying, 3); assert.equal(r.stillNeeded, 0); assert.equal(r.dueCount, 1);
  assert.deepEqual(r.items.map((i) => i.itemId), ['i1', 'i3', 'i2']);
});

test('EC off -> { enabled: false }', () => assert.deepEqual(ecResult({ ...cfg, enabled: false }, items, (id) => rows[id]), { enabled: false }));

test('excluded student -> blank, not an error', () => {
  const r = ecResult(cfg, items, (id) => rows[id], { excluded: true });
  assert.equal(r.excluded, true); assert.equal(r.ec, null); assert.equal(r.display, '—'); assert.equal(finalWithEc(rat(80n), r), null);
});

test('manual override wins, the adjustment goes on top, then rounding to the nearest 0.5', () => {
  const R = (st) => ecResult(CFG, items, (id) => rows[id], st);
  assert.equal(R({ override: 1.2 }).display, '1.00%');
  assert.equal(R({ override: 1.25 }).display, '1.50%');
  assert.equal(R({ override: 1, adjust: 0.8 }).display, '2.00%');
  assert.equal(R({ adjust: -5 }).ec, 0);
  assert.equal(R({ override: 1.25 }).manual, true);
});

test('final grade: 88.41 + 1 = 89.41, 88.67 + 2 = 90.67', () => {
  assert.equal(finalWithEc(rat(8841n, 100n), ecResult(CFG, items, (id) => rows[id], { override: 0.5, adjust: 0.5 })).display, '89.41%');
  assert.equal(finalWithEc(rat(8867n, 100n), ecResult(CFG, items, (id) => rows[id], { override: 2 })).display, '90.67%');
  assert.equal(formatEc(null), '—');
});

test('ecForStudent reads a staff merged record and its date', () => {
  const rec = { settings: { ec: cfg }, items, today: '2026-10-05',
    students: [{ email: 'a@x', ec: { excluded: false, override: null } }], scores: Object.entries(rows).map(([itemId, r]) => ({ itemId, email: 'a@x', ...r })) };
  const r = ecForStudent(rec, 'a@x');
  assert.equal(r.qualifying, 3); assert.equal(r.dueCount, 2);
  assert.deepEqual(ecForStudent({ settings: {} }, 'a@x'), { enabled: false });
});

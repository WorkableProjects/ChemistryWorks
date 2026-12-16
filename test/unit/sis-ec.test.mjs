// Effort-based extra credit (js/lib/sis/ec.js): the formula, its edge cases, exclusion and the manual override.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcEC, formatEc, ecResult, finalWithEc, normalizeEc, eligibleItems, ecForStudent, floorToStep } from '../../js/lib/sis/ec.js';
import { rat } from '../../js/lib/sis/scale.js';

const OPTS = { required: 8, threshold: 0.7, max: 2.0 };
const good = { items: 10, answered: 10, points: 10, maxPoints: 10, graded: true };
const bad = { items: 10, answered: 2, points: 1, maxPoints: 10, graded: true };
const n = (k, a, b = bad) => [...Array(k).fill(a), ...Array(8 - k).fill(b)];

test('8 of 8 qualify -> 2.0', () => { const r = calcEC(n(8, good), OPTS); assert.equal(r.ec, 2); assert.equal(r.qualifying, 8); });
test('6 of 8 -> 1.5', () => { const r = calcEC(n(6, good), OPTS); assert.equal(r.ec, 1.5); assert.equal(formatEc(r.exact), '1.50%'); });
test('0 of 8 -> 0', () => assert.equal(calcEC(n(0, good), OPTS).ec, 0));
test('each qualifying assignment is worth max / R', () => assert.equal(calcEC(n(1, good), OPTS).ec, 0.25));

test('90% complete / 60% correct -> 0', () => {
  const r = calcEC([{ items: 10, answered: 9, points: 6, maxPoints: 10, graded: true }], OPTS);
  assert.equal(r.ec, 0); assert.equal(r.perAssignment[0].qualifies, false);
});
test('50% complete / 95% correct -> 0', () => {
  assert.equal(calcEC([{ items: 10, answered: 5, points: 9.5, maxPoints: 10, graded: true }], OPTS).ec, 0);
});
test('exactly 70% / 70% qualifies (boundary)', () => {
  const r = calcEC([{ items: 10, answered: 7, points: 7, maxPoints: 10, graded: true }, { items: 20, answered: 14, points: 14, maxPoints: 20, graded: true },
    { items: 30, answered: 21, points: 0.7 * 30, maxPoints: 30, graded: true }], OPTS);
  assert.deepEqual(r.perAssignment.map((p) => p.qualifies), [true, true, true]);
});
test('69.9% does not qualify', () => {
  assert.equal(calcEC([{ items: 1000, answered: 699, points: 10, maxPoints: 10, graded: true }], OPTS).qualifying, 0);
  assert.equal(calcEC([{ items: 10, answered: 10, points: 69.9, maxPoints: 100, graded: true }], OPTS).qualifying, 0);
});
test('T = 0 and M = 0: no crash, no qualify', () => {
  const r = calcEC([{ items: 0, answered: 0, points: 0, maxPoints: 10, graded: true }, { items: 10, answered: 10, points: 5, maxPoints: 0, graded: true }, {}, null], OPTS);
  assert.equal(r.qualifying, 0); assert.equal(r.ec, 0);
  assert.equal(r.perAssignment[0].completion, null); assert.equal(r.perAssignment[1].correct, null);
});
test('ungraded (pending, missing) does not qualify', () => {
  assert.equal(calcEC([{ ...good, graded: false }], OPTS).qualifying, 0);
});
test('points and answered are clamped, so bonus points cannot inflate qualification', () => {
  const r = calcEC([{ items: 10, answered: 15, points: 25, maxPoints: 10, graded: true }], OPTS);
  assert.equal(r.perAssignment[0].completion, 1); assert.equal(r.perAssignment[0].correct, 1);
});
test('10 EC-eligible assignments, R = 8 -> only the first 8 count, still capped at 2.0', () => {
  assert.equal(calcEC(Array(10).fill(good), OPTS).ec, 2);
  assert.equal(calcEC(Array(10).fill(good), OPTS).perAssignment.length, 8);
  assert.equal(calcEC([bad, bad, ...Array(8).fill(good)], OPTS).ec, 1.5); // extras past R are ignored
  assert.equal(calcEC(Array(10).fill(good), { ...OPTS, max: 2, required: 4 }).ec, 2);
});
test('full precision internally, 2 decimals for display', () => {
  const r = calcEC([good, bad, bad], { required: 3, threshold: 0.7, max: 2 });
  assert.deepEqual(r.exact, rat(2n, 3n));
  assert.equal(formatEc(r.exact), '0.67%');
  assert.equal(formatEc(null), '—');
});

test('normalizeEc fills defaults and rejects bad values', () => {
  assert.deepEqual(normalizeEc(null), { enabled: false, required: 8, threshold: 0.7, max: 2, step: 0.5, onReports: true });
  const c = normalizeEc({ enabled: true, required: 0, threshold: 5, max: -1, step: -1, onReports: false });
  assert.deepEqual(c, { enabled: true, required: 8, threshold: 0.7, max: 2, step: 0.5, onReports: false });
  assert.equal(normalizeEc({ step: 0 }).step, 0, '0 turns rounding off');
  assert.equal(normalizeEc({ step: 0.25 }).step, 0.25);
});

const items = [
  { id: 'i3', title: 'Three', source: 'manual', pointsPossible: 10, dueAt: '2026-10-03T23:59:00-07:00' },
  { id: 'i1', title: 'One', source: 'cw', pointsPossible: 10, dueAt: '2026-10-01T23:59:00-07:00' },
  { id: 'i2', title: 'Two', source: 'cw', pointsPossible: 10, dueAt: '' },
  { id: 'i4', title: 'Unchecked by the teacher', source: 'manual', pointsPossible: 10, dueAt: '2026-09-01', ecSkip: true },
  { id: 'i5', title: 'Worth 0 points', source: 'manual', pointsPossible: 0, dueAt: '2026-09-02' },
];
const rows = {
  i1: { status: 'scored', points: 8, questionCount: 10, answered: 9 },
  i2: { status: 'scored', points: 9, questionCount: 10, answered: 10, pending: true },
  i3: { status: 'scored', points: 7 },
};
const cfg = { enabled: true, required: 3, threshold: 0.7, max: 2, step: 0 }; // step 0: these tests check the formula itself, unrounded

test('every assignment worth points counts unless unchecked; read by due date (undated last); manual items count as one item', () => {
  assert.deepEqual(eligibleItems(items).map((i) => i.id), ['i1', 'i3', 'i2']);
  const r = ecResult(cfg, items, (id) => rows[id]);
  assert.deepEqual(r.items.map((i) => [i.itemId, i.qualifies]), [['i1', true], ['i3', true], ['i2', false]]); // i2 still waiting for grading
  assert.equal(r.qualifying, 2); assert.equal(r.stillNeeded, 1); assert.equal(r.display, '1.33%');
});

test('EC off -> { enabled: false }', () => assert.deepEqual(ecResult({ ...cfg, enabled: false }, items, (id) => rows[id]), { enabled: false }));

test('excluded student -> blank, not an error', () => {
  const r = ecResult(cfg, items, (id) => rows[id], { excluded: true });
  assert.equal(r.excluded, true); assert.equal(r.ec, null); assert.equal(r.display, '—');
  assert.equal(finalWithEc(rat(80n), r), null);
});

test('manual override wins and is labeled', () => {
  const r = ecResult(cfg, items, (id) => rows[id], { override: 1.75 });
  assert.equal(r.manual, true); assert.equal(r.ec, 1.75); assert.equal(r.display, '1.75%');
  assert.equal(r.qualifying, 2, 'the formula result is still reported beside the override');
  const z = ecResult(cfg, items, (id) => rows[id], { override: 0 });
  assert.equal(z.manual, true); assert.equal(z.ec, 0);
});

test('final grade adds EC once as percentage points', () => {
  const r = ecResult(cfg, items, (id) => rows[id]);
  const f = finalWithEc(rat(8841n, 100n), r); // 88.41 + 4/3
  assert.equal(f.display, '89.74%'); assert.equal(f.letter, 'B+');
  assert.equal(finalWithEc(rat(8867n, 100n), ecResult({ ...cfg }, items, (id) => rows[id], { override: 1.33 })).display, '90.00%');
  assert.equal(finalWithEc(null, r), null);
});

test('ecForStudent reads a staff merged record', () => {
  const rec = { settings: { ec: cfg }, items, students: [{ email: 'a@x', ec: { excluded: false, override: null } }],
    scores: Object.entries(rows).map(([itemId, r]) => ({ itemId, email: 'a@x', ...r })) };
  assert.equal(ecForStudent(rec, 'a@x').qualifying, 2);
  assert.equal(ecForStudent(rec, 'nobody@x').qualifying, 0);
  assert.deepEqual(ecForStudent({ settings: {} }, 'a@x'), { enabled: false });
});

test('adjustment: added on top of the earned EC, can go past the cap, never below 0', () => {
  const up = ecResult(cfg, items, (id) => rows[id], { adjust: 1.5 });
  assert.equal(up.earnedDisplay, '1.33%'); assert.equal(up.display, '2.83%'); assert.equal(up.adjust, 1.5);
  assert.equal(ecResult(cfg, items, (id) => rows[id], { adjust: -5 }).ec, 0);
  assert.equal(ecResult(cfg, items, (id) => rows[id], { override: 1, adjust: -0.25 }).display, '0.75%');
  assert.equal(ecResult(cfg, items, (id) => rows[id], { excluded: true, adjust: 1 }).ec, null);
});

test('the total counts in steps of 0.5, rounded down: 0 to 0.49 counts as 0', () => {
  const half = { ...cfg, step: 0.5 };
  const r = ecResult(half, items, (id) => rows[id]); // formula 1.33
  assert.equal(r.unroundedDisplay, '1.33%'); assert.equal(r.display, '1.00%'); assert.equal(r.ec, 1); assert.equal(r.step, 0.5);
  const cases = [[0.49, '0.00%'], [0.5, '0.50%'], [0.99, '0.50%'], [1, '1.00%'], [1.75, '1.50%'], [2, '2.00%'], [2.25, '2.00%']];
  for (const [ov, want] of cases) assert.equal(ecResult(half, items, (id) => rows[id], { override: ov }).display, want, `manual ${ov}`);
  // the manual +/- adjustment is added first, then the total is rounded down
  assert.equal(ecResult(half, items, (id) => rows[id], { adjust: 0.25 }).display, '1.50%'); // 1.33 + 0.25 = 1.58
  assert.equal(ecResult(half, items, (id) => rows[id], { override: 1.75, adjust: 0.5 }).display, '2.00%'); // 2.25
  assert.equal(ecResult(half, items, (id) => rows[id], { adjust: -1 }).display, '0.00%'); // 0.33
  // 8 required: 0.25 per qualifying assignment, so 1 of 8 earns nothing until a second one counts
  assert.deepEqual([1, 2, 3, 7].map((q) => formatEc(floorToStep(rat(BigInt(q), 4n), 0.5))), ['0.00%', '0.50%', '0.50%', '1.50%']);
  assert.equal(finalWithEc(rat(8841n, 100n), r).display, '89.41%');
  assert.deepEqual(floorToStep(rat(7n, 3n), 0), rat(7n, 3n), 'step 0 leaves it alone');
});

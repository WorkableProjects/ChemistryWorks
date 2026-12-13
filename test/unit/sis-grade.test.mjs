import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGrade, whatIf, missingCost, trend, letterFor, scaleMarker, formatPercent, formatPoints, validateCategories } from '../../js/lib/sis/grade.js';
import { bandFamily, bandClass, spokenLetter } from '../../js/lib/sis/scale.js';
import { QUARTERS, quarterFor, quarterList } from '../../js/lib/sis/quarters.js';

const CATS = [
  { id: 'tests', group: 'Assessments', name: 'Unit Tests', weight: 35 },
  { id: 'quiz', group: 'Assessments', name: 'Quizzes', weight: 20 },
  { id: 'cer', group: 'Labs', name: 'CERs/Projects', weight: 20 },
  { id: 'lab', group: 'Labs', name: 'Labs/Activities', weight: 10 },
  { id: 'nb', group: '', name: 'Notebook/Engagement/Practice', weight: 15 },
];
const TODAY = '2026-11-10';
const item = (id, categoryId, pointsPossible, dueAt = '2026-11-01', extra = {}) => ({ id, title: id, categoryId, pointsPossible, dueAt, ...extra });
const g = (items, scores, extra = {}) => computeGrade({ categories: CATS, items, scores, today: TODAY, ...extra });
// One item per category scoring `pct` of 100 so the overall equals pct (weights total 100).
const flat = (pct) => g(CATS.map((c) => item(c.id, c.id, 1000)), Object.fromEntries(CATS.map((c) => [c.id, { points: pct * 10 }])));
const deepFreeze = (o) => { Object.values(o).forEach((v) => typeof v === 'object' && v && deepFreeze(v)); return Object.freeze(o); };

test('item with no category is ignored', () => {
  const r = g([item('a', 'tests', 10), item('b', null, 10), item('c', 'ghost', 10)], { a: { points: 10 }, b: { points: 0 }, c: { points: 0 } });
  assert.equal(r.percent, 100);
  assert.deepEqual(r.items.map((i) => i.status), ['scored', 'uncategorized', 'uncategorized']);
  assert.equal(g([item('b', null, 10)], { b: { points: 5 } }).empty, true);
});

test('empty category is left out and the rest re-weighted', () => {
  const r = g([item('t', 'tests', 100)], { t: { points: 80 } });
  assert.equal(r.percent, 80);
  assert.equal(r.activeWeight, 35);
  assert.equal(r.categories.find((c) => c.id === 'lab').active, false);
  const two = g([item('t', 'tests', 100), item('q', 'quiz', 100)], { t: { points: 100 }, q: { points: 55 } });
  assert.equal(two.display, '83.63%'); // (35*100 + 20*55) / 55 = 83.636...
});

test('all items excused: no grade, not 0 and not F', () => {
  const r = g([item('a', 'tests', 10), item('b', 'quiz', 10)], { a: { code: 'excused' }, b: { code: 'na', points: 3 } });
  assert.equal(r.empty, true);
  assert.equal(r.percent, null);
  assert.equal(r.letter, null);
  assert.equal(r.display, '—');
  assert.equal(r.marker, null);
});

test('extra credit over 100 percent earns A+', () => {
  const r = g([item('a', 'tests', 10), item('x', 'tests', 0)], { a: { points: 10 }, x: { points: 3 } }); // 0-possible = pure extra credit
  assert.equal(r.display, '130.00%');
  assert.equal(r.letter, 'A+');
  assert.equal(g([item('a', 'tests', 10)], { a: { points: 12 } }).letter, 'A+');
  assert.equal(scaleMarker(130).position, 1);
});

test('missing counts as 0 only after the due date', () => {
  const items = [item('a', 'tests', 10), item('m', 'tests', 10, '2026-11-09')];
  const after = g(items, { a: { points: 10 } });
  assert.equal(after.items[1].status, 'missing');
  assert.equal(after.display, '50.00%');
  const before = g(items, { a: { points: 10 } }, { today: '2026-11-09' }); // due today is not yet past
  assert.equal(before.items[1].status, 'notturnedin');
  assert.equal(before.items[1].counts, false);
  assert.equal(before.display, '100.00%');
  assert.equal(g(items, { a: { points: 10 }, m: { code: 'missing' } }, { today: '2026-11-09' }).display, '100.00%');
  assert.equal(g(items, { a: { points: 10 }, m: { code: 'missing', points: 9 } }).display, '50.00%'); // explicit code wins
  assert.equal(g([item('d', 'tests', 10, null)], {}).items[0].status, 'notturnedin'); // no due date: never counted
  assert.equal(g([item('d', 'tests', 10)], { d: { code: 'tx' } }).items[0].counts, false);
});

test('unreleased item is ignored', () => {
  const r = g([item('a', 'tests', 10), item('u', 'tests', 10, '2026-11-01', { released: false })], { a: { points: 10 }, u: { points: 0 } });
  assert.equal(r.display, '100.00%');
  assert.equal(r.items[1].status, 'unreleased');
  assert.equal(g([item('u', 'tests', 10, '2026-11-01', { released: false })], {}).items[0].counts, false);
});

test('category weights not totalling 100 are rejected', () => {
  const bad = CATS.map((c) => ({ ...c })); bad[0].weight = 30;
  assert.throws(() => validateCategories(bad), /total 100/);
  assert.throws(() => computeGrade({ categories: bad, items: [], scores: {} }), /total 100/);
  assert.throws(() => computeGrade({ categories: [], items: [], scores: {} }), /total 100/);
  assert.doesNotThrow(() => validateCategories([{ weight: 33.33 }, { weight: 33.33 }, { weight: 33.34 }]));
});

test('boundary values: exact percent picks the letter', () => {
  const cases = [[100, 'A+'], [99.999, 'A'], [93, 'A'], [92.995, 'A-'], [90, 'A-'], [89.999, 'B+'], [60, 'D-'], [59.999, 'F'], [0, 'F']];
  for (const [p, want] of cases) { assert.equal(letterFor(p), want, String(p)); }
  for (const [p, want] of cases.slice(0, 8)) assert.equal(flat(p).letter, want, 'engine ' + p);
});

test('every band edge, both sides', () => {
  const edges = [['A', 93], ['A-', 90], ['B+', 87], ['B', 83], ['B-', 80], ['C+', 77], ['C', 73], ['C-', 70], ['D+', 67], ['D', 63], ['D-', 60]];
  const below = ['A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F'];
  edges.forEach(([letter, min], i) => {
    assert.equal(letterFor(min), letter);
    assert.equal(letterFor(min - 0.001), below[i]);
    assert.equal(flat(min).letter, letter);
    assert.equal(flat(min - 0.01).letter, below[i]);
  });
  assert.equal(letterFor(null), null);
});

test('display is truncated, never rounded, and letter uses the exact percent', () => {
  const cases = [[89.999, '89.99%'], [92.995, '92.99%'], [99.999, '99.99%'], [100, '100.00%'], [59.999, '59.99%'], [0, '0.00%'],
    [88.4199, '88.41%'], [0.29, '0.29%'], [1.1, '1.10%'], [4.35, '4.35%'], [57.14, '57.14%']];
  for (const [p, want] of cases) assert.equal(formatPercent(p), want, String(p));
  assert.equal(formatPercent(null), '—');
  // 92.995 from real scores: 18599/20000 -> shows 92.99% and is an A-, not an A
  const r = g([item('a', 'tests', 20000)], { a: { points: 18599 } });
  assert.equal(r.display, '92.99%');
  assert.equal(r.letter, 'A-');
  const b = g([item('a', 'tests', 1000)], { a: { points: 899.99 } });
  assert.equal(b.display, '89.99%');
  assert.equal(b.letter, 'B+');
  assert.equal(g([item('a', 'tests', 1000)], { a: { points: 999.99 } }).letter, 'A');
});

test('exact arithmetic: thirds do not drift across a boundary', () => {
  // 3 items, 1 of 3 each: 33.333...% truncates to 33.33%
  const r = g([item('a', 'tests', 3)], { a: { points: 1 } });
  assert.equal(r.display, '33.33%');
  assert.equal(g([item('a', 'tests', 3)], { a: { points: 2 } }).display, '66.66%');
  assert.equal(g([item('a', 'tests', 0.3)], { a: { points: 0.29 } }).display, '96.66%');
  assert.equal(g([item('a', 'tests', 0.1), item('b', 'tests', 0.2)], { a: { points: 0.1 }, b: { points: 0.2 } }).display, '100.00%');
});

test('formatPoints trims trailing zeros', () => {
  assert.equal(formatPoints(18), '18');
  assert.equal(formatPoints(18.5), '18.5');
  assert.equal(formatPoints(18.25), '18.25');
  assert.equal(formatPoints(0.1 + 0.2), '0.3');
  assert.equal(formatPoints(null), '—');
});

test('letter names are spoken plus/minus and families map a to f', () => {
  assert.equal(spokenLetter('B+'), 'B plus');
  assert.equal(spokenLetter('A-'), 'A minus');
  assert.equal(spokenLetter('C'), 'C');
  assert.equal(bandFamily('B+'), 'b');
  assert.equal(bandFamily('F'), 'f');
  assert.equal(bandClass('B+'), 'b-plus');
  assert.equal(bandClass('C-'), 'c-minus');
  assert.equal(bandClass('D'), 'd');
});

test('scaleMarker position, clamp and aria label', () => {
  const m = scaleMarker(88.41);
  assert.equal(m.ariaLabel, '88.41 percent. B plus is 87 to under 90. 1.59 points below an A minus');
  assert.equal(m.letter, 'B+');
  assert.ok(Math.abs(m.position - 0.7682) < 1e-9);
  assert.equal(m.below50, false);
  const low = scaleMarker(42.5);
  assert.equal(low.position, 0);
  assert.equal(low.below50, true);
  assert.equal(low.ariaLabel, '42.50 percent. F is under 60. 17.50 points below a D minus');
  assert.equal(scaleMarker(100).position, 1);
  assert.equal(scaleMarker(105).ariaLabel, '105.00 percent. A plus is 100 or more');
  assert.equal(scaleMarker(95).ariaLabel, '95.00 percent. A is 93 to under 100. 5.00 points below an A plus');
  assert.equal(scaleMarker(89.999).ariaLabel, '89.99 percent. B plus is 87 to under 90. 0.01 points below an A minus');
  assert.ok(!/dash|-/.test(scaleMarker(79).ariaLabel));
  assert.equal(scaleMarker(50).position, 0);
  assert.equal(scaleMarker(50).below50, false);
});

test('quarters follow the BUSD calendar', () => {
  assert.equal(quarterList().length, 4);
  assert.equal(quarterFor('2026-08-06').id, 'Q1');
  assert.equal(quarterFor('2026-10-08').id, 'Q1');
  assert.equal(quarterFor('2026-10-10'), null); // break
  assert.equal(quarterFor('2026-10-13').id, 'Q2');
  assert.equal(quarterFor(new Date(2026, 11, 18)).id, 'Q2');
  assert.equal(quarterFor('2026-12-19'), null);
  assert.equal(quarterFor('2027-01-11T08:00:00').id, 'Q3');
  assert.equal(quarterFor('2027-06-03').id, 'Q4');
  assert.equal(quarterFor('2027-06-04'), null);
  assert.equal(quarterFor(null), null);
  assert.equal(quarterFor('2026-08-06', [{ id: 'X', start: '2026-08-01', end: '2026-08-09' }]).id, 'X');
  assert.ok(Object.isFrozen(QUARTERS));
});

test('quarter filter: an item counts in the quarter of its due date', () => {
  const items = [item('q1', 'tests', 10, '2026-09-15'), item('q2', 'tests', 10, '2026-11-01')];
  const scores = { q1: { points: 10 }, q2: { points: 5 } };
  assert.equal(g(items, scores, { quarter: QUARTERS[0] }).display, '100.00%');
  assert.equal(g(items, scores, { quarter: QUARTERS[1] }).display, '50.00%');
  assert.equal(g(items, scores).display, '75.00%'); // Year
});

test('overrides: the override row is the effective score and is flagged', () => {
  const r = g([item('a', 'tests', 10)], { a: { points: 10, isOverride: true } });
  assert.equal(r.items[0].isOverride, true);
  assert.equal(r.display, '100.00%');
});

const SC = { categories: CATS, today: TODAY };
const mk = (items, scores) => ({ ...SC, items, scores });

test('missing cost: raise, still the same letter, and no line when it does not count', () => {
  const input = mk([item('a', 'tests', 100), item('b', 'quiz', 100), item('m', 'quiz', 100, '2026-11-05'), item('n', 'quiz', 100, null),
    item('u', null, 100, '2026-11-01'), item('x', 'quiz', 100, '2026-11-01')], { a: { points: 85 }, b: { points: 80 }, x: { code: 'excused' } });
  const c = missingCost(input, 'm');
  assert.equal(c.before.display, '68.63%'); // quiz is 80/200 = 40: (35*85 + 20*40) / 55
  assert.equal(c.after.display, '86.81%'); // quiz 180/200 = 90
  assert.equal(c.after.letter, 'B');
  assert.equal(c.raises, true);
  assert.equal(c.text, 'Turning this in would raise you to 86.81% (B).');
  assert.equal(missingCost(input, 'n').raises, true); // not yet due: adding it at 100% still raises
  assert.equal(missingCost(input, 'u'), null); // no category: does not count
  assert.equal(missingCost(input, 'a'), null); // already scored
  assert.equal(missingCost(input, 'x'), null); // excused
  assert.equal(missingCost(input, 'nope'), null);
  // same letter: A- student with one missing small item
  const same = mk([item('a', 'tests', 1000), item('m', 'tests', 10, '2026-11-05')], { a: { points: 950 } });
  assert.equal(missingCost(same, 'm').text, 'Turning this in would raise you to 95.04% (A), still an A.');
});

test('what-if edits, drops and adds without mutating the input', () => {
  const input = deepFreeze(mk([item('a', 'tests', 100), item('b', 'quiz', 100), item('m', 'quiz', 100, '2026-11-05')], { a: { points: 85 }, b: { points: 80 } }));
  const before = JSON.stringify(input);
  const base = computeGrade(input);
  const edit = whatIf(input, { scores: { m: { points: 100 } } });
  assert.equal(edit.display, '86.81%');
  assert.equal(edit.before.display, '68.63%');
  assert.equal(edit.delta.text, 'up 18.18 points');
  assert.equal(edit.delta.hundredths, 1818);
  const drop = whatIf(input, { drop: ['m'] });
  assert.equal(drop.items.find((r) => r.id === 'm').status, 'dropped');
  assert.equal(drop.display, '83.18%');
  assert.equal(drop.delta.text, 'up 14.55 points'); // 83.18 - 68.63 from the displayed values
  const add = whatIf(input, { add: [{ categoryId: 'cer', pointsPossible: 10, points: 10 }] });
  assert.equal(add.items.at(-1).id, 'practice-1');
  assert.equal(add.categories.find((c) => c.id === 'cer').active, true);
  assert.equal(whatIf(input, { scores: { a: { points: 85 } } }).delta.text, 'no change');
  assert.equal(whatIf(input, { scores: { b: { points: 0 } } }).delta.text.startsWith('down'), true);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(computeGrade(input).exact, base.exact);
  assert.equal(whatIf(input).display, base.display);
});

test('whatIf from an empty grade has no delta', () => {
  const r = whatIf(mk([item('a', 'tests', 10, null)], {}), { scores: { a: { points: 10 } } });
  assert.equal(r.display, '100.00%');
  assert.equal(r.delta.text, '');
});

test('trend: running overall after each counted item in due order', () => {
  const input = mk([item('b', 'tests', 10, '2026-10-20'), item('a', 'tests', 10, '2026-10-10'), item('u', null, 10), item('c', 'tests', 10, '2026-10-30')],
    { a: { points: 10 }, b: { points: 5 } });
  const t = trend(input);
  assert.deepEqual(t.map((p) => p.itemId), ['a', 'b', 'c']);
  assert.deepEqual(t.map((p) => p.display), ['100.00%', '75.00%', '50.00%']); // c is missing (0) once due
  assert.equal(t[0].letter, 'A+');
  assert.deepEqual(trend(mk([], {})), []);
});

test('computeGrade does not mutate its input', () => {
  const input = deepFreeze(mk([item('a', 'tests', 10)], { a: { points: 7 } }));
  assert.doesNotThrow(() => computeGrade(input));
});

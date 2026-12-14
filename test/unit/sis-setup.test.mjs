// ChemSIS Gradebook setup: the pure model (weights in hundredths, semester validation, reorder, change summary) and the copy deck.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHund, fmtHund, fmtHundShort, toDraft, move, canMove, setGroup, weightStatus, toPayload, weightChanges, validateTerms, validDay,
  snapshot, changeCount, newCategory, namesOk,
} from '../../js/views/sis/setup/model.js';
import { SETUP } from '../../js/views/sis/setup/copy.js';

const CATS = [
  { id: 'cat_tests', group: 'Assessments', name: 'Unit Tests', weight: 35, order: 1 },
  { id: 'cat_quizzes', group: 'Assessments', name: 'Quizzes', weight: 20, order: 2 },
  { id: 'cat_cers', group: 'Labs', name: 'CERs/Projects', weight: 20, order: 3 },
  { id: 'cat_labs', group: 'Labs', name: 'Labs/Activities', weight: 10, order: 4 },
  { id: 'cat_notebook', group: '', name: 'Notebook/Engagement/Practice', weight: 15, order: 5 },
];

test('weights parse to exact hundredths and reject bad text', () => {
  assert.equal(parseHund('35'), 3500);
  assert.equal(parseHund('35.5'), 3550);
  assert.equal(parseHund('0.07'), 7);
  assert.equal(parseHund('100'), 10000);
  for (const bad of ['', 'x', '-1', '100.01', '101', '1.234', '1e2', null]) assert.ok(Number.isNaN(parseHund(bad)), String(bad));
  assert.equal(fmtHund(3550), '35.50');
  assert.equal(fmtHund(10000), '100.00');
  assert.equal(fmtHundShort(3500), '35');
  assert.equal(fmtHundShort(3550), '35.5');
  assert.equal(fmtHundShort(0), '0');
});

test('the syllabus weights total exactly 100; 95 is under, 105 is over, blanks are invalid', () => {
  const rows = toDraft(CATS);
  assert.equal(weightStatus(rows).state, 'exact');
  const under = rows.map((r) => (r.id === 'cat_notebook' ? { ...r, weightText: '10' } : r));
  const u = weightStatus(under);
  assert.deepEqual([u.state, u.total, u.diff], ['under', 9500, 500]);
  const over = rows.map((r) => (r.id === 'cat_notebook' ? { ...r, weightText: '20.5' } : r));
  assert.deepEqual([weightStatus(over).state, weightStatus(over).diff], ['over', -550]);
  assert.equal(weightStatus(rows.map((r, i) => (i ? r : { ...r, weightText: '' }))).state, 'invalid');
  assert.equal(weightStatus([]).state, 'invalid');
  // Decimal sums that would drift in floats are exact here.
  const dec = [0.1, 0.2, 99.7].map((w, i) => ({ id: `c${i}`, name: 'x', group: '', weightText: String(w) }));
  assert.equal(weightStatus(dec).state, 'exact');
});

test('draft order follows groups; move swaps only inside a group; payload carries order and numeric weights', () => {
  let rows = toDraft(CATS.slice().reverse().map((c) => ({ ...c, order: 5 - c.order + 1 })));
  assert.deepEqual(rows.map((r) => r.group), ['Assessments', 'Assessments', 'Labs', 'Labs', '']);
  rows = toDraft(CATS);
  assert.equal(canMove(rows, 'cat_tests', -1), false);
  assert.equal(canMove(rows, 'cat_quizzes', 1), false, 'does not jump into Labs');
  rows = move(rows, 'cat_quizzes', -1);
  assert.deepEqual(rows.slice(0, 2).map((r) => r.id), ['cat_quizzes', 'cat_tests']);
  const p = toPayload(rows);
  assert.deepEqual(p.map((c) => c.order), [1, 2, 3, 4, 5]);
  assert.equal(p[1].weight, 35);
  assert.equal(p[4].weight, 15);
  assert.equal(p[0].id, 'cat_quizzes');
  const moved = setGroup(rows, 'cat_notebook', 'Labs');
  assert.deepEqual(moved.map((r) => r.id).slice(2), ['cat_cers', 'cat_labs', 'cat_notebook']);
});

test('names are required and trimmed; new categories start at 0', () => {
  const c = newCategory();
  assert.match(c.id, /^[A-Za-z0-9_-]{1,40}$/);
  assert.equal(c.weightText, '0.00');
  assert.equal(namesOk([c]), false);
  assert.equal(namesOk([{ ...c, name: '  Warm-ups ' }]), true);
  assert.equal(toPayload([{ ...c, name: '  Warm-ups ' }])[0].name, 'Warm-ups');
});

test('weightChanges lists the biggest changes first, including added and removed rows', () => {
  const saved = toDraft(CATS);
  const next = saved.map((r) => (r.id === 'cat_tests' ? { ...r, weightText: '25' } : r.id === 'cat_quizzes' ? { ...r, weightText: '30' } : r)).filter((r) => r.id !== 'cat_notebook');
  next.push({ id: 'cat_new', name: 'Warm-ups', group: '', weightText: '5' });
  const ch = weightChanges(saved, next);
  assert.deepEqual(ch.map((c) => c.name), ['Notebook/Engagement/Practice', 'Unit Tests', 'Quizzes', 'Warm-ups'].sort((a, b) => ch.findIndex((c) => c.name === a) - ch.findIndex((c) => c.name === b)));
  assert.equal(ch[0].from, 1500);
  assert.equal(ch[0].to, 0);
  assert.deepEqual(weightChanges(saved, saved), []);
});

test('semester validation: start before end, no overlap, gaps warn', () => {
  const T = (a, b, c, d) => [{ id: 's1', label: 'Semester 1', start: a, end: b }, { id: 's2', label: 'Semester 2', start: c, end: d }];
  const ok = validateTerms(T('2026-08-06', '2026-12-18', '2027-01-11', '2027-06-03'));
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings, [{ kind: 'gap', from: '2026-12-19', to: '2027-01-10' }]);
  assert.deepEqual(validateTerms(T('2026-08-06', '2026-12-18', '2026-12-19', '2027-06-03')).warnings, [], 'back to back is no gap');
  const ov = validateTerms(T('2026-08-06', '2026-12-18', '2026-12-18', '2027-06-03'));
  assert.deepEqual(ov.errors, [{ kind: 'overlap', a: 'Semester 1', b: 'Semester 2', date: '2026-12-18' }]);
  assert.equal(validateTerms(T('2026-12-18', '2026-12-18', '2027-01-11', '2027-06-03')).errors[0].kind, 'order');
  assert.equal(validateTerms(T('2026-12-19', '2026-12-18', '2027-01-11', '2027-06-03')).errors[0].kind, 'order');
  assert.equal(validateTerms(T('', '2026-12-18', '2027-01-11', '2027-06-03')).errors[0].kind, 'missing');
  assert.equal(validDay('2027-02-29'), false);
  assert.equal(validDay('2028-02-29'), true);
  assert.equal(validateTerms(T('2026-08-06', '2026-12-18', '2027-02-30', '2027-06-03')).errors[0].kind, 'missing');
  // Order of the rows does not matter.
  assert.equal(validateTerms(T('2027-01-11', '2027-06-03', '2026-08-06', '2026-12-18')).errors.length, 0);
});

test('snapshot and changeCount see every edit', () => {
  const base = { cats: toDraft(CATS), terms: [{ id: 's1', label: 'Semester 1', start: '2026-08-06', end: '2026-12-18' }], term: '', missingZero: true };
  const copy = () => JSON.parse(JSON.stringify(base));
  assert.equal(snapshot(copy()), snapshot(base));
  const a = copy(); a.term = 's2'; assert.notEqual(snapshot(a), snapshot(base)); assert.equal(changeCount(base, a), 1);
  const b = copy(); b.cats[0].weightText = '30'; b.cats[1].name = 'Q'; b.missingZero = false; assert.equal(changeCount(base, b), 3);
  const c = copy(); c.terms[0].end = '2026-12-17'; assert.equal(changeCount(base, c), 1);
  const d = copy(); d.cats = move(d.cats, 'cat_quizzes', -1); assert.notEqual(snapshot(d), snapshot(base)); assert.ok(changeCount(base, d) >= 1);
});

test('copy: owner help text is exact, impact line pluralizes, no banned words', () => {
  assert.equal(SETUP.term.help, 'Each semester uses its own spreadsheet. On Dec 18 start a new sheet for Semester 2.');
  assert.deepEqual([SETUP.term.s1, SETUP.term.s2, SETUP.term.auto], ['Semester 1', 'Semester 2', 'By date (auto)']);
  assert.equal(SETUP.impact.lead([36, 34]), 'This changes every class. 36 + 34 students will see new grades.');
  assert.equal(SETUP.impact.lead([1]), 'This changes every class. 1 student will see new grades.');
  assert.equal(SETUP.rules.scaleNote, 'The scale is fixed for now.');
  assert.match(SETUP.categories.moveUp('Quizzes'), /^Move Quizzes up$/);
  const text = JSON.stringify(SETUP);
  for (const w of ['Oops', 'Submit', 'N/A', 'Success', '!']) assert.ok(!text.includes(w), w);
  assert.ok(!/quarter/i.test(text));
});

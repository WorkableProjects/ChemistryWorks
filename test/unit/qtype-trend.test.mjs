import test from 'node:test';
import assert from 'node:assert/strict';

const { normalizeTest, validateTest } = await import('../../js/lib/schema.js');
const { gradeQuestion, isAnswered, formatAnswer, correctAnswerText } = await import('../../js/lib/grading.js');
await import('../../js/lib/qtypes/index.js');
const T = await import('../../js/lib/qtypes/trend.js');

const mk = (extra = {}) => ({ id: 't1', type: 'trend', text: 'Rank.', points: 10, mode: 'rank', property: 'radius', direction: 'increasing', reasons: true, items: ['Na', 'Mg', 'Cl'], ...extra });
const norm = (q) => normalizeTest({ code: 'TT', title: 'T', questions: [q] }).questions[0];
const errs = (q) => validateTest(normalizeTest({ code: 'TT', title: 'T', questions: [q] })).errors;
const grade = (q, a) => gradeQuestion(norm(q), a);

// The reason is decided by code from how the items relate.
const RELATIONS = [
  [['Na', 'Mg', 'Cl'], 'radius', 'period', 'protons'],
  [['C', 'N', 'O', 'F'], 'ionization', 'period', 'protons'],
  [['Li', 'Be', 'B'], 'electronegativity', 'period', 'protons'],
  [['Li', 'Na', 'K'], 'radius', 'group', 'shells'],
  [['F', 'Cl', 'Br', 'I'], 'electronegativity', 'group', 'shells'],
  [['Be', 'Mg', 'Ca', 'Sr'], 'ionization', 'group', 'shells'],
  [['Na+', 'Mg2+', 'Al3+'], 'ionicRadius', 'isoelectronic', 'isoelectronic'],
  [['O2-', 'F-', 'Na+'], 'ionicRadius', 'isoelectronic', 'isoelectronic'],
  [['N3-', 'O2-', 'F-', 'Mg2+'], 'ionicRadius', 'isoelectronic', 'isoelectronic'],
  [['Li+', 'Na+', 'K+'], 'ionicRadius', 'group', 'shells'],
  [['F-', 'Cl-', 'Br-', 'I-'], 'ionicRadius', 'group', 'shells'],
  [['Na', 'Cl', 'Br'], 'radius', '', ''],
  [['Li', 'Mg'], 'radius', '', ''],
  [['Na+', 'Cl-'], 'ionicRadius', '', ''],
  [['Na+', 'Mg2+', 'K+'], 'ionicRadius', '', ''],
];
for (const [items, property, relation, reason] of RELATIONS) {
  test(`reason for ${items.join(', ')} (${property}) is ${reason || 'none'}`, () => {
    const q = norm(mk({ items, property }));
    assert.equal(T.relation(q), relation);
    assert.equal(T.reasonKey(q), reason);
  });
}

const KEYS = [
  [['Na', 'Mg', 'Cl'], 'radius', 'increasing', ['Cl', 'Mg', 'Na']],
  [['Na', 'Mg', 'Cl'], 'radius', 'decreasing', ['Na', 'Mg', 'Cl']],
  [['N', 'O'], 'ionization', 'increasing', ['O', 'N']],
  [['Li', 'Na', 'K'], 'ionization', 'decreasing', ['Li', 'Na', 'K']],
  [['F', 'Cl', 'Br', 'I'], 'electronegativity', 'increasing', ['I', 'Br', 'Cl', 'F']],
  [['Na+', 'Mg2+', 'Al3+'], 'ionicRadius', 'decreasing', ['Na+', 'Mg2+', 'Al3+']],
  [['O²⁻', 'F⁻', 'Na⁺'], 'ionicRadius', 'increasing', ['Na+', 'F-', 'O2-']],
];
for (const [items, property, direction, key] of KEYS) {
  test(`key for ${items.join(', ')}, ${property}, ${direction}`, () => {
    assert.deepEqual(T.rankKey(norm(mk({ items, property, direction }))), key);
  });
}

test('grading: order 0.7 and reason 0.3', () => {
  const q = mk();
  assert.deepEqual(grade(q, { order: ['Cl', 'Mg', 'Na'], reason: 'protons' }).isCorrect, true);
  assert.equal(grade(q, { order: ['Cl', 'Mg', 'Na'], reason: 'protons' }).pointsEarned, 10);
  assert.equal(grade(q, { order: ['Cl', 'Mg', 'Na'], reason: 'shells' }).pointsEarned, 7);
  assert.equal(grade(q, { order: ['Cl', 'Mg', 'Na'] }).pointsEarned, 7);
  assert.equal(grade(q, { reason: 'protons' }).pointsEarned, 3);
  assert.equal(grade(q, { order: ['Na', 'Mg', 'Cl'], reason: 'shells' }).pointsEarned, Math.round(10 * 0.7 / 3 * 100) / 100);
});

test('grading: without reasons the order is the whole score', () => {
  const q = mk({ reasons: false });
  assert.equal(grade(q, { order: ['Cl', 'Mg', 'Na'] }).pointsEarned, 10);
  assert.equal(grade(q, { order: ['Cl', 'Na', 'Mg'] }).isCorrect, false);
  assert.ok(grade(q, { order: ['Cl', 'Na', 'Mg'] }).pointsEarned > 0);
});

test('grading: an answer with too few items is not full', () => {
  const q = mk();
  assert.equal(grade(q, { order: ['Cl', 'Mg'], reason: 'protons' }).isCorrect, false);
});

test('arrows mode: each direction is half', () => {
  const q = mk({ mode: 'arrows', property: 'radius', items: [] });
  assert.equal(grade(q, { across: 'left', down: 'down' }).pointsEarned, 10);
  assert.equal(grade(q, { across: 'right', down: 'down' }).pointsEarned, 5);
  assert.equal(grade(q, { across: 'right', down: 'up' }).pointsEarned, 0);
  const ie = mk({ mode: 'arrows', property: 'ionization', items: [] });
  assert.equal(grade(ie, { across: 'right', down: 'up' }).isCorrect, true);
  assert.deepEqual(T.def.correctAnswer(norm(ie)), { across: 'right', down: 'up' });
});

test('validation', () => {
  assert.deepEqual(errs(mk()), []);
  assert.match(errs(mk({ items: ['Na'] })).join(), /at least 2/);
  assert.match(errs(mk({ items: ['Na', 'Na'] })).join(), /twice/);
  assert.match(errs(mk({ items: ['Na', 'Ne'], property: 'electronegativity' })).join(), /no electronegativity value for Ne/);
  assert.match(errs(mk({ items: ['Na', 'Cl', 'Br'] })).join(), /one period, from one group/);
  assert.deepEqual(errs(mk({ items: ['Na', 'Cl', 'Br'], reasons: false })), []);
  assert.match(errs(mk({ items: ['C', 'Se'], property: 'electronegativity', reasons: false })).join(), /same electronegativity/);
  assert.match(errs(mk({ mode: 'arrows', property: 'ionicRadius' })).join(), /arrows version/);
  assert.deepEqual(errs(mk({ mode: 'arrows', items: [] })), []);
});

test('normalize cleans the items and fills defaults', () => {
  const q = norm({ id: 't1', type: 'trend', text: 'x', points: 1, items: 'Na, Mg ; Cl' });
  assert.deepEqual(q.items, ['Na', 'Mg', 'Cl']);
  assert.equal(q.mode, 'rank');
  assert.equal(q.property, 'radius');
  assert.equal(q.reasons, true);
});

test('text: format, key and answered', () => {
  const q = norm(mk());
  assert.equal(correctAnswerText(q), 'Cl → Mg → Na; because: more protons pull the same shell closer');
  assert.equal(formatAnswer(q, { order: ['Mg', 'Cl', 'Na'] }), 'Mg → Cl → Na; because: —');
  assert.equal(isAnswered(q, { reason: 'shells' }), true);
  assert.equal(isAnswered(q, {}), false);
  assert.equal(isAnswered(q, undefined), false);
});

test('feedback names the misconception', () => {
  const q = norm(mk());
  assert.match(T.feedbackFor(q, { order: ['Na', 'Mg', 'Cl'], reason: 'protons' }), /Radius decreases across a period: more protons pull the same shell closer/);
  assert.match(T.feedbackFor(q, { order: ['Cl', 'Mg', 'Na'], reason: 'shells' }), /same shell across a period/);
  assert.match(T.feedbackFor(q, { order: ['Cl', 'Mg', 'Na'], reason: 'shielding' }), /Shielding stays about the same/);
  assert.equal(T.feedbackFor(q, { order: ['Cl', 'Mg', 'Na'], reason: 'protons' }), '');
  const g = norm(mk({ items: ['Li', 'Na', 'K'] }));
  assert.match(T.feedbackFor(g, { order: ['K', 'Na', 'Li'], reason: 'protons' }), /Radius increases down a group/);
  assert.match(T.feedbackFor(g, { order: ['Li', 'Na', 'K'], reason: 'protons' }), /extra shells matter more/);
  const arrows = norm(mk({ mode: 'arrows', items: [] }));
  assert.match(T.feedbackFor(arrows, { across: 'right', down: 'up' }), /Radius decreases across a period.*Radius increases down a group/);
});

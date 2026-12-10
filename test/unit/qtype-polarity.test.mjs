import test from 'node:test';
import assert from 'node:assert/strict';

const { normalizeTest, validateTest } = await import('../../js/lib/schema.js');
const { gradeQuestion, isAnswered, formatAnswer, correctAnswerText } = await import('../../js/lib/grading.js');
await import('../../js/lib/qtypes/index.js');
const P = await import('../../js/lib/qtypes/polarity.js');

const bond = (extra = {}) => ({ id: 'p1', type: 'polarity', text: 'Classify.', points: 10, mode: 'bond', pairs: [['H', 'Cl'], ['C', 'H'], ['Na', 'Cl']], ...extra });
const mol = (extra = {}) => ({ id: 'p1', type: 'polarity', text: 'Shape.', points: 10, mode: 'molecule', formula: 'CO2', shape: 'linear', pairs: [['C', 'O'], ['C', 'O']], ...extra });
const norm = (q) => normalizeTest({ code: 'TT', title: 'T', questions: [q] }).questions[0];
const errs = (q) => validateTest(normalizeTest({ code: 'TT', title: 'T', questions: [q] })).errors;
const grade = (q, a) => gradeQuestion(norm(q), a);

// Bond classes: [A, B, expected delta, class]
const BONDS = [
  ['H', 'H', 0, 'nonpolar'],
  ['C', 'H', 0.35, 'nonpolar'],
  ['C', 'S', 0.03, 'nonpolar'],
  ['N', 'H', 0.84, 'polar'],
  ['H', 'Cl', 0.96, 'polar'],
  ['C', 'O', 0.89, 'polar'],
  ['O', 'H', 1.24, 'polar'],
  ['C', 'F', 1.43, 'polar'],
  ['Si', 'F', 2.08, 'ionic'],
  ['Na', 'Cl', 2.23, 'ionic'],
  ['Mg', 'O', 2.13, 'ionic'],
  ['K', 'F', 3.16, 'ionic'],
  ['Cl', 'Br', 0.2, 'nonpolar'],
  ['P', 'Cl', 0.97, 'polar'],
];
for (const [a, b, delta, cls] of BONDS) {
  test(`${a}-${b}: ΔEN ${delta} is ${cls}`, () => {
    assert.equal(P.deltaEN(a, b), delta);
    assert.equal(P.deltaEN(b, a), delta);
    assert.equal(P.classify(P.deltaEN(a, b)), cls);
  });
}

test('the class limits are inclusive of 0.4 and 1.7 on the polar side and editable', () => {
  assert.equal(P.classify(0.39), 'nonpolar');
  assert.equal(P.classify(0.4), 'polar');
  assert.equal(P.classify(1.7), 'polar');
  assert.equal(P.classify(1.71), 'ionic');
  assert.equal(P.classify(1.0, { nonpolar: 1.2, ionic: 2.0 }), 'nonpolar');
  assert.equal(P.classify(1.8, { nonpolar: 0.5, ionic: 2.0 }), 'polar');
  assert.equal(P.classify(null), '');
  const q = norm(bond({ pairs: [['H', 'Cl']], thresholds: { nonpolar: 1.5, ionic: 2.5 } }));
  assert.deepEqual(P.bondClasses(q), ['nonpolar']);
});

test('deltaEN is null for a noble gas or unknown element', () => {
  assert.equal(P.deltaEN('He', 'H'), null);
  assert.equal(P.deltaEN('Zz', 'H'), null);
});

test('negativeEnd is the more electronegative atom', () => {
  assert.equal(P.negativeEnd(['H', 'Cl']), 'Cl');
  assert.equal(P.negativeEnd(['O', 'H']), 'O');
  assert.equal(P.negativeEnd(['C', 'C']), '');
});

// Molecule polarity from shape and bonds: [pairs, shape, expected]
const C_O = [['C', 'O'], ['C', 'O']];
const MOLECULES = [
  ['CO2', C_O, 'linear', 'nonpolar'],
  ['HCN', [['H', 'C'], ['C', 'N']], 'linear', 'polar'],
  ['H2O', [['O', 'H'], ['O', 'H']], 'bent', 'polar'],
  ['NH3', [['N', 'H'], ['N', 'H'], ['N', 'H']], 'trigonal pyramidal', 'polar'],
  ['CH4', [['C', 'H'], ['C', 'H'], ['C', 'H'], ['C', 'H']], 'tetrahedral', 'nonpolar'],
  ['CCl4', [['C', 'Cl'], ['C', 'Cl'], ['C', 'Cl'], ['C', 'Cl']], 'tetrahedral', 'nonpolar'],
  ['CH3Cl', [['C', 'H'], ['C', 'H'], ['C', 'H'], ['C', 'Cl']], 'tetrahedral', 'polar'],
  ['BF3', [['B', 'F'], ['B', 'F'], ['B', 'F']], 'trigonal planar', 'nonpolar'],
  ['SO2', [['S', 'O'], ['S', 'O']], 'bent', 'polar'],
  ['XeF4', [['Xe', 'F'], ['Xe', 'F'], ['Xe', 'F'], ['Xe', 'F']], 'square planar', 'nonpolar'],
  ['SF6', [['S', 'F'], ['S', 'F'], ['S', 'F'], ['S', 'F'], ['S', 'F'], ['S', 'F']], 'octahedral', 'nonpolar'],
  ['SF4', [['S', 'F'], ['S', 'F'], ['S', 'F'], ['S', 'F']], 'see-saw', 'polar'],
  ['O3', [['O', 'O'], ['O', 'O']], 'bent', 'nonpolar'],
  ['HCl', [['H', 'Cl']], 'linear', 'polar'],
];
for (const [formula, pairs, shape, expected] of MOLECULES) {
  test(`${formula} (${shape}) is ${expected}`, () => {
    assert.equal(P.moleculePolarity(norm(mol({ formula, pairs, shape }))), expected);
  });
}

test('bond mode grading: classes 0.7 and marking 0.3', () => {
  const q = bond({ marking: true });
  const good = { classes: ['polar', 'nonpolar', 'ionic'], poles: ['Cl', '', ''] };
  assert.equal(grade(q, good).isCorrect, true);
  assert.equal(grade(q, good).pointsEarned, 10);
  assert.equal(grade(q, { classes: good.classes, poles: ['H', '', ''] }).pointsEarned, 7);
  assert.equal(grade(q, { classes: good.classes }).pointsEarned, 7);
  assert.equal(grade(q, { classes: ['ionic', 'polar', 'nonpolar'], poles: ['Cl', '', ''] }).pointsEarned, 0);
  const two = grade(q, { classes: ['polar', 'nonpolar', 'polar'], poles: ['Cl', '', ''] });
  assert.equal(two.isCorrect, false);
  assert.ok(two.pointsEarned > 7 * 0.9 && two.pointsEarned < 10);
});

test('bond mode without marking is only the classes; a question with no polar bond ignores marking', () => {
  const q = bond({ marking: false });
  assert.equal(grade(q, { classes: ['polar', 'nonpolar', 'ionic'] }).pointsEarned, 10);
  assert.ok(Math.abs(grade(q, { classes: ['polar', 'nonpolar', 'polar'] }).pointsEarned - 6.67) < 0.01);
  const none = bond({ marking: true, pairs: [['C', 'C'], ['Na', 'Cl']] });
  assert.equal(grade(none, { classes: ['nonpolar', 'ionic'] }).isCorrect, true);
});

test('molecule mode grading: shape 0.5 and polarity 0.5', () => {
  const q = mol();
  assert.equal(grade(q, { shape: 'linear', polarity: 'nonpolar' }).pointsEarned, 10);
  assert.equal(grade(q, { shape: 'linear', polarity: 'polar' }).pointsEarned, 5);
  assert.equal(grade(q, { shape: 'bent', polarity: 'nonpolar' }).pointsEarned, 5);
  assert.equal(grade(q, { shape: 'bent', polarity: 'polar' }).pointsEarned, 0);
});

test('validation', () => {
  assert.deepEqual(errs(bond()), []);
  assert.deepEqual(errs(mol()), []);
  assert.match(errs(bond({ pairs: [] })).join(), /at least one bond/);
  assert.match(errs(bond({ pairs: [['H', 'Ne']] })).join(), /no electronegativity for bond 1/);
  assert.match(errs(bond({ pairs: [['H']] })).join(), /two element symbols/);
  assert.match(errs(bond({ thresholds: { nonpolar: 2, ionic: 1 } })).join(), /nonpolar limit/);
  assert.match(errs(mol({ shape: 'blob' })).join(), /shape must be one of/);
  assert.match(errs(mol({ formula: '' })).join(), /formula/);
});

test('parsePairs reads text with several dash styles', () => {
  assert.deepEqual(P.parsePairs('H-Cl\nC–O, N=O'), [['H', 'Cl'], ['C', 'O'], ['N', 'O']]);
  assert.deepEqual(P.parsePairs([['H', 'Cl']]), [['H', 'Cl']]);
});

test('text: format, key, answered', () => {
  const q = norm(bond({ marking: true }));
  assert.equal(correctAnswerText(q), 'H–Cl: polar covalent, δ− on Cl; C–H: nonpolar covalent; Na–Cl: ionic');
  assert.equal(formatAnswer(q, { classes: ['polar', '', 'ionic'], poles: ['Cl', '', ''] }), 'H–Cl: polar covalent, δ− on Cl; C–H: —; Na–Cl: ionic');
  assert.equal(correctAnswerText(norm(mol())), 'Shape: linear; nonpolar');
  assert.equal(isAnswered(q, { classes: ['', '', ''] }), false);
  assert.equal(isAnswered(q, { classes: ['', 'ionic', ''] }), true);
  assert.equal(isAnswered(norm(mol()), { polarity: 'polar' }), true);
});

test('feedback names the misconception', () => {
  const q = norm(bond({ marking: true }));
  assert.match(P.feedbackFor(q, { classes: ['ionic', 'polar', 'nonpolar'], poles: ['H', '', ''] }), /H–Cl: ΔEN is 0.96, between 0.4 and 1.7/);
  assert.match(P.feedbackFor(q, { classes: ['ionic', 'polar', 'nonpolar'] }), /C–H: ΔEN is 0.35, below 0.4/);
  assert.match(P.feedbackFor(q, { classes: ['polar', 'nonpolar', 'polar'] }), /Na–Cl: ΔEN is 2.23, above 1.7/);
  assert.match(P.feedbackFor(q, { classes: ['polar', 'nonpolar', 'ionic'], poles: ['H', '', ''] }), /Cl, pulls the electrons/);
  assert.match(P.feedbackFor(norm(mol()), { shape: 'linear', polarity: 'polar' }), /bond dipoles cancel/);
  assert.match(P.feedbackFor(norm(mol({ formula: 'H2O', shape: 'bent', pairs: [['O', 'H'], ['O', 'H']] })), { shape: 'bent', polarity: 'nonpolar' }), /do not cancel/);
  assert.match(P.feedbackFor(norm(mol({ formula: 'O3', shape: 'bent', pairs: [['O', 'O'], ['O', 'O']] })), { shape: 'bent', polarity: 'polar' }), /nonpolar/);
});

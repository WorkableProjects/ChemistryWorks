import test from 'node:test';
import assert from 'node:assert/strict';

const { normalizeTest, validateTest } = await import('../../js/lib/schema.js');
const { gradeQuestion, isAnswered, formatAnswer, correctAnswerText } = await import('../../js/lib/grading.js');
await import('../../js/lib/qtypes/index.js');
const I = await import('../../js/lib/qtypes/imf.js');

const mk = (extra = {}) => ({ id: 'i1', type: 'imf', text: 'Forces.', points: 10, mode: 'strongest', substances: [{ formula: 'CH4' }, { formula: 'HCl' }, { formula: 'CH3OH' }], ...extra });
const rank = (formulas, extra = {}) => mk({ mode: 'rank', substances: formulas.map((formula) => ({ formula })), ...extra });
const norm = (q) => normalizeTest({ code: 'TT', title: 'T', questions: [q] }).questions[0];
const errs = (q) => validateTest(normalizeTest({ code: 'TT', title: 'T', questions: [q] })).errors;
const grade = (q, a) => gradeQuestion(norm(q), a);

const RULES = [
  ['CH4', 'london'], ['Ne', 'london'], ['I2', 'london'], ['CO2', 'london'], ['CCl4', 'london'], ['C8H18', 'london'], ['BF3', 'london'],
  ['HCl', 'dipole'], ['SO2', 'dipole'], ['CH3Cl', 'dipole'], ['H2S', 'dipole'], ['C3H6O', 'dipole'], ['CH3OCH3', 'dipole'], ['ICl', 'dipole'],
  ['H2O', 'hbond'], ['NH3', 'hbond'], ['HF', 'hbond'], ['CH3OH', 'hbond'], ['C2H5OH', 'hbond'], ['CH3COOH', 'hbond'],
  ['NaCl', 'iondipole'], ['CaCl2', 'iondipole'], ['KNO3', 'iondipole'], ['Mg(OH)2', 'iondipole'], ['NH4Cl', 'iondipole'],
  ['H₂O', 'hbond'],
];
for (const [formula, expected] of RULES) {
  test(`strongest force of ${formula} is ${expected}`, () => assert.equal(I.imfOf({ formula }), expected));
}

test('a substance not in the table has no force until the editor sets one', () => {
  assert.equal(I.imfOf({ formula: 'C2H4F2' }), '');
  assert.equal(I.imfOf({ formula: 'C2H4F2', imf: 'dipole' }), 'dipole');
  assert.equal(I.imfOf({ formula: 'CH4', imf: 'dipole' }), 'dipole', 'an override beats the rules');
  assert.equal(I.imfOf({ formula: 'CH4', imf: 'nonsense' }), 'london');
  assert.equal(I.imfOf(null), '');
});

test('boiling point: override, table, or null', () => {
  assert.equal(I.bpOf({ formula: 'H2O' }), 100);
  assert.equal(I.bpOf({ formula: 'H2O', bp: 98 }), 98);
  assert.equal(I.bpOf({ formula: 'XeF9' }), null);
  assert.equal(I.bpOf({ formula: 'XeF9', bp: '12' }), 12);
});

test('labels use the table name unless one is given', () => {
  assert.equal(I.substanceLabel({ formula: 'CH3OH' }), 'CH3OH (methanol)');
  assert.equal(I.substanceLabel({ formula: 'CH3OH', name: 'wood alcohol' }), 'CH3OH (wood alcohol)');
  assert.equal(I.substanceLabel({ formula: 'XeF9' }), 'XeF9');
});

test('strongest mode grading is the share of substances right', () => {
  const q = mk();
  assert.equal(grade(q, { imf: ['london', 'dipole', 'hbond'] }).pointsEarned, 10);
  assert.ok(Math.abs(grade(q, { imf: ['london', 'dipole', 'london'] }).pointsEarned - 6.67) < 0.01);
  assert.equal(grade(q, { imf: ['hbond', 'hbond', 'dipole'] }).pointsEarned, 0);
  assert.equal(grade(q, { imf: ['london', '', ''] }).isCorrect, false);
});

test('rank key sorts by boiling point and the reason follows the forces', () => {
  const q = norm(rank(['H2O', 'CH4', 'HCl', 'CH3OH']));
  assert.deepEqual(I.rankKey(q), ['1', '2', '3', '0']);
  assert.equal(I.reasonKey(q), 'type');
  const same = norm(rank(['CH4', 'C2H6', 'C3H8', 'C4H10']));
  assert.deepEqual(I.rankKey(same), ['0', '1', '2', '3']);
  assert.equal(I.reasonKey(same), 'size');
  assert.equal(I.reasonKey(norm(rank(['HCl', 'HBr', 'HI']))), 'size');
  assert.equal(I.reasonKey(norm(rank(['Ne', 'HCl']))), 'type');
  assert.deepEqual(I.rankKey(norm(rank(['HF', 'HCl', 'HBr', 'HI']))), ['1', '2', '3', '0']);
});

test('rank grading: order 0.7 and reason 0.3', () => {
  const q = rank(['H2O', 'CH4', 'HCl']);
  assert.deepEqual(I.rankKey(norm(q)), ['1', '2', '0']);
  assert.equal(grade(q, { order: ['1', '2', '0'], reason: 'type' }).pointsEarned, 10);
  assert.equal(grade(q, { order: ['1', '2', '0'], reason: 'size' }).pointsEarned, 7);
  assert.equal(grade(q, { reason: 'type' }).pointsEarned, 3);
  assert.equal(grade(q, { order: ['0', '1', '2'], reason: 'covalent' }).pointsEarned, 0);
  assert.equal(grade(q, { order: ['1', '0', '2'], reason: 'type' }).isCorrect, false);
});

test('rank overrides: own boiling point and force', () => {
  const q = norm({ ...rank(['XeF9', 'CH4']), substances: [{ formula: 'XeF9', bp: -50, imf: 'london' }, { formula: 'CH4' }] });
  assert.deepEqual(I.rankKey(q), ['1', '0']);
  assert.deepEqual(errs({ ...rank(['XeF9', 'CH4']), substances: [{ formula: 'XeF9', bp: -50, imf: 'london' }, { formula: 'CH4' }] }), []);
});

test('validation', () => {
  assert.deepEqual(errs(mk()), []);
  assert.deepEqual(errs(rank(['H2O', 'CH4'])), []);
  assert.match(errs(mk({ substances: [] })).join(), /at least 1 substance/);
  assert.match(errs(rank(['H2O'])).join(), /at least 2 substances/);
  assert.match(errs(mk({ substances: [{ formula: 'XeF9' }] })).join(), /not in the substance table/);
  assert.match(errs(rank(['H2O', 'XeF9'])).join(), /XeF9 needs a boiling point/);
  assert.match(errs(mk({ substances: [{ formula: '' }] })).join(), /needs a formula/);
  assert.match(errs(rank(['CO2', 'CO2'])).join(), /same boiling point/);
});

test('text: format, key, answered', () => {
  const q = norm(mk());
  assert.equal(correctAnswerText(q), 'CH4: london dispersion; HCl: dipole–dipole; CH3OH: hydrogen bonding');
  assert.equal(formatAnswer(q, { imf: ['hbond', '', 'london'] }), 'CH4: hydrogen bonding; HCl: —; CH3OH: london dispersion');
  const r = norm(rank(['H2O', 'CH4', 'HCl']));
  assert.equal(correctAnswerText(r), 'CH4 → HCl → H2O; because: a stronger type of intermolecular force');
  assert.equal(formatAnswer(r, { order: ['1', '0'], reason: 'covalent' }), 'CH4 → H2O; because: stronger covalent bonds inside the molecules');
  assert.equal(isAnswered(q, { imf: ['', '', ''] }), false);
  assert.equal(isAnswered(r, { reason: 'size' }), true);
});

test('feedback names the misconception', () => {
  const q = norm(mk());
  assert.match(I.feedbackFor(q, { imf: ['hbond', 'dipole', 'hbond'] }), /CH4: Hydrogen bonding needs hydrogen bonded directly to nitrogen, oxygen or fluorine/);
  assert.match(I.feedbackFor(q, { imf: ['london', 'dipole', 'london'] }), /CH3OH: London forces act in every substance/);
  assert.match(I.feedbackFor(q, { imf: ['london', 'london', 'hbond'] }), /HCl: London forces act in every substance, but here a stronger force is present. The molecule is polar/);
  assert.equal(I.feedbackFor(q, { imf: ['london', 'dipole', 'hbond'] }), '');
  const r = norm(rank(['H2O', 'CH4', 'HCl']));
  assert.match(I.feedbackFor(r, { order: ['0', '1', '2'], reason: 'covalent' }), /stronger attraction between molecules means a higher boiling point.*does not break the bonds inside molecules/);
  assert.match(I.feedbackFor(r, { order: ['1', '2', '0'], reason: 'size' }), /compare the types first/);
  assert.match(I.feedbackFor(norm(rank(['CH4', 'C2H6'])), { order: ['0', '1'], reason: 'type' }), /larger one, with more electrons/);
});

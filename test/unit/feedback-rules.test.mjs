// Targeted wrong-answer feedback, teacher mappings, worked solutions and retry-similar (#92).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  builtinTip, feedbackTip, teacherTip, matchesWrongAnswer, namingTip, parseIonic, unitTip, sigFigTip, partVisible, timingOf,
} from '../../js/lib/feedback-rules.js';
import { solutionText, hasSolution } from '../../js/lib/solutions.js';
import { newVariant, pickSimilar, canRetry, sameTagCandidates } from '../../js/lib/retry-similar.js';
import { normalizeTest, validateTest } from '../../js/lib/schema.js';

const formulaQ = (key) => ({ type: 'formula', correctAnswer: key });
const id = (q, a) => builtinTip(q, a)?.id ?? null;

test('ionic formulas: charges must add to zero', () => {
  assert.equal(builtinTip(formulaQ('Al2O3'), 'AlO').message, 'Charges must add to zero: Al³⁺ and O²⁻ need a 2:3 ratio.');
  assert.equal(id(formulaQ('MgCl2'), 'MgCl'), 'ionic-charges');
  assert.equal(id(formulaQ('Na2O'), 'NaO'), 'ionic-charges');
  assert.equal(id(formulaQ('Ca(OH)2'), 'CaOH'), 'ionic-charges');
  assert.equal(id(formulaQ('Al2(SO4)3'), 'AlSO4'), 'ionic-charges');
  assert.equal(id(formulaQ('Al2O3'), 'Al2O3'), null);
  assert.equal(id(formulaQ('NaCl'), 'NaCl'), null);
  assert.equal(id(formulaQ('Mg(OH)2'), 'Mg(OH)2'), null);
});

test('ionic formulas: lowest ratio, subscripts and non-ionic text', () => {
  assert.equal(id(formulaQ('MgO'), 'Mg2O2'), 'ionic-lowest-ratio');
  assert.equal(id(formulaQ('H2O'), 'H2O2'), null); // not a cation + anion pair
  assert.equal(id(formulaQ('CO2'), 'CO'), null);
  assert.equal(parseIonic('Ca(OH)2').length, 2);
  assert.equal(parseIonic('Zz9'), null);
  assert.equal(parseIonic(''), null);
});

test('ionic compound builder answers', () => {
  const q = { type: 'ionicformula', cation: 'Al3+', anion: 'O2-', ions: [{ id: 'Al3+', symbol: 'Al', charge: 3 }, { id: 'O2-', symbol: 'O', charge: -2 }] };
  assert.equal(id(q, { cation: 'Al3+', anion: 'O2-', nCation: 1, nAnion: 1 }), 'ionic-charges');
  assert.equal(id(q, { cation: 'Al3+', anion: 'O2-', nCation: 4, nAnion: 6 }), 'ionic-lowest-ratio');
  assert.equal(id(q, { cation: 'Al3+', anion: 'O2-', nCation: 2, nAnion: 3 }), null);
  assert.equal(id(q, { cation: 'Al3+', anion: 'O2-', nCation: 0, nAnion: 3 }), null);
});

test('naming: Roman numerals, endings, prefixes', () => {
  const nm = (given, key) => namingTip(given, [key])?.id ?? null;
  assert.equal(nm('iron chloride', 'iron(III) chloride'), 'naming-roman-missing');
  assert.equal(nm('Iron (II) chloride', 'iron(III) chloride'), 'naming-roman-wrong');
  assert.equal(nm('sodium sulfide', 'sodium sulfate'), 'naming-ending');
  assert.equal(nm('potassium nitrite', 'potassium nitrate'), 'naming-ending');
  assert.equal(nm('disodium chloride', 'sodium chloride'), 'naming-prefix');
  assert.equal(nm('calcium dichloride', 'calcium chloride'), 'naming-prefix');
  assert.equal(nm('sodium chloride', 'sodium chloride'), null);
  assert.equal(nm('carbon dioxide', 'carbon dioxide'), null);
  assert.equal(nm('banana', 'sodium chloride'), null);
  assert.equal(nm('', 'sodium chloride'), null);
});

test('naming question types use the rules', () => {
  assert.equal(id({ type: 'naming', direction: 'toName', answers: ['copper(II) sulfate'] }, 'copper sulfate'), 'naming-roman-missing');
  assert.equal(id({ type: 'naming', direction: 'toFormula', answers: ['Al2O3'] }, 'AlO'), 'ionic-charges');
});

test('sig figs: right value, wrong count', () => {
  assert.equal(sigFigTip('4.5', 4.50, 3).id, 'sigfigs-count');
  assert.match(sigFigTip('4.5', 4.50, 3).message, /needs 3 significant figures\. You gave 2/);
  assert.equal(sigFigTip('4.50', 4.5, 3), null);
  assert.equal(sigFigTip('9.99', 4.5, 3), null);
  assert.equal(id({ type: 'sigfigs', answer: 0.0045, sigFigs: 3 }, '0.0045'), 'sigfigs-count');
  assert.equal(sigFigTip('abc', 1, 3), null);
});

test('units: wrong unit and powers of ten', () => {
  assert.equal(unitTip('2.5 mL', 2.5, 'L').id, 'unit-wrong');
  assert.equal(unitTip('2.5 L', 2.5, 'L'), null);
  assert.equal(unitTip('2500', 2.5, 'L').id, 'unit-power-3');
  assert.match(unitTip('0.0025', 2.5, 'L').message, /thousand times too small/);
  assert.equal(unitTip('2500000', 2.5, 'L').id, 'unit-power-6');
  assert.equal(unitTip('25', 2.5, 'L').id, 'unit-power-10');
  assert.equal(unitTip('7', 2.5, 'L'), null);
  assert.equal(id({ type: 'numeric', correctAnswer: 0.5, unit: 'L' }, '500'), 'unit-power-3');
  assert.equal(id({ type: 'dimensional', answer: { value: 12, unit: 'g/mol' } }, { value: '12', unit: 'kg/mol' }), 'unit-wrong');
  assert.equal(id({ type: 'dimensional', answer: { value: 12, unit: 'g/mol' } }, { value: '12', unit: 'g mol^-1' }), null);
});

test('unknown types and bad input give no tip and never throw', () => {
  assert.equal(builtinTip({ type: 'mcq' }, 'a'), null);
  assert.equal(builtinTip(null, 'a'), null);
  assert.equal(builtinTip(formulaQ('H2O'), null), null);
  assert.equal(builtinTip(formulaQ('H2O'), { weird: 1 }), null);
});

test('teacher mappings: formulas compare normalised', () => {
  const q = { type: 'formula', correctAnswer: 'Al2O3', wrongAnswers: [{ match: 'AlO', message: 'Balance the charges.' }] };
  assert.equal(teacherTip(q, 'AlO').message, 'Balance the charges.');
  assert.equal(teacherTip(q, ' Al O ')?.message, 'Balance the charges.');
  assert.equal(teacherTip(q, 'Al2O3'), null);
  assert.equal(matchesWrongAnswer(q, 'Al2O', 'Al_2O'), false);
});

test('teacher mappings: numbers within 1 percent, text case-insensitive', () => {
  const n = { type: 'numeric', unit: 'g', correctAnswer: 10, wrongAnswers: [{ match: '100', message: 'Moved the decimal.' }] };
  assert.ok(teacherTip(n, '100'));
  assert.ok(teacherTip(n, '100.5 g'));
  assert.equal(teacherTip(n, '102'), null);
  const s = { type: 'short', wrongAnswers: [{ match: 'Oxygen', message: 'That is the gas, not the element symbol.' }] };
  assert.ok(teacherTip(s, '  oxygen '));
  assert.equal(teacherTip(s, 'oxy'), null);
  assert.equal(teacherTip({ type: 'short', wrongAnswers: [{ match: '', message: 'x' }] }, 'a'), null);
});

test('feedbackTip prefers the teacher mapping', () => {
  const q = { type: 'formula', correctAnswer: 'Al2O3', wrongAnswers: [{ match: 'AlO', message: 'Mine' }] };
  assert.deepEqual(feedbackTip(q, 'AlO'), { id: 'teacher-0', message: 'Mine', source: 'teacher' });
  const q2 = formulaQ('Al2O3');
  assert.equal(feedbackTip(q2, 'AlO').source, 'builtin');
  assert.equal(feedbackTip(q2, 'Al2O3'), null);
});

test('timing: defaults, immediate, release and never', () => {
  const base = { showResults: true, showCorrectAnswers: true };
  assert.deepEqual(timingOf(base), { solutions: 'release', wrongAnswerTips: 'release', retrySimilar: 'release' });
  assert.equal(partVisible(base, 'solutions', { released: false }), false);
  assert.equal(partVisible(base, 'solutions', { released: true }), true);
  const imm = { ...base, feedbackTiming: { solutions: 'immediate', wrongAnswerTips: 'never' } };
  assert.equal(partVisible(imm, 'solutions'), true);
  assert.equal(partVisible(imm, 'wrongAnswerTips', { released: true }), false);
  assert.equal(partVisible({ ...imm, showResults: false }, 'solutions'), false);
  assert.equal(partVisible({ ...imm, showCorrectAnswers: false }, 'solutions'), false);
});

test('worked solutions: substitute the student numbers', () => {
  const q = { id: 'a1', type: 'numeric', text: 'x', correctAnswer: 0, solution: 'Divide {m} g by {M} g/mol. Answer: {answer}', variables: { m: { pick: [12] }, M: { pick: [4] } }, answerFormula: 'm / M' };
  assert.equal(hasSolution(q), true);
  assert.equal(solutionText(q, { seed: 's' }), 'Divide 12 g by 4 g/mol. Answer: 3');
  // an instance that was already drawn keeps its own numbers
  const drawn = { ...q, solution: 'Divide 5 g by 5 g/mol.', drawn: { m: 5 }, correctAnswer: 1 };
  assert.equal(solutionText(drawn, { seed: 'other' }), 'Divide 5 g by 5 g/mol.');
  // same seed, same numbers
  const r = { id: 'a2', type: 'numeric', correctAnswer: 0, solution: 'Mass {m}', variables: { m: { min: 1, max: 100, step: 1 } } };
  assert.equal(solutionText(r, { seed: 'x' }), solutionText(r, { seed: 'x' }));
  assert.equal(solutionText({ id: 'p', type: 'mcq' }), '');
  assert.equal(solutionText({ id: 'p', solution: 'LaTeX $\\frac{a}{b}$' }), 'LaTeX $\\frac{a}{b}$');
});

test('retry similar: new variant, same-tag pick, hidden when none', () => {
  const alg = { id: 'a', type: 'numeric', text: 'Mass {m}', correctAnswer: 0, variables: { m: { min: 1, max: 1000, step: 1 } }, answerFormula: 'm * 2', tags: ['t1'] };
  const v1 = newVariant(alg, '1');
  const v2 = newVariant(alg, '2');
  assert.ok(v1 && v2);
  assert.ok(v1.drawn && v1.text.startsWith('Mass '));
  assert.notEqual(v1.text + v1.correctAnswer, v2.text + v2.correctAnswer);
  assert.equal(newVariant({ id: 'x', type: 'mcq' }), null);
  const bank = { questions: [{ id: 'b', type: 'formula', tags: ['t2'] }, { id: 'c', type: 'formula', tags: ['t2', 't3'] }, { id: 'd', type: 'short', tags: ['t2'] }, { id: 'e', type: 'formula' }] };
  const missed = { id: 'b', type: 'formula', tags: ['t2'] };
  assert.deepEqual(sameTagCandidates(missed, [bank]).map((q) => q.id), ['c']); // not itself, not teacher-graded
  assert.equal(pickSimilar(missed, [bank]).id, 'c');
  assert.equal(pickSimilar(missed, [{ questions: [] }]), null);
  assert.equal(canRetry(missed, [bank]), true);
  assert.equal(canRetry({ id: 'z', type: 'formula', tags: ['none'] }, [bank]), false);
  assert.equal(canRetry({ id: 'z', type: 'formula' }, [bank]), false);
  assert.equal(canRetry(alg, []), true);
});

test('schema normalises solution, wrongAnswers and feedbackTiming', () => {
  const t = normalizeTest({
    code: 'FB1', title: 'T', feedbackTiming: { solutions: 'immediate', retrySimilar: 'bogus' },
    questions: [{ id: 'q1', type: 'formula', text: 'x', points: 1, correctAnswer: 'H2O', solution: '  ', wrongAnswers: [{ match: ' AlO ', message: ' Hi ' }, { match: '', message: 'x' }, 'bad'] },
      { id: 'q2', type: 'formula', text: 'x', points: 1, correctAnswer: 'H2O', solution: 'Step 1' }],
  });
  assert.deepEqual(t.feedbackTiming, { solutions: 'immediate', wrongAnswerTips: 'release', retrySimilar: 'release' });
  assert.equal('solution' in t.questions[0], false);
  assert.deepEqual(t.questions[0].wrongAnswers, [{ match: 'AlO', message: 'Hi' }]);
  assert.equal(t.questions[1].solution, 'Step 1');
  assert.equal(validateTest(t).valid, true);
  const plain = normalizeTest({ code: 'FB2', title: 'T', questions: [] });
  assert.equal('feedbackTiming' in plain, false);
  const bad = validateTest({ ...t, questions: [{ ...t.questions[1], wrongAnswers: [{ match: 'a' }] }] });
  assert.equal(bad.valid, false);
});

// Carry-forward step grading (js/lib/stepcredit.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const { gradeChain, parseNumberText, parseText, closeTo, stepMessages } = await import('../../js/lib/stepcredit.js');

// moles = mass / M ; double = moles * 2
const chain = (answers, extra = {}) => [
  { id: 'M', label: 'Molar mass', fix: 'add the atomic masses.', expected: () => 18, got: answers.M },
  { id: 'n', label: 'Moles', fix: 'divide the mass by the molar mass.', expected: (p) => 36 / p.M, got: answers.n },
  { id: 'out', label: 'Answer', weight: 2, expected: (p) => p.n * 2, got: answers.out, ...extra },
];

test('parseNumberText reads decimals, exponents, fractions and rejects the rest', () => {
  assert.equal(parseNumberText('1.5'), 1.5);
  assert.equal(parseNumberText(' 2 '), 2);
  assert.equal(parseNumberText('6.02e23'), 6.02e23);
  assert.equal(parseNumberText('6.02 × 10^23'), 6.02e23);
  assert.equal(parseNumberText('-3'), -3);
  assert.equal(parseNumberText('3/2'), 1.5);
  assert.equal(parseNumberText('1/0'), null);
  assert.equal(parseNumberText(''), null);
  assert.equal(parseNumberText('abc'), null);
  assert.equal(parseNumberText(undefined), null);
  assert.equal(parseNumberText(7), 7);
  assert.equal(parseText('  C2H6 '), 'C2H6');
  assert.equal(parseText('  '), null);
});

test('closeTo: relative percent tolerance and an absolute tolerance', () => {
  assert.equal(closeTo(100, 100.9), true);
  assert.equal(closeTo(100, 101.5), false);
  assert.equal(closeTo(100, 101.5, 2), true);
  assert.equal(closeTo(1.5, 1.49, 0, 0.02), true);
  assert.equal(closeTo(1.5, 1.4, 0, 0.02), false);
  assert.equal(closeTo(NaN, 1), false);
});

test('a fully correct chain scores 1', () => {
  const r = gradeChain(chain({ M: '18', n: '2', out: '4' }));
  assert.equal(r.fraction, 1);
  assert.equal(r.full, true);
  assert.deepEqual(r.steps.map((s) => s.ok), [true, true, true]);
  assert.deepEqual(r.steps.map((s) => s.carried), [false, false, false]);
});

test('carry-forward: a wrong first value followed by correct math loses only that step', () => {
  const r = gradeChain(chain({ M: '20', n: '1.8', out: '3.6' }));
  assert.deepEqual(r.steps.map((s) => s.ok), [false, true, true]);
  assert.deepEqual(r.steps.map((s) => s.carried), [false, true, true]);
  assert.equal(r.fraction, 3 / 4);
  assert.equal(r.full, false);
  assert.equal(r.steps[1].keyExpected, 2);
  assert.equal(r.steps[1].expected, 1.8);
});

test('carry-forward: wrong math on a later step loses that step even when the earlier answer was wrong', () => {
  const r = gradeChain(chain({ M: '20', n: '1.8', out: '4' }));
  assert.deepEqual(r.steps.map((s) => s.ok), [false, true, false]);
  assert.equal(r.fraction, 1 / 4);
});

test('a blank step earns nothing but later steps are still judged against the correct value', () => {
  const r = gradeChain(chain({ M: '', n: '2', out: '4' }));
  assert.deepEqual(r.steps.map((s) => s.ok), [false, true, true]);
  assert.equal(r.steps[0].blank, true);
  assert.equal(r.fraction, 3 / 4);
});

test('a blank answer scores 0', () => {
  const r = gradeChain(chain({}));
  assert.equal(r.fraction, 0);
  assert.equal(r.full, false);
});

test('the tolerance is a relative percent (default 1)', () => {
  assert.equal(gradeChain(chain({ M: '18.1', n: '2', out: '4' })).steps[0].ok, true);
  assert.equal(gradeChain(chain({ M: '18.5', n: '2', out: '4' })).steps[0].ok, false);
  assert.equal(gradeChain(chain({ M: '18.5', n: '2', out: '4' }), { tolerance: 5 }).steps[0].ok, true);
});

test('significant figures: a right number with the wrong digit count earns half credit on that step', () => {
  const ok = gradeChain(chain({ M: '18', n: '2', out: '4.00' }, { sigFigs: 3 }));
  assert.equal(ok.fraction, 1);
  const half = gradeChain(chain({ M: '18', n: '2', out: '4.0' }, { sigFigs: 3 }));
  assert.equal(half.steps[2].ok, true);
  assert.equal(half.steps[2].sig, false);
  assert.equal(half.steps[2].credit, 0.5);
  assert.equal(half.fraction, 3 / 4);
  assert.equal(half.full, false);
});

test('a custom check and parse handle non-numeric steps', () => {
  const steps = [{ id: 'f', expected: () => ['CH4', 'CH4'], got: ' ch4', parse: parseText, check: (e, g) => e.includes(g.toUpperCase()) }];
  assert.equal(gradeChain(steps).fraction, 1);
});

test('expected that throws or returns null is never credited', () => {
  const steps = [{ id: 'a', expected: () => { throw new Error('x'); }, got: '1' }, { id: 'b', expected: () => null, got: '1' }];
  const r = gradeChain(steps);
  assert.equal(r.fraction, 0);
});

test('stepMessages names each step that went wrong', () => {
  const specs = chain({ M: '20', n: '1.8', out: '9' });
  const messages = stepMessages(specs, gradeChain(specs));
  assert.equal(messages.length, 3);
  assert.match(messages[0].message, /^Step 1, molar mass: add the atomic masses\.$/);
  assert.match(messages[1].message, /^Step 2, moles: correct for the value you used earlier/);
  assert.match(messages[2].message, /^Step 3, answer: not right\.$/);
  assert.deepEqual(stepMessages(chain({ M: '18', n: '2', out: '4' }), gradeChain(chain({ M: '18', n: '2', out: '4' }))), []);
});

test('stepMessages: a message hook and a blank step', () => {
  const specs = [
    { id: 'a', label: 'First', expected: () => 1, got: '', fix: 'x' },
    { id: 'b', label: 'Second', expected: () => 2, got: '3', message: ({ got, expected }) => `you wrote ${got}, not ${expected}` },
  ];
  const m = stepMessages(specs, gradeChain(specs));
  assert.equal(m[0].message, 'Step 1, first: no answer.');
  assert.equal(m[1].message, 'Step 2, second: you wrote 3, not 2');
});

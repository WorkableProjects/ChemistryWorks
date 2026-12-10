// Comfort options (#94): formula-to-speech. speakableText turns chemistry into words a speech engine says correctly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakableText as say, questionSpeech } from '../../js/views/tools/speech.js';

const CASES = [
  // formulas
  ['H2SO4', 'H two S O four'],
  ['H2O', 'H two O'],
  ['NaCl', 'N A C L'],
  ['CO2', 'C O two'],
  ['C6H12O6', 'C six H one two O six'],
  ['Mg(OH)2', 'M G O H two'],
  ['Al2(SO4)3', 'A L two S O four three'],
  ['CuSO4·5H2O', 'C U S O four dot five H two O'],
  ['H₂SO₄', 'H two S O four'],
  ['$\\ce{H2SO4}$', 'H two S O four'],
  // coefficients
  ['2H2O', 'two H two O'],
  ['2H2 + O2 -> 2H2O', 'two H two + O two yields two H two O'],
  // charges
  ['Ca2+', 'C A two plus'],
  ['Fe3+', 'F E three plus'],
  ['Na+ and Cl-', 'N A plus and C L minus'],
  ['NH4+', 'N H four plus'],
  ['O2-', 'O two minus'],
  ['OH-', 'O H minus'],
  ['SO4^2-', 'S O four two minus'],
  ['SO₄²⁻', 'S O four two minus'],
  ['Ca²⁺', 'Ca two plus'],
  // states
  ['NaCl(aq)', 'N A C L aqueous'],
  ['CO2(g) + H2O(l)', 'C O two gas + H two O liquid'],
  ['NaCl (s)', 'N A C L solid'],
  // arrows
  ['A → B', 'A yields B'],
  ['N2 + 3H2 → 2NH3', 'N two + three H two yields two N H three'],
  ['H2O <=> H+ + OH-', 'H two O is in equilibrium with H plus + O H minus'],
  ['2 H2O ⇌ H3O+ + OH-', '2 H two O is in equilibrium with H three O plus + O H minus'],
  // words must stay words
  ['The pH is 7.', 'The pH is 7.'],
  ['Water is wet.', 'Water is wet.'],
  ['Which element is He or In?', 'Which element is He or In?'],
  ['What is I?', 'What is I?'],
  // maths
  ['$\\Delta H$ is $-92 \\text{ kJ}$', 'delta H is -92 kJ'],
  ['10^-3 mol', '10 to the minus 3 mol'],
  ['$\\frac{1}{2}$', '1 over 2'],
];

for (const [input, expected] of CASES) {
  test(`speaks ${JSON.stringify(input)}`, () => assert.equal(say(input), expected));
}

test('empty and odd input is safe', () => {
  assert.equal(say(''), '');
  assert.equal(say(null), '');
  assert.equal(say(undefined), '');
});

test('multiple choice is read with the option letters', () => {
  const spoken = questionSpeech({ type: 'mcq', text: 'Which is $\\ce{H2SO4}$?', options: [{ id: 'a', text: 'Sulfuric acid' }, { id: 'b', text: 'NaOH' }, { id: 'c', text: 'Ca2+' }] });
  assert.equal(spoken, 'Which is H two S O four? Option A. Sulfuric acid. Option B. N A O H. Option C. C A two plus.');
});

test('true or false is announced', () => assert.match(questionSpeech({ type: 'truefalse', text: 'NaCl is ionic.' }), /True or false\.$/));

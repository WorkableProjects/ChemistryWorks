// `empirical` question type: percent composition, empirical and molecular formulas, ratio rounding, carry-forward, algorithmic data.
import test from 'node:test';
import assert from 'node:assert/strict';

const E = await import('../../js/lib/qtypes/empirical.js');
const { instantiateSteps } = await import('../../js/lib/instantiate-steps.js');
const { seededRand } = await import('../../js/lib/algorithmic.js');
const { parseFormulaCounts } = await import('../../js/lib/chemfuncs.js');
const { normalizeTest, validateTest } = await import('../../js/lib/schema.js');
const { gradeQuestion } = await import('../../js/lib/grading.js');

const make = (over) => { const q = { id: 'e1', type: 'empirical', text: 'text {data}', points: 10, ...over }; E.def.normalize(q); return q; };
const errorsOf = (q) => { const e = []; E.def.validate(q, 'Q1', e); return e; };
const iron = (over = {}) => make({ mode: 'empirical', dataType: 'percent', data: [{ element: 'Fe', value: '69.94' }, { element: 'O', value: '30.06' }], ...over });
const steps = (r) => Object.fromEntries(r.graded.steps.map((s) => [s.id, s]));

test('multiplierFor: whole-number ratios, then the smallest multiplier for .5 .33 .25 .2', () => {
  assert.equal(E.multiplierFor([1, 2, 1]), 1);
  assert.equal(E.multiplierFor([1, 1.09]), 1);
  assert.equal(E.multiplierFor([1, 1.5]), 2);
  assert.equal(E.multiplierFor([1, 1.49]), 2);
  assert.equal(E.multiplierFor([1, 1.33]), 3);
  assert.equal(E.multiplierFor([1, 1.67]), 3);
  assert.equal(E.multiplierFor([1, 1.25]), 4);
  assert.equal(E.multiplierFor([1, 1.2]), 5);
  assert.equal(E.multiplierFor([1, 2.5, 1.5]), 2);
  assert.equal(E.multiplierFor([1, 1.5, 1.33]), 6);
  assert.equal(E.multiplierFor([1, NaN]), null);
  assert.equal(E.multiplierFor([]), 1);
});

test('percent composition: every element, with carry-forward from the molar mass', () => {
  const q = make({ mode: 'percent', formula: 'Ca(OH)2' });
  const key = E.keyValues(q);
  assert.ok(Math.abs(key.molarMass - 74.09) < 0.05);
  assert.ok(Math.abs(key.pct_Ca - 54.09) < 0.05);
  assert.ok(Math.abs(key.pct_O - 43.19) < 0.05);
  assert.ok(Math.abs(key.pct_H - 2.72) < 0.05);
  assert.equal(E.def.grade(q, E.def.correctAnswer(q)).full, true);
  // a wrong molar mass followed by percents worked out from it loses only the molar mass step
  const M = 80;
  const a = { molarMass: String(M), pct_Ca: String((40.078 / M) * 100), pct_O: String((31.998 / M) * 100), pct_H: String((2.016 / M) * 100) };
  const r = E.gradeSteps(q, a);
  assert.deepEqual(r.graded.steps.map((s) => s.ok), [false, true, true, true]);
  assert.ok(Math.abs(r.fraction - 3 / 4) < 1e-9);
  assert.match(E.feedback(q, a)[0].message, /^Step 1, molar mass of Ca\(OH\)2/);
});

test('percent composition: significant figures apply to the percent answers', () => {
  const q = make({ mode: 'percent', formula: 'NaCl', sigFigs: 3 });
  const good = E.def.correctAnswer(q);
  assert.equal(E.def.grade(q, good).full, true);
  assert.match(good.pct_Na, /^39\.3/);
  const r = E.gradeSteps(q, { ...good, pct_Na: '39.34' });
  assert.equal(steps(r).pct_Na.sig, false);
  assert.ok(r.fraction < 1);
});

test('empirical formula: the steps and the key', () => {
  const q = iron();
  assert.deepEqual(E.stepSpecs(q).map((s) => s.id), ['moles_Fe', 'moles_O', 'ratio_Fe', 'ratio_O', 'multiplier', 'formula']);
  const key = E.keyValues(q);
  assert.ok(Math.abs(key.ratio_O - 1.5) < 0.01);
  assert.equal(key.multiplier, 2);
  assert.deepEqual(key.formula, [{ Fe: 2, O: 3 }]);
  assert.equal(E.def.keyText(q), 'Fe2O3');
  assert.equal(E.def.grade(q, E.def.correctAnswer(q)).full, true);
});

test('rounding: 1.49 is written as 1.5, multiplied by 2, and the formula is right', () => {
  // an oxygen ratio of 1.49 (a little experimental error on Fe2O3)
  const q = iron({ data: [{ element: 'Fe', value: '70.00' }, { element: 'O', value: '29.84' }] });
  const key = E.keyValues(q);
  assert.ok(key.ratio_O > 1.485 && key.ratio_O < 1.495, `ratio ${key.ratio_O}`);
  const a = { moles_Fe: '1.2534', moles_O: '1.8651', ratio_Fe: '1', ratio_O: '1.5', multiplier: '2', formula: 'Fe2O3' };
  const r = E.gradeSteps(q, a);
  assert.equal(r.full, true, JSON.stringify(r.graded.steps.filter((s) => !s.ok)));
  assert.equal(E.def.grade(q, a).full, true);
  // 1.49 itself is accepted too
  assert.equal(E.def.grade(q, { ...a, ratio_O: '1.49' }).full, true);
});

test('rounding: 1.5 rounded to 2 shows the specific message, and later steps follow from it', () => {
  const q = iron();
  const a = { moles_Fe: '1.2523', moles_O: '1.8788', ratio_Fe: '1', ratio_O: '2', multiplier: '1', formula: 'FeO2' };
  const r = E.gradeSteps(q, a);
  const s = steps(r);
  assert.equal(s.ratio_O.ok, false);
  assert.equal(s.multiplier.ok, true, 'a whole ratio of 2 needs no multiplier');
  assert.equal(s.multiplier.carried, true);
  assert.equal(s.formula.ok, true);
  assert.equal(s.formula.carried, true);
  const notes = E.feedback(q, a);
  assert.equal(notes[0].id, 'ratio_O');
  assert.equal(notes[0].message, 'Step 4, ratio for O: 1.5 is not close to a whole number: multiply every ratio by 2.');
  assert.ok(r.fraction < 1 && r.fraction > 0.5);
});

test('rounding: leaving 1.5 as the multiplier 1 explains the multiplier step', () => {
  const q = iron();
  const a = { moles_Fe: '1.2523', moles_O: '1.8788', ratio_Fe: '1', ratio_O: '1.50', multiplier: '1', formula: 'FeO2' };
  const r = E.gradeSteps(q, a);
  const s = steps(r);
  assert.equal(s.ratio_O.ok, true);
  assert.equal(s.multiplier.ok, false);
  assert.equal(s.formula.ok, false, 'a rounded subscript is not carried forward');
  const note = E.feedback(q, a).find((n) => n.id === 'multiplier');
  assert.equal(note.message, 'Step 5, whole-number multiplier: 1.5 is not close to a whole number: multiply every ratio by 2.');
  // multiplier 3 turns 1.5 into 4.5
  const b = E.feedback(q, { ...a, multiplier: '3', formula: 'Fe3O5' }).find((n) => n.id === 'multiplier');
  assert.match(b.message, /4\.5 is not close to a whole number: multiply every ratio by 2\./);
  // a multiplier that works but is not the smallest
  const c = E.feedback(q, { ...a, multiplier: '4', formula: 'Fe4O6' }).find((n) => n.id === 'multiplier');
  assert.match(c.message, /smallest whole number/);
});

test('ratios near .33 and .25 need a multiplier of 3 and 4', () => {
  const three = make({ mode: 'empirical', dataType: 'mass', data: [{ element: 'C', value: '12.011' }, { element: 'H', value: '1.3433' }] });
  assert.equal(E.keyValues(three).multiplier, 3);
  assert.equal(E.def.keyText(three), 'C3H4');
  const four = make({ mode: 'empirical', dataType: 'mass', data: [{ element: 'C', value: '12.011' }, { element: 'H', value: '1.26' }] });
  assert.equal(E.keyValues(four).multiplier, 4);
  assert.equal(E.def.keyText(four), 'C4H5');
});

test('empirical: a wrong moles value followed by correct math loses only that step', () => {
  const q = iron();
  const a = { moles_Fe: '1.2523', moles_O: '1.5', ratio_Fe: '1.2523', ratio_O: '1.2', multiplier: '1', formula: 'FeO' };
  const r = E.gradeSteps(q, a);
  const s = steps(r);
  assert.equal(s.moles_O.ok, false);
  // the student divided by the wrong smallest value: not carried, but a consistent chain is
  const b = { moles_Fe: '1.2523', moles_O: '1.5', ratio_Fe: '1', ratio_O: '1.2', multiplier: '5', formula: 'Fe5O6' };
  const rb = E.gradeSteps(q, b);
  const t = steps(rb);
  assert.equal(t.moles_O.ok, false);
  assert.equal(t.ratio_Fe.ok, true);
  assert.equal(t.ratio_O.ok, true);
  assert.equal(t.ratio_O.carried, true);
  assert.equal(t.multiplier.ok, true);
  assert.equal(t.formula.ok, true);
  assert.equal(t.formula.carried, true);
  assert.ok(Math.abs(rb.fraction - 5 / 6) < 1e-9 || rb.fraction > 0.8, `got ${rb.fraction}`);
  assert.equal(rb.full, false);
});

test('the formula may be written in any element order and with subscripts of 1', () => {
  const q = iron();
  const good = E.def.correctAnswer(q);
  assert.equal(E.def.grade(q, { ...good, formula: 'O3Fe2' }).full, true);
  assert.equal(E.def.grade(q, { ...good, formula: 'Fe₂O₃' }).full, true);
  assert.equal(E.def.grade(q, { ...good, formula: 'Fe3O2' }).full, false);
  assert.equal(E.def.grade(q, { ...good, formula: 'nonsense' }).full, false);
});

test('empirical from masses and the guide switch', () => {
  const q = make({ mode: 'empirical', dataType: 'mass', data: [{ element: 'C', value: '2.40' }, { element: 'H', value: '0.60' }], guide: false });
  assert.deepEqual(Object.keys(E.def.correctAnswer(q)), ['formula']);
  assert.equal(E.def.keyText(q), 'CH3');
  assert.equal(E.def.grade(q, { formula: 'CH3' }).full, true);
  assert.deepEqual(E.def.grade(q, { formula: 'CH4' }), { fraction: 0, full: false });
  assert.equal(E.def.grade(q, { multiplier: '1' }).fraction, 0);
  const pct = make({ mode: 'percent', formula: 'H2O', guide: false });
  assert.deepEqual(Object.keys(E.def.correctAnswer(pct)), ['pct_H', 'pct_O']);
  assert.equal(E.def.grade(pct, E.def.correctAnswer(pct)).full, true);
  assert.equal(E.def.grade(pct, { pct_H: '11.2' }).fraction, 0);
});

test('molecular formula from the empirical formula and molar mass', () => {
  const q = make({ mode: 'molecular', empirical: 'CH2O', molarMass: '180.2' });
  assert.deepEqual(E.stepSpecs(q).map((s) => s.id), ['empiricalMass', 'multiplier', 'formula']);
  const key = E.keyValues(q);
  assert.equal(key.multiplier, 6);
  assert.equal(E.def.keyText(q), 'C6H12O6');
  assert.equal(E.def.grade(q, E.def.correctAnswer(q)).full, true);
  // a wrong empirical mass (28 instead of 30.03) gives a multiplier of 6 anyway; a worse one carries forward
  const a = { empiricalMass: '60', multiplier: '3', formula: 'C3H6O3' };
  const r = E.gradeSteps(q, a);
  const s = steps(r);
  assert.equal(s.empiricalMass.ok, false);
  assert.equal(s.multiplier.ok, true);
  assert.equal(s.multiplier.carried, true);
  assert.equal(s.formula.ok, true);
  assert.ok(Math.abs(r.fraction - 2 / 3) < 1e-9);
  // right multiplier, formula not multiplied
  const b = E.gradeSteps(q, { empiricalMass: '30.03', multiplier: '6', formula: 'CH2O' });
  assert.equal(steps(b).formula.ok, false);
});

test('algorithmic: a compound per student with measurements about 1 % off, always solvable to the true formula', () => {
  const step = instantiateSteps().find((s) => s.name === 'empirical');
  assert.ok(step, 'the empirical instantiate step is registered');
  const compounds = ['C6H12O6', 'C2H6', 'Fe2O3', 'C8H18', 'P4O10', 'H2O2', 'C4H10'];
  for (const dataType of ['percent', 'mass']) {
    const q0 = make({ mode: 'empirical', dataType, compounds, text: 'Analysis gave {data}.' });
    assert.deepEqual(errorsOf(q0), []);
    const seen = new Set();
    for (let i = 0; i < 60; i++) {
      const copy = { questions: [structuredClone(q0)] };
      step.fn(copy, { rand: seededRand(`seed${i}`) });
      const q = copy.questions[0];
      seen.add(q.drawn.compound);
      assert.match(q.text, /^Analysis gave .+\.$/);
      assert.ok(!q.text.includes('{data}'));
      const counts = parseFormulaCounts(q.drawn.compound);
      const g = Object.values(counts).reduce((a, b) => (b ? ((x, y) => { while (y) [x, y] = [y, x % y]; return x; })(a, b) : a), 0);
      const want = E.formulaFromCounts(Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v / g])));
      assert.equal(E.keyFormula(q), want, `${q.drawn.compound} ${JSON.stringify(q.data)}`);
      assert.equal(E.def.grade(q, E.def.correctAnswer(q)).full, true);
      // the data are close to the truth: each within about 2 % (percent, after the sample is rescaled to 100) of the exact value
      if (dataType === 'percent') {
        const M = Object.entries(counts).reduce((s, [el, n]) => s + n * E.keyValues(make({ mode: 'percent', formula: el })).molarMass, 0);
        for (const row of q.data) {
          const exact = (counts[row.element] * E.keyValues(make({ mode: 'percent', formula: row.element })).molarMass / M) * 100;
          assert.ok(Math.abs(Number(row.value) - exact) / exact < 0.021, `${row.element}: ${row.value} vs ${exact}`);
        }
      }
    }
    assert.ok(seen.size >= 5, 'several compounds are drawn');
  }
  const a = { questions: [structuredClone(make({ mode: 'empirical', compounds }))] }; const b = { questions: [structuredClone(make({ mode: 'empirical', compounds }))] };
  step.fn(a, { rand: seededRand('x') }); step.fn(b, { rand: seededRand('x') });
  assert.deepEqual(a.questions[0].data, b.questions[0].data);
});

test('algorithmic: molecular and percent modes', () => {
  const step = instantiateSteps().find((s) => s.name === 'empirical');
  const mol = make({ mode: 'molecular', compounds: ['C6H12O6', 'C2H4', 'C8H18', 'H2O2'], text: 'Empirical formula {empirical}, molar mass {molarMass}.' });
  assert.deepEqual(errorsOf(mol), []);
  for (let i = 0; i < 40; i++) {
    const copy = { questions: [structuredClone(mol)] };
    step.fn(copy, { rand: seededRand(`m${i}`) });
    const q = copy.questions[0];
    assert.equal(E.keyFormula(q), E.formulaFromCounts(parseFormulaCounts(q.drawn.compound)), q.drawn.compound);
    assert.equal(E.def.grade(q, E.def.correctAnswer(q)).full, true);
    assert.ok(!/[{}]/.test(q.text));
  }
  const pct = make({ mode: 'percent', compounds: ['NaCl', 'H2O', 'CO2'], text: 'Percent composition of {formula}.' });
  const copy = { questions: [structuredClone(pct)] };
  step.fn(copy, { rand: seededRand('p') });
  assert.equal(copy.questions[0].formula, copy.questions[0].drawn.compound);
  assert.equal(E.def.grade(copy.questions[0], E.def.correctAnswer(copy.questions[0])).full, true);
});

test('validate: reports what is wrong in plain words', () => {
  assert.deepEqual(errorsOf(iron()), []);
  assert.match(errorsOf(make({ mode: 'percent', formula: 'Zz9' })).join(), /formula that can be read/);
  assert.match(errorsOf(iron({ data: [{ element: 'Fe', value: '70' }] })).join(), /at least two elements/);
  assert.match(errorsOf(iron({ data: [{ element: 'Fe', value: '70' }, { element: 'Qq', value: '30' }] })).join(), /valid symbol/);
  assert.match(errorsOf(iron({ data: [{ element: 'Fe', value: '70' }, { element: 'O', value: '-3' }] })).join(), /positive number/);
  assert.match(errorsOf(make({ mode: 'molecular', empirical: 'CH2O', molarMass: '' })).join(), /molar mass/);
  assert.match(errorsOf(make({ mode: 'molecular', empirical: '', molarMass: '180' })).join(), /empirical formula/);
  assert.match(errorsOf(iron({ compounds: ['C6H12O6', 'Zz9'] })).join(), /“Zz9” is not a formula/);
  assert.match(errorsOf(iron({ compounds: ['C12H22O11'] })).join(), /too large/);
  assert.equal(E.recoverable('C6H12O6'), true);
  assert.equal(E.recoverable('C8H18'), true);
  assert.match(errorsOf(iron({ tolerance: -2 })).join(), /tolerance/);
  // ratios that never become whole
  assert.match(errorsOf(iron({ dataType: 'mass', data: [{ element: 'C', value: '12.011' }, { element: 'H', value: '1.2' }, { element: 'O', value: '17.3' }] })).join(), /whole-number formula/);
});

test('normalize, template, format, keyText and isAnswered', () => {
  const q = make({ mode: 'bad', compounds: 'C2H6, CH4\nC3H8' });
  assert.equal(q.mode, 'percent');
  assert.deepEqual(q.compounds, ['C2H6', 'CH4', 'C3H8']);
  assert.equal(q.guide, true);
  assert.equal(make({ guide: false }).guide, false);
  const t = E.def.blank({ id: 'b', type: 'empirical', text: '', points: 1 });
  E.def.normalize(t);
  assert.deepEqual(errorsOf(t), []);
  const test = normalizeTest({ code: 'EMP', title: 'Emp', questions: [t] });
  assert.deepEqual(validateTest(test).errors, []);
  assert.equal(gradeQuestion(test.questions[0], E.def.correctAnswer(test.questions[0])).isCorrect, true);
  const p = iron();
  assert.equal(E.def.isAnswered(p, {}), false);
  assert.equal(E.def.isAnswered(p, { multiplier: '2' }), true);
  assert.equal(E.def.format(p, {}), '—');
  assert.match(E.def.format(p, { ratio_O: '1.5', formula: 'Fe2O3' }), /Ratio for O: 1\.5; Empirical formula: Fe2O3/);
  assert.deepEqual(E.def.grade(p, {}), { fraction: 0, full: false });
});

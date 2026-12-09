// `stoich` question type: balancing, every mode, carry-forward grading, sig figs, the step guide switch, algorithmic values.
import test from 'node:test';
import assert from 'node:assert/strict';

const S = await import('../../js/lib/qtypes/stoich.js');
const { instantiateSteps } = await import('../../js/lib/instantiate-steps.js');
const { seededRand } = await import('../../js/lib/algorithmic.js');
const { gradeQuestion } = await import('../../js/lib/grading.js');
const { normalizeTest, validateTest } = await import('../../js/lib/schema.js');

const make = (over) => { const q = { id: 's1', type: 'stoich', text: 't', points: 10, ...over }; S.def.normalize(q); return q; };
const water = (over = {}) => make({ equation: 'H2 + O2 -> H2O', mode: 'mass-mass', given: { species: 'H2', value: '4.00', unit: 'g' }, target: 'H2O', ...over });
const errorsOf = (q) => { const e = []; S.def.validate(q, 'Q1', e); return e; };

test('balanceEquation: textbook equations', () => {
  const cases = [
    ['H2 + O2 -> H2O', [2, 1, 2]],
    ['N2 + H2 -> NH3', [1, 3, 2]],
    ['CH4 + O2 -> CO2 + H2O', [1, 2, 1, 2]],
    ['C3H8 + O2 -> CO2 + H2O', [1, 5, 3, 4]],
    ['C2H6 + O2 -> CO2 + H2O', [2, 7, 4, 6]],
    ['C6H12O6 + O2 -> CO2 + H2O', [1, 6, 6, 6]],
    ['Fe + O2 -> Fe2O3', [4, 3, 2]],
    ['Al + Fe2O3 -> Al2O3 + Fe', [2, 1, 1, 2]],
    ['Al + HCl -> AlCl3 + H2', [2, 6, 2, 3]],
    ['KClO3 -> KCl + O2', [2, 2, 3]],
    ['Na + H2O -> NaOH + H2', [2, 2, 2, 1]],
    ['Ca(OH)2 + H3PO4 -> Ca3(PO4)2 + H2O', [3, 2, 1, 6]],
    ['Pb(NO3)2 + KI -> PbI2 + KNO3', [1, 2, 1, 2]],
    ['Fe2O3 + CO -> Fe + CO2', [1, 3, 2, 3]],
    ['Mg + O2 -> MgO', [2, 1, 2]],
    ['CaCO3 -> CaO + CO2', [1, 1, 1]],
    ['C4H10 + O2 → CO2 + H2O', [2, 13, 8, 10]],
    ['2H2 + O2 = 2H2O', [2, 1, 2]],
    ['Cu + AgNO3 => Cu(NO3)2 + Ag', [1, 2, 1, 2]],
    ['CuSO4.5H2O -> CuSO4 + H2O', [1, 1, 5]],
  ];
  for (const [eq, want] of cases) assert.deepEqual(S.balanceEquation(eq)?.coefficients, want, eq);
});

test('balanceEquation: unbalanceable or unreadable equations give null', () => {
  for (const eq of ['', 'H2', 'H2 + O2', 'H2 -> O2', 'H2O -> H2O + CO2', 'Xx + O2 -> XxO', '-> H2O', 'H2 + O2 -> H2O -> H2']) assert.equal(S.balanceEquation(eq), null, eq);
});

test('equationString writes the balanced equation', () => {
  const b = S.balanceEquation('H2 + O2 -> H2O');
  assert.equal(S.equationString([...b.reactants, ...b.products], b.coefficients, b.reactants.length), '2 H2 + O2 → 2 H2O');
});

test('mass to mass: key values and the full-credit answer', () => {
  const q = water();
  const key = S.keyValues(q);
  assert.deepEqual(key.coefficients, [2, 1, 2]);
  assert.ok(Math.abs(key.molarMass - 2.02) < 0.01);
  assert.ok(Math.abs(key.value - 35.68) < 0.05);
  assert.equal(S.def.grade(q, S.def.correctAnswer(q)).full, true);
  assert.equal(S.def.keyText(q).startsWith('2 H2 + O2 → 2 H2O; 35.'), true);
  assert.ok(S.stepSpecs(q).map((s) => s.id).join() === 'coefficients,molarMass,moles,ratio,molesTarget,molarMassTarget,value');
});

test('carry-forward: a wrong molar mass followed by correct math loses only the molar mass step', () => {
  const q = water();
  const a = {
    coefficients: ['2', '1', '2'], molarMass: '5.00', moles: '0.800', ratio: '1', molesTarget: '0.800', molarMassTarget: '18.02', value: '14.4',
  };
  const r = S.gradeSteps(q, a);
  assert.deepEqual(r.graded.steps.map((s) => s.ok), [true, false, true, true, true, true, true]);
  assert.deepEqual(r.graded.steps.map((s) => s.carried), [false, false, true, false, true, false, true]);
  assert.ok(Math.abs(r.fraction - 7 / 8) < 1e-9);
  const g = S.def.grade(q, a);
  assert.equal(g.full, false);
  assert.ok(Math.abs(g.fraction - 7 / 8) < 1e-9);
  const notes = S.feedback(q, a);
  assert.match(notes[0].message, /^Step 2, molar mass of H2: add up the atomic masses/);
  assert.match(notes.find((n) => n.id === 'value').message, /correct for the value you used earlier/);
});

test('an unbalanced equation costs the balance step; later steps follow the student\'s own coefficients', () => {
  const q = water();
  const a = { coefficients: ['1', '1', '1'], molarMass: '2.02', moles: '1.98', ratio: '1', molesTarget: '1.98', molarMassTarget: '18.02', value: '35.7' };
  const r = S.gradeSteps(q, a);
  assert.equal(r.graded.steps[0].ok, false);
  assert.ok(r.graded.steps.slice(1).every((s) => s.ok));
  // the ratio 2/1 from the student's own coefficients is also accepted
  const b = { ...a, coefficients: ['1', '1', '2'], ratio: '2', molesTarget: '3.96', value: '71.4' };
  const rb = S.gradeSteps(q, b);
  assert.equal(rb.graded.steps[3].ok, true);
  assert.equal(rb.graded.steps[3].carried, true);
});

test('whole-number multiples of the coefficients count as balanced', () => {
  const q = water();
  assert.equal(S.gradeSteps(q, { coefficients: ['4', '2', '4'] }).graded.steps[0].ok, true);
  assert.equal(S.gradeSteps(q, { coefficients: ['2', '1', '1'] }).graded.steps[0].ok, false);
  assert.equal(S.gradeSteps(q, { coefficients: ['2', '', '2'] }).graded.steps[0].ok, false);
});

test('mass to volume at STP and volume to mass', () => {
  const q = make({ equation: 'KClO3 -> KCl + O2', mode: 'mass-volume', given: { species: 'KClO3', value: '24.5', unit: 'g' }, target: 'O2' });
  const key = S.keyValues(q);
  assert.deepEqual(key.coefficients, [2, 2, 3]);
  assert.ok(Math.abs(key.value - (24.5 / 122.55) * 1.5 * 22.4) < 0.1);
  assert.equal(S.targetUnit(q), 'L');
  assert.equal(S.stepSpecs(q).some((s) => s.id === 'molarMassTarget'), false);
  assert.equal(S.def.grade(q, S.def.correctAnswer(q)).full, true);
  const back = make({ equation: 'CaCO3 -> CaO + CO2', mode: 'mass-volume', given: { species: 'CO2', value: '11.2', unit: 'L' }, target: 'CaCO3' });
  assert.equal(S.targetUnit(back), 'g');
  assert.equal(back.given.unit, 'L');
});

test('a given amount in moles skips the molar mass step', () => {
  const q = water({ given: { species: 'O2', value: '0.500', unit: 'mol' } });
  assert.deepEqual(S.stepSpecs(q).map((s) => s.id), ['coefficients', 'ratio', 'molesTarget', 'molarMassTarget', 'value']);
  assert.ok(Math.abs(S.solve(q) - 18.02) < 0.05);
});

test('molarity of a product', () => {
  const q = make({ equation: 'NaOH + HCl -> NaCl + H2O', mode: 'molarity', given: { species: 'NaOH', value: '4.00', unit: 'g' }, target: 'NaCl', solution: { volumeL: '0.500' } });
  assert.ok(Math.abs(S.solve(q) - (4 / 40.0) / 0.5) < 0.01);
  assert.equal(S.targetUnit(q), 'M');
  assert.equal(S.def.grade(q, S.def.correctAnswer(q)).full, true);
  assert.equal(S.def.keyText(q).endsWith(' M'), true);
});

test('percent yield', () => {
  const q = make({ equation: 'N2 + H2 -> NH3', mode: 'percent-yield', given: { species: 'N2', value: '28.0', unit: 'g' }, target: 'NH3', actual: { value: '25.5' } });
  const key = S.keyValues(q);
  assert.ok(Math.abs(key.theoretical - 34.1) < 0.2);
  assert.ok(Math.abs(key.value - (25.5 / key.theoretical) * 100) < 1e-6);
  assert.deepEqual(S.stepSpecs(q).map((s) => s.id).slice(-3), ['molarMassTarget', 'theoretical', 'value']);
  assert.equal(S.def.grade(q, S.def.correctAnswer(q)).full, true);
});

const limiting = (over = {}) => make({ equation: 'N2 + H2 -> NH3', mode: 'limiting', given: { species: 'N2', value: '28.0', unit: 'g' }, given2: { species: 'H2', value: '8.0', unit: 'g' }, target: 'NH3', sigFigs: 3, ...over });

test('limiting reactant: which one runs out and the theoretical yield', () => {
  const q = limiting();
  const key = S.keyValues(q);
  assert.equal(key.limiting, 'N2');
  assert.ok(Math.abs(key.value - 34.1) < 0.2);
  const good = S.def.correctAnswer(q);
  assert.equal(good.limiting, 'N2');
  assert.equal(S.def.grade(q, good).full, true);
  assert.deepEqual(S.stepSpecs(q).map((s) => s.id), ['coefficients', 'molarMass', 'moles', 'molarMass2', 'moles2', 'limiting', 'molesTarget', 'molarMassTarget', 'value']);
  // hydrogen is limiting when there is little of it
  const h2 = limiting({ given2: { species: 'H2', value: '2.0', unit: 'g' } });
  assert.equal(S.keyValues(h2).limiting, 'H2');
});

test('limiting reactant: the wrong limiting reactant carries into a consistent yield', () => {
  const q = limiting({ sigFigs: undefined });
  const a = { ...S.def.correctAnswer(q), limiting: 'H2', molesTarget: '1.32', value: '22.5' };
  const r = S.gradeSteps(q, a);
  const byId = Object.fromEntries(r.graded.steps.map((s) => [s.id, s]));
  assert.equal(byId.limiting.ok, false);
  assert.equal(byId.molesTarget.ok, false); // 1.32 mol does not follow from H2
  // moles of H2 are 3.96; 3.96 x 2/3 = 2.64 mol NH3 -> 44.9 g
  const b = { ...S.def.correctAnswer(q), limiting: 'H2', molesTarget: '2.64', value: '44.99' };
  const rb = S.gradeSteps(q, b);
  const ids = Object.fromEntries(rb.graded.steps.map((s) => [s.id, s]));
  assert.equal(ids.limiting.ok, false);
  assert.equal(ids.molesTarget.ok, true);
  assert.equal(ids.molesTarget.carried, true);
  assert.equal(ids.value.ok, true);
  assert.ok(rb.fraction > 0.7 && rb.fraction < 1);
});

test('limiting reactant with significant figures: the wrong digit count halves the final step', () => {
  const q = limiting();
  const good = S.def.correctAnswer(q);
  assert.equal(good.value, '34.1');
  const two = S.gradeSteps(q, { ...good, value: '34' });
  assert.equal(two.graded.steps.at(-1).ok, true);
  assert.equal(two.graded.steps.at(-1).sig, false);
  assert.ok(Math.abs(two.fraction - 0.9) < 1e-9, `got ${two.fraction}`);
  assert.match(S.feedback(q, { ...good, value: '34' }).at(-1).message, /needs 3 significant figures/);
  const four = S.gradeSteps(q, { ...good, value: '34.10' });
  assert.equal(four.graded.steps.at(-1).sig, false);
  assert.equal(S.def.grade(q, { ...good, value: '34.1' }).full, true);
  assert.equal(S.def.grade(q, { ...good, value: '34' }).full, false);
});

test('a tied limiting reactant accepts either', () => {
  const q = make({ equation: 'H2 + Cl2 -> HCl', mode: 'limiting', given: { species: 'H2', value: '2.016', unit: 'g' }, given2: { species: 'Cl2', value: '70.90', unit: 'g' }, target: 'HCl' });
  const good = S.def.correctAnswer(q);
  assert.equal(S.def.grade(q, good).full, true);
  assert.equal(S.def.grade(q, { ...good, limiting: 'Cl2' }).full, true);
});

test('step guide off: only the final answer, all or nothing', () => {
  const q = water({ guide: false });
  assert.deepEqual(Object.keys(S.def.correctAnswer(q)), ['value']);
  assert.equal(S.def.grade(q, { value: '35.7' }).full, true);
  assert.equal(S.def.grade(q, { value: '36' }).full, true);
  assert.deepEqual(S.def.grade(q, { value: '18' }), { fraction: 0, full: false });
  // right middle steps without the final value earn nothing
  assert.equal(S.def.grade(q, { coefficients: ['2', '1', '2'], molarMass: '2.02' }).fraction, 0);
  const sig = water({ guide: false, sigFigs: 3 });
  assert.equal(S.def.grade(sig, { value: '35.7' }).full, true);
  assert.equal(S.def.grade(sig, { value: '36' }).fraction, 0.5);
});

test('the tolerance is configurable', () => {
  const q = water({ tolerance: 5 });
  assert.equal(S.def.grade(q, { ...S.def.correctAnswer(q), value: '36.8' }).full, true);
  const strict = water({ tolerance: 0.1 });
  assert.equal(S.def.grade(strict, { ...S.def.correctAnswer(strict), value: '35.9' }).full, false);
});

test('partial credit is below full and an empty answer scores 0', () => {
  const q = water();
  const part = { ...S.def.correctAnswer(q), value: '50' };
  const g = S.def.grade(q, part);
  assert.ok(g.fraction > 0 && g.fraction < 1 && !g.full);
  assert.deepEqual(S.def.grade(q, {}), { fraction: 0, full: false });
  assert.equal(S.def.isAnswered(q, {}), false);
  assert.equal(S.def.isAnswered(q, { moles: '1' }), true);
  assert.equal(S.def.isAnswered(q, { coefficients: ['', '', ''] }), false);
  assert.equal(S.def.isAnswered(q, { coefficients: ['2', '', ''] }), true);
});

test('format and keyText read as text', () => {
  const q = water();
  const t = S.def.format(q, { coefficients: ['2', '1', '2'], value: '35.7' });
  assert.match(t, /2 H2 \+ O2 → 2 H2O/);
  assert.match(t, /Mass of H2O: 35\.7 g/);
  assert.equal(S.def.format(q, {}), '—');
});

test('validate: reports what is wrong in plain words', () => {
  assert.deepEqual(errorsOf(water()), []);
  assert.match(errorsOf(water({ equation: 'H2 + O2' }))[0], /equation cannot be read or balanced/);
  assert.match(errorsOf(water({ given: { species: 'CO2', value: '4', unit: 'g' } })).join(), /given substance must be one of the substances/);
  assert.match(errorsOf(water({ given: { species: 'H2', value: 'abc', unit: 'g' } })).join(), /must be a positive number/);
  assert.match(errorsOf(water({ target: 'H2' })).join(), /must differ from the given substance/);
  assert.match(errorsOf(water({ target: 'NH3' })).join(), /must be in the equation/);
  assert.match(errorsOf(make({ equation: 'N2 + H2 -> NH3', mode: 'limiting', given: { species: 'N2', value: '1', unit: 'g' }, given2: { species: 'N2', value: '1', unit: 'g' }, target: 'NH3' })).join(), /two reactants must be different/);
  assert.match(errorsOf(make({ equation: 'N2 + H2 -> NH3', mode: 'percent-yield', given: { species: 'N2', value: '1', unit: 'g' }, target: 'NH3' })).join(), /actual yield/);
  assert.match(errorsOf(make({ equation: 'NaOH + HCl -> NaCl + H2O', mode: 'molarity', given: { species: 'NaOH', value: '1', unit: 'g' }, target: 'NaCl' })).join(), /volume of the solution/);
  assert.match(errorsOf(water({ tolerance: -1 })).join(), /tolerance/);
  assert.match(errorsOf(water({ sigFigs: 40 })).join(), /significant figures/);
});

test('normalize keeps only the fields of the mode and fills defaults', () => {
  const q = make({ equation: ' H2 + O2 -> H2O ', mode: 'nope', given: { species: ' H2 ', value: 4, unit: 'zz' }, target: 'H2O', given2: { species: 'x' }, actual: { value: '1' }, solution: { volumeL: '1' } });
  assert.equal(q.mode, 'mass-mass');
  assert.equal(q.equation, 'H2 + O2 -> H2O');
  assert.deepEqual(q.given, { species: 'H2', value: '4', unit: 'g' });
  assert.equal('given2' in q, false);
  assert.equal('actual' in q, false);
  assert.equal('solution' in q, false);
  assert.equal(q.guide, true);
  assert.equal(q.tolerance, 1);
  assert.equal(make({ guide: false }).guide, false);
  assert.equal('sigFigs' in make({ sigFigs: '' }), false);
});

test('the builder template validates and works through the schema and grading', () => {
  const q = S.def.blank({ id: 'b1', type: 'stoich', text: '', points: 1 });
  S.def.normalize(q);
  assert.deepEqual(errorsOf(q), []);
  const test = normalizeTest({ code: 'STOICH', title: 'Stoich', questions: [q] });
  assert.deepEqual(validateTest(test).errors, []);
  const done = gradeQuestion(test.questions[0], S.def.correctAnswer(test.questions[0]));
  assert.equal(done.isCorrect, true);
});

test('algorithmic values: variables are drawn per student and the key follows them', () => {
  const step = instantiateSteps().find((s) => s.name === 'stoich');
  assert.ok(step, 'the stoich instantiate step is registered');
  const raw = { id: 'v1', type: 'stoich', text: 'Burn {m} g of hydrogen.', points: 4, equation: 'H2 + O2 -> H2O', mode: 'mass-mass',
    given: { species: 'H2', value: '{m}', unit: 'g' }, target: 'H2O', vary: { m: { min: 2, max: 8, step: 0.5 } } };
  const q0 = make(raw);
  assert.deepEqual(errorsOf(q0), []);
  const values = new Set();
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
    const copy = { questions: [structuredClone(q0)] };
    step.fn(copy, { rand: seededRand(seed) });
    const q = copy.questions[0];
    assert.match(q.text, /^Burn \d+(\.\d)? g of hydrogen\.$/);
    assert.equal(Number(q.given.value), q.drawn.m);
    const expected = (Number(q.drawn.m) / 2.02) * 18.02;
    assert.ok(Math.abs(S.solve(q) - expected) < 0.05 * Math.max(1, expected / 20), `${seed}: ${S.solve(q)} vs ${expected}`);
    assert.equal(S.def.grade(q, S.def.correctAnswer(q)).full, true);
    values.add(q.drawn.m);
  }
  assert.ok(values.size > 1, 'different students get different values');
  // the same seed always gives the same draw
  const a = { questions: [structuredClone(q0)] }; const b = { questions: [structuredClone(q0)] };
  step.fn(a, { rand: seededRand('same') }); step.fn(b, { rand: seededRand('same') });
  assert.deepEqual(a.questions[0].drawn, b.questions[0].drawn);
});

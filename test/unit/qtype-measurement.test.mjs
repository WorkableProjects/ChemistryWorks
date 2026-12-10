// Measurement and lab-skill question types: instrument readings (tolerance and the estimated digit for each instrument),
// density (solve, displacement, sink or float), percent error and accuracy versus precision.
import test from 'node:test';
import assert from 'node:assert/strict';

const { normalizeTest, validateTest } = await import('../../js/lib/schema.js');
const { gradeQuestion, isAnswered, formatAnswer, correctAnswerText } = await import('../../js/lib/grading.js');
const { instantiateTest } = await import('../../js/lib/instantiate.js');
await import('../../js/lib/qtypes/index.js');
const inst = await import('../../js/lib/qtypes/instrument.js');
const dens = await import('../../js/lib/qtypes/density.js');
const pct = await import('../../js/lib/qtypes/percenterror.js');
const prec = await import('../../js/lib/qtypes/precision.js');
const m = await import('../../js/lib/qtypes/measure.js');

const make = (q) => normalizeTest({ code: 'MEASURE', title: 'Measure', questions: [{ id: 'q1', points: 10, text: 'Question', ...structuredClone(q) }] }).questions[0];
const errorsOf = (q) => validateTest(normalizeTest({ code: 'MEASURE', title: 'Measure', questions: [{ id: 'q1', points: 10, text: 'Question', ...structuredClone(q) }] })).errors;
const pts = (q, a) => Number(gradeQuestion(q, a).pointsEarned.toFixed(6));

/* ------------------------------------------------------------------ measure helpers */

test('decimals of typed numbers and of scale values', () => {
  assert.equal(m.decimalsOfText('23.4'), 1);
  assert.equal(m.decimalsOfText('23'), 0);
  assert.equal(m.decimalsOfText('0.0450'), 4);
  assert.equal(m.decimalsOfText('1.50e1'), 1);
  assert.equal(m.decimalsOfText('4.5e-3'), 4);
  assert.equal(m.decimalsOfText('abc'), null);
  assert.equal(m.decimalsOfNumber(0.05), 2);
  assert.equal(m.decimalsOfNumber(10), 0);
  assert.equal(m.decimalsOfNumber(0.1 + 0.2), 1);
});

test('units compare as chemists do', () => {
  for (const [a, b] of [['g/mL', 'g/cm³'], ['g/mL', 'G / cm3'], ['g/cc', 'g/ml'], ['mL', 'cm³'], ['grams', 'g']]) assert.equal(m.sameUnit(a, b), true, `${a} = ${b}`);
  for (const [a, b] of [['g', 'kg'], ['g/mL', 'kg/L'], ['', 'g'], ['mL', 'L']]) assert.equal(m.sameUnit(a, b), false, `${a} != ${b}`);
  assert.equal(m.stripUnit('23.4 mL', 'mL'), '23.4');
  assert.equal(m.stripUnit('23.4mL', 'mL'), '23.4');
  assert.equal(m.stripUnit('2.7 g/cm³', 'g/mL'), '2.7');
  assert.equal(m.stripUnit('23.4 xyz', 'mL'), '23.4 xyz');
});

/* ------------------------------------------------------------------ instrument */

const READ = (instrument, value, smallest, extra = {}) => make({ type: 'instrument', instrument, value, smallest, ...extra });

test('instrument: required decimals are one past the smallest division', () => {
  assert.equal(inst.requiredDecimals({ instrument: 'cylinder', smallest: 1 }), 1);
  assert.equal(inst.requiredDecimals({ instrument: 'cylinder', smallest: 0.1 }), 2);
  assert.equal(inst.requiredDecimals({ instrument: 'cylinder', smallest: 0.2 }), 2);
  assert.equal(inst.requiredDecimals({ instrument: 'cylinder', smallest: 0.5 }), 2);
  assert.equal(inst.requiredDecimals({ instrument: 'cylinder', smallest: 2 }), 1);
  assert.equal(inst.requiredDecimals({ instrument: 'cylinder', smallest: 10 }), 0);
  assert.equal(inst.requiredDecimals({ instrument: 'balance-digital', smallest: 0.01 }), 2);
  assert.equal(inst.requiredDecimals({ instrument: 'balance-digital', smallest: 1 }), 0);
});

test('instrument: graduated cylinder, value within half a division and one estimated digit', () => {
  const q = READ('cylinder', 23.4, 1);
  assert.equal(pts(q, '23.4'), 10, 'exact');
  assert.equal(pts(q, '23.0'), 10, 'within half a division, one decimal');
  assert.equal(pts(q, '23.9'), 10, 'exactly half a division away still counts');
  assert.equal(pts(q, '24.0'), 0, 'more than half a division away');
  assert.equal(pts(q, '23'), 6, 'right value, no estimated digit: value credit only');
  assert.equal(pts(q, '23.45'), 6, 'two decimals is one digit too many');
  assert.equal(pts(q, '23.4 mL'), 10, 'the unit may be written');
  assert.equal(pts(q, '2.34e1'), 10, 'scientific notation is read');
  assert.equal(pts(q, 'abc'), 0);
  assert.equal(gradeQuestion(q, '23.4').isCorrect, true);
  assert.equal(isAnswered(q, ''), false);
  assert.equal(isAnswered(q, '23'), true);
});

test('instrument: buret reads to 0.01 mL', () => {
  const q = READ('buret', 12.34, 0.1);
  assert.equal(pts(q, '12.34'), 10);
  assert.equal(pts(q, '12.39'), 10, 'half a division is 0.05');
  assert.equal(pts(q, '12.3'), 6, 'one decimal is missing the estimated digit');
  assert.equal(pts(q, '12.40'), 0, '0.06 away');
  assert.equal(pts(q, '12.340'), 6, 'too many digits');
});

test('instrument: thermometer', () => {
  const q = READ('thermometer', 23.4, 1);
  assert.equal(q.unit, '°C');
  assert.equal(pts(q, '23.4'), 10);
  assert.equal(pts(q, '23.4 °C'), 10);
  assert.equal(pts(q, '23'), 6);
  assert.equal(pts(q, '24.2'), 0);
  const cold = READ('thermometer', -3.6, 1);
  assert.equal(pts(cold, '-3.6'), 10);
  assert.equal(pts(cold, '−3.5'), 10);
  assert.equal(pts(cold, '3.6'), 0, 'the sign matters');
});

test('instrument: ruler', () => {
  const q = READ('ruler', 6.37, 0.1);
  assert.equal(pts(q, '6.37'), 10);
  assert.equal(pts(q, '6.42'), 10);
  assert.equal(pts(q, '6.4'), 6);
  assert.equal(pts(q, '6.3'), 0, '0.07 away is more than half a division');
  assert.equal(pts(q, '6.37 cm'), 10);
});

test('instrument: triple-beam balance reads the three riders and estimates the hundredths', () => {
  const q = READ('balance-beam', 237.46, 0.1);
  assert.equal(q.min, 0);
  assert.equal(q.max, 610);
  assert.deepEqual(errorsOf({ type: 'instrument', instrument: 'balance-beam', value: 237.46, smallest: 0.1 }), []);
  assert.match(errorsOf({ type: 'instrument', instrument: 'balance-beam', value: 700, smallest: 0.1 }).join(), /on the scale/);
  assert.equal(pts(q, '237.46'), 10);
  assert.equal(pts(q, '237.5'), 6);
  assert.equal(pts(q, '237.49'), 10);
  assert.equal(pts(q, '237.52'), 0);
  assert.deepEqual(inst.beamRiders(237.46), { hundreds: 200, tens: 30, ones: 7.46 });
  assert.deepEqual(inst.beamRiders(0), { hundreds: 0, tens: 0, ones: 0 });
  assert.deepEqual(inst.beamRiders(610), { hundreds: 500, tens: 100, ones: 10 });
  assert.deepEqual(inst.beamRiders(499.9), { hundreds: 400, tens: 90, ones: 9.9 });
});

test('instrument: digital balance needs every digit shown', () => {
  const q = READ('balance-digital', 12.34, 0.01);
  assert.equal(pts(q, '12.34'), 10);
  assert.equal(pts(q, '12.34 g'), 10);
  assert.equal(pts(q, '12.3'), 0, 'a digit is missing and the value is off');
  assert.equal(pts(q, '12.340'), 6, 'an extra zero claims more than the balance shows');
  assert.equal(pts(q, '12.35'), 0, 'the display is exact, there is no half-division');
  const whole = READ('balance-digital', 5, 1);
  assert.equal(pts(whole, '5'), 10);
  assert.equal(pts(whole, '5.0'), 6);
});

test('instrument: other division sizes', () => {
  const tens = READ('cylinder', 45, 10, { min: 0, max: 100 });
  assert.equal(pts(tens, '45'), 10, 'divisions of 10: the estimated digit is the ones');
  assert.equal(pts(tens, '48'), 10);
  assert.equal(pts(tens, '51'), 0);
  assert.equal(pts(tens, '45.0'), 6);
  const fifth = READ('cylinder', 7.26, 0.2, { min: 0, max: 10 });
  assert.equal(pts(fifth, '7.26'), 10);
  assert.equal(pts(fifth, '7.3'), 6);
  assert.equal(pts(fifth, '7.37'), 0);
});

test('instrument: key, format and answer text', () => {
  const q = READ('cylinder', 23.4, 1);
  assert.equal(correctAnswerText(q), '23.4 mL');
  assert.equal(formatAnswer(q, '23'), '23 mL');
  assert.equal(inst.def.correctAnswer(q), '23.4');
  assert.equal(inst.def.keyText(READ('balance-digital', 12.34, 0.01)), '12.34 g');
});

test('instrument: validation', () => {
  assert.deepEqual(errorsOf({ type: 'instrument', instrument: 'cylinder', value: 23.4, min: 0, max: 50, smallest: 1 }), []);
  assert.match(errorsOf({ type: 'instrument', instrument: 'cylinder', value: 80, min: 0, max: 50, smallest: 1 }).join(), /on the scale/);
  assert.match(errorsOf({ type: 'instrument', instrument: 'cylinder', value: 5, min: 10, max: 5, smallest: 1 }).join(), /top of the scale/);
  assert.match(errorsOf({ type: 'instrument', instrument: 'cylinder', value: 5, min: 0, max: 5000, smallest: 1 }).join(), /more than 600 divisions/);
  assert.match(errorsOf({ type: 'instrument', instrument: 'cylinder', value: 23.45, min: 0, max: 50, smallest: 1 }).join(), /more digits/);
  assert.match(errorsOf({ type: 'instrument', instrument: 'cylinder', value: 'abc', min: 0, max: 50, smallest: 1 }).join(), /as a number/);
  assert.equal(make({ type: 'instrument', instrument: 'nope' }).instrument, 'cylinder', 'unknown instrument falls back');
});

test('instrument: scale ticks, labels and the window around a long scale', () => {
  const ticks = inst.scaleTicks(0, 10, 0.1);
  assert.equal(ticks.length, 101);
  assert.equal(ticks[10].v, 1);
  assert.equal(ticks.filter((t) => t.major).length, 11);
  assert.equal(inst.majorEvery(5), 1);
  assert.equal(inst.majorEvery(8), 2);
  assert.equal(inst.majorEvery(20), 5);
  assert.equal(inst.majorEvery(100), 10);
  assert.deepEqual(inst.windowRange({ instrument: 'cylinder', min: 0, max: 50, smallest: 1, value: 23.4 }), { lo: 0, hi: 50 });
  const w = inst.windowRange({ instrument: 'thermometer', min: -10, max: 110, smallest: 1, value: 23.4 });
  assert.ok(w.lo <= 23.4 && w.hi >= 23.4 && w.hi - w.lo === 50, JSON.stringify(w));
  const edge = inst.windowRange({ instrument: 'thermometer', min: -10, max: 110, smallest: 1, value: 109 });
  assert.equal(edge.hi, 110);
});

test('instrument: the text alternative describes the scale but not the reading', () => {
  for (const kind of ['cylinder', 'buret', 'thermometer', 'ruler', 'balance-beam']) {
    const k = inst.KINDS[kind];
    const alt = inst.altText({ instrument: kind, min: k.min, max: k.max, smallest: k.smallest, unit: k.unit, value: 17.3 });
    assert.ok(alt.includes(String(k.smallest)), `${kind} names the smallest division`);
    assert.equal(alt.includes('17.3'), false, `${kind} does not give the reading away`);
  }
  assert.match(inst.altText({ instrument: 'balance-digital', smallest: 0.01, unit: 'g', value: 12.34 }), /12\.34 g/);
});

test('instrument: algorithmic values are drawn per student', () => {
  const raw = normalizeTest({ code: 'MEASURE', title: 'M', questions: [{ id: 'q1', type: 'instrument', text: 'Read the cylinder', instrument: 'cylinder', value: '{v}', min: 0, max: 50, smallest: 1, unit: 'mL', vary: { v: { min: 10, max: 40, step: 0.1 } } }] });
  assert.deepEqual(validateTest(raw).errors, []);
  const a = instantiateTest(raw, { email: 'a@example.org' }).questions[0];
  const b = instantiateTest(raw, { email: 'b@example.org' }).questions[0];
  assert.equal(typeof a.value, 'number');
  assert.ok(a.value >= 10 && a.value <= 40);
  assert.equal(instantiateTest(raw, { email: 'a@example.org' }).questions[0].value, a.value, 'the same student always gets the same number');
  assert.notEqual(`${a.value}`, `${b.value}`, 'different students get different numbers');
  assert.equal(pts({ ...make(a), points: 10 }, String(a.value.toFixed(1))), 10);
});

/* ------------------------------------------------------------------ density */

test('density: solve for density with value, unit and significant figures', () => {
  const q = make({ type: 'density', mode: 'solve', unknown: 'density', mass: '54.0', volume: '20.0', sigFigs: 3 });
  assert.equal(pts(q, { value: '2.70', unit: 'g/mL' }), 10);
  assert.equal(pts(q, { value: '2.70', unit: 'g/cm³' }), 10, 'g/mL and g/cm³ are the same');
  assert.equal(pts(q, { value: '2.70 g/mL' }), 10, 'the unit may be written in the number box');
  assert.equal(pts(q, { value: '2.7', unit: 'g/mL' }), 8, 'right value and unit, wrong number of figures');
  assert.equal(pts(q, { value: '2.70', unit: 'g' }), 8, 'wrong unit loses 0.2');
  assert.equal(pts(q, { value: '2.70' }), 8, 'no unit');
  assert.equal(pts(q, { value: '3.50', unit: 'g/mL' }), 2, 'only the unit is right');
  assert.equal(pts(q, { value: '27', unit: 'kg' }), 0);
  assert.equal(pts(q, { value: '2.78', unit: 'g/mL' }), 2, '2.78 is 3 percent off 2.70: only the unit is right');
});

test('density: tolerance and rounding to the required figures', () => {
  const q = make({ type: 'density', mode: 'solve', unknown: 'density', mass: '54.0', volume: '20.0', sigFigs: 2, tolerance: 1 });
  assert.equal(pts(q, { value: '2.7', unit: 'g/mL' }), 10, '2.70 rounded to 2 figures');
  const loose = make({ type: 'density', mode: 'solve', unknown: 'density', mass: '54.0', volume: '20.0', tolerance: 5 });
  assert.equal(pts(loose, { value: '2.8', unit: 'g/mL' }), 10);
  assert.equal(pts(loose, { value: '2.9', unit: 'g/mL' }), 2.5, 'outside 5 percent: only the unit credit (0.25)');
});

test('density: solve for mass and for volume, large and small numbers', () => {
  const mass = make({ type: 'density', mode: 'solve', unknown: 'mass', volume: '25.0', density: '0.789', sigFigs: 3 });
  assert.equal(pts(mass, { value: '19.7', unit: 'g' }), 10);
  assert.equal(pts(mass, { value: '19.7', unit: 'kg' }), 8);
  const vol = make({ type: 'density', mode: 'solve', unknown: 'volume', mass: '100.0', density: '13.6', sigFigs: 3 });
  assert.equal(pts(vol, { value: '7.35', unit: 'mL' }), 10);
  assert.equal(pts(vol, { value: '7.35 cm³' }), 10);
  const small = make({ type: 'density', mode: 'solve', unknown: 'density', mass: '1.2e-3', volume: '4.0e-1', sigFigs: 2, units: { mass: 'g', volume: 'mL', density: 'g/mL' } });
  assert.equal(pts(small, { value: '3.0e-3', unit: 'g/mL' }), 10);
  assert.equal(pts(small, { value: '3.0 × 10^-3', unit: 'g/mL' }), 10);
  assert.equal(pts(small, { value: '0.0030', unit: 'g/mL' }), 10);
  assert.equal(pts(small, { value: '0.003', unit: 'g/mL' }), 8, 'one figure');
});

test('density: water displacement is graded in two steps with carry-forward', () => {
  const q = make({ type: 'density', mode: 'displacement', mass: '54.0', before: '20.0', after: '27.4', cylinder: { min: 0, max: 50, smallest: 1 } });
  assert.equal(dens.displacedVolume(q), 7.4);
  assert.equal(dens.expectedSigFigs(q), 2, 'fewer figures of the mass (3) and the volume (2)');
  assert.equal(pts(q, { volume: '7.4', density: '7.3', unit: 'g/mL' }), 10);
  assert.equal(pts(q, { volume: '7.4', density: '7.3', unit: 'g/cm³' }), 10);
  assert.equal(pts(q, { volume: '7.4', density: '7.30', unit: 'g/mL' }), 8.5, 'density figures wrong');
  assert.equal(pts(q, { volume: '7.4', density: '7.3' }), 8.5, 'unit missing');
  assert.equal(pts(q, { volume: '7', density: '7.7', unit: 'g/mL' }), 9, 'the volume is within a division but has no estimated digit: 0.1 lost');
  // The student misreads the cylinders (volume 9.5) but divides correctly: the density step is credited, the volume step is not.
  assert.equal(pts(q, { volume: '9.5', density: '5.7', unit: 'g/mL' }), 6, 'volume step (0.4) lost, density, unit and figures kept (0.6)');
  assert.equal(pts(q, { volume: '7.4', density: '9.9', unit: 'g/mL' }), 5.5, 'right volume, wrong density: 0.4 + unit 0.15');
  assert.equal(gradeQuestion(q, { volume: '7.4', density: '7.3', unit: 'g/mL' }).isCorrect, true);
  assert.equal(dens.def.keyText(q), 'Volume 7.4 mL; density 7.3 g/mL');
  assert.deepEqual(dens.def.correctAnswer(q), { volume: '7.4', density: '7.3', unit: 'g/mL' });
});

test('density: sink or float prediction', () => {
  const q = make({ type: 'density', mode: 'sinkfloat', mass: '15.0', volume: '20.0', fluid: 'water', fluidDensity: '1.00', askDensity: true });
  assert.equal(dens.sinkOrFloat(q), 'float');
  assert.equal(pts(q, { choice: 'float', value: '0.750', unit: 'g/mL' }), 10);
  assert.equal(pts(q, { choice: 'float', value: '0.5', unit: 'g/mL' }), 5.5, 'right choice (0.4) and unit (0.15), wrong value');
  assert.equal(pts(q, { choice: 'sink', value: '0.750', unit: 'g/mL' }), 6);
  assert.equal(pts(q, { choice: 'sink' }), 0);
  const heavy = make({ type: 'density', mode: 'sinkfloat', mass: '54.0', volume: '20.0', fluid: 'water', fluidDensity: '1.00', askDensity: false });
  assert.equal(pts(heavy, { choice: 'sink' }), 10);
  assert.equal(pts(heavy, { choice: 'float' }), 0);
  assert.equal(dens.def.keyText(heavy), 'Sinks');
  assert.match(errorsOf({ type: 'density', mode: 'sinkfloat', mass: '20.0', volume: '20.0', fluidDensity: '1.00' }).join(), /neither sinks nor floats/);
});

test('density: validation', () => {
  assert.deepEqual(errorsOf({ type: 'density', mode: 'solve', unknown: 'density', mass: '54.0', volume: '20.0' }), []);
  assert.match(errorsOf({ type: 'density', mode: 'solve', unknown: 'density', mass: '', volume: '20.0' }).join(), /give the mass/);
  assert.match(errorsOf({ type: 'density', mode: 'solve', unknown: 'density', mass: '-3', volume: '20.0' }).join(), /above 0/);
  assert.match(errorsOf({ type: 'density', mode: 'displacement', mass: '5', before: '30', after: '20' }).join(), /higher than the starting level/);
  assert.match(errorsOf({ type: 'density', mode: 'displacement', mass: '5', before: '20', after: '80' }).join(), /on the cylinder scale/);
  assert.match(errorsOf({ type: 'density', mode: 'solve', unknown: 'density', mass: '5', volume: '2', sigFigs: 99 }).join(), /1 to 15/);
});

test('density: algorithmic masses and volumes', () => {
  const raw = normalizeTest({ code: 'MEASURE', title: 'M', questions: [{ id: 'q1', type: 'density', text: 'A {m} g sample', mode: 'solve', unknown: 'density', mass: '{m}', volume: '20.0', vary: { m: { min: 20, max: 90, step: 0.5 } }, sigFigs: 3 }] });
  assert.deepEqual(validateTest(raw).errors, []);
  const a = instantiateTest(raw, { email: 'a@example.org' }).questions[0];
  assert.match(a.mass, /^\d+\.\d$/);
  assert.equal(a.text, `A ${a.mass} g sample`);
  const key = Number(a.mass) / 20;
  assert.equal(pts({ ...make(a), points: 10 }, { value: key.toPrecision(3), unit: 'g/mL' }), 10);
});

/* ------------------------------------------------------------------ percent error */

test('percent error: absolute value, sig figs and tolerance', () => {
  const q = make({ type: 'percenterror', experimental: '9.52', accepted: '9.81', signed: false, sigFigs: 2 });
  assert.ok(Math.abs(pct.percentError(q) - 2.9562) < 1e-3);
  assert.equal(pts(q, '3.0'), 10);
  assert.equal(pts(q, '3.0%'), 10);
  assert.equal(pts(q, '3.0 %'), 10);
  assert.equal(pts(q, '2.96'), 7, 'right value, wrong number of figures: 0.7');
  assert.equal(pts(q, '3'), 7);
  assert.equal(pts(q, '-3.0'), 6.5, 'a negative answer is not an absolute value: half of the value credit (0.35) and the figures (0.3)');
  assert.equal(pts(q, '30'), 0);
  assert.equal(pts(q, 'abc'), 0);
});

test('percent error: signed convention keeps the sign', () => {
  const q = make({ type: 'percenterror', experimental: '9.52', accepted: '9.81', signed: true, sigFigs: 2 });
  assert.ok(pct.percentError(q) < 0);
  assert.equal(pts(q, '-3.0'), 10);
  assert.equal(pts(q, '−3.0'), 10);
  assert.equal(pts(q, '3.0'), 6.5, 'right size, wrong sign: half of the value credit and the figures');
  const above = make({ type: 'percenterror', experimental: '10.1', accepted: '9.81', signed: true });
  assert.equal(pts(above, '2.96'), 10);
  assert.equal(pts(above, '-2.96'), 5);
});

test('percent error: no sig fig requirement, large numbers and a negative accepted value', () => {
  const q = make({ type: 'percenterror', experimental: '6.1e23', accepted: '6.022 × 10^23' });
  assert.ok(Math.abs(pct.percentError(q) - 1.2950) < 1e-3);
  assert.equal(pts(q, '1.3'), 10);
  assert.equal(pts(q, '1.295'), 10);
  assert.equal(pts(q, '1.30e0'), 10);
  const neg = make({ type: 'percenterror', experimental: '-90', accepted: '-100' });
  assert.equal(pct.percentError(neg), 10);
  const signedNeg = make({ type: 'percenterror', experimental: '-90', accepted: '-100', signed: true });
  assert.equal(pct.percentError(signedNeg), 10, '(−90 − −100) / |−100|');
});

test('percent error: key text, format and validation', () => {
  const q = make({ type: 'percenterror', experimental: '9.52', accepted: '9.81', sigFigs: 2 });
  assert.equal(correctAnswerText(q), '3.0 %');
  assert.equal(formatAnswer(q, '3.0%'), '3.0 %');
  assert.equal(pct.def.correctAnswer(q), '3.0');
  assert.match(errorsOf({ type: 'percenterror', experimental: '9', accepted: '0' }).join(), /cannot be 0/);
  assert.match(errorsOf({ type: 'percenterror', experimental: 'x', accepted: '5' }).join(), /must be a number/);
  assert.match(errorsOf({ type: 'percenterror', experimental: '', accepted: '5' }).join(), /give the experimental/);
  assert.deepEqual(errorsOf({ type: 'percenterror', experimental: '9', accepted: '10' }), []);
});

test('percent error: algorithmic values', () => {
  const raw = normalizeTest({ code: 'MEASURE', title: 'M', questions: [{ id: 'q1', type: 'percenterror', text: 'Measured {e}', experimental: '{e}', accepted: '9.81', vary: { e: { min: 9.2, max: 9.7, step: 0.01 } }, sigFigs: 2 }] });
  assert.deepEqual(validateTest(raw).errors, []);
  const a = instantiateTest(raw, { email: 'a@example.org' }).questions[0];
  assert.equal(a.text, `Measured ${a.experimental}`);
  const key = Math.abs(Number(a.experimental) - 9.81) / 9.81 * 100;
  assert.equal(pts({ ...make(a), points: 10 }, key.toPrecision(2)), 10);
});

/* ------------------------------------------------------------------ accuracy and precision */

test('precision: classifying hits by distance of their middle and their spread', () => {
  const ap = prec.classifyHits([[0.05, 0.02], [-0.04, 0.06], [0.02, -0.05]]);
  assert.equal(ap.accurate && ap.precise, true);
  const pn = prec.classifyHits([[0.6, 0.5], [0.65, 0.55], [0.6, 0.6]]);
  assert.deepEqual([pn.accurate, pn.precise], [false, true]);
  const an = prec.classifyHits([[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]]);
  assert.deepEqual([an.accurate, an.precise], [true, false]);
  const nn = prec.classifyHits([[0.7, 0.6], [-0.1, 0.8], [0.5, -0.2], [0.2, 0.3]]);
  assert.deepEqual([nn.accurate, nn.precise], [false, false]);
  assert.deepEqual(prec.classifyHits([]), { offset: NaN, spread: NaN, accurate: false, precise: false });
  assert.equal(prec.classifyHits([[0.4, 0]], 0.5).accurate, true, 'the limit is adjustable');
});

test('precision: generated hits always show the requested pattern', () => {
  for (const pattern of prec.PATTERN_IDS) {
    for (let seed = 1; seed <= 25; seed++) {
      const hits = prec.generateHits(pattern, prec.makeRand(seed), 4 + (seed % 3));
      const c = prec.classifyHits(hits);
      assert.equal(c.accurate, prec.PATTERNS[pattern].accurate, `${pattern} #${seed} accurate`);
      assert.equal(c.precise, prec.PATTERNS[pattern].precise, `${pattern} #${seed} precise`);
      assert.ok(hits.every(([x, y]) => Math.hypot(x, y) <= 1.0), 'hits stay on the target');
    }
  }
  assert.deepEqual(prec.generateHits('neither', prec.makeRand(3)), prec.generateHits('neither', prec.makeRand(3)), 'seeded: repeatable');
});

test('precision: classify mode is graded by the share of right answers', () => {
  const targets = [
    { hits: [[0.05, 0.02], [-0.04, 0.06], [0.02, -0.05], [-0.03, -0.03]] },
    { hits: [[0.6, 0.52], [0.66, 0.58], [0.58, 0.62], [0.64, 0.5]] },
  ];
  const q = make({ type: 'precision', mode: 'classify', targets });
  const right = { 0: { accurate: true, precise: true }, 1: { accurate: false, precise: true } };
  assert.equal(pts(q, right), 10);
  assert.equal(pts(q, { 0: right[0], 1: { accurate: true, precise: true } }), 7.5, 'three of four');
  assert.equal(pts(q, { 0: { accurate: true } }), 2.5, 'one of four');
  assert.equal(pts(q, { 0: { accurate: false, precise: false }, 1: { accurate: true, precise: false } }), 0);
  assert.equal(pts(q, { 0: { accurate: 'yes', precise: 'yes' }, 1: { accurate: 'no', precise: 'yes' } }), 10, 'yes / no words are read too');
  assert.equal(isAnswered(q, {}), false);
  assert.equal(isAnswered(q, { 1: { precise: true } }), true);
  assert.equal(correctAnswerText(q), 'Target 1: accurate and precise; Target 2: precise but not accurate');
  assert.equal(formatAnswer(q, right), 'Target 1: accurate yes, precise yes; Target 2: accurate no, precise yes');
});

test('precision: place mode is graded on accuracy and precision of the placed hits', () => {
  const q = make({ type: 'precision', mode: 'place', request: 'precise-not-accurate', hitsRequired: 4 });
  const tight = (cx, cy) => [[cx, cy], [cx + 0.05, cy], [cx, cy + 0.05], [cx - 0.05, cy - 0.03]];
  assert.equal(pts(q, { hits: tight(0.6, 0.5) }), 10, 'tight group away from the centre');
  assert.equal(pts(q, { hits: tight(0, 0) }), 5, 'precise but also accurate: only the precision half');
  assert.equal(pts(q, { hits: [[0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]] }), 0, 'spread out around the centre');
  assert.equal(pts(q, { hits: tight(0.6, 0.5).slice(0, 3) }), 5, 'fewer hits than asked: half credit');
  assert.equal(pts(q, { hits: tight(0.6, 0.5).slice(0, 2) }), 0, 'two hits show nothing');
  const both = make({ type: 'precision', mode: 'place', request: 'accurate-precise', hitsRequired: 4 });
  assert.equal(pts(both, { hits: tight(0.02, -0.02) }), 10);
  assert.equal(gradeQuestion(both, { hits: tight(0.02, -0.02) }).isCorrect, true);
  const neither = make({ type: 'precision', mode: 'place', request: 'neither', hitsRequired: 4 });
  assert.equal(pts(neither, { hits: [[0.7, 0.6], [-0.1, 0.8], [0.5, -0.2], [0.2, 0.3]] }), 10);
  assert.equal(isAnswered(both, { hits: [] }), false);
  assert.equal(isAnswered(both, { hits: [[0, 0]] }), true);
  assert.match(formatAnswer(both, { hits: tight(0, 0) }), /4 hits placed: accurate and precise/);
  assert.ok(correctAnswerText(both).startsWith('Accurate and precise'));
  const example = prec.def.correctAnswer(neither);
  assert.equal(pts(neither, example), 10, 'the example answer earns full credit');
});

test('precision: validation and description', () => {
  assert.deepEqual(errorsOf({ type: 'precision', mode: 'place', request: 'neither', hitsRequired: 4 }), []);
  assert.match(errorsOf({ type: 'precision', mode: 'classify', targets: [{ hits: [[0, 0], [0.1, 0], [0, 0.1]] }] }).join(), /give 2 to 6 targets/);
  assert.match(errorsOf({ type: 'precision', mode: 'classify', targets: [{ hits: [[0, 0]] }, { hits: [[0, 0], [0.1, 0], [0, 0.1]] }] }).join(), /target 1 needs 3 to 10 hits/);
  assert.match(errorsOf({ type: 'precision', mode: 'place', request: 'neither', accurateWithin: 7 }).join(), /between 0 and 1/);
  const d = prec.describeHits([[0, 0], [0.5, 0.1], [-0.3, -0.3]]);
  assert.match(d, /3 hits: bullseye ring; ring 3, right; ring 3, lower left\./);
  assert.equal(/accurate|precise/.test(d), false, 'the description does not give the answer away');
});

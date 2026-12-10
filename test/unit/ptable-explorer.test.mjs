import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  trendScale, trendValue, trendFraction, legendStops, formatTrend, trendRows, trendSentence, TREND_IDS,
  configurationFor, configText, configPretty, shortConfigPretty, shellsOf, outerElectrons, commonCharges, ionText, ionicFormula,
  exampleCompounds, elementDetails, bohrDescription, findElement,
} from '../../js/lib/ptable-explorer.js';
import { ELEMENTS } from '../../js/lib/elements.js';
import { parseConfig, configsEqual } from '../../js/lib/qtypes/econfig.js';
import { parseIon } from '../../js/lib/chemdata-trends.js';

test('trend scales cover the data and run from 0 to 1', () => {
  const en = trendScale('electronegativity');
  assert.equal(en.min, 0.79);
  assert.equal(en.max, 3.98);
  assert.equal(trendFraction('electronegativity', 'F'), 1);
  assert.equal(trendFraction('electronegativity', 'Cs'), 0);
  assert.equal(trendScale('radius').max, 298);
  assert.equal(trendScale('ionization').max, 2372);
  assert.equal(trendFraction('ionization', 'He'), 1);
  assert.equal(trendFraction('electronegativity', 'He'), null, 'noble gas has no value');
  assert.equal(trendFraction('electronegativity', 'Zr'), null);
  assert.equal(trendScale('ionicRadius'), null);
  assert.equal(trendScale('nope'), null);
  for (const p of TREND_IDS) for (const e of ELEMENTS) {
    const f = trendFraction(p, e.symbol);
    assert.ok(f === null || (f >= 0 && f <= 1), `${p} ${e.symbol}`);
  }
});

test('trends go the right way across a period and down a group', () => {
  const f = (p, s) => trendFraction(p, s);
  assert.ok(f('electronegativity', 'F') > f('electronegativity', 'O') && f('electronegativity', 'O') > f('electronegativity', 'C'));
  assert.ok(f('electronegativity', 'Li') > f('electronegativity', 'Na') && f('electronegativity', 'Na') > f('electronegativity', 'K'));
  assert.ok(f('radius', 'Na') > f('radius', 'Cl'));
  assert.ok(f('radius', 'K') > f('radius', 'Na') && f('radius', 'Na') > f('radius', 'Li'));
  assert.ok(f('ionization', 'Ne') > f('ionization', 'Li'));
  assert.ok(f('ionization', 'Li') > f('ionization', 'Cs'));
});

test('legend numbers and display text', () => {
  const stops = legendStops('electronegativity', 5);
  assert.equal(stops.length, 5);
  assert.equal(stops[0].value, 0.79);
  assert.equal(stops[4].value, 3.98);
  assert.deepEqual(stops.map((s) => s.fraction), [0, 0.25, 0.5, 0.75, 1]);
  assert.equal(legendStops('radius', 3)[2].value, 298);
  assert.deepEqual(legendStops('nope'), []);
  assert.equal(formatTrend('electronegativity', 'O'), '3.44');
  assert.equal(formatTrend('radius', 'Na'), '190 pm');
  assert.equal(formatTrend('ionization', 'H'), '1312 kJ/mol');
  assert.equal(formatTrend('radius', 'Og'), 'No data');
  assert.equal(trendValue('radius', 'Na'), 190);
  assert.equal(trendRows('radius').length, 118);
  assert.match(trendSentence('radius'), /decreases across a period.*increases down a group/);
});

test('electron configurations: totals, textbook examples and exceptions', () => {
  for (let z = 1; z <= 118; z++) {
    const total = configurationFor(z).reduce((s, c) => s + c.count, 0);
    assert.equal(total, z, `Z=${z}`);
  }
  assert.equal(configText(configurationFor(1)), '1s1');
  assert.equal(configText(configurationFor(11)), '1s2 2s2 2p6 3s1');
  assert.equal(configText(configurationFor(26)), '1s2 2s2 2p6 3s2 3p6 4s2 3d6');
  assert.equal(configPretty(configurationFor(8)), '1s² 2s² 2p⁴');
  assert.equal(shortConfigPretty(26), '[Ar] 4s² 3d⁶');
  assert.equal(shortConfigPretty(24), '[Ar] 4s¹ 3d⁵', 'chromium');
  assert.equal(shortConfigPretty(29), '[Ar] 4s¹ 3d¹⁰', 'copper');
  assert.equal(shortConfigPretty(46), '[Kr] 4d¹⁰', 'palladium');
  assert.equal(shortConfigPretty(1), '1s¹');
  assert.equal(shortConfigPretty(2), '1s²');
  assert.equal(shortConfigPretty(10), '[He] 2s² 2p⁶');
  assert.equal(shortConfigPretty(79), '[Xe] 6s¹ 4f¹⁴ 5d¹⁰', 'gold');
});

test('generated configurations read back through the econfig question type', () => {
  for (const sym of ['H', 'C', 'Na', 'Fe', 'Cu', 'Ag', 'Au', 'U']) {
    const e = ELEMENTS.find((x) => x.symbol === sym);
    const text = configText(configurationFor(e.number));
    const map = parseConfig(text);
    assert.ok(map, sym);
    let total = 0;
    for (const v of map.values()) total += v;
    assert.equal(total, e.number);
  }
  assert.ok(configsEqual(configText(configurationFor(11)), '[Ne] 3s1'));
});

test('Bohr shells', () => {
  assert.deepEqual(shellsOf(1), [1]);
  assert.deepEqual(shellsOf(8), [2, 6]);
  assert.deepEqual(shellsOf(19), [2, 8, 8, 1]);
  assert.deepEqual(shellsOf(26), [2, 8, 14, 2]);
  assert.deepEqual(shellsOf(29), [2, 8, 18, 1]);
  assert.deepEqual(shellsOf(54), [2, 8, 18, 18, 8]);
  assert.equal(outerElectrons(17), 7);
  assert.equal(bohrDescription('Fe'), 'Iron: 26 electrons in 4 shells: 2, 8, 14, 2.');
  assert.equal(bohrDescription('H'), 'Hydrogen: 1 electron in 1 shell: 1.');
  for (let z = 1; z <= 118; z++) assert.equal(shellsOf(z).reduce((a, b) => a + b, 0), z);
});

test('common ions and compounds', () => {
  assert.deepEqual(commonCharges('Na'), [1]);
  assert.deepEqual(commonCharges('Mg'), [2]);
  assert.deepEqual(commonCharges('Al'), [3]);
  assert.deepEqual(commonCharges('O'), [-2]);
  assert.deepEqual(commonCharges('N'), [-3]);
  assert.deepEqual(commonCharges('Cl'), [-1]);
  assert.deepEqual(commonCharges('Fe'), [2, 3]);
  assert.deepEqual(commonCharges('Ne'), []);
  assert.deepEqual(commonCharges('C'), []);
  assert.deepEqual(commonCharges('H'), [1, -1]);
  assert.equal(ionText('Fe', 3), 'Fe³⁺');
  assert.equal(ionText('O', -2), 'O²⁻');
  assert.equal(ionText('Na', 1), 'Na⁺');
  assert.equal(ionicFormula('Al', 3, 'O', -2), 'Al2O3');
  assert.equal(ionicFormula('Mg', 2, 'O', -2), 'MgO');
  assert.equal(ionicFormula('Ca', 2, 'Cl', -1), 'CaCl2');
  assert.deepEqual(exampleCompounds('Na').slice(0, 1), ['NaCl']);
  assert.deepEqual(exampleCompounds('Ne'), []);
  assert.deepEqual(exampleCompounds('Rb'), ['RbCl']);
  assert.deepEqual(exampleCompounds('Se'), ['Na2Se']);
});

test('every ion in the details is one the periodic-trends data understands', () => {
  for (const e of ELEMENTS) {
    const d = elementDetails(e.symbol);
    assert.ok(d, e.symbol);
    for (const ion of d.ions) assert.equal(parseIon(ion.plain)?.symbol, e.symbol, `${e.symbol} ${ion.plain}`);
    assert.equal(d.number, e.number);
  }
  const fe = elementDetails('Fe');
  assert.equal(fe.shortConfiguration, '[Ar] 4s² 3d⁶');
  assert.deepEqual(fe.ions.map((i) => i.plain), ['Fe2+', 'Fe3+']);
  assert.equal(fe.trends.electronegativity.text, '1.83');
  assert.equal(fe.mass, '55.85');
  assert.equal(elementDetails('Xx'), null);
});

test('finding an element by symbol, name or number', () => {
  assert.equal(findElement('fe').symbol, 'Fe');
  assert.equal(findElement('Iron').symbol, 'Fe');
  assert.equal(findElement('26').symbol, 'Fe');
  assert.equal(findElement('zzz'), null);
  assert.equal(findElement(''), null);
});

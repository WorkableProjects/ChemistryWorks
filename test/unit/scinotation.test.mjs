// Scientific-notation entry helper: every way of typing 6.02 x 10^23 reads the same, and renders with a superscript.
import test from 'node:test';
import assert from 'node:assert/strict';

const { parseSci, formatSci, sciValue, isScientific, superscript } = await import('../../js/lib/scinotation.js');

const FORMS = ['6.02e23', '6.02E23', '6.02 x 10^23', '6.02x10^23', '6.02 X 10^23', '6.02×10^23', '6.02 × 10^23', '6.02*10^23', '6.02 * 10^23', '6.02 × 10²³', '6.02×10²³', '6.02 x 10 ^ 23', '6.02e+23'];

test('every way of typing 6.02 x 10^23 reads the same', () => {
  for (const f of FORMS) {
    const p = parseSci(f);
    assert.ok(p, f);
    assert.equal(p.value, 6.02e23, f);
    assert.equal(p.mantissa, '6.02', f);
    assert.equal(p.exponent, 23, f);
    assert.equal(p.scientific, true, f);
    assert.equal(p.sigFigs, 3, f);
    assert.equal(formatSci(f), '6.02 × 10²³', f);
  }
});

test('negative numbers and negative exponents', () => {
  assert.equal(sciValue('-3.0e-4'), -3.0e-4);
  assert.equal(formatSci('-3.0e-4'), '−3.0 × 10⁻⁴');
  assert.equal(sciValue('1.6 × 10⁻¹⁹'), 1.6e-19);
  assert.equal(sciValue('1.6 x 10^-19'), 1.6e-19);
  assert.equal(sciValue('−2.5'), -2.5);
  assert.equal(formatSci('1.0 x 10^+3'), '1.0 × 10³');
});

test('plain numbers are read and kept as typed, trailing zeros included', () => {
  assert.equal(parseSci('0.00450').sigFigs, 3);
  assert.equal(parseSci('0.00450').scientific, false);
  assert.equal(formatSci('0.00450'), '0.00450');
  assert.equal(formatSci('1,200'), '1200');
  assert.equal(isScientific('4.5e3'), true);
  assert.equal(isScientific('4500'), false);
  assert.equal(sciValue(12), 12);
});

test('text that is not a number reads as null', () => {
  for (const bad of ['', '  ', 'abc', '6.02e', 'x10^3', '6.02 x 10^', '1 2', null, undefined, {}]) {
    assert.equal(parseSci(bad), null, String(bad));
    assert.equal(formatSci(bad), null, String(bad));
    assert.ok(Number.isNaN(sciValue(bad)), String(bad));
  }
});

test('superscript digits', () => {
  assert.equal(superscript(23), '²³');
  assert.equal(superscript(-3), '⁻³');
  assert.equal(superscript(0), '⁰');
});

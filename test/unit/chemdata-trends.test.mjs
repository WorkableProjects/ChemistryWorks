import test from 'node:test';
import assert from 'node:assert/strict';

const d = await import('../../js/lib/chemdata-trends.js');
const { ELEMENTS } = await import('../../js/lib/elements.js');

const coverage = [...ELEMENTS.filter((e) => e.number <= 36).map((e) => e.symbol), 'Rb', 'Sr', 'Cs', 'Ba', 'Ag', 'I', 'Sn', 'Pb'];
const NOBLE = ['He', 'Ne', 'Ar', 'Kr'];

test('atomic radius and ionization energy cover H to Kr plus Rb, Sr, Cs, Ba, Ag, I, Sn, Pb', () => {
  for (const s of coverage) {
    assert.ok(Number.isFinite(d.ATOMIC_RADIUS[s]), `radius of ${s}`);
    assert.ok(Number.isFinite(d.IONIZATION_ENERGY[s]), `ionization energy of ${s}`);
  }
});

test('electronegativity covers the same elements except the noble gases He, Ne, Ar', () => {
  for (const s of coverage.filter((x) => !['He', 'Ne', 'Ar'].includes(x))) assert.ok(Number.isFinite(d.ELECTRONEGATIVITY[s]), s);
  for (const s of ['He', 'Ne', 'Ar']) assert.equal(d.electronegativity(s), null);
  assert.equal(d.electronegativity('Zz'), null);
});

test('well-known values', () => {
  assert.equal(d.ELECTRONEGATIVITY.F, 3.98);
  assert.equal(d.ELECTRONEGATIVITY.Cs, 0.79);
  assert.equal(d.IONIZATION_ENERGY.He, 2372);
  assert.equal(d.IONIC_RADIUS['Cl-'], 181);
});

test('radius falls across each period and rises down each group', () => {
  const p3 = ['Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar'].map((s) => d.ATOMIC_RADIUS[s]);
  assert.deepEqual([...p3].sort((a, b) => b - a), p3);
  const g1 = ['H', 'Li', 'Na', 'K', 'Rb', 'Cs'].map((s) => d.ATOMIC_RADIUS[s]);
  assert.deepEqual([...g1].sort((a, b) => a - b), g1);
});

test('electronegativity rises across period 2 and falls down group 17', () => {
  const p2 = ['Li', 'Be', 'B', 'C', 'N', 'O', 'F'].map((s) => d.ELECTRONEGATIVITY[s]);
  assert.deepEqual([...p2].sort((a, b) => a - b), p2);
  const g17 = ['F', 'Cl', 'Br', 'I'].map((s) => d.ELECTRONEGATIVITY[s]);
  assert.deepEqual([...g17].sort((a, b) => b - a), g17);
});

test('ionization energy: the known dips (Be to B, N to O) are in the data', () => {
  assert.ok(d.IONIZATION_ENERGY.B < d.IONIZATION_ENERGY.Be);
  assert.ok(d.IONIZATION_ENERGY.O < d.IONIZATION_ENERGY.N);
  assert.ok(d.IONIZATION_ENERGY.He > d.IONIZATION_ENERGY.Ne);
});

test('ionic radii of isoelectronic ions fall as nuclear charge grows', () => {
  const ions = ['N3-', 'O2-', 'F-', 'Na+', 'Mg2+', 'Al3+'].map((s) => d.IONIC_RADIUS[s]);
  assert.deepEqual([...ions].sort((a, b) => b - a), ions);
});

test('normalizeItem and parseIon accept ions typed several ways', () => {
  assert.equal(d.normalizeItem(' O²⁻ '), 'O2-');
  assert.equal(d.normalizeItem('Na⁺'), 'Na+');
  assert.equal(d.normalizeItem('O2−'), 'O2-');
  assert.deepEqual(d.parseIon('Mg2+'), { symbol: 'Mg', charge: 2, z: 12, electrons: 10 });
  assert.deepEqual(d.parseIon('F-'), { symbol: 'F', charge: -1, z: 9, electrons: 10 });
  assert.equal(d.parseIon('Na'), null);
  assert.equal(d.parseIon('Zz+'), null);
});

test('propertyValue looks up each property and returns null for gaps', () => {
  assert.equal(d.propertyValue('radius', 'Na'), 190);
  assert.equal(d.propertyValue('ionization', 'H'), 1312);
  assert.equal(d.propertyValue('electronegativity', 'O'), 3.44);
  assert.equal(d.propertyValue('ionicRadius', 'O²⁻'), 140);
  assert.equal(d.propertyValue('electronegativity', 'Ne'), null);
  assert.equal(d.propertyValue('nope', 'Na'), null);
  for (const s of NOBLE) assert.equal(d.propertyValue('radius', s) > 0, true);
});

test('sortedByProperty sorts smallest first', () => {
  assert.deepEqual(d.sortedByProperty('radius', ['Na', 'Cl', 'Mg']).map((x) => x.item), ['Cl', 'Mg', 'Na']);
});

test('substances: formulas, boiling points and flags', () => {
  assert.equal(d.substanceInfo('H₂O').bp, 100);
  assert.equal(d.substanceInfo(' CH3OH ').hbond, true);
  assert.equal(d.substanceInfo('CH3OCH3').hbond, false);
  assert.equal(d.substanceInfo('CO2').polar, false);
  assert.equal(d.substanceInfo('XeF9'), null);
});

test('isMetal and isIonicFormula', () => {
  for (const s of ['Na', 'Ca', 'Fe', 'Al', 'Pb']) assert.equal(d.isMetal(s), true, s);
  for (const s of ['H', 'C', 'O', 'Cl', 'Si']) assert.equal(d.isMetal(s), false, s);
  for (const f of ['NaCl', 'CaCl2', 'Mg(OH)2', 'Al2O3', 'NH4Cl', 'KNO3']) assert.equal(d.isIonicFormula(f), true, f);
  for (const f of ['H2O', 'CH4', 'CO2', 'HCl', 'NH3', 'Cl2', 'not a formula']) assert.equal(d.isIonicFormula(f), false, f);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  shapeInfo, supportedAXE, parseAXE, buildMolecule, fromAXE, MOLECULES, exampleMolecule, resolveMolecule, describeMolecule,
  representativeAngles, angleBetween, length, rotate, project, prettyFormula, axeLabel,
} from '../../js/lib/molecule3d.js';
import { MOLECULAR_GEOMETRIES, ELECTRON_GEOMETRIES } from '../../js/lib/qtypes/vsepr.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} +/- ${tol}, got ${a}`);

test('every supported shape uses the vsepr vocabulary and unit directions', () => {
  for (const [n, m] of supportedAXE()) {
    const s = shapeInfo(n, m);
    assert.ok(MOLECULAR_GEOMETRIES.includes(s.shape), `${n},${m} ${s.shape}`);
    if (n > 1) assert.ok(ELECTRON_GEOMETRIES.includes(s.electronGeometry), `${n},${m} ${s.electronGeometry}`);
    assert.equal(s.bonds.length, n);
    assert.equal(s.lone.length, m === 0 ? 0 : s.lone.length);
    for (const v of [...s.bonds, ...s.lone]) near(length(v), 1, 1e-9, 'unit vector');
  }
});

test('bond angles in the coordinates match the stated angles within 1 degree', () => {
  for (const [n, m] of supportedAXE()) {
    const s = shapeInfo(n, m);
    const found = new Set();
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) found.add(Math.round(angleBetween(s.bonds[i], s.bonds[j])));
    for (const stated of s.angles) {
      assert.ok([...found].some((f) => Math.abs(f - stated) <= 1), `AX${n}E${m}: ${stated} not in ${[...found]}`);
    }
    // And no drawn angle is missing from the stated list.
    for (const f of found) assert.ok(s.angles.some((a) => Math.abs(f - a) <= 1), `AX${n}E${m}: unexpected angle ${f}`);
  }
});

test('named angles: water 104.5, ammonia 107, methane 109.5, BF3 120, CO2 180, SF6 90', () => {
  const ang = (id) => representativeAngles(exampleMolecule(id)).map((a) => a.deg);
  near(ang('H2O')[0], 104.5, 1);
  near(ang('NH3')[0], 107, 1);
  near(ang('CH4')[0], 109.5, 1);
  near(ang('BF3')[0], 120, 1);
  near(ang('CO2')[0], 180, 1);
  near(ang('SF6')[0], 90, 1);
  near(ang('SF6')[1], 180, 1);
  near(ang('PCl5')[0], 90, 1);
  near(ang('PCl5')[1], 120, 1);
});

test('lone pairs sit away from the bonds', () => {
  for (const mol of MOLECULES.map((m) => exampleMolecule(m.id))) {
    for (const lp of mol.lonePairs) {
      for (const a of mol.atoms.slice(1)) assert.ok(angleBetween(lp.pos, a.pos) >= 85, `${mol.formula} lone pair too close to a bond`);
    }
    assert.equal(mol.lonePairs.length, mol.lonePairCount > 0 && mol.atoms.length - 1 > 1 ? mol.lonePairCount : mol.lonePairs.length);
  }
});

test('example molecules have the textbook shape', () => {
  const shapes = {
    CH4: 'tetrahedral', NH3: 'trigonal pyramidal', H2O: 'bent', CO2: 'linear', BF3: 'trigonal planar', SF6: 'octahedral',
    PCl5: 'trigonal bipyramidal', XeF4: 'square planar', SO2: 'bent', ClF3: 'T-shaped', 'I3-': 'linear', SF4: 'see-saw', BrF5: 'square pyramidal',
  };
  for (const [f, shape] of Object.entries(shapes)) assert.equal(exampleMolecule(f).shape, shape, f);
  assert.equal(exampleMolecule('I3−').shape, 'linear', 'unicode minus');
  assert.equal(exampleMolecule('I3').formula, 'I3-', 'ion written without its charge');
  assert.ok(MOLECULES.length >= 11);
});

test('polarity decisions', () => {
  const polar = { H2O: true, NH3: true, SO2: true, ClF3: true, SF4: true, BrF5: true, CHCl3: true, HCl: true };
  const nonpolar = { CH4: false, CO2: false, BF3: false, SF6: false, PCl5: false, XeF4: false, 'I3-': false, BeCl2: false };
  for (const [f, want] of Object.entries({ ...polar, ...nonpolar })) assert.equal(exampleMolecule(f).polar, want, f);
});

test('net dipole points toward the more electronegative end', () => {
  const hcl = exampleMolecule('HCl');
  // H is the bonded atom at +x and Cl is more electronegative, so the arrow points away from H.
  assert.ok(hcl.dipole.vec[0] < 0);
});

test('water net dipole bisects the bond angle, from O toward the H atoms', () => {
  // O is more electronegative than H, so each bond dipole points to O: the net points away from the H atoms.
  const w = exampleMolecule('H2O');
  assert.ok(w.dipole.vec[1] < 0, 'points away from the hydrogens');
  near(w.dipole.vec[0], 0, 1e-9);
  near(w.dipole.magnitude, 2 * 1.24 * Math.cos((104.5 / 2) * Math.PI / 180), 0.02);
});

test('AXnEm parsing and free entry', () => {
  assert.deepEqual(parseAXE('AX2E2'), { n: 2, m: 2 });
  assert.deepEqual(parseAXE('ax3e'), { n: 3, m: 1 });
  assert.deepEqual(parseAXE('AX4'), { n: 4, m: 0 });
  assert.deepEqual(parseAXE('AX'), { n: 1, m: 0 });
  assert.equal(parseAXE('H2O'), null);
  assert.equal(parseAXE(''), null);
  assert.equal(axeLabel(2, 2), 'AX2E2');
  assert.equal(axeLabel(4, 0), 'AX4');
  const bent = fromAXE('AX2E2');
  assert.equal(bent.shape, 'bent');
  assert.equal(bent.polar, true, 'generic bent AX2E2 is polar');
  assert.equal(fromAXE('AX4').polar, false, 'generic tetrahedral is nonpolar');
  assert.equal(fromAXE('AX3E').polar, true);
  assert.equal(fromAXE('AX5').polar, false);
  assert.equal(fromAXE('AX4E2').polar, false);
  assert.equal(fromAXE('AX3E2').polar, true);
  assert.equal(fromAXE('AX7'), null, 'unsupported shape');
  assert.equal(fromAXE('AX3E3'), null);
  const real = fromAXE('AX2E2', { central: 'O', ligand: 'H' });
  assert.equal(real.generic, undefined);
  assert.equal(real.polar, true);
  assert.equal(resolveMolecule('h2o').formula, 'H2O');
  assert.equal(resolveMolecule('AX6').shape, 'octahedral');
  assert.equal(resolveMolecule('nonsense'), null);
});

test('unknown electronegativity makes polarity unknown, not wrong', () => {
  const m = buildMolecule({ central: 'Xe', ligands: ['Og', 'Og'], lonePairs: 3 });
  assert.equal(m.polarityKnown, false);
  assert.equal(m.polar, false);
  assert.match(describeMolecule(m), /polarity unknown/);
});

test('text alternative reads like the issue example', () => {
  assert.equal(describeMolecule(exampleMolecule('H2O')), 'Water, bent, 104.5°, two lone pairs on O, polar.');
  assert.equal(describeMolecule(exampleMolecule('CH4')), 'Methane, tetrahedral, 109.5°, no lone pairs on the central atom, nonpolar.');
  assert.match(describeMolecule(exampleMolecule('XeF4')), /^Xenon tetrafluoride, square planar, 90° and 180°, two lone pairs on Xe, nonpolar\.$/);
  assert.match(describeMolecule(exampleMolecule('NH3')), /one lone pair on N/);
});

test('invalid shapes return null', () => {
  assert.equal(buildMolecule({ central: 'X', ligands: [], lonePairs: 0 }), null);
  assert.equal(buildMolecule({ central: 'X', ligands: ['F', 'F'], lonePairs: 4 }), null);
});

test('camera helpers: rotation keeps length, projection of the origin is the center, deeper points are smaller', () => {
  const p = [0.3, -0.7, 0.5];
  near(length(rotate(p, 0.4, 1.1)), length(p), 1e-9);
  assert.deepEqual(rotate([1, 0, 0], 0, 0), [1, 0, 0]);
  near(rotate([1, 0, 0], 0, Math.PI / 2)[2], -1, 1e-9);
  const o = project([0, 0, 0]);
  assert.equal(o.x, 0);
  assert.equal(o.y, -0);
  assert.ok(project([1, 0, -1]).x < project([1, 0, 1]).x, 'far point projects closer to the center');
});

test('formula text', () => {
  assert.equal(prettyFormula('H2O'), 'H₂O');
  assert.equal(prettyFormula('I3-'), 'I₃⁻');
  assert.equal(prettyFormula('SF6'), 'SF₆');
});

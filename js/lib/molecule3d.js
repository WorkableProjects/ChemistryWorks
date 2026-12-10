// Molecule geometry for the explorer (3D viewer). Pure functions, no DOM.
//   buildMolecule({ central, ligands, lonePairs })  -> atoms, bonds, lone pairs, bond angles, bond dipoles, net dipole
//   MOLECULES                                      -> the example molecules offered in the viewer
//   fromAXE('AX2E2', { central, ligand })          -> buildMolecule for a free AXnEm entry
// Directions are unit vectors [x, y, z] from the central atom. Bonds are drawn with length 1. Shapes follow the same
// vocabulary as the `vsepr` question type (js/lib/qtypes/vsepr.js). Only lone pairs on the central atom are modelled.
import { electronegativity } from './chemdata-trends.js';

const SQ3 = Math.sqrt(3);
const T = 1 / SQ3;
const DEG = Math.PI / 180;

/** Net-dipole size (in electronegativity units) below which a molecule counts as nonpolar. */
export const POLAR_THRESHOLD = 0.1;

export const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
/** Angle between two direction vectors, in degrees. */
export const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) * 180 / Math.PI;

const TETRA = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((v) => scale(v, T));
const TBP_AX = [[0, 1, 0], [0, -1, 0]];
const TBP_EQ = [[1, 0, 0], [-0.5, 0, SQ3 / 2], [-0.5, 0, -SQ3 / 2]];
const OCT = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]];

/** Bonds at polar angle phi from +y, spread 120 degrees apart (trigonal pyramid). */
function pyramid(alpha) {
  const phi = Math.acos(Math.sqrt((2 * Math.cos(alpha * DEG) + 1) / 3));
  return [0, 120, 240].map((t) => [Math.sin(phi) * Math.cos(t * DEG), Math.cos(phi), Math.sin(phi) * Math.sin(t * DEG)]);
}
const bentBonds = (alpha) => [[Math.sin(alpha * DEG / 2), Math.cos(alpha * DEG / 2), 0], [-Math.sin(alpha * DEG / 2), Math.cos(alpha * DEG / 2), 0]];
const LP = 54.75 * DEG; // the two lone pairs of AX2E2 sit above and below the bond plane

/**
 * Shapes by "bonds,lone pairs" on the central atom. `angles` are the angles drawn (degrees); `angleText` is how they are
 * written for people. `bonds` / `lone` are the directions.
 */
const SHAPE_ROWS = {
  '1,0': { shape: 'linear', electron: 'linear', bonds: [[1, 0, 0]], lone: [], angles: [], angleText: '' },
  '1,1': { shape: 'linear', electron: 'linear', bonds: [[1, 0, 0]], lone: [[-1, 0, 0]], angles: [], angleText: '' },
  '1,2': { shape: 'linear', electron: 'linear', bonds: [[1, 0, 0]], lone: [[-1, 0, 0]], angles: [], angleText: '' },
  '1,3': { shape: 'linear', electron: 'linear', bonds: [[1, 0, 0]], lone: [[-1, 0, 0]], angles: [], angleText: '' },
  '2,0': { shape: 'linear', electron: 'linear', bonds: [[1, 0, 0], [-1, 0, 0]], lone: [], angles: [180], angleText: '180°' },
  '2,1': { shape: 'bent', electron: 'trigonal planar', bonds: bentBonds(119), lone: [[0, -1, 0]], angles: [119], angleText: '<120°' },
  '2,2': { shape: 'bent', electron: 'tetrahedral', bonds: bentBonds(104.5), lone: [[0, -Math.cos(LP), Math.sin(LP)], [0, -Math.cos(LP), -Math.sin(LP)]], angles: [104.5], angleText: '104.5°' },
  '2,3': { shape: 'linear', electron: 'trigonal bipyramidal', bonds: TBP_AX, lone: TBP_EQ, angles: [180], angleText: '180°' },
  '3,0': { shape: 'trigonal planar', electron: 'trigonal planar', bonds: [90, 210, 330].map((t) => [Math.cos(t * DEG), Math.sin(t * DEG), 0]), lone: [], angles: [120], angleText: '120°' },
  '3,1': { shape: 'trigonal pyramidal', electron: 'tetrahedral', bonds: pyramid(107), lone: [[0, -1, 0]], angles: [107], angleText: '107°' },
  '3,2': { shape: 'T-shaped', electron: 'trigonal bipyramidal', bonds: [TBP_AX[0], TBP_AX[1], TBP_EQ[0]], lone: [TBP_EQ[1], TBP_EQ[2]], angles: [90, 180], angleText: '<90° and 180°' },
  '4,0': { shape: 'tetrahedral', electron: 'tetrahedral', bonds: TETRA, lone: [], angles: [109.5], angleText: '109.5°' },
  '4,1': { shape: 'see-saw', electron: 'trigonal bipyramidal', bonds: [TBP_AX[0], TBP_AX[1], TBP_EQ[0], TBP_EQ[1]], lone: [TBP_EQ[2]], angles: [90, 120, 180], angleText: '<90°, <120° and <180°' },
  '4,2': { shape: 'square planar', electron: 'octahedral', bonds: [OCT[0], OCT[1], OCT[2], OCT[3]], lone: [OCT[4], OCT[5]], angles: [90, 180], angleText: '90° and 180°' },
  '5,0': { shape: 'trigonal bipyramidal', electron: 'trigonal bipyramidal', bonds: [...TBP_AX, ...TBP_EQ], lone: [], angles: [90, 120, 180], angleText: '90°, 120° and 180°' },
  '5,1': { shape: 'square pyramidal', electron: 'octahedral', bonds: [OCT[4], OCT[0], OCT[1], OCT[2], OCT[3]], lone: [OCT[5]], angles: [90, 180], angleText: '<90° and <180°' },
  '6,0': { shape: 'octahedral', electron: 'octahedral', bonds: OCT, lone: [], angles: [90, 180], angleText: '90° and 180°' },
};

export const MAX_BONDS = 6;
export const MAX_LONE_PAIRS = 3;

/** Shape data for n bonded atoms and m lone pairs on the central atom, or null when the pair is not supported. */
export function shapeInfo(n, m) {
  const row = SHAPE_ROWS[`${n},${m}`];
  if (!row) return null;
  return {
    n, m, shape: row.shape, electronGeometry: row.electron, angles: row.angles.slice(), angleText: row.angleText,
    bonds: row.bonds.map(norm), lone: row.lone.map(norm), domains: n + m,
  };
}

/** All supported [n, m] pairs, e.g. [[1,0], [2,0], ...]. */
export const supportedAXE = () => Object.keys(SHAPE_ROWS).map((k) => k.split(',').map(Number));

/** "AX2E2" / "ax4" / "AX3E" -> { n, m }, or null when it is not an AXnEm formula. */
export function parseAXE(text) {
  const t = String(text ?? '').trim();
  const m = /^A\s*X\s*(\d*)\s*(E\s*(\d*))?$/i.exec(t);
  if (!m) return null;
  const n = m[1] === '' ? 1 : Number(m[1]);
  const lone = m[2] ? (m[3] === '' ? 1 : Number(m[3])) : 0;
  return { n, m: lone };
}

export const axeLabel = (n, m) => `AX${n > 1 ? n : ''}${m ? `E${m > 1 ? m : ''}` : ''}`;

const NUM_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
export const lonePairWords = (m) => `${NUM_WORDS[m] || m} lone ${m === 1 ? 'pair' : 'pairs'}`;

/**
 * Build a molecule. `ligands` are element symbols (one per bonded atom, in order); the central atom has `lonePairs` lone pairs.
 * Dipoles use Pauling electronegativity and point toward the more electronegative atom (the delta-minus end).
 * Returns null when the shape is not supported.
 */
export function buildMolecule({ central = 'A', ligands = [], lonePairs = 0, name = '', formula = '', charge = 0 } = {}) {
  const n = ligands.length;
  const info = shapeInfo(n, lonePairs);
  if (!info) return null;
  const enC = electronegativity(central);
  const atoms = [{ symbol: central, pos: [0, 0, 0], role: 'central' }];
  const bonds = [];
  const bondDipoles = [];
  let net = [0, 0, 0];
  let unknown = false;
  info.bonds.forEach((dir, i) => {
    const sym = ligands[i];
    atoms.push({ symbol: sym, pos: dir.slice(), role: 'ligand' });
    bonds.push({ from: 0, to: i + 1 });
    const enL = electronegativity(sym);
    const delta = enC === null || enL === null ? null : enL - enC;
    if (delta === null) unknown = true;
    bondDipoles.push({ index: i, delta });
    if (delta !== null) net = add(net, scale(dir, delta));
  });
  const magnitude = length(net);
  const angles = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) angles.push({ i: i + 1, j: j + 1, deg: angleBetween(info.bonds[i], info.bonds[j]) });
  return {
    name, formula, charge, central, ligands: ligands.slice(), lonePairCount: lonePairs, axe: axeLabel(n, lonePairs),
    shape: info.shape, electronGeometry: info.electronGeometry, angleText: info.angleText, idealAngles: info.angles,
    atoms, bonds, lonePairs: info.lone.map((dir) => ({ pos: dir.slice() })), angles, bondDipoles,
    dipole: { vec: net, magnitude, unknown }, polar: !unknown && magnitude >= POLAR_THRESHOLD, polarityKnown: !unknown,
  };
}

/**
 * Free entry: an AXnEm formula with optional element symbols for A and X. With no elements (generic A and X) every A-X bond
 * counts as polar with X the more electronegative atom, so the shape alone decides polarity.
 */
export function fromAXE(text, { central = '', ligand = '' } = {}) {
  const p = parseAXE(text);
  if (!p) return null;
  const info = shapeInfo(p.n, p.m);
  if (!info) return null;
  const generic = !central || !ligand || electronegativity(central) === null || electronegativity(ligand) === null;
  const mol = buildMolecule({ central: central || 'A', ligands: Array.from({ length: p.n }, () => ligand || 'X'), lonePairs: p.m, name: axeLabel(p.n, p.m) });
  if (generic) {
    let net = [0, 0, 0];
    info.bonds.forEach((d) => { net = add(net, d); });
    mol.bondDipoles = info.bonds.map((_, i) => ({ index: i, delta: 1 }));
    mol.dipole = { vec: net, magnitude: length(net), unknown: false };
    mol.polar = mol.dipole.magnitude >= POLAR_THRESHOLD;
    mol.polarityKnown = true;
    mol.generic = true;
  }
  return mol;
}

// formula | name | central | bonded atoms | lone pairs on the central atom | charge
const ROWS = [
  ['HCl', 'Hydrogen chloride', 'Cl', ['H'], 3],
  ['BeCl2', 'Beryllium chloride', 'Be', ['Cl', 'Cl'], 0],
  ['CO2', 'Carbon dioxide', 'C', ['O', 'O'], 0],
  ['BF3', 'Boron trifluoride', 'B', ['F', 'F', 'F'], 0],
  ['SO2', 'Sulfur dioxide', 'S', ['O', 'O'], 1],
  ['CH4', 'Methane', 'C', ['H', 'H', 'H', 'H'], 0],
  ['CHCl3', 'Chloroform', 'C', ['H', 'Cl', 'Cl', 'Cl'], 0],
  ['NH3', 'Ammonia', 'N', ['H', 'H', 'H'], 1],
  ['H2O', 'Water', 'O', ['H', 'H'], 2],
  ['PCl5', 'Phosphorus pentachloride', 'P', ['Cl', 'Cl', 'Cl', 'Cl', 'Cl'], 0],
  ['SF4', 'Sulfur tetrafluoride', 'S', ['F', 'F', 'F', 'F'], 1],
  ['ClF3', 'Chlorine trifluoride', 'Cl', ['F', 'F', 'F'], 2],
  ['I3-', 'Triiodide ion', 'I', ['I', 'I'], 3, -1],
  ['SF6', 'Sulfur hexafluoride', 'S', ['F', 'F', 'F', 'F', 'F', 'F'], 0],
  ['BrF5', 'Bromine pentafluoride', 'Br', ['F', 'F', 'F', 'F', 'F'], 1],
  ['XeF4', 'Xenon tetrafluoride', 'Xe', ['F', 'F', 'F', 'F'], 2],
];

/** Example molecules offered in the viewer. */
export const MOLECULES = ROWS.map(([formula, name, central, ligands, lonePairs, charge = 0]) => ({ id: formula, formula, name, central, ligands, lonePairs, charge }));

/** Formula with subscripts and charge as readable text: "H2O" -> "H₂O", "I3-" -> "I₃⁻". */
export function prettyFormula(formula) {
  const SUB = '₀₁₂₃₄₅₆₇₈₉';
  return String(formula).replace(/(\d+)(?=[A-Z]|$|[+-])/g, (d) => [...d].map((c) => SUB[Number(c)]).join('')).replace(/[+-]$/, (s) => (s === '+' ? '⁺' : '⁻'));
}

const cache = new Map();
/** The built example molecule with this formula ("H2O", "i3-", "I3" for the ion), or null. */
export function exampleMolecule(id) {
  const key = String(id ?? '').trim().toLowerCase().replace(/[−–]/g, '-');
  const row = MOLECULES.find((m) => m.id.toLowerCase() === key || m.id.toLowerCase().replace(/-$/, '') === key);
  if (!row) return null;
  if (!cache.has(row.id)) cache.set(row.id, buildMolecule(row));
  return cache.get(row.id);
}

/** Any molecule the viewer can show for a text: an example formula, or an AXnEm entry. */
export const resolveMolecule = (text, opts) => exampleMolecule(text) || fromAXE(text, opts);

/** One-sentence text alternative, e.g. "Water, bent, 104.5°, two lone pairs on O, polar." */
export function describeMolecule(mol) {
  if (!mol) return '';
  const parts = [mol.name || mol.formula || mol.axe, mol.shape];
  if (mol.angleText) parts.push(mol.angleText);
  parts.push(mol.lonePairCount ? `${lonePairWords(mol.lonePairCount)} on ${mol.central}` : 'no lone pairs on the central atom');
  parts.push(!mol.polarityKnown ? 'polarity unknown' : mol.polar ? 'polar' : 'nonpolar');
  return `${parts.join(', ')}.`;
}

/** At most `max` angle pairs, one per distinct angle value (the first pair that has it), smallest first. */
export function representativeAngles(mol, max = 4) {
  const seen = new Set();
  const out = [];
  for (const a of [...mol.angles].sort((x, y) => x.deg - y.deg)) {
    const k = Math.round(a.deg);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(a);
  }
  return out.slice(0, max);
}

/* ------------------------------------------------------------------ camera (shared by the WebGL and 2D renderers) */

/** Rotate a point about the y axis, then the x axis (angles in radians). */
export function rotate(p, rx, ry) {
  const cy = Math.cos(ry); const sy = Math.sin(ry);
  const x1 = p[0] * cy + p[2] * sy;
  const z1 = -p[0] * sy + p[2] * cy;
  const cx = Math.cos(rx); const sx = Math.sin(rx);
  return [x1, p[1] * cx - z1 * sx, p[1] * sx + z1 * cx];
}

/** Perspective projection: x and y in model units times the scale k (y points down on screen). */
export function project(p, { zoom = 1, distance = 6 } = {}) {
  const k = (distance / (distance - p[2])) * zoom;
  return { x: p[0] * k, y: -p[1] * k, depth: p[2], k };
}

export const clampZoom = (z) => Math.min(3, Math.max(0.4, z));

const RADII = { H: 0.22, C: 0.3, N: 0.29, O: 0.28, F: 0.26, B: 0.3, Be: 0.32 };
/** Drawn radius of an atom, relative to a bond length of 1. */
export const atomRadius = (symbol) => (Object.hasOwn(RADII, symbol) ? RADII[symbol] : 0.38);

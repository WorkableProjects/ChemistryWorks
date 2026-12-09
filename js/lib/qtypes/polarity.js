// `polarity` question type: bond polarity and molecule polarity. Pure definition, no DOM.
//   { type: 'polarity', mode: 'bond', pairs: [['H', 'Cl'], ['C', 'C']], marking: false, showValues: true, thresholds: { nonpolar: 0.4, ionic: 1.7 } }
//     The student classifies each bond: nonpolar covalent (ΔEN below `nonpolar`), polar covalent, or ionic (ΔEN above `ionic`).
//     With `marking` on, the student also marks which atom of each polar bond is δ− (the more electronegative one).
//     Answer: { classes: ['polar', 'nonpolar'], poles: ['Cl', ''] } (one entry per pair). Score: classes 0.7 + marking 0.3 (classes
//     only when `marking` is off or no bond is polar).
//   { type: 'polarity', mode: 'molecule', formula: 'CO2', shape: 'linear', pairs: [['C', 'O'], ['C', 'O']], showValues: true }
//     `pairs` lists every bond of the molecule. The student names the shape (VSEPR) and says polar or nonpolar. The key for polar
//     or nonpolar is decided by code from the shape and the bonds. Answer: { shape: 'linear', polarity: 'nonpolar' }.
//     Score: shape 0.5 + polar or nonpolar 0.5.
import { registerType } from './registry.js';
import { MOLECULAR_GEOMETRIES } from './vsepr.js';
import { electronegativity } from '../chemdata-trends.js';
import { str, isObj, bool, DASH } from './shared.js';

export const MODES = ['bond', 'molecule'];
export const CLASSES = { nonpolar: 'Nonpolar covalent', polar: 'Polar covalent', ionic: 'Ionic' };
export const CLASS_IDS = Object.keys(CLASSES);
export const classLabel = (id) => CLASSES[id] || DASH;
export const POLARITIES = { polar: 'Polar', nonpolar: 'Nonpolar' };
export const DEFAULT_THRESHOLDS = { nonpolar: 0.4, ionic: 1.7 };
export const CLASS_WEIGHT = 0.7;
export const MARK_WEIGHT = 0.3;
export const SHAPE_WEIGHT = 0.5;
export const MAX_PAIRS = 8;

/** Shapes whose bond dipoles cancel when every bond is the same. Shapes with a lone pair on the centre (bent, pyramidal, ...) never cancel. */
export const SYMMETRIC_SHAPES = ['linear', 'trigonal planar', 'tetrahedral', 'trigonal bipyramidal', 'square planar', 'octahedral'];

const round2 = (n) => Math.round(n * 100) / 100;
const num = (v, d) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));

/** Bonds written "H-Cl", "H–Cl" or "C=O", one pair per bond, from text or an array of pairs. */
export function parsePairs(value) {
  const list = Array.isArray(value) ? value : str(value).split(/[,;\n]+/);
  const out = [];
  for (const item of list) {
    const pair = Array.isArray(item) ? item.map((x) => str(x).trim()) : str(item).trim().split(/\s*[-–—−=≡]\s*/);
    if (pair.length === 2 && pair[0] && pair[1]) out.push([pair[0], pair[1]]);
    else if (str(item).trim()) out.push([str(item).trim(), '']);
  }
  return out;
}

/** ΔEN of two element symbols (rounded to 2 places), or null when either has no electronegativity. */
export function deltaEN(a, b) {
  const x = electronegativity(a);
  const y = electronegativity(b);
  return x === null || y === null ? null : round2(Math.abs(x - y));
}

export function thresholdsOf(q) {
  const t = isObj(q.thresholds) ? q.thresholds : {};
  return { nonpolar: num(t.nonpolar, DEFAULT_THRESHOLDS.nonpolar), ionic: num(t.ionic, DEFAULT_THRESHOLDS.ionic) };
}

/** Bond class for a ΔEN: below `nonpolar` nonpolar covalent, up to and including `ionic` polar covalent, above it ionic. */
export function classify(delta, thresholds = DEFAULT_THRESHOLDS) {
  if (delta === null || delta === undefined) return '';
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
  if (delta < t.nonpolar) return 'nonpolar';
  if (delta > t.ionic) return 'ionic';
  return 'polar';
}

/** The atom that holds the bonding electrons more (δ−) in a bond, or '' for a bond between equal atoms. */
export function negativeEnd(pair) {
  const x = electronegativity(pair[0]);
  const y = electronegativity(pair[1]);
  if (x === null || y === null || x === y) return '';
  return x > y ? pair[0] : pair[1];
}

/** Class of each bond of the question. */
export const bondClasses = (q) => (q.pairs || []).map((p) => classify(deltaEN(p[0], p[1]), thresholdsOf(q)));
/** δ− atom of each bond that is polar; '' for the others. */
export const bondPoles = (q) => (q.pairs || []).map((p, i) => (bondClasses(q)[i] === 'polar' ? negativeEnd(p) : ''));

/** Polar or nonpolar molecule, from the shape and the bonds: no polar bond, or identical polar bonds in a symmetric shape, cancel out. */
export function moleculePolarity(q) {
  const pairs = q.pairs || [];
  const kinds = pairs.map((p) => classify(deltaEN(p[0], p[1]), thresholdsOf(q)));
  if (!kinds.some((k) => k !== 'nonpolar')) return 'nonpolar';
  const same = pairs.every((p) => p[0] === pairs[0][0] && p[1] === pairs[0][1]);
  // A single polar bond (HCl) has nothing to cancel it.
  return pairs.length > 1 && SYMMETRIC_SHAPES.includes(q.shape) && same ? 'nonpolar' : 'polar';
}

/** Feedback that names the misconception behind a wrong answer. */
export function feedbackFor(q, answer) {
  const a = isObj(answer) ? answer : {};
  const parts = [];
  if (q.mode === 'molecule') {
    if (a.shape && a.shape !== q.shape) parts.push(`The shape is ${q.shape}: count the bonds and lone pairs on the central atom.`);
    const key = moleculePolarity(q);
    if (a.polarity && a.polarity !== key) {
      const polarBonds = bondClasses(q).some((k) => k !== 'nonpolar');
      if (key === 'nonpolar') parts.push(polarBonds ? 'Polar bonds do not always make a polar molecule: in a symmetric shape the bond dipoles cancel.' : 'Every bond here is nonpolar, so there is no dipole and the molecule is nonpolar.');
      else parts.push('The bond dipoles do not cancel in this shape, so the molecule is polar.');
    }
    return parts.join(' ');
  }
  const classes = bondClasses(q);
  const given = Array.isArray(a.classes) ? a.classes : [];
  classes.forEach((k, i) => {
    if (!given[i] || given[i] === k) return;
    const p = q.pairs[i].join('–');
    const d = deltaEN(q.pairs[i][0], q.pairs[i][1]);
    const t = thresholdsOf(q);
    if (k === 'nonpolar') parts.push(`${p}: ΔEN is ${d}, below ${t.nonpolar}, so the electrons are shared about equally.`);
    else if (k === 'ionic') parts.push(`${p}: ΔEN is ${d}, above ${t.ionic}, so the electrons are transferred: the bond is ionic.`);
    else parts.push(`${p}: ΔEN is ${d}, between ${t.nonpolar} and ${t.ionic}, so the electrons are shared unequally: polar covalent.`);
  });
  if (q.marking) {
    const poles = bondPoles(q);
    const marked = Array.isArray(a.poles) ? a.poles : [];
    poles.forEach((end, i) => {
      if (end && marked[i] && marked[i] !== end) parts.push(`In ${q.pairs[i].join('–')} the more electronegative atom, ${end}, pulls the electrons and is δ−.`);
    });
  }
  return parts.join(' ');
}

const pairText = (p) => `${p[0]}–${p[1]}`;
const poleText = (end) => (end ? `, δ− on ${end}` : '');

export const def = {
  type: 'polarity',
  label: 'Bond and molecule polarity',
  shortLabel: 'Polarity',
  group: 'Chemistry',
  manual: false,
  layout: 'wide',

  normalize(q) {
    q.mode = MODES.includes(q.mode) ? q.mode : 'bond';
    q.pairs = parsePairs(q.pairs);
    q.marking = bool(q.marking, false);
    q.showValues = bool(q.showValues, true);
    const t = isObj(q.thresholds) ? q.thresholds : {};
    q.thresholds = { nonpolar: num(t.nonpolar, DEFAULT_THRESHOLDS.nonpolar), ionic: num(t.ionic, DEFAULT_THRESHOLDS.ionic) };
    if (q.mode === 'molecule') {
      q.formula = str(q.formula).trim();
      q.shape = MOLECULAR_GEOMETRIES.find((s) => s.toLowerCase() === str(q.shape).trim().toLowerCase()) || str(q.shape).trim();
    } else { delete q.formula; delete q.shape; }
  },

  validate(q, where, errors) {
    if (!q.pairs.length) { errors.push(`${where}: list at least one bond, such as H-Cl.`); return; }
    if (q.pairs.length > MAX_PAIRS) errors.push(`${where}: use at most ${MAX_PAIRS} bonds.`);
    q.pairs.forEach((p, i) => {
      if (!p[1]) errors.push(`${where}: bond ${i + 1} needs two element symbols, such as H-Cl.`);
      else if (deltaEN(p[0], p[1]) === null) errors.push(`${where}: no electronegativity for bond ${i + 1} (${pairText(p)}). Use elements with a Pauling value.`);
    });
    const t = q.thresholds;
    if (!(t.nonpolar >= 0 && t.ionic > t.nonpolar)) errors.push(`${where}: the nonpolar limit must be 0 or more and below the ionic limit.`);
    if (q.mode === 'molecule') {
      if (!q.formula) errors.push(`${where}: give the molecule's formula.`);
      if (!MOLECULAR_GEOMETRIES.includes(q.shape)) errors.push(`${where}: shape must be one of ${MOLECULAR_GEOMETRIES.join(', ')}.`);
    }
  },

  blank(base) {
    return { ...base, text: 'Classify each bond.', mode: 'bond', pairs: [['H', 'Cl'], ['C', 'C'], ['Na', 'Cl']], marking: true, showValues: true, thresholds: { ...DEFAULT_THRESHOLDS } };
  },

  isAnswered(q, a) {
    if (!isObj(a)) return false;
    if (q.mode === 'molecule') return !!(a.shape || a.polarity);
    return Array.isArray(a.classes) && a.classes.some(Boolean);
  },

  grade(q, a) {
    const x = isObj(a) ? a : {};
    if (!q.pairs.length) return { fraction: 0, full: false };
    if (q.mode === 'molecule') {
      const shape = x.shape === q.shape;
      const pol = x.polarity === moleculePolarity(q);
      return { fraction: (shape ? SHAPE_WEIGHT : 0) + (pol ? 1 - SHAPE_WEIGHT : 0), full: shape && pol };
    }
    const keys = bondClasses(q);
    const given = Array.isArray(x.classes) ? x.classes : [];
    const rightClass = keys.filter((k, i) => given[i] === k).length;
    const poles = bondPoles(q);
    const polarCount = poles.filter(Boolean).length;
    if (!q.marking || !polarCount) {
      const full = rightClass === keys.length;
      return { fraction: rightClass / keys.length, full };
    }
    const marked = Array.isArray(x.poles) ? x.poles : [];
    const rightPole = poles.filter((end, i) => end && given[i] === 'polar' && marked[i] === end).length;
    const full = rightClass === keys.length && rightPole === polarCount;
    const f = CLASS_WEIGHT * (rightClass / keys.length) + MARK_WEIGHT * (rightPole / polarCount);
    return { fraction: full ? 1 : Math.min(f, 0.99), full };
  },

  format(q, a) {
    const x = isObj(a) ? a : {};
    if (q.mode === 'molecule') return `Shape: ${x.shape || DASH}; ${x.polarity || DASH}`;
    const given = Array.isArray(x.classes) ? x.classes : [];
    const poles = Array.isArray(x.poles) ? x.poles : [];
    return q.pairs.map((p, i) => `${pairText(p)}: ${given[i] ? classLabel(given[i]).toLowerCase() : DASH}${q.marking && given[i] === 'polar' ? poleText(poles[i]) : ''}`).join('; ');
  },

  keyText(q) {
    if (q.mode === 'molecule') return `Shape: ${q.shape || DASH}; ${moleculePolarity(q)}`;
    const keys = bondClasses(q);
    const poles = bondPoles(q);
    return q.pairs.map((p, i) => `${pairText(p)}: ${classLabel(keys[i]).toLowerCase() || DASH}${q.marking ? poleText(poles[i]) : ''}`).join('; ');
  },

  correctAnswer(q) {
    if (q.mode === 'molecule') return { shape: q.shape, polarity: moleculePolarity(q) };
    const out = { classes: bondClasses(q) };
    if (q.marking) out.poles = bondPoles(q);
    return out;
  },
};

registerType(def);
export default def;

// `stoich` question type: stoichiometry worked step by step. Pure definition, no DOM.
//   { type: 'stoich', equation: 'H2 + O2 -> H2O',          the equation need not be balanced: it is balanced in code (balanceEquation)
//     mode: 'mass-mass' | 'mass-volume' | 'molarity' | 'limiting' | 'percent-yield',
//     given: { species: 'H2', value: '4.00', unit: 'g' },     unit g | mol | L (L = gas at STP)
//     given2?: { species, value, unit },                      limiting: the second reactant
//     target: 'H2O',                                          the substance asked for
//     actual?: { value: '30.0', unit: 'g' },                  percent-yield: what the student collected
//     solution?: { volumeL: '0.500' },                        molarity: volume of solution
//     tolerance: 1,                                           relative %, default 1
//     sigFigs?: 3,                                            digits the FINAL answer must show (half credit when wrong)
//     guide: true,                                            false = only the final answer box, all or nothing
//     vary?: { m: { min: 2, max: 8, step: 0.5 } } }           algorithmic, like gaslaw: "{m}" in text and in the values
//   Answer: { coefficients: ['2','1','2'], molarMass, moles, molarMass2, moles2, ratio, limiting, molesTarget, molarMassTarget,
//             theoretical, value }   all text; each key exists only for the steps of the mode (see stepSpecs)
//   Steps (weights 1, final 2): balance -> molar mass and moles of the given (mass: ÷ molar mass; L: ÷ 22.4 L/mol) -> mole ratio
//   -> moles of the target -> (molar mass of the target) -> final value. limiting: both reactants, then which one is limiting and the
//   theoretical yield. percent-yield: theoretical yield, then the percent. Grading carries forward (js/lib/stepcredit.js): a wrong
//   molar mass followed by correct math with it loses only the molar-mass step.
import { registerType } from './registry.js';
import { addInstantiateStep } from '../instantiate-steps.js';
import { drawVariables, substitute } from '../algorithmic.js';
import { molarMass, parseFormulaCounts, STP_MOLAR_VOLUME } from '../chemfuncs.js';
import { normalizeFormula } from '../formula.js';
import { formatWithSigFigs } from './sigfigs.js';
import { gradeChain, parseNumberText, parseText, stepMessages, DEFAULT_TOLERANCE } from '../stepcredit.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === undefined || v === null ? '' : String(v));
const DASH = '—';
export { DEFAULT_TOLERANCE };

export const MODES = {
  'mass-mass': 'Mass to mass',
  'mass-volume': 'Mass and gas volume (STP)',
  molarity: 'Molarity of a product',
  limiting: 'Limiting reactant',
  'percent-yield': 'Percent yield',
};
export const MODE_IDS = Object.keys(MODES);
export const GIVEN_UNITS = ['g', 'mol', 'L'];

/* ------------------------------------------------------------------ equations */

/** { reactants: [formula], products: [formula] } from "H2 + O2 -> H2O" (also → = =>), or null. Leading coefficients are dropped. */
export function parseEquation(text) {
  const sides = str(text).trim().split(/\s*(?:->|→|=>|⟶|=)\s*/);
  if (sides.length !== 2) return null;
  const species = (side) => {
    let parts = side.split(/\s+\+\s+/);
    if (parts.length === 1 && !/\^/.test(side)) parts = side.split(/\s*\+\s*/);
    return parts.map((p) => p.trim().replace(/^\d+\s*(?=[A-Z(])/, '')).filter(Boolean);
  };
  const reactants = species(sides[0]);
  const products = species(sides[1]);
  return reactants.length && products.length ? { reactants, products } : null;
}

/** The smallest whole-number coefficients that balance the equation, as { reactants, products, coefficients }, or null. */
export function balanceEquation(text) {
  const eq = parseEquation(text);
  if (!eq) return null;
  const all = [...eq.reactants, ...eq.products];
  const counts = all.map((f) => parseFormulaCounts(f));
  if (counts.some((c) => !c)) return null;
  const nr = eq.reactants.length;
  const elements = [...new Set(counts.flatMap((c) => Object.keys(c)))];
  const n = all.length;
  const M = elements.map((e) => counts.map((c, j) => (j < nr ? 1 : -1) * (c[e] || 0)));
  // Reduced row echelon form; the equation balances uniquely when exactly one column is free.
  const pivots = [];
  let row = 0;
  for (let col = 0; col < n && row < M.length; col++) {
    let best = row;
    for (let r = row + 1; r < M.length; r++) if (Math.abs(M[r][col]) > Math.abs(M[best][col])) best = r;
    if (Math.abs(M[best][col]) < 1e-9) continue;
    [M[row], M[best]] = [M[best], M[row]];
    const p = M[row][col];
    M[row] = M[row].map((x) => x / p);
    for (let r = 0; r < M.length; r++) {
      if (r === row) continue;
      const f = M[r][col];
      if (f) M[r] = M[r].map((x, k) => x - f * M[row][k]);
    }
    pivots.push(col);
    row++;
  }
  const free = [...Array(n).keys()].filter((c) => !pivots.includes(c));
  if (free.length !== 1) return null;
  const x = Array(n).fill(0);
  x[free[0]] = 1;
  pivots.forEach((col, r) => { x[col] = -M[r][free[0]]; });
  const v = x.every((y) => y <= 1e-9) ? x.map((y) => -y) : x;
  if (!v.every((y) => y > 1e-9)) return null;
  const min = Math.min(...v);
  for (let k = 1; k <= 60; k++) {
    const ints = v.map((y) => (y / min) * k);
    if (!ints.every((y) => Math.abs(y - Math.round(y)) < 1e-6)) continue;
    const coefficients = ints.map(Math.round);
    const balanced = elements.every((e) => coefficients.reduce((s, c, j) => s + (j < nr ? 1 : -1) * c * (counts[j][e] || 0), 0) === 0);
    return balanced ? { reactants: eq.reactants, products: eq.products, coefficients } : null;
  }
  return null;
}

/** "2 H2 + O2 → 2 H2O". */
export function equationString(species, coefficients, nReactants) {
  const term = (f, i) => { const c = coefficients && coefficients[i]; return c && Number(c) !== 1 ? `${c} ${f}` : f; };
  const t = species.map(term);
  return `${t.slice(0, nReactants).join(' + ')} → ${t.slice(nReactants).join(' + ')}`;
}

/* ------------------------------------------------------------------ the question's own numbers */

const numberOf = parseNumberText;
const sameFormula = (a, b) => normalizeFormula(str(a)) === normalizeFormula(str(b));
const givenOf = (q, key) => (isObj(q[key]) ? q[key] : {});
const givenUnit = (g) => (GIVEN_UNITS.includes(str(g.unit).trim()) ? str(g.unit).trim() : 'g');
export const modeOf = (q) => (MODES[q.mode] ? q.mode : 'mass-mass');

/** The unit the final answer is in: g, L (gas at STP), M or %. */
export function targetUnit(q) {
  const mode = modeOf(q);
  if (mode === 'molarity') return 'M';
  if (mode === 'percent-yield') return '%';
  if (mode === 'mass-volume') return givenUnit(givenOf(q, 'given')) === 'L' ? 'g' : 'L';
  return 'g';
}

/** Balanced equation and the positions of the given, second given and target substances, or null. */
export function context(q) {
  const eq = balanceEquation(q.equation);
  if (!eq) return null;
  const all = [...eq.reactants, ...eq.products];
  const find = (f) => all.findIndex((x) => sameFormula(x, f));
  const mode = modeOf(q);
  const g = find(givenOf(q, 'given').species);
  const t = find(q.target);
  const g2 = mode === 'limiting' ? find(givenOf(q, 'given2').species) : -1;
  if (g < 0 || t < 0 || (mode === 'limiting' && g2 < 0)) return null;
  return { all, coef: eq.coefficients, nr: eq.reactants.length, mode, g, t, g2 };
}

const parseCoefs = (a) => {
  if (!Array.isArray(a)) return null;
  const list = a.map((x) => parseNumberText(x));
  return list.length && list.every((n) => Number.isInteger(n) && n > 0) ? list : null;
};
const coefsOk = (key, got) => {
  if (!Array.isArray(got) || got.length !== key.length) return false;
  const k = got[0] / key[0];
  return Number.isInteger(k) && k >= 1 && got.every((n, i) => n === k * key[i]);
};

/**
 * The steps of this question, in order, or null when the question cannot be worked out. Each is { id, label, unit, kind, fix,
 * weight, expected(prev), parse?, check?, final?, ... }: `kind` is 'coefs' | 'number' | 'species' for the student widget.
 */
export function stepSpecs(q) {
  const c = context(q);
  if (!c) return null;
  const { all, coef, nr, mode, g, t, g2 } = c;
  const tUnit = targetUnit(q);
  const specs = [];
  const push = (s) => specs.push({ weight: 1, kind: 'number', ...s });
  const co = (p) => (Array.isArray(p.coefficients) ? p.coefficients : coef);
  const sf = Number(q.sigFigs) >= 1 ? Number(q.sigFigs) : undefined;

  push({ id: 'coefficients', label: 'Balance the equation', kind: 'coefs', formulas: all, nReactants: nr, expected: () => coef.slice(), parse: parseCoefs, check: coefsOk,
    fix: 'the atoms of each element must be equal on both sides.' });

  // Moles of one given substance: from grams (molar mass, then divide), litres at STP, or already moles.
  const givenMoles = (gi, given, mmId, molesId) => {
    const unit = givenUnit(given);
    const value = () => numberOf(given.value);
    if (unit === 'g') {
      push({ id: mmId, label: `Molar mass of ${all[gi]}`, unit: 'g/mol', expected: () => molarMass(all[gi]), fix: 'add up the atomic masses of every atom in the formula.' });
      push({ id: molesId, label: `Moles of ${all[gi]}`, unit: 'mol', expected: (p) => value() / p[mmId], fix: 'divide the mass by the molar mass.' });
    } else if (unit === 'L') {
      push({ id: molesId, label: `Moles of ${all[gi]}`, unit: 'mol', expected: () => value() / STP_MOLAR_VOLUME, fix: `divide the volume by ${STP_MOLAR_VOLUME} L/mol.` });
    }
    return (p) => (unit === 'mol' ? value() : p[molesId]);
  };
  const m1 = givenMoles(g, givenOf(q, 'given'), 'molarMass', 'moles');
  let molesOfTarget;
  if (mode === 'limiting') {
    const m2 = givenMoles(g2, givenOf(q, 'given2'), 'molarMass2', 'moles2');
    const limitingOf = (p) => {
      const a = m1(p) / co(p)[g];
      const b = m2(p) / co(p)[g2];
      return Math.abs(a - b) <= 1e-2 * Math.max(a, b) ? [all[g], all[g2]] : a < b ? all[g] : all[g2];
    };
    push({ id: 'limiting', label: 'Limiting reactant', kind: 'species', options: [all[g], all[g2]], expected: limitingOf, parse: parseText,
      check: (exp, got) => (Array.isArray(exp) ? exp : [exp]).some((x) => sameFormula(x, got)),
      fix: 'divide each reactant’s moles by its coefficient; the smaller result runs out first.' });
    molesOfTarget = (p) => {
      const chosen = [g, g2].find((i) => sameFormula(all[i], Array.isArray(p.limiting) ? p.limiting[0] : p.limiting)) ?? g;
      return (chosen === g ? m1(p) : m2(p)) * (co(p)[t] / co(p)[chosen]);
    };
    push({ id: 'molesTarget', label: `Moles of ${all[t]}`, unit: 'mol', expected: molesOfTarget, fix: 'use the limiting reactant and the mole ratio from the equation.' });
  } else {
    push({ id: 'ratio', label: `Mole ratio, ${all[t]} to ${all[g]}`, unit: 'mol/mol', expected: (p) => co(p)[t] / co(p)[g], fix: `divide the coefficient of ${all[t]} by the coefficient of ${all[g]}.` });
    molesOfTarget = (p) => m1(p) * p.ratio;
    push({ id: 'molesTarget', label: `Moles of ${all[t]}`, unit: 'mol', expected: molesOfTarget, fix: 'multiply the moles you have by the mole ratio.' });
  }
  if (tUnit === 'g' || tUnit === '%') {
    push({ id: 'molarMassTarget', label: `Molar mass of ${all[t]}`, unit: 'g/mol', expected: () => molarMass(all[t]), fix: 'add up the atomic masses of every atom in the formula.' });
  }
  const finalStep = (s) => push({ weight: 2, final: true, sigFigs: sf, ...s });
  if (mode === 'percent-yield') {
    push({ id: 'theoretical', label: `Theoretical yield of ${all[t]}`, unit: 'g', expected: (p) => p.molesTarget * p.molarMassTarget, fix: 'multiply the moles by the molar mass.' });
    finalStep({ id: 'value', label: 'Percent yield', unit: '%', expected: (p) => (numberOf(givenOf(q, 'actual').value) / p.theoretical) * 100, fix: 'divide the actual yield by the theoretical yield and multiply by 100.' });
  } else if (tUnit === 'g') {
    finalStep({ id: 'value', label: mode === 'limiting' ? `Theoretical yield of ${all[t]}` : `Mass of ${all[t]}`, unit: 'g', expected: (p) => p.molesTarget * p.molarMassTarget, fix: 'multiply the moles by the molar mass.' });
  } else if (tUnit === 'L') {
    finalStep({ id: 'value', label: `Volume of ${all[t]} at STP`, unit: 'L', expected: (p) => p.molesTarget * STP_MOLAR_VOLUME, fix: `multiply the moles by ${STP_MOLAR_VOLUME} L/mol.` });
  } else {
    finalStep({ id: 'value', label: `Molarity of ${all[t]}`, unit: 'M', expected: (p) => p.molesTarget / numberOf(givenOf(q, 'solution').volumeL), fix: 'divide the moles by the volume of the solution in litres.' });
  }
  return specs;
}

const tolOf = (q) => (Number.isFinite(Number(q.tolerance)) && Number(q.tolerance) >= 0 ? Number(q.tolerance) : DEFAULT_TOLERANCE);
const withAnswers = (specs, a) => specs.map((s) => ({ ...s, got: isObj(a) ? a[s.id] : undefined }));

/** The correct value of every step (numbers, a formula, or the coefficient list), by step id; null when the question cannot be worked out. */
export function keyValues(q) {
  const specs = stepSpecs(q);
  if (!specs) return null;
  const out = {};
  gradeChain(withAnswers(specs, {})).steps.forEach((r) => { out[r.id] = r.keyExpected; });
  return out;
}

/** The final answer as a number (null when it cannot be worked out). */
export function solve(q) {
  const k = keyValues(q);
  return k && Number.isFinite(k.value) ? k.value : null;
}

/** Grade an answer: { fraction, full, specs, graded } with the per-step results; `guide: false` grades the final value only. */
export function gradeSteps(q, a) {
  const specs = stepSpecs(q);
  if (!specs) return { fraction: 0, full: false, specs: [], graded: { steps: [], fraction: 0, full: false } };
  if (q.guide === false) {
    const final = specs[specs.length - 1];
    const key = keyValues(q)[final.id];
    const only = [{ ...final, expected: () => key, got: isObj(a) ? a[final.id] : undefined }];
    const graded = gradeChain(only, { tolerance: tolOf(q) });
    return { fraction: graded.fraction, full: graded.full, specs: only, graded };
  }
  const list = withAnswers(specs, a);
  const graded = gradeChain(list, { tolerance: tolOf(q) });
  return { fraction: graded.fraction, full: graded.full, specs: list, graded };
}

/** Comments that name each step that went wrong (see stepMessages in js/lib/stepcredit.js). */
export function feedback(q, a) {
  const { specs, graded } = gradeSteps(q, a);
  return stepMessages(specs, graded);
}

/* ------------------------------------------------------------------ text */

const fmt = (x) => String(Number(Number(x).toPrecision(6)));
const keyString = (spec, v) => {
  if (Array.isArray(v)) return str(v[0]);
  if (typeof v === 'string') return v;
  return spec.final && spec.sigFigs ? formatWithSigFigs(v, spec.sigFigs) : fmt(v);
};
const answerText = (spec, a, ctx) => {
  const v = a[spec.id];
  if (spec.kind === 'coefs') return Array.isArray(v) ? equationString(ctx.all, v.map((x) => str(x).trim() || '_'), ctx.nr) : '';
  return `${str(v).trim()}${spec.unit && str(v).trim() ? ` ${spec.unit}` : ''}`.trim();
};

export const def = {
  type: 'stoich',
  label: 'Stoichiometry steps',
  shortLabel: 'Stoichiometry',
  group: 'Chemistry',
  manual: false,
  layout: 'wide',
  v5: true,

  normalize(q) {
    q.equation = str(q.equation).trim();
    q.mode = MODES[q.mode] ? q.mode : 'mass-mass';
    const part = (v) => {
      const o = isObj(v) ? v : {};
      return { species: str(o.species).trim(), value: str(o.value).trim(), unit: GIVEN_UNITS.includes(str(o.unit).trim()) ? str(o.unit).trim() : 'g' };
    };
    q.given = part(q.given);
    if (q.mode === 'limiting') q.given2 = part(q.given2); else delete q.given2;
    q.target = str(q.target).trim();
    if (q.mode === 'percent-yield') q.actual = { value: str(isObj(q.actual) ? q.actual.value : '').trim(), unit: 'g' }; else delete q.actual;
    if (q.mode === 'molarity') q.solution = { volumeL: str(isObj(q.solution) ? q.solution.volumeL : '').trim() }; else delete q.solution;
    q.tolerance = q.tolerance === undefined || q.tolerance === '' || q.tolerance === null ? DEFAULT_TOLERANCE : Number(q.tolerance);
    if (q.sigFigs === '' || q.sigFigs === null || q.sigFigs === undefined || q.sigFigs === 0) delete q.sigFigs; else q.sigFigs = Number(q.sigFigs);
    q.guide = q.guide !== false;
    if (q.vary !== undefined && !isObj(q.vary)) delete q.vary;
  },

  validate(q, where, errors) {
    const eq = balanceEquation(q.equation);
    if (!eq) { errors.push(`${where}: the equation cannot be read or balanced. Write it like H2 + O2 -> H2O.`); return; }
    const all = [...eq.reactants, ...eq.products];
    const has = (f) => all.some((x) => sameFormula(x, f));
    const varied = isObj(q.vary) && Object.keys(q.vary).length > 0;
    const num = (text, name) => {
      const s = str(text).trim();
      if (!s) { errors.push(`${where}: give ${name}.`); return; }
      if (varied && /\{[A-Za-z_]\w*\}/.test(s)) return;
      const v = numberOf(s);
      if (!Number.isFinite(v) || v <= 0) errors.push(`${where}: ${name} must be a positive number.`);
    };
    const mode = modeOf(q);
    const check = (g, label) => {
      if (!has(g.species)) errors.push(`${where}: ${label} must be one of the substances in the equation.`);
      else if (g.unit === 'g' && !Number.isFinite(molarMass(g.species))) errors.push(`${where}: the molar mass of ${g.species} cannot be worked out.`);
      num(g.value, `the amount of ${label}`);
    };
    check(givenOf(q, 'given'), 'the given substance');
    if (mode === 'limiting') {
      check(givenOf(q, 'given2'), 'the second reactant');
      if (sameFormula(givenOf(q, 'given').species, givenOf(q, 'given2').species)) errors.push(`${where}: the two reactants must be different.`);
    }
    if (!has(q.target)) errors.push(`${where}: the substance asked for must be in the equation.`);
    else if (sameFormula(q.target, givenOf(q, 'given').species)) errors.push(`${where}: the substance asked for must differ from the given substance.`);
    else if (targetUnit(q) !== 'L' && targetUnit(q) !== 'M' && !Number.isFinite(molarMass(q.target))) errors.push(`${where}: the molar mass of ${q.target} cannot be worked out.`);
    if (mode === 'percent-yield') num(givenOf(q, 'actual').value, 'the actual yield');
    if (mode === 'molarity') num(givenOf(q, 'solution').volumeL, 'the volume of the solution in litres');
    if (!(Number.isFinite(q.tolerance) && q.tolerance >= 0)) errors.push(`${where}: the tolerance must be a percentage, 0 or more.`);
    if (q.sigFigs !== undefined && !(Number.isInteger(q.sigFigs) && q.sigFigs >= 1 && q.sigFigs <= 15)) errors.push(`${where}: significant figures must be a whole number from 1 to 15.`);
    if (varied) {
      try { drawVariables(q.vary, () => 0.5); } catch (e) { errors.push(`${where}: ${e.message}.`); }
    } else if (!errors.length && solve(q) === null) errors.push(`${where}: the answer cannot be worked out from these values.`);
  },

  blank(base) {
    return { ...base, text: 'Hydrogen burns in oxygen to make water. How many grams of water form from 4.00 g of hydrogen?',
      equation: 'H2 + O2 -> H2O', mode: 'mass-mass', given: { species: 'H2', value: '4.00', unit: 'g' }, target: 'H2O', tolerance: DEFAULT_TOLERANCE, guide: true };
  },

  isAnswered(q, a) {
    if (!isObj(a)) return false;
    return Object.values(a).some((v) => (Array.isArray(v) ? v.some((x) => str(x).trim() !== '') : str(v).trim() !== ''));
  },

  grade(q, a) {
    const r = gradeSteps(q, a);
    if (r.full) return { fraction: 1, full: true };
    return { fraction: Math.min(r.fraction, 0.99), full: false };
  },

  format(q, a) {
    const specs = stepSpecs(q);
    const x = isObj(a) ? a : {};
    const c = context(q);
    if (!specs || !c) return DASH;
    const lines = specs.filter((s) => (s.kind === 'coefs' ? Array.isArray(x[s.id]) && x[s.id].some((v) => str(v).trim()) : str(x[s.id]).trim() !== ''))
      .map((s) => (s.kind === 'coefs' ? answerText(s, x, c) : `${s.label}: ${answerText(s, x, c)}`));
    return lines.length ? lines.join('; ') : DASH;
  },

  keyText(q) {
    const c = context(q);
    const k = keyValues(q);
    if (!c || !k || k.value === undefined) return DASH;
    const final = stepSpecs(q).at(-1);
    const unit = final.unit === 'g' || final.unit === 'L' ? ` ${final.unit} ${c.all[c.t]}` : ` ${final.unit}`;
    return `${equationString(c.all, c.coef, c.nr)}; ${keyString(final, k.value)}${unit}`;
  },

  correctAnswer(q) {
    const specs = stepSpecs(q);
    const k = keyValues(q);
    if (!specs || !k) return {};
    const out = {};
    for (const s of specs) {
      if (q.guide === false && !s.final) continue;
      out[s.id] = s.kind === 'coefs' ? k[s.id].map(String) : keyString(s, k[s.id]);
    }
    return out;
  },
};

addInstantiateStep('stoich', (test, { rand }) => {
  for (const q of (test && test.questions) || []) {
    if (!q || q.type !== 'stoich' || !isObj(q.vary) || !Object.keys(q.vary).length || q.drawn) continue;
    try {
      const { values, texts } = drawVariables(q.vary, rand);
      const sub = (s) => substitute(s, texts);
      q.text = sub(q.text);
      if (q.explanation) q.explanation = sub(q.explanation);
      for (const key of ['given', 'given2', 'actual']) if (isObj(q[key])) q[key].value = sub(q[key].value);
      if (isObj(q.solution)) q.solution.volumeL = sub(q.solution.volumeL);
      q.drawn = { ...values };
    } catch (e) { console.error(`[stoich:${q.id}]`, e); }
  }
});

registerType(def);
export default def;

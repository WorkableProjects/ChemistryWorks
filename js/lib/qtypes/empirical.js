// `empirical` question type: percent composition, empirical formulas and molecular formulas, worked step by step. Pure, no DOM.
//   { type: 'empirical', mode: 'percent' | 'empirical' | 'molecular',
//     formula?: 'Ca(OH)2',                                   percent: the compound; the student gives the percent of every element
//     data?: [{ element: 'C', value: '40.0' }, ...],         empirical: what was measured
//     dataType?: 'percent' | 'mass',                         percent = assume a 100 g sample; mass = grams of each element
//     empirical?: 'CH2O', molarMass?: '180.2',               molecular: the empirical formula and the molar mass
//     compounds?: ['C6H12O6', 'C2H6'],                       algorithmic: one is drawn per student and its data is made with ±1 % error
//     tolerance: 1, sigFigs?: 3 (percent answers), guide: true (false = only the final answer, all or nothing) }
//   Answer (all text): percent -> { molarMass, pct_Ca, pct_O, pct_H }
//     empirical -> { moles_C, moles_H, ..., ratio_C, ratio_H, ..., multiplier, formula }    molecular -> { empiricalMass, multiplier, formula }
//   Ratios are accepted within 0.1 of a whole number; a ratio such as 1.5 must be multiplied by a whole number (the smallest that
//   works), not rounded. Grading carries forward through js/lib/stepcredit.js: a wrong ratio followed by correct math loses one step.
import { registerType } from './registry.js';
import { addInstantiateStep } from '../instantiate-steps.js';
import { substitute } from '../algorithmic.js';
import { molarMass, parseFormulaCounts } from '../chemfuncs.js';
import { formatWithSigFigs } from './sigfigs.js';
import { gradeChain, parseNumberText, parseText, stepMessages, DEFAULT_TOLERANCE } from '../stepcredit.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === undefined || v === null ? '' : String(v));
const DASH = '—';
export { DEFAULT_TOLERANCE };

export const MODES = { percent: 'Percent composition', empirical: 'Empirical formula from data', molecular: 'Molecular formula' };
export const MODE_IDS = Object.keys(MODES);
export const NEAR_WHOLE = 0.1;      // a ratio this close to a whole number counts as whole
export const MAX_MULTIPLIER = 10;
export const NOISE = 0.01;          // ±1 % error in generated data

const numberOf = parseNumberText;
const atomic = (el) => molarMass(el);
const modeOf = (q) => (MODES[q.mode] ? q.mode : 'percent');
const nearWhole = (x) => Math.abs(x - Math.round(x)) <= NEAR_WHOLE + 1e-9;
const shown = (x) => String(Number(Number(x).toFixed(2)));
const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));

/** The smallest whole number (1 to 10) that makes every ratio within 0.1 of a whole number, or null. */
export function multiplierFor(ratios) {
  for (let m = 1; m <= MAX_MULTIPLIER; m++) {
    if (ratios.every((r) => Number.isFinite(r) && Math.round(r * m) >= 1 && nearWhole(r * m))) return m;
  }
  return null;
}

/** "C2H6" from { C: 2, H: 6 } (elements in `order`). */
export function formulaFromCounts(counts, order = Object.keys(counts)) {
  return order.filter((e) => counts[e]).map((e) => `${e}${counts[e] === 1 ? '' : counts[e]}`).join('');
}
const countsEqual = (a, b) => isObj(a) && isObj(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

/** Data rows { element, value } of an empirical question as [{ el, v }] (unreadable rows dropped). */
function dataRows(q) {
  return (Array.isArray(q.data) ? q.data : []).map((r) => ({ el: str(isObj(r) ? r.element : '').trim(), v: numberOf(isObj(r) ? r.value : '') }))
    .filter((r) => r.el && Number.isFinite(r.v) && Number.isFinite(atomic(r.el)));
}

/** { moles, ratios, m, counts } worked out from the data (the key), or null. */
export function empiricalKey(rows) {
  if (!rows.length || rows.some((r) => !(r.v > 0))) return null;
  const moles = rows.map((r) => r.v / atomic(r.el));
  const min = Math.min(...moles);
  const ratios = moles.map((x) => x / min);
  const m = multiplierFor(ratios);
  if (!m) return null;
  const counts = {};
  rows.forEach((r, i) => { counts[r.el] = Math.round(ratios[i] * m); });
  return { moles, ratios, m, counts };
}

/* ------------------------------------------------------------------ algorithmic data */

/** True when exact data for this compound lead back to its empirical formula under the "within 0.1 of whole" rule. */
export function recoverable(compound) {
  const counts = parseFormulaCounts(compound);
  if (!counts) return false;
  const M = molarMass(compound);
  const key = empiricalKey(Object.keys(counts).map((el) => ({ el, v: (counts[el] * atomic(el) / M) * 100 })));
  const g = Object.values(counts).reduce((a, b) => gcd(a, b), 0) || 1;
  return !!key && Object.entries(counts).every(([el, n]) => key.counts[el] === n / g);
}

const reduce = (counts) => {
  const g = Object.values(counts).reduce((a, b) => gcd(a, b), 0) || 1;
  return Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v / g]));
};
const round2 = (x) => Math.round(x * 100) / 100;

/** A copy of the question with one compound of `compounds` drawn (and its data made) using `rand`. Same question when there are none. */
export function drawCompound(q, rand) {
  const list = (Array.isArray(q.compounds) ? q.compounds : []).map((c) => str(c).trim()).filter(Boolean);
  if (!list.length) return q;
  const compound = list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  const counts = parseFormulaCounts(compound);
  const out = { ...q, drawn: { compound } };
  if (!counts) return out;
  const order = Object.keys(counts);
  const mode = modeOf(q);
  const M = molarMass(compound);
  const noise = () => 1 + (rand() * 2 - 1) * NOISE;
  const vars = { compound, formula: compound };
  if (mode === 'percent') {
    out.formula = compound;
  } else if (mode === 'empirical') {
    const pct = order.map((e) => (counts[e] * atomic(e) / M) * 100);
    const sample = 5 + Math.floor(rand() * 20);
    const build = (f) => {
      const noisy = pct.map((p) => p * f());
      const sum = noisy.reduce((a, b) => a + b, 0);
      return order.map((e, i) => ({ element: e, value: String(q.dataType === 'mass' ? round2((noisy[i] / 100) * sample) : round2((noisy[i] / sum) * 100)) }));
    };
    const want = reduce(counts);
    let data = build(() => 1);
    for (let i = 0; i < 40; i++) {
      const trial = build(noise);
      const key = empiricalKey(trial.map((r) => ({ el: r.element, v: Number(r.value) })));
      if (key && countsEqual(key.counts, want)) { data = trial; break; }
    }
    out.data = data;
    vars.data = data.map((r) => `${r.element} ${r.value} ${q.dataType === 'mass' ? 'g' : '%'}`).join(', ');
  } else {
    const red = reduce(counts);
    const em = molarMass(formulaFromCounts(red, order));
    const mult = Math.round(M / em);
    let value = M;
    for (let i = 0; i < 40; i++) {
      const trial = round2(M * noise());
      if (Math.round(trial / em) === mult) { value = trial; break; }
    }
    out.empirical = formulaFromCounts(red, order);
    out.molarMass = String(round2(value));
    vars.empirical = out.empirical;
    vars.molarMass = out.molarMass;
  }
  out.text = substitute(str(q.text), vars);
  if (q.explanation) out.explanation = substitute(str(q.explanation), vars);
  return out;
}

/* ------------------------------------------------------------------ steps */

const parseFormula = parseText;
const formulaOk = (candidates, got) => {
  const counts = parseFormulaCounts(got);
  return !!counts && candidates.some((c) => countsEqual(c, counts));
};

/** The question with compounds drawn (a fixed sample when none was drawn for a student yet); used for grading and previews. */
export function resolved(q) {
  return Array.isArray(q.compounds) && q.compounds.length && !q.drawn ? drawCompound(q, () => 0.5) : q;
}

/**
 * The steps of the question in order, or null when it cannot be worked out. Each is { id, label, unit, kind, fix, weight, expected(prev),
 * parse?, check?, absTol?, message?, final? }; `kind` is 'number' | 'formula' for the student widget.
 */
export function stepSpecs(question) {
  const q = resolved(question);
  const mode = modeOf(q);
  const sf = Number(q.sigFigs) >= 1 ? Number(q.sigFigs) : undefined;
  const specs = [];
  const push = (s) => specs.push({ weight: 1, kind: 'number', ...s });
  const ints = (a) => Number.isInteger(a);

  if (mode === 'percent') {
    const counts = parseFormulaCounts(q.formula);
    if (!counts) return null;
    push({ id: 'molarMass', label: `Molar mass of ${q.formula}`, unit: 'g/mol', expected: () => molarMass(q.formula), fix: 'add up the atomic masses of every atom in the formula.' });
    for (const el of Object.keys(counts)) {
      push({ id: `pct_${el}`, label: `Percent ${el}`, unit: '%', final: true, sigFigs: sf, expected: (p) => (counts[el] * atomic(el) / p.molarMass) * 100,
        fix: `divide the mass of ${el} in one mole of the compound by the molar mass, then multiply by 100.` });
    }
    return specs;
  }

  if (mode === 'molecular') {
    const counts = parseFormulaCounts(q.empirical);
    const M = numberOf(q.molarMass);
    if (!counts || !(M > 0)) return null;
    const keyMult = Math.round(M / molarMass(q.empirical));
    if (!(keyMult >= 1)) return null;
    push({ id: 'empiricalMass', label: `Empirical formula mass of ${q.empirical}`, unit: 'g/mol', expected: () => molarMass(q.empirical), fix: 'add up the atomic masses in the empirical formula.' });
    push({ id: 'multiplier', label: 'Whole-number multiplier', expected: (p) => Math.round(M / p.empiricalMass), check: (e, g) => ints(g) && g === e,
      fix: 'divide the molar mass by the empirical formula mass and round to a whole number.' });
    const times = (m) => Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v * m]));
    push({ id: 'formula', label: 'Molecular formula', kind: 'formula', final: true, parse: parseFormula,
      expected: (p) => [times(p.multiplier), times(keyMult)], check: formulaOk, fix: 'multiply every subscript of the empirical formula by the multiplier.' });
    return specs;
  }

  // empirical
  const rows = dataRows(q);
  const key = empiricalKey(rows);
  if (!key) return null;
  const els = rows.map((r) => r.el);
  const unitText = q.dataType === 'mass' ? 'g' : '%';
  rows.forEach((r) => push({ id: `moles_${r.el}`, label: `Moles of ${r.el}`, unit: 'mol', expected: () => r.v / atomic(r.el),
    fix: q.dataType === 'mass' ? `divide the grams of ${r.el} by its atomic mass.` : `assume 100 g, so ${unitText === '%' ? 'the percent is the grams' : 'use the grams'}: divide by the atomic mass of ${r.el}.` }));
  const minMoles = (p) => Math.min(...els.map((e) => p[`moles_${e}`]));
  const ratioMessage = ({ got, expected }) => {
    const g = numberOf(got);
    if (Number.isFinite(g) && Number.isFinite(expected) && nearWhole(g) && !nearWhole(expected)) {
      const m = multiplierFor([expected]);
      return `${shown(expected)} is not close to a whole number: multiply every ratio by ${m || 'a whole number'}.`;
    }
    return null;
  };
  els.forEach((e) => push({ id: `ratio_${e}`, label: `Ratio for ${e}`, absTol: 0.02, expected: (p) => p[`moles_${e}`] / minMoles(p), message: ratioMessage,
    fix: 'divide the moles of this element by the smallest number of moles. Do not round to a whole number yet.' }));
  const ratiosOf = (p) => els.map((e) => p[`ratio_${e}`]);
  push({ id: 'multiplier', label: 'Whole-number multiplier', expected: (p) => multiplierFor(ratiosOf(p)), check: (e, g) => ints(g) && g === e,
    message: ({ got, prev, expected }) => {
      const g = numberOf(got);
      const bad = ratiosOf(prev).map((r) => r * g).find((x) => Number.isFinite(x) && !nearWhole(x));
      if (bad !== undefined) return `${shown(bad)} is not close to a whole number: multiply every ratio by ${expected || 'a whole number'}.`;
      return 'use the smallest whole number that makes every ratio a whole number.';
    },
    fix: 'multiply every ratio by the smallest whole number that makes them all whole.' });
  push({ id: 'formula', label: 'Empirical formula', kind: 'formula', final: true, parse: parseFormula,
    expected: (p) => {
      const m = p.multiplier;
      const rs = ratiosOf(p);
      const carried = Number.isFinite(m) && rs.every((r) => Number.isFinite(r) && nearWhole(r * m) && Math.round(r * m) >= 1)
        ? Object.fromEntries(els.map((e, i) => [e, Math.round(rs[i] * m)])) : null;
      return carried && !countsEqual(carried, key.counts) ? [carried, key.counts] : [key.counts];
    },
    check: formulaOk, fix: 'write each element with its whole-number ratio as the subscript.' });
  return specs;
}

const tolOf = (q) => (Number.isFinite(Number(q.tolerance)) && Number(q.tolerance) >= 0 ? Number(q.tolerance) : DEFAULT_TOLERANCE);
const withAnswers = (specs, a) => specs.map((s) => ({ ...s, got: isObj(a) ? a[s.id] : undefined }));

/** The correct value of every step by id (numbers; the formula as a counts object), or null. */
export function keyValues(q) {
  const specs = stepSpecs(q);
  if (!specs) return null;
  const out = {};
  gradeChain(withAnswers(specs, {})).steps.forEach((r) => { out[r.id] = r.keyExpected; });
  return out;
}

/** The key formula as text (empirical, molecular) or the percents (percent), or ''. */
export function keyFormula(q) {
  const k = keyValues(q);
  const specs = stepSpecs(q);
  if (!k || !specs) return '';
  const f = specs.find((s) => s.id === 'formula');
  if (!f) return '';
  const counts = Array.isArray(k.formula) ? k.formula[0] : k.formula;
  return formulaFromCounts(counts, Object.keys(counts));
}

/** { fraction, full, specs, graded }; `guide: false` grades the final answer only (all or nothing). */
export function gradeSteps(q, a) {
  const specs = stepSpecs(q);
  if (!specs) return { fraction: 0, full: false, specs: [], graded: { steps: [], fraction: 0, full: false } };
  if (q.guide === false) {
    const keys = keyValues(q);
    const only = specs.filter((s) => s.final).map((s) => ({ ...s, expected: () => keys[s.id], got: isObj(a) ? a[s.id] : undefined }));
    const graded = gradeChain(only, { tolerance: tolOf(q) });
    const all = graded.steps.every((r) => r.ok);
    return { fraction: all ? (graded.full ? 1 : 0.5) : 0, full: graded.full, specs: only, graded };
  }
  const list = withAnswers(specs, a);
  const graded = gradeChain(list, { tolerance: tolOf(q) });
  return { fraction: graded.fraction, full: graded.full, specs: list, graded };
}

/** Comments that name each step that went wrong. */
export function feedback(q, a) {
  const { specs, graded } = gradeSteps(q, a);
  return stepMessages(specs, graded);
}

/* ------------------------------------------------------------------ text */

const fmt = (x) => String(Number(Number(x).toPrecision(6)));
const keyString = (spec, v) => {
  if (spec.kind === 'formula') return formulaFromCounts(Array.isArray(v) ? v[0] : v);
  return spec.final && spec.sigFigs ? formatWithSigFigs(v, spec.sigFigs) : fmt(v);
};

export const def = {
  type: 'empirical',
  label: 'Empirical and molecular formulas',
  shortLabel: 'Empirical formula',
  group: 'Chemistry',
  manual: false,
  layout: 'wide',
  v5: true,

  normalize(q) {
    q.mode = MODES[q.mode] ? q.mode : 'percent';
    q.formula = str(q.formula).trim();
    q.dataType = q.dataType === 'mass' ? 'mass' : 'percent';
    q.data = (Array.isArray(q.data) ? q.data : []).map((r) => ({ element: str(isObj(r) ? r.element : '').trim(), value: str(isObj(r) ? r.value : '').trim() }));
    q.empirical = str(q.empirical).trim();
    q.molarMass = str(q.molarMass).trim();
    q.compounds = (Array.isArray(q.compounds) ? q.compounds : str(q.compounds).split(/[,\n]/)).map((c) => str(c).trim()).filter(Boolean);
    q.tolerance = q.tolerance === undefined || q.tolerance === '' || q.tolerance === null ? DEFAULT_TOLERANCE : Number(q.tolerance);
    if (q.sigFigs === '' || q.sigFigs === null || q.sigFigs === undefined || q.sigFigs === 0) delete q.sigFigs; else q.sigFigs = Number(q.sigFigs);
    q.guide = q.guide !== false;
  },

  validate(q, where, errors) {
    const mode = modeOf(q);
    for (const c of q.compounds || []) if (!parseFormulaCounts(c)) errors.push(`${where}: “${c}” is not a formula that can be read.`);
    if (!(Number.isFinite(q.tolerance) && q.tolerance >= 0)) errors.push(`${where}: the tolerance must be a percentage, 0 or more.`);
    if (q.sigFigs !== undefined && !(Number.isInteger(q.sigFigs) && q.sigFigs >= 1 && q.sigFigs <= 15)) errors.push(`${where}: significant figures must be a whole number from 1 to 15.`);
    if (mode === 'empirical') {
      for (const c of q.compounds || []) if (!recoverable(c)) errors.push(`${where}: “${c}” cannot be found from measured data, because its subscripts are too large (ratios must come within ${NEAR_WHOLE} of a whole number). Choose a simpler compound.`);
    }
    if (errors.length) return;
    const r = resolved(q);
    const drawn = r !== q;
    if (mode === 'percent') {
      if (!drawn && !parseFormulaCounts(q.formula)) errors.push(`${where}: give a formula that can be read, such as Ca(OH)2.`);
    } else if (mode === 'molecular') {
      if (!drawn && !parseFormulaCounts(q.empirical)) errors.push(`${where}: give the empirical formula, such as CH2O.`);
      if (!drawn && !(numberOf(q.molarMass) > 0)) errors.push(`${where}: give the molar mass as a positive number.`);
    } else if (!drawn) {
      const bad = (q.data || []).filter((row) => !Number.isFinite(atomic(row.element)) || !(numberOf(row.value) > 0));
      if ((q.data || []).length < 2) errors.push(`${where}: give at least two elements with their data.`);
      else if (bad.length) errors.push(`${where}: each element needs a valid symbol and a positive number.`);
    }
    if (!errors.length && !stepSpecs(q)) errors.push(`${where}: the answer cannot be worked out from these values${mode === 'empirical' ? ' (the ratios do not give a whole-number formula with a multiplier up to 10)' : ''}.`);
  },

  blank(base) {
    return { ...base, text: 'A compound is 40.0 % carbon, 6.7 % hydrogen and 53.3 % oxygen by mass. What is its empirical formula?',
      mode: 'empirical', dataType: 'percent', data: [{ element: 'C', value: '40.0' }, { element: 'H', value: '6.7' }, { element: 'O', value: '53.3' }], compounds: [], tolerance: DEFAULT_TOLERANCE, guide: true };
  },

  isAnswered(q, a) {
    return isObj(a) && Object.values(a).some((v) => str(v).trim() !== '');
  },

  grade(q, a) {
    const r = gradeSteps(q, a);
    if (r.full) return { fraction: 1, full: true };
    return { fraction: Math.min(r.fraction, 0.99), full: false };
  },

  format(q, a) {
    const specs = stepSpecs(q);
    const x = isObj(a) ? a : {};
    if (!specs) return DASH;
    const lines = specs.filter((s) => str(x[s.id]).trim() !== '').map((s) => `${s.label}: ${str(x[s.id]).trim()}${s.unit ? ` ${s.unit}` : ''}`);
    return lines.length ? lines.join('; ') : DASH;
  },

  keyText(q) {
    const specs = stepSpecs(q);
    const k = keyValues(q);
    if (!specs || !k) return DASH;
    const finals = specs.filter((s) => s.final);
    return finals.map((s) => (s.kind === 'formula' ? keyString(s, k[s.id]) : `${s.label}: ${keyString(s, k[s.id])} ${s.unit}`.trim())).join('; ');
  },

  correctAnswer(q) {
    const specs = stepSpecs(q);
    const k = keyValues(q);
    if (!specs || !k) return {};
    const out = {};
    for (const s of specs) if (q.guide !== false || s.final) out[s.id] = keyString(s, k[s.id]);
    return out;
  },
};

addInstantiateStep('empirical', (test, { rand }) => {
  for (const q of (test && test.questions) || []) {
    if (!q || q.type !== 'empirical' || !Array.isArray(q.compounds) || !q.compounds.length || q.drawn) continue;
    try { Object.assign(q, drawCompound(q, rand)); } catch (e) { console.error(`[empirical:${q.id}]`, e); }
  }
});

registerType(def);
export default def;

// `percenterror` question type: percent error of a measurement. Pure definition, no DOM.
//   { type: 'percenterror', experimental: '9.52', accepted: '9.81', unit: 'm/s²', signed: false, tolerance: 1, sigFigs?: 2, vary? }
//   signed false: the answer is the absolute value |experimental − accepted| / |accepted| × 100 (a negative answer loses half the value credit).
//   signed true:  the sign is kept: (experimental − accepted) / |accepted| × 100 (the wrong sign loses half the value credit).
//   tolerance: relative %, default 1; when sigFigs is set the rounding of that many figures is allowed too.
//   vary? is algorithmic; "{name}" in the text, explanation, experimental and accepted is replaced per student.
// Answer: the percentage as text ("3.0", "3.0%", "−3.0", "3.01e0" all work). Score: value 0.7 and significant figures 0.3 when
//   sigFigs is set (else value 1). The figures count only for a right value.
import { registerType } from './registry.js';
import { addInstantiateStep } from '../instantiate-steps.js';
import { drawVariables, substitute } from '../algorithmic.js';
import { countSigFigs } from './sigfigs.js';
import { str, isObj, DASH, numOf, within, keyNumber, weights, hasPlaceholder, optSigFigs, stripUnit, substituteFields } from './measure.js';

export const DEFAULT_TOLERANCE = 1;
const FIELDS = ['experimental', 'accepted'];
const textOf = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : str(v).trim());

/** The percent error as a number (negative only when `signed`), or NaN. */
export function percentError(q) {
  const e = numOf(q.experimental);
  const a = numOf(q.accepted);
  if (!Number.isFinite(e) || !Number.isFinite(a) || a === 0) return NaN;
  const x = ((e - a) / Math.abs(a)) * 100;
  return q.signed === true ? x : Math.abs(x);
}

/** { magnitude, sign, sig, number }: the size is right; the sign follows the teacher's convention; the figures are right (or not asked). */
export function checkAnswer(q, answer) {
  const text = stripUnit(str(typeof answer === 'number' ? String(answer) : answer), '').replace(/%/g, '').trim();
  const x = numOf(text);
  const key = percentError(q);
  if (!Number.isFinite(x) || !Number.isFinite(key)) return { magnitude: false, sign: false, sig: false, number: NaN };
  const sf = optSigFigs(q.sigFigs);
  const tol = Number.isFinite(Number(q.tolerance)) && Number(q.tolerance) >= 0 ? Number(q.tolerance) : DEFAULT_TOLERANCE;
  const magnitude = within(Math.abs(x), Math.abs(key), tol, sf);
  const sign = q.signed === true ? (key === 0 || Math.sign(x) === Math.sign(key) || (x === 0)) : x >= 0;
  const sig = !sf || countSigFigs(text.replace(/^[-−–+]/, '')) === sf;
  return { magnitude, sign, sig, number: x };
}

export const def = {
  type: 'percenterror',
  label: 'Percent error',
  shortLabel: 'Percent error',
  group: 'Chemistry',
  description: 'Percent error from an experimental and an accepted value.',
  manual: false,

  normalize(q) {
    for (const k of FIELDS) q[k] = textOf(q[k]);
    q.unit = str(q.unit).trim();
    q.signed = q.signed === true;
    q.tolerance = q.tolerance === undefined || q.tolerance === '' || q.tolerance === null ? DEFAULT_TOLERANCE : Number(q.tolerance);
    const s = optSigFigs(q.sigFigs);
    if (s === undefined) delete q.sigFigs; else q.sigFigs = s;
    if (q.vary !== undefined && !isObj(q.vary)) delete q.vary;
  },

  validate(q, where, errors) {
    const varied = isObj(q.vary) && Object.keys(q.vary).length > 0;
    for (const [k, label] of [['experimental', 'experimental value'], ['accepted', 'accepted value']]) {
      if (!q[k]) errors.push(`${where}: give the ${label}.`);
      else if (!(varied && hasPlaceholder(q[k])) && !Number.isFinite(numOf(q[k]))) errors.push(`${where}: the ${label} must be a number.`);
    }
    if (!hasPlaceholder(q.accepted) && Number.isFinite(numOf(q.accepted)) && numOf(q.accepted) === 0) errors.push(`${where}: the accepted value cannot be 0.`);
    if (!(Number.isFinite(q.tolerance) && q.tolerance >= 0)) errors.push(`${where}: the tolerance must be a percentage, 0 or more.`);
    if (q.sigFigs !== undefined && !(Number.isInteger(q.sigFigs) && q.sigFigs <= 15)) errors.push(`${where}: significant figures must be a whole number from 1 to 15.`);
    if (varied) { try { drawVariables(q.vary, () => 0.5); } catch (e) { errors.push(`${where}: ${e.message}.`); } }
  },

  blank(base) {
    return { ...base, text: 'A student measures the acceleration due to gravity as 9.52 m/s². The accepted value is 9.81 m/s². What is the percent error?', experimental: '9.52', accepted: '9.81', unit: 'm/s²', signed: false, tolerance: DEFAULT_TOLERANCE, sigFigs: 2 };
  },

  isAnswered: (q, a) => (typeof a === 'string' && a.trim() !== '') || (typeof a === 'number' && Number.isFinite(a)),

  grade(q, a) {
    const key = percentError(q);
    if (!Number.isFinite(key)) return { fraction: 0, full: false };
    const c = checkAnswer(q, a);
    if (!c.magnitude) return { fraction: 0, full: false };
    const w = weights(!!optSigFigs(q.sigFigs), false);
    const f = w.value * (c.sign ? 1 : 0.5) + w.sig * c.sig;
    return f >= 1 - 1e-9 ? { fraction: 1, full: true } : { fraction: Math.min(f, 0.99), full: false };
  },

  format: (q, a) => (str(a).trim() ? `${str(a).trim().replace(/%$/, '').trim()} %` : DASH),

  keyText(q) {
    const k = percentError(q);
    return Number.isFinite(k) ? `${keyNumber(k, optSigFigs(q.sigFigs) || 3)} %` : DASH;
  },

  correctAnswer(q) {
    const k = percentError(q);
    return Number.isFinite(k) ? keyNumber(k, optSigFigs(q.sigFigs) || 3) : '';
  },
};

addInstantiateStep('percenterror', (test, { rand }) => {
  for (const q of (test && test.questions) || []) {
    if (!q || q.type !== 'percenterror' || !isObj(q.vary) || !Object.keys(q.vary).length || q.drawn) continue;
    try {
      const { values, texts } = drawVariables(q.vary, rand);
      substituteFields(q, texts, FIELDS, substitute);
      q.drawn = { ...values };
    } catch (e) { console.error(`[percenterror:${q.id}]`, e); }
  }
});

registerType(def);
export default def;

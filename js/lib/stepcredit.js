// Carry-forward step grading for multi-step calculations (stoich, empirical). Pure, no DOM.
//
//   gradeChain(steps, { tolerance }) -> { fraction, full, steps: [{ id, ok, carried, sig, credit, blank, expected, keyExpected, prev }] }
//
// A step is { id, weight = 1, expected(prev) -> value|null, got, parse?, check?(expected, gotValue) -> bool, absTol?, sigFigs?, label?, fix?, message? }.
// `prev` holds the STUDENT'S OWN earlier answers (parsed), so a wrong early value followed by correct math with that value loses
// only the early step ("carried": right given the earlier answer). When an earlier step was left blank, the correct value stands in
// for it so later steps can still be judged. Numbers use a relative tolerance (default 1 %, plus `absTol`). A step with `sigFigs`
// earns half credit when the number is right but written with the wrong number of significant figures.
import { splitNumber, countSigFigs } from './qtypes/sigfigs.js';

export const DEFAULT_TOLERANCE = 1;
const EPS = 1e-12;

/** Numeric value of text such as "1.2", "1.2e3", "1.2 × 10³" or the fraction "3/2"; null when blank or not a number. */
export function parseNumberText(text) {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  const s = text === undefined || text === null ? '' : String(text).trim();
  if (!s) return null;
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(s);
  if (frac) { const d = Number(frac[2]); return d === 0 ? null : Number(frac[1]) / d; }
  const parts = splitNumber(s);
  if (!parts) return null;
  const v = Number(`${parts.mantissa}e${parts.exponent}`);
  if (!Number.isFinite(v)) return null;
  return /^[-−–]/.test(s) ? -v : v;
}

/** Text parser for formulas and species: trimmed text, or null when blank. */
export const parseText = (t) => { const s = t === undefined || t === null ? '' : String(t).trim(); return s || null; };

/** True when `got` is within `tolerance` percent (relative) or `absTol` (absolute) of `expected`. */
export function closeTo(expected, got, tolerance = DEFAULT_TOLERANCE, absTol = 0) {
  if (!Number.isFinite(expected) || !Number.isFinite(got)) return false;
  const diff = Math.abs(got - expected);
  return diff <= Math.abs(expected) * (tolerance / 100) + EPS || diff <= absTol + EPS;
}

const isNullish = (v) => v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v));

export function gradeChain(steps, { tolerance = DEFAULT_TOLERANCE } = {}) {
  const prev = {};     // the student's own parsed answers (the key's value where they left a step blank)
  const keyPrev = {};
  const out = [];
  let total = 0;
  let earned = 0;
  for (const s of Array.isArray(steps) ? steps : []) {
    const weight = Number.isFinite(Number(s.weight)) && Number(s.weight) > 0 ? Number(s.weight) : 1;
    const parse = typeof s.parse === 'function' ? s.parse : parseNumberText;
    const run = (p) => { try { const v = s.expected(p); return isNullish(v) ? null : v; } catch { return null; } };
    const keyExpected = run(keyPrev);
    keyPrev[s.id] = keyExpected;
    const value = parse(s.got);
    const blank = isNullish(value);
    const expected = run({ ...prev });
    const snapshot = { ...prev };
    let ok = false;
    if (!blank && expected !== null) {
      if (typeof s.check === 'function') ok = !!s.check(expected, value);
      else ok = closeTo(expected, value, tolerance, Number(s.absTol) || 0);
    }
    const sf = Number(s.sigFigs);
    const sig = !(ok && Number.isInteger(sf) && sf >= 1) || countSigFigs(s.got) === sf;
    const credit = ok ? (sig ? 1 : 0.5) : 0;
    total += weight;
    earned += weight * credit;
    prev[s.id] = blank ? keyExpected : value;
    // "Carried": right for the student's earlier answers, but it would not have been right against the correct earlier answers.
    let carried = false;
    if (ok && keyExpected !== null) {
      if (typeof s.check === 'function') carried = !s.check(keyExpected, value);
      else carried = !closeTo(keyExpected, value, tolerance, Number(s.absTol) || 0);
    }
    out.push({ id: s.id, ok, sig, credit, blank, carried, expected, keyExpected, prev: snapshot });
  }
  const fraction = total ? earned / total : 0;
  return { fraction, full: out.length > 0 && out.every((x) => x.ok && x.sig), steps: out };
}

/**
 * One line per step that needs a comment, naming the step: wrong or blank steps, steps right only because they follow an earlier
 * wrong answer, and wrong significant figures. `specs` are the steps given to gradeChain (same order); a spec may carry
 * `message({ got, expected, keyExpected, prev })` for a specific wrong-answer text, else its `fix` text is used.
 * Returns [{ id, label, ok, carried, message }].
 */
export function stepMessages(specs, graded) {
  const lines = [];
  (graded.steps || []).forEach((r, i) => {
    const s = specs[i] || {};
    const label = s.label || r.id;
    const at = `Step ${i + 1}, ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
    let message = '';
    if (r.blank) message = `${at}: no answer.`;
    else if (!r.ok) {
      const custom = typeof s.message === 'function' ? s.message({ got: s.got, expected: r.expected, keyExpected: r.keyExpected, prev: r.prev }) : null;
      message = `${at}: ${custom || s.fix || 'not right.'}`;
    } else if (!r.sig) message = `${at}: the value is right but needs ${s.sigFigs} significant figures.`;
    else if (r.carried) message = `${at}: correct for the value you used earlier, so it keeps its credit.`;
    if (message) lines.push({ id: r.id, label, ok: r.ok, carried: r.carried, message });
  });
  return lines;
}

// Small helpers shared by the measurement types (instrument, density, percenterror, precision). Pure, no DOM.
import { parseSci } from '../scinotation.js';

export const str = (v) => (v === undefined || v === null ? '' : String(v));
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const DASH = '—';
const EPS = 1e-9;

/** Value of a number written as text (also 6.02e23, 6.02 × 10^23), or NaN. */
export function numOf(text) {
  const p = parseSci(typeof text === 'number' ? String(text) : str(text).trim());
  return p ? p.value : NaN;
}

/** Digits after the decimal point in what was typed, allowing for a power of ten ("1.50e1" has 1). null when not a number. */
export function decimalsOfText(text) {
  const p = parseSci(str(text).trim());
  if (!p) return null;
  const frac = (p.mantissa.split('.')[1] || '').length;
  return Math.max(0, frac - p.exponent);
}

/** Digits after the decimal point of a number: 0.05 -> 2, 12 -> 0. */
export function decimalsOfNumber(x) {
  if (!Number.isFinite(x)) return 0;
  return decimalsOfText(String(Number(x.toPrecision(12)))) ?? 0;
}

/** x as text with exactly `d` decimals. */
export const fixed = (x, d) => (Number.isFinite(x) ? Number(x).toFixed(Math.max(0, Math.min(12, d))) : DASH);

const UNIT_WORDS = {
  cm3: 'ml', 'cm³': 'ml', cc: 'ml', ml: 'ml', milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml',
  gram: 'g', grams: 'g', g: 'g', kilogram: 'kg', kilograms: 'kg', kg: 'kg', liter: 'l', liters: 'l', litre: 'l', litres: 'l', l: 'l',
  dm3: 'l', 'dm³': 'l', m3: 'm3', 'm³': 'm3',
};
/** A unit in a form that can be compared: "g/cm³", "G / cm3" and "g/mL" all become "g/ml". */
export function normUnit(u) {
  return str(u).toLowerCase().replace(/\s+/g, '').replace(/\^3/g, '3').replace(/\./g, '').split(/\/|per/).map((t) => UNIT_WORDS[t] || t).join('/');
}
export const sameUnit = (a, b) => normUnit(a) !== '' && normUnit(a) === normUnit(b);

/** Remove the unit a student may have typed after the number ("23.4 mL" -> "23.4"); a trailing % is dropped too. */
export function stripUnit(text, unit) {
  const t = str(text).trim().replace(/\s*%$/, '');
  const u = str(unit).trim();
  if (!u || Number.isFinite(numOf(t))) return t;
  const m = /^(.*?[\d.])\s*([A-Za-zµ°][A-Za-z0-9µ°³²/^·.\- ]*)$/.exec(t);
  if (m && sameUnit(m[2], u)) return m[1].trim();
  return t;
}

/** How far a number may be from the key: a relative percentage, or the rounding of `sf` significant figures when that is more. */
export function allowance(key, tolerancePct, sf) {
  const k = Math.abs(key);
  const rel = (k * (Number.isFinite(tolerancePct) && tolerancePct >= 0 ? tolerancePct : 1)) / 100;
  const round = Number.isInteger(sf) && sf >= 1 && k > 0 ? 0.5 * 10 ** (Math.floor(Math.log10(k)) - sf + 1) : 0;
  return Math.max(rel, round) + EPS * Math.max(1, k);
}
export const within = (v, key, tolerancePct, sf) => Number.isFinite(v) && Number.isFinite(key) && Math.abs(v - key) <= allowance(key, tolerancePct, sf);

/** The key written with `sf` significant figures (default 3), as plain text. */
export function keyNumber(x, sf) {
  if (!Number.isFinite(x)) return DASH;
  const n = Number.isInteger(sf) && sf >= 1 ? sf : 3;
  const t = Number(x).toPrecision(n);
  return /e/i.test(t) ? String(Number(t)) : t;
}

/** Credit weights: with a significant-figure requirement value 0.6, unit 0.2, sig figs 0.2; without it value 0.75 and unit 0.25. */
export function weights(hasSig, hasUnit = true) {
  if (!hasUnit) return hasSig ? { value: 0.7, unit: 0, sig: 0.3 } : { value: 1, unit: 0, sig: 0 };
  return hasSig ? { value: 0.6, unit: 0.2, sig: 0.2 } : { value: 0.75, unit: 0.25, sig: 0 };
}

export const hasPlaceholder = (v) => /\{[A-Za-z_]\w*\}/.test(str(v));
/** A whole number of significant figures from 1 up, else undefined. */
export function optSigFigs(v) {
  if (v === '' || v === null || v === undefined) return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

/** Replace {name} in the question text, its explanation and the listed string fields of q. */
export function substituteFields(q, texts, keys, substitute) {
  const sub = (s) => substitute(s, texts);
  if (typeof q.text === 'string') q.text = sub(q.text);
  if (q.explanation) q.explanation = sub(q.explanation);
  for (const k of keys) if (typeof q[k] === 'string') q[k] = sub(q[k]);
}

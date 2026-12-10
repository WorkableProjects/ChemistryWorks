// Scientific-notation entry helper. Pure functions, no DOM.
//   parseSci("6.02e23")  parseSci("6.02E23")  parseSci("6.02 x 10^23")  parseSci("6.02×10^23")  parseSci("6.02*10^23")
//   parseSci("6.02 × 10²³")  all give { value: 6.02e23, mantissa: '6.02', exponent: 23, scientific: true, ... }.
//   formatSci("6.02e23") -> "6.02 × 10²³"
import { splitNumber, countSigFigs } from './qtypes/sigfigs.js';

const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };

/** An integer as superscript digits: -3 -> "⁻³". */
export function superscript(n) {
  return [...String(Math.trunc(Number(n)))].map((c) => SUP[c] ?? c).join('');
}

/**
 * Read a number the way a student types it. Returns null when it is not a number, else
 * { value, mantissa, exponent, negative, scientific, sigFigs }. `mantissa` keeps the digits as typed (trailing zeros too).
 */
export function parseSci(input) {
  const text = typeof input === 'number' ? String(input) : typeof input === 'string' ? input : '';
  const parts = splitNumber(text);
  if (!parts) return null;
  const negative = /^\s*[-−–]/.test(text);
  const value = Number(`${parts.mantissa}e${parts.exponent}`) * (negative ? -1 : 1);
  if (!Number.isFinite(value)) return null;
  const body = text.replace(/^\s*[-−–+]/, '');
  const scientific = /e[+-]?\d/i.test(body) || /[x×*⋅·]\s*10/i.test(body);
  return { value, mantissa: parts.mantissa, exponent: parts.exponent, negative, scientific, sigFigs: countSigFigs(text) };
}

/** The number of a typed text, or NaN. */
export function sciValue(input) {
  const p = parseSci(input);
  return p ? p.value : NaN;
}

/** How a typed number reads: "6.02e23" -> "6.02 × 10²³"; plain numbers come back tidied ("−0.0045"); null when not a number. */
export function formatSci(input) {
  const p = parseSci(input);
  if (!p) return null;
  const sign = p.negative ? '−' : '';
  return p.scientific ? `${sign}${p.mantissa} × 10${superscript(p.exponent)}` : `${sign}${p.mantissa}`;
}

/** True when the text is written with a power of ten. */
export function isScientific(input) {
  const p = parseSci(input);
  return !!p && p.scientific;
}

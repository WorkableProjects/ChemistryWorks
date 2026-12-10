// Targeted feedback for wrong answers. Pure functions, no DOM.
//
//   builtinTip(q, answer)        -> { id, message } | null    rules that need no teacher setup (ionic, naming, sig figs, units)
//   teacherTip(q, answer)        -> { id, message } | null    the question's own `wrongAnswers: [{ match, message }]`
//   feedbackTip(q, answer)       -> { id, message, source } | null   teacher mapping first, then the built-in rules
//   matchesWrongAnswer(q, answer, match) -> boolean           type-aware comparison used by teacherTip
//
// Matching: formulas compare with normalizeFormula, numbers within 1 %, other text case-insensitively (trim, one space).
import { normalizeFormula } from './formula.js';
import { parseNumber } from './grading.js';
import { COMMON_IONS, balancedCounts, answerFormula } from './qtypes/ionicformula.js';
import { countSigFigs } from './qtypes/sigfigs.js';
import { unitsMatch } from './qtypes/dimensional.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === undefined || v === null ? '' : String(v));

const FORMULA_TYPES = new Set(['formula', 'ionicformula', 'balance', 'empirical', 'molbuild']);
const NUMBER_TYPES = new Set(['numeric', 'sigfigs', 'dimensional', 'density', 'percenterror', 'measure', 'estimate', 'molarmass', 'isotopemass']);
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };

/** "Al³⁺" / "O²⁻" */
export function ionText(symbol, charge) {
  const n = Math.abs(charge);
  return `${symbol}${n > 1 ? [...String(n)].map((c) => SUP[c]).join('') : ''}${charge > 0 ? '⁺' : '⁻'}`;
}

const relClose = (a, b, tol = 0.01) => a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol * Math.abs(b));

/** The student's answer as text, whatever the type. */
export function answerText(q, answer) {
  if (answer === undefined || answer === null) return '';
  if (q && q.type === 'ionicformula') return answerFormula(q, answer);
  if (q && q.type === 'dimensional' && isObj(answer)) return `${str(answer.value)} ${str(answer.unit)}`.trim();
  if (typeof answer === 'string' || typeof answer === 'number') return String(answer);
  return '';
}

/** Compare the student's answer to a teacher's `match` text with the type's normaliser. */
export function matchesWrongAnswer(q, answer, match) {
  const m = str(match).trim();
  if (!m) return false;
  const type = q && q.type;
  if (type === 'dimensional' && isObj(answer)) {
    const a = parseNumber(str(answer.value));
    const b = parseNumber(m);
    return Number.isFinite(a) && Number.isFinite(b) && relClose(a, b);
  }
  const given = answerText(q, answer).trim();
  if (!given) return false;
  if (FORMULA_TYPES.has(type) || (type === 'naming' && q.direction === 'toFormula')) return normalizeFormula(given) === normalizeFormula(m);
  if (NUMBER_TYPES.has(type)) {
    const a = parseNumber(given, { unit: q.unit || '' });
    const b = parseNumber(m, { unit: q.unit || '' });
    return Number.isFinite(a) && Number.isFinite(b) && relClose(a, b);
  }
  const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  return norm(given) === norm(m);
}

/** First teacher mapping that matches: { id: 'teacher-<n>', message } or null. */
export function teacherTip(q, answer) {
  const list = Array.isArray(q && q.wrongAnswers) ? q.wrongAnswers : [];
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (isObj(w) && str(w.message).trim() && matchesWrongAnswer(q, answer, w.match)) return { id: `teacher-${i}`, message: str(w.message).trim() };
  }
  return null;
}

/* ------------------------------------------------------------------ ionic formulas */

const BY_SYMBOL = new Map();
for (const ion of COMMON_IONS) {
  if (!BY_SYMBOL.has(ion.symbol)) BY_SYMBOL.set(ion.symbol, []);
  BY_SYMBOL.get(ion.symbol).push(ion);
}
const SYMBOLS = [...BY_SYMBOL.keys()].sort((a, b) => b.length - a.length);

/** Split a typed formula such as "Al2(SO4)3" into [{ symbol, count }] using the known ions; null when it is not a plain ionic formula. */
export function parseIonic(text) {
  const s = str(text).replace(/\s+/g, '').replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080));
  if (!s) return null;
  const out = [];
  let i = 0;
  while (i < s.length) {
    let symbol = '';
    if (s[i] === '(') {
      const close = s.indexOf(')', i);
      if (close < 0) return null;
      symbol = s.slice(i + 1, close);
      i = close + 1;
    } else {
      symbol = SYMBOLS.find((x) => s.startsWith(x, i)) || '';
      if (!symbol) return null;
      i += symbol.length;
    }
    if (!BY_SYMBOL.has(symbol)) return null;
    const m = /^\d+/.exec(s.slice(i));
    const count = m ? Number(m[0]) : 1;
    if (m) i += m[0].length;
    out.push({ symbol, count });
  }
  return out;
}

function ratioMessage(cation, anion) {
  const { nCation, nAnion } = balancedCounts(cation, anion);
  return `Charges must add to zero: ${ionText(cation.symbol, cation.charge)} and ${ionText(anion.symbol, anion.charge)} need a ${nCation}:${nAnion} ratio.`;
}

const LOWEST = { id: 'ionic-lowest-ratio', message: 'The charges balance, but an ionic formula uses the lowest whole-number ratio of ions. Divide both subscripts by their common factor.' };
const gcd = (x, y) => (y ? gcd(y, x % y) : x);

/** Charge balance of a two-ion formula text. Returns a tip or null (also null for anything that is not a cation + anion). */
export function ionicTipForFormula(given, correctTexts = []) {
  const parts = parseIonic(given);
  if (!parts || parts.length !== 2) return null;
  const [a, b] = parts;
  const cats = BY_SYMBOL.get(a.symbol).filter((i) => i.charge > 0 && i.symbol !== 'H'); // H forms molecules (H2O), not ionic compounds
  const ans = BY_SYMBOL.get(b.symbol).filter((i) => i.charge < 0);
  if (!cats.length || !ans.length) return null;
  const balanced = cats.some((c) => ans.some((n) => c.charge * a.count === -n.charge * b.count));
  if (!balanced) {
    let cation = cats[0];
    let anion = ans[0];
    for (const t of correctTexts) {
      const kp = parseIonic(t);
      if (kp && kp.length === 2 && kp[0].symbol === a.symbol && kp[1].symbol === b.symbol) {
        const c2 = cats.find((c) => ans.some((n) => c.charge * kp[0].count === -n.charge * kp[1].count));
        const n2 = c2 && ans.find((n) => c2.charge * kp[0].count === -n.charge * kp[1].count);
        if (c2 && n2) { cation = c2; anion = n2; }
        break;
      }
    }
    return { id: 'ionic-charges', message: ratioMessage(cation, anion) };
  }
  const key = correctTexts.map((t) => normalizeFormula(t));
  if (!key.includes(normalizeFormula(given)) && gcd(a.count, b.count) > 1) return { ...LOWEST };
  return null;
}

function ionicTipForAnswerObject(q, answer) {
  if (!isObj(answer)) return null;
  const cation = (q.ions || []).find((i) => i.id === answer.cation);
  const anion = (q.ions || []).find((i) => i.id === answer.anion);
  const nc = Number(answer.nCation) || 0;
  const na = Number(answer.nAnion) || 0;
  if (!cation || !anion || nc < 1 || na < 1) return null;
  if (cation.charge * nc !== -anion.charge * na) return { id: 'ionic-charges', message: ratioMessage(cation, anion) };
  const k = balancedCounts(cation, anion);
  if (answer.cation === q.cation && answer.anion === q.anion && (nc !== k.nCation || na !== k.nAnion)) return { ...LOWEST };
  return null;
}

/* ------------------------------------------------------------------ naming */

const PREFIX_RE = /(mono|di|tri|tetra|penta|hexa|hepta|octa|nona|deca)(?=[a-z]{3})/g;
const stripRoman = (s) => s.replace(/\([ivx]+\)/g, '').replace(/\s+/g, ' ').trim();
const hasRoman = (s) => /\([ivx]+\)/.test(s);
const lc = (s) => str(s).toLowerCase().replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').replace(/\s*\(\s*/g, '(').replace(/\s*\)\s*/g, ') ').trim();
const ENDING = /^(.*?)(ide|ate|ite)$/;

/** Naming rules for a typed compound name against the accepted names. */
export function namingTip(given, accepted = []) {
  const g = lc(given);
  const keys = accepted.map(lc).filter(Boolean);
  if (!g || !keys.length || keys.includes(g)) return null;
  for (const k of keys) {
    if (hasRoman(k) && stripRoman(g) === stripRoman(k)) {
      return hasRoman(g)
        ? { id: 'naming-roman-wrong', message: 'Check the Roman numeral: it is the charge of the metal ion, and the charges must add to zero.' }
        : { id: 'naming-roman-missing', message: 'This metal can have more than one charge, so its name needs a Roman numeral, like iron(III) chloride.' };
    }
    const noPrefix = g.split(' ').map((w) => w.replace(PREFIX_RE, '')).join(' ');
    if (noPrefix !== g && noPrefix === k && !g.split(' ').every((w, i) => w === k.split(' ')[i])) {
      return { id: 'naming-prefix', message: 'Ionic compounds do not use prefixes like di- or tri-. The charges decide the ratio of ions.' };
    }
    const gw = g.split(' ');
    const kw = k.split(' ');
    if (gw.length === kw.length && gw.length > 0) {
      const last = gw.length - 1;
      const sg = ENDING.exec(gw[last]);
      const sk = ENDING.exec(kw[last]);
      if (sg && sk && sg[1] === sk[1] && sg[2] !== sk[2] && gw.slice(0, last).join(' ') === kw.slice(0, last).join(' ')) {
        return { id: 'naming-ending', message: 'Check the ending: -ide names a one-element ion (like sulfide), while -ate and -ite name ions that contain oxygen (like sulfate and sulfite).' };
      }
    }
  }
  return null;
}

/* ------------------------------------------------------------------ numbers: sig figs and units */

const splitUnit = (raw) => {
  const s = str(raw).trim();
  const m = /^([+\-−]?[\d.,]+(?:\s*(?:[x×*]\s*10\s*\^?\s*[+\-−]?\d+|e[+-]?\d+))?)\s*(.*)$/i.exec(s);
  return m ? { num: m[1], unit: m[2].trim() } : { num: s, unit: '' };
};

/** Right number with a wrong unit, or off by a power of ten. `key` and `unit` are the expected value and unit. */
export function unitTip(given, key, unit, { givenUnit = null } = {}) {
  const parts = splitUnit(given);
  const x = parseNumber(parts.num);
  const k = Number(key);
  if (!Number.isFinite(x) || !Number.isFinite(k)) return null;
  const typedUnit = givenUnit !== null ? str(givenUnit).trim() : parts.unit;
  if (relClose(x, k) && unit && typedUnit && !unitsMatch(typedUnit, unit)) {
    return { id: 'unit-wrong', message: `The number is right, but the unit should be ${unit}, not ${typedUnit}.` };
  }
  if (k !== 0 && x !== 0 && Math.sign(x) === Math.sign(k)) {
    const e = Math.log10(Math.abs(x / k));
    const r = Math.round(e);
    if (r !== 0 && Math.abs(e - r) < 1e-6) {
      const p = Math.abs(r);
      if (p === 3) return { id: 'unit-power-3', message: `Your answer is ${r > 0 ? 'a thousand times too big' : 'a thousand times too small'}. Check the unit conversion, for example mL to L or g to kg.` };
      if (p === 6) return { id: 'unit-power-6', message: 'Your answer is off by a factor of a million. Check the unit prefixes, for example micro or mega.' };
      return { id: 'unit-power-10', message: `Your answer is off by a power of 10 (${r > 0 ? '×' : '÷'}${10 ** p}). Check the decimal point and your unit conversion.` };
    }
  }
  return null;
}

/** Right value, wrong number of significant figures. */
export function sigFigTip(given, key, wanted) {
  const w = Number(wanted);
  if (!Number.isInteger(w) || w < 1) return null;
  const x = parseNumber(str(given));
  const have = countSigFigs(str(given));
  if (!Number.isFinite(x) || have === null || have === w) return null;
  const k = Number(key);
  if (!Number.isFinite(k) || !relClose(x, k, 0.05)) return null;
  return { id: 'sigfigs-count', message: `The value is right, but it needs ${w} significant figure${w === 1 ? '' : 's'}. You gave ${have}.` };
}

/* ------------------------------------------------------------------ entry points */

/** Built-in rules for the question's type. Never throws. */
export function builtinTip(q, answer) {
  try {
    if (!isObj(q) || answer === undefined || answer === null) return null;
    switch (q.type) {
      case 'ionicformula': return ionicTipForAnswerObject(q, answer);
      case 'formula': {
        const keys = (Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer]).map(str).filter(Boolean);
        return typeof answer === 'string' ? ionicTipForFormula(answer, keys) : null;
      }
      case 'naming': {
        const keys = (Array.isArray(q.answers) ? q.answers : []).map(str);
        if (typeof answer !== 'string') return null;
        return q.direction === 'toFormula' ? ionicTipForFormula(answer, keys) : namingTip(answer, keys);
      }
      case 'sigfigs': return sigFigTip(answer, q.answer, q.sigFigs) || unitTip(answer, q.answer, q.unit || '');
      case 'numeric': {
        const sf = Number(q.answerSigFigs ?? q.sigFigs);
        return (Number.isInteger(sf) && sf > 0 ? sigFigTip(answer, q.correctAnswer, sf) : null) || unitTip(answer, q.correctAnswer, q.unit || '');
      }
      case 'dimensional': {
        if (!isObj(answer) || !isObj(q.answer)) return null;
        return unitTip(str(answer.value), q.answer.value, str(q.answer.unit), { givenUnit: str(answer.unit) });
      }
      default: return null;
    }
  } catch {
    return null;
  }
}

/** Teacher mapping first, then the built-in rules: { id, message, source } or null. */
export function feedbackTip(q, answer) {
  const t = teacherTip(q, answer);
  if (t) return { ...t, source: 'teacher' };
  const b = builtinTip(q, answer);
  return b ? { ...b, source: 'builtin' } : null;
}

/* ------------------------------------------------------------------ when each piece is shown */

/** The test's feedback timing with defaults filled in ('release' for every part). */
export function timingOf(test) {
  const t = isObj(test && test.feedbackTiming) ? test.feedbackTiming : {};
  const ok = (v) => (v === 'immediate' || v === 'never' ? v : 'release');
  return { solutions: ok(t.solutions), wrongAnswerTips: ok(t.wrongAnswerTips), retrySimilar: ok(t.retrySimilar) };
}

/**
 * Is `part` ('solutions' | 'wrongAnswerTips' | 'retrySimilar') visible now? 'immediate' = right after submit, as long as the
 * test shows results; 'release' = once the teacher released the grades; 'never' = hidden.
 * Solutions and practice also need the test to show correct answers.
 */
export function partVisible(test, part, { released = false } = {}) {
  const when = timingOf(test)[part];
  if (when === 'never') return false;
  if (test && test.showResults === false) return false;
  if (part !== 'wrongAnswerTips' && test && test.showCorrectAnswers === false) return false;
  return when === 'immediate' || released === true;
}

// `instrument` question type: read a drawn measuring instrument. Pure definition, no DOM (the drawing is
// js/views/widgets/instrument-svg.js, which draws from the same numbers).
//   { type: 'instrument', instrument: 'cylinder', value: 23.4, min: 0, max: 50, smallest: 1, unit: 'mL', vary? }
//   instrument: cylinder | ruler | thermometer | buret | balance-beam | balance-digital
//   value:      the true reading; smallest: the smallest division of the scale (balance-digital: the last digit shown).
//   vary?:      algorithmic, same format as js/lib/algorithmic.js; "{v}" in `value`, the text and the explanation is replaced.
// Answer: the reading as text, e.g. "23.4".
// Score: 0.6 when the reading is within half the smallest division of the value, plus 0.4 when it also records exactly one
//   estimated digit past the smallest division (decimals = decimals(smallest / 10)). A digital balance has nothing to estimate:
//   the student copies every shown digit (value exact, decimals = decimals(smallest)). The digit counts only for a right value.
import { registerType } from './registry.js';
import { addInstantiateStep } from '../instantiate-steps.js';
import { drawVariables, substitute } from '../algorithmic.js';
import { str, isObj, DASH, numOf, decimalsOfText, decimalsOfNumber, fixed, stripUnit, hasPlaceholder, substituteFields } from './measure.js';

export const KINDS = {
  cylinder: { label: 'Graduated cylinder', min: 0, max: 50, smallest: 1, unit: 'mL', value: 23.4 },
  buret: { label: 'Buret', min: 0, max: 50, smallest: 0.1, unit: 'mL', value: 12.34 },
  thermometer: { label: 'Thermometer', min: -10, max: 110, smallest: 1, unit: '°C', value: 23.4 },
  ruler: { label: 'Ruler', min: 0, max: 10, smallest: 0.1, unit: 'cm', value: 6.37 },
  'balance-beam': { label: 'Triple-beam balance', min: 0, max: 610, smallest: 0.1, unit: 'g', value: 237.46 },
  'balance-digital': { label: 'Digital balance', min: 0, max: 1000, smallest: 0.01, unit: 'g', value: 12.34 },
};
export const KIND_IDS = Object.keys(KINDS);
export const kindLabel = (k) => (KINDS[k] ? KINDS[k].label : DASH);
export const MAX_DIVISIONS = 600;

const numberOrKeep = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  const t = str(v).trim();
  if (t === '') return '';
  if (hasPlaceholder(t)) return t;
  const n = Number(t);
  return Number.isFinite(n) ? n : t;
};

/** The scale as numbers: { min, max, smallest, value, unit }, with NaN for what is not a number yet. */
export function spec(q) {
  return { instrument: q.instrument, min: Number(q.min), max: Number(q.max), smallest: Number(q.smallest), value: Number(q.value), unit: str(q.unit) };
}
export const isDigital = (q) => q.instrument === 'balance-digital';

/** Digits the student must write: one past the smallest division (a digital balance: exactly the digits shown). */
export function requiredDecimals(q) {
  const s = Number(q.smallest);
  if (!(s > 0)) return 0;
  return isDigital(q) ? decimalsOfNumber(s) : decimalsOfNumber(Number((s / 10).toPrecision(12)));
}

/** How far a reading may be from the value: half the smallest division (a digital balance: not at all). */
export function readingTolerance(q) {
  const s = Number(q.smallest);
  return isDigital(q) ? 1e-9 : s / 2 + 1e-9;
}

/** { value, digit, number }: `value` is within tolerance; `digit` is true when exactly one estimated digit is written. */
export function checkReading(q, answer) {
  const text = stripUnit(str(answer), str(q.unit));
  const x = numOf(text);
  if (!text || !Number.isFinite(x) || !Number.isFinite(Number(q.value))) return { value: false, digit: false, number: NaN };
  const value = Math.abs(x - Number(q.value)) <= readingTolerance(q);
  const digit = decimalsOfText(text) === requiredDecimals(q);
  return { value, digit, number: x };
}

/** The scale's tick marks as integers of divisions, so no float drift: [{ v, n, major, mid }]. */
export function scaleTicks(min, max, smallest) {
  const total = Math.round((max - min) / smallest);
  const major = majorEvery(total);
  const d = Math.max(decimalsOfNumber(smallest), decimalsOfNumber(min));
  const out = [];
  for (let n = 0; n <= total; n++) out.push({ n, v: Number((min + n * smallest).toFixed(Math.min(d, 10))), major: n % major === 0, mid: n % major !== 0 && n % (major / 2) === 0 && major % 2 === 0 });
  return out;
}
/** Divisions between labelled marks: 10 when the scale has plenty, fewer when it is short. */
export function majorEvery(total) {
  return total >= 30 ? 10 : total >= 12 ? 5 : total >= 6 ? 2 : 1;
}

/** The part of a long scale to draw around the value (a vertical or ruler scale with too many marks to read). */
export function windowRange(q, maxDivisions = 80) {
  const s = spec(q);
  const total = Math.round((s.max - s.min) / s.smallest);
  if (!(total > maxDivisions) || !Number.isFinite(s.value)) return { lo: s.min, hi: s.max };
  const major = majorEvery(total) * s.smallest;
  const span = 5 * major;
  let lo = Math.floor((s.value - span / 2 - s.min) / major + 1e-9) * major + s.min;
  lo = Math.max(s.min, Math.min(lo, s.max - span));
  return { lo: Number(lo.toFixed(10)), hi: Number((lo + span).toFixed(10)) };
}

/** Rider positions of a triple-beam balance: 500 g beam in 100 g notches, 100 g beam in 10 g notches, 10 g beam continuous. */
export function beamRiders(value) {
  const v = Math.max(0, Math.min(610, Number(value) || 0));
  const hundreds = Math.min(500, Math.floor(v / 100 + 1e-9) * 100);
  const tens = Math.min(100, Math.floor((v - hundreds) / 10 + 1e-9) * 10);
  const ones = Math.max(0, Math.min(10, Number((v - hundreds - tens).toFixed(6))));
  return { hundreds, tens, ones };
}

/** What a screen reader hears about the drawing. It never gives the reading, except for a digital display, which is text. */
export function altText(q) {
  const s = spec(q);
  const u = s.unit ? ` ${s.unit}` : '';
  const scale = `The scale runs from ${s.min} to ${s.max}${u}. The smallest division is ${s.smallest}${u}.`;
  switch (q.instrument) {
    case 'cylinder': return `Graduated cylinder holding liquid with a curved surface (meniscus). ${scale} Read the scale at the bottom of the curve, at eye level.`;
    case 'buret': return `Buret filled with liquid to a curved surface (meniscus). ${scale} The numbers get larger going down. Read the bottom of the curve.`;
    case 'thermometer': return `Thermometer with a liquid column. ${scale} Read the scale where the top of the liquid column ends.`;
    case 'ruler': return `Ruler with an object lying along it, starting at the ${s.min} mark. ${scale} Read where the right end of the object lines up.`;
    case 'balance-beam': return `Triple-beam balance with a rider on each of three beams: a 0 to 500 g beam in 100 g steps, a 0 to 100 g beam in 10 g steps and a 0 to 10 g beam in ${s.smallest} g divisions. The balance is level. Add the three rider readings.`;
    case 'balance-digital': return `Digital balance. The display reads ${fixed(s.value, decimalsOfNumber(s.smallest))}${u}.`;
    default: return 'Measuring instrument.';
  }
}

export const def = {
  type: 'instrument',
  label: 'Read an instrument',
  shortLabel: 'Instrument',
  group: 'Chemistry',
  description: 'Read a cylinder, buret, ruler, thermometer or balance, including the estimated digit.',
  manual: false,

  normalize(q) {
    if (!KINDS[q.instrument]) q.instrument = 'cylinder';
    const d = KINDS[q.instrument];
    for (const k of ['min', 'max', 'smallest']) {
      const n = Number(q[k]);
      q[k] = q[k] === undefined || q[k] === null || q[k] === '' || !Number.isFinite(n) ? d[k] : n;
    }
    if (q.instrument === 'balance-beam') { q.min = 0; q.max = 610; }
    q.value = numberOrKeep(q.value);
    q.unit = q.unit === undefined || q.unit === null ? d.unit : str(q.unit).trim();
    if (q.vary !== undefined && !isObj(q.vary)) delete q.vary;
  },

  validate(q, where, errors) {
    if (!KINDS[q.instrument]) { errors.push(`${where}: choose an instrument.`); return; }
    if (!(q.smallest > 0)) errors.push(`${where}: the smallest division must be a number above 0.`);
    if (!isDigital(q) && q.instrument !== 'balance-beam') {
      if (!(q.max > q.min)) errors.push(`${where}: the top of the scale must be above the bottom.`);
      else if (q.smallest > 0 && (q.max - q.min) / q.smallest > MAX_DIVISIONS) errors.push(`${where}: the scale has more than ${MAX_DIVISIONS} divisions; use a larger smallest division.`);
      else if (q.smallest > 0 && (q.max - q.min) / q.smallest < 2) errors.push(`${where}: the scale needs at least 2 divisions.`);
    }
    const varied = isObj(q.vary) && Object.keys(q.vary).length > 0;
    if (typeof q.value === 'string' && varied && hasPlaceholder(q.value)) {
      try { drawVariables(q.vary, () => 0.5); } catch (e) { errors.push(`${where}: ${e.message}.`); }
    } else if (!Number.isFinite(q.value)) {
      errors.push(`${where}: give the value the instrument shows, as a number.`);
    } else if (!isDigital(q) && (q.value < q.min || q.value > q.max)) {
      errors.push(`${where}: the value must lie on the scale, from ${q.min} to ${q.max}.`);
    } else if (decimalsOfNumber(q.value) > requiredDecimals(q)) {
      errors.push(`${where}: the value has more digits than a student can read; use at most ${requiredDecimals(q)} decimal places.`);
    } else if (varied) {
      try { drawVariables(q.vary, () => 0.5); } catch (e) { errors.push(`${where}: ${e.message}.`); }
    }
  },

  blank(base) {
    const d = KINDS.cylinder;
    return { ...base, text: 'Read the volume of liquid in the graduated cylinder. Record every certain digit and one estimated digit.', instrument: 'cylinder', value: d.value, min: d.min, max: d.max, smallest: d.smallest, unit: d.unit };
  },

  isAnswered: (q, a) => (typeof a === 'string' && a.trim() !== '') || (typeof a === 'number' && Number.isFinite(a)),

  grade(q, a) {
    const { value, digit } = checkReading(q, a);
    if (!value) return { fraction: 0, full: false };
    return digit ? { fraction: 1, full: true } : { fraction: 0.6, full: false };
  },

  format: (q, a) => (str(a).trim() ? `${str(a).trim()} ${str(q.unit)}`.trim() : DASH),

  keyText(q) {
    const v = Number(q.value);
    return Number.isFinite(v) ? `${fixed(v, requiredDecimals(q))} ${str(q.unit)}`.trim() : DASH;
  },

  correctAnswer: (q) => (Number.isFinite(Number(q.value)) ? fixed(Number(q.value), requiredDecimals(q)) : ''),
};

addInstantiateStep('instrument', (test, { rand }) => {
  for (const q of (test && test.questions) || []) {
    if (!q || q.type !== 'instrument' || !isObj(q.vary) || !Object.keys(q.vary).length || q.drawn) continue;
    try {
      const { values, texts } = drawVariables(q.vary, rand);
      substituteFields(q, texts, ['value'], substitute);
      q.value = numberOrKeep(q.value);
      q.drawn = { ...values };
    } catch (e) { console.error(`[instrument:${q.id}]`, e); }
  }
});

registerType(def);
export default def;

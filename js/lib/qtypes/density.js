// `density` question type: mass, volume and density. Pure definition, no DOM.
//   { type: 'density', mode: 'solve', unknown: 'density', mass: '54.0', volume: '20.0', density: '',
//     units: { mass: 'g', volume: 'mL', density: 'g/mL' }, tolerance: 1, sigFigs?: 3, vary? }
// Modes:
//   solve         two of mass / volume / density are given; the student finds the third (`unknown`).
//                 Answer { value, unit }.
//   displacement  the student sees a graduated cylinder before and after an object is added (`before`, `after`, `cylinder`
//                 { min, max, smallest }) and knows the object's `mass`: first the volume by displacement, then the density.
//                 Answer { volume, density, unit }. The density is graded against the student's own volume too (carry-forward).
//   sinkfloat     `mass` and `volume` of an object and the `fluidDensity` of a liquid (`fluid` names it); the student says whether
//                 the object sinks or floats and, with `askDensity`, gives the object's density. Answer { choice, value, unit }.
// Numbers are kept as text so their significant figures survive. A value may be written 6.02e23 or 6.02 × 10^23.
// vary? is algorithmic (js/lib/algorithmic.js): "{name}" in the text, explanation and the number fields is replaced per student.
// Score (solve / sink-float density): value 0.6, unit 0.2, significant figures 0.2 (when sigFigs is set; else value 0.75, unit 0.25).
//   Significant figures count only for a right value. A displacement question asks for min(sig figs of mass, of volume) in the density.
import { registerType } from './registry.js';
import { addInstantiateStep } from '../instantiate-steps.js';
import { drawVariables, substitute } from '../algorithmic.js';
import { countSigFigs } from './sigfigs.js';
import { str, isObj, DASH, numOf, decimalsOfText, fixed, sameUnit, within, keyNumber, weights, hasPlaceholder, optSigFigs, substituteFields } from './measure.js';

export const MODES = { solve: 'Find mass, volume or density', displacement: 'Water displacement', sinkfloat: 'Sink or float' };
export const MODE_IDS = Object.keys(MODES);
export const UNKNOWNS = ['mass', 'volume', 'density'];
export const DEFAULT_UNITS = { mass: 'g', volume: 'mL', density: 'g/mL' };
export const DEFAULT_CYLINDER = { min: 0, max: 50, smallest: 1 };
export const DEFAULT_TOLERANCE = 1;
const FIELDS = ['mass', 'volume', 'density', 'before', 'after', 'fluidDensity'];

const textOf = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : str(v).trim());
const sf = (text) => countSigFigs(text);
const pos = (t) => { const x = numOf(t); return Number.isFinite(x) && x > 0; };

/** Cylinder scale of a displacement question as numbers. */
export function cylinderOf(q) {
  const c = isObj(q.cylinder) ? q.cylinder : {};
  return { min: Number.isFinite(Number(c.min)) ? Number(c.min) : 0, max: Number.isFinite(Number(c.max)) ? Number(c.max) : 50, smallest: Number(c.smallest) > 0 ? Number(c.smallest) : 1 };
}
/** Volume of the object by displacement: after minus before, with the decimals the readings carry. */
export function displacedVolume(q) {
  const a = numOf(q.after);
  const b = numOf(q.before);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  const d = Math.max(decimalsOfText(q.after) ?? 0, decimalsOfText(q.before) ?? 0);
  return Number((a - b).toFixed(Math.min(d, 10)));
}
export const volumeDecimals = (q) => Math.max(decimalsOfText(q.after) ?? 0, decimalsOfText(q.before) ?? 0);

/** The value the student should end up with for the density step or the solve step: { value, unit, name }, value NaN when not computable. */
export function solution(q) {
  const u = { ...DEFAULT_UNITS, ...(isObj(q.units) ? q.units : {}) };
  const m = numOf(q.mass);
  if (q.mode === 'displacement') {
    const v = displacedVolume(q);
    return { name: 'density', unit: u.density, value: m / v, volume: v };
  }
  if (q.mode === 'sinkfloat') return { name: 'density', unit: u.density, value: m / numOf(q.volume) };
  const v = numOf(q.volume);
  const d = numOf(q.density);
  if (q.unknown === 'mass') return { name: 'mass', unit: u.mass, value: d * v };
  if (q.unknown === 'volume') return { name: 'volume', unit: u.volume, value: m / d };
  return { name: 'density', unit: u.density, value: m / v };
}
/** Significant figures the answer should carry: sigFigs when set; a displacement question uses the fewer of mass and volume. */
export function expectedSigFigs(q) {
  const set = optSigFigs(q.sigFigs);
  if (set) return set;
  if (q.mode === 'displacement') {
    const v = displacedVolume(q);
    if (!Number.isFinite(v)) return undefined;
    return Math.min(sf(textOf(q.mass)) || 15, sf(fixed(v, volumeDecimals(q))) || 15);
  }
  return undefined;
}
export const sinkOrFloat = (q) => (numOf(q.mass) / numOf(q.volume) > numOf(q.fluidDensity) ? 'sink' : 'float');

/** Split a typed value into its number and a unit written after it ("2.7 g/mL" -> { number: '2.7', unit: 'g/mL' }). */
export function splitReading(text) {
  const t = str(text).trim();
  if (Number.isFinite(numOf(t))) return { number: t, unit: '' };
  const m = /^(.*?[\d.])\s*([A-Za-zµ°][A-Za-z0-9µ°³²/^·. -]*)$/.exec(t);
  return m && Number.isFinite(numOf(m[1])) ? { number: m[1].trim(), unit: m[2].trim() } : { number: t, unit: '' };
}

/** Check one typed value against a key: { value, sig, unit } (unit true when the unit typed, or written in the number, matches). */
export function checkNumber(q, text, unitText, key, unit, sigFigs) {
  const { number, unit: inline } = splitReading(text);
  const x = numOf(number);
  const value = within(x, key, Number.isFinite(Number(q.tolerance)) && Number(q.tolerance) >= 0 ? Number(q.tolerance) : DEFAULT_TOLERANCE, sigFigs);
  const sig = !sigFigs || (value && sf(number) === sigFigs);
  const unitOk = sameUnit(str(unitText).trim() || inline, unit);
  return { value, sig: !!sig, unit: unitOk, number: x };
}

function scoreSolve(q, a) {
  const s = solution(q);
  const sigFigs = expectedSigFigs(q);
  const c = checkNumber(q, isObj(a) ? a.value : '', isObj(a) ? a.unit : '', s.value, s.unit, sigFigs);
  const w = weights(!!sigFigs);
  return w.value * c.value + w.unit * c.unit + w.sig * (c.value && c.sig);
}
function scoreDisplacement(q, a) {
  const x = isObj(a) ? a : {};
  const key = solution(q);
  const volOk = Number.isFinite(key.volume) && Math.abs(numOf(splitReading(x.volume).number) - key.volume) <= cylinderOf(q).smallest + 1e-9; // each reading may be half a division off
  const volDigits = volOk && decimalsOfText(splitReading(x.volume).number) === volumeDecimals(q);
  const mine = numOf(splitReading(x.volume).number);
  const sigFigs = expectedSigFigs(q);
  const tol = Number.isFinite(Number(q.tolerance)) && Number(q.tolerance) >= 0 ? Number(q.tolerance) : DEFAULT_TOLERANCE;
  const { number, unit: inline } = splitReading(x.density);
  const d = numOf(number);
  const dens = within(d, key.value, tol, sigFigs) || (Number.isFinite(mine) && mine > 0 && within(d, numOf(q.mass) / mine, tol, sigFigs));
  const sigOk = !sigFigs || (dens && sf(number) === sigFigs);
  const unitOk = sameUnit(str(x.unit).trim() || inline, key.unit);
  return 0.3 * volOk + 0.1 * volDigits + 0.3 * dens + 0.15 * unitOk + 0.15 * (dens && sigOk);
}
function scoreSinkFloat(q, a) {
  const x = isObj(a) ? a : {};
  const choice = x.choice === sinkOrFloat(q);
  if (!q.askDensity) return choice ? 1 : 0;
  const key = solution(q);
  const sigFigs = expectedSigFigs(q);
  const c = checkNumber(q, x.value, x.unit, key.value, key.unit, sigFigs);
  const w = weights(!!sigFigs);
  return 0.4 * choice + 0.6 * (w.value * c.value + w.unit * c.unit + w.sig * (c.value && c.sig));
}

const SCORERS = { solve: scoreSolve, displacement: scoreDisplacement, sinkfloat: scoreSinkFloat };

export const def = {
  type: 'density',
  label: 'Density',
  shortLabel: 'Density',
  group: 'Chemistry',
  description: 'Mass, volume and density, water displacement, or sink or float.',
  manual: false,

  normalize(q) {
    if (!MODES[q.mode]) q.mode = 'solve';
    for (const k of FIELDS) q[k] = textOf(q[k]);
    if (!UNKNOWNS.includes(q.unknown)) q.unknown = 'density';
    const u = isObj(q.units) ? q.units : {};
    q.units = { mass: str(u.mass).trim() || DEFAULT_UNITS.mass, volume: str(u.volume).trim() || DEFAULT_UNITS.volume, density: str(u.density).trim() || DEFAULT_UNITS.density };
    const c = isObj(q.cylinder) ? q.cylinder : {};
    q.cylinder = { min: Number.isFinite(Number(c.min)) && c.min !== '' ? Number(c.min) : DEFAULT_CYLINDER.min, max: Number.isFinite(Number(c.max)) && c.max !== '' ? Number(c.max) : DEFAULT_CYLINDER.max, smallest: Number(c.smallest) > 0 ? Number(c.smallest) : DEFAULT_CYLINDER.smallest };
    q.fluid = str(q.fluid).trim() || 'water';
    q.askDensity = q.askDensity !== false;
    q.tolerance = q.tolerance === undefined || q.tolerance === '' || q.tolerance === null ? DEFAULT_TOLERANCE : Number(q.tolerance);
    const s = optSigFigs(q.sigFigs);
    if (s === undefined) delete q.sigFigs; else q.sigFigs = s;
    if (q.vary !== undefined && !isObj(q.vary)) delete q.vary;
  },

  validate(q, where, errors) {
    const varied = isObj(q.vary) && Object.keys(q.vary).length > 0;
    const num = (field, label) => {
      const t = q[field];
      if (!t) { errors.push(`${where}: give the ${label}.`); return false; }
      if (varied && hasPlaceholder(t)) return false;
      if (!pos(t)) { errors.push(`${where}: the ${label} must be a number above 0.`); return false; }
      return true;
    };
    if (!MODES[q.mode]) { errors.push(`${where}: choose a mode.`); return; }
    if (q.mode === 'solve') {
      if (!UNKNOWNS.includes(q.unknown)) errors.push(`${where}: choose what the student finds.`);
      for (const k of UNKNOWNS) if (k !== q.unknown) num(k, k);
    } else if (q.mode === 'displacement') {
      num('mass', 'mass');
      const c = cylinderOf(q);
      if (!(c.max > c.min)) errors.push(`${where}: the top of the cylinder scale must be above the bottom.`);
      if (c.smallest > 0 && (c.max - c.min) / c.smallest > 600) errors.push(`${where}: the cylinder has more than 600 divisions.`);
      const okB = num('before', 'starting water level');
      const okA = num('after', 'water level with the object');
      if (okB && okA) {
        if (numOf(q.after) <= numOf(q.before)) errors.push(`${where}: the level with the object must be higher than the starting level.`);
        for (const k of ['before', 'after']) if (numOf(q[k]) < c.min || numOf(q[k]) > c.max) errors.push(`${where}: the ${k === 'before' ? 'starting' : 'final'} level must be on the cylinder scale, from ${c.min} to ${c.max}.`);
      }
    } else {
      num('mass', 'mass'); num('volume', 'volume');
      const okF = num('fluidDensity', 'density of the liquid');
      if (okF && pos(q.mass) && pos(q.volume) && Math.abs(numOf(q.mass) / numOf(q.volume) - numOf(q.fluidDensity)) < 1e-9) errors.push(`${where}: the object and the liquid have the same density, so it neither sinks nor floats.`);
    }
    if (!(Number.isFinite(q.tolerance) && q.tolerance >= 0)) errors.push(`${where}: the tolerance must be a percentage, 0 or more.`);
    if (q.sigFigs !== undefined && !(Number.isInteger(q.sigFigs) && q.sigFigs <= 15)) errors.push(`${where}: significant figures must be a whole number from 1 to 15.`);
    if (varied) { try { drawVariables(q.vary, () => 0.5); } catch (e) { errors.push(`${where}: ${e.message}.`); } }
  },

  blank(base) {
    return { ...base, text: 'A metal sample has a mass of 54.0 g and a volume of 20.0 mL. What is its density?', mode: 'solve', unknown: 'density', mass: '54.0', volume: '20.0', density: '', units: { ...DEFAULT_UNITS }, tolerance: DEFAULT_TOLERANCE, sigFigs: 3 };
  },

  isAnswered(q, a) {
    if (!isObj(a)) return false;
    return ['value', 'volume', 'density', 'choice'].some((k) => str(a[k]).trim() !== '');
  },

  grade(q, a) {
    const key = solution(q);
    const scorer = SCORERS[q.mode];
    if (!scorer || !Number.isFinite(key.value) || (q.mode === 'displacement' && !Number.isFinite(key.volume))) return { fraction: 0, full: false };
    const f = Math.min(1, Math.max(0, scorer(q, a)));
    return f >= 1 - 1e-9 ? { fraction: 1, full: true } : { fraction: Math.min(f, 0.99), full: false };
  },

  format(q, a) {
    const x = isObj(a) ? a : {};
    if (q.mode === 'displacement') return `Volume ${str(x.volume).trim() || DASH}; density ${str(x.density).trim() || DASH} ${str(x.unit).trim()}`.trim();
    if (q.mode === 'sinkfloat') return `${x.choice === 'sink' ? 'Sinks' : x.choice === 'float' ? 'Floats' : DASH}${q.askDensity ? `; ${str(x.value).trim() || DASH} ${str(x.unit).trim()}` : ''}`.trim();
    return str(x.value).trim() ? `${str(x.value).trim()} ${str(x.unit).trim()}`.trim() : DASH;
  },

  keyText(q) {
    const key = solution(q);
    if (!Number.isFinite(key.value)) return DASH;
    const n = keyNumber(key.value, keySigFigs(q));
    if (q.mode === 'displacement') return `Volume ${fixed(key.volume, volumeDecimals(q))} ${q.units.volume}; density ${n} ${key.unit}`;
    if (q.mode === 'sinkfloat') return `${sinkOrFloat(q) === 'sink' ? 'Sinks' : 'Floats'}${q.askDensity ? `; ${n} ${key.unit}` : ''}`;
    return `${n} ${key.unit}`;
  },

  correctAnswer(q) {
    const key = solution(q);
    if (!Number.isFinite(key.value)) return {};
    const n = keyNumber(key.value, keySigFigs(q));
    if (q.mode === 'displacement') return { volume: fixed(key.volume, volumeDecimals(q)), density: n, unit: key.unit };
    if (q.mode === 'sinkfloat') return { choice: sinkOrFloat(q), value: n, unit: key.unit };
    return { value: n, unit: key.unit };
  },
};
/** Significant figures the key is written with: the required ones, else the fewest in the given values. */
function keySigFigs(q) {
  const set = expectedSigFigs(q);
  if (set) return set;
  const given = ['mass', 'volume', 'density'].filter((k) => k !== q.unknown && hasText(q, k)).map((k) => sf(q[k]) || 15);
  return given.length ? Math.min(...given) : 3;
}
const hasText = (q, k) => typeof q[k] === 'string' && q[k] !== '' && Number.isFinite(numOf(q[k]));

addInstantiateStep('density', (test, { rand }) => {
  for (const q of (test && test.questions) || []) {
    if (!q || q.type !== 'density' || !isObj(q.vary) || !Object.keys(q.vary).length || q.drawn) continue;
    try {
      const { values, texts } = drawVariables(q.vary, rand);
      substituteFields(q, texts, FIELDS, substitute);
      q.drawn = { ...values };
    } catch (e) { console.error(`[density:${q.id}]`, e); }
  }
});

registerType(def);
export default def;

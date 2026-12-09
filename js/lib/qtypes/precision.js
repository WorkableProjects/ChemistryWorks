// `precision` question type: accuracy versus precision on a dart-board target. Pure definition, no DOM.
// A hit is [x, y] on a target of radius 1 with the bullseye at [0, 0]; x grows to the right and y upwards.
//   accurate: the middle of the hits is within `accurateWithin` of the bullseye (default 0.3)
//   precise:  the hits are within `preciseWithin` of each other: their mean distance from their own middle (default 0.3)
//   mode 'classify': { targets: [{ hits: [[x, y], ...], label? }, ...] }. The student says for every target whether it is
//     accurate and whether it is precise. Answer { "0": { accurate: true, precise: false }, ... }. Score: share of those answers right.
//   mode 'place': { request: 'accurate-precise' | 'precise-not-accurate' | 'accurate-not-precise' | 'neither', hitsRequired: 4 }.
//     The student places the hits (click, or arrow keys and Enter). Answer { hits: [[x, y], ...] }. Score: 0.5 for accuracy and
//     0.5 for precision as asked; half of that when fewer hits than required are placed; nothing for fewer than 3.
import { registerType } from './registry.js';
import { str, isObj, DASH } from './measure.js';

export const MODES = { classify: 'Classify the targets', place: 'Place the hits' };
export const PATTERNS = {
  'accurate-precise': { accurate: true, precise: true, label: 'Accurate and precise' },
  'precise-not-accurate': { accurate: false, precise: true, label: 'Precise but not accurate' },
  'accurate-not-precise': { accurate: true, precise: false, label: 'Accurate but not precise' },
  neither: { accurate: false, precise: false, label: 'Neither accurate nor precise' },
};
export const PATTERN_IDS = Object.keys(PATTERNS);
export const DEFAULT_ACCURATE = 0.3;
export const DEFAULT_PRECISE = 0.3;
export const MIN_TARGETS = 2;
export const MAX_TARGETS = 6;
export const MIN_HITS = 3;
export const MAX_HITS = 10;
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null && v !== undefined ? Number(v) : d);
const r3 = (x) => Math.round(x * 1000) / 1000;

export const patternLabel = (a, p) => (a && p ? PATTERNS['accurate-precise'] : a ? PATTERNS['accurate-not-precise'] : p ? PATTERNS['precise-not-accurate'] : PATTERNS.neither).label;
export const accurateWithin = (q) => { const v = num(q.accurateWithin, DEFAULT_ACCURATE); return v > 0 ? v : DEFAULT_ACCURATE; };
export const preciseWithin = (q) => { const v = num(q.preciseWithin, DEFAULT_PRECISE); return v > 0 ? v : DEFAULT_PRECISE; };

/** The hits that are usable points: [[x, y], ...]. */
export function cleanHits(hits) {
  return (Array.isArray(hits) ? hits : []).filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [r3(Math.max(-1.2, Math.min(1.2, Number(p[0])))), r3(Math.max(-1.2, Math.min(1.2, Number(p[1]))))]);
}

/** { offset, spread, accurate, precise } of a set of hits; offset = distance of their middle from the bullseye. */
export function classifyHits(hits, accT = DEFAULT_ACCURATE, precT = DEFAULT_PRECISE) {
  const pts = cleanHits(hits);
  if (!pts.length) return { offset: NaN, spread: NaN, accurate: false, precise: false };
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const offset = Math.hypot(cx, cy);
  const spread = pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length;
  return { offset, spread, accurate: offset <= accT, precise: spread <= precT };
}
const classifyFor = (q, hits) => classifyHits(hits, accurateWithin(q), preciseWithin(q));

/** Small seeded random numbers (0..1) so generated hits are the same every time for one seed. */
export function makeRand(seed = 1) {
  let a = (Number(seed) || 1) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Make `n` hits that show a pattern clearly (well inside the limits of accurate / precise, or well outside). */
export function generateHits(pattern, rand = Math.random, n = 4, accT = DEFAULT_ACCURATE, precT = DEFAULT_PRECISE) {
  const want = PATTERNS[pattern] || PATTERNS['accurate-precise'];
  const count = Math.max(MIN_HITS, Math.min(MAX_HITS, Math.round(n) || 4));
  for (let attempt = 0; attempt < 400; attempt++) {
    const angle0 = rand() * Math.PI * 2;
    const off = want.accurate ? rand() * accT * 0.35 : (accT * 1.9 + rand() * 0.25);
    const cx = Math.cos(angle0) * off;
    const cy = Math.sin(angle0) * off;
    const reach = want.precise ? precT * (0.15 + rand() * 0.35) : precT * (1.8 + rand() * 1.0);
    const hits = [];
    const turn = rand() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a = turn + (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.6;
      const r = reach * (want.precise ? 0.4 + rand() * 0.6 : 0.7 + rand() * 0.3);
      hits.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    const pts = cleanHits(hits).map(([x, y]) => { const k = Math.hypot(x, y); return k > 0.95 ? [(x / k) * 0.95, (y / k) * 0.95] : [x, y]; });
    const c = classifyHits(pts, accT, precT);
    const clearA = want.accurate ? c.offset <= accT * 0.75 : c.offset >= accT * 1.4;
    const clearP = want.precise ? c.spread <= precT * 0.8 : c.spread >= precT * 1.4;
    if (clearA && clearP) return pts.map(([x, y]) => [r3(x), r3(y)]);
  }
  return [[0, 0]];
}

const COMPASS = ['right', 'upper right', 'up', 'upper left', 'left', 'lower left', 'down', 'lower right'];
/** One hit in words for a screen reader: "bullseye", "ring 3, upper left". Rings are numbered from the middle (1) to the edge (5). */
export function describeHit([x, y]) {
  const d = Math.hypot(x, y);
  const ring = Math.min(6, Math.max(1, Math.ceil(d / 0.2 - 1e-9)));
  if (ring === 1) return 'bullseye ring';
  const ang = ((Math.atan2(y, x) * 180) / Math.PI + 360 + 22.5) % 360;
  return ring > 5 ? `outside the target, ${COMPASS[Math.floor(ang / 45)]}` : `ring ${ring}, ${COMPASS[Math.floor(ang / 45)]}`;
}
/** A target in words, without saying whether it is accurate or precise. */
export function describeHits(hits) {
  const pts = cleanHits(hits);
  return pts.length ? `${pts.length} hits: ${pts.map(describeHit).join('; ')}.` : 'No hits yet.';
}

const answerOf = (a, i) => (isObj(a) && isObj(a[String(i)]) ? a[String(i)] : {});
const yes = (v) => (v === true || v === 'yes' ? true : v === false || v === 'no' ? false : null);

/** { right, total } of a classify answer. */
export function classifyScore(q, a) {
  const targets = Array.isArray(q.targets) ? q.targets : [];
  let right = 0;
  targets.forEach((t, i) => {
    const key = classifyFor(q, t.hits);
    const got = answerOf(a, i);
    if (yes(got.accurate) === key.accurate) right++;
    if (yes(got.precise) === key.precise) right++;
  });
  return { right, total: targets.length * 2 };
}

function placeScore(q, a) {
  const hits = cleanHits(isObj(a) ? a.hits : []);
  if (hits.length < MIN_HITS) return 0;
  const want = PATTERNS[q.request] || PATTERNS['accurate-precise'];
  const c = classifyFor(q, hits);
  const f = 0.5 * (c.accurate === want.accurate) + 0.5 * (c.precise === want.precise);
  return hits.length >= q.hitsRequired ? f : f / 2;
}

export const def = {
  type: 'precision',
  label: 'Accuracy and precision',
  shortLabel: 'Accuracy & precision',
  group: 'Chemistry',
  description: 'Classify dart-board targets or place hits to show accuracy and precision.',
  manual: false,

  normalize(q) {
    if (!MODES[q.mode]) q.mode = 'classify';
    q.targets = (Array.isArray(q.targets) ? q.targets : []).filter(isObj).map((t) => ({ ...(str(t.label).trim() ? { label: str(t.label).trim() } : {}), hits: cleanHits(t.hits) }));
    if (!PATTERNS[q.request]) q.request = 'accurate-precise';
    const n = Math.round(num(q.hitsRequired, 4));
    q.hitsRequired = Math.max(MIN_HITS, Math.min(MAX_HITS, n));
    for (const k of ['accurateWithin', 'preciseWithin']) {
      if (q[k] === undefined || q[k] === '' || q[k] === null || !(Number(q[k]) > 0)) delete q[k]; else q[k] = Number(q[k]);
    }
  },

  validate(q, where, errors) {
    if (!MODES[q.mode]) { errors.push(`${where}: choose a mode.`); return; }
    if (q.mode === 'classify') {
      if (q.targets.length < MIN_TARGETS || q.targets.length > MAX_TARGETS) errors.push(`${where}: give ${MIN_TARGETS} to ${MAX_TARGETS} targets.`);
      q.targets.forEach((t, i) => { if (t.hits.length < MIN_HITS || t.hits.length > MAX_HITS) errors.push(`${where}: target ${i + 1} needs ${MIN_HITS} to ${MAX_HITS} hits.`); });
    } else if (!PATTERNS[q.request]) errors.push(`${where}: choose which pattern the student shows.`);
    for (const k of ['accurateWithin', 'preciseWithin']) if (q[k] !== undefined && !(q[k] > 0 && q[k] <= 1)) errors.push(`${where}: the limits for accurate and precise must be between 0 and 1.`);
  },

  blank(base) {
    const rand = makeRand(7);
    return { ...base, text: 'Each target shows where four darts landed. For every target, say whether the throws are accurate, precise, both or neither.', mode: 'classify',
      targets: PATTERN_IDS.map((p) => ({ hits: generateHits(p, rand, 4) })), request: 'accurate-precise', hitsRequired: 4 };
  },

  isAnswered(q, a) {
    if (!isObj(a)) return false;
    if (q.mode === 'place') return cleanHits(a.hits).length > 0;
    return Object.values(a).some((v) => isObj(v) && (yes(v.accurate) !== null || yes(v.precise) !== null));
  },

  grade(q, a) {
    if (q.mode === 'place') {
      const f = placeScore(q, a);
      return f >= 1 ? { fraction: 1, full: true } : { fraction: Math.min(f, 0.99), full: false };
    }
    const { right, total } = classifyScore(q, a);
    if (!total) return { fraction: 0, full: false };
    return right === total ? { fraction: 1, full: true } : { fraction: Math.min(right / total, 0.99), full: false };
  },

  format(q, a) {
    if (q.mode === 'place') {
      const hits = cleanHits(isObj(a) ? a.hits : []);
      if (!hits.length) return DASH;
      const c = classifyFor(q, hits);
      return `${hits.length} hits placed: ${patternLabel(c.accurate, c.precise).toLowerCase()}`;
    }
    const word = (v) => (yes(v) === null ? DASH : yes(v) ? 'yes' : 'no');
    return (q.targets || []).map((t, i) => { const g = answerOf(a, i); return `Target ${i + 1}: accurate ${word(g.accurate)}, precise ${word(g.precise)}`; }).join('; ') || DASH;
  },

  keyText(q) {
    if (q.mode === 'place') return `${(PATTERNS[q.request] || PATTERNS['accurate-precise']).label} (${q.hitsRequired} hits)`;
    return (q.targets || []).map((t, i) => { const c = classifyFor(q, t.hits); return `Target ${i + 1}: ${patternLabel(c.accurate, c.precise).toLowerCase()}`; }).join('; ') || DASH;
  },

  correctAnswer(q) {
    if (q.mode === 'place') return { hits: generateHits(q.request, makeRand(11), q.hitsRequired, accurateWithin(q), preciseWithin(q)) };
    const out = {};
    (q.targets || []).forEach((t, i) => { const c = classifyFor(q, t.hits); out[String(i)] = { accurate: c.accurate, precise: c.precise }; });
    return out;
  },
};

registerType(def);
export default def;

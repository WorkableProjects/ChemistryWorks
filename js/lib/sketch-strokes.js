// Pure model for drawings (`sketch` questions, "Show your work" and the teacher's red annotation layer). No DOM.
//
// A drawing is a list of strokes plus a few text labels, in the logical coordinates of a w x h canvas:
//   stroke = { t: 'p'|'h'|'l'|'a'|'r'|'e', c: colorIndex 0..5, w: width in half pixels, p: [[x, y], ...] }
//   tool codes: p pen, h highlighter, l line, a arrow, r rectangle, e ellipse. Shapes keep two points (start, end).
//   text   = { x, y, s, c }
// It is stored as a small object that goes through the normal answer path:
//   { v: 1, w, h, strokes: '<encoded>', texts: [{ x, y, s, c }], alt?: 'description for screen readers' }
// `strokes` is one string: strokes joined by ';', each "<tool><color><width base36>:<n>,<n>,..." where the numbers are the
// first point followed by deltas, zig-zag mapped and written in base 36. A whole answer stays under SKETCH_MAX_CHARS
// (the submission cell holds 50 000 characters), by simplifying curves more and more (Ramer-Douglas-Peucker).

export const SKETCH_VERSION = 1;
export const SKETCH_MAX_CHARS = 40000;
export const SKETCH_MAX_STROKES = 1500;
export const SKETCH_MAX_POINTS = 4000;
export const SKETCH_MAX_TEXTS = 40;
export const SKETCH_TEXT_CHARS = 200;
export const SKETCH_ALT_CHARS = 600;
export const SKETCH_COLORS = 6;
export const DEFAULT_SIZE = { w: 800, h: 500 };

export const STROKE_TOOLS = ['p', 'h', 'l', 'a', 'r', 'e'];
const SHAPES = new Set(['l', 'a', 'r', 'e']);
export const isShape = (t) => SHAPES.has(t);

/** Names of the tools the builder can switch on and the toolbar shows, in toolbar order. */
export const TOOL_IDS = ['pen', 'highlighter', 'eraser', 'line', 'arrow', 'rect', 'ellipse', 'text'];
export const TOOL_LABELS = { pen: 'Pen', highlighter: 'Highlighter', eraser: 'Eraser', line: 'Line', arrow: 'Arrow', rect: 'Box', ellipse: 'Oval', text: 'Text' };
export const TOOL_CODES = { pen: 'p', highlighter: 'h', line: 'l', arrow: 'a', rect: 'r', ellipse: 'e' };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clampInt = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(n) || 0)));

/* ------------------------------------------------------------------ simplification */

function perpDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Ramer-Douglas-Peucker: the fewest points that keep every dropped point within `epsilon` of the line. Iterative. */
export function rdp(points, epsilon) {
  const n = points.length;
  if (n < 3 || !(epsilon > 0)) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let max = 0;
    let at = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDistance(points[i], points[s], points[e]);
      if (d > max) { max = d; at = i; }
    }
    if (at >= 0 && max > epsilon) { keep[at] = 1; stack.push([s, at], [at, e]); }
  }
  return points.filter((_, i) => keep[i]);
}

/** Round to whole logical pixels, drop repeats. */
function roundPoints(points) {
  const out = [];
  for (const p of points) {
    const x = Math.round(p[0]);
    const y = Math.round(p[1]);
    const last = out[out.length - 1];
    if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
  }
  return out;
}

/** A stroke with simplified points; shapes keep their two end points. A dot (one point) stays a dot. */
export function simplifyStroke(stroke, epsilon) {
  const pts = roundPoints(stroke.p);
  if (isShape(stroke.t)) return { ...stroke, p: pts.length >= 2 ? [pts[0], pts[pts.length - 1]] : pts };
  return { ...stroke, p: rdp(pts, epsilon) };
}

/* ------------------------------------------------------------------ encoding */

const zig = (n) => (n >= 0 ? n * 2 : -n * 2 - 1);
const unzig = (z) => (z % 2 ? -(z + 1) / 2 : z / 2);
const b36 = (n) => n.toString(36);

export function encodeStroke(s) {
  const nums = [];
  let px = 0;
  let py = 0;
  s.p.forEach((pt, i) => {
    const x = Math.round(pt[0]);
    const y = Math.round(pt[1]);
    nums.push(b36(zig(i === 0 ? x : x - px)), b36(zig(i === 0 ? y : y - py)));
    px = x; py = y;
  });
  return `${s.t}${b36(clampInt(s.c, 0, SKETCH_COLORS - 1))}${b36(clampInt(s.w, 1, 35 * 36 + 35))}:${nums.join(',')}`;
}

export function encodeStrokes(strokes) {
  return (Array.isArray(strokes) ? strokes : []).map(encodeStroke).join(';');
}

/** Parse an encoded string. Never throws: bad strokes are skipped and the counts are capped. */
export function decodeStrokes(text) {
  const out = [];
  if (typeof text !== 'string' || !text) return out;
  for (const part of text.split(';')) {
    if (out.length >= SKETCH_MAX_STROKES) break;
    const colon = part.indexOf(':');
    if (colon < 3) continue;
    const head = part.slice(0, colon);
    const t = head[0];
    if (!STROKE_TOOLS.includes(t)) continue;
    const c = parseInt(head[1], 36);
    const w = parseInt(head.slice(2), 36);
    if (!Number.isInteger(c) || !Number.isInteger(w) || w < 1) continue;
    const nums = part.slice(colon + 1).split(',').map((x) => parseInt(x, 36));
    if (nums.length < 2 || nums.length % 2 || nums.some((n) => !Number.isFinite(n) || n < 0)) continue;
    const p = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < nums.length && p.length < SKETCH_MAX_POINTS; i += 2) {
      x = i === 0 ? unzig(nums[0]) : x + unzig(nums[i]);
      y = i === 0 ? unzig(nums[1]) : y + unzig(nums[i + 1]);
      p.push([x, y]);
    }
    out.push({ t, c: Math.min(c, SKETCH_COLORS - 1), w, p });
  }
  return out;
}

/* ------------------------------------------------------------------ answers */

function cleanTexts(list) {
  return (Array.isArray(list) ? list : []).filter(isObj).slice(0, SKETCH_MAX_TEXTS).map((t) => ({
    x: clampInt(t.x, 0, 20000), y: clampInt(t.y, 0, 20000), s: String(t.s ?? '').replace(/\s+/g, ' ').trim().slice(0, SKETCH_TEXT_CHARS), c: clampInt(t.c, 0, SKETCH_COLORS - 1),
  })).filter((t) => t.s);
}

/** Read any stored answer into { w, h, strokes: [...], texts: [...], alt } or null when it is not a drawing. */
export function parseAnswer(a) {
  if (!isObj(a) || Number(a.v) !== SKETCH_VERSION) return null;
  return {
    w: clampInt(a.w || DEFAULT_SIZE.w, 100, 4000), h: clampInt(a.h || DEFAULT_SIZE.h, 100, 4000),
    strokes: decodeStrokes(a.strokes), texts: cleanTexts(a.texts), alt: typeof a.alt === 'string' ? a.alt.slice(0, SKETCH_ALT_CHARS) : '',
  };
}

export const answerHasContent = (a) => { const m = parseAnswer(a); return !!m && (m.strokes.length > 0 || m.texts.length > 0); };

// Curve simplification ladder (logical pixels). The first step is the everyday setting and is not reported to the student.
const EPSILONS = [0.75, 1.5, 3, 5, 8, 12, 20, 32];

/**
 * Build the stored answer from a drawing, within `maxChars`.
 * Returns { answer, smoothed, over }: `smoothed` is true when the curves had to be simplified beyond the everyday setting,
 * `over` is true when even the roughest setting does not fit (the caller should not accept the last change).
 */
export function buildAnswer({ w, h, strokes, texts, alt }, { maxChars = SKETCH_MAX_CHARS } = {}) {
  const base = { v: SKETCH_VERSION, w: clampInt(w || DEFAULT_SIZE.w, 100, 4000), h: clampInt(h || DEFAULT_SIZE.h, 100, 4000) };
  const tx = cleanTexts(texts);
  const altText = typeof alt === 'string' ? alt.trim().slice(0, SKETCH_ALT_CHARS) : '';
  let answer = null;
  for (let i = 0; i < EPSILONS.length; i++) {
    const simple = (Array.isArray(strokes) ? strokes : []).slice(0, SKETCH_MAX_STROKES).map((s) => simplifyStroke(s, EPSILONS[i]));
    answer = { ...base, strokes: encodeStrokes(simple), texts: tx, ...(altText ? { alt: altText } : {}) };
    if (JSON.stringify(answer).length <= maxChars) return { answer, smoothed: i > 0, over: false };
  }
  return { answer, smoothed: true, over: true };
}

/** Text for results, CSV and the PDF: what the drawing holds, plus the student's description and labels. */
export function describeAnswer(a) {
  const m = parseAnswer(a);
  if (!m || (!m.strokes.length && !m.texts.length)) return '';
  const n = m.strokes.length;
  const parts = [`Drawing with ${n} ${n === 1 ? 'stroke' : 'strokes'}`];
  if (m.texts.length) parts.push(`${m.texts.length} text ${m.texts.length === 1 ? 'label' : 'labels'}`);
  let out = parts.join(' and ');
  if (m.texts.length) out += `: ${m.texts.map((t) => `"${t.s}"`).join(', ')}`;
  if (m.alt) out += `. Description: ${m.alt}`;
  return out;
}

/* ------------------------------------------------------------------ editing helpers (hit testing) */

function segDistance(px, py, a, b) { return perpDistance([px, py], a, b); }

/** Distance from a point to a stroke's drawn outline. */
export function strokeDistance(s, x, y) {
  const p = s.p;
  if (!p.length) return Infinity;
  if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]);
  if (s.t === 'r') {
    const [a, b] = [p[0], p[p.length - 1]];
    const c = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]];
    return Math.min(...c.slice(1).map((q, i) => segDistance(x, y, c[i], q)));
  }
  if (s.t === 'e') {
    const [a, b] = [p[0], p[p.length - 1]];
    const cx = (a[0] + b[0]) / 2; const cy = (a[1] + b[1]) / 2;
    const rx = Math.abs(b[0] - a[0]) / 2; const ry = Math.abs(b[1] - a[1]) / 2;
    if (rx < 1 || ry < 1) return segDistance(x, y, a, b);
    const k = Math.hypot((x - cx) / rx, (y - cy) / ry);
    return Math.abs(k - 1) * Math.min(rx, ry);
  }
  let best = Infinity;
  for (let i = 1; i < p.length; i++) best = Math.min(best, segDistance(x, y, p[i - 1], p[i]));
  return best;
}

/** The topmost stroke within `radius` of (x, y): its index, or -1. */
export function strokeAt(strokes, x, y, radius) {
  for (let i = strokes.length - 1; i >= 0; i--) if (strokeDistance(strokes[i], x, y) <= radius + strokes[i].w / 4) return i;
  return -1;
}

/** The topmost text label near (x, y) (labels are about 18 px tall, 9 px per letter): its index, or -1. */
export function textAt(texts, x, y) {
  for (let i = texts.length - 1; i >= 0; i--) {
    const t = texts[i];
    if (x >= t.x - 4 && x <= t.x + t.s.length * 9 + 4 && y >= t.y - 20 && y <= t.y + 6) return i;
  }
  return -1;
}

/* ------------------------------------------------------------------ teacher annotation (stored in the per-question comments) */

// The backend keeps each comment to 2 000 characters, so an annotation is split over keys "<qid>::ink1", "<qid>::ink2", ...
// Old comments (plain text per question id) are untouched, and anything that reads comments by question id never sees these.
export const INK_MARK = '::ink';
export const INK_CHUNK = 1800;
export const INK_MAX_CHUNKS = 6;
export const isInkKey = (k) => typeof k === 'string' && k.includes(INK_MARK);

/** An annotation as a string (empty when it has no strokes or texts). Uses the same answer shape, in the same size as the drawing. */
export function encodeAnnotation({ w, h, strokes, texts }) {
  const cap = INK_CHUNK * INK_MAX_CHUNKS;
  for (const budget of [cap, 8000, 6000, 4000, 2500]) {
    const { answer } = buildAnswer({ w, h, strokes, texts }, { maxChars: budget });
    if (!answerHasContent(answer)) return '';
    // Spaces are escaped so no chunk can start or end with one (the backend trims each comment).
    const out = JSON.stringify(answer).replace(/ /g, '\\u0020');
    if (out.length <= cap) return out;
  }
  return '';
}

export function decodeAnnotation(text) {
  if (typeof text !== 'string' || !text) return null;
  try { return parseAnswer(JSON.parse(text)); } catch { return null; }
}

/** { "<qid>::ink1": chunk, ... } for an annotation string. */
export function annotationEntries(qid, text) {
  const out = {};
  const s = typeof text === 'string' ? text : '';
  for (let i = 0; i * INK_CHUNK < s.length && i < INK_MAX_CHUNKS; i++) out[`${qid}${INK_MARK}${i + 1}`] = s.slice(i * INK_CHUNK, (i + 1) * INK_CHUNK);
  return out;
}

/** The annotation string for a question from a comments map ('' when none). */
export function readAnnotation(comments, qid) {
  if (!isObj(comments)) return '';
  let s = '';
  for (let i = 1; i <= INK_MAX_CHUNKS; i++) {
    const part = comments[`${qid}${INK_MARK}${i}`];
    if (typeof part !== 'string') break;
    s += part;
  }
  return s;
}

/** A copy of the comments map with this question's annotation replaced (removed when the text is empty). */
export function withAnnotation(comments, qid, text) {
  const out = {};
  for (const [k, v] of Object.entries(isObj(comments) ? comments : {})) if (!k.startsWith(`${qid}${INK_MARK}`)) out[k] = v;
  return { ...out, ...annotationEntries(qid, text) };
}

/** Rubric criteria ticked -> points (rounded to 2 decimals). `rubric` = [{ points }], `ticked` = indexes. */
export function rubricTotal(rubric, ticked) {
  const set = new Set(ticked);
  return Math.round((Array.isArray(rubric) ? rubric : []).reduce((s, r, i) => s + (set.has(i) ? Number(r.points) || 0 : 0), 0) * 100) / 100;
}

/* ------------------------------------------------------------------ "Show your work" and the submission size */

export const WORK_SUFFIX = '__work';
/** Where the optional work drawing of a question lives in the answers: answers['<qid>__work']. */
export const workKey = (qid) => `${qid}${WORK_SUFFIX}`;
/** The question id behind a work key, or '' for any other key. */
export const workBase = (key) => (typeof key === 'string' && key.endsWith(WORK_SUFFIX) && key.length > WORK_SUFFIX.length ? key.slice(0, -WORK_SUFFIX.length) : '');
/** Question types that offer "Show your work" in the builder (the question's `showWork` flag does the rest). */
export const SHOW_WORK_TYPES = ['numeric', 'stoich', 'sigfigs', 'dimensional', 'molarmass', 'gaslaw', 'empirical', 'isotopemass', 'titration', 'estimate', 'density', 'percenterror', 'formula', 'balance', 'multipart'];

const looksLikeDrawing = (a) => isObj(a) && Number(a.v) === SKETCH_VERSION && typeof a.strokes === 'string';

/**
 * Keep a submission's drawings within the Sheets cell (the whole `responses` list is one cell of 50 000 characters): when the list is
 * longer than `limit`, every drawing in it (a sketch answer or a result's `work`) is simplified more, in steps, until it fits.
 * Mutates the results. Returns { smoothed, size }.
 */
export function fitDrawingsToBudget(results, limit = 46000) {
  const size = () => JSON.stringify(results).length;
  let total = size();
  if (!Array.isArray(results) || total <= limit) return { smoothed: false, size: total };
  const refs = [];
  for (const r of results) {
    if (!isObj(r)) continue;
    for (const k of ['givenAnswer', 'work']) if (looksLikeDrawing(r[k])) refs.push({ r, k });
  }
  let budget = SKETCH_MAX_CHARS;
  while (total > limit && budget > 1500 && refs.length) {
    budget = Math.floor(budget * 0.75);
    for (const { r, k } of refs) {
      const m = parseAnswer(r[k]);
      if (m) r[k] = buildAnswer(m, { maxChars: budget }).answer;
    }
    total = size();
  }
  return { smoothed: true, size: total };
}

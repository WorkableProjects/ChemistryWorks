// Comfort options (#94), pure logic: which comfort tools a student gets (test x accommodation), the reading settings that
// follow from the student's saved prefs, break-timer maths, per-question active time and highlight offsets. No DOM.

export const COMFORT_TOOLS = ['focus', 'reading', 'eliminator', 'highlighter', 'tts', 'breaks', 'explorer'];

export const TOOL_LABELS = {
  focus: 'Focus mode', reading: 'Reading options', eliminator: 'Answer eliminator', highlighter: 'Highlighter',
  tts: 'Read aloud', breaks: 'Breaks', explorer: 'Molecule and periodic table explorer',
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What a test does when its `tools` object does not mention a tool. Used by the builder switches too. */
export function testToolDefault(key, tools) {
  const t = isObj(tools) ? tools : {};
  if (key === 'tts') return t.tts === true || t.readAloud === true;
  if (t[key] === true) return true;
  if (t[key] === false) return false;
  switch (key) {
    case 'focus': case 'reading': return true;
    // explorer is opt-in per test, so existing tests keep their layout (no Reference pane appears on its own).
    case 'eliminator': return t.highlighter === true; // older tests: the highlighter bar also carried strike-out
    default: return false; // highlighter, breaks
  }
}

/**
 * Tools for one student. `acc` is the comfort part of the student's accommodation: { focus, reading, eliminator,
 * highlighter, tts, breaks, breakLimit, breakMinutes } (true turns a tool on). An accommodation wins over the test's
 * setting when it turns a tool on; it never turns one off.
 */
export function comfortToolsFor(test, acc = null) {
  const tools = test && isObj(test.tools) ? test.tools : {};
  const a = isObj(acc) ? acc : {};
  const out = {};
  for (const k of COMFORT_TOOLS) out[k] = a[k] === true || testToolDefault(k, tools);
  if (a.readAloud === true) out.tts = true;
  return out;
}

export const BREAK_DEFAULTS = { limit: 3, minutes: 5 };

/** { limit, minutes } for the student, from the accommodation (limits are clamped to something sensible). */
export function breakLimits(acc) {
  const a = isObj(acc) ? acc : {};
  const n = (v, d, lo, hi) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= lo ? Math.min(hi, x) : d; };
  return { limit: n(a.breakLimit, BREAK_DEFAULTS.limit, 1, 20), minutes: n(a.breakMinutes, BREAK_DEFAULTS.minutes, 1, 60) };
}

// ---------- reading settings (saved in the student's profile prefs) ----------
export const COMFORT_DEFAULTS = { letterSpacing: 0, lineSpacing: 0, formulaScale: 1, paperContrast: false, lineReader: false, focusMode: false, speechRate: 1 };
export const FORMULA_SCALES = [1, 1.25, 1.5, 2];
export const COMFORT_PREF_KEYS = Object.keys(COMFORT_DEFAULTS);

const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export function normalizeComfort(raw) {
  const r = isObj(raw) ? raw : {};
  const scale = Number(r.formulaScale);
  const rate = Number(r.speechRate);
  return {
    letterSpacing: clampInt(r.letterSpacing, 0, 5, 0), // steps of 0.02em
    lineSpacing: clampInt(r.lineSpacing, 0, 5, 0), // steps of 0.15 on line height
    formulaScale: FORMULA_SCALES.includes(scale) ? scale : 1,
    paperContrast: r.paperContrast === true,
    lineReader: r.lineReader === true,
    focusMode: r.focusMode === true,
    speechRate: Number.isFinite(rate) ? Math.min(1.5, Math.max(0.6, Math.round(rate * 10) / 10)) : 1,
  };
}

/** The settings that really apply: reading options only count when the student has the reading tool, and so on. */
export function effectiveComfort(prefs, tools) {
  const c = normalizeComfort(prefs);
  const t = tools || {};
  const reading = !!t.reading;
  return {
    letterSpacing: reading ? c.letterSpacing : 0,
    lineSpacing: reading ? c.lineSpacing : 0,
    formulaScale: reading ? c.formulaScale : 1,
    paperContrast: reading && c.paperContrast,
    lineReader: reading && c.lineReader,
    focusMode: !!t.focus && c.focusMode,
    speechRate: t.tts ? c.speechRate : 1,
  };
}

/** CSS custom properties for the runner element (empty string removes one). */
export function comfortVars(c) {
  return {
    '--cw-letter': c.letterSpacing ? `${(c.letterSpacing * 0.02).toFixed(2)}em` : '',
    '--cw-line': c.lineSpacing ? String(Math.round((1.5 + c.lineSpacing * 0.15) * 100) / 100) : '',
    '--cw-formula': c.formulaScale > 1 ? String(c.formulaScale) : '',
    // The ruled lines behind the question follow the line height (the test page uses --paper-line-h for both).
    '--paper-line-h': c.lineSpacing ? `${Math.round(36 + 3.6 * c.lineSpacing)}px` : '',
  };
}

// ---------- breaks ----------
// A break record lives in the attempt: { count, usedSec, pausedAt } (pausedAt is 0 when the clock runs).
export function normalizeBreaks(raw) {
  const r = isObj(raw) ? raw : {};
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  return { count: Math.floor(n(r.count)), usedSec: n(r.usedSec), pausedAt: n(r.pausedAt) };
}

export const breaksLeft = (b, limits) => Math.max(0, limits.limit - normalizeBreaks(b).count);

export function canStartBreak(b, limits) {
  const s = normalizeBreaks(b);
  return !s.pausedAt && s.count < limits.limit;
}

/** The time (ms) the test clock reads: frozen at the moment the break began. */
export const clockNow = (b, now) => normalizeBreaks(b).pausedAt || now;

export function startBreak(b, now) {
  const s = normalizeBreaks(b);
  return { ...s, count: s.count + 1, pausedAt: now };
}

/** Seconds of the current break that count (a break never runs past its maximum). */
export function breakElapsedSec(b, limits, now) {
  const s = normalizeBreaks(b);
  if (!s.pausedAt) return 0;
  return Math.min(limits.minutes * 60, Math.max(0, (now - s.pausedAt) / 1000));
}

export const breakRemainingSec = (b, limits, now) => Math.max(0, limits.minutes * 60 - breakElapsedSec(b, limits, now));

/** Ends the break: the test's start time moves forward by the break so the clock continues where it stopped. */
export function endBreak(b, startedAt, limits, now) {
  const s = normalizeBreaks(b);
  if (!s.pausedAt) return { breaks: s, startedAt };
  const sec = breakElapsedSec(s, limits, now);
  return { breaks: { count: s.count, usedSec: s.usedSec + sec, pausedAt: 0 }, startedAt: startedAt + sec * 1000 };
}

// ---------- time on each question ----------
/**
 * Adds active time per question. start(id) when a question is shown, pause() when the tab is hidden or a break begins,
 * resume() afterwards, snapshot() reads the totals in seconds (rounded to 0.1).
 */
export function createQuestionClock(initial = {}, clock = () => Date.now()) {
  const ms = {};
  for (const [k, v] of Object.entries(isObj(initial) ? initial : {})) if (Number.isFinite(Number(v)) && Number(v) >= 0) ms[k] = Number(v) * 1000;
  let current = null; let since = null;
  const flush = () => { if (current !== null && since !== null) { const t = clock(); ms[current] = (ms[current] || 0) + Math.max(0, t - since); since = t; } };
  return {
    start(id) { flush(); current = id == null ? null : String(id); since = current === null ? null : clock(); if (current !== null && !(current in ms)) ms[current] = 0; },
    pause() { flush(); since = null; },
    resume() { if (current !== null && since === null) since = clock(); },
    stop() { flush(); current = null; since = null; },
    snapshot() { flush(); return Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v / 100) / 10])); },
  };
}

// ---------- highlights ----------
/** Splits the character range [start, end) over text nodes of the given lengths -> [{ node, from, to }]. */
export function segmentsFor(lengths, start, end) {
  const out = [];
  let pos = 0;
  lengths.forEach((len, node) => {
    const a = Math.max(start, pos); const b = Math.min(end, pos + len);
    if (b > a) out.push({ node, from: a - pos, to: b - pos });
    pos += len;
  });
  return out;
}

/** Keeps well-formed, sorted, merged [start, end] pairs. */
export function cleanHighlights(list) {
  const items = (Array.isArray(list) ? list : []).filter((p) => Array.isArray(p) && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] > p[0])
    .map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const p of items) {
    const last = out[out.length - 1];
    if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]); else out.push(p);
  }
  return out;
}

// Drawing canvas for `sketch` questions, "Show your work" and the teacher's red annotation layer.
//   createSketchPad(opts)   the editable pad: toolbar + pointer-events canvas (mouse, touch, stylus) + keyboard drawing + undo/redo
//   sketchCanvas(...)       a read-only canvas of an answer (optionally with the teacher's annotation on top)
//   sketchImage(...)        the same as a PNG <img> (grading, PDF and export); `sketchReady()` resolves when every one has drawn
// The model (strokes, encoding, size budget) is js/lib/sketch-strokes.js. Colours come from the --sketch-* tokens in css/base.css.
import { h, openModal } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { safeImageUrl } from '../../lib/sections.js';
import {
  parseAnswer, buildAnswer, answerHasContent, strokeAt, textAt, isShape, TOOL_IDS, TOOL_LABELS, TOOL_CODES, DEFAULT_SIZE, SKETCH_COLORS, SKETCH_TEXT_CHARS, SKETCH_MAX_TEXTS,
} from '../../lib/sketch-strokes.js';

export const COLOR_NAMES = ['Black', 'Blue', 'Red', 'Green', 'Orange', 'Purple'];
const PEN_SIZES = [3, 5, 10];            // half pixels
const HIGHLIGHT_SIZES = [16, 28, 44];
const SIZE_NAMES = ['Thin', 'Medium', 'Thick'];
const ERASE_RADIUS = 9;
const GRID = 40;
const FONT = '18px system-ui, -apple-system, "Segoe UI", sans-serif';

/* ------------------------------------------------------------------ drawing */

/** The sketch colours as CSS values, read from the tokens (so they follow the theme file, never a literal in JS). */
export function readPalette(from = typeof document !== 'undefined' ? document.documentElement : null) {
  const cs = from && typeof getComputedStyle === 'function' ? getComputedStyle(from) : null;
  const tok = (name, fallback) => (cs && cs.getPropertyValue(name).trim()) || fallback;
  return {
    paper: tok('--sketch-paper', 'white'), grid: tok('--sketch-grid', 'lightgray'), axis: tok('--sketch-axis', 'dimgray'), note: tok('--sketch-note', 'red'),
    inks: Array.from({ length: SKETCH_COLORS }, (_, i) => tok(`--sketch-ink-${i}`, 'black')),
  };
}

const imageCache = new Map(); // url -> Promise<HTMLImageElement | null>
function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (!imageCache.has(url)) {
    imageCache.set(url, new Promise((resolve) => {
      const tryLoad = (cors) => {
        const img = new Image();
        if (cors) img.crossOrigin = 'anonymous';
        img.referrerPolicy = 'no-referrer';
        img.onload = () => resolve(img);
        img.onerror = () => (cors ? tryLoad(false) : resolve(null));
        img.src = url;
      };
      tryLoad(true);
    }));
  }
  return imageCache.get(url);
}

function arrowHead(ctx, a, b, size) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  ctx.beginPath();
  ctx.moveTo(b[0], b[1]);
  ctx.lineTo(b[0] - size * Math.cos(ang - 0.45), b[1] - size * Math.sin(ang - 0.45));
  ctx.moveTo(b[0], b[1]);
  ctx.lineTo(b[0] - size * Math.cos(ang + 0.45), b[1] - size * Math.sin(ang + 0.45));
  ctx.stroke();
}

function drawStroke(ctx, s, color) {
  const p = s.p;
  if (!p.length) return;
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = s.w / 2; ctx.lineJoin = 'round'; ctx.lineCap = s.t === 'h' ? 'butt' : 'round';
  if (s.t === 'h') ctx.globalAlpha = 0.35;
  if (p.length === 1) {
    ctx.beginPath(); ctx.arc(p[0][0], p[0][1], s.w / 4, 0, Math.PI * 2); ctx.fill();
  } else if (s.t === 'p' || s.t === 'h') {
    ctx.beginPath();
    ctx.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
    ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
    ctx.stroke();
  } else {
    const a = p[0]; const b = p[p.length - 1];
    if (s.t === 'l' || s.t === 'a') {
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      if (s.t === 'a') arrowHead(ctx, a, b, 10 + s.w / 2);
    } else if (s.t === 'r') {
      ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    } else if (s.t === 'e') {
      ctx.beginPath();
      ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.max(Math.abs(b[0] - a[0]) / 2, 0.5), Math.max(Math.abs(b[1] - a[1]) / 2, 0.5), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawText(ctx, t, color) {
  ctx.save(); ctx.fillStyle = color; ctx.font = FONT; ctx.textBaseline = 'alphabetic'; ctx.fillText(t.s, t.x, t.y); ctx.restore();
}

function drawBackground(ctx, w, h, palette, q, image) {
  ctx.fillStyle = palette.paper; ctx.fillRect(0, 0, w, h);
  const bg = q && q.background;
  if (bg === 'image' && image) {
    const k = Math.min(w / image.naturalWidth, h / image.naturalHeight);
    const iw = image.naturalWidth * k; const ih = image.naturalHeight * k;
    ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
  }
  if (bg === 'grid') {
    ctx.strokeStyle = palette.grid; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = GRID; x < w; x += GRID) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
    for (let y = GRID; y < h; y += GRID) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); }
    ctx.stroke();
  }
  if (bg === 'axes') {
    const ax = q.axes || {};
    const x0 = 70; const y0 = h - 56; const x1 = w - 30; const y1 = 30;
    ctx.strokeStyle = palette.grid; ctx.lineWidth = 1; ctx.beginPath();
    const nx = tickCount(ax.xMax); const ny = tickCount(ax.yMax);
    for (let i = 1; i <= nx; i++) { const x = x0 + ((x1 - x0) * i) / nx; ctx.moveTo(x + 0.5, y0); ctx.lineTo(x + 0.5, y1); }
    for (let i = 1; i <= ny; i++) { const y = y0 - ((y0 - y1) * i) / ny; ctx.moveTo(x0, y + 0.5); ctx.lineTo(x1, y + 0.5); }
    ctx.stroke();
    ctx.strokeStyle = palette.axis; ctx.fillStyle = palette.axis; ctx.lineWidth = 2; ctx.font = '13px system-ui, sans-serif';
    ctx.beginPath(); ctx.moveTo(x0, y1); ctx.lineTo(x0, y0); ctx.lineTo(x1, y0); ctx.stroke();
    ctx.textAlign = 'center';
    for (let i = 0; i <= nx; i++) ctx.fillText(tickLabel(ax.xMax, i, nx), x0 + ((x1 - x0) * i) / nx, y0 + 18);
    ctx.textAlign = 'right';
    for (let i = 0; i <= ny; i++) ctx.fillText(tickLabel(ax.yMax, i, ny), x0 - 8, y0 - ((y0 - y1) * i) / ny + 4);
    ctx.textAlign = 'center'; ctx.font = '14px system-ui, sans-serif';
    ctx.fillText(String(ax.xLabel || 'x'), (x0 + x1) / 2, h - 12);
    ctx.save(); ctx.translate(18, (y0 + y1) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(String(ax.yLabel || 'y'), 0, 0); ctx.restore();
  }
}
const tickCount = (max) => { const m = Number(max); return Number.isInteger(m) && m >= 1 && m <= 10 ? m : 5; };
const tickLabel = (max, i, n) => String(Math.round(((Number(max) || 10) * i * 100) / n) / 100);

/**
 * Draw a whole drawing onto a 2D context sized w x h (logical units).
 * model { strokes, texts }, base (optional, drawn first in its own colours), annotation (optional, drawn last in the note colour).
 */
export function paintSketch(ctx, { w, h, q, palette, image, base, model, annotation, ghost, modelColor }) {
  drawBackground(ctx, w, h, palette, q, image);
  const paint = (m, color) => {
    if (!m) return;
    for (const s of m.strokes) drawStroke(ctx, s, color || palette.inks[s.c] || palette.inks[0]);
    for (const t of m.texts) drawText(ctx, t, color || palette.inks[t.c] || palette.inks[0]);
  };
  paint(base);
  paint(model, modelColor || (base ? palette.note : null));
  paint(annotation, palette.note);
  if (ghost) drawStroke(ctx, ghost.stroke, ghost.color);
}

function sizeOf(q, model) { return { w: (model && model.w) || DEFAULT_SIZE.w, h: (model && model.h) || DEFAULT_SIZE.h }; }

function fitCanvas(canvas, w, h) {
  const ratio = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

const backgroundUrl = (q) => (q && q.background === 'image' && q.backgroundImage ? safeImageUrl(q.backgroundImage.url) : '');

/** Read-only canvas of a stored answer. `annotation` is a decoded annotation model (red layer) or null. */
export function sketchCanvas(answer, q, { annotation = null, label = 'Drawing', className = '' } = {}) {
  ensureCss('qt-sketch');
  const m = parseAnswer(answer) || { ...DEFAULT_SIZE, strokes: [], texts: [], alt: '' };
  const { w, h: hh } = sizeOf(q, m);
  const canvas = h('canvas', { class: ['sk__view', className].filter(Boolean).join(' '), role: 'img', 'aria-label': describe(label, m, annotation), style: `aspect-ratio:${w}/${hh}`, dataset: { testid: 'sketch-view' } });
  const ctx = fitCanvas(canvas, w, hh);
  const palette = readPalette();
  const draw = (image) => paintSketch(ctx, { w, h: hh, q, palette, image, model: m, annotation });
  draw(null);
  const url = backgroundUrl(q);
  if (url) loadImage(url).then((img) => { if (img) draw(img); });
  return canvas;
}

function describe(label, m, annotation) {
  const bits = [`${label}: ${m.strokes.length} ${m.strokes.length === 1 ? 'stroke' : 'strokes'}`];
  if (m.texts.length) bits.push(`text ${m.texts.map((t) => `"${t.s}"`).join(', ')}`);
  if (m.alt) bits.push(m.alt);
  if (annotation && (annotation.strokes.length || annotation.texts.length)) bits.push('with teacher marks');
  return bits.join('. ');
}

const pending = new Set();
/** Resolves when every sketchImage() requested so far has finished drawing (print waits for this). */
export const sketchReady = () => Promise.all([...pending]).then(() => undefined);

/** A PNG <img> of an answer, drawn off screen. Used where a canvas will not print or export (PDF, grading list). */
export function sketchImage(answer, q, { annotation = null, label = 'Drawing', className = '', maxWidth = 0 } = {}) {
  const m = parseAnswer(answer) || { ...DEFAULT_SIZE, strokes: [], texts: [], alt: '' };
  const { w, h: hh } = sizeOf(q, m);
  const img = h('img', { class: ['sk__img', className].filter(Boolean).join(' '), alt: describe(label, m, annotation), decoding: 'async', dataset: { testid: 'sketch-image' } });
  if (maxWidth) img.style.maxWidth = `${maxWidth}px`;
  img.style.aspectRatio = `${w}/${hh}`;
  const palette = readPalette();
  const render = (image) => {
    const canvas = document.createElement('canvas');
    const ctx = fitCanvas(canvas, w, hh);
    paintSketch(ctx, { w, h: hh, q, palette, image, model: m, annotation });
    return canvas.toDataURL('image/png');
  };
  const url = backgroundUrl(q);
  if (!url) { img.src = render(null); return img; }
  const job = loadImage(url).then((image) => {
    try { img.src = render(image); } catch { img.src = render(null); } // a picture without CORS taints the canvas: draw without it
  }).catch(() => {});
  pending.add(job);
  job.finally(() => pending.delete(job));
  return img;
}

/* ------------------------------------------------------------------ the editable pad */

/**
 * Options: { q (background, axes, backgroundImage, tools), width, height, initial (stored answer or annotation model), onChange(answer | null, info),
 *            label, base (decoded answer drawn underneath, not editable: the teacher's annotation mode), note (true = one red colour),
 *            compact, withAlt (show the "Describe your drawing" field), uid }
 * Returns { el, set(answer), getAnswer(), focus(), destroy() }. onChange gets the answer object (null while the drawing is empty).
 */
export function createSketchPad(opts = {}) {
  ensureCss('qt-sketch');
  const q = opts.q || {};
  const base = opts.base || null;
  const note = !!opts.note;
  const w = Number(opts.width) || (base && base.w) || DEFAULT_SIZE.w;
  const hh = Number(opts.height) || (base && base.h) || DEFAULT_SIZE.h;
  const uid = opts.uid || Math.random().toString(36).slice(2, 8);
  const toolIds = TOOL_IDS.filter((t) => (note ? t !== 'highlighter' : !Array.isArray(q.tools) || !q.tools.length || q.tools.includes(t)));
  const palette = readPalette();

  const init = parseAnswer(opts.initial);
  let strokes = init ? init.strokes.slice() : [];
  let texts = init ? init.texts.slice() : [];
  let alt = init ? init.alt : '';
  let image = null;
  const undo = []; const redo = [];
  let tool = toolIds.includes('pen') ? 'pen' : toolIds[0];
  let color = 0; let sizeIdx = 1;
  let drawing = null;   // { stroke } in progress (pointer or keyboard)
  let hover = null;     // keyboard cursor { x, y } while the canvas has focus
  let erased = false;
  let destroyed = false;

  const canvas = h('canvas', {
    class: 'sk__canvas', tabindex: '0', style: `aspect-ratio:${w}/${hh}`, 'aria-label': opts.label || 'Drawing area', 'aria-describedby': `sk-help-${uid}`, dataset: { testid: 'sketch-canvas' },
  });
  const ctx = fitCanvas(canvas, w, hh);
  const status = h('p', { class: 'sk__status', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sketch-status' } });
  const textInput = h('input', { class: 'input sk__text', type: 'text', maxlength: String(SKETCH_TEXT_CHARS), 'aria-label': 'Text label', hidden: true, dataset: { testid: 'sketch-text-input' } });
  const stage = h('div', { class: 'sk__stage' }, canvas, textInput);
  const tbtn = new Map();

  const modelNow = () => ({ strokes, texts });
  function render() {
    paintSketch(ctx, { w, h: hh, q, palette, image, base: base ? { strokes: base.strokes, texts: base.texts } : null, model: modelNow(), modelColor: note ? palette.note : null, ghost: drawing && { stroke: drawing.stroke, color: strokeColor(drawing.stroke) } });
    if (hover && document.activeElement === canvas) {
      ctx.save(); ctx.strokeStyle = palette.note; ctx.lineWidth = 1.5; ctx.beginPath();
      ctx.moveTo(hover.x - 9, hover.y); ctx.lineTo(hover.x + 9, hover.y); ctx.moveTo(hover.x, hover.y - 9); ctx.lineTo(hover.x, hover.y + 9); ctx.stroke(); ctx.restore();
    }
  }
  const strokeColor = (s) => (note ? palette.note : palette.inks[s.c] || palette.inks[0]);
  const url = backgroundUrl(q);
  if (url) loadImage(url).then((img) => { image = img; if (!destroyed) render(); });

  /* ---- model changes, with undo / redo and the size budget */
  const snapshot = () => ({ strokes, texts });
  function emit(source) {
    const { answer, smoothed, over } = buildAnswer({ w, h: hh, strokes, texts, alt }, { maxChars: opts.maxChars });
    if (over) {
      const prev = undo.pop();
      if (prev) { strokes = prev.strokes; texts = prev.texts; }
      say('This drawing is too detailed to save. The last change was undone. Clear some of the drawing, or draw less detail.', true);
      render(); refreshButtons();
      return;
    }
    say(smoothed ? 'Drawing is very detailed: some detail was smoothed' : '', false);
    render(); refreshButtons();
    if (typeof opts.onChange === 'function') opts.onChange(strokes.length || texts.length ? answer : null, { smoothed, source });
  }
  function change(nextStrokes, nextTexts) {
    undo.push(snapshot()); if (undo.length > 100) undo.shift();
    redo.length = 0;
    strokes = nextStrokes; texts = nextTexts;
    emit('edit');
  }
  const doUndo = () => { const s = undo.pop(); if (!s) return; redo.push(snapshot()); strokes = s.strokes; texts = s.texts; emit('undo'); };
  const doRedo = () => { const s = redo.pop(); if (!s) return; undo.push(snapshot()); strokes = s.strokes; texts = s.texts; emit('redo'); };
  function say(msg, warn) { status.textContent = msg; status.classList.toggle('is-warn', !!warn); }

  /* ---- pointer drawing */
  const toPoint = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.min(w, Math.max(0, ((e.clientX - r.left) * w) / (r.width || w))), Math.min(hh, Math.max(0, ((e.clientY - r.top) * hh) / (r.height || hh)))];
  };
  const widthFor = (t) => (t === 'h' ? HIGHLIGHT_SIZES[sizeIdx] : PEN_SIZES[sizeIdx]);
  function begin(pt, pressure) {
    const code = TOOL_CODES[tool];
    drawing = { stroke: { t: code, c: color, w: widthFor(code), p: [pt] }, pressureSum: pressure, pressureN: pressure ? 1 : 0 };
    render();
  }
  function extend(pt, pressure) {
    if (!drawing) return;
    const s = drawing.stroke;
    if (isShape(s.t)) { s.p = [s.p[0], pt]; } else {
      const last = s.p[s.p.length - 1];
      if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 1.2) return;
      s.p.push(pt);
    }
    if (pressure) { drawing.pressureSum += pressure; drawing.pressureN++; }
  }
  function finish() {
    if (!drawing) return;
    const { stroke, pressureSum, pressureN } = drawing;
    drawing = null;
    if (isShape(stroke.t) && stroke.p.length < 2) { render(); return; }
    if (isShape(stroke.t) && Math.hypot(stroke.p[1][0] - stroke.p[0][0], stroke.p[1][1] - stroke.p[0][1]) < 3) { render(); return; }
    if (stroke.t === 'p' && pressureN) stroke.w = Math.max(2, Math.round(stroke.w * (0.5 + pressureSum / pressureN)));
    change([...strokes, { ...stroke, p: stroke.p.map((p) => [Math.round(p[0]), Math.round(p[1])]) }], texts);
  }
  function eraseAt(pt) {
    const i = strokeAt(strokes, pt[0], pt[1], ERASE_RADIUS);
    if (i >= 0) { strokes = strokes.filter((_, k) => k !== i); erased = true; render(); return true; }
    const j = textAt(texts, pt[0], pt[1]);
    if (j >= 0) { texts = texts.filter((_, k) => k !== j); erased = true; render(); return true; }
    return false;
  }
  let eraseBase = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    const pt = toPoint(e);
    const pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0;
    if (tool === 'text') { textPending = pt; return; } // the label box opens on release, after the browser has settled focus
    if (tool === 'eraser') { eraseBase = snapshot(); erased = false; eraseAt(pt); drawing = { eraser: true, stroke: { t: 'p', c: 0, w: 1, p: [] } }; return; }
    begin(pt, pressure);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const list = events.length ? events : [e];
    for (const ev of list) {
      const pt = toPoint(ev);
      if (drawing.eraser) eraseAt(pt); else extend(pt, ev.pointerType === 'pen' && ev.pressure > 0 ? ev.pressure : 0);
    }
    if (!drawing.eraser) render();
  });
  let textPending = null;
  const up = () => {
    if (textPending) { const pt = textPending; textPending = null; openText(pt); return; }
    if (!drawing) return;
    if (drawing.eraser) {
      drawing = null;
      if (erased && eraseBase) { const after = snapshot(); strokes = eraseBase.strokes; texts = eraseBase.texts; change(after.strokes, after.texts); }
      eraseBase = null; erased = false;
      return;
    }
    finish();
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', () => { drawing = null; eraseBase = null; render(); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ---- text labels */
  let textAtPt = null;
  function openText(pt) {
    if (texts.length >= SKETCH_MAX_TEXTS) { say(`You can add up to ${SKETCH_MAX_TEXTS} text labels.`, true); return; }
    textAtPt = pt;
    const r = canvas.getBoundingClientRect();
    const k = r.width / w;
    textInput.hidden = false; textInput.value = '';
    textInput.style.left = `${(pt[0] * k) - 2}px`; textInput.style.top = `${(pt[1] * k) - 22 * k}px`;
    textInput.style.fontSize = `${Math.max(14, 18 * k)}px`;
    textInput.focus();
  }
  function closeText(commit) {
    if (textInput.hidden) return;
    const s = textInput.value.replace(/\s+/g, ' ').trim();
    const pt = textAtPt;
    textInput.hidden = true; textAtPt = null;
    if (commit && s && pt) change(strokes, [...texts, { x: Math.round(pt[0]), y: Math.round(pt[1]), s: s.slice(0, SKETCH_TEXT_CHARS), c: color }]);
    canvas.focus({ preventScroll: true });
  }
  textInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); closeText(true); } else if (e.key === 'Escape') { e.preventDefault(); closeText(false); }
  });
  textInput.addEventListener('blur', () => closeText(true));

  /* ---- keyboard drawing: arrows move a cross-hair, Space starts and ends a stroke or shape, Enter places text */
  const cursor = () => { if (!hover) hover = { x: Math.round(w / 2), y: Math.round(hh / 2) }; return hover; };
  canvas.addEventListener('focus', () => { cursor(); render(); });
  canvas.addEventListener('blur', () => { hover = null; drawing = null; render(); });
  canvas.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = e.shiftKey ? 40 : 10;
    const c = cursor();
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (move) {
      e.preventDefault();
      c.x = Math.min(w, Math.max(0, c.x + move[0])); c.y = Math.min(hh, Math.max(0, c.y + move[1]));
      if (drawing && !drawing.eraser) extend([c.x, c.y], 0);
      render();
      return;
    }
    if (e.key === 'Escape') { if (drawing) { e.preventDefault(); drawing = null; render(); say('Cancelled', false); } return; }
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    const pt = [c.x, c.y];
    if (tool === 'text') { openText(pt); return; }
    if (tool === 'eraser') { const before = snapshot(); erased = false; eraseAt(pt); if (erased) { const after = snapshot(); strokes = before.strokes; texts = before.texts; change(after.strokes, after.texts); erased = false; } else say('Nothing to erase here', false); return; }
    if (drawing) { if (isShape(drawing.stroke.t)) drawing.stroke.p = [drawing.stroke.p[0], pt]; finish(); say('Done', false); } else { begin(pt, 0); if (!isShape(TOOL_CODES[tool])) drawing.stroke.p.push(pt); say(isShape(TOOL_CODES[tool]) ? 'Start point set. Move, then press Space again.' : 'Drawing. Move with the arrow keys, press Space to stop.', false); }
  });

  /* ---- toolbar */
  function pickTool(id) {
    closeText(true);
    if (drawing) { drawing = null; }
    tool = id; refreshButtons(); render();
  }
  function refreshButtons() {
    for (const [id, b] of tbtn) {
      if (id.startsWith('tool:')) b.setAttribute('aria-pressed', String(id === `tool:${tool}`));
      else if (id.startsWith('color:')) b.setAttribute('aria-pressed', String(id === `color:${color}`));
      else if (id.startsWith('size:')) b.setAttribute('aria-pressed', String(id === `size:${sizeIdx}`));
    }
    tbtn.get('undo').setAttribute('aria-disabled', String(!undo.length));
    tbtn.get('redo').setAttribute('aria-disabled', String(!redo.length));
    tbtn.get('clear').setAttribute('aria-disabled', String(!strokes.length && !texts.length));
    for (const [id, b] of tbtn) if (id.startsWith('size:')) b.hidden = tool === 'text' || tool === 'eraser';
  }
  const btn = (key, label, onClick, extra = {}) => {
    const b = h('button', { type: 'button', class: 'btn btn--ghost btn--sm sk__btn', tabindex: '-1', dataset: { testid: `sketch-${key.replace(':', '-')}` }, ...extra, on: { click: onClick } }, label);
    tbtn.set(key, b);
    return b;
  };
  const toolButtons = toolIds.map((id) => btn(`tool:${id}`, TOOL_LABELS[id], () => pickTool(id), { 'aria-pressed': 'false', title: TOOL_LABELS[id] }));
  const colorButtons = note ? [] : Array.from({ length: SKETCH_COLORS }, (_, i) => {
    const b = btn(`color:${i}`, h('span', { class: 'sk__swatch', style: `background:${palette.inks[i]}`, 'aria-hidden': 'true' }), () => { color = i; refreshButtons(); }, { 'aria-label': `${COLOR_NAMES[i]} colour`, 'aria-pressed': 'false', title: COLOR_NAMES[i] });
    b.classList.add('sk__btn--swatch');
    return b;
  });
  const sizeButtons = SIZE_NAMES.map((n, i) => btn(`size:${i}`, n, () => { sizeIdx = i; refreshButtons(); }, { 'aria-label': `${n} line`, 'aria-pressed': 'false' }));
  const undoBtn = btn('undo', 'Undo', () => doUndo(), { 'aria-keyshortcuts': 'Control+Z' });
  const redoBtn = btn('redo', 'Redo', () => doRedo(), { 'aria-keyshortcuts': 'Control+Shift+Z' });
  const clearBtn = btn('clear', 'Clear', () => {
    if (!strokes.length && !texts.length) return;
    openModal({
      title: 'Clear the drawing?', testid: 'sketch-clear-modal', body: note ? 'This removes all of your marks. You can undo it.' : 'This removes everything you drew. You can undo it.',
      actions: [{ label: 'Keep drawing', variant: 'ghost' }, { label: 'Clear', variant: 'primary', testid: 'sketch-clear-confirm', onClick: (close) => { change([], []); close(); } }],
    });
  });
  const bar = h('div', { class: 'sk__bar', role: 'toolbar', 'aria-label': 'Drawing tools', 'aria-orientation': 'horizontal', dataset: { testid: 'sketch-toolbar' } },
    h('div', { class: 'sk__group', role: 'group', 'aria-label': 'Tool' }, toolButtons),
    colorButtons.length ? h('div', { class: 'sk__group', role: 'group', 'aria-label': 'Colour' }, colorButtons) : null,
    h('div', { class: 'sk__group', role: 'group', 'aria-label': 'Line width' }, sizeButtons),
    h('div', { class: 'sk__group', role: 'group', 'aria-label': 'History' }, undoBtn, redoBtn, clearBtn));
  // Roving tab stop: one Tab stop for the whole toolbar, arrow keys move between buttons.
  const allBtns = () => [...bar.querySelectorAll('button')].filter((b) => !b.hidden);
  let rove = tbtn.get(`tool:${tool}`) || allBtns()[0];
  const setRove = (b) => { for (const x of bar.querySelectorAll('button')) x.tabIndex = -1; b.tabIndex = 0; rove = b; };
  bar.addEventListener('focusin', (e) => { if (e.target instanceof HTMLButtonElement) setRove(e.target); });
  bar.addEventListener('keydown', (e) => {
    const list = allBtns();
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? list[(i + 1) % list.length] : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? list[(i - 1 + list.length) % list.length]
      : e.key === 'Home' ? list[0] : e.key === 'End' ? list[list.length - 1] : null;
    if (to) { e.preventDefault(); to.focus(); }
  });
  setRove(rove);

  const help = h('p', { class: 'sk__help field__hint', id: `sk-help-${uid}` },
    'Draw with a mouse, finger or stylus. With the keyboard: press Tab to the drawing area, use the arrow keys to move the cross-hair (Shift for bigger steps), Space to start and finish a line or shape, Enter to place text. Ctrl+Z undoes.');
  const altInput = opts.withAlt === false ? null : h('textarea', {
    class: 'textarea sk__alt', rows: 2, maxlength: '600', placeholder: 'Describe your drawing (optional)', 'aria-label': 'Describe your drawing (optional)', dataset: { testid: 'sketch-alt' },
    on: { input: () => { alt = altInput.value; emit('alt'); } },
  });
  if (altInput) altInput.value = alt;

  const el = h('div', { class: ['sk', opts.compact && 'sk--compact', note && 'sk--note'], dataset: { testid: opts.testid || 'sketch-pad' } }, bar, stage, status, help, altInput);
  el.addEventListener('keydown', (e) => {
    if (e.target === textInput || e.target === altInput) { e.stopPropagation(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) doRedo(); else doUndo();
    }
    e.stopPropagation(); // the runner's own shortcuts (arrows, letters) must not fire while drawing
  });

  refreshButtons();
  render();
  return {
    el,
    getAnswer: () => (strokes.length || texts.length ? buildAnswer({ w, h: hh, strokes, texts, alt }).answer : null),
    /** Replace the drawing from outside (a restored answer). Ignored while the student is mid-stroke. */
    set(answer) {
      if (drawing) return;
      const m = parseAnswer(answer);
      const same = (m ? m.strokes.length : 0) === strokes.length && (m ? m.texts.length : 0) === texts.length;
      if (same && (!m || m.alt === alt)) return;
      strokes = m ? m.strokes : []; texts = m ? m.texts : []; alt = m ? m.alt : '';
      if (altInput && document.activeElement !== altInput) altInput.value = alt;
      undo.length = 0; redo.length = 0;
      render(); refreshButtons();
    },
    focus: () => canvas.focus(),
    destroy() { destroyed = true; },
  };
}

export { answerHasContent };

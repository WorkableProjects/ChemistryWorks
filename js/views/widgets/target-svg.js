// A dart-board target as inline SVG for the `precision` question. Hits are [x, y] with the bullseye at [0, 0],
// radius 1 at the outer ring, y growing upwards. Colors come from css/qt-precision.css.
import { describeHits } from '../../lib/qtypes/precision.js';
import { ensureCss } from '../../lib/css-loader.js';

const NS = 'http://www.w3.org/2000/svg';
const EDGE = 1.15; // the picture shows a little more than the target
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const k of kids.flat()) if (k) el.append(k);
  return el;
}

/** Target coordinates [x, y] of a pointer position over the svg (clientX / clientY). */
export function pointerToTarget(svg, clientX, clientY) {
  const r = svg.getBoundingClientRect();
  if (!r.width || !r.height) return [0, 0];
  return [((clientX - r.left) / r.width) * 2 * EDGE - EDGE, -(((clientY - r.top) / r.height) * 2 * EDGE - EDGE)];
}

/**
 * The target with hits. opts: { label (text alternative; default describes each hit), cursor: [x, y] (a marker for keyboard use),
 * numbered: true (number the hits), testid }.
 */
export function targetSvg(hits, { label, cursor = null, numbered = false, testid = 'precision-target' } = {}) {
  ensureCss('qt-precision');
  const pts = (Array.isArray(hits) ? hits : []).filter((p) => Array.isArray(p));
  const rings = [1, 0.8, 0.6, 0.4, 0.2].map((r, i) => s('circle', { class: `qp-ring qp-ring--${i % 2 ? 'b' : 'a'}`, cx: 0, cy: 0, r }));
  const kids = [
    ...rings,
    s('line', { class: 'qp-axis', x1: -1, x2: 1, y1: 0, y2: 0 }),
    s('line', { class: 'qp-axis', x1: 0, x2: 0, y1: -1, y2: 1 }),
    ...pts.map((p, i) => s('g', { class: 'qp-hit', transform: `translate(${p[0]} ${-p[1]})` },
      s('circle', { r: 0.055 }),
      numbered ? (() => { const t = s('text', { x: 9, y: -7, class: 'qp-hit__n', transform: 'scale(0.01)' }); t.textContent = String(i + 1); return t; })() : null)),
  ];
  if (cursor) kids.push(s('g', { class: 'qp-cursor', transform: `translate(${cursor[0]} ${-cursor[1]})` },
    s('circle', { r: 0.09 }), s('line', { x1: -0.15, x2: 0.15, y1: 0, y2: 0 }), s('line', { x1: 0, x2: 0, y1: -0.15, y2: 0.15 })));
  return s('svg', { class: 'qp-target', viewBox: `${-EDGE} ${-EDGE} ${2 * EDGE} ${2 * EDGE}`, role: 'img', 'aria-label': label || `Dart-board target. ${describeHits(pts)}`, focusable: 'false', 'data-testid': testid }, kids);
}

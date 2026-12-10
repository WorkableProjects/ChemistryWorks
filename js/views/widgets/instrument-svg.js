// Draws a measuring instrument as inline SVG from numbers: { instrument, value, min, max, smallest, unit }.
// Used by the `instrument` and `density` questions and by the builder previews. Colors come from css/qt-instrument.css.
//   instrumentSvg(spec, { object })   the drawing (role="img" with a text alternative that does not give the reading)
//   instrumentStage(spec, opts)       the drawing inside a button that opens a zoomed view, plus a "Zoom" label
import { h, openModal, icon } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { scaleTicks, windowRange, beamRiders, altText, isDigital, KINDS } from '../../lib/qtypes/instrument.js';
import { decimalsOfNumber, fixed } from '../../lib/qtypes/measure.js';

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(typeof k === 'string' ? document.createTextNode(k) : k);
  return el;
}
const minus = (v) => String(v).replace('-', '−');
const num = (v, d) => Number(Number(v).toFixed(d));

function vertical(sp, kind, { object }) {
  const top = 34;
  const bottom = 310;
  const win = windowRange(sp);
  const span = win.hi - win.lo;
  const down = kind === 'buret';
  const yOf = (v) => (down ? top + ((v - win.lo) / span) * (bottom - top) : bottom - ((v - win.lo) / span) * (bottom - top));
  const yv = Math.max(top, Math.min(bottom, yOf(sp.value)));
  const thermo = kind === 'thermometer';
  const tubeX = thermo ? 96 : kind === 'buret' ? 90 : 80;
  const tubeW = thermo ? 16 : kind === 'buret' ? 22 : 60;
  const tubeTop = top - 10;
  const tubeBottom = bottom + 6;
  const kids = [];
  const d = Math.max(decimalsOfNumber(sp.smallest), decimalsOfNumber(sp.min));
  // Glass.
  if (kind === 'cylinder') kids.push(s('path', { class: 'qi-glass', d: `M${tubeX - 10},${tubeBottom + 20} h${tubeW + 20} v-8 h-10 V${tubeTop} h-${tubeW} V${tubeBottom + 12} h-10 Z` }));
  else if (thermo) kids.push(s('rect', { class: 'qi-glass', x: tubeX, y: tubeTop, width: tubeW, height: tubeBottom - tubeTop + 4, rx: tubeW / 2 }), s('circle', { class: 'qi-glass', cx: tubeX + tubeW / 2, cy: tubeBottom + 16, r: 16 }));
  else kids.push(s('rect', { class: 'qi-glass', x: tubeX, y: tubeTop, width: tubeW, height: tubeBottom - tubeTop + 2 }), s('rect', { class: 'qi-stopcock', x: tubeX - 8, y: tubeBottom + 2, width: tubeW + 16, height: 10, rx: 3 }), s('path', { class: 'qi-glass', d: `M${tubeX + 5},${tubeBottom + 12} h${tubeW - 10} l-3,22 h-${tubeW - 16} Z` }));
  // Liquid.
  if (thermo) {
    kids.push(s('circle', { class: 'qi-thermo', cx: tubeX + tubeW / 2, cy: tubeBottom + 16, r: 12 }),
      s('rect', { class: 'qi-thermo', x: tubeX + tubeW / 2 - 3, y: yv, width: 6, height: tubeBottom + 16 - yv }));
  } else {
    const x0 = tubeX + 1;
    const x1 = tubeX + tubeW - 1;
    const dip = kind === 'cylinder' ? 4 : 3;
    kids.push(s('path', { class: 'qi-liquid', d: `M${x0},${yv - dip} Q${(x0 + x1) / 2},${yv + dip} ${x1},${yv - dip} V${tubeBottom} H${x0} Z` }));
    if (object) kids.push(s('circle', { class: 'qi-object', cx: tubeX + tubeW / 2, cy: tubeBottom - 16, r: 14 }));
  }
  // Scale.
  const right = thermo;
  for (const t of scaleTicks(sp.min, sp.max, sp.smallest)) {
    if (t.v < win.lo - 1e-9 || t.v > win.hi + 1e-9) continue;
    const y = yOf(t.v);
    const len = t.major ? 22 : t.mid ? 16 : 10;
    const xa = right ? tubeX + tubeW : tubeX;
    kids.push(s('line', { class: t.major ? 'qi-tick qi-tick--major' : 'qi-tick', x1: xa, x2: right ? xa + len : xa - len, y1: y, y2: y }));
    if (t.major) kids.push(s('text', { class: 'qi-label', x: right ? xa + len + 4 : xa - len - 4, y: y + 4, 'text-anchor': right ? 'start' : 'end' }, minus(fixed(t.v, d))));
  }
  return { w: 230, h: 372, kids };
}

function ruler(sp) {
  const win = windowRange(sp, 150);
  const span = win.hi - win.lo;
  const xOf = (v) => 30 + ((v - win.lo) / span) * 640;
  const d = Math.max(decimalsOfNumber(sp.smallest), decimalsOfNumber(sp.min));
  const kids = [s('rect', { class: 'qi-ruler', x: 20, y: 92, width: 660, height: 58, rx: 4 })];
  const x0 = Math.max(20, xOf(sp.min));
  const xv = Math.max(30, Math.min(670, xOf(sp.value)));
  kids.push(s('rect', { class: 'qi-object', x: x0, y: 38, width: Math.max(2, xv - x0), height: 42, rx: 5 }),
    s('line', { class: 'qi-guide', x1: xv, x2: xv, y1: 80, y2: 92 }));
  for (const t of scaleTicks(sp.min, sp.max, sp.smallest)) {
    if (t.v < win.lo - 1e-9 || t.v > win.hi + 1e-9) continue;
    const x = xOf(t.v);
    const len = t.major ? 28 : t.mid ? 20 : 12;
    kids.push(s('line', { class: t.major ? 'qi-tick qi-tick--major' : 'qi-tick', x1: x, x2: x, y1: 92, y2: 92 + len }));
    if (t.major) kids.push(s('text', { class: 'qi-label', x, y: 92 + len + 16, 'text-anchor': 'middle' }, minus(fixed(t.v, d))));
  }
  if (sp.unit) kids.push(s('text', { class: 'qi-label qi-label--unit', x: 676, y: 32, 'text-anchor': 'end' }, sp.unit));
  return { w: 700, h: 170, kids };
}

function beam(sp) {
  const riders = beamRiders(sp.value);
  const beams = [
    { r: 500, step: 100, sub: 100, value: riders.hundreds, label: '0 to 500 g, notches of 100 g' },
    { r: 100, step: 10, sub: 10, value: riders.tens, label: '0 to 100 g, notches of 10 g' },
    { r: 10, step: 1, sub: 0.1, value: riders.ones, label: '0 to 10 g, divisions of 0.1 g' },
  ];
  const kids = [];
  beams.forEach((b, i) => {
    const y = 58 + i * 98;
    const xOf = (v) => 60 + (v / b.r) * 580;
    kids.push(s('text', { class: 'qi-label qi-label--small', x: 60, y: y - 34 }, b.label),
      s('rect', { class: 'qi-beam', x: 40, y, width: 620, height: 10, rx: 3 }));
    const n = Math.round(b.r / b.sub);
    for (let k = 0; k <= n; k++) {
      const v = k * b.sub;
      const major = Math.abs(v / b.step - Math.round(v / b.step)) < 1e-9;
      const x = xOf(v);
      kids.push(s('line', { class: major ? 'qi-tick qi-tick--major' : 'qi-tick', x1: x, x2: x, y1: y + 10, y2: y + (major ? 24 : 15) }));
      if (major) kids.push(s('text', { class: 'qi-label', x, y: y + 38, 'text-anchor': 'middle' }, String(num(v, 1))));
    }
    const x = xOf(b.value);
    kids.push(s('path', { class: 'qi-rider', d: `M${x - 9},${y - 26} h18 l-4,22 h-10 Z` }), s('line', { class: 'qi-guide', x1: x, x2: x, y1: y - 4, y2: y + 10 }));
  });
  return { w: 700, h: 300, kids };
}

function digital(sp) {
  const d = decimalsOfNumber(sp.smallest);
  return { w: 360, h: 130, kids: [
    s('rect', { class: 'qi-body', x: 40, y: 40, width: 280, height: 74, rx: 12 }),
    s('ellipse', { class: 'qi-pan', cx: 180, cy: 30, rx: 96, ry: 12 }),
    s('rect', { class: 'qi-screen', x: 80, y: 56, width: 200, height: 44, rx: 4 }),
    s('text', { class: 'qi-digits', x: 232, y: 90, 'text-anchor': 'end' }, fixed(sp.value, d)),
    s('text', { class: 'qi-digits qi-digits--unit', x: 240, y: 90 }, sp.unit || ''),
  ] };
}

/** The drawing of `spec` as an <svg>. `object: true` adds a small solid under the liquid (water displacement). */
export function instrumentSvg(spec, { object = false, testid = 'instrument-svg' } = {}) {
  const sp = { instrument: spec.instrument, min: Number(spec.min), max: Number(spec.max), smallest: Number(spec.smallest), value: Number(spec.value), unit: String(spec.unit ?? '') };
  const ok = KINDS[sp.instrument] && sp.smallest > 0 && Number.isFinite(sp.value) && (isDigital(sp) || (sp.max > sp.min));
  const drawn = !ok ? { w: 300, h: 80, kids: [s('text', { class: 'qi-label', x: 150, y: 44, 'text-anchor': 'middle' }, 'Fill in the scale to see the instrument.')] }
    : sp.instrument === 'ruler' ? ruler(sp) : sp.instrument === 'balance-beam' ? beam(sp) : sp.instrument === 'balance-digital' ? digital(sp) : vertical(sp, sp.instrument, { object });
  return s('svg', { class: `qi qi--${sp.instrument}`, viewBox: `0 0 ${drawn.w} ${drawn.h}`, role: 'img', 'aria-label': ok ? altText(sp) : 'Measuring instrument', focusable: 'false', 'data-testid': testid }, drawn.kids);
}

/**
 * The drawing with a zoom button: tapping it (or pressing Enter) opens a larger view in a dialog.
 * opts: { object, label, zoom: true }.
 */
export function instrumentStage(spec, { object = false, label = '', zoom = true, testid = 'instrument-stage' } = {}) {
  ensureCss('qt-instrument');
  const name = label || (KINDS[spec.instrument] ? KINDS[spec.instrument].label.toLowerCase() : 'instrument');
  const svg = instrumentSvg(spec, { object });
  if (!zoom) return h('figure', { class: 'qi-stage', dataset: { testid } }, svg);
  const open = () => {
    openModal({ title: `Zoomed view: ${name}`, wide: true, testid: 'instrument-zoom', body: h('div', { class: 'qi-zoomed' }, instrumentSvg(spec, { object, testid: 'instrument-svg-zoomed' })), actions: [{ label: 'Close', variant: 'primary', testid: 'instrument-zoom-close' }] });
  };
  const descId = `qi-desc-${Math.random().toString(36).slice(2, 8)}`;
  svg.removeAttribute('role');
  svg.setAttribute('aria-hidden', 'true');
  return h('figure', { class: 'qi-stage', dataset: { testid } },
    h('button', { type: 'button', class: 'qi-zoom', 'aria-label': `Zoom in on the ${name}`, 'aria-describedby': descId, dataset: { testid: 'instrument-zoom-open' }, on: { click: open } },
      svg, h('span', { class: 'qi-zoom__hint' }, icon('eye', { size: 14 }), 'Tap to zoom')),
    h('figcaption', { class: 'sr-only', id: descId }, instrumentSvg(spec, { object }).getAttribute('aria-label')));
}

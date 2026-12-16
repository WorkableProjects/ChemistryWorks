// The hollow-line ChemWorks flask (Night Lab hero art, docs/design-system/chemistryworks-site.md), built with DOM calls so app
// views can use it without HTML strings. Same geometry and classes as the public site flask (site/_src), with wide "band" strokes, a glint
// between them, then narrower "hole" strokes on top, so the neck and body merge into one outline with two hairline edges.
// Styles: .fl-* in css/site.css. Decorative: aria-hidden.

const NS = 'http://www.w3.org/2000/svg';
const NECK_RIM = 'M29 24 H51';
const NECK = 'M35 25 V52 M45 25 V50';
const NECK_HOLE = 'M35 25 V53 M45 25 V51';
const BODY = 'M31 50 H48 L91 113 Q99 128 82 128 H40 C16 128 2 114 2 95 C2 76 14 61 31 52 Z';
const LIQUID = 'M22 86 H67 L80 105 Q86 116 74 116 H42 C29 116 20 108 20 97 C20 92 20 89 22 86 Z';
const BOND = 'M54 12 L80 44';

function el(tag, attrs) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
}
const path = (d, cls, width, extra = {}) => el('path', { d, class: cls, 'stroke-width': width, ...extra });

/** @returns {SVGSVGElement} */
export function flaskOutline() {
  const svg = el('svg', { viewBox: '0 0 100 132', 'aria-hidden': 'true', focusable: 'false', class: 'fl-art' });
  svg.append(
    // bands first, then glints, then holes
    path(BODY, 'fl-band', 4),
    path(NECK_RIM, 'fl-band', 7),
    path(NECK, 'fl-band fl-butt', 7),
    path(BODY, 'fl-glint', 4, { pathLength: 1000 }),
    path(BODY, 'fl-hole', 3.6),
    path(NECK_RIM, 'fl-hole', 6.6),
    path(NECK_HOLE, 'fl-hole fl-butt', 6.6),
    el('line', { class: 'fl-tick', x1: 38.9, y1: 32, x2: 40.9, y2: 32 }),
    el('line', { class: 'fl-tick', x1: 38.9, y1: 38, x2: 40.4, y2: 38 }),
    el('line', { class: 'fl-tick', x1: 38.9, y1: 44, x2: 40.9, y2: 44 }),
    path(LIQUID, 'fl-band fl-band--teal', 3),
    path(LIQUID, 'fl-glint fl-glint--teal fl-glint--b', 3, { pathLength: 1000 }),
    path(LIQUID, 'fl-hole', 2.6),
    el('circle', { class: 'fl-bubble', cx: 38, cy: 104, r: 2.6 }),
    el('circle', { class: 'fl-bubble', cx: 50, cy: 107, r: 2 }),
    el('circle', { class: 'fl-bubble', cx: 60, cy: 104, r: 1.6 }),
  );
  const mol = el('g', { class: 'fl-molecule' });
  mol.append(
    path(BOND, 'fl-band fl-band--teal', 5),
    path(BOND, 'fl-hole', 4.6),
    el('circle', { class: 'fl-disc', cx: 53, cy: 11, r: 8 }), el('circle', { class: 'fl-disc-hole', cx: 53, cy: 11, r: 7.6 }),
    el('circle', { class: 'fl-disc', cx: 81, cy: 46, r: 6.5 }), el('circle', { class: 'fl-disc-hole', cx: 81, cy: 46, r: 6.1 }),
  );
  svg.append(mol);
  return svg;
}

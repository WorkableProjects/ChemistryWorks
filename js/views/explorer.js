// Molecule and periodic table explorer (#81): a free-explore study tool.
//   Molecules: a 3D viewer (WebGL, with a 2D projection fallback) built from the VSEPR data in js/lib/molecule3d.js.
//   Periodic table: heat maps for electronegativity, atomic radius and ionization energy, and an element details panel.
// Used as a page (?view=explorer[&molecule=H2O][&element=Fe]) and inside the runner's Reference pane
// (reference type 'explorer'): see explorerPanel(). Contract testids: explorer, ex-*.

import { h, mount, icon } from '../ui.js';
import { load, save } from '../lib/storage.js';
import { ELEMENTS } from '../lib/elements.js';
import {
  MOLECULES, exampleMolecule, resolveMolecule, describeMolecule, representativeAngles, prettyFormula, supportedAXE, axeLabel,
  rotate, project, clampZoom, atomRadius, norm, add, scale, length,
} from '../lib/molecule3d.js';
import {
  TREND_IDS, trendScale, trendFraction, legendStops, formatTrend, trendRows, trendSentence, elementDetails, bohrDescription, findElement,
} from '../lib/ptable-explorer.js';

export const styles = ['explorer'];

const SVG_NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
  for (const c of kids.flat()) if (c !== null && c !== undefined) el.append(c);
  return el;
};

const RENDERER_KEY = 'explorer:simple';
const ROT_STEP = 0.12;
const START = { rx: 0.35, ry: -0.6, zoom: 1 };
const DIST = 6;
const MINUS = '−';

/** Colour class of an atom in the viewer (colours come from CSS custom properties, see css/explorer.css). */
function atomClass(symbol) {
  if (symbol === 'H') return 'h';
  if (symbol === 'C') return 'c';
  if (symbol === 'N') return 'n';
  if (symbol === 'O') return 'o';
  if (['F', 'Cl', 'Br', 'I'].includes(symbol)) return 'x';
  return 'm';
}
const CLASSES = ['h', 'c', 'n', 'o', 'x', 'm', 'lone'];

const degText = (deg) => `${Math.round(deg * 2) / 2}°`;

/* ------------------------------------------------------------------ WebGL renderer */

function mesh(gl, positions, normals, indices) {
  const data = new Float32Array(positions.length * 2);
  for (let i = 0; i < positions.length / 3; i++) { data.set(positions.slice(i * 3, i * 3 + 3), i * 6); data.set(normals.slice(i * 3, i * 3 + 3), i * 6 + 3); }
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  return { vbo, ibo, count: indices.length };
}

function sphereMesh(gl, seg = 20, rings = 14) {
  const pos = []; const idx = [];
  for (let r = 0; r <= rings; r++) {
    const t = (r / rings) * Math.PI;
    for (let s = 0; s <= seg; s++) {
      const p = (s / seg) * Math.PI * 2;
      pos.push(Math.sin(t) * Math.cos(p), Math.cos(t), Math.sin(t) * Math.sin(p));
    }
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) {
    const a = r * (seg + 1) + s; const b = a + seg + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return mesh(gl, pos, pos, idx);
}

function cylinderMesh(gl, seg = 16) {
  const pos = []; const nor = []; const idx = [];
  for (let s = 0; s <= seg; s++) {
    const p = (s / seg) * Math.PI * 2;
    const x = Math.cos(p); const z = Math.sin(p);
    pos.push(x, 0, z, x, 1, z);
    nor.push(x, 0, z, x, 0, z);
  }
  for (let s = 0; s < seg; s++) { const a = s * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  return mesh(gl, pos, nor, idx);
}

/** Parse a computed CSS colour ("rgb(1, 2, 3)", "rgba(...)" or "color(srgb 0.1 0.2 0.3)") to [r, g, b, a] in 0..1. */
export function parseCssColor(text) {
  const nums = String(text).match(/-?\d*\.?\d+(?:e-?\d+)?/gi);
  if (!nums || nums.length < 3) return [0.5, 0.5, 0.5, 1];
  const v = nums.map(Number);
  const srgb = /^color\(/.test(String(text).trim());
  const rgb = srgb ? v.slice(0, 3) : v.slice(0, 3).map((x) => x / 255);
  const alpha = v.length > 3 ? v[3] : 1;
  return [...rgb, srgb && /\//.test(text) ? v[3] : alpha];
}

function createGL(canvas) {
  let gl = null;
  try {
    gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false });
  } catch { gl = null; }
  if (!gl) return null;
  const VS = `attribute vec3 aPos; attribute vec3 aNor;
uniform mat3 uObj; uniform vec3 uScale; uniform vec3 uTrans; uniform mat3 uCam; uniform float uZoom; uniform float uDist; uniform vec2 uView;
varying vec3 vN;
void main() {
  vec3 w = uCam * (uObj * (aPos * uScale) + uTrans);
  float k = uDist / (uDist - w.z) * uZoom;
  gl_Position = vec4(w.x * k * uView.x, w.y * k * uView.y, -w.z * 0.1, 1.0);
  vN = uCam * (uObj * aNor);
}`;
  const FS = `precision mediump float;
uniform vec4 uColor; varying vec3 vN;
void main() {
  vec3 n = normalize(vN);
  vec3 l = normalize(vec3(0.4, 0.6, 0.8));
  float d = max(dot(n, l), 0.0);
  float s = pow(max(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
  gl_FragColor = vec4(uColor.rgb * (0.4 + 0.6 * d) + vec3(0.22 * s), uColor.a);
}`;
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader');
    return sh;
  };
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link');
  } catch { return null; }
  gl.useProgram(prog);
  const U = Object.fromEntries(['uObj', 'uScale', 'uTrans', 'uCam', 'uZoom', 'uDist', 'uView', 'uColor'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  const aPos = gl.getAttribLocation(prog, 'aPos');
  const aNor = gl.getAttribLocation(prog, 'aNor');
  const sphere = sphereMesh(gl);
  const cylinder = cylinderMesh(gl);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const use = (m) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(aNor);
    gl.vertexAttribPointer(aNor, 3, gl.FLOAT, false, 24, 12);
  };
  const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const item = (m, obj, sc, tr, color) => {
    use(m);
    gl.uniformMatrix3fv(U.uObj, false, obj);
    gl.uniform3fv(U.uScale, sc);
    gl.uniform3fv(U.uTrans, tr);
    gl.uniform4fv(U.uColor, color);
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
  };
  /** Object-to-world axes with +y along `dir`. */
  const basis = (dir) => {
    const d = norm(dir);
    const helper = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const x = norm([helper[1] * d[2] - helper[2] * d[1], helper[2] * d[0] - helper[0] * d[2], helper[0] * d[1] - helper[1] * d[0]]);
    const z = [d[1] * x[2] - d[2] * x[1], d[2] * x[0] - d[0] * x[2], d[0] * x[1] - d[1] * x[0]];
    return [...x, ...d, ...z];
  };

  return {
    kind: 'webgl',
    lost: () => gl.isContextLost(),
    /** scene: { atoms: [{ pos, r, color }], bonds: [{ a, b, color }], lobes: [{ dir, color }] }, cam: { rx, ry, zoom }, size { w, h, ppu } */
    draw(scene, cam, size, dpr) {
      const w = Math.max(1, Math.round(size.w * dpr)); const hh = Math.max(1, Math.round(size.h * dpr));
      if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
      gl.viewport(0, 0, w, hh);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const camM = [];
      for (const e of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) camM.push(...rotate(e, cam.rx, cam.ry));
      gl.uniformMatrix3fv(U.uCam, false, camM);
      gl.uniform1f(U.uZoom, cam.zoom);
      gl.uniform1f(U.uDist, DIST);
      gl.uniform2f(U.uView, (2 * size.ppu) / size.w, (2 * size.ppu) / size.h);
      for (const b of scene.bonds) {
        const d = [b.b[0] - b.a[0], b.b[1] - b.a[1], b.b[2] - b.a[2]];
        item(cylinder, basis(d), [0.07, length(d), 0.07], b.a, b.color);
      }
      for (const a of scene.atoms) item(sphere, IDENT, [a.r, a.r, a.r], a.pos, a.color);
      gl.depthMask(false);
      for (const l of scene.lobes) item(sphere, basis(l.dir), [0.17, 0.26, 0.17], scale(norm(l.dir), 0.6), l.color);
      gl.depthMask(true);
    },
    destroy() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}

/* ------------------------------------------------------------------ molecule viewer */

/**
 * The 3D viewer. Returns { el, setMolecule(mol), setOptions({ angles, lone, polarity }), setSimple(bool), canGL, reset(), zoomBy(f), rotateBy(dx, dy), state() }.
 * One rotation/zoom state drives both renderers, so the 2D fallback behaves the same as WebGL.
 */
function createViewer({ onState } = {}) {
  const canvas = h('canvas', { class: 'ex-canvas', 'aria-hidden': 'true' });
  const overlay = svgEl('svg', { class: 'ex-overlay', 'aria-hidden': 'true', focusable: 'false' });
  const probes = CLASSES.map((c) => h('span', { class: `ex-probe ex-c-${c}`, dataset: { c } }));
  const stage = h('div', {
    class: 'ex-stage', tabindex: '0', role: 'group',
    'aria-label': 'Molecule viewer. Drag or use the arrow keys to rotate, plus and minus to zoom, R to reset.',
    dataset: { testid: 'ex-stage' },
  }, canvas, overlay, probes);

  let mol = null;
  let opts = { angles: true, lone: true, polarity: false };
  let cam = { ...START };
  let size = { w: 400, h: 300, ppu: 100 };
  let simple = false;
  let glr = null;
  let glFailed = false;
  let raf = 0;

  const canGL = () => {
    if (glr || glFailed) return !!glr;
    glr = createGL(canvas);
    if (!glr) glFailed = true;
    return !!glr;
  };

  const readColors = () => {
    const out = {};
    for (const p of probes) out[p.dataset.c] = parseCssColor(getComputedStyle(p).color);
    return out;
  };

  function publish() {
    stage.dataset.rx = cam.rx.toFixed(2);
    stage.dataset.ry = cam.ry.toFixed(2);
    stage.dataset.zoom = cam.zoom.toFixed(2);
    stage.dataset.renderer = simple || !glr ? '2d' : 'webgl';
    onState?.({ ...cam, renderer: stage.dataset.renderer });
  }

  function measure() {
    const w = stage.clientWidth || 400;
    const hh = stage.clientHeight || 300;
    size = { w, h: hh, ppu: Math.min(w, hh) / 3.6 };
  }

  /** Screen position and scale of a model point. */
  const toScreen = (p) => {
    const r = rotate(p, cam.rx, cam.ry);
    const pr = project(r, { zoom: cam.zoom, distance: DIST });
    return { x: size.w / 2 + pr.x * size.ppu, y: size.h / 2 + pr.y * size.ppu, depth: r[2], k: pr.k, r };
  };

  function draw() {
    raf = 0;
    if (!mol) return;
    measure();
    let useGL = !simple && canGL();
    if (useGL && glr.lost()) { glr = null; glFailed = true; useGL = false; publish(); }
    const colors = readColors();
    const scene = { atoms: [], bonds: [], lobes: [] };
    mol.atoms.forEach((a) => scene.atoms.push({ pos: a.pos, r: atomRadius(a.symbol), color: colors[atomClass(a.symbol)], symbol: a.symbol }));
    for (const b of mol.bonds) scene.bonds.push({ a: mol.atoms[b.from].pos, b: mol.atoms[b.to].pos, color: colors.c.map((v, i) => (i < 3 ? v * 0.6 + 0.2 : v)) });
    if (opts.lone) for (const l of mol.lonePairs) scene.lobes.push({ dir: l.pos, color: [...colors.lone.slice(0, 3), 0.8] });

    const items = []; // { depth, node } in the SVG overlay
    const ov = [];    // always drawn on top (labels, arcs, arrows)

    if (useGL) {
      glr.draw(scene, cam, size, Math.min(2, window.devicePixelRatio || 1));
      canvas.hidden = false;
    } else {
      canvas.hidden = true;
      for (const b of scene.bonds) {
        const p = toScreen(b.a); const q = toScreen(b.b);
        const wdt = Math.max(3, 0.13 * size.ppu * ((p.k + q.k) / 2));
        items.push({ depth: (p.depth + q.depth) / 2 - 0.01, node: svgEl('line', { class: 'ex-bond', x1: p.x, y1: p.y, x2: q.x, y2: q.y, 'stroke-width': wdt.toFixed(1) }) });
      }
      for (const a of scene.atoms) {
        const p = toScreen(a.pos);
        const rad = a.r * size.ppu * p.k;
        items.push({ depth: p.depth, node: svgEl('g', { class: `ex-atom ex-atom--${atomClass(a.symbol)}` },
          svgEl('circle', { cx: p.x, cy: p.y, r: rad.toFixed(1) }),
          svgEl('circle', { class: 'ex-atom__shine', cx: (p.x - rad * 0.3).toFixed(1), cy: (p.y - rad * 0.3).toFixed(1), r: (rad * 0.28).toFixed(1) })) });
      }
      for (const l of scene.lobes) {
        const c = toScreen(scale(norm(l.dir), 0.6));
        const tip = toScreen(scale(norm(l.dir), 0.9));
        const ang = (Math.atan2(tip.y - c.y, tip.x - c.x) * 180) / Math.PI;
        const rx = 0.26 * size.ppu * c.k; const ry = 0.17 * size.ppu * c.k;
        items.push({ depth: c.depth, node: svgEl('ellipse', { class: 'ex-lobe', cx: c.x.toFixed(1), cy: c.y.toFixed(1), rx: rx.toFixed(1), ry: ry.toFixed(1), transform: `rotate(${ang.toFixed(1)} ${c.x.toFixed(1)} ${c.y.toFixed(1)})` }) });
      }
    }

    // Element symbols
    for (const a of scene.atoms) {
      const p = toScreen(a.pos);
      ov.push(svgEl('text', { class: 'ex-sym', x: p.x.toFixed(1), y: p.y.toFixed(1), 'text-anchor': 'middle', 'dominant-baseline': 'central' }, a.symbol));
    }
    // Lone pair marks (two dots on each lobe)
    if (opts.lone) {
      for (const l of mol.lonePairs) {
        const u = norm(l.pos);
        const c = toScreen(scale(u, 0.6));
        const t = toScreen(scale(u, 0.9));
        const nx = -(t.y - c.y); const ny = t.x - c.x; const nl = Math.hypot(nx, ny) || 1;
        for (const sgn of [-1, 1]) {
          ov.push(svgEl('circle', { class: 'ex-lone-mark', cx: (c.x + (sgn * nx * 5) / nl).toFixed(1), cy: (c.y + (sgn * ny * 5) / nl).toFixed(1), r: 3 }));
        }
      }
    }
    // Bond angles: an arc and a label for each distinct angle
    if (opts.angles) {
      for (const a of representativeAngles(mol)) {
        const u = norm(mol.atoms[a.i].pos); const v = norm(mol.atoms[a.j].pos);
        const label = degText(a.deg);
        let anchor;
        if (a.deg < 175) {
          const pts = [];
          const total = (a.deg * Math.PI) / 180;
          // Spherical interpolation between u and v at radius 0.45
          const sinT = Math.sin(total) || 1;
          for (let s = 0; s <= 12; s++) {
            const t = s / 12;
            const w = add(scale(u, Math.sin((1 - t) * total) / sinT), scale(v, Math.sin(t * total) / sinT));
            pts.push(toScreen(scale(w, 0.42 + 0.04 * (representativeAngles(mol).indexOf(a)))));
          }
          ov.push(svgEl('path', { class: 'ex-arc', d: pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') }));
          const mid = norm(add(u, v));
          anchor = toScreen(scale(mid, 0.66 + 0.08 * representativeAngles(mol).indexOf(a)));
        } else {
          anchor = toScreen([0, 0.3 + 0.12 * representativeAngles(mol).indexOf(a), 0.0]);
        }
        ov.push(svgEl('text', { class: 'ex-angle-label', x: anchor.x.toFixed(1), y: anchor.y.toFixed(1), 'text-anchor': 'middle', 'dominant-baseline': 'central' }, label));
      }
    }
    // Polarity: partial charges and the net dipole arrow (toward the more electronegative end)
    if (opts.polarity && mol.polarityKnown) {
      mol.bondDipoles.forEach((b, i) => {
        if (b.delta === null || Math.abs(b.delta) < 0.05) return;
        const p = toScreen(mol.atoms[i + 1].pos);
        const rad = atomRadius(mol.atoms[i + 1].symbol) * size.ppu * p.k;
        ov.push(svgEl('text', { class: `ex-delta ex-delta--${b.delta > 0 ? 'neg' : 'pos'}`, x: (p.x + rad + 4).toFixed(1), y: (p.y - rad).toFixed(1), 'text-anchor': 'start' }, b.delta > 0 ? `δ${MINUS}` : 'δ+'));
      });
      const sum = mol.bondDipoles.reduce((s, b) => s + (b.delta || 0), 0);
      if (Math.abs(sum) > 0.1) {
        const p = toScreen([0, 0, 0]);
        const rad = atomRadius(mol.central) * size.ppu * p.k;
        ov.push(svgEl('text', { class: `ex-delta ex-delta--${sum > 0 ? 'pos' : 'neg'}`, x: (p.x + rad + 4).toFixed(1), y: (p.y - rad).toFixed(1) }, sum > 0 ? 'δ+' : `δ${MINUS}`));
      }
      if (mol.dipole.magnitude >= 0.1) {
        const u = norm(mol.dipole.vec);
        const len = Math.min(1.6, Math.max(0.8, 0.5 + 0.35 * mol.dipole.magnitude));
        const tail = scale(u, -len / 2 - 0.15);
        const head = add(tail, scale(u, len));
        const p0 = toScreen(tail); const p1 = toScreen(head);
        const dx = p1.x - p0.x; const dy = p1.y - p0.y; const dl = Math.hypot(dx, dy) || 1;
        const ux = dx / dl; const uy = dy / dl;
        const hx = p1.x; const hy = p1.y;
        ov.push(svgEl('g', { class: 'ex-dipole' },
          svgEl('line', { x1: p0.x.toFixed(1), y1: p0.y.toFixed(1), x2: (hx - ux * 8).toFixed(1), y2: (hy - uy * 8).toFixed(1) }),
          svgEl('path', { d: `M${hx.toFixed(1)} ${hy.toFixed(1)} L${(hx - ux * 12 - uy * 6).toFixed(1)} ${(hy - uy * 12 + ux * 6).toFixed(1)} L${(hx - ux * 12 + uy * 6).toFixed(1)} ${(hy - uy * 12 - ux * 6).toFixed(1)} Z` }),
          svgEl('path', { class: 'ex-dipole__plus', d: `M${(p0.x - 5).toFixed(1)} ${p0.y.toFixed(1)} h10 M${p0.x.toFixed(1)} ${(p0.y - 5).toFixed(1)} v10` })));
        ov[ov.length - 1].setAttribute('data-testid', 'ex-dipole');
      }
    }

    items.sort((a, b) => a.depth - b.depth);
    overlay.setAttribute('viewBox', `0 0 ${size.w} ${size.h}`);
    overlay.replaceChildren(...items.map((i) => i.node), ...ov);
    for (const n of overlay.querySelectorAll('.ex-lone-mark')) n.setAttribute('data-testid', 'ex-lone-mark');
    for (const n of overlay.querySelectorAll('.ex-angle-label')) n.setAttribute('data-testid', 'ex-angle-label');
  }

  const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };
  const change = () => { publish(); schedule(); };

  const api = {
    el: stage,
    get canGL() { return canGL(); },
    state: () => ({ ...cam, renderer: stage.dataset.renderer }),
    setMolecule(m) { mol = m; change(); },
    setOptions(o) { opts = { ...opts, ...o }; change(); },
    setSimple(v) { simple = !!v; change(); },
    reset() { cam = { ...START }; change(); },
    zoomBy(f) { cam.zoom = clampZoom(cam.zoom * f); change(); },
    rotateBy(dx, dy) { cam.ry += dx; cam.rx = Math.max(-1.5, Math.min(1.5, cam.rx + dy)); change(); },
    redraw: schedule,
    destroy() { cancelAnimationFrame(raf); ro?.disconnect(); mq?.removeEventListener?.('change', schedule); glr?.destroy(); },
  };

  // Pointer: drag to rotate, two fingers to pinch.
  const pointers = new Map();
  let pinch = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button != null && e.button > 0) return;
    stage.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    stage.classList.add('is-dragging');
  });
  stage.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (pointers.size === 1) api.rotateBy((cur.x - prev.x) * 0.01, (cur.y - prev.y) * 0.01);
    else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && d > 0) api.zoomBy(d / pinch);
      pinch = d;
    }
  });
  const endPointer = (e) => { pointers.delete(e.pointerId); pinch = 0; if (!pointers.size) stage.classList.remove('is-dragging'); };
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); api.zoomBy(Math.exp(-e.deltaY * 0.001)); }, { passive: false });
  stage.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? ROT_STEP * 3 : ROT_STEP;
    const k = e.key;
    if (k === 'ArrowLeft') api.rotateBy(-step, 0);
    else if (k === 'ArrowRight') api.rotateBy(step, 0);
    else if (k === 'ArrowUp') api.rotateBy(0, -step);
    else if (k === 'ArrowDown') api.rotateBy(0, step);
    else if (k === '+' || k === '=') api.zoomBy(1.15);
    else if (k === '-' || k === '_') api.zoomBy(1 / 1.15);
    else if (k === 'r' || k === 'R' || k === '0') api.reset();
    else return;
    e.preventDefault();
    e.stopPropagation(); // arrow keys and R belong to the viewer here, not to the runner's shortcuts
  });

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule()) : null;
  ro?.observe(stage);
  // Redraw when the colour scheme changes (probes read the current theme).
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  mq?.addEventListener?.('change', schedule);
  const themeObs = new MutationObserver(schedule);
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent', 'data-role'] });
  const baseDestroy = api.destroy;
  api.destroy = () => { themeObs.disconnect(); baseDestroy(); };
  publish();
  return api;
}

/* ------------------------------------------------------------------ molecules tab */

const field = (label, control, hint) => h('label', { class: 'ex-field' }, h('span', { class: 'ex-field__label' }, label), control, hint ? h('span', { class: 'ex-field__hint' }, hint) : null);

function moleculesTab({ molecule, onChange }) {
  const viewer = createViewer();
  const description = h('p', { class: 'ex-description', 'aria-live': 'polite', dataset: { testid: 'ex-description' } });
  stageDescribedBy(viewer.el, description);
  const facts = h('dl', { class: 'ex-facts', dataset: { testid: 'ex-facts' } });
  const error = h('p', { class: 'field-error ex-error', role: 'alert', dataset: { testid: 'ex-axe-error' } });
  const status = h('p', { class: 'sr-only', 'aria-live': 'polite', dataset: { testid: 'ex-status' } });

  const initial = resolveMolecule(molecule) || exampleMolecule('H2O');
  const select = h('select', { class: 'select', 'aria-label': 'Example molecule', dataset: { testid: 'ex-mol-select' } },
    MOLECULES.map((m) => h('option', { value: m.id }, `${prettyFormula(m.formula)} (${m.name.toLowerCase()})`)),
    h('option', { value: '' }, 'Your own AXnEm entry'));
  const axe = h('input', { class: 'input', type: 'text', placeholder: 'AX2E2 or H2O', autocomplete: 'off', spellcheck: 'false', dataset: { testid: 'ex-axe-input' },
    on: { keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } } } });
  const central = h('input', { class: 'input ex-el-input', type: 'text', maxlength: '2', placeholder: 'A', autocomplete: 'off', dataset: { testid: 'ex-axe-central' } });
  const ligand = h('input', { class: 'input ex-el-input', type: 'text', maxlength: '2', placeholder: 'X', autocomplete: 'off', dataset: { testid: 'ex-axe-ligand' } });
  const goBtn = h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'ex-axe-go' }, on: { click: () => go() } }, 'Show');

  let current = null;
  const toggles = { angles: true, lone: true, polarity: false };
  const checks = {};
  const toggle = (key, label) => {
    const input = h('input', { type: 'checkbox', checked: toggles[key], dataset: { testid: `ex-toggle-${key}` },
      on: { change: () => { toggles[key] = input.checked; viewer.setOptions({ [key]: input.checked }); stage(); } } });
    checks[key] = input;
    return h('label', { class: 'ex-check' }, input, h('span', {}, label));
  };
  const simpleInput = h('input', { type: 'checkbox', dataset: { testid: 'ex-toggle-simple' }, on: { change: () => { save(RENDERER_KEY, simpleInput.checked); viewer.setSimple(simpleInput.checked); stage(); } } });

  function stage() {
    viewer.el.dataset.lone = toggles.lone ? 'on' : 'off';
    viewer.el.dataset.angles = toggles.angles ? 'on' : 'off';
    viewer.el.dataset.polarity = toggles.polarity ? 'on' : 'off';
    const lone = current ? current.lonePairCount : 0;
    status.textContent = [toggles.angles ? 'Bond angles shown.' : 'Bond angles hidden.', toggles.lone ? `Lone pairs shown${lone ? '' : ' (this molecule has none on the central atom)'}.` : 'Lone pairs hidden.', toggles.polarity ? 'Polarity arrows shown.' : 'Polarity arrows hidden.'].join(' ');
  }

  function fact(label, value, id) {
    return [h('dt', {}, label), h('dd', { dataset: { testid: `ex-fact-${id}` } }, value)];
  }
  function show(mol, { fromSelect = false } = {}) {
    current = mol;
    viewer.setMolecule(mol);
    description.textContent = describeMolecule(mol);
    const pol = !mol.polarityKnown ? 'Not known (missing electronegativity data)'
      : mol.polar ? `Polar. The bond dipoles do not cancel${mol.generic ? '' : `, net dipole ${mol.dipole.magnitude.toFixed(2)} in electronegativity units`}.`
        : 'Nonpolar. The bond dipoles cancel.';
    mount(facts,
      fact('Molecule', mol.formula ? `${prettyFormula(mol.formula)}${mol.name ? `, ${mol.name.toLowerCase()}` : ''}` : `Generic ${mol.axe}`, 'name'),
      fact('AXE notation', mol.axe, 'axe'),
      fact('Electron geometry', mol.electronGeometry, 'electron'),
      fact('Molecular geometry', mol.shape, 'shape'),
      fact('Bond angle', mol.angleText || 'none (one bond)', 'angle'),
      fact('Lone pairs on the central atom', String(mol.lonePairCount), 'lone'),
      fact('Polarity', pol, 'polarity'));
    if (fromSelect) { axe.value = ''; error.textContent = ''; }
    stage();
    onChange?.({ molecule: mol.formula || mol.axe });
  }

  function go() {
    const text = axe.value.trim();
    error.textContent = '';
    if (!text) { error.textContent = 'Enter a formula such as H2O or an AXnEm shape such as AX2E2.'; axe.focus(); return; }
    const cEl = central.value.trim(); const lEl = ligand.value.trim();
    const cEl2 = cEl && findElement(cEl)?.symbol; const lEl2 = lEl && findElement(lEl)?.symbol;
    if ((cEl && !cEl2) || (lEl && !lEl2)) { error.textContent = 'Use element symbols such as O and H for the optional atoms.'; return; }
    const mol = resolveMolecule(text, { central: cEl2 || '', ligand: lEl2 || '' });
    if (!mol) {
      const list = supportedAXE().map(([n, m]) => axeLabel(n, m)).join(', ');
      error.textContent = `That shape is not available. Try one of: ${list}.`;
      return;
    }
    select.value = mol.formula && MOLECULES.some((m) => m.id === mol.formula) ? mol.formula : '';
    show(mol);
  }
  select.addEventListener('change', () => {
    if (select.value === '') { axe.focus(); return; }
    show(exampleMolecule(select.value), { fromSelect: true });
  });

  const controls = h('div', { class: 'ex-controls' },
    field('Example molecule', select),
    h('div', { class: 'ex-entry' },
      field('Formula or AXnEm shape', axe, 'For example AX3E or SO2'),
      field('Central atom', central, 'Optional'),
      field('Bonded atom', ligand, 'Optional'),
      goBtn),
    error,
    h('fieldset', { class: 'ex-toggles' }, h('legend', { class: 'ex-field__label' }, 'Show'),
      toggle('angles', 'Bond angles'), toggle('lone', 'Lone pairs'), toggle('polarity', 'Polarity arrows')),
    h('div', { class: 'ex-buttons' },
      h('button', { type: 'button', class: 'btn btn--subtle btn--sm', 'aria-label': 'Zoom in', dataset: { testid: 'ex-zoom-in' }, on: { click: () => viewer.zoomBy(1.15) } }, icon('plus', { size: 16 }), 'Zoom in'),
      h('button', { type: 'button', class: 'btn btn--subtle btn--sm', 'aria-label': 'Zoom out', dataset: { testid: 'ex-zoom-out' }, on: { click: () => viewer.zoomBy(1 / 1.15) } }, icon('minus', { size: 16 }), 'Zoom out'),
      h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'ex-reset' }, on: { click: () => viewer.reset() } }, icon('refresh', { size: 16 }), 'Reset view')),
    h('label', { class: 'ex-check' }, simpleInput, h('span', {}, 'Simple 2D view')),
    h('p', { class: 'ex-note' }, 'Lone pairs and shapes are shown for the central atom only. Dipoles use Pauling electronegativity.'));

  // Renderer preference: simple view on request, or whenever WebGL is not available.
  const wantsSimple = load(RENDERER_KEY, false) === true;
  if (!viewer.canGL) { simpleInput.checked = true; simpleInput.disabled = true; viewer.setSimple(true); } else if (wantsSimple) { simpleInput.checked = true; viewer.setSimple(true); }

  const el = h('div', { class: 'ex-mol', dataset: { testid: 'ex-molecules' } },
    h('div', { class: 'ex-viewer' }, viewer.el,
      h('p', { class: 'ex-keys' }, 'Drag to rotate. Arrow keys rotate, plus and minus zoom, R resets.'),
      description, status),
    h('div', { class: 'ex-side' }, controls, facts));

  if (MOLECULES.some((m) => m.id === initial.formula)) select.value = initial.formula; else { select.value = ''; axe.value = initial.axe; }
  show(initial);
  return { el, destroy: () => viewer.destroy(), focusFirst: () => select.focus() };
}

function stageDescribedBy(stage, desc) {
  desc.id = `ex-desc-${Math.random().toString(36).slice(2, 8)}`;
  stage.setAttribute('aria-describedby', desc.id);
}

/* ------------------------------------------------------------------ periodic table tab */

/** Row and column of each element in the table (the f-block sits in two extra rows, like the printed table). */
function gridPos(e) {
  if (e.group) return { row: e.period, col: e.group };
  if (e.number >= 58 && e.number <= 71) return { row: 9, col: 4 + (e.number - 58) };
  return { row: 10, col: 4 + (e.number - 90) };
}

function bohrSvg(symbol, d) {
  const shells = d.shells;
  const R0 = 15; const GAP = 11;
  const radius = R0 + GAP * shells.length + 6;
  const size = radius * 2;
  const g = svgEl('svg', { class: 'ex-bohr', viewBox: `${-radius} ${-radius} ${size} ${size}`, role: 'img', 'aria-label': bohrDescription(symbol) });
  g.setAttribute('data-testid', 'ex-bohr');
  g.append(svgEl('circle', { class: 'ex-bohr__nucleus', r: 11 }), svgEl('text', { class: 'ex-bohr__sym', 'text-anchor': 'middle', 'dominant-baseline': 'central' }, symbol));
  shells.forEach((count, i) => {
    const r = R0 + GAP * (i + 1) - 3;
    g.append(svgEl('circle', { class: 'ex-bohr__shell', r }));
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 - Math.PI / 2 + i * 0.3;
      g.append(svgEl('circle', { class: 'ex-bohr__e', cx: (Math.cos(a) * r).toFixed(1), cy: (Math.sin(a) * r).toFixed(1), r: 2.2 }));
    }
  });
  return g;
}

function tableTab({ element, onChange }) {
  let heat = 'none';
  let selected = null;
  let focusSym = 'H';
  let asList = false;
  const cells = new Map();
  const positions = new Map(ELEMENTS.map((e) => [e.symbol, gridPos(e)]));

  const readout = h('p', { class: 'ex-readout', 'aria-live': 'polite', dataset: { testid: 'ex-readout' } }, 'Hover or focus an element to see its value.');
  const legend = h('div', { class: 'ex-legend', dataset: { testid: 'ex-legend' } });
  const sentence = h('p', { class: 'ex-trend', dataset: { testid: 'ex-trend-text' } });
  const details = h('section', { class: 'ex-details', 'aria-label': 'Element details', 'aria-live': 'polite', dataset: { testid: 'ex-details' } });

  const grid = h('div', { class: 'ex-grid', role: 'group', 'aria-label': 'Periodic table', dataset: { testid: 'ex-grid' } });
  const listWrap = h('div', { class: 'ex-listwrap', hidden: true });

  function valueText(e) { return heat === 'none' ? `atomic mass ${e.mass}` : formatTrend(heat, e.symbol); }
  function label(e) { return `${e.number} ${e.symbol}, ${e.name}${heat === 'none' ? '' : `, ${trendScale(heat).label.toLowerCase()} ${formatTrend(heat, e.symbol)}`}`; }

  const move = (sym, key) => {
    const cur = positions.get(sym);
    const rows = [1, 2, 3, 4, 5, 6, 7, 9, 10];
    let target = null;
    const inRow = (r) => ELEMENTS.filter((x) => positions.get(x.symbol).row === r);
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const dir = key === 'ArrowRight' ? 1 : -1;
      target = inRow(cur.row).filter((x) => (positions.get(x.symbol).col - cur.col) * dir > 0)
        .sort((a, b) => Math.abs(positions.get(a.symbol).col - cur.col) - Math.abs(positions.get(b.symbol).col - cur.col))[0];
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      const i = rows.indexOf(cur.row) + (key === 'ArrowDown' ? 1 : -1);
      if (i >= 0 && i < rows.length) target = inRow(rows[i]).sort((a, b) => Math.abs(positions.get(a.symbol).col - cur.col) - Math.abs(positions.get(b.symbol).col - cur.col))[0];
    } else if (key === 'Home') target = ELEMENTS[0];
    else if (key === 'End') target = ELEMENTS[ELEMENTS.length - 1];
    return target ? target.symbol : null;
  };

  function setFocusable(sym) {
    cells.get(focusSym)?.setAttribute('tabindex', '-1');
    focusSym = sym;
    cells.get(sym)?.setAttribute('tabindex', '0');
  }

  /** Text colour for a heat cell: whichever of black or white contrasts more with the cell's colour (always at least 4.5:1). */
  function paintInk(b) {
    if (b.dataset.heat !== 'data') { delete b.dataset.ink; return; }
    const probe = h('i', { 'aria-hidden': 'true', style: 'position:absolute;width:0;height:0;transition:none;background:var(--heat-bg)' });
    b.append(probe);
    const [r, g, bl] = parseCssColor(getComputedStyle(probe).backgroundColor).slice(0, 3).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    probe.remove();
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    b.dataset.ink = (1.05 / (y + 0.05)) >= ((y + 0.05) / 0.05) ? 'light' : 'dark';
  }
  // The accent colour (--primary) is a registered colour property that animates for 400 ms when the theme or accent changes, so
  // the text colour is worked out again once that transition has finished (and once at the start, for an early correct guess).
  const repaintInk = () => {
    if (!grid.isConnected) { inkWatch.disconnect(); return; }
    for (const e of ELEMENTS) { const b = cells.get(e.symbol); if (b?.isConnected) paintInk(b); }
  };
  let inkTimers = [];
  const inkWatch = new MutationObserver(() => {
    inkTimers.forEach(clearTimeout);
    inkTimers = [setTimeout(repaintInk, 60), setTimeout(repaintInk, 520)];
  });
  inkWatch
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent', 'style'] });

  function paintCell(e) {
    const b = cells.get(e.symbol);
    const f = heat === 'none' ? null : trendFraction(heat, e.symbol);
    b.dataset.heat = heat === 'none' ? 'off' : f === null ? 'none' : 'data';
    if (f === null) b.style.removeProperty('--f'); else b.style.setProperty('--f', f.toFixed(3));
    b.dataset.high = f !== null && f >= 0.5 ? 'true' : 'false';
    paintInk(b);
    b.dataset.value = heat === 'none' ? '' : formatTrend(heat, e.symbol);
    b.setAttribute('aria-label', label(e));
    b.title = `${e.name}${heat === 'none' ? '' : `: ${formatTrend(heat, e.symbol)}`}`;
  }

  function showReadout(e) {
    readout.textContent = `${e.name} (${e.symbol}): ${heat === 'none' ? `atomic mass ${e.mass}` : `${trendScale(heat).label.toLowerCase()} ${formatTrend(heat, e.symbol)}`}`;
  }

  for (const e of ELEMENTS) {
    const p = positions.get(e.symbol);
    const b = h('button', {
      type: 'button', class: 'ex-cell', tabindex: e.symbol === focusSym ? '0' : '-1', 'aria-pressed': 'false',
      dataset: { testid: `ex-el-${e.symbol}`, symbol: e.symbol },
      on: {
        click: () => select(e.symbol),
        focus: () => { focusSym = e.symbol; showReadout(e); },
        mouseenter: () => showReadout(e),
        keydown: (ev) => {
          const next = move(e.symbol, ev.key);
          if (!next) return;
          ev.preventDefault();
          setFocusable(next);
          cells.get(next).focus();
        },
      },
    }, h('span', { class: 'ex-cell__n', 'aria-hidden': 'true' }, String(e.number)), h('span', { class: 'ex-cell__s', 'aria-hidden': 'true' }, e.symbol));
    b.style.gridRow = String(p.row);
    b.style.gridColumn = String(p.col);
    cells.set(e.symbol, b);
    grid.append(b);
  }
  grid.append(h('span', { class: 'ex-flabel', 'aria-hidden': 'true' }, '57–71'), h('span', { class: 'ex-flabel ex-flabel--a', 'aria-hidden': 'true' }, '89–103'));

  function paintLegend() {
    if (heat === 'none') {
      mount(legend, h('p', { class: 'ex-legend__none' }, 'Choose a heat map to color the table by a trend.'));
      sentence.textContent = '';
      return;
    }
    const s = trendScale(heat);
    const stops = legendStops(heat, 5);
    mount(legend,
      h('p', { class: 'ex-legend__title' }, `${s.label}${s.unit ? ` (${s.unit})` : ''}. ${s.note}`),
      h('div', { class: 'ex-legend__bar', role: 'img', 'aria-label': `Color scale from ${stops[0].value} (light) to ${stops[stops.length - 1].value} (dark)` }),
      h('ol', { class: 'ex-legend__stops' }, stops.map((st) => h('li', {}, String(st.value)))),
      h('p', { class: 'ex-legend__nodata' }, h('span', { class: 'ex-legend__swatch', 'aria-hidden': 'true' }), 'No data in the reference tables'));
    sentence.textContent = trendSentence(heat);
  }

  function paintList() {
    const rows = trendRows(heat === 'none' ? 'electronegativity' : heat);
    const col = heat === 'none' ? 'Atomic mass' : trendScale(heat).label;
    mount(listWrap, h('table', { class: 'ex-values', dataset: { testid: 'ex-values' } },
      h('caption', { class: 'sr-only' }, `Elements and ${col.toLowerCase()}`),
      h('thead', {}, h('tr', {}, ['Number', 'Symbol', 'Name', col].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, ELEMENTS.map((e, i) => h('tr', {}, h('td', {}, String(e.number)), h('th', { scope: 'row' }, e.symbol), h('td', {}, e.name),
        h('td', {}, heat === 'none' ? e.mass : rows[i].text))))));
  }

  const heatButtons = {};
  function setHeat(id) {
    heat = id;
    for (const [k, b] of Object.entries(heatButtons)) { b.setAttribute('aria-pressed', String(k === id)); b.classList.toggle('is-on', k === id); }
    grid.dataset.heat = id;
    for (const e of ELEMENTS) paintCell(e);
    paintLegend();
    if (asList) paintList();
    const cur = selected || focusSym;
    showReadout(ELEMENTS.find((e) => e.symbol === cur));
  }

  const heatBar = h('div', { class: 'seg ex-seg', role: 'group', 'aria-label': 'Heat map' },
    [['none', 'No heat map'], ...TREND_IDS.map((id) => [id, trendScale(id).label])].map(([id, text]) => {
      const b = h('button', { type: 'button', class: 'seg__btn', 'aria-pressed': 'false', dataset: { testid: `ex-heat-${id}` }, on: { click: () => setHeat(id) } }, text);
      heatButtons[id] = b;
      return b;
    }));
  const viewBtn = h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'ex-view-toggle' }, 'aria-pressed': 'false', on: { click: () => {
    asList = !asList;
    viewBtn.setAttribute('aria-pressed', String(asList));
    viewBtn.replaceChildren(icon(asList ? 'grid' : 'list', { size: 16 }), asList ? 'Show as table' : 'Show as list');
    grid.hidden = asList;
    listWrap.hidden = !asList;
    if (asList) paintList();
  } } }, icon('list', { size: 16 }), 'Show as list');

  function select(symbol) {
    const e = ELEMENTS.find((x) => x.symbol === symbol);
    if (!e) return;
    if (selected) cells.get(selected)?.setAttribute('aria-pressed', 'false');
    selected = symbol;
    cells.get(symbol)?.setAttribute('aria-pressed', 'true');
    setFocusable(symbol);
    const d = elementDetails(symbol);
    const chip = (txt) => h('li', { class: 'pill' }, txt);
    mount(details,
      h('h3', { class: 'ex-details__title', dataset: { testid: 'ex-detail-name' } }, `${d.name} (${d.symbol})`),
      h('p', { class: 'ex-details__meta', dataset: { testid: 'ex-detail-meta' } },
        `Atomic number ${d.number} · average atomic mass ${d.mass} · ${d.group ? `group ${d.group}` : 'f-block'} · period ${d.period}`),
      h('div', { class: 'ex-details__grid' },
        h('div', {}, bohrSvg(symbol, d), h('p', { class: 'ex-details__cap' }, `Bohr model: ${d.shells.join(', ')}`)),
        h('dl', { class: 'ex-facts' },
          h('dt', {}, 'Electron configuration'), h('dd', { dataset: { testid: 'ex-detail-config' } }, d.configPretty),
          h('dt', {}, 'Noble-gas shorthand'), h('dd', { dataset: { testid: 'ex-detail-short' } }, d.shortConfiguration),
          h('dt', {}, 'Electrons in each shell'), h('dd', { dataset: { testid: 'ex-detail-shells' } }, d.shells.join(', ')),
          h('dt', {}, 'Common ions'), h('dd', { dataset: { testid: 'ex-detail-ions' } }, d.ions.length ? h('ul', { class: 'ex-chips' }, d.ions.map((i) => chip(i.text))) : 'None. This element rarely forms ions.'),
          h('dt', {}, 'Example compounds'), h('dd', { dataset: { testid: 'ex-detail-examples' } }, d.examples.length ? h('ul', { class: 'ex-chips' }, d.examples.map((c) => chip(prettyFormula(c)))) : 'None common.'),
          h('dt', {}, 'Trend values'), h('dd', { dataset: { testid: 'ex-detail-trends' } },
            TREND_IDS.map((id) => `${trendScale(id).label}: ${d.trends[id].text}`).join(' · ')))));
    onChange?.({ element: symbol });
  }

  const el = h('div', { class: 'ex-pt', dataset: { testid: 'ex-table' } },
    h('div', { class: 'ex-pt__bar' }, heatBar, viewBtn),
    sentence,
    h('div', { class: 'ex-scroll' }, grid, listWrap),
    readout, legend, details);

  const start = element ? findElement(element) : null;
  setHeat('none');
  if (start) select(start.symbol);
  else mount(details, h('p', { class: 'ex-details__empty', dataset: { testid: 'ex-detail-empty' } }, 'Select an element to see its electron configuration, Bohr model, common ions and compounds.'));
  return { el, destroy() {}, focusFirst: () => cells.get(focusSym)?.focus() };
}

/* ------------------------------------------------------------------ panel and page */

/**
 * The explorer as a block of DOM: tabs for Molecules and Periodic table, plus optional guiding questions.
 *   explorerPanel({ molecule?, element?, prompts?: string[], tab?, onChange?({ tab, molecule, element }) }) -> Node (with .destroy())
 * Also the Reference pane content for reference type 'explorer'.
 */
export function explorerPanel({ molecule = '', element = '', prompts = [], tab = '', onChange } = {}) {
  const state = { tab: tab === 'table' || tab === 'molecules' ? tab : (element && !molecule ? 'table' : 'molecules') };
  const tabs = {};
  const panes = {};
  const parts = {};
  const emit = (patch) => onChange?.({ ...state, ...patch });

  const makers = {
    molecules: () => moleculesTab({ molecule, onChange: (p) => { state.molecule = p.molecule; emit(p); } }),
    table: () => tableTab({ element, onChange: (p) => { state.element = p.element; emit(p); } }),
  };
  const list = [['molecules', 'Molecules'], ['table', 'Periodic table']];
  const uid = Math.random().toString(36).slice(2, 7);

  function open(id, focus = false) {
    state.tab = id;
    for (const [k] of list) {
      if (k === id && !parts[k]) { parts[k] = makers[k](); panes[k].append(parts[k].el); }
      tabs[k].setAttribute('aria-selected', String(k === id));
      tabs[k].tabIndex = k === id ? 0 : -1;
      panes[k].hidden = k !== id;
    }
    if (focus) tabs[id].focus();
    emit({ tab: id });
  }

  const tablist = h('div', { class: 'ex-tabs', role: 'tablist', 'aria-label': 'Explorer', on: { keydown: (e) => {
    const i = list.findIndex(([k]) => k === state.tab);
    let j = -1;
    if (e.key === 'ArrowRight') j = (i + 1) % list.length;
    else if (e.key === 'ArrowLeft') j = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = list.length - 1;
    if (j < 0) return;
    e.preventDefault();
    e.stopPropagation();
    open(list[j][0], true);
  } } }, list.map(([k, text]) => {
    tabs[k] = h('button', { type: 'button', class: 'ex-tab', role: 'tab', id: `ex-tab-${uid}-${k}`, 'aria-controls': `ex-pane-${uid}-${k}`, 'aria-selected': 'false', tabindex: '-1',
      dataset: { testid: `ex-tab-${k}` }, on: { click: () => open(k) } }, text);
    return tabs[k];
  }));
  for (const [k] of list) panes[k] = h('div', { class: 'ex-pane', role: 'tabpanel', id: `ex-pane-${uid}-${k}`, 'aria-labelledby': `ex-tab-${uid}-${k}`, hidden: true, dataset: { testid: `ex-pane-${k}` } });

  const qs = (Array.isArray(prompts) ? prompts : []).map((p) => String(p ?? '').trim()).filter(Boolean);
  const promptBox = qs.length
    ? h('section', { class: 'ex-prompts', 'aria-label': 'Guiding questions', dataset: { testid: 'ex-prompts' } },
      h('h3', { class: 'ex-prompts__title' }, 'Guiding questions'),
      h('ol', {}, qs.map((q) => h('li', {}, q))))
    : null;

  const root = h('div', { class: 'ex', dataset: { testid: 'explorer-panel' } }, promptBox, tablist, panes.molecules, panes.table);
  open(state.tab);
  root.destroy = () => { for (const p of Object.values(parts)) p.destroy?.(); };
  return root;
}

/** Page: ?view=explorer[&tab=table][&molecule=H2O][&element=Fe]. */
export function render(root, ctx, params = {}) {
  const sp = new URLSearchParams(location.search);
  const molecule = params.molecule || sp.get('molecule') || '';
  const element = params.element || sp.get('element') || '';
  const tab = params.tab || sp.get('tab') || '';
  const panel = explorerPanel({
    molecule, element, tab,
    onChange: (s) => {
      const url = new URL(location.href);
      url.search = '';
      url.searchParams.set('view', 'explorer');
      if (s.tab) url.searchParams.set('tab', s.tab);
      if (s.molecule) url.searchParams.set('molecule', s.molecule);
      if (s.element) url.searchParams.set('element', s.element);
      history.replaceState(null, '', url);
    },
  });
  mount(root, h('main', { class: 'explorer', dataset: { testid: 'explorer' } },
    h('div', { class: 'explorer__top' },
      h('a', { href: './', class: 'btn btn--subtle btn--sm', dataset: { testid: 'explorer-back' }, on: { click: (e) => { e.preventDefault(); ctx.navigate('landing'); } } }, icon('left', { size: 16 }), 'Back'),
      h('h1', { class: 'explorer__title' }, 'Molecule and periodic table explorer')),
    h('p', { class: 'explorer__lead' }, 'Turn molecules in 3D, check bond angles, lone pairs and polarity, and explore periodic trends.'),
    panel));
  return () => panel.destroy();
}

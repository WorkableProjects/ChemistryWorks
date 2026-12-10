// Local whiteboard for the tutor workspace: pen, eraser, colors, text, undo, clear, save as picture. One canvas on one screen
// (not shared in real time). Keyboard: focus the board, Space puts the pen down or up, arrow keys move it (Shift = bigger steps).
// Contract testids: csw-board, csw-canvas, csw-pen, csw-eraser, csw-text, csw-undo, csw-clear, csw-save, csw-describe.
// js/views/widgets/sketch-canvas.js (T06) is not used: this is a small separate board so the scheduler has no dependency on it.

import { h, mount, icon } from '../../ui.js';
import { COLORS, COLOR_LABELS, SIZES, createBoard, addStroke, addText, undo, clear, isEmpty, keyStep, clampPoint, describe } from '../../lib/cs-whiteboard.js';

const W = 960, H = 540;

export function whiteboard() {
  const board = createBoard();
  let tool = 'pen', color = 'ink', size = 'medium';
  let cur = null;              // stroke in progress
  let kbd = { x: W / 2, y: H / 2, down: false, stroke: null };
  const canvas = h('canvas', { class: 'csw-canvas', width: W, height: H, tabindex: '0', role: 'img', dataset: { testid: 'csw-canvas' },
    'aria-label': 'Whiteboard. Press Space to put the pen down or up and the arrow keys to move it.' });
  const ctx2d = canvas.getContext('2d');
  const live = h('p', { class: 'cs-hint', role: 'status', 'aria-live': 'polite', dataset: { testid: 'csw-describe' } }, describe(board));
  const cssVar = (name) => getComputedStyle(canvas).getPropertyValue(name).trim() || 'CanvasText';

  function drawItem(it) {
    if (it.type === 'text') {
      ctx2d.fillStyle = cssVar(COLORS[it.color]);
      ctx2d.font = `600 22px ${cssVar('--cs-font-body') || 'sans-serif'}`;
      ctx2d.textBaseline = 'middle';
      ctx2d.fillText(it.text, it.x, it.y);
      return;
    }
    const col = it.tool === 'eraser' ? cssVar('--cs-surface') : cssVar(COLORS[it.color]);
    const w = SIZES[it.size] * (it.tool === 'eraser' ? 4 : 1);
    ctx2d.strokeStyle = col; ctx2d.fillStyle = col; ctx2d.lineWidth = w; ctx2d.lineCap = 'round'; ctx2d.lineJoin = 'round';
    if (it.pts.length === 1) { ctx2d.beginPath(); ctx2d.arc(it.pts[0][0], it.pts[0][1], w / 2, 0, Math.PI * 2); ctx2d.fill(); return; }
    ctx2d.beginPath();
    it.pts.forEach(([x, y], i) => (i ? ctx2d.lineTo(x, y) : ctx2d.moveTo(x, y)));
    ctx2d.stroke();
  }
  function redraw() {
    ctx2d.fillStyle = cssVar('--cs-surface');
    ctx2d.fillRect(0, 0, W, H);
    board.items.forEach(drawItem);
    if (cur) drawItem(cur);
    if (kbd.active) { // the keyboard pen position
      ctx2d.strokeStyle = cssVar('--cs-accent-ink'); ctx2d.lineWidth = 2;
      ctx2d.strokeRect(kbd.x - 6, kbd.y - 6, 12, 12);
      if (kbd.down) { ctx2d.fillStyle = cssVar('--cs-accent-ink'); ctx2d.fillRect(kbd.x - 3, kbd.y - 3, 6, 6); }
    }
  }
  const sync = () => { live.textContent = describe(board); undoBtn.disabled = isEmpty(board); clearBtn.disabled = isEmpty(board); redraw(); };
  const at = (e) => { const r = canvas.getBoundingClientRect(); return clampPoint((e.clientX - r.left) * (W / r.width), (e.clientY - r.top) * (H / r.height), W, H); };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    canvas.setPointerCapture?.(e.pointerId);
    cur = { type: 'stroke', tool, color, size, pts: [at(e)] };
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => { if (!cur) return; cur.pts.push(at(e)); redraw(); });
  const end = () => { if (!cur) return; addStroke(board, cur); cur = null; sync(); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  // Keyboard drawing
  canvas.addEventListener('focus', () => { kbd.active = true; redraw(); });
  canvas.addEventListener('blur', () => { endKbdStroke(); kbd.active = false; redraw(); });
  function endKbdStroke() { if (kbd.stroke) { addStroke(board, kbd.stroke); kbd.stroke = null; sync(); } kbd.down = false; }
  canvas.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (kbd.down) endKbdStroke();
      else { kbd.down = true; kbd.stroke = { type: 'stroke', tool, color, size, pts: [[kbd.x, kbd.y]] }; redraw(); }
      return;
    }
    const step = keyStep(e.key, e.shiftKey);
    if (!step) return;
    e.preventDefault();
    [kbd.x, kbd.y] = clampPoint(kbd.x + step[0], kbd.y + step[1], W, H);
    if (kbd.down && kbd.stroke) { kbd.stroke.pts.push([kbd.x, kbd.y]); const keep = cur; cur = kbd.stroke; redraw(); cur = keep; } else redraw();
  });

  const toolBtn = (id, label, ic, testid) => h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', 'aria-pressed': String(tool === id), dataset: { testid },
    on: { click: () => { tool = id; paintTools(); } } }, icon(ic, { size: 16 }), label);
  const penBtn = toolBtn('pen', 'Pen', 'pencil', 'csw-pen');
  const eraserBtn = toolBtn('eraser', 'Eraser', 'x', 'csw-eraser');
  const colorBtns = Object.keys(COLORS).map((k) => h('button', { type: 'button', class: ['csw-swatch', `csw-swatch--${k}`], 'aria-label': COLOR_LABELS[k], title: COLOR_LABELS[k], 'aria-pressed': String(color === k),
    on: { click: () => { color = k; tool = 'pen'; paintTools(); } } }));
  const sizeSel = h('select', { class: 'cs-select csw-size', 'aria-label': 'Line thickness', on: { change: () => { size = sizeSel.value; } } },
    ...Object.keys(SIZES).map((k) => h('option', { value: k, selected: k === size }, k[0].toUpperCase() + k.slice(1))));
  function paintTools() {
    penBtn.setAttribute('aria-pressed', String(tool === 'pen')); eraserBtn.setAttribute('aria-pressed', String(tool === 'eraser'));
    colorBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(Object.keys(COLORS)[i] === color && tool === 'pen')));
  }
  const textIn = h('input', { class: 'cs-input csw-text', maxlength: 80, placeholder: 'Type a note, then Add', 'aria-label': 'Text to add to the board', dataset: { testid: 'csw-text' },
    on: { keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addNote(); } } } });
  function addNote() {
    if (!addText(board, { x: kbd.active || kbd.x !== W / 2 ? kbd.x : 40, y: kbd.y !== H / 2 ? kbd.y : 40 + (board.items.filter((i) => i.type === 'text').length % 12) * 36, text: textIn.value, color })) return;
    textIn.value = ''; sync();
  }
  const undoBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', disabled: true, dataset: { testid: 'csw-undo' }, on: { click: () => { undo(board); sync(); } } }, 'Undo');
  const clearBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', disabled: true, dataset: { testid: 'csw-clear' }, on: { click: () => { clear(board); sync(); } } }, 'Clear board');
  const saveBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'csw-save' }, on: { click: () => {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: 'whiteboard.png', hidden: true });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  } } }, icon('download', { size: 16 }), 'Save picture');

  const el = h('section', { class: 'csw-board', 'aria-label': 'Whiteboard', dataset: { testid: 'csw-board' } },
    h('p', { class: 'cs-hint' }, 'Draw together on one screen. This board stays on this device and is not saved.'),
    h('div', { class: 'csw-tools', role: 'toolbar', 'aria-label': 'Whiteboard tools' }, penBtn, eraserBtn, h('span', { class: 'csw-colors', role: 'group', 'aria-label': 'Color' }, ...colorBtns), sizeSel,
      textIn, h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', on: { click: addNote } }, 'Add text'), undoBtn, clearBtn, saveBtn),
    h('div', { class: 'csw-frame' }, canvas), live);
  // Redraw when the theme or accent changes (colors are read from the tokens each time).
  const mo = new MutationObserver(redraw);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent', 'class'] });
  requestAnimationFrame(redraw);
  el.destroy = () => mo.disconnect();
  return el;
}

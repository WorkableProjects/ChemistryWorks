// Chem Scheduler tutor workspace: the local whiteboard's data model. No DOM. Nothing is sent anywhere: the board is one canvas on
// one screen ("Draw together on one screen"). Colors are token names resolved by the view, so dark mode and accents just work.

export const COLORS = { ink: '--cs-text', accent: '--cs-accent', danger: '--cs-danger', booked: '--cs-booked', success: '--cs-success' };
export const COLOR_LABELS = { ink: 'Ink', accent: 'Teal', danger: 'Red', booked: 'Navy', success: 'Green' };
export const SIZES = { thin: 2, medium: 4, thick: 8 };
export const MAX_ITEMS = 500;
export const MAX_POINTS = 4000;
export const MAX_TEXT = 80;

export const createBoard = () => ({ items: [] });

function push(board, item) {
  board.items.push(item);
  if (board.items.length > MAX_ITEMS) board.items.shift();
  return item;
}
/** A freehand line. tool: 'pen' | 'eraser'. pts: [[x, y], ...] in canvas pixels. A single point is a dot. */
export function addStroke(board, { tool = 'pen', color = 'ink', size = 'medium', pts }) {
  const clean = (Array.isArray(pts) ? pts : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).slice(0, MAX_POINTS)
    .map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  if (!clean.length) return null;
  return push(board, { type: 'stroke', tool: tool === 'eraser' ? 'eraser' : 'pen', color: COLORS[color] ? color : 'ink', size: SIZES[size] ? size : 'medium', pts: clean });
}
export function addText(board, { x, y, text, color = 'ink' }) {
  const t = String(text || '').trim().slice(0, MAX_TEXT);
  if (!t || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return push(board, { type: 'text', x: Math.round(x), y: Math.round(y), text: t, color: COLORS[color] ? color : 'ink' });
}
export const undo = (board) => board.items.pop() || null;
export const clear = (board) => { const n = board.items.length; board.items.length = 0; return n; };
export const isEmpty = (board) => board.items.length === 0;

/** Keyboard drawing: arrow keys move the pen by 8 px (24 with Shift). -> [dx, dy] or null. */
export function keyStep(key, shift = false) {
  const n = shift ? 24 : 8;
  return { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[key] || null;
}
export const clampPoint = (x, y, w, h) => [Math.min(w, Math.max(0, x)), Math.min(h, Math.max(0, y))];

/** Text alternative for the drawing: what is on the board in words. */
export function describe(board) {
  const pen = board.items.filter((i) => i.type === 'stroke' && i.tool === 'pen').length;
  const texts = board.items.filter((i) => i.type === 'text');
  if (!board.items.length) return 'The whiteboard is empty.';
  const parts = [];
  if (pen) parts.push(`${pen} drawn line${pen === 1 ? '' : 's'}`);
  if (texts.length) parts.push(`${texts.length} text note${texts.length === 1 ? '' : 's'}: ${texts.map((t) => `"${t.text}"`).join(', ')}`);
  return `The whiteboard has ${parts.join(' and ') || 'only erased marks'}.`;
}

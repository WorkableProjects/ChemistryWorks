import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBoard, addStroke, addText, undo, clear, isEmpty, keyStep, clampPoint, describe, MAX_ITEMS, COLORS } from '../../js/lib/cs-whiteboard.js';

test('strokes: cleaned, bad input ignored, unknown color and size fall back', () => {
  const b = createBoard();
  assert.equal(addStroke(b, { pts: [] }), null);
  assert.equal(addStroke(b, { pts: [['a', 1]] }), null);
  const s = addStroke(b, { color: 'nope', size: 'huge', tool: 'laser', pts: [[1.234, 2.999], [3, 4]] });
  assert.deepEqual([s.color, s.size, s.tool, s.pts[0]], ['ink', 'medium', 'pen', [1.2, 3]]);
  assert.equal(b.items.length, 1);
  assert.equal(addStroke(b, { tool: 'eraser', pts: [[0, 0]] }).tool, 'eraser');
});

test('text notes are trimmed and capped; undo and clear', () => {
  const b = createBoard();
  assert.equal(addText(b, { x: 1, y: 2, text: '   ' }), null);
  assert.equal(addText(b, { x: NaN, y: 2, text: 'hi' }), null);
  assert.equal(addText(b, { x: 1, y: 2, text: 'x'.repeat(200) }).text.length, 80);
  addStroke(b, { pts: [[1, 1]] });
  assert.equal(undo(b).type, 'stroke');
  assert.equal(b.items.length, 1);
  assert.equal(clear(b), 1);
  assert.equal(isEmpty(b), true);
  assert.equal(undo(b), null);
});

test('the board keeps at most MAX_ITEMS items', () => {
  const b = createBoard();
  for (let i = 0; i < MAX_ITEMS + 5; i++) addStroke(b, { pts: [[i, i]] });
  assert.equal(b.items.length, MAX_ITEMS);
  assert.equal(b.items[0].pts[0][0], 5);
});

test('keyboard steps and clamping', () => {
  assert.deepEqual(keyStep('ArrowLeft'), [-8, 0]);
  assert.deepEqual(keyStep('ArrowDown', true), [0, 24]);
  assert.equal(keyStep('a'), null);
  assert.deepEqual(clampPoint(-5, 900, 960, 540), [0, 540]);
});

test('description lists the board in words; every color is a design token', () => {
  const b = createBoard();
  assert.equal(describe(b), 'The whiteboard is empty.');
  addStroke(b, { pts: [[1, 1], [2, 2]] });
  addText(b, { x: 1, y: 1, text: 'n = m / M' });
  assert.equal(describe(b), 'The whiteboard has 1 drawn line and 1 text note: "n = m / M".');
  assert.ok(Object.values(COLORS).every((v) => v.startsWith('--cs-')));
});

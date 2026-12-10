import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSequence, SEQUENCES, globalRows, isTypingTarget, registerShortcuts, runShortcutAction, overlayModel } from '../../js/lib/shortcuts.js';

test('G then L completes within the timeout', () => {
  const s = createSequence();
  assert.equal(s.press('g', 1000).state, 'start');
  assert.ok(s.armed);
  const r = s.press('l', 1500);
  assert.equal(r.state, 'done');
  assert.equal(r.entry.action, 'library');
  assert.ok(!s.armed);
});

test('G G is grading, and the sequence can start again right away', () => {
  const s = createSequence();
  s.press('g', 0);
  assert.equal(s.press('G', 100).entry.action, 'grading');
  assert.equal(s.press('g', 200).state, 'start');
});

test('a late second key, or one outside the map, does not complete', () => {
  const s = createSequence({ timeout: 1000 });
  s.press('g', 0);
  assert.equal(s.press('l', 2000).state, 'none', 'timed out');
  s.press('g', 3000);
  assert.equal(s.press('z', 3100).state, 'none', 'not a shortcut');
  assert.ok(!s.armed);
  assert.equal(s.press('l', 3200).state, 'none', 'L alone does nothing');
});

test('every documented sequence is in the map', () => {
  const want = { g: 'grading', l: 'library', b: 'builder', c: 'classes', h: 'home', s: 'scheduler', k: 'gradebook' };
  for (const [k, a] of Object.entries(want)) assert.equal(SEQUENCES[k].action, a);
});

test('the overlay lists teacher sequences only for teacher screens', () => {
  const student = globalRows({ admin: false }).map((r) => r.keys.join(' '));
  const admin = globalRows({ admin: true }).map((r) => r.keys.join(' '));
  assert.ok(student.includes('G then H'));
  assert.ok(!student.includes('G then L'));
  for (const k of ['G then G', 'G then L', 'G then B', 'G then C', 'G then H', 'G then S', 'G then K']) assert.ok(admin.includes(k), k);
  assert.ok(admin.includes('?'));
});

test('typing targets are ignored', () => {
  assert.ok(isTypingTarget({ tagName: 'INPUT' }));
  assert.ok(isTypingTarget({ tagName: 'TEXTAREA' }));
  assert.ok(isTypingTarget({ tagName: 'DIV', isContentEditable: true }));
  assert.ok(!isTypingTarget({ tagName: 'BUTTON' }));
  assert.ok(!isTypingTarget(null));
});

test('registered screens: latest wins, unregister restores, page rows reach the overlay', () => {
  const calls = [];
  const offA = registerShortcuts({ actions: { home: () => calls.push('a') } });
  const offB = registerShortcuts({ admin: true, actions: { home: () => calls.push('b'), grading: () => calls.push('g') }, page: { title: 'Panel', rows: [{ keys: ['X'], text: 'x' }] } });
  assert.equal(runShortcutAction('home'), true);
  assert.equal(runShortcutAction('grading'), true);
  assert.equal(runShortcutAction('nothing'), false);
  assert.deepEqual(calls, ['b', 'g']);
  const m = overlayModel([{ title: 'Extra', rows: [{ keys: ['Y'], text: 'y' }] }, { title: 'Empty', rows: [] }]);
  assert.deepEqual(m.pages.map((p) => p.title), ['Panel', 'Extra']);
  assert.ok(m.global.some((r) => r.keys.join(' ') === 'G then L'));
  offB();
  runShortcutAction('home');
  assert.equal(calls.at(-1), 'a');
  assert.ok(!overlayModel().global.some((r) => r.keys.join(' ') === 'G then L'));
  offA();
  assert.equal(runShortcutAction('home'), false);
});

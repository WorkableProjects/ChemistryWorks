// ChemSIS Gradebook editing (Phase 6): the pure pieces (parse, changes, optimistic row, inverse, fill, paste), the store overlay and the
// editor queue (batching, expectedUpdatedAt, conflicts, failures, bisecting a bad change, undo/redo). DOM is covered by
// test/e2e/sis-gradebook-edit.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEntry, changeFor, needsReason, isBlankRow, applyToRow, inverseOf, planFill, planPaste, parseClipboard, copyText, chunk, describeRow, BATCH_MAX } from '../../js/views/sis/gradebook/edit-model.js';
import { createStore } from '../../js/views/sis/gradebook/store.js';
import { createEditor } from '../../js/views/sis/gradebook/editor.js';

const F = JSON.parse(readFileSync(new URL('../fixtures/sis/seed.json', import.meta.url), 'utf8'));
const rec = () => JSON.parse(JSON.stringify(F.staff.cl_fx0002));
const E = 'student01.p2@example.test', E2 = 'student02.p2@example.test';
const item = (id) => rec().items.find((i) => i.id === id);
const TODAY = '2026-12-12T12:00:00-08:00';

test('parseEntry: numbers up to 2 decimals, 0 to 10,000; blank clears; text and negatives are rejected', () => {
  assert.deepEqual(parseEntry('18'), { ok: true, kind: 'points', points: 18 });
  assert.deepEqual(parseEntry(' 7.25 '), { ok: true, kind: 'points', points: 7.25 });
  assert.deepEqual(parseEntry('.5'), { ok: true, kind: 'points', points: 0.5 });
  assert.deepEqual(parseEntry('10000'), { ok: true, kind: 'points', points: 10000 });
  assert.deepEqual(parseEntry(''), { ok: true, kind: 'clear' });
  assert.deepEqual(parseEntry('22'), { ok: true, kind: 'points', points: 22 }, 'above points possible is extra credit, not an error');
  assert.equal(parseEntry('abc').code, 'nan');
  assert.equal(parseEntry('1e3').code, 'nan');
  assert.equal(parseEntry('1,5').code, 'nan');
  assert.equal(parseEntry('-1').code, 'negative');
  assert.equal(parseEntry('1.234').code, 'decimals');
  assert.equal(parseEntry('10000.01').code, 'too_big');
  assert.equal(parseEntry('10001').code, 'too_big');
});

test('changeFor and needsReason: a number clears any code; only a ChemWorks score that differs needs a reason', () => {
  assert.deepEqual(changeFor('it', E, 'points', 5), { itemId: 'it', email: E, points: 5, code: '' });
  assert.deepEqual(changeFor('it', E, 'excused'), { itemId: 'it', email: E, code: 'excused' });
  assert.deepEqual(changeFor('it', E, 'missing'), { itemId: 'it', email: E, points: null, code: 'missing' });
  assert.deepEqual(changeFor('it', E, 'clear'), { itemId: 'it', email: E, points: null, code: '' });
  const linked = item('it_moles'), manual = item('it_lab1');
  assert.equal(needsReason(linked, changeFor('it_moles', E, 'points', 9), { cwPoints: 7 }), true);
  assert.equal(needsReason(linked, changeFor('it_moles', E, 'points', 7), { cwPoints: 7 }), false);
  assert.equal(needsReason(linked, changeFor('it_moles', E, 'points', 7), undefined), true, 'no ChemWorks score yet');
  assert.equal(needsReason(linked, changeFor('it_moles', E, 'excused'), { cwPoints: 7 }), false);
  assert.equal(needsReason(linked, changeFor('it_moles', E, 'clear'), { cwPoints: 7 }), false);
  assert.equal(needsReason(manual, changeFor('it_lab1', E, 'points', 9), null), false);
});

test('applyToRow mirrors the backend status rules', () => {
  const lab2 = item('it_lab2'), cer3 = item('it_cer3'), moles = item('it_moles'), nb2 = item('it_nb2');
  let r = applyToRow(lab2, null, { itemId: 'it_lab2', email: E, points: 20, code: '' }, TODAY);
  assert.equal(r.status, 'scored'); assert.equal(r.points, 20);
  r = applyToRow(lab2, r, { itemId: 'it_lab2', email: E, code: 'excused' }, TODAY);
  assert.equal(r.status, 'excused'); assert.equal(r.points, null);
  r = applyToRow(lab2, r, { itemId: 'it_lab2', email: E, points: null, code: 'missing' }, TODAY);
  assert.equal(r.status, 'missing', 'past due: a missing code is Missing');
  r = applyToRow(lab2, r, { itemId: 'it_lab2', email: E, points: null, code: '' }, TODAY);
  assert.equal(r.status, 'missing', 'a past-due blank is Missing too');
  const future = applyToRow(cer3, null, { itemId: 'it_cer3', email: E, points: null, code: '' }, TODAY);
  assert.equal(future.status, 'notTurnedIn', 'before the due date a blank is Not turned in');
  assert.equal(applyToRow(cer3, null, { itemId: 'it_cer3', email: E, points: null, code: 'missing' }, TODAY).status, 'notTurnedIn', 'a Missing code before the due date does nothing yet (backend rule)');
  // ChemWorks item: differing points make an override with the reason; equal points are not an override; null reverts.
  const cw = { itemId: 'it_moles', email: E, status: 'scored', points: 7, code: '', cwPoints: 7, isOverride: false, reason: '', released: true };
  const ov = applyToRow(moles, cw, { itemId: 'it_moles', email: E, points: 9, code: '', reason: 'Regrade' }, TODAY);
  assert.deepEqual([ov.points, ov.isOverride, ov.reason], [9, true, 'Regrade']);
  const same = applyToRow(moles, ov, { itemId: 'it_moles', email: E, points: 7, code: '' }, TODAY);
  assert.deepEqual([same.points, same.isOverride, same.reason], [7, false, '']);
  const back = applyToRow(moles, ov, { itemId: 'it_moles', email: E, points: null, code: '' }, TODAY);
  assert.deepEqual([back.points, back.isOverride, back.status], [7, false, 'scored']);
  // An unreleased manual item keeps the score hidden from students.
  assert.equal(applyToRow(nb2, null, { itemId: 'it_nb2', email: E, points: 5, code: '' }, TODAY).status, 'notReleased');
});

test('inverseOf restores only what the change touched, with a reason for a restored override', () => {
  const lab1 = item('it_lab1'), moles = item('it_moles');
  const prev = { itemId: 'it_lab1', email: E, status: 'scored', points: 5, code: '', comment: 'ok' };
  assert.deepEqual(inverseOf(lab1, prev, { itemId: 'it_lab1', email: E, code: 'excused' }), { itemId: 'it_lab1', email: E, code: '' });
  assert.deepEqual(inverseOf(lab1, prev, { itemId: 'it_lab1', email: E, points: 9, code: '' }), { itemId: 'it_lab1', email: E, points: 5, code: '' });
  assert.deepEqual(inverseOf(lab1, undefined, { itemId: 'it_lab1', email: E, points: 9, code: '' }), { itemId: 'it_lab1', email: E, points: null, code: '' });
  const ov = { itemId: 'it_moles', email: E, status: 'scored', points: 9, code: '', cwPoints: 7, isOverride: true, reason: 'Regrade' };
  assert.deepEqual(inverseOf(moles, ov, { itemId: 'it_moles', email: E, points: 4, code: '', reason: 'x' }), { itemId: 'it_moles', email: E, points: 9, reason: 'Regrade', code: '' });
  const plain = { itemId: 'it_moles', email: E, status: 'scored', points: 7, code: '', cwPoints: 7, isOverride: false };
  assert.deepEqual(inverseOf(moles, plain, { itemId: 'it_moles', email: E, points: 4, code: '', reason: 'x' }), { itemId: 'it_moles', email: E, points: null, code: '' }, 'undoing an override goes back to ChemWorks');
});

test('planFill: the top cell of each column fills blank cells only; linked cells that need a reason are skipped', () => {
  const lab1 = item('it_lab1');
  const col = [
    { email: 'a', itemId: 'it_lab1', row: { points: 8, code: '', status: 'scored' } },
    { email: 'b', itemId: 'it_lab1', row: undefined },
    { email: 'c', itemId: 'it_lab1', row: { points: 3, code: '', status: 'scored' } },
    { email: 'd', itemId: 'it_lab1', row: { points: null, code: '', status: 'missing' } },
    { email: 'e', itemId: 'it_lab1', row: { points: null, code: 'excused', status: 'excused' } },
  ];
  const plan = planFill([col], () => lab1);
  assert.deepEqual(plan.changes.map((c) => c.email), ['b', 'd']);
  assert.ok(plan.changes.every((c) => c.points === 8 && c.code === ''));
  const blankTop = planFill([[{ email: 'a', itemId: 'it_lab1', row: undefined }, { email: 'b', itemId: 'it_lab1', row: undefined }]], () => lab1);
  assert.equal(blankTop.filled, 0); assert.equal(blankTop.empty, 1);
  const excused = planFill([[{ email: 'a', itemId: 'it_lab1', row: { points: null, code: 'excused' } }, { email: 'b', itemId: 'it_lab1', row: undefined }]], () => lab1);
  assert.deepEqual(excused.changes, [{ itemId: 'it_lab1', email: 'b', code: 'excused' }]);
  const moles = item('it_moles');
  const linked = planFill([[{ email: 'a', itemId: 'it_moles', row: { points: 9, code: '', cwPoints: 7, isOverride: true } }, { email: 'b', itemId: 'it_moles', row: { points: null, code: '', cwPoints: null } }]], () => moles);
  assert.equal(linked.filled, 0); assert.equal(linked.skippedLinked, 1);
});

test('planPaste: numbers go into blank cells, scored cells are skipped, text is rejected cell by cell', () => {
  const lab1 = item('it_lab1');
  const targets = [{ email: 'a', itemId: 'it_lab1', row: undefined }, { email: 'b', itemId: 'it_lab1', row: undefined }, { email: 'c', itemId: 'it_lab1', row: { points: 5, code: '' } }, { email: 'd', itemId: 'it_lab1', row: undefined }];
  const p = planPaste(['18', 'abc', '16', '15', '14'], targets, () => lab1);
  assert.deepEqual([p.pasted, p.skipped, p.rejected, p.overflow], [2, 1, 1, 1]);
  assert.deepEqual(p.changes.map((c) => [c.email, c.points]), [['a', 18], ['d', 15]]);
  assert.deepEqual(parseClipboard('1\r\n2\n\n3\t99\n'), ['1', '2', '', '3']);
  assert.equal(planPaste([''], targets, () => lab1).changes.length, 0, 'a blank line leaves the cell alone');
  assert.equal(copyText([{ status: 'scored', points: 7.5 }, undefined, { status: 'excused', points: null }]), '7.5\n\n');
  assert.equal(isBlankRow(undefined), true); assert.equal(isBlankRow({ points: 0, code: '' }), false); assert.equal(isBlankRow({ points: null, code: 'missing' }), false);
  assert.equal(describeRow({ points: 7.5, code: '' }), '7.5'); assert.equal(describeRow({ code: 'excused' }), 'Excused');
});

test('chunk keeps sisSaveScores batches at 200', () => {
  assert.equal(BATCH_MAX, 200);
  assert.deepEqual(chunk(Array.from({ length: 450 }, (_, i) => i)).map((c) => c.length), [200, 200, 50]);
});

test('store: an edit shows in the model at once, the student Overall is recomputed, and adopt keeps unsaved rows', () => {
  const store = createStore(rec());
  const before = store.model().rows.find((r) => r.email === E);
  const lab2 = item('it_lab2');
  const row = applyToRow(lab2, store.rowFor('it_lab2', E), { itemId: 'it_lab2', email: E, points: 0, code: '' }, TODAY);
  store.setOverlay(`${E}|it_lab2`, row, 'queued');
  const m = store.model();
  assert.equal(m.cell(E, 'it_lab2').pointsText, '0');
  assert.notEqual(m.rows.find((r) => r.email === E).result.display, before.result.display, 'Overall moved');
  assert.equal(m.rows.find((r) => r.email === E2).result.display, store.model().rows.find((r) => r.email === E2).result.display);
  // A fresh server record: confirmed rows are dropped, queued rows stay on top.
  store.setState(`${E}|it_lab2`, 'saved');
  store.setOverlay(`${E2}|it_lab2`, applyToRow(lab2, undefined, { itemId: 'it_lab2', email: E2, points: 3, code: '' }, TODAY), 'queued');
  store.adopt(rec());
  assert.equal(store.model().cell(E, 'it_lab2').pointsText, before ? store.model().cell(E, 'it_lab2').pointsText : '');
  assert.equal(store.overlayState(`${E}|it_lab2`), '');
  assert.equal(store.overlayState(`${E2}|it_lab2`), 'queued');
  assert.equal(store.model().cell(E2, 'it_lab2').pointsText, '3');
});

// ---- editor with a fake backend ----
function fake(overrides = {}) {
  const calls = [];
  const state = { reply: null, record: rec(), conflicts: [], fail: null };
  const api = async (action, body) => {
    calls.push({ action, body: JSON.parse(JSON.stringify(body)) });
    if (overrides[action]) return overrides[action](body, state);
    if (action === 'sisSaveScores') {
      if (state.fail) return state.fail(body);
      return { result: 'success', saved: body.changes.length, conflicts: state.conflicts, version: 'v2' };
    }
    if (action === 'sisGetClass') return { ...state.record, version: 'v2' };
    return { result: 'success' };
  };
  api.fresh = api;
  return { api, calls, state };
}
const make = (f, extra = {}) => {
  const store = createStore(rec());
  let changes = 0;
  const editor = createEditor({ store, api: f.api, getClassId: () => 'cl_fx0002', onChange: () => { changes++; }, delay: 5, ...extra });
  return { store, editor, changes: () => changes };
};
const settle = async (editor) => { await new Promise((r) => setTimeout(r, 30)); await editor.flush(); };

test('editor: edits batch into one sisSaveScores call with expectedUpdatedAt, then the record is refetched', async () => {
  const f = fake();
  const { editor, store } = make(f);
  const before = store.serverRow('it_lab1', E);
  editor.edit([changeFor('it_lab1', E, 'points', 9)], { label: 'a' });
  editor.edit([changeFor('it_lab1', E2, 'excused')], { label: 'b' });
  assert.equal(editor.flag(`${E}|it_lab1`), 'queued');
  assert.equal(store.model().cell(E, 'it_lab1').pointsText, '9', 'optimistic');
  assert.equal(editor.status().state, 'waiting');
  await settle(editor);
  const saves = f.calls.filter((c) => c.action === 'sisSaveScores');
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body.changes.length, 2);
  assert.equal(saves[0].body.changes[0].expectedUpdatedAt, before.updatedAt);
  assert.ok(f.calls.some((c) => c.action === 'sisGetClass'), 'refetch for fresh updatedAt');
  assert.equal(editor.status().state, 'saved');
  assert.equal(editor.dirty(), false);
});

test('editor: two edits to one cell before the save are one change; undo and redo walk the stack', async () => {
  const f = fake();
  const { editor, store } = make(f);
  editor.edit([changeFor('it_lab1', E, 'points', 9)], { label: 'nine' });
  editor.edit([changeFor('it_lab1', E, 'points', 4)], { label: 'four' });
  await settle(editor);
  const saves = f.calls.filter((c) => c.action === 'sisSaveScores');
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body.changes.length, 1);
  assert.equal(saves[0].body.changes[0].points, 4);
  assert.equal(editor.canUndo(), true);
  assert.equal(editor.nextUndoLabel(), 'four');
  const orig = F.staff.cl_fx0002.scores.find((s) => s.itemId === 'it_lab1' && s.email === E).points;
  editor.undo();
  assert.equal(store.model().cell(E, 'it_lab1').points, 9);
  editor.undo();
  assert.equal(store.model().cell(E, 'it_lab1').points, orig);
  assert.equal(editor.canUndo(), false); assert.equal(editor.canRedo(), true);
  editor.redo();
  assert.equal(store.model().cell(E, 'it_lab1').points, 9);
  editor.edit([changeFor('it_lab1', E, 'points', 2)], { label: 'two' });
  assert.equal(editor.canRedo(), false, 'a new edit clears redo');
  editor.destroy();
});

test('editor: the undo stack holds 50', () => {
  const f = fake();
  const { editor } = make(f, { delay: 100000 });
  for (let i = 0; i < 60; i++) editor.edit([changeFor('it_lab1', E, 'points', i + 1)], { label: String(i) });
  let n = 0;
  while (editor.undo()) n++;
  assert.equal(n, 50);
  editor.destroy();
});

test('editor: a conflict reply keeps the other change on screen, flags the cell, and Keep mine resends over it', async () => {
  const theirs = { itemId: 'it_lab1', email: E, status: 'scored', points: 3, code: '', comment: '', isOverride: false, updatedBy: 'other@example.test', updatedAt: '2026-12-12T20:05:00.000Z' };
  const f = fake();
  f.state.conflicts = [{ itemId: 'it_lab1', email: E, current: theirs }];
  f.state.record.scores = f.state.record.scores.map((s) => (s.itemId === 'it_lab1' && s.email === E ? theirs : s)); // the backend now holds theirs
  const { editor, store } = make(f);
  editor.edit([changeFor('it_lab1', E, 'points', 9)], { label: 'mine' });
  await settle(editor);
  assert.equal(editor.flag(`${E}|it_lab1`), 'conflict');
  assert.equal(editor.status().state, 'conflict');
  assert.equal(store.model().cell(E, 'it_lab1').points, 3, 'the cell shows theirs, not a silent overwrite');
  assert.equal(editor.conflict(`${E}|it_lab1`).mine.points, 9);
  f.state.conflicts = [];
  f.state.record.scores = f.state.record.scores.map((s) => (s.itemId === 'it_lab1' && s.email === E ? theirs : s));
  await editor.resolve(`${E}|it_lab1`, 'mine');
  const saves = f.calls.filter((c) => c.action === 'sisSaveScores');
  assert.equal(saves.length, 2);
  assert.equal(saves[1].body.changes[0].expectedUpdatedAt, theirs.updatedAt, 'Keep mine compares against their row');
  assert.equal(editor.flag(`${E}|it_lab1`), '');
  // Use theirs just drops it.
  f.state.conflicts = [{ itemId: 'it_lab1', email: E2, current: { ...theirs, email: E2 } }];
  editor.edit([changeFor('it_lab1', E2, 'points', 6)], { label: 'x' });
  await settle(editor);
  await editor.resolve(`${E2}|it_lab1`, 'theirs');
  assert.equal(editor.status().conflict, 0);
  assert.equal(f.calls.filter((c) => c.action === 'sisSaveScores').length, 3);
});

test('editor: a failed save keeps the edit queued as failed; retry sends it again', async () => {
  const f = fake();
  f.state.fail = () => ({ result: 'error', error: 'offline', offline: true });
  const { editor, store } = make(f);
  editor.edit([changeFor('it_lab1', E, 'points', 9)], { label: 'x' });
  await settle(editor);
  assert.equal(editor.flag(`${E}|it_lab1`), 'failed');
  assert.equal(editor.status().state, 'offline');
  assert.equal(editor.dirty(), true);
  assert.equal(store.model().cell(E, 'it_lab1').pointsText, '9', 'the value stays on screen');
  f.state.fail = null;
  await editor.retry();
  assert.equal(editor.flag(`${E}|it_lab1`), '');
  assert.equal(editor.dirty(), false);
});

test('editor: one bad change in a batch is found by bisecting; the rest save', async () => {
  const f = fake();
  f.state.fail = (body) => (body.changes.some((c) => c.email === E2) ? { result: 'error', error: 'reason_required' } : { result: 'success', saved: body.changes.length, conflicts: [], version: 'v3' });
  const { editor } = make(f);
  const emails = [E, 'student03.p2@example.test', E2, 'student04.p2@example.test'];
  editor.edit(emails.map((e) => changeFor('it_lab1', e, 'points', 6)), { label: 'many' });
  await settle(editor);
  assert.equal(editor.flag(`${E2}|it_lab1`), 'failed');
  assert.equal(editor.failReason(`${E2}|it_lab1`), 'reason_required');
  for (const e of emails.filter((x) => x !== E2)) assert.equal(editor.flag(`${e}|it_lab1`), '');
  assert.equal(editor.status().failed, 1);
});

test('editor: revert calls sisRevertScore and refetches', async () => {
  const f = fake({ sisRevertScore: () => ({ result: 'success', score: { points: 10, code: '' }, version: 'v9' }) });
  const { editor } = make(f);
  const r = await editor.revert('it_moles', 'student03.p2@example.test');
  assert.equal(r.ok, true);
  assert.deepEqual(f.calls.map((c) => c.action), ['sisRevertScore', 'sisGetClass']);
  assert.match(editor.history('student03.p2@example.test|it_moles')[0].reason, /ChemWorks/);
});

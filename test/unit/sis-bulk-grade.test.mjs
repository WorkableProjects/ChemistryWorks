// ChemSIS bulk grading model (js/views/sis/bulk/model.js): who a grade applies to, the sisSaveScores change shapes, validation, chunking, undo.
// Data: test/fixtures/sis/seed.json (the sisGetClass reply per class).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MAX_CHANGES, statusOf, countByStatus, pickTargets, parsePoints, validateGrade, needsReason, buildChanges, buildUndo, withExpected, chunk, mergeReplies, allowsExtraCredit,
} from '../../js/views/sis/bulk/model.js';

const F = JSON.parse(fs.readFileSync(new URL('../fixtures/sis/seed.json', import.meta.url), 'utf8'));
const CLASS_IDS = Object.keys(F.staff);
const rec = F.staff[CLASS_IDS[0]];
const item = (id) => rec.items.find((i) => i.id === id);
const rowsOf = (id) => rec.scores.filter((r) => r.itemId === id);
const norm = (s) => ({ scored: 'scored', missing: 'missing', notTurnedIn: 'notturnedin', excused: 'excused', notReleased: 'unreleased' })[s];

test('statusOf normalises backend statuses', () => {
  assert.equal(statusOf({ status: 'notTurnedIn' }), 'notturnedin');
  assert.equal(statusOf({ status: 'notReleased' }), 'unreleased');
  assert.equal(statusOf({ status: 'excused' }), 'excused');
  assert.equal(statusOf({ status: 'scored' }), 'scored');
  assert.equal(statusOf({}), 'notturnedin');
});

test('targets by each status match the fixture rows, for every item in every class', () => {
  let seen = { notturnedin: 0, missing: 0, excused: 0 };
  for (const id of CLASS_IDS) {
    const c = F.staff[id];
    for (const it of c.items) {
      const rows = c.scores.filter((r) => r.itemId === it.id);
      const by = (st) => rows.filter((r) => norm(r.status) === st).map((r) => r.email).sort();
      const emails = (list) => list.map((p) => p.email).sort();
      assert.deepEqual(emails(pickTargets(c, it.id, 'notturnedin')), by('notturnedin'), `${id} ${it.id} notturnedin`);
      assert.deepEqual(emails(pickTargets(c, it.id, 'missing')), by('missing'), `${id} ${it.id} missing`);
      assert.deepEqual(emails(pickTargets(c, it.id, 'blank')), [...by('missing'), ...by('notturnedin')].sort(), `${id} ${it.id} blank`);
      assert.equal(pickTargets(c, it.id, 'all').length, c.students.length);
      const k = countByStatus(c, it.id);
      assert.equal(k.total, c.students.length);
      assert.equal(k.scored + k.missing + k.notturnedin + k.excused + k.unreleased, k.total);
      assert.equal(k.blank, k.missing + k.notturnedin);
      seen.notturnedin += k.notturnedin; seen.missing += k.missing; seen.excused += k.excused;
    }
  }
  assert.ok(seen.notturnedin > 0 && seen.missing > 0 && seen.excused > 0, 'the fixture exercises every status');
});

test('pick targets only the chosen students, in name order, and ignores strangers', () => {
  const emails = rec.students.slice(0, 5).map((s) => s.email);
  const got = pickTargets(rec, 'it_lab1', 'pick', [emails[3], emails[1], 'nobody@example.test']);
  assert.deepEqual(got.map((p) => p.email).sort(), [emails[1], emails[3]].sort());
  assert.deepEqual(got.map((p) => p.name), got.map((p) => p.name).slice().sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(pickTargets(rec, 'it_lab1', 'pick', []), []);
  assert.deepEqual(pickTargets(rec, 'it_lab1', 'nope'), []);
});

test('a student with no score row counts as not turned in', () => {
  const thin = { students: [{ email: 'a@x.test', name: 'A' }], scores: [] };
  assert.equal(pickTargets(thin, 'it_x', 'notturnedin').length, 1);
});

test('Excused change shape: code only, no points, with the row version for conflicts', () => {
  const targets = pickTargets(rec, 'it_nb1', 'missing');
  assert.ok(targets.length > 0, 'fixture has missing manual scores');
  const changes = buildChanges(item('it_nb1'), { kind: 'excused' }, targets);
  assert.equal(changes.length, targets.length);
  for (const [i, c] of changes.entries()) {
    assert.deepEqual(Object.keys(c).sort(), ['code', 'email', 'expectedUpdatedAt', 'itemId']);
    assert.equal(c.code, 'excused');
    assert.equal(c.itemId, 'it_nb1');
    assert.equal(c.email, targets[i].email);
    assert.equal(c.expectedUpdatedAt, targets[i].score.updatedAt);
  }
});

test('Excused on a linked item needs no reason; points that differ from ChemWorks do', () => {
  const t = pickTargets(rec, 'it_moles', 'blank');
  assert.ok(t.length > 0);
  assert.equal(needsReason(item('it_moles'), { kind: 'excused' }, t), false);
  assert.equal(buildChanges(item('it_moles'), { kind: 'excused' }, t).every((c) => c.code === 'excused' && !('reason' in c)), true);
  assert.equal(needsReason(item('it_moles'), { kind: 'points', value: '8' }, t), true);
  assert.throws(() => buildChanges(item('it_moles'), { kind: 'points', value: '8' }, t), /reason_required/);
  const ch = buildChanges(item('it_moles'), { kind: 'points', value: '8' }, t, { reason: '  Lab was down  ' });
  assert.ok(ch.every((c) => c.points === 8 && c.code === '' && c.reason === 'Lab was down'));
  assert.equal(needsReason(item('it_lab2'), { kind: 'points', value: '8' }, pickTargets(rec, 'it_lab2', 'all')), false, 'manual items never need a reason');
});

test('Missing and Clear change shapes', () => {
  const t = pickTargets(rec, 'it_cer3', 'notturnedin').slice(0, 2);
  assert.deepEqual(buildChanges(item('it_cer3'), { kind: 'missing' }, t).map(({ points, code }) => ({ points, code })), [{ points: null, code: 'missing' }, { points: null, code: 'missing' }].slice(0, t.length));
  assert.deepEqual(buildChanges(item('it_cer3'), { kind: 'clear' }, t).map(({ points, code }) => ({ points, code })), [{ points: null, code: '' }, { points: null, code: '' }].slice(0, t.length));
});

test('validation: numbers 0..max, extra credit only where the item allows it', () => {
  const lab = item('it_lab1'); // 10 points
  const ec = item('it_ec'); // 0 points possible: extra credit
  assert.equal(allowsExtraCredit(lab), false);
  assert.equal(allowsExtraCredit(ec), true);
  const code = (it, value) => { const v = validateGrade({ kind: 'points', value }, it); return v.ok ? v.points : v.code; };
  assert.equal(code(lab, '0'), 0);
  assert.equal(code(lab, '10'), 10);
  assert.equal(code(lab, ' 7.5 '), 7.5);
  assert.equal(code(lab, '.5'), 0.5);
  assert.equal(code(lab, '10.01'), 'too_high');
  assert.equal(code(lab, '11'), 'too_high');
  assert.equal(code(lab, '-1'), 'negative');
  assert.equal(code(lab, ''), 'empty');
  assert.equal(code(lab, 'abc'), 'nan');
  assert.equal(code(lab, '1.234'), 'nan');
  assert.equal(code(lab, '1e3'), 'nan');
  assert.equal(code(ec, '12'), 12);
  assert.equal(code(ec, '10001'), 'too_big');
  assert.equal(parsePoints('7'), 7);
  assert.equal(parsePoints('7,5'), null);
  assert.deepEqual(validateGrade({ kind: 'excused' }, lab), { ok: true, points: null });
  assert.equal(validateGrade({ kind: 'bogus' }, lab).ok, false);
  assert.throws(() => buildChanges(lab, { kind: 'points', value: '99' }, pickTargets(rec, 'it_lab1', 'all')), /invalid_grade:too_high/);
});

test('chunking: 200 per sisSaveScores call', () => {
  assert.equal(MAX_CHANGES, 200);
  const list = Array.from({ length: 450 }, (_, i) => i);
  const parts = chunk(list);
  assert.deepEqual(parts.map((p) => p.length), [200, 200, 50]);
  assert.deepEqual(parts.flat(), list);
  assert.deepEqual(chunk([]), []);
  assert.deepEqual(chunk(list.slice(0, 200)).map((p) => p.length), [200]);
});

test('mergeReplies adds saved counts and conflicts, and stops at the first failed chunk', () => {
  const c = { itemId: 'a', email: 'x@y.test', current: {} };
  assert.deepEqual(mergeReplies([{ result: 'success', saved: 200, conflicts: [] }, { result: 'success', saved: 3, conflicts: [c] }]), { ok: true, saved: 203, conflicts: [c], error: '', done: 2 });
  const bad = mergeReplies([{ result: 'success', saved: 200, conflicts: [] }, { result: 'error', error: 'reason_required' }, { result: 'success', saved: 5 }]);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'reason_required');
  assert.equal(bad.done, 1);
});

test('undo restores what was there: manual points, linked overrides, codes; Excused leaves points alone', () => {
  const lab = item('it_lab2');
  const scored = pickTargets(rec, 'it_lab2', 'all').filter((p) => statusOf(p.score) === 'scored').slice(0, 2);
  assert.equal(scored.length, 2);
  const undoClear = buildUndo(lab, { kind: 'clear' }, scored);
  assert.deepEqual(undoClear.map((c) => [c.email, c.points, c.code]), scored.map((p) => [p.email, p.score.points, p.score.code || '']));
  assert.ok(undoClear.every((c) => !('reason' in c)));
  const undoEx = buildUndo(lab, { kind: 'excused' }, scored);
  assert.deepEqual(undoEx.map((c) => Object.keys(c).sort()), scored.map(() => ['code', 'email', 'itemId']));
  assert.ok(undoEx.every((c) => c.code === ''));

  // Linked: a plain ChemWorks score goes back to "no override" (points null); an override goes back with its reason.
  const moles = item('it_moles');
  const plain = { email: 'p@x.test', name: 'P', score: { status: 'scored', points: 6, cwPoints: 6, isOverride: false, code: '', reason: '' } };
  const over = { email: 'o@x.test', name: 'O', score: { status: 'scored', points: 9, cwPoints: 6, isOverride: true, code: '', reason: 'Retook on paper' } };
  const blank = { email: 'b@x.test', name: 'B', score: { status: 'missing', points: null, cwPoints: null, isOverride: false, code: 'missing', reason: '' } };
  const u = buildUndo(moles, { kind: 'points', value: '8' }, [plain, over, blank]);
  assert.deepEqual(u[0], { itemId: 'it_moles', email: 'p@x.test', points: null, code: '' });
  assert.deepEqual(u[1], { itemId: 'it_moles', email: 'o@x.test', points: 9, code: '', reason: 'Retook on paper' });
  assert.deepEqual(u[2], { itemId: 'it_moles', email: 'b@x.test', points: null, code: 'missing' });
});

test('undo expects the row versions from right after the save, so a newer edit is never overwritten', () => {
  const t = pickTargets(rec, 'it_nb1', 'missing').slice(0, 2);
  const undo = buildUndo(item('it_nb1'), { kind: 'excused' }, t);
  const after = { scores: t.map((p, i) => ({ itemId: 'it_nb1', email: p.email, updatedAt: `2026-12-12T12:0${i}:00-08:00` })) };
  const withV = withExpected(undo, after);
  assert.deepEqual(withV.map((c) => c.expectedUpdatedAt), ['2026-12-12T12:00:00-08:00', '2026-12-12T12:01:00-08:00']);
  assert.deepEqual(withExpected(undo, null), undo);
});

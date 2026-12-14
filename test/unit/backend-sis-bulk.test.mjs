// ChemSIS bulk grading against the real backend (apps-script/Sis.gs sisSaveScores) in the vm harness, seeded from test/fixtures/sis/seed.json.
// Proves what the Grade in bulk dialog relies on: Excused writes for manual and linked items without a reason, it is not counted and not
// missing (the grade does not drop), the audit trail records it, a stale row version is a conflict, and the undo shape restores the row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSisGas } from './helpers/sis-seed.mjs';
import { pickTargets, buildChanges, buildUndo, withExpected, chunk, MAX_CHANGES } from '../../js/views/sis/bulk/model.js';

const P2 = 'cl_fx0002';
const A = (g, body) => g.staff(body);
const getClass = (g) => A(g, { action: 'sisGetClass', classId: P2 });
const row = (rec, itemId, email) => rec.scores.find((r) => r.itemId === itemId && r.email === email);
const save = (g, changes) => A(g, { action: 'sisSaveScores', changes });
const item = (rec, id) => rec.items.find((i) => i.id === id);

test('Excused on a manual item: counted nowhere, no longer missing, the grade does not drop', () => {
  const g = makeSisGas();
  const rec = getClass(g);
  const targets = pickTargets(rec, 'it_nb1', 'missing');
  assert.ok(targets.length >= 2);
  const before = Object.fromEntries(targets.map((p) => [p.email, rec.results[p.email]]));
  assert.ok(targets.every((p) => before[p.email].missing >= 1));
  const r = save(g, buildChanges(item(rec, 'it_nb1'), { kind: 'excused' }, targets));
  assert.equal(r.result, 'success');
  assert.equal(r.saved, targets.length);
  assert.deepEqual(r.conflicts, []);
  const after = getClass(g);
  for (const p of targets) {
    const s = row(after, 'it_nb1', p.email);
    assert.equal(s.status, 'excused');
    assert.equal(s.code, 'excused');
    assert.equal(after.results[p.email].missing, before[p.email].missing - 1, 'no longer missing');
    assert.ok(after.results[p.email].overall.percent >= before[p.email].overall.percent, `${p.email} did not drop`);
  }
  assert.ok(targets.some((p) => after.results[p.email].overall.percent > before[p.email].overall.percent), 'a missing zero left the average for at least one student');
});

test('Excused on a linked ChemWorks item needs no reason and leaves no override', () => {
  const g = makeSisGas();
  const rec = getClass(g);
  const targets = pickTargets(rec, 'it_moles', 'missing').slice(0, 2);
  assert.equal(targets.length, 2);
  const r = save(g, buildChanges(item(rec, 'it_moles'), { kind: 'excused' }, targets));
  assert.equal(r.result, 'success');
  assert.equal(r.saved, 2);
  const after = getClass(g);
  for (const p of targets) {
    const s = row(after, 'it_moles', p.email);
    assert.equal(s.status, 'excused');
    assert.equal(s.isOverride, false);
    assert.equal(s.cwPoints, null);
  }
});

test('Excused cells survive a reload as Excused, and the student sees Excused too', () => {
  const g = makeSisGas();
  const rec = getClass(g);
  const p = pickTargets(rec, 'it_nb1', 'missing')[0];
  assert.equal(save(g, buildChanges(item(rec, 'it_nb1'), { kind: 'excused' }, [p])).result, 'success');
  g.reset();
  const mine = g.as(p.email, { action: 'sisMyRecord' });
  assert.equal(mine.result, 'success');
  const s = mine.classes.flatMap((c) => c.scores).find((x) => x.itemId === 'it_nb1');
  assert.equal(s.status, 'excused');
});

test('linked points that differ from ChemWorks need a reason; the dialog sends one', () => {
  const g = makeSisGas();
  const rec = getClass(g);
  const targets = pickTargets(rec, 'it_moles', 'missing').slice(0, 1);
  const noReason = targets.map((p) => ({ itemId: 'it_moles', email: p.email, points: 7, code: '' }));
  assert.equal(save(g, noReason).error, 'reason_required');
  const ok = save(g, buildChanges(item(rec, 'it_moles'), { kind: 'points', value: '7' }, targets, { reason: 'Retook on paper' }));
  assert.equal(ok.result, 'success');
  const s = row(getClass(g), 'it_moles', targets[0].email);
  assert.equal(s.points, 7);
  assert.equal(s.isOverride, true);
  assert.equal(s.reason, 'Retook on paper');
});

test('a stale row version is reported as a conflict and not overwritten; the audit trail records what was saved', () => {
  const g = makeSisGas();
  const rec = getClass(g);
  const [a, b] = pickTargets(rec, 'it_nb1', 'missing');
  const changes = buildChanges(item(rec, 'it_nb1'), { kind: 'excused' }, [a, b]);
  // Someone else grades student a first.
  assert.equal(save(g, [{ itemId: 'it_nb1', email: a.email, points: 4, code: '' }]).result, 'success');
  g.reset();
  const auditBefore = g.rows('SisAudit').length;
  const r = save(g, changes);
  assert.equal(r.result, 'success');
  assert.equal(r.saved, 1);
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].email, a.email);
  assert.equal(r.conflicts[0].current.points, 4);
  const after = getClass(g);
  assert.equal(row(after, 'it_nb1', a.email).status, 'scored', 'the newer grade survived');
  assert.equal(row(after, 'it_nb1', b.email).status, 'excused');
  assert.equal(g.rows('SisAudit').length, auditBefore + 1);
});

test('undo puts the rows back: status, points and grade as before', () => {
  const g = makeSisGas();
  const rec = getClass(g);
  const item1 = item(rec, 'it_nb1');
  const targets = pickTargets(rec, 'it_nb1', 'missing');
  const grade = { kind: 'excused' };
  assert.equal(save(g, buildChanges(item1, grade, targets)).result, 'success');
  g.reset();
  const mid = getClass(g);
  const u = save(g, withExpected(buildUndo(item1, grade, targets), mid));
  assert.equal(u.result, 'success');
  assert.deepEqual(u.conflicts, []);
  const back = getClass(g);
  for (const p of targets) {
    assert.equal(row(back, 'it_nb1', p.email).status, 'missing');
    assert.deepEqual(back.results[p.email].overall, rec.results[p.email].overall);
  }
  // A points grade on a manual item undoes to blank, and Clear undoes to the old score.
  const pt = pickTargets(rec, 'it_nb1', 'all').filter((p) => p.score.status === 'scored').slice(0, 2);
  assert.equal(save(g, buildChanges(item1, { kind: 'clear' }, pt)).result, 'success');
  g.reset();
  const cleared = getClass(g);
  assert.ok(pt.every((p) => row(cleared, 'it_nb1', p.email).points === null));
  assert.equal(save(g, withExpected(buildUndo(item1, { kind: 'clear' }, pt), cleared)).result, 'success');
  const restored = getClass(g);
  for (const p of pt) assert.equal(row(restored, 'it_nb1', p.email).points, p.score.points);
});

test('the backend takes 200 changes per call, so the dialog chunks by 200', () => {
  const g = makeSisGas();
  const rec = getClass(g);
  const targets = pickTargets(rec, 'it_cer3', 'all');
  const one = buildChanges(item(rec, 'it_cer3'), { kind: 'excused' }, targets);
  const many = Array.from({ length: MAX_CHANGES + 1 }, (_, i) => one[i % one.length]);
  assert.equal(save(g, many).error, 'too_many_changes');
  assert.deepEqual(chunk(many).map((c) => c.length), [200, 1]);
  assert.equal(save(g, chunk(many)[0]).result, 'success');
});

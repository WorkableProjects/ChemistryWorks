// Import any ChemWorks test into ChemSIS (9.1): sisCwTests lists every published test; sisImportTests brings tests in for chosen classes
// even when no class has a ChemWorks assignment for them. Scores stay live (read from Submissions), never copied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSisGas, F, CLASS_IDS, TUTOR } from './helpers/sis-seed.mjs';

const [P2, P5] = CLASS_IDS;
const STU = F.staff[P2].students[0].email;
function addTest(g, code, title, n = 4) {
  const t = { code, title, questions: Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, type: 'mcq', text: 'Q', points: 2, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correct: 'a' })) };
  g.ctx.getSheet_('Tests', g.run('TEST_HEADERS')).appendRow([code, title, '2026-09-01', JSON.stringify(t), 'teacher@example.test']);
  g.reset();
}
function addSub(g, code, email, points) {
  const H = g.run('SUBMISSION_HEADERS');
  const row = { Timestamp: '2026-10-02T10:00:00-07:00', 'Submission ID': `s-${code}-${email}`, 'Student Name': 'S', 'Student Email': email, 'Test Code': code, 'Test Title': code,
    'Score Achieved': points, 'Total Score': 8, 'Detailed Responses (JSON)': '[]', Status: 'Graded', 'Final Score': points, 'Released At': '2026-10-03T10:00:00-07:00', Late: '' };
  g.ctx.getSheet_('Submissions', H).appendRow(H.map((h) => (row[h] === undefined ? '' : row[h])));
  g.reset();
}

test('sisCwTests lists every published test, assigned or not', () => {
  const g = makeSisGas();
  addTest(g, 'SCINOT', 'Scientific notation review');
  const r = g.staff({ action: 'sisCwTests' });
  assert.equal(r.result, 'success');
  const t = r.tests.find((x) => x.code === 'SCINOT');
  assert.deepEqual({ itemId: t.itemId, classIds: t.classIds, points: t.points, questions: t.questions }, { itemId: '', classIds: [], points: 8, questions: 4 });
  const assigned = r.tests.find((x) => x.assignedClassIds.length);
  assert.ok(assigned && assigned.itemId, 'an assigned test is already in ChemSIS');
  assert.equal(g.as('viewer@example.test', { action: 'sisCwTests' }).error, 'forbidden');
});

test('an unassigned test imported for one class shows there with live scores, due date and category', () => {
  const g = makeSisGas();
  addTest(g, 'SCINOT', 'Scientific notation review');
  addSub(g, 'SCINOT', STU, 6);
  assert.equal(g.staff({ action: 'sisImportTests', codes: ['SCINOT'], classIds: [] }).error, 'bad_request');
  assert.equal(g.staff({ action: 'sisImportTests', codes: ['NOPE'], classIds: [P2] }).error, 'not_found');
  const r = g.as(TUTOR, { action: 'sisImportTests', codes: ['SCINOT'], classIds: [P2], categoryId: 'cat_notebook', dueAt: '2026-10-10' });
  assert.equal(r.result, 'success');
  const item = r.items[0];
  assert.deepEqual({ source: item.source, cwKey: item.cwKey, pointsPossible: item.pointsPossible, classIds: item.classIds, categoryId: item.categoryId }, { source: 'cw', cwKey: 'SCINOT', pointsPossible: 8, classIds: [P2], categoryId: 'cat_notebook' });
  const p2 = g.staff({ action: 'sisGetClass', classId: P2 });
  const it = p2.items.find((i) => i.cwKey === 'SCINOT');
  assert.ok(it); assert.equal(it.dueAt, '2026-10-10');
  const row = p2.scores.find((s) => s.itemId === it.id && s.email === STU);
  assert.equal(row.status, 'scored'); assert.equal(row.points, 6);
  const other = p2.scores.find((s) => s.itemId === it.id && s.email !== STU);
  assert.equal(other.status, 'missing', 'past due and blank');
  assert.ok(!g.staff({ action: 'sisGetClass', classId: P5 }).items.some((i) => i.cwKey === 'SCINOT'), 'not in the other class');
  assert.equal(g.staff({ action: 'sisGetItems' }).items.find((i) => i.cwKey === 'SCINOT').classCount, 1);
  // a second import adds the class; nothing is duplicated
  g.staff({ action: 'sisImportTests', codes: ['SCINOT'], classIds: [P5] });
  assert.equal(g.staff({ action: 'sisGetItems' }).items.filter((i) => i.cwKey === 'SCINOT').length, 1);
  assert.ok(g.staff({ action: 'sisGetClass', classId: P5 }).items.some((i) => i.cwKey === 'SCINOT'));
  // its dates can be edited (they are ChemSIS's own); title and points still come from ChemWorks
  assert.equal(g.staff({ action: 'sisSaveItem', item: { id: item.id, dueAt: '2026-12-15' } }).result, 'success');
  assert.equal(g.staff({ action: 'sisSaveItem', item: { id: item.id, title: 'x' } }).error, 'linked_item');
  // the student sees their released score
  const me = g.as(STU, { action: 'sisMyRecord' });
  assert.ok(me.classes[0].items.some((i) => i.title === 'Scientific notation review'));
});

test('scores can be saved on an imported test (no Class Hub assignment): typed, excused and reverted', () => {
  // 9.2 bug: sisCurrentRow_ looked only at Assignments rows, so every save on an imported column failed with not_in_class
  // ("Couldn't save 1 score" in the gradebook).
  const g = makeSisGas();
  addTest(g, 'SCINOT', 'Scientific notation review');
  const item = g.staff({ action: 'sisImportTests', codes: ['SCINOT'], classIds: [P2], categoryId: 'cat_notebook', dueAt: '2026-10-10' }).items[0];
  const other = F.staff[P2].students[1].email;
  const typed = g.staff({ action: 'sisSaveScores', changes: [{ itemId: item.id, email: STU, points: 5, reason: 'Paper copy' }] });
  assert.equal(typed.result, 'success', JSON.stringify(typed)); assert.equal(typed.saved, 1);
  assert.equal(g.staff({ action: 'sisSaveScores', changes: [{ itemId: item.id, email: other, code: 'excused' }] }).saved, 1);
  const rec = g.staff({ action: 'sisGetClass', classId: P2 });
  const row = rec.scores.find((s) => s.itemId === item.id && s.email === STU);
  assert.equal(row.points, 5); assert.equal(row.status, 'scored');
  assert.equal(rec.scores.find((s) => s.itemId === item.id && s.email === other).status, 'excused');
  assert.equal(g.staff({ action: 'sisRevertScore', itemId: item.id, email: STU }).result, 'success');
  // a student who isn't in an importing class is still refused
  const p5 = F.staff[P5].students[0].email;
  assert.equal(g.staff({ action: 'sisSaveScores', changes: [{ itemId: item.id, email: p5, code: 'excused' }] }).error, 'not_in_class');
});

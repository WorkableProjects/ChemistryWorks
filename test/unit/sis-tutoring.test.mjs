// ChemSIS staff Tutoring model (js/views/sis/tutoring/model.js): the attendance matrix from the class record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tutorLabel, cellKind, sessionsOf, buildMatrix } from '../../js/views/sis/tutoring/model.js';

const F = JSON.parse(fs.readFileSync(new URL('../fixtures/sis/seed.json', import.meta.url), 'utf8'));
const classes = Object.keys(F.staff);

test('tutorLabel makes a readable name from an email local part', () => {
  assert.equal(tutorLabel('tutor.a@example.test'), 'Tutor A');
  assert.equal(tutorLabel('mrs_teacher@x.org'), 'Mrs Teacher');
  assert.equal(tutorLabel(''), '');
});

test('cellKind: attendance wins, cancelled is its own, booked means not marked yet', () => {
  assert.equal(cellKind(null), null);
  assert.equal(cellKind({ status: 'cancelled', attendance: '' }), 'cancelled');
  assert.equal(cellKind({ status: 'booked', attendance: '' }), 'booked');
  for (const a of ['present', 'late', 'absent']) assert.equal(cellKind({ status: 'booked', attendance: a }), a);
});

test('sessions are the slots with bookings, oldest first', () => {
  for (const id of classes) {
    const rec = F.staff[id];
    const s = sessionsOf(rec);
    assert.ok(s.length > 0);
    assert.deepEqual(s.map((x) => x.start), s.map((x) => x.start).slice().sort());
    const used = new Set(rec.bookings.map((b) => b.slotId));
    assert.ok(s.every((x) => used.has(x.id)));
  }
});

test('the matrix matches the fixture bookings and the attendance totals, for every student in every class', () => {
  let cells = 0;
  for (const id of classes) {
    const rec = F.staff[id];
    const m = buildMatrix(rec);
    assert.equal(m.students.length, rec.students.length);
    for (const s of m.students) {
      const mine = rec.bookings.filter((b) => b.email === s.email);
      for (const b of mine) {
        const want = b.status === 'cancelled' ? 'cancelled' : (b.attendance || 'booked');
        assert.equal(s.cells[b.slotId], want, `${s.email} ${b.slotId}`);
        cells++;
      }
      assert.deepEqual(s.totals, rec.attendanceTotals[s.email] ? { present: rec.attendanceTotals[s.email].present, late: rec.attendanceTotals[s.email].late, absent: rec.attendanceTotals[s.email].absent, cancelled: rec.attendanceTotals[s.email].cancelled } : s.totals);
      const present = Object.values(s.cells).filter((k) => k === 'present').length;
      assert.equal(s.totals.present, present, `${s.email} present total`);
    }
  }
  assert.ok(cells >= 100);
});

test('students are in name order and carry the overall percent when the record has results', () => {
  const rec = { ...F.staff[classes[0]], results: { [F.staff[classes[0]].students[0].email]: { overall: { percent: 88.4 } } } };
  const m = buildMatrix(rec);
  const names = m.students.map((s) => s.name);
  assert.deepEqual(names, names.slice().sort((a, b) => a.localeCompare(b)));
  assert.equal(m.students.find((s) => s.email === rec.students[0].email).percent, 88.4);
  assert.equal(m.students.find((s) => s.email !== rec.students[0].email).percent, null);
});

test('an empty record gives an empty matrix', () => {
  assert.deepEqual(buildMatrix({}), { sessions: [], students: [] });
});

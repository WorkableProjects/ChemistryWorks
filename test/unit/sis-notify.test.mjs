// ChemSIS bell sentences: the copy for derived notifications (js/views/sis/notify/copy.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTIFY, dayText, toBellItem } from '../../js/views/sis/notify/copy.js';

test('dayText shows the calendar day as written, without a time zone shift', () => {
  assert.equal(dayText('2026-12-09'), 'Dec 9');
  assert.equal(dayText('2026-01-01'), 'Jan 1');
  assert.equal(dayText(''), '');
  assert.equal(dayText('soon'), '');
});

test('score, missing and attendance items use the copy deck sentences', () => {
  const at = '2026-12-10T08:00:00.000Z';
  assert.deepEqual(toBellItem({ id: 'sis:score:c1:i1:1', kind: 'score', at, itemTitle: 'Quiz 4', className: 'Chemistry' }),
    { id: 'sis:score:c1:i1:1', type: 'sis_score', title: 'New score: Quiz 4 in Chemistry', createdAt: at, read: false });
  assert.equal(toBellItem({ id: 'sis:missing:c1:i2:2', kind: 'missing', at, itemTitle: 'Lab 2' }).title, 'Lab 2 is now missing');
  assert.equal(toBellItem({ id: 'sis:attendance:b1:3', kind: 'attendance', at, attendance: 'present', sessionDate: '2026-12-09' }).title, 'Attendance marked: Present, Dec 9');
  assert.equal(toBellItem({ id: 'x:4', kind: 'attendance', at, attendance: 'late', sessionDate: '2026-12-09' }).title, 'Attendance marked: Late, Dec 9');
  assert.equal(toBellItem({ id: 'x:5', kind: 'attendance', at, attendance: 'absent', sessionDate: '' }).title, 'Attendance marked: Absent');
});

test('unknown kinds, unknown marks and rows without an id are dropped', () => {
  assert.equal(toBellItem({ id: 'a', kind: 'mystery', at: 'x' }), null);
  assert.equal(toBellItem({ id: 'a', kind: 'attendance', attendance: 'excused' }), null);
  assert.equal(toBellItem({ kind: 'score', itemTitle: 'Q' }), null);
  assert.equal(toBellItem(null), null);
  assert.equal(NOTIFY.label, 'ChemSIS');
});

test('titles are plain strings, so the bell (which builds DOM with h()) can never run markup from an item name', () => {
  const t = toBellItem({ id: 'a', kind: 'score', at: 'x', itemTitle: '<img src=x onerror=alert(1)>', className: 'C' }).title;
  assert.equal(typeof t, 'string');
  assert.ok(t.includes('<img'));
});

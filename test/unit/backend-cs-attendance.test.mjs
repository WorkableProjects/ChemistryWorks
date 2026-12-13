// Chem Scheduler attendance (ChemSIS phase 2): csMarkAttendance, single and bulk.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './helpers/gas.mjs';

let g, owner, tutorA, tutorB, viewer, stu, stu2;
const iso = (d, h) => new Date(Date.UTC(2026, 10, d, h)).toISOString(); // clock = Wed Nov 18 2026 09:30 UTC
const S = (tok, body) => g.post({ idToken: tok, ...body });
const plain = (v) => JSON.parse(JSON.stringify(v));
const bookings = () => plain(S(owner, { action: 'csListAll' }).bookings);

beforeEach(() => {
  g = makeGas();
  const admins = g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']);
  admins.appendRow(['own@x.org', 'owner', '', '']); admins.appendRow(['teach@x.org', 'admin', '', '']);
  const L = (email, extra = {}) => g.login(email, { exp: 4102444800, ...extra });
  owner = L('own@x.org'); viewer = L('teach@x.org'); tutorA = L('ta@x.org'); tutorB = L('tb@x.org');
  stu = L('s1@x.org', { name: 'Sam Student' }); stu2 = L('s2@x.org', { name: 'Sue Two' });
  S(owner, { action: 'csSavePerson', person: { email: 'ta@x.org', name: 'Ana', role: 'tutor' } });
  S(owner, { action: 'csSavePerson', person: { email: 'tb@x.org', name: 'Ben', role: 'tutor' } });
  const c = g.A({ action: 'saveClass', cls: { name: 'P1', period: '1', emails: ['s1@x.org', 's2@x.org'] } });
  g.classId = c.cls ? c.cls.id : c.id;
  S(tutorA, { action: 'csSaveSlots', slots: [{ start: iso(19, 16), end: iso(19, 17), location: 'Rm 12' }] });
  S(stu, { action: 'csBook', start: iso(19, 16), end: iso(19, 17) });
  S(stu2, { action: 'csBook', start: iso(19, 16), end: iso(19, 17) });
});
const started = () => g.setClock(Date.UTC(2026, 10, 19, 18));
const ids = () => bookings().map((b) => b.id);
const slotId = () => plain(S(owner, { action: 'csListAll' }).slots)[0].id;

test('csMarkAttendance: owner and any tutor (even one not on the session) may mark; students and viewers may not', () => {
  const [b1] = ids();
  started();
  assert.equal(S(owner, { action: 'csMarkAttendance', bookingId: b1, attendance: 'attended' }).result, 'success');
  assert.equal(S(tutorB, { action: 'csMarkAttendance', bookingId: b1, attendance: 'late' }).result, 'success');
  assert.equal(S(tutorA, { action: 'csMarkAttendance', bookingId: b1, attendance: 'no_show' }).result, 'success');
  assert.equal(bookings()[0].attendance, 'no_show');
  assert.notEqual(S(stu, { action: 'csMarkAttendance', bookingId: b1, attendance: 'attended' }).result, 'success');
  assert.equal(S(viewer, { action: 'csMarkAttendance', bookingId: b1, attendance: 'attended' }).error, 'forbidden');
});

test('csMarkAttendance: not before the session starts, not for cancelled bookings, only known values', () => {
  const [b1, b2] = ids();
  assert.equal(S(tutorA, { action: 'csMarkAttendance', bookingId: b1, attendance: 'attended' }).error, 'too_early');
  assert.equal(S(tutorA, { action: 'csMarkAttendance', slotId: slotId(), marks: [{ bookingId: b1, attendance: 'attended' }] }).error, 'too_early');
  started();
  assert.equal(S(tutorA, { action: 'csMarkAttendance', bookingId: b1, attendance: 'present' }).error, 'invalid_attendance');
  assert.equal(S(tutorA, { action: 'csMarkAttendance', bookingId: 'nope', attendance: 'attended' }).error, 'not_found');
  assert.equal(S(tutorA, { action: 'csMarkAttendance' }).error, 'invalid_request');
  g.ctx.csWrite_('Bookings', g.run('CS_BOOKING_HEADERS'), { ...plain(g.ctx.csRows_('Bookings', g.run('CS_BOOKING_HEADERS'))[1]), status: 'cancelled', _row: g.ctx.csRows_('Bookings', g.run('CS_BOOKING_HEADERS'))[1]._row });
  assert.equal(S(tutorA, { action: 'csMarkAttendance', bookingId: b2, attendance: 'attended' }).error, 'booking_cancelled');
  assert.equal(bookings()[1].attendance || '', '');
});

test('csMarkAttendance: bulk marks are all-or-nothing, and a booking from another slot is refused', () => {
  const [b1, b2] = ids();
  started();
  const sid = slotId();
  const bad = S(tutorB, { action: 'csMarkAttendance', slotId: sid, marks: [{ bookingId: b1, attendance: 'attended' }, { bookingId: b2, attendance: 'bogus' }] });
  assert.equal(bad.error, 'invalid_attendance');
  assert.equal(bookings()[0].attendance || '', '');
  assert.equal(S(tutorB, { action: 'csMarkAttendance', slotId: 'other', marks: [{ bookingId: b1, attendance: 'attended' }] }).error, 'not_found');
  const r = S(tutorB, { action: 'csMarkAttendance', slotId: sid, marks: [{ bookingId: b1, attendance: 'attended' }, { bookingId: b2, attendance: 'late' }] });
  assert.equal(r.result, 'success');
  assert.deepEqual(plain(r.bookings).map((b) => b.attendance), ['attended', 'late']);
  assert.deepEqual(bookings().map((b) => b.attendance), ['attended', 'late']);
});

test('csMarkAttendance: stamps attendance_by and attendance_at, and an empty value clears the mark', () => {
  const [b1] = ids();
  started();
  const r = S(tutorB, { action: 'csMarkAttendance', bookingId: b1, attendance: 'attended' });
  assert.equal(r.bookings[0].attendance_by, 'tb@x.org');
  assert.equal(r.bookings[0].attendance_at, new Date(Date.UTC(2026, 10, 19, 18)).toISOString());
  g.setClock(Date.UTC(2026, 10, 19, 19));
  assert.equal(S(owner, { action: 'csMarkAttendance', bookingId: b1, attendance: '' }).result, 'success');
  const b = bookings()[0];
  assert.deepEqual([b.attendance, b.attendance_by, b.attendance_at], ['', 'own@x.org', new Date(Date.UTC(2026, 10, 19, 19)).toISOString()]);
});

test('csLogSession stamps attendance_by and attendance_at when it changes attendance', () => {
  const [b1, b2] = ids();
  started();
  S(owner, { action: 'csMarkAttendance', bookingId: b2, attendance: 'late' });
  assert.equal(S(tutorA, { action: 'csLogSession', slotId: slotId(), attendance: { [b1]: 'attended', [b2]: 'late' } }).result, 'success');
  const [x, y] = bookings();
  assert.deepEqual([x.attendance_by, y.attendance_by], ['ta@x.org', 'own@x.org']); // b2 unchanged, so its stamp is kept
  assert.ok(x.attendance_at);
});

test('older Bookings sheets gain the attendance_by and attendance_at columns', () => {
  assert.deepEqual(plain(g.run('CS_BOOKING_HEADERS')).slice(-2), ['attendance_by', 'attendance_at']);
});

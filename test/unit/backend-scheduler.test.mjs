// Chem Scheduler backend: auth + seeding, slots, routing, locking, window, days off, cancel, move, policies.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './helpers/gas.mjs';

let g, owner, tutorA, tutorB, viewer, stu, stu2;
const iso = (d, h, m = 0) => new Date(Date.UTC(2026, 10, d, h, m)).toISOString(); // clock = Wed Nov 18 2026 09:30 UTC
const S = (tok, body) => g.post({ idToken: tok, ...body });

beforeEach(() => {
  g = makeGas();
  g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']).appendRow(['own@x.org', 'owner', '', '']);
  g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']).appendRow(['teach@x.org', 'admin', '', '']);
  owner = g.login('own@x.org'); viewer = g.login('teach@x.org');
  tutorA = g.login('ta@x.org'); tutorB = g.login('tb@x.org');
  stu = g.login('s1@x.org', { name: 'Sam' }); stu2 = g.login('s2@x.org');
  assert.equal(S(owner, { action: 'csSavePerson', person: { email: 'ta@x.org', name: 'Ana', role: 'tutor' } }).result, 'success');
  assert.equal(S(owner, { action: 'csSavePerson', person: { email: 'tb@x.org', name: 'Ben', role: 'tutor' } }).result, 'success');
  const c = g.A({ action: 'saveClass', cls: { name: 'P1', period: '1', emails: ['s1@x.org', 's2@x.org'] } });
  g.classId = c.cls ? c.cls.id : c.id;
});

const addSlot = (tok, d, h, extra = {}) => S(tok, { action: 'csSaveSlots', slots: [{ start: iso(d, h), end: iso(d, h + 1), location: 'Rm 12', ...extra }] });

test('seeds Schedulers from Admins: owner stays owner, others viewer', () => {
  const rows = g.rows('Schedulers');
  assert.deepEqual(rows.slice(0, 2).map((r) => [r[0], r[2]]), [['own@x.org', 'owner'], ['teach@x.org', 'viewer']]);
  assert.equal(S(viewer, { action: 'csWhoami' }).role, 'viewer');
  assert.equal(S(stu, { action: 'csWhoami' }).error, 'not_scheduler');
});

test('viewer is read-only; tutor cannot manage people', () => {
  assert.equal(addSlot(viewer, 19, 16).error, 'forbidden');
  assert.equal(S(tutorA, { action: 'csSavePerson', person: { email: 'z@x.org', role: 'tutor' } }).error, 'forbidden');
  assert.equal(S(viewer, { action: 'csListAll' }).result, 'success');
});

test('slot validation and ownership', () => {
  assert.equal(S(tutorA, { action: 'csSaveSlots', slots: [{ start: iso(19, 16), end: iso(19, 15) }] }).error, 'invalid_time');
  const r = addSlot(tutorA, 19, 16);
  assert.equal(r.result, 'success');
  assert.equal(S(tutorB, { action: 'csDeleteSlot', id: r.slots[0].id }).error, 'forbidden');
  assert.equal(S(tutorA, { action: 'csDeleteSlot', id: r.slots[0].id }).result, 'success');
});

test('student sees merged times, routing prefers own tutor', () => {
  addSlot(tutorA, 19, 16); addSlot(tutorB, 19, 16);
  S(owner, { action: 'csSaveAssignment', classId: g.classId, tutorEmail: 'tb@x.org' });
  const w = S(stu, { action: 'csGetWeek' });
  assert.equal(w.times.length, 1);
  assert.equal(JSON.stringify(w).includes('ta@x.org'), false);
  const b = S(stu, { action: 'csBook', start: iso(19, 16), end: iso(19, 17), note: 'moles' });
  assert.equal(b.result, 'success');
  const all = S(owner, { action: 'csListAll' });
  assert.equal(all.bookings[0].tutor_email, 'tb@x.org');
  // second student gets the remaining tutor; a third finds nothing
  assert.equal(S(stu2, { action: 'csBook', start: iso(19, 16), end: iso(19, 17) }).result, 'success');
  assert.equal(S(g.login('s3@x.org'), { action: 'csBook', start: iso(19, 16), end: iso(19, 17) }).error, 'slot_taken');
});

test('window: only Saturday–Friday of this week, future only; per-window limit', () => {
  addSlot(tutorA, 18, 8); // past
  addSlot(tutorA, 22, 16); // next Sunday, outside window
  addSlot(tutorA, 20, 16); addSlot(tutorA, 20, 18);
  assert.equal(S(stu, { action: 'csGetWeek' }).times.length, 2);
  assert.equal(S(stu, { action: 'csBook', start: iso(22, 16), end: iso(22, 17) }).error, 'slot_taken');
  assert.equal(S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).result, 'success');
  assert.equal(S(stu, { action: 'csBook', start: iso(20, 18), end: iso(20, 19) }).error, 'limit_reached');
});

test('day off hides slots and flags existing bookings', () => {
  addSlot(tutorA, 19, 16); addSlot(tutorA, 20, 16);
  S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) });
  assert.equal(S(tutorA, { action: 'csSaveEvent', event: { title: 'Holiday', type: 'holiday', start_date: '2026-11-19' } }).error, 'forbidden');
  assert.equal(S(tutorA, { action: 'csSaveEvent', event: { title: 'Off', type: 'dayoff', start_date: '2026-11-19', end_date: '2026-11-20', tutor_email: 'ta@x.org' } }).result, 'success');
  assert.equal(S(stu2, { action: 'csGetWeek' }).times.length, 0);
  assert.equal(S(owner, { action: 'csListAll' }).bookings[0].flagged, true);
});

test('student cancel respects policy; tutor reveal timing', () => {
  addSlot(tutorA, 20, 16);
  const b = S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).booking;
  let s = S(stu, { action: 'csMySessions' }).sessions[0];
  assert.equal(s.tutor, 'Ana'); // only one tutor has slots this week
  addSlot(tutorB, 20, 18);
  s = S(stu, { action: 'csMySessions' }).sessions[0];
  assert.equal(s.tutor, ''); // > 24h away
  S(owner, { action: 'csSavePolicies', policies: { studentCancel: false } });
  assert.equal(S(stu, { action: 'csCancel', bookingId: b.id }).error, 'cancel_closed');
  S(owner, { action: 'csSavePolicies', policies: { studentCancel: true } });
  assert.equal(S(stu2, { action: 'csCancel', bookingId: b.id }).error, 'not_found');
  assert.equal(S(stu, { action: 'csCancel', bookingId: b.id }).result, 'success');
  assert.equal(S(stu2, { action: 'csGetWeek' }).times.length, 2);
});

test('move booking and booked slot protection', () => {
  const a = addSlot(tutorA, 20, 16).slots[0]; const c = addSlot(tutorB, 20, 18).slots[0];
  const b = S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).booking;
  assert.equal(S(tutorA, { action: 'csDeleteSlot', id: a.id }).error, 'slot_booked');
  assert.equal(S(tutorB, { action: 'csMoveBooking', bookingId: b.id, slotId: c.id }).result, 'success');
  const all = S(owner, { action: 'csListAll' });
  assert.deepEqual(all.slots.map((x) => x.status), ['open', 'booked']);
});

test('last owner cannot be demoted; cannot remove self', () => {
  assert.equal(S(owner, { action: 'csSavePerson', person: { email: 'own@x.org', role: 'tutor' } }).error, 'last_owner');
  assert.equal(S(owner, { action: 'csRemovePerson', email: 'own@x.org' }).error, 'cannot_remove_self');
});

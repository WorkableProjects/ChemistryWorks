// Public site data (apps-script/Public.gs, issue #110): teacher announcements with Pacific end-of-day expiry, and public
// tutoring availability as aggregate counts only. Privacy: no student or tutor identity ever leaves these actions.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './helpers/gas.mjs';

let g, owner, tutorA, stu;
const iso = (d, h, m = 0) => new Date(Date.UTC(2026, 10, d, h, m)).toISOString(); // clock = Wed Nov 18 2026 09:30 UTC
const S = (tok, body) => g.post({ idToken: tok, ...body });
const pub = (action) => g.post({ action });
const save = (a) => g.A({ action: 'saveAnnouncement', announcement: a });

beforeEach(() => {
  g = makeGas();
  g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']).appendRow(['own@x.org', 'owner', '', '']);
  owner = g.login('own@x.org'); tutorA = g.login('ta@x.org'); stu = g.login('s1@x.org', { name: 'Sam Student' });
  S(owner, { action: 'csSavePerson', person: { email: 'ta@x.org', name: 'Ana Tutor', role: 'tutor' } });
});

test('only admins can write announcements; students and anonymous callers are refused', () => {
  assert.equal(g.post({ action: 'saveAnnouncement', announcement: { title: 'x', endDate: '2026-11-20', published: true } }).result, 'error');
  assert.equal(S(stu, { action: 'saveAnnouncement', announcement: { title: 'x', endDate: '2026-11-20', published: true } }).result, 'error');
  assert.equal(save({ title: 'Lab day', endDate: '2026-11-20', published: true }).result, 'success');
});

test('validation: title, end date required, start <= end, https links only', () => {
  assert.equal(save({ title: '', endDate: '2026-11-20' }).error, 'invalid_title');
  assert.equal(save({ title: 'x'.repeat(121), endDate: '2026-11-20' }).error, 'invalid_title');
  assert.equal(save({ title: 'A' }).error, 'invalid_end_date');
  assert.equal(save({ title: 'A', endDate: '2026-11-20', startDate: '2026-11-21' }).error, 'invalid_dates');
  assert.equal(save({ title: 'A', endDate: '2026-11-20', link: 'javascript:alert(1)' }).error, 'invalid_link');
  assert.equal(save({ title: 'A', endDate: '2026-11-20', link: 'https://example.org/x' }).result, 'success');
});

test('drafts, future and expired announcements never show; formula text is stored as text', () => {
  save({ title: 'Draft', endDate: '2026-11-30', published: false });
  save({ title: 'Later', startDate: '2026-11-25', endDate: '2026-11-30', published: true });
  save({ title: 'Old', endDate: '2026-11-17', published: true });
  save({ title: '=Live', body: 'Bring goggles', endDate: '2026-11-18', published: true });
  const r = pub('publicAnnouncements');
  assert.equal(r.result, 'success');
  assert.deepEqual(r.list.map((a) => a.title), ["'=Live"]);
  assert.deepEqual(Object.keys(r.list[0]).sort(), ['body', 'endDate', 'id', 'link', 'title']);
});

test('expiry is 11:59 pm Pacific on the end date, not UTC midnight', () => {
  save({ title: 'Today only', endDate: '2026-11-18', published: true });
  g.setClock(Date.UTC(2026, 10, 19, 7, 30)); // Nov 18 23:30 Pacific
  g.cacheStore.clear();
  assert.equal(pub('publicAnnouncements').list.length, 1);
  g.setClock(Date.UTC(2026, 10, 19, 8, 1)); // Nov 19 00:01 Pacific
  g.cacheStore.clear();
  assert.equal(pub('publicAnnouncements').list.length, 0);
});

test('an admin save clears the public cache so the edit shows on the next load', () => {
  const a = save({ title: 'First', endDate: '2026-11-20', published: true }).announcement;
  assert.equal(pub('publicAnnouncements').list[0].title, 'First');
  save({ ...a, title: 'Edited' });
  assert.equal(pub('publicAnnouncements').list[0].title, 'Edited');
  assert.equal(g.A({ action: 'deleteAnnouncement', id: a.id }).result, 'success');
  assert.equal(pub('publicAnnouncements').list.length, 0);
  assert.equal(g.A({ action: 'deleteAnnouncement', id: a.id }).error, 'not_found');
});

test('public tutoring: merged times with open-spot counts only, no names, emails, rooms or bookings', () => {
  S(tutorA, { action: 'csSaveSlots', slots: [{ start: iso(19, 16), end: iso(19, 17), location: 'Room 12', capacity: 3 }] });
  S(owner, { action: 'csSaveSlots', slots: [{ start: iso(19, 16), end: iso(19, 17), location: 'Room 14', capacity: 2 }] });
  S(tutorA, { action: 'csSaveSlots', slots: [{ start: iso(20, 16), end: iso(20, 17), location: 'Room 12' }] });
  assert.equal(S(stu, { action: 'csBook', start: iso(19, 16), end: iso(19, 17), note: 'moles' }).result, 'success');
  g.cacheStore.clear();
  const r = pub('publicTutoring');
  assert.equal(r.result, 'success');
  const raw = JSON.stringify(r);
  for (const leak of ['ta@x.org', 'own@x.org', 's1@x.org', 'Sam', 'Ana', 'Room 12', 'Room 14']) assert.ok(!raw.includes(leak), `leaked ${leak}`);
  assert.deepEqual(Object.keys(r.list[0]).sort(), ['end', 'spots', 'start']);
  const unlimited = r.list.find((x) => x.start === iso(20, 16));
  assert.equal(unlimited.spots, null);
  const first = r.list.find((x) => x.start === iso(19, 16));
  assert.equal(first.spots, 4); // 3 + 2 seats, one booked
});

test('public tutoring with no sheet data is an empty list, not an error', () => {
  const r = pub('publicTutoring');
  assert.equal(r.result, 'success');
  assert.deepEqual(r.list, []);
});

test('signed-in students see spotsLeft per time (null when unlimited); no other students are named', () => {
  S(tutorA, { action: 'csSaveSlots', slots: [{ start: iso(19, 16), end: iso(19, 17), location: 'Room 12', capacity: 3 }] });
  S(tutorA, { action: 'csSaveSlots', slots: [{ start: iso(20, 16), end: iso(20, 17), location: 'Room 12' }] });
  const other = g.login('s9@x.org', { name: 'Other Kid' });
  assert.equal(S(other, { action: 'csBook', start: iso(19, 16), end: iso(19, 17) }).result, 'success');
  const w = S(stu, { action: 'csGetWeek' });
  assert.equal(w.times.find((t) => t.start === iso(19, 16)).spotsLeft, 2);
  assert.equal(w.times.find((t) => t.start === iso(20, 16)).spotsLeft, null);
  assert.ok(!JSON.stringify(w.times).includes('Other Kid') && !JSON.stringify(w.times).includes('s9@x.org'));
});

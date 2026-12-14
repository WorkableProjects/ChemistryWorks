// ChemSIS Phase 10 backend: sisMyNotifications (apps-script/Sis.gs), derived bell items for one student, on the seeded vm harness ("now" 2026-12-12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { F, STAFF, makeSisGas } from './helpers/sis-seed.mjs';

const P2 = 'cl_fx0002';
const ALL = '2000-01-01T00:00:00Z';
const mine = (g, email, extra = {}) => g.as(email, { action: 'sisMyNotifications', ...extra });
const staffRec = F.staff[P2];
const rowsOf = (email) => staffRec.scores.filter((r) => r.email === email);
const itemTitle = (id) => staffRec.items.find((i) => i.id === id).title;

test('only a signed-in student may ask; staff and anonymous callers are refused', () => {
  const g = makeSisGas();
  assert.equal(g.post({ action: 'sisMyNotifications' }).result, 'error');
  assert.equal(g.staff({ action: 'sisMyNotifications' }).result, 'error', 'the admin key is not a student');
  const r = mine(g, STAFF);
  assert.equal(r.result === 'success' ? r.notifications.length : 0, 0, 'a teacher address owns no student rows');
});

test('score, missing and attendance items are derived from released rows; unreleased rows never appear', () => {
  const g = makeSisGas();
  // student01 has three accommodations, an unreleased Notebook check 2 and a held-back Quiz 4
  const email = F.meta.special.threeAccommodations;
  const r = mine(g, email, { since: ALL });
  assert.equal(r.result, 'success');
  assert.ok(r.notifications.length > 0);
  const kinds = new Set(r.notifications.map((n) => n.kind));
  for (const k of ['score', 'missing']) assert.ok(kinds.has(k), k);
  // each score item is a released scored row of this student, in class P2
  const scored = new Set(rowsOf(email).filter((x) => x.status === 'scored').map((x) => x.itemId));
  for (const n of r.notifications.filter((x) => x.kind === 'score')) {
    assert.ok(scored.has(n.itemId), `${n.itemId} is a scored, released row`);
    assert.equal(n.itemTitle, itemTitle(n.itemId));
    assert.equal(n.className, staffRec.class.name);
    assert.match(n.id, /^sis:score:cl_fx0002:it_\w+:\d+$/);
    assert.ok(!Number.isNaN(Date.parse(n.at)));
  }
  const missing = new Set(rowsOf(email).filter((x) => x.status === 'missing').map((x) => x.itemId));
  assert.deepEqual(new Set(r.notifications.filter((x) => x.kind === 'missing').map((x) => x.itemId)), missing);
  // nothing for an unreleased row, in any kind
  const held = rowsOf(email).filter((x) => x.status === 'notReleased').map((x) => x.itemId);
  assert.ok(held.length >= 1, 'the fixture has unreleased rows for this student');
  for (const n of r.notifications) assert.ok(!held.includes(n.itemId), `no item for unreleased ${n.itemId}`);
  assert.ok(!JSON.stringify(r).includes(itemTitle('it_nb2')), 'the unreleased item title is never sent');
  // newest first
  const ats = r.notifications.map((n) => n.at);
  assert.deepEqual(ats, [...ats].sort().reverse());
});

test('attendance items carry the mark and the session day; cancelled and unmarked bookings give none', () => {
  const g = makeSisGas();
  const email = F.meta.special.overrideAboveMax; // student03: two late marks
  const r = mine(g, email, { since: ALL });
  const att = r.notifications.filter((n) => n.kind === 'attendance');
  const expected = staffRec.bookings.filter((b) => b.email === email && b.status === 'booked' && b.attendance);
  assert.equal(att.length, expected.length);
  assert.ok(att.length >= 2);
  for (const n of att) {
    assert.ok(['present', 'late', 'absent'].includes(n.attendance));
    const b = expected.find((x) => `sis:attendance:${x.id}` === n.id.replace(/:\d+$/, ''));
    assert.ok(b, n.id);
    const slot = staffRec.slots.find((s) => s.id === b.slotId);
    assert.equal(n.sessionDate, slot.start.slice(0, 10));
    assert.equal(n.attendance, b.attendance);
  }
  // an unmarked booking (bk_004) is not announced
  assert.ok(!att.some((n) => n.id.startsWith('sis:attendance:bk_004')));
});

test('the default window is the last 14 days and since narrows it', () => {
  const g = makeSisGas();
  const email = F.meta.special.manyMissing;
  const wide = mine(g, email, { since: ALL });
  const dflt = mine(g, email);
  assert.ok(dflt.notifications.length <= wide.notifications.length);
  const cutoff = Date.parse(F.meta.asOf) - 14 * 86400000;
  assert.ok(dflt.notifications.every((n) => Date.parse(n.at) > cutoff));
  const newest = wide.notifications[0].at;
  const after = mine(g, email, { since: newest });
  assert.ok(after.notifications.every((n) => Date.parse(n.at) > Date.parse(newest)));
  assert.equal(after.notifications.length, 0);
});

test('a score the teacher releases later shows up, and a held-back one stays hidden', () => {
  const g = makeSisGas();
  const email = F.meta.special.threeAccommodations;
  const before = mine(g, email, { since: ALL }).notifications.filter((n) => n.kind === 'score').length;
  // the teacher gives the unreleased manual item a score and releases it
  assert.equal(g.staff({ action: 'sisSaveScores', changes: [{ itemId: 'it_nb2', email, points: 8 }] }).result, 'success');
  assert.equal(mine(g, email, { since: ALL }).notifications.filter((n) => n.kind === 'score').length, before, 'item still unreleased: nothing new');
  assert.equal(g.staff({ action: 'sisSaveItem', item: { id: 'it_nb2', released: true } }).result, 'success');
  g.reset();
  g.tick(60000);
  const after = mine(g, email, { since: ALL }).notifications.filter((n) => n.kind === 'score');
  assert.ok(after.some((n) => n.itemId === 'it_nb2'));
});

test('a student with no classes gets an empty list, and the reply never holds another student', () => {
  const g = makeSisGas();
  const r = mine(g, 'stranger@example.test', { since: ALL });
  assert.equal(r.result, 'success');
  assert.deepEqual(r.notifications, []);
  const email = F.meta.special.threeAccommodations;
  const other = F.meta.special.noCountedItems;
  const text = JSON.stringify(mine(g, email, { since: ALL }));
  assert.ok(!text.includes(other));
});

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
  // sessions take any number of students; a student who booked a time no longer sees it and can't book it twice
  assert.equal(S(stu2, { action: 'csBook', start: iso(19, 16), end: iso(19, 17) }).result, 'success');
  assert.equal(S(g.login('s3@x.org'), { action: 'csBook', start: iso(19, 16), end: iso(19, 17) }).result, 'success');
  assert.equal(S(stu, { action: 'csGetWeek' }).times.length, 0);
  assert.equal(S(stu, { action: 'csBook', start: iso(19, 16), end: iso(19, 17) }).error, 'already_booked');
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
  assert.equal(S(tutorB, { action: 'csMoveBooking', bookingId: b.id, slotId: c.id }).error, 'slot_taken'); // already there
  const all = S(owner, { action: 'csListAll' });
  assert.deepEqual(all.slots.map((x) => x.status), ['open', 'open']);
  assert.equal(all.bookings[0].slot_id, c.id);
  assert.equal(S(tutorA, { action: 'csDeleteSlot', id: a.id }).result, 'success');
});

test('last owner cannot be demoted; cannot remove self', () => {
  assert.equal(S(owner, { action: 'csSavePerson', person: { email: 'own@x.org', role: 'tutor' } }).error, 'last_owner');
  assert.equal(S(owner, { action: 'csRemovePerson', email: 'own@x.org' }).error, 'cannot_remove_self');
});

// ---------- phase 4: iCal, Discord, reminders, at-risk ----------
const hooks = () => { g.props.DISCORD_WEBHOOK_BOOKINGS = 'https://discord.test/b'; g.props.DISCORD_WEBHOOK_SCHEDULE = 'https://discord.test/s'; g.props.DISCORD_WEBHOOK_REMINDERS = 'https://discord.test/r'; };

test('iCal feed: token required, rotation breaks old links, bookings and holidays listed', () => {
  addSlot(tutorA, 20, 16);
  S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17), note: 'Moles, ratios' });
  S(owner, { action: 'csSaveEvent', event: { title: 'Break', type: 'holiday', start_date: '2026-11-25', end_date: '2026-11-27' } });
  const tok = S(owner, { action: 'csFeed' }).token;
  assert.equal(S(viewer, { action: 'csFeed' }).error, 'forbidden');
  const get = (k) => g.ctx.doGet({ parameter: { action: 'ical', k } }).getContent();
  assert.equal(get('nope'), 'Not found');
  const ics = get(tok);
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:Tutoring: Sam with Ana/);
  assert.match(ics, /Moles\\, ratios/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261125\r\nDTEND;VALUE=DATE:20261128/);
  const tok2 = S(owner, { action: 'csRotateFeed' }).token;
  assert.notEqual(tok2, tok);
  assert.equal(get(tok), 'Not found');
});

test('Discord: booking, cancel and schedule posts; a failed post retries once and never blocks', () => {
  hooks();
  addSlot(tutorA, 20, 16);
  assert.equal(g.discord.at(-1).url, 'https://discord.test/s');
  assert.match(g.discord.at(-1).body.embeds[0].title, /Tutoring slots/);
  const before = g.discord.length;
  g.discordFail = 3; // every attempt fails
  const b = S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17), testId: 'CHEM101' });
  assert.equal(b.result, 'success');
  assert.equal(g.discord.length, before + 3);
  assert.ok(g.rows('Errors').some((r) => String(r[1]).includes('discord')));
  S(tutorA, { action: 'csCancelBooking', bookingId: b.booking.id, reason: 'sick' });
  const cancel = g.discord.at(-1).body.embeds[0];
  assert.match(cancel.title, /Cancelled/);
  assert.equal(cancel.color, 11805475);
  assert.ok(cancel.fields.some((f) => f.name === 'Reason' && f.value === 'sick'));
  S(owner, { action: 'csSaveEvent', event: { title: 'Break', type: 'holiday', start_date: '2026-11-25' } });
  assert.equal(g.discord.at(-1).url, 'https://discord.test/s');
});

test('Discord: a 429 waits for retry_after and then posts', () => {
  hooks();
  const slept = [];
  g.ctx.Utilities.sleep = (ms) => slept.push(ms);
  g.discordFail = 1; g.discordFailCode = 429;
  const n = g.discord.length;
  addSlot(tutorA, 21, 16);
  g.discordFailCode = 0;
  assert.equal(g.discord.length, n + 2);
  assert.deepEqual(slept, [700]);
});

test('weekend reminder: Saturday always, Sunday only when nothing is posted', () => {
  hooks();
  S(owner, { action: 'csSavePerson', person: { email: 'ta@x.org', name: 'Ana', role: 'tutor', discord_user_id: '123456789' } });
  g.setClock(Date.UTC(2026, 10, 21, 12, 5)); // Sat noon UTC
  assert.equal(g.ctx.csWeekendReminder(), 'sent');
  assert.match(g.discord.at(-1).body.content, /@everyone Fill in your spots!/);
  assert.match(g.discord.at(-1).body.embeds[0].description, /<@123456789>: 0 slots/);
  g.setClock(Date.UTC(2026, 10, 22, 12, 5)); // Sun noon
  tutorA = g.login('ta@x.org'); // tokens expire with the moved clock
  addSlot(tutorA, 24, 16);
  assert.equal(g.ctx.csWeekendReminder(), 'already_filled');
  g.setClock(Date.UTC(2026, 10, 22, 13, 5));
  assert.equal(g.ctx.csWeekendReminder(), 'not_now');
});

test('at-risk: 2 low scores in last 5 flags the student; list for admins; one Discord alert', () => {
  hooks();
  const sub = (id, pct, code = 'T1') => g.addSubmission({ Timestamp: new Date(g.clock + id * 1000).toISOString(), 'Submission ID': `s${id}`, 'Student Name': 'Sam', 'Student Email': 's1@x.org', 'Test Code': code, 'Percentage (%)': pct, Status: 'Auto-graded' });
  sub(1, 95); sub(2, 65);
  assert.equal(S(stu, { action: 'csMyAtRisk' }).atRisk, false);
  sub(3, 68);
  const me = S(stu, { action: 'csMyAtRisk' });
  assert.deepEqual([me.atRisk, me.latestId, me.count], [true, 's3', 2]);
  S(owner, { action: 'csSavePolicies', policies: { atRiskDiscord: true } });
  S(stu, { action: 'csMyAtRisk' }); S(stu, { action: 'csMyAtRisk' });
  assert.equal(g.discord.filter((d) => /At-risk/.test(d.body.embeds[0].title)).length, 1);
  const list = g.A({ action: 'csAtRiskList' });
  assert.equal(list.students[0].email, 's1@x.org');
  assert.equal(S(viewer, { action: 'csAtRiskList' }).result, 'success');
  assert.equal(S(stu2, { action: 'csAtRiskList' }).error, 'not_admin');
});

test('release checks: double-book race, day-off blocks booking, permission boundaries', () => {
  addSlot(tutorA, 20, 16);
  // two students book the same session: both get in, and a repeat by the same student is refused
  const results = [S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }), S(stu2, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) })];
  assert.deepEqual(results.map((r) => r.error || r.result), ['success', 'success']);
  assert.equal(S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).error, 'already_booked');
  assert.equal(g.rows('Bookings').filter((r) => r[7] === 'booked').length, 2);
  // a day off on the slot's date blocks a direct booking attempt, not just the listing
  addSlot(tutorB, 19, 16);
  S(owner, { action: 'csSaveEvent', event: { title: 'Off', type: 'holiday', start_date: '2026-11-19' } });
  assert.equal(S(g.login('s9@x.org'), { action: 'csBook', start: iso(19, 16), end: iso(19, 17) }).error, 'slot_taken');
  // students cannot use tutor actions; tutors cannot touch owner actions or other tutors' days off
  for (const action of ['csListAll', 'csSaveSlots', 'csCancelBooking', 'csFeed']) assert.equal(S(stu, { action }).error, 'not_scheduler');
  for (const action of ['csSavePolicies', 'csSaveAssignment', 'csRotateFeed', 'csRemovePerson']) assert.equal(S(tutorA, { action }).error, 'forbidden');
  const off = S(tutorB, { action: 'csSaveEvent', event: { title: 'Off', type: 'dayoff', start_date: '2026-11-20', tutor_email: 'tb@x.org' } }).event;
  assert.equal(S(tutorA, { action: 'csDeleteEvent', id: off.id }).error, 'forbidden');
  assert.equal(S(tutorA, { action: 'csSaveEvent', event: { title: 'Off', type: 'dayoff', start_date: '2026-11-20', tutor_email: 'tb@x.org' } }).error, 'forbidden');
  assert.equal(S(viewer, { action: 'csMoveBooking', bookingId: 'x', slotId: 'y' }).error, 'forbidden');
  assert.equal(g.post({ action: 'csListAll' }).error, 'unauthorized');
});

test('events keep a known color, a location and only https links', () => {
  const r = S(owner, { action: 'csSaveEvent', event: { title: 'Fair', type: 'event', start_date: '2026-12-10', color: 'teal', location: 'Gym', url: 'https://example.org/fair' } });
  assert.equal(r.result, 'success');
  assert.equal(r.event.color, 'teal'); assert.equal(r.event.location, 'Gym'); assert.equal(r.event.url, 'https://example.org/fair');
  const bad = S(owner, { action: 'csSaveEvent', event: { title: 'X', type: 'event', start_date: '2026-12-11', color: 'url(evil)', url: 'javascript:alert(1)' } });
  assert.equal(bad.event.color, ''); assert.equal(bad.event.url, '');
});

test('Discord: an edited event lists exactly what changed and who changed it', () => {
  hooks();
  const r = S(owner, { action: 'csSaveEvent', event: { title: 'Lab day', type: 'event', start_date: '2026-12-14', location: 'Room 1' } });
  const ev = r.event;
  assert.match(g.discord.at(-1).body.embeds[0].title, /New event: Lab day/);
  S(owner, { action: 'csSaveEvent', event: { ...ev, location: 'Room 2', start_time: '10:00', end_time: '11:00', color: 'blue' } });
  const e = g.discord.at(-1).body.embeds[0];
  assert.match(e.title, /Updated event/);
  assert.match(e.description, /Location:\*\* ~~Room 1~~ → Room 2/);
  assert.match(e.description, /Starts/);
  assert.match(e.description, /Color/);
  assert.doesNotMatch(e.description, /Name:/);
  assert.match(e.footer.text, /Edited by/);
  assert.equal(e.color, 0x1D4ED8);
  const n = g.discord.length;
  S(owner, { action: 'csSaveEvent', event: { ...ev, location: 'Room 2', start_time: '10:00', end_time: '11:00', color: 'blue' } });
  assert.equal(g.discord.length, n, 'no post when nothing changed');
});

test('one session: up to 10 tutors and any number of students', () => {
  for (let i = 0; i < 10; i++) S(owner, { action: 'csSavePerson', person: { email: `t${i}@x.org`, name: `T${i}`, role: 'tutor' } });
  const nine = Array.from({ length: 9 }, (_, i) => `t${i}@x.org`);
  assert.equal(addSlot(tutorA, 20, 16, { co_tutors: [...nine, 't9@x.org'] }).error, 'too_many_tutors');
  assert.equal(addSlot(tutorA, 20, 16, { co_tutors: ['teach@x.org'] }).error, 'invalid_tutor'); // viewers can't tutor
  const r = addSlot(tutorA, 20, 16, { co_tutors: ['TB@x.org', ...nine.slice(0, 8), 'ta@x.org'] });
  assert.equal(r.result, 'success');
  const slot = r.slots[0];
  assert.equal(slot.tutors.length, 10);
  assert.equal(slot.tutors[0], 'ta@x.org');
  // a class assigned to a co-tutor routes to the shared session
  S(owner, { action: 'csSaveAssignment', classId: g.classId, tutorEmail: 'tb@x.org' });
  for (let i = 0; i < 25; i++) assert.equal(S(g.login(`kid${i}@x.org`), { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).result, 'success');
  assert.equal(S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).result, 'success');
  const all = S(owner, { action: 'csListAll' });
  assert.equal(all.bookings.filter((b) => b.slot_id === slot.id && b.status === 'booked').length, 26);
  assert.equal(all.bookings[0].tutors.length, 10);
  // students see every tutor's name once revealed
  S(owner, { action: 'csSavePolicies', policies: { revealHours: 336 } });
  assert.match(S(stu, { action: 'csMySessions' }).sessions[0].tutor, /^Ana, Ben, T0/);
  // time can't change while students are booked, but co-tutors can
  assert.equal(S(tutorA, { action: 'csSaveSlots', slots: [{ id: slot.id, start: iso(20, 17), end: iso(20, 18) }] }).error, 'slot_booked');
  const edit = S(tutorA, { action: 'csSaveSlots', slots: [{ id: slot.id, start: slot.start, end: slot.end, location: 'Rm 12', co_tutors: 'tb@x.org' }] });
  assert.deepEqual(edit.slots[0].tutors, ['ta@x.org', 'tb@x.org']);
  // a day off for one tutor keeps the session open; for every tutor it hides it
  S(tutorA, { action: 'csSaveEvent', event: { title: 'Off', type: 'dayoff', start_date: '2026-11-20', tutor_email: 'ta@x.org' } });
  assert.equal(S(stu2, { action: 'csGetWeek' }).times.length, 1);
  S(tutorB, { action: 'csSaveEvent', event: { title: 'Off', type: 'dayoff', start_date: '2026-11-20', tutor_email: 'tb@x.org' } });
  assert.equal(S(stu2, { action: 'csGetWeek' }).times.length, 0);
  // iCal: one event for the session listing everyone
  const ics = g.ctx.doGet({ parameter: { action: 'ical', k: S(owner, { action: 'csFeed' }).token } }).getContent();
  assert.match(ics, /SUMMARY:Tutoring: 26 students with Ana\\, Ben/);
});

test('"me too": a tutor joins another tutor\'s session; students see "Ana and Ben"; leave works; lead cannot leave', () => {
  const slot = addSlot(tutorA, 20, 16).slots[0];
  assert.equal(S(viewer, { action: 'csJoinSlot', id: slot.id }).error, 'forbidden');
  const j = S(tutorB, { action: 'csJoinSlot', id: slot.id });
  assert.deepEqual(j.slot.tutors, ['ta@x.org', 'tb@x.org']);
  assert.deepEqual(S(tutorB, { action: 'csJoinSlot', id: slot.id }).slot.tutors, ['ta@x.org', 'tb@x.org'], 'joining twice is a no-op');
  S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) });
  S(owner, { action: 'csSavePolicies', policies: { revealHours: 336 } });
  assert.equal(S(stu, { action: 'csMySessions' }).sessions[0].tutor, 'Ana and Ben');
  assert.equal(S(tutorA, { action: 'csJoinSlot', id: slot.id, leave: true }).error, 'lead_cannot_leave');
  assert.deepEqual(S(tutorB, { action: 'csJoinSlot', id: slot.id, leave: true }).slot.tutors, ['ta@x.org']);
});

test('session customization: preset or hex color, name, max students; time off takes hex colors', () => {
  assert.equal(addSlot(tutorA, 20, 16, { color: '#12AB9f', title: 'Unit 3 review', capacity: 2 }).slots[0].color, '#12ab9f');
  assert.equal(addSlot(tutorA, 20, 18, { color: 'url(x)' }).slots[0].color, '');
  assert.equal(addSlot(tutorA, 21, 16, { color: 'teal' }).slots[0].color, 'teal');
  assert.equal(addSlot(tutorA, 21, 18, { capacity: 0 }).error, 'invalid_capacity');
  const w = S(stu, { action: 'csGetWeek' });
  assert.deepEqual(w.times.find((t) => t.start === iso(20, 16)).titles, ['Unit 3 review']);
  // the cap fills, then the time disappears for others and booking it fails
  assert.equal(S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).result, 'success');
  assert.equal(S(stu, { action: 'csMySessions' }).sessions[0].title, 'Unit 3 review');
  assert.equal(S(stu2, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).result, 'success');
  const s3 = g.login('s3@x.org');
  assert.equal(S(s3, { action: 'csGetWeek' }).times.some((t) => t.start === iso(20, 16)), false);
  assert.equal(S(s3, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).error, 'slot_taken');
  // the cap can't go below who is already booked; a save that leaves the fields out keeps them
  const id = S(owner, { action: 'csListAll' }).slots.find((x) => x.start === iso(20, 16)).id;
  assert.equal(S(tutorA, { action: 'csSaveSlots', slots: [{ id, start: iso(20, 16), end: iso(20, 17), capacity: 1 }] }).error, 'capacity_below_booked');
  const kept = S(tutorA, { action: 'csSaveSlots', slots: [{ id, start: iso(20, 16), end: iso(20, 17), location: 'Rm 9' }] }).slots[0];
  assert.deepEqual([kept.color, kept.title, String(kept.capacity)], ['#12ab9f', 'Unit 3 review', '2']);
  const ev = S(owner, { action: 'csSaveEvent', event: { title: 'Break', type: 'holiday', start_date: '2026-12-21', color: '#FF0080' } }).event;
  assert.equal(ev.color, '#ff0080');
});

test('Discord pings: bookings ping the session\'s tutors; session and calendar changes ping every owner and tutor with an ID', () => {
  hooks();
  S(owner, { action: 'csSavePerson', person: { email: 'ta@x.org', name: 'Ana', role: 'tutor', discord_user_id: '111111' } });
  S(owner, { action: 'csSavePerson', person: { email: 'tb@x.org', name: 'Ben', role: 'tutor', discord_user_id: '222222' } });
  S(owner, { action: 'csSavePerson', person: { email: 'own@x.org', name: 'Olive', role: 'owner', discord_user_id: '333333' } });
  S(owner, { action: 'csSavePerson', person: { email: 'teach@x.org', name: 'Teach', role: 'viewer', discord_user_id: '444444' } });
  addSlot(tutorA, 20, 16);
  let post = g.discord.at(-1).body;
  assert.equal(post.content, '<@333333> <@111111> <@222222>'); // People-list order
  assert.deepEqual(post.allowed_mentions, { parse: [], users: ['333333', '111111', '222222'] });
  S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) });
  post = g.discord.at(-1).body;
  assert.equal(g.discord.at(-1).url, 'https://discord.test/b');
  assert.equal(post.content, '<@111111>');
  S(owner, { action: 'csSaveEvent', event: { title: 'Break', type: 'holiday', start_date: '2026-11-25' } });
  assert.equal(g.discord.at(-1).body.content, '<@333333> <@111111> <@222222>');
  assert.doesNotMatch(g.discord.at(-1).body.content, /444444/);
});

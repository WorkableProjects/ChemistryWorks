// Chem Scheduler tutor program (#76) and workspace (#93): series, waitlist, session notes, no-show limit, hours, reminders,
// signed cancel link, feedback, prep card permission, resources, analytics (apps-script/SchedulerProgram.gs).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './helpers/gas.mjs';

let g, owner, tutorA, tutorB, viewer, stu, stu2, stu3;
const iso = (d, h, m = 0) => new Date(Date.UTC(2026, 10, d, h, m)).toISOString(); // clock = Wed Nov 18 2026 09:30 UTC
const S = (tok, body) => g.post({ idToken: tok, ...body });
const plain = (v) => JSON.parse(JSON.stringify(v));

beforeEach(() => {
  g = makeGas();
  const admins = g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']);
  admins.appendRow(['own@x.org', 'owner', '', '']); admins.appendRow(['teach@x.org', 'admin', '', '']);
  const L = (email, extra = {}) => g.login(email, { exp: 4102444800, ...extra }); // far-future expiry: tests move the clock
  owner = L('own@x.org'); viewer = L('teach@x.org');
  tutorA = L('ta@x.org'); tutorB = L('tb@x.org');
  stu = L('s1@x.org', { name: 'Sam Student' }); stu2 = L('s2@x.org', { name: 'Sue Two' }); stu3 = L('s3@x.org', { name: 'Tom Three' });
  S(owner, { action: 'csSavePerson', person: { email: 'ta@x.org', name: 'Ana', role: 'tutor' } });
  S(owner, { action: 'csSavePerson', person: { email: 'tb@x.org', name: 'Ben', role: 'tutor' } });
  const c = g.A({ action: 'saveClass', cls: { name: 'P1', period: '1', emails: ['s1@x.org', 's2@x.org', 's3@x.org'] } });
  g.classId = c.cls ? c.cls.id : c.id;
});
const addSlot = (tok, d, h, extra = {}) => S(tok, { action: 'csSaveSlots', slots: [{ start: iso(d, h), end: iso(d, h + 1), location: 'Rm 12', ...extra }] });
const book = (tok, d, h, extra = {}) => S(tok, { action: 'csBook', start: iso(d, h), end: iso(d, h + 1), ...extra });
const bookings = () => plain(S(owner, { action: 'csListAll' }).bookings);
const slotsAll = () => plain(S(owner, { action: 'csListAll' }).slots);

/* ------------------------------------------------------------------ recurrence */

test('series: slots share a series id and holidays and days off are skipped', () => {
  S(owner, { action: 'csSaveEvent', event: { title: 'Thanksgiving', type: 'holiday', start_date: '2026-11-26' } });
  S(tutorA, { action: 'csSaveEvent', event: { title: 'Off', type: 'dayoff', start_date: '2026-12-03', tutor_email: 'ta@x.org' } });
  const at = (m, d) => ({ start: new Date(Date.UTC(2026, m, d, 16)).toISOString(), end: new Date(Date.UTC(2026, m, d, 17)).toISOString(), location: 'Rm 12' });
  const slots = [at(10, 19), at(10, 26), at(11, 3), at(11, 10)];
  const r = S(tutorA, { action: 'csSaveSlots', slots, series: { id: 'sr-abc123', skipBlocked: true } });
  assert.equal(r.result, 'success');
  assert.deepEqual(plain(r.skipped), ['2026-11-26', '2026-12-03']);
  assert.equal(r.slots.length, 2);
  assert.ok(r.slots.every((s) => s.series_id === 'sr-abc123'));
  assert.equal(S(tutorA, { action: 'csSaveSlots', slots: [slots[1]], series: { id: 'sr-abc123' } }).error, 'all_blocked');
  // a plain save does not skip anything and has no series
  assert.equal(S(tutorA, { action: 'csSaveSlots', slots: [slots[1]] }).slots[0].series_id, '');
});

test('series: delete this session, or this and all later ones (booked sessions stay)', () => {
  const slots = [19, 20, 21, 22].map((d) => ({ start: iso(d, 16), end: iso(d, 17), location: 'Rm 12' }));
  const r = S(tutorA, { action: 'csSaveSlots', slots, series: { id: 'sr-del0001' } });
  const ids = r.slots.map((s) => s.id);
  assert.equal(S(stu, { action: 'csBook', start: iso(20, 16), end: iso(20, 17) }).result, 'success');
  assert.equal(S(tutorB, { action: 'csDeleteSlot', id: ids[1], scope: 'future' }).error, 'forbidden');
  const d = S(tutorA, { action: 'csDeleteSlot', id: ids[1], scope: 'future' });
  assert.deepEqual([d.result, d.deleted, d.kept], ['success', 2, 1]);
  assert.deepEqual(slotsAll().map((s) => s.id).sort(), [ids[0], ids[1]].sort());
  assert.equal(S(tutorA, { action: 'csDeleteSlot', id: ids[0] }).deleted, 1);
  assert.equal(S(tutorA, { action: 'csDeleteSlot', id: ids[1] }).error, 'slot_booked');
  // editing the room of a series member keeps the series id
  const one = S(tutorA, { action: 'csSaveSlots', slots: [{ id: ids[1], start: iso(20, 16), end: iso(20, 17), location: 'Rm 9' }] }).slots[0];
  assert.deepEqual([one.series_id, one.location], ['sr-del0001', 'Rm 9']);
});

/* ------------------------------------------------------------------ waitlist */

function fullSlot(extra = {}) {
  addSlot(tutorA, 19, 16, { capacity: 1, ...extra });
  assert.equal(book(stu, 19, 16, { topic: 'Moles' }).result, 'success');
}

test('waitlist: a full time is offered as full; open times cannot be waitlisted; leaving removes the entry', () => {
  fullSlot();
  const t = S(stu2, { action: 'csGetWeek' }).times.find((x) => x.start === iso(19, 16));
  assert.deepEqual([t.full, t.waitlisted], [true, false]);
  assert.equal(book(stu2, 19, 16).error, 'slot_taken');
  assert.equal(S(stu2, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17), topic: 'Moles' }).result, 'success');
  assert.equal(S(stu2, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17) }).error, 'already_waitlisted');
  assert.equal(S(stu, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17) }).error, 'already_booked');
  const w = S(stu2, { action: 'csGetWeek' });
  assert.equal(w.times.find((x) => x.start === iso(19, 16)).waitlisted, true);
  assert.equal(w.waitlist.length, 1);
  addSlot(tutorB, 20, 16);
  assert.equal(S(stu3, { action: 'csJoinWaitlist', start: iso(20, 16), end: iso(20, 17) }).error, 'slot_open');
  assert.equal(S(stu2, { action: 'csLeaveWaitlist', id: w.waitlist[0].id }).result, 'success');
  assert.equal(S(stu2, { action: 'csGetWeek' }).waitlist.length, 0);
});

test('waitlist: cancelling books the first waiting student under the lock, tells them, and fills only one place', () => {
  fullSlot();
  S(stu2, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17), topic: 'Gas laws', note: 'help' });
  g.tick(1000);
  S(stu3, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17) });
  const c = S(tutorA, { action: 'csCancelBooking', bookingId: bookings()[0].id });
  assert.deepEqual([c.result, c.promoted], ['success', 1]);
  const live = bookings().filter((b) => b.status === 'booked');
  assert.deepEqual(live.map((b) => b.student_email), ['s2@x.org']);
  assert.equal(live[0].topic, 'Gas laws');
  assert.equal(g.mail.length, 1);
  assert.equal(g.mail[0].to, 's2@x.org');
  // the freed place is gone: a student racing in right after the cancel finds the slot taken
  assert.equal(book(stu3, 19, 16).error, 'slot_taken');
  // s3 is still waiting and gets the next free place
  assert.equal(S(tutorA, { action: 'csCancelBooking', bookingId: live[0].id }).promoted, 1);
  assert.deepEqual(bookings().filter((b) => b.status === 'booked').map((b) => b.student_email), ['s3@x.org']);
  assert.equal(S(owner, { action: 'csListAll' }).waitlist.length, 0);
});

test('waitlist: a student who cannot take the place any more is skipped; a raised limit also promotes', () => {
  fullSlot();
  S(stu2, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17) });
  S(stu3, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17) });
  addSlot(tutorB, 20, 16);
  assert.equal(book(stu2, 20, 16).result, 'success'); // s2 uses their one booking this week
  const full = slotsAll().find((s) => s.start === iso(19, 16));
  assert.equal(S(tutorA, { action: 'csCancelBooking', bookingId: bookings().find((b) => b.student_email === 's1@x.org').id }).promoted, 1);
  assert.deepEqual(bookings().filter((b) => b.slot_id === full.id && b.status === 'booked').map((b) => b.student_email), ['s3@x.org']);
  // raising the limit pulls in waiting students
  addSlot(tutorA, 20, 18, { capacity: 1 });
  assert.equal(book(stu, 20, 18).result, 'success');
  S(g.login('s4@x.org'), { action: 'csJoinWaitlist', start: iso(20, 18), end: iso(20, 19) });
  const id = slotsAll().find((s) => s.start === iso(20, 18)).id;
  S(tutorA, { action: 'csSaveSlots', slots: [{ id, start: iso(20, 18), end: iso(20, 19), capacity: 2 }] });
  assert.equal(bookings().filter((b) => b.slot_id === id && b.status === 'booked').length, 2);
});

/* ------------------------------------------------------------------ session notes, no-show limit */

test('session notes: only a tutor on the session logs, not before it starts; students see attendance and topics', () => {
  addSlot(tutorA, 19, 16);
  const id = slotsAll()[0].id;
  book(stu, 19, 16, { topic: 'Moles' }); book(stu2, 19, 16);
  const [b1, b2] = bookings().map((b) => b.id);
  const log = (tok, over = {}) => S(tok, { action: 'csLogSession', slotId: id, topics: ['Moles', 'Limiting reagent'], teacherNote: 'Sam needs more practice.', attendance: { [b1]: 'attended', [b2]: 'no_show' }, ...over });
  assert.equal(log(tutorA).error, 'too_early');
  g.setClock(Date.UTC(2026, 10, 19, 18));
  assert.equal(log(tutorB).error, 'forbidden');
  assert.equal(log(viewer).error, 'forbidden');
  assert.equal(log(tutorA, { attendance: { [b1]: 'whenever' } }).error, 'invalid_attendance');
  assert.equal(log(tutorA, { attendance: { nope: 'attended' } }).error, 'not_found');
  const r = log(tutorA);
  assert.equal(r.result, 'success');
  assert.equal(r.log.topics, 'Moles, Limiting reagent');
  assert.equal(log(owner, { teacherNote: 'updated' }).log.teacher_note, 'updated'); // the owner may log any session; logging again replaces the log
  const mine = S(stu, { action: 'csMySessions' }).sessions[0];
  assert.deepEqual([mine.attendance, mine.canFeedback, mine.topic], ['attended', true, 'Moles']);
  assert.equal(JSON.stringify(S(stu, { action: 'csMySessions' })).includes('updated'), false, 'the note for the teacher is not shown to students');
  assert.equal(S(owner, { action: 'csListAll' }).logs[0].teacher_note, 'updated');
});

test('no-show limit: blocks booking and waitlisting after the limit this semester, and the limit is adjustable', () => {
  const slotH = g.run('CS_SLOT_HEADERS'), bookH = g.run('CS_BOOKING_HEADERS');
  [14, 15, 16].forEach((d, i) => {
    g.ctx.csWrite_('Slots', slotH, { id: `old${i}`, tutor_email: 'ta@x.org', start: iso(d, 8), end: iso(d, 9), status: 'open' });
    g.ctx.csWrite_('Bookings', bookH, { id: `bo${i}`, slot_id: `old${i}`, student_email: 's1@x.org', student_name: 'Sam', status: 'booked', attendance: 'no_show' });
  });
  addSlot(tutorA, 19, 16, { capacity: 1 });
  assert.deepEqual(plain(S(stu, { action: 'csGetWeek' }).noShow), { count: 3, limit: 3, blocked: true });
  const r = book(stu, 19, 16);
  assert.deepEqual([r.error, r.limit, r.count], ['no_show_limit', 3, 3]);
  assert.equal(book(stu2, 19, 16).result, 'success');
  assert.equal(S(stu, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17) }).error, 'no_show_limit');
  assert.equal(S(owner, { action: 'csSavePolicies', policies: { no_show_limit: 4 } }).policies.no_show_limit, 4);
  assert.equal(S(stu, { action: 'csGetWeek' }).noShow.blocked, false);
  S(owner, { action: 'csSavePolicies', policies: { no_show_limit: 2 } });
  assert.equal(S(stu, { action: 'csGetWeek' }).noShow.blocked, true);
  S(owner, { action: 'csSavePolicies', policies: { no_show_limit: 0 } });
  assert.equal(S(stu, { action: 'csGetWeek' }).noShow.blocked, false);
  // no-shows before the semester started do not count
  S(owner, { action: 'csSavePolicies', policies: { no_show_limit: 3, semester_start: '2026-11-17' } });
  assert.equal(S(stu, { action: 'csGetWeek' }).noShow.count, 0);
  assert.equal(g.run("cspSemesterStart_({}, '2026-11-18')"), '2026-08-01');
  assert.equal(g.run("cspSemesterStart_({}, '2027-02-03')"), '2027-01-01');
  assert.equal(g.run("cspSemesterStart_({ semester_start: '2026-09-07' }, '2026-11-18')"), '2026-09-07');
  assert.equal(g.run("cspSemesterStart_({ semester_start: '2027-09-07' }, '2026-11-18')"), '2026-08-01', 'a future start date is ignored');
});

test('default no-show limit is 3 per semester', () => {
  assert.equal(S(owner, { action: 'csListAll' }).policies.no_show_limit, 3);
  assert.equal(S(owner, { action: 'csListAll' }).policies.share_scores_with_tutors, false);
});

test('feedback: only after an attended session, once per booking, only the student\'s own', () => {
  addSlot(tutorA, 19, 16);
  book(stu, 19, 16);
  const id = slotsAll()[0].id, b = bookings()[0].id;
  assert.equal(S(stu, { action: 'csFeedback', bookingId: b, helpful: true }).error, 'not_attended');
  g.setClock(Date.UTC(2026, 10, 19, 18));
  S(tutorA, { action: 'csLogSession', slotId: id, attendance: { [b]: 'late' } });
  assert.equal(S(stu2, { action: 'csFeedback', bookingId: b, helpful: true }).error, 'not_found');
  assert.equal(S(stu, { action: 'csFeedback', bookingId: b }).error, 'invalid_feedback');
  assert.equal(S(stu, { action: 'csFeedback', bookingId: b, helpful: false, comment: 'Too fast' }).result, 'success');
  const s = S(stu, { action: 'csMySessions' }).sessions[0];
  assert.deepEqual([s.feedback, s.canFeedback], ['no', false]);
  assert.equal(bookings()[0].feedback_comment, 'Too fast');
});

/* ------------------------------------------------------------------ hours */

test('hours: sessions with an attended or late student count for every tutor on them, by month and semester', () => {
  const slot = (id, start, end, co = '') => g.ctx.csWrite_('Slots', g.run('CS_SLOT_HEADERS'), { id, tutor_email: 'ta@x.org', co_tutors: co, start, end, status: 'open', location: 'Rm 1' });
  slot('a', iso(10, 16), iso(10, 17)); slot('b', iso(12, 16), iso(12, 17, 30), 'tb@x.org'); slot('c', iso(13, 16), iso(13, 17));
  slot('d', '2026-10-20T16:00:00.000Z', '2026-10-20T17:00:00.000Z'); slot('e', iso(17, 16), iso(17, 17));
  const bk = (id, slot_id, attendance) => g.ctx.csWrite_('Bookings', g.run('CS_BOOKING_HEADERS'), { id, slot_id, student_email: `${id}@x.org`, student_name: id, status: 'booked', attendance });
  bk('p', 'a', 'attended'); bk('q', 'b', 'late'); bk('r', 'c', 'no_show'); bk('s', 'd', 'attended'); bk('t', 'e', '');
  const h = S(tutorA, { action: 'csHours' });
  assert.equal(h.tutors.length, 1);
  const a = h.tutors[0];
  assert.deepEqual([a.sessions, a.minutes], [3, 60 + 90 + 60]);
  assert.deepEqual(plain(a.months).map((m) => [m.month, m.sessions, m.minutes]), [['2026-10', 1, 60], ['2026-11', 2, 150]]);
  assert.deepEqual(plain(a.semester), { sessions: 3, minutes: 210 });
  assert.equal(h.semesterStart, '2026-08-01');
  const all = S(owner, { action: 'csHours' });
  assert.deepEqual(plain(all.tutors).map((t) => [t.email, t.sessions, t.minutes]), [['ta@x.org', 3, 210], ['tb@x.org', 1, 90]]);
  assert.equal(S(viewer, { action: 'csHours' }).error, 'forbidden');
  S(owner, { action: 'csSavePolicies', policies: { semester_start: '2026-11-01' } });
  assert.deepEqual(plain(S(tutorA, { action: 'csHours' }).tutors[0].semester), { sessions: 2, minutes: 150 });
});

/* ------------------------------------------------------------------ reminders and the signed cancel link */

test('reminder windows: a day before and an hour before, once each, not for brand-new bookings', () => {
  const H = 3600000, now = Date.UTC(2026, 10, 18, 9, 30);
  const due = (hoursAhead, flags = '', createdAgoMin = 600) => plain(g.ctx.cspReminderDue_(now + hoursAhead * H, now - createdAgoMin * 60000, now, flags));
  assert.deepEqual(due(24), ['d1']);
  assert.deepEqual(due(23), ['d1']);
  assert.deepEqual(due(25), ['d1']);
  assert.deepEqual(due(26), []);
  assert.deepEqual(due(22.9), []);
  assert.deepEqual(due(24, 'd1'), []);
  assert.deepEqual(due(1), ['h1']);
  assert.deepEqual(due(0.4), []);
  assert.deepEqual(due(1.6), []);
  assert.deepEqual(due(1, 'd1,h1'), []);
  assert.deepEqual(due(24, '', 10), [], 'booked 10 minutes ago: just confirmed');
});

test('reminder trigger: emails the student with a cancel link, marks it sent, skips a low quota and logs it', () => {
  addSlot(tutorA, 19, 10);
  book(stu, 19, 10, { topic: 'Moles' });
  g.setClock(Date.UTC(2026, 10, 18, 10, 0, 1)); // about 24 h before
  assert.equal(g.ctx.cspSendReminders().sent, 1);
  assert.equal(g.mail.length, 1);
  assert.match(g.mail[0].subject, /tomorrow/);
  assert.match(/https:\/\/script\.test\S+/.exec(g.mail[0].body)[0], /action=csCancelLink&t=/);
  assert.equal(bookings()[0].reminded, 'd1');
  assert.equal(g.ctx.cspSendReminders().sent, 0, 'not sent twice');
  g.setClock(Date.UTC(2026, 10, 19, 9, 0));
  g.mailQuota = 3;
  assert.equal(g.ctx.cspSendReminders().sent, 0);
  assert.ok(g.rows('Errors').some((row) => /backend:csp:mail/.test(row[1])), 'a low quota is logged');
  assert.equal(bookings()[0].reminded, 'd1', 'skipped reminders are retried by the next run');
  g.mailQuota = 50;
  assert.equal(g.ctx.cspSendReminders().sent, 1);
  assert.equal(bookings()[0].reminded, 'd1,h1');
  S(owner, { action: 'csSavePolicies', policies: { session_reminders: false } });
  assert.equal(g.ctx.cspSendReminders().skipped, 'off');
});

test('reminder trigger posts the next hour to Discord with the tutors pinged', () => {
  g.props.DISCORD_WEBHOOK_REMINDERS = 'https://discord.test/r';
  S(owner, { action: 'csSavePerson', person: { email: 'ta@x.org', name: 'Ana', role: 'tutor', discord_user_id: '555555' } });
  addSlot(tutorA, 19, 10); book(stu, 19, 10);
  g.setClock(Date.UTC(2026, 10, 19, 9, 0));
  g.ctx.cspSendReminders();
  const post = g.discord.find((d) => d.url === 'https://discord.test/r');
  assert.ok(post);
  assert.match(post.body.content, /<@555555>/);
});

test('signed token: verifies, expires at the session start, and cannot be changed', () => {
  const t = g.ctx.cspSign_('bk-1', Date.UTC(2026, 10, 19, 10) / 1000);
  assert.deepEqual(plain(g.ctx.cspVerify_(t)), { ok: true, bookingId: 'bk-1' });
  assert.equal(g.ctx.cspVerify_(t, Date.UTC(2026, 10, 19, 10)).error, 'expired');
  assert.equal(g.ctx.cspVerify_(t, Date.UTC(2026, 10, 19, 9, 59)).ok, true);
  const [id, exp, sig] = t.split('.');
  assert.equal(g.ctx.cspVerify_(`bk-2.${exp}.${sig}`).error, 'invalid');
  assert.equal(g.ctx.cspVerify_(`${id}.${Number(exp) + 3600}.${sig}`).error, 'invalid');
  assert.equal(g.ctx.cspVerify_(`${id}.${exp}.${'0'.repeat(32)}`).error, 'invalid');
  assert.equal(g.ctx.cspVerify_('junk').error, 'invalid');
  g.props.CSP_SECRET = 'another-secret';
  assert.equal(g.ctx.cspVerify_(t).error, 'invalid');
});

test('cancel link: a visit only asks; confirming cancels, promotes the waitlist, and stops working once the session started', () => {
  fullSlot();
  S(stu2, { action: 'csJoinWaitlist', start: iso(19, 16), end: iso(19, 17) });
  const b = bookings()[0];
  const slotStart = Date.UTC(2026, 10, 19, 16) / 1000;
  const get = (t) => g.ctx.doGet({ parameter: { action: 'csCancelLink', t, confirm: '1' } }).getContent();
  assert.match(get('bad'), /not valid/);
  // A plain visit (e.g. a mail scanner prefetching the link) only shows the confirm page.
  const visit = g.ctx.doGet({ parameter: { action: 'csCancelLink', t: g.ctx.cspSign_(b.id, slotStart) } }).getContent();
  assert.match(visit, /Cancel your tutoring session\?/);
  assert.match(visit, /name="confirm" value="1"/);
  assert.equal(bookings().find((x) => x.id === b.id).status, 'booked');
  assert.match(get(g.ctx.cspSign_(b.id, slotStart)), /Session cancelled/);
  assert.equal(bookings().find((x) => x.id === b.id).status, 'cancelled');
  assert.match(bookings().find((x) => x.id === b.id).cancel_reason, /reminder link/);
  assert.deepEqual(bookings().filter((x) => x.status === 'booked').map((x) => x.student_email), ['s2@x.org']);
  assert.match(get(g.ctx.cspSign_(b.id, slotStart)), /Already cancelled/);
  const next = bookings().find((x) => x.status === 'booked').id;
  S(owner, { action: 'csSavePolicies', policies: { studentCancel: false } });
  assert.match(get(g.ctx.cspSign_(next, slotStart)), /turned off/);
  g.setClock(Date.UTC(2026, 10, 19, 16, 1));
  assert.match(get(g.ctx.cspSign_(next, slotStart)), /expired/);
});

/* ------------------------------------------------------------------ workspace, prep card, resources, profile */

function seedWork() {
  const T = g.ctx.getSheet_('Tests', g.run('TEST_HEADERS'));
  const quiz = { title: 'Mole quiz', questions: [{ id: 'q1', text: 'How many moles in 18 g of water?', tags: ['tg_a'] }, { id: 'q2', text: 'Limiting reagent?', tags: ['tg_a'] }, { id: 'q3', text: 'Name NaCl', tags: ['tg_b'] }] };
  T.appendRow(['T1', 'Mole quiz', '', JSON.stringify(quiz), 'own@x.org']);
  const tags = g.ctx.getSheet_('Tags', g.run('TAG_HEADERS'));
  tags.appendRow(['tg_a', '', 'Moles', 'teal', '', '', '', '', '', '']); tags.appendRow(['tg_b', '', 'Naming', 'blue', '', '', '', '', '', '']);
  const resp = JSON.stringify([{ questionId: 'q1', pointsEarned: 0, pointsPossible: 1 }, { questionId: 'q2', pointsEarned: 1, pointsPossible: 1 }, { questionId: 'q3', pointsEarned: 0, pointsPossible: 1 }]);
  g.addSubmission({ Timestamp: iso(15, 9), 'Student Name': 'Sam', 'Student Email': 's1@x.org', 'Test Code': 'T1', 'Test Title': 'Mole quiz', Status: 'Graded', 'Final Percentage (%)': 33, 'Detailed Responses (JSON)': resp });
}

test('prep card: topic and note always, recent scores and missed questions only when the owner enables sharing', () => {
  seedWork();
  addSlot(tutorA, 19, 16);
  book(stu, 19, 16, { topic: 'Moles', note: 'Moles: stuck on molar mass' });
  const ws = () => S(tutorA, { action: 'csGetWorkspace' });
  let r = ws();
  assert.equal(r.sharesScores, false);
  const st = r.sessions[0].students[0];
  assert.deepEqual([st.topic, st.note, st.prep], ['Moles', 'Moles: stuck on molar mass', undefined]);
  assert.equal(JSON.stringify(r).includes('How many moles'), false);
  assert.equal(S(owner, { action: 'csSavePolicies', policies: { share_scores_with_tutors: true } }).policies.share_scores_with_tutors, true);
  r = ws();
  const prep = plain(r.sessions[0].students[0].prep);
  assert.equal(r.sharesScores, true);
  assert.deepEqual(prep.recent.map((x) => [x.test, x.pct]), [['Mole quiz', 50]]);
  assert.deepEqual(prep.missed.map((x) => x.question), ['How many moles in 18 g of water?']);
  assert.equal(JSON.stringify(prep).includes('Name NaCl'), false, 'other topics stay out');
  assert.equal(S(tutorB, { action: 'csGetWorkspace' }).sessions.length, 0);
  assert.equal(S(owner, { action: 'csGetWorkspace' }).sessions.length, 1);
  assert.equal(S(viewer, { action: 'csGetWorkspace' }).error, 'forbidden');
  assert.equal(S(stu, { action: 'csGetWorkspace' }).error, 'not_scheduler');
});

test('my students: repeat students with past sessions, notes and attendance, for the tutor\'s own sessions', () => {
  S(owner, { action: 'csSavePolicies', policies: { maxPerWindow: 3 } });
  addSlot(tutorA, 19, 10); addSlot(tutorA, 20, 10); addSlot(tutorB, 19, 14);
  book(stu, 19, 10); book(stu, 20, 10);
  book(stu2, 19, 14);
  const sid = slotsAll().find((s) => s.start === iso(19, 10)).id;
  g.setClock(Date.UTC(2026, 10, 19, 18));
  const bid = bookings().find((b) => b.student_email === 's1@x.org' && b.slot_id === sid).id;
  S(tutorA, { action: 'csLogSession', slotId: sid, topics: ['Moles'], teacherNote: 'Good progress', attendance: { [bid]: 'attended' } });
  const r = S(tutorA, { action: 'csMyStudents' });
  assert.deepEqual(plain(r.students).map((x) => [x.email, x.total, x.repeat, x.attended]), [['s1@x.org', 2, true, 1]]);
  assert.equal(r.students[0].sessions.find((x) => x.teacherNote).teacherNote, 'Good progress');
  assert.equal(S(owner, { action: 'csMyStudents' }).students.length, 2);
  assert.equal(g.A({ action: 'studentTutoring', email: 's1@x.org' }).student.total, 2);
});

test('profile and onboarding are saved per tutor; strong topics steer the choice between sessions at the same time', () => {
  assert.equal(S(viewer, { action: 'csSaveProfile', topics: ['Moles'] }).error, 'forbidden');
  const p = S(tutorB, { action: 'csSaveProfile', topics: ['Moles', 'moles', 'Gas laws'], onboarding: { done: ['profile', 'x y'], dismissed: false } }).profile;
  assert.deepEqual(plain(p.topics), ['Moles', 'Gas laws']);
  assert.deepEqual(plain(p.onboarding), { dismissed: false, done: ['profile'] });
  assert.equal(S(tutorB, { action: 'csSaveProfile', onboarding: { dismissed: true } }).profile.onboarding.dismissed, true);
  assert.deepEqual(plain(S(tutorB, { action: 'csListAll' }).profile.topics), ['Moles', 'Gas laws']);
  assert.equal(S(viewer, { action: 'csListAll' }).profile, undefined);
  addSlot(tutorA, 19, 16); addSlot(tutorB, 19, 16);
  assert.deepEqual(plain(S(stu, { action: 'csGetWeek' }).times[0].topics), ['Moles', 'Gas laws']);
  book(stu, 19, 16, { topic: 'gas laws' });
  assert.equal(S(owner, { action: 'csListAll' }).bookings[0].tutor_email, 'tb@x.org');
  S(owner, { action: 'csSavePolicies', policies: { topics: ['Moles', ' Gas  laws ', 'moles', ''] } });
  assert.deepEqual(plain(S(stu, { action: 'csGetWeek' }).policies.topics), ['Moles', 'Gas laws']);
});

test('resource library: the owner adds, tutors and viewers read', () => {
  const add = (tok, r) => S(tok, { action: 'csSaveResource', resource: r });
  assert.equal(add(tutorA, { title: 'Mole map', url: 'https://x.org/a', topic: 'Moles' }).error, 'forbidden');
  assert.equal(add(owner, { title: '', url: 'https://x.org/a' }).error, 'missing_title');
  assert.equal(add(owner, { title: 'Bad', url: 'javascript:alert(1)' }).error, 'invalid_url');
  const r = add(owner, { title: 'Mole map', url: 'https://x.org/a', topic: 'Moles', kind: 'link' });
  assert.equal(r.result, 'success');
  assert.equal(add(owner, { title: 'Tip', kind: 'note', note: 'Start with units', topic: 'Moles' }).result, 'success');
  assert.equal(S(tutorA, { action: 'csListResources' }).resources.length, 2);
  assert.equal(S(viewer, { action: 'csListResources' }).resources.length, 2);
  assert.equal(S(tutorA, { action: 'csDeleteResource', id: r.resource.id }).error, 'forbidden');
  assert.equal(S(owner, { action: 'csDeleteResource', id: r.resource.id }).result, 'success');
  assert.equal(S(tutorA, { action: 'csListResources' }).resources.length, 1);
});

/* ------------------------------------------------------------------ analytics */

test('analytics: owner only; sessions per week, no-show rate, top topics, and a labelled score comparison', () => {
  const slot = (id, start) => g.ctx.csWrite_('Slots', g.run('CS_SLOT_HEADERS'), { id, tutor_email: 'ta@x.org', start, end: new Date(new Date(start).getTime() + 3600000).toISOString(), status: 'open' });
  const bk = (id, slot_id, email, attendance, topic) => g.ctx.csWrite_('Bookings', g.run('CS_BOOKING_HEADERS'), { id, slot_id, student_email: email, student_name: id, class_id: g.classId, status: 'booked', attendance, topic });
  slot('a', iso(9, 16)); slot('b', iso(10, 16)); slot('c', iso(17, 16));
  bk('1', 'a', 's1@x.org', 'attended', 'Moles'); bk('2', 'a', 's2@x.org', 'no_show', 'Moles'); bk('3', 'b', 's1@x.org', 'attended', 'Gas laws'); bk('4', 'c', 's3@x.org', 'attended', 'Moles');
  const sub = (email, d, pct) => g.addSubmission({ Timestamp: iso(d, 9), 'Student Name': email, 'Student Email': email, 'Test Code': 'T1', Status: 'Graded', 'Final Percentage (%)': pct });
  sub('s1@x.org', 5, 50); sub('s1@x.org', 12, 70);   // attended: +20
  sub('s2@x.org', 5, 60); sub('s2@x.org', 12, 62);   // never attended: before/after the class's first session (+2)
  assert.equal(S(tutorA, { action: 'csAnalytics' }).error, 'forbidden');
  const r = S(owner, { action: 'csAnalytics' });
  assert.equal(r.result, 'success');
  assert.deepEqual(plain(r.weeks), [{ week: '2026-11-09', sessions: 3 }, { week: '2026-11-16', sessions: 1 }]);
  assert.deepEqual([r.attended, r.noShows, r.noShowRate], [3, 1, 25]);
  assert.deepEqual(plain(r.topics), [{ topic: 'Moles', count: 3 }, { topic: 'Gas laws', count: 1 }]);
  assert.deepEqual(plain(r.scoreChange), { attended: { n: 1, avgChange: 20 }, notAttended: { n: 1, avgChange: 2 } });
  assert.match(r.note, /correlation/);
});

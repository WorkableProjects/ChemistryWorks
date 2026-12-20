// Chem Scheduler tutor program (#76) and workspace (#93): booking with a waitlist, topic picker, feedback, no-show limit,
// logging session notes, the prep card permission flag, repeating sessions with holiday skipping, volunteer hours, onboarding, policies.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid, signIn, waitText } from './helpers.mjs';
import { mockScheduler, openApp, at, ymd, addDays, openSlotForm, savedSlots } from './scheduler-helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const waitToast = (s, re) => s.page.waitForFunction((src) => [...document.querySelectorAll('.cs-toast')].some((t) => new RegExp(src).test(t.textContent)), re.source);
const slotAt = (id, tutor, start, mins, extra = {}) => ({ id, tutor_email: tutor, start: start.toISOString(), end: new Date(start.getTime() + mins * 60000).toISOString(), location: 'Rm 12',
  status: 'open', blocked: false, tutors: [tutor], ...extra });
const goTab = (s, id) => s.page.locator(tid(`csa-tab-${id}`)).first().click();

/* ------------------------------------------------------------------ student side */

function studentMock(s, over = {}) {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const from = new Date(day); from.setDate(day.getDate() - ((day.getDay() + 1) % 7));
  // The full time is on the window's last day (Friday) at 4 pm. My sessions hides waitlist entries that have ended, so when
  // that time is under two hours away (a Friday afternoon run), use next week's window instead.
  const fri4pm = new Date(from); fri4pm.setDate(from.getDate() + 6); fri4pm.setHours(16, 0, 0, 0);
  if (fri4pm - now < 2 * 3600000) from.setDate(from.getDate() + 7);
  const to = new Date(from); to.setDate(from.getDate() + 7);
  const f = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const slotDay = new Date(to); slotDay.setDate(to.getDate() - 1);
  const start = new Date(slotDay); start.setHours(16, 0, 0, 0);
  const end = new Date(start); end.setMinutes(30);
  const st = { calls: [], waitlist: [], sessions: [], noShow: { count: 0, limit: 3, blocked: false }, ...over };
  st.time = { start: start.toISOString(), end: end.toISOString() };
  s.onGas = (b) => {
    if (!String(b.action).startsWith('cs')) return null;
    st.calls.push(b);
    if (b.action === 'csGetWeek') {
      return { result: 'success', window: { from: f(from), to: f(to) }, classId: 'c1', policies: { studentCancel: true, cancelCutoffHours: 0, maxPerWindow: 1, topics: ['Moles', 'Gas laws'], noShowLimit: 3 },
        times: [{ start: start.toISOString(), end: end.toISOString(), locations: ['Room 12'], topics: ['Moles'], full: true, waitlisted: st.waitlist.length > 0 }],
        events: [], sessions: st.sessions, waitlist: st.waitlist, noShow: st.noShow };
    }
    if (b.action === 'csJoinWaitlist') { st.waitlist = [{ id: 'w1', start: b.start, end: b.end }]; return { result: 'success', waitlist: st.waitlist[0] }; }
    if (b.action === 'csLeaveWaitlist') { st.waitlist = []; return { result: 'success' }; }
    if (b.action === 'csFeedback') return { result: 'success' };
    return null;
  };
  return st;
}

test('student: a full time offers the waitlist, with a topic picker; then leaves the waitlist from My sessions', async () => {
  const s = await newSession(env);
  try {
    const st = studentMock(s);
    await s.page.goto(`${s.url}/?view=scheduler`);
    await signIn(s.page);
    const full = s.page.locator(`${tid('cs-week')} ${tid('cs-slot-full')}`);
    await full.waitFor();
    assert.match(await full.textContent(), /Full/);
    await full.click();
    const dlg = s.page.locator(tid('cs-dialog'));
    assert.match(await dlg.locator(tid('cs-full-note')).textContent(), /booked automatically/);
    await waitText(dlg.locator(tid('cs-waitlist')), 'Join waitlist');
    await dlg.locator(tid('cs-topic-chip'), { hasText: 'Moles' }).click();
    assert.equal(await dlg.locator('#cs-topic').inputValue(), 'Moles');
    assert.match(await dlg.locator(tid('cs-topic-match')).textContent(), /strong in Moles/);
    await dlg.locator(tid('cs-waitlist')).click();
    await waitToast(s, /On the waitlist for/);
    const join = st.calls.find((c) => c.action === 'csJoinWaitlist');
    assert.equal(join.topic, 'Moles');
    assert.equal(st.calls.some((c) => c.action === 'csBook'), false);
    // the time now says it is waitlisted, and My sessions lists it with Leave waitlist
    await s.page.locator(`${tid('cs-week')} ${tid('cs-slot-full')}`).waitFor();
    assert.match(await s.page.locator(`${tid('cs-week')} ${tid('cs-slot-full')}`).textContent(), /Waitlisted/);
    await s.page.locator(tid('cs-tab-sessions')).click();
    const card = s.page.locator(tid('cs-waiting'));
    await card.waitFor();
    await card.getByRole('button', { name: /Leave the waitlist/ }).click();
    await waitToast(s, /You left the waitlist/);
    assert.equal(st.calls.some((c) => c.action === 'csLeaveWaitlist'), true);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('student: an attended session asks "Was this helpful?" with one tap and an optional comment', async () => {
  const s = await newSession(env);
  try {
    const past = at(-2, 16);
    const st = studentMock(s, { sessions: [{ id: 'bk1', status: 'booked', start: past.toISOString(), end: new Date(past.getTime() + 1800000).toISOString(), location: 'Room 12', tutor: 'Ana', canCancel: false,
      attendance: 'attended', canFeedback: true, topic: 'Moles' }] });
    await s.page.goto(`${s.url}/?view=scheduler#sessions`);
    await signIn(s.page);
    await s.page.locator(tid('cs-tab-sessions')).click();
    const box = s.page.locator(tid('cs-feedback'));
    await box.waitFor();
    assert.match(await s.page.locator(tid('cs-attendance')).textContent(), /Attended/);
    await box.locator(tid('cs-feedback-no')).click();
    await box.locator(tid('cs-feedback-comment')).fill('Too fast for me');
    await box.locator(tid('cs-feedback-send')).click();
    await waitToast(s, /Comment sent/);
    const calls = st.calls.filter((c) => c.action === 'csFeedback');
    assert.deepEqual(calls.map((c) => [c.helpful, c.comment]), [[false, ''], [false, 'Too fast for me']]);
    assert.equal(await s.page.locator(tid('cs-feedback')).count(), 0);
  } finally { await s.close(); }
});

test('student: at the no-show limit a clear message shows and booking is turned off', async () => {
  const s = await newSession(env);
  try {
    studentMock(s, { noShow: { count: 3, limit: 3, blocked: true } });
    await s.page.goto(`${s.url}/?view=scheduler`);
    await signIn(s.page);
    assert.match(await s.page.locator(tid('cs-noshow')).textContent(), /missed 3 booked sessions this semester.*limit \(3\)/);
    // Booking is turned off: the full time cannot be opened to join its waitlist.
    assert.equal(await s.page.locator(`${tid('cs-week')} ${tid('cs-slot-full')}`).isDisabled(), true);
  } finally { await s.close(); }
});

/* ------------------------------------------------------------------ tutor workspace */

/** The scheduler mock plus workspace actions. `ws` is what csGetWorkspace returns. */
function workspaceMock(s, { role = 'tutor', ws, profile, extra = {} } = {}) {
  const st = mockScheduler(s, { role, ...extra });
  const base = s.onGas;
  st.ws = ws;
  st.profile = profile;
  s.onGas = (b) => {
    if (b.action === 'csListAll') { const r = base(b); r.profile = st.profile; r.waitlist = []; r.logs = []; return r; }
    if (b.action === 'csGetWorkspace') { st.calls.push(b); return { result: 'success', ...st.ws }; }
    if (b.action === 'csLogSession') { st.calls.push(b); return { result: 'success', log: {}, bookings: [] }; }
    if (b.action === 'csSaveProfile') { st.calls.push(b); st.profile = { ...st.profile, ...(b.topics ? { topics: b.topics } : {}), ...(b.onboarding ? { onboarding: b.onboarding } : {}) }; return { result: 'success', profile: st.profile }; }
    if (b.action === 'csListResources') { st.calls.push(b); return { result: 'success', resources: [{ id: 'r1', topic: 'Moles', title: 'Mole map', kind: 'link', url: 'https://example.org/moles', note: 'Start here' }] }; }
    return base(b);
  };
  return st;
}
const pastSlot = () => { const t = at(0, 8); t.setTime(Date.now() - 3 * 3600000); return slotAt('p1', 'own@x.org', t, 30, { title: '' }); };
const student = (id, name, topic, extra = {}) => ({ bookingId: id, email: `${id}@x.org`, name, topic, note: `${topic}: stuck`, attendance: '', feedback: '', ...extra });

test('tutor: Workspace lists a finished session that needs notes; one dialog logs attendance, topics and a note for the teacher', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const slot = pastSlot();
    const st = workspaceMock(s, { ws: { sharesScores: false, topics: ['Moles'], sessions: [{ slot, students: [student('b1', 'Sam Lee', 'Moles'), student('b2', 'Kim Park', 'Gas laws')], log: null }] },
      profile: { topics: [], onboarding: { dismissed: true, done: [] } } });
    await openApp(s);
    await goTab(s, 'workspace');
    const todo = s.page.locator(tid('csp-todo'));
    await todo.waitFor();
    assert.match(await todo.textContent(), /Sam Lee/);
    assert.match(await todo.textContent(), /Needs notes/);
    await todo.locator(tid('csp-log-open')).click();
    const dlg = s.page.locator(tid('csp-log-dialog'));
    await dlg.waitFor();
    assert.equal(await dlg.locator(tid('csp-log-topics')).inputValue(), 'Moles, Gas laws');
    await dlg.locator(tid('csp-att-b1-attended')).check();
    await dlg.locator(tid('csp-att-b2-no_show')).check();
    await dlg.locator(tid('csp-log-topics')).fill('Moles, limiting reagent');
    await dlg.locator(tid('csp-log-note')).fill('Sam is ready for the unit test.');
    await dlg.getByRole('button', { name: 'Save log' }).click();
    await waitToast(s, /Session logged/);
    const call = st.calls.find((c) => c.action === 'csLogSession');
    assert.equal(call.slotId, 'p1');
    assert.deepEqual(call.topics, ['Moles', 'limiting reagent']);
    assert.equal(call.teacherNote, 'Sam is ready for the unit test.');
    assert.deepEqual(call.attendance, { b1: 'attended', b2: 'no_show' });
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('tutor: the prep card shows scores and missed questions only when the owner enabled sharing', async () => {
  const prep = { topic: 'Moles', recent: [{ test: 'Mole quiz', at: '', pct: 50 }], missed: [{ test: 'Mole quiz', question: 'How many moles in 18 g of water?', earned: 0, possible: 1 }] };
  const upcoming = slotAt('u1', 'own@x.org', at(1, 16), 30);
  for (const shares of [false, true]) {
    const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
    try {
      workspaceMock(s, { ws: { sharesScores: shares, topics: [], sessions: [{ slot: upcoming, students: [student('b1', 'Sam Lee', 'Moles', shares ? { prep } : {})], log: null }] },
        profile: { topics: [], onboarding: { dismissed: true, done: [] } } });
      await openApp(s);
      await goTab(s, 'workspace');
      const card = s.page.locator(tid('csp-session'));
      await card.waitFor();
      assert.match(await card.textContent(), /Topic: Moles/);
      if (shares) {
        assert.match(await card.locator(tid('csp-prep')).textContent(), /Mole quiz: 50%/);
        assert.match(await card.locator(tid('csp-prep')).textContent(), /How many moles in 18 g of water\?/);
        assert.equal(await s.page.locator(tid('csp-prep-shown')).count(), 1);
      } else {
        assert.equal(await card.locator(tid('csp-prep')).count(), 0, 'no prep card when sharing is off');
        assert.match(await s.page.locator(tid('csp-prep-hidden')).textContent(), /Scores are hidden/);
        assert.doesNotMatch(await s.page.locator('body').textContent(), /How many moles/);
      }
    } finally { await s.close(); }
  }
});

test('tutor: session tools (whiteboard with text and undo, quick practice link, resources) and saving strong topics', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const upcoming = slotAt('u1', 'own@x.org', at(1, 16), 30);
    const st = workspaceMock(s, { ws: { sharesScores: false, topics: ['Moles'], sessions: [{ slot: upcoming, students: [student('b1', 'Sam Lee', 'Gas laws')], log: null }] },
      profile: { topics: [], onboarding: { dismissed: true, done: [] } } });
    await openApp(s);
    await goTab(s, 'workspace');
    await s.page.locator(tid('csp-session')).locator(tid('csp-open-tools')).click();
    const board = s.page.locator(tid('csw-board'));
    await board.waitFor();
    assert.match(await board.textContent(), /Draw together on one screen/);
    await board.locator(tid('csw-text')).fill('n = m / M');
    await board.getByRole('button', { name: 'Add text' }).click();
    assert.match(await board.locator(tid('csw-describe')).textContent(), /1 text note: "n = m \/ M"/);
    // a pen stroke with the mouse, then undo
    const box = await board.locator(tid('csw-canvas')).boundingBox();
    await s.page.mouse.move(box.x + 50, box.y + 80); await s.page.mouse.down(); await s.page.mouse.move(box.x + 160, box.y + 120, { steps: 5 }); await s.page.mouse.up();
    assert.match(await board.locator(tid('csw-describe')).textContent(), /1 drawn line and 1 text note/);
    await board.locator(tid('csw-undo')).click();
    assert.doesNotMatch(await board.locator(tid('csw-describe')).textContent(), /drawn line/);
    // keyboard drawing: Space puts the pen down, arrows move, Space lifts
    await board.locator(tid('csw-canvas')).focus();
    await s.page.keyboard.press('Space');
    await s.page.keyboard.press('ArrowRight'); await s.page.keyboard.press('ArrowDown');
    await s.page.keyboard.press('Space');
    assert.match(await board.locator(tid('csw-describe')).textContent(), /1 drawn line and 1 text note/);
    // quick practice link for the student's topic
    await s.page.locator(tid('csp-tool-practice')).click();
    const link = await s.page.locator(tid('csp-practice-link')).inputValue();
    assert.match(link, /\?view=skills&practice=Gas\+laws$/);
    // resources for the topic
    await s.page.locator(tid('csp-tool-resources')).click();
    await s.page.locator(tid('csp-resource')).waitFor();
    assert.match(await s.page.locator(tid('csp-resources')).textContent(), /Mole map/);
    // strong topics
    await s.page.locator(tid('csp-topics-input')).fill('Moles\nGas laws\nmoles');
    await s.page.locator(tid('csp-topics-save')).click();
    await waitToast(s, /Strong topics saved/);
    assert.deepEqual(st.calls.find((c) => c.action === 'csSaveProfile' && c.topics).topics, ['Moles', 'Gas laws']);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('tutor: the getting started checklist can be dismissed and stays dismissed', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = workspaceMock(s, { ws: { sharesScores: false, sessions: [] }, profile: { topics: [], onboarding: { dismissed: false, done: ['profile'] } } });
    await openApp(s);
    const card = s.page.locator(tid('csp-onboarding'));
    await card.waitFor();
    assert.match(await card.textContent(), /1 of 6 done/);
    assert.equal(await card.locator('li').count(), 6);
    await card.locator(tid('csp-onboarding-dismiss')).click();
    await s.page.waitForFunction(() => !document.querySelector('[data-testid="csp-onboarding"]'));
    const save = st.calls.filter((c) => c.action === 'csSaveProfile').at(-1);
    assert.equal(save.onboarding.dismissed, true);
    assert.deepEqual(save.onboarding.done, ['profile']);
    // owners and tutors see a role specific help page
    await goTab(s, 'help');
    assert.match(await s.page.locator(tid('csp-help')).textContent(), /Log session/);
  } finally { await s.close(); }
});

/* ------------------------------------------------------------------ repeating sessions */

test('tutor: a weekly repeat skips a holiday, sends one series id, and deleting offers this session or all later ones', async () => {
  const s = await newSession(env, { viewport: { width: 1400, height: 900 } });
  try {
    // 2030-01-07 is a Monday; repeat on Mondays until Jan 28 with a holiday on Jan 14.
    const st = mockScheduler(s, { events: [{ id: 'h1', title: 'Winter break', type: 'holiday', start_date: '2030-01-14', end_date: '2030-01-14', tutor_email: '' }] });
    await openApp(s);
    const { dlg, form } = await openSlotForm(s, '2030-01-07');
    await form.getByLabel('Repeat', { exact: true }).selectOption('weekly');
    await form.locator('input[type="date"]').nth(1).fill('2030-01-28');
    await form.locator('input[type="date"]').nth(1).dispatchEvent('change');
    assert.match(await form.locator('.csa-summary').textContent(), /3 slots.*1 skipped for holidays or days off/);
    await dlg.getByRole('button', { name: 'Add 3 slots' }).click();
    await waitToast(s, /3 slots added, 1 skipped/);
    const call = st.calls.filter((c) => c.action === 'csSaveSlots').at(-1);
    assert.equal(call.slots.length, 3);
    assert.match(call.series.id, /^sr-[a-z0-9-]{4,40}$/);
    assert.equal(call.series.skipBlocked, true);
    assert.equal(savedSlots(st).some((x) => new Date(x.start).getDate() === 14), false);
  } finally { await s.close(); }

  const t = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const mk = (id, d) => slotAt(id, 'own@x.org', at(d, 16), 30, { series_id: 'sr-test0001' });
    const st = mockScheduler(t, { slots: [mk('a', 1), mk('b', 8), mk('c', 15)] });
    await openApp(t);
    await t.page.keyboard.press('a');
    const agenda = t.page.locator(tid('csa-agenda'));
    await agenda.locator('button').filter({ hasText: /Open slot/ }).first().click();
    const pop = t.page.locator(tid('csa-pop'));
    assert.match(await pop.textContent(), /Repeating session, 3 from this one on/);
    await pop.getByRole('button', { name: 'Delete' }).click();
    const del = t.page.locator(tid('csa-del-series'));
    await del.waitFor();
    assert.equal(await del.locator(tid('csa-del-future')).count(), 1);
    await del.locator(tid('csa-del-future')).check();
    await del.getByRole('button', { name: 'Delete' }).click();
    await waitToast(t, /sessions? deleted/);
    const call = st.calls.find((c) => c.action === 'csDeleteSlot');
    assert.deepEqual([call.id, call.scope], ['a', 'future']);
  } finally { await t.close(); }
});

/* ------------------------------------------------------------------ hours, policies */

test('tutor: volunteer hours page exports a CSV and prints a certificate with a signature line', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = workspaceMock(s, { ws: { sharesScores: false, sessions: [] }, profile: { topics: [], onboarding: { dismissed: true, done: [] } },
      extra: { people: [{ email: 'own@x.org', name: 'Ms Owner', role: 'owner' }, { email: 'ana@x.org', name: 'Ana', role: 'tutor' }] } });
    const base = s.onGas;
    s.onGas = (b) => {
      if (b.action !== 'csHours') return base(b);
      const rows = [{ date: ymd(at(-3, 16)), start: at(-3, 16).toISOString(), end: at(-3, 17, 30).toISOString(), minutes: 90, location: 'Rm 12', students: 2 }];
      return { result: 'success', semesterStart: '2000-01-01', me: 'own@x.org',
        tutors: [{ email: 'own@x.org', name: 'Ms Owner', sessions: 1, minutes: 90, semester: { sessions: 1, minutes: 90 }, months: [{ month: ymd(at(-3, 16)).slice(0, 7), sessions: 1, minutes: 90 }], rows }] };
    };
    await openApp(s);
    await goTab(s, 'hours');
    const page = s.page.locator(tid('csp-hours'));
    await page.locator(tid('csp-hours-total')).waitFor();
    assert.match(await page.locator(tid('csp-hours-total')).textContent(), /1\.5 h/);
    const [dl] = await Promise.all([s.page.waitForEvent('download'), page.locator(tid('csp-hours-csv')).click()]);
    assert.match(dl.suggestedFilename(), /^volunteer-hours-.*\.csv$/);
    await page.locator(tid('csp-hours-cert')).click();
    const cert = s.page.locator(tid('csp-cert'));
    await cert.waitFor();
    assert.match(await cert.textContent(), /Ms Owner.*volunteered 1\.5 h/s);
    assert.match(await cert.textContent(), /Ms Owner, Chem Scheduler owner/);
    assert.equal(await cert.locator('.csp-cert__line').count(), 2);
    await s.page.keyboard.press('Escape');
    await s.page.waitForFunction(() => !document.querySelector('[data-testid="csp-cert"]'));
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('owner: Policies saves the no-show limit, score sharing, reminders and the topic list', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = workspaceMock(s, { role: 'owner', ws: { sessions: [] }, profile: { topics: [], onboarding: { dismissed: true, done: [] } } });
    await openApp(s);
    await s.page.locator(tid('csa-gear')).click();
    await s.page.locator(tid('csa-tab-policies')).click();
    const prog = s.page.locator(tid('csp-policy-program'));
    await prog.waitFor();
    assert.equal(await prog.locator(tid('csp-noshow-limit')).inputValue(), '3');
    assert.equal(await prog.locator(tid('csp-share-scores')).isChecked(), false);
    await prog.locator(tid('csp-noshow-limit')).fill('2');
    await prog.locator(tid('csp-share-scores')).check();
    await prog.locator(tid('csp-topics')).fill('Moles\nGas laws\nmoles');
    await s.page.getByRole('button', { name: 'Save policies' }).click();
    await waitToast(s, /Policies saved/);
    const p = st.calls.find((c) => c.action === 'csSavePolicies').policies;
    assert.equal(p.no_show_limit, 2);
    assert.equal(p.share_scores_with_tutors, true);
    assert.equal(p.session_reminders, true);
    assert.deepEqual(p.topics, ['Moles', 'Gas laws']);
  } finally { await s.close(); }
});

test('owner: Analytics and Students pages load, and the score comparison is labelled as a correlation', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    workspaceMock(s, { role: 'owner', ws: { sessions: [] }, profile: { topics: [], onboarding: { dismissed: true, done: [] } } });
    const base = s.onGas;
    s.onGas = (b) => {
      if (b.action === 'csAnalytics') return { result: 'success', weeks: [{ week: '2030-01-07', sessions: 4 }], topics: [{ topic: 'Moles', count: 3 }], logged: 4, attended: 3, noShows: 1, noShowRate: 25,
        scoreChange: { attended: { n: 2, avgChange: 12.5 }, notAttended: { n: 3, avgChange: 2 } }, note: 'Not matched on anything else.' };
      if (b.action === 'csMyStudents') return { result: 'success', students: [{ email: 'sam@x.org', name: 'Sam Lee', total: 2, attended: 1, noShows: 1, repeat: true, last: at(-1, 16).toISOString(),
        sessions: [{ bookingId: 'b1', start: at(-1, 16).toISOString(), end: at(-1, 17).toISOString(), location: 'Rm 12', topic: 'Moles', note: '', attendance: 'attended', feedback: 'yes', logTopics: 'Moles', teacherNote: 'Good progress', tutors: ['Ana'] }] }] };
      return base(b);
    };
    await openApp(s);
    await goTab(s, 'analytics');
    const a = s.page.locator(tid('csp-analytics'));
    await a.getByText('25%').first().waitFor();
    assert.match(await a.textContent(), /Correlation, not cause/);
    assert.match(await a.textContent(), /\+12\.5 points/);
    await goTab(s, 'students');
    const stu = s.page.locator(tid('csp-student'));
    await stu.waitFor();
    assert.match(await stu.textContent(), /Repeat student/);
    await stu.locator('summary').click();
    assert.match(await stu.textContent(), /Good progress/);
  } finally { await s.close(); }
});

/* ------------------------------------------------------------------ accessibility */

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

for (const theme of ['light', 'dark']) {
  test(`tutor program screens have no axe violations (${theme})`, async () => {
    const found = [];
    for (const width of [375, 1280]) {
      const s = await newSession(env, { viewport: { width, height: 900 } });
      try {
        const slot = slotAt('u1', 'own@x.org', at(1, 16), 30);
        workspaceMock(s, { role: 'owner', ws: { sharesScores: true, topics: ['Moles'], sessions: [{ slot, students: [student('b1', 'Sam Lee', 'Moles', { prep: { topic: 'Moles', recent: [{ test: 'Quiz', pct: 50 }], missed: [] } })], log: null }] },
          profile: { topics: ['Moles'], onboarding: { dismissed: false, done: [] } } });
        const base = s.onGas;
        s.onGas = (b) => {
          if (b.action === 'csAnalytics') return { result: 'success', weeks: [{ week: '2030-01-07', sessions: 4 }], topics: [{ topic: 'Moles', count: 3 }], logged: 4, attended: 3, noShows: 1, noShowRate: 25, scoreChange: { attended: { n: 1, avgChange: 5 }, notAttended: { n: 1, avgChange: 1 } }, note: 'x' };
          if (b.action === 'csMyStudents') return { result: 'success', students: [{ email: 's@x.org', name: 'Sam', total: 2, attended: 1, noShows: 0, repeat: true, last: at(-1, 16).toISOString(), sessions: [] }] };
          if (b.action === 'csHours') return { result: 'success', semesterStart: '2000-01-01', me: 'own@x.org', tutors: [{ email: 'own@x.org', name: 'Own', sessions: 1, minutes: 60, semester: { sessions: 1, minutes: 60 }, months: [{ month: '2030-01', sessions: 1, minutes: 60 }],
            rows: [{ date: '2030-01-07', start: at(-3, 16).toISOString(), end: at(-3, 17).toISOString(), minutes: 60, location: 'Rm', students: 1 }] }] };
          return base(b);
        };
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        await s.page.goto(`${s.url}/?admin=true&app=cs`);
        await s.page.locator(tid('csp-onboarding')).waitFor();
        await s.page.waitForTimeout(800);
        found.push(...await axe(s.page, `${theme} ${width} calendar with checklist`));
        for (const page of ['workspace', 'students', 'hours', 'resources', 'analytics', 'help']) {
          if (width < 700) await s.page.locator('.csa-menu').click();
          await goTab(s, page);
          await s.page.waitForTimeout(400);
          if (page === 'workspace') await s.page.locator(tid('csw-board')).waitFor();
          found.push(...await axe(s.page, `${theme} ${width} ${page}`));
        }
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

for (const theme of ['light', 'dark']) {
  test(`student waitlist dialog, topic chips, no-show notice and feedback have no axe violations (${theme})`, async () => {
    const found = [];
    for (const width of [375, 1280]) {
      const s = await newSession(env, { viewport: { width, height: 900 } });
      try {
        const past = at(-2, 16);
        const st = studentMock(s, { noShow: { count: 3, limit: 3, blocked: true }, sessions: [{ id: 'bk1', status: 'booked', start: past.toISOString(), end: new Date(past.getTime() + 1800000).toISOString(), location: 'Room 12', tutor: 'Ana',
          canCancel: false, attendance: 'attended', canFeedback: true, topic: 'Moles' }] });
        // Over the no-show limit only a waitlist the student is already on can be opened (to leave it).
        st.waitlist = [{ id: 'w1', ...st.time }];
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        await s.page.goto(`${s.url}/?view=scheduler`);
        await signIn(s.page);
        const full = s.page.locator(width < 700 ? '.cs-chip' : `${tid('cs-week')} ${tid('cs-slot-full')}`).first();
        await full.waitFor();
        await s.page.waitForTimeout(600);
        found.push(...await axe(s.page, `${theme} ${width} week with notice`));
        await full.click();
        await s.page.locator(tid('cs-dialog')).waitFor();
        await s.page.waitForTimeout(400);
        found.push(...await axe(s.page, `${theme} ${width} waitlist dialog`));
        await s.page.keyboard.press('Escape');
        await s.page.locator(tid('cs-tab-sessions')).click();
        await s.page.locator(tid('cs-feedback')).waitFor();
        await s.page.waitForTimeout(400);
        found.push(...await axe(s.page, `${theme} ${width} my sessions`));
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

test('tutor: editing one session of a series can change this and all later sessions; booked ones keep their time', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const mk = (id, d) => slotAt(id, 'own@x.org', at(d, 16), 30, { series_id: 'sr-test0002' });
    const bookingFor = (slot) => ({ id: 'bk1', slot_id: slot.id, student_email: 'sam@x.org', student_name: 'Sam', status: 'booked', start: slot.start, end: slot.end, location: 'Rm 12', tutor_email: 'own@x.org', tutors: ['own@x.org'] });
    const slots = [mk('a', 1), mk('b', 8), mk('c', 15)];
    const st = mockScheduler(s, { slots, bookings: [bookingFor(slots[1])] });
    await openApp(s);
    await s.page.keyboard.press('a');
    await s.page.locator(tid('csa-agenda')).locator('button').filter({ hasText: /Open slot/ }).first().click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: 'Edit' }).click();
    const form = s.page.locator(tid('csa-slot-form'));
    await form.waitFor();
    assert.match(await form.locator(tid('csa-edit-scope')).textContent(), /This and all later sessions \(3\)/);
    await form.locator(tid('csa-edit-future')).check();
    await s.page.locator(tid('csa-create-dialog')).getByRole('button', { name: 'Save' }).click();
    await waitToast(s, /3 sessions saved/);
    const saved = savedSlots(st);
    assert.deepEqual(saved.map((x) => x.id).sort(), ['a', 'b', 'c']);
    const b = saved.find((x) => x.id === 'b');
    assert.equal(b.start, slots[1].start, 'the booked session keeps its time');
  } finally { await s.close(); }
});

test('student: a tutor\'s quick practice link opens Skills with a Start practice card for that topic', async () => {
  const s = await newSession(env);
  try {
    await s.page.goto(`${s.url}/?view=skills&practice=Gas+laws`);
    await signIn(s.page);
    const card = s.page.locator(tid('skills-quick'));
    await card.waitFor();
    assert.match(await card.textContent(), /Practice: Gas laws/);
    assert.match(await card.textContent(), /weakest skills/);
    assert.equal(await card.locator(tid('skills-quick-practice')).count(), 1);
  } finally { await s.close(); }
});

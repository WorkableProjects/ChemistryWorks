// Chem Scheduler student flow: home chooser -> week view -> keyboard booking -> My sessions; phone agenda; signed-out return.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid, signIn, waitText } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

function mockScheduler(s) {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const from = new Date(day); from.setDate(day.getDate() - ((day.getDay() + 1) % 7));
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const to = new Date(from); to.setDate(from.getDate() + 7);
  const slotDay = new Date(to); slotDay.setDate(to.getDate() - 1); // Friday of this window
  const start = new Date(slotDay); start.setHours(16, 0, 0, 0);
  const end = new Date(start); end.setMinutes(30);
  const state = { sessions: [], booked: null };
  s.onGas = (b) => {
    if (b.action === 'csGetWeek') {
      return { result: 'success', window: { from: ymd(from), to: ymd(to) }, classId: 'c1', policies: { studentCancel: true, cancelCutoffHours: 0, maxPerWindow: 1 },
        times: state.booked ? [] : [{ start: start.toISOString(), end: end.toISOString(), locations: ['Room 12'] }],
        events: [{ title: 'Staff day', type: 'holiday', start_date: ymd(from), end_date: ymd(from) }], sessions: state.sessions };
    }
    if (b.action === 'csBook') {
      state.booked = b;
      state.sessions = [{ id: 'bk1', status: 'booked', start: b.start, end: b.end, location: 'Room 12', tutor: '', canCancel: true, note: b.note }];
      return { result: 'success', booking: { id: 'bk1', start: b.start, end: b.end, location: 'Room 12' } };
    }
    return null;
  };
  return state;
}

test('student books a time with the keyboard and sees it in My sessions', async () => {
  const s = await newSession(env);
  try {
    const state = mockScheduler(s);
    await s.page.goto(s.url + '/');
    await signIn(s.page);
    await s.page.locator(tid('app-cs')).click();
    await s.page.locator(tid('cs-week')).waitFor();
    assert.match(await s.page.locator('.cs-week__offlabel').textContent(), /Staff day/);
    const slot = s.page.locator(`${tid('cs-week')} ${tid('cs-slot')}`);
    await slot.focus();
    await s.page.keyboard.press('Enter');
    await s.page.locator(tid('cs-dialog')).waitFor();
    await s.page.keyboard.type('Stoichiometry');
    await waitText(s.page.locator(tid('cs-book')), 'Book 4:00 PM');
    await s.page.keyboard.press('Enter');
    await s.page.locator(tid('cs-sessions')).waitFor();
    assert.match(state.booked.note, /Stoichiometry/);
    assert.match(await s.page.locator('.cs-toast').textContent(), /Booked for .* at 4:00 PM/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('phone width shows the agenda; signed-out deep link returns to the scheduler after sign-in', async () => {
  const s = await newSession(env, { viewport: { width: 375, height: 800 } });
  try {
    mockScheduler(s);
    await s.page.goto(s.url + '/?view=scheduler&from=test&id=CHEM101');
    await signIn(s.page);
    await s.page.locator(tid('cs-agenda')).waitFor();
    assert.equal(await s.page.locator(tid('cs-week')).isVisible(), false);
    await s.page.locator('.cs-chip').first().click();
    assert.match(await s.page.locator('#cs-topic').inputValue(), /CHEM101/);
  } finally { await s.close(); }
});

test('repeated-failure pop-up shows once per new at-risk result and opens the scheduler', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s);
    const base = s.onGas;
    let latest = 's3';
    s.onGas = (b) => (b.action === 'csMyAtRisk' ? { result: 'success', atRisk: true, latestId: latest, count: 2 } : base(b));
    await s.page.goto(s.url + '/');
    await signIn(s.page);
    await s.page.locator(tid('atrisk-prompt')).waitFor();
    await s.page.getByRole('button', { name: 'Not now' }).click();
    await s.page.reload();
    await s.page.locator(tid('home')).waitFor();
    await s.page.waitForTimeout(400);
    assert.equal(await s.page.locator(tid('atrisk-prompt')).count(), 0);
    latest = 's4';
    await s.page.reload();
    await s.page.locator(tid('atrisk-book')).click();
    await s.page.locator(tid('cs-page')).waitFor();
  } finally { await s.close(); }
});

test('direct link /Scheduler/: other casings land there, sign-in returns there, deep link fills the test, leaving goes home', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s);
    await s.page.goto(s.url + '/SCHEDULER');
    await s.page.waitForURL(/\/Scheduler\/$/);
    assert.equal(await s.page.title(), 'Chem Scheduler');
    await signIn(s.page);
    await s.page.locator(tid('cs-page')).waitFor();
    assert.match(new URL(s.page.url()).pathname, /\/Scheduler\/$/);
    for (const path of ['/scheduler', '/Scheduler']) {
      await s.page.goto(s.url + path);
      await s.page.locator(tid('cs-page')).waitFor();
      assert.match(new URL(s.page.url()).pathname, /\/Scheduler\/$/);
    }
    await s.page.goto(s.url + '/Scheduler/?from=test&id=CHEM101');
    await s.page.locator(`${tid('cs-week')} ${tid('cs-slot')}`).click();
    assert.match(await s.page.locator('#cs-topic').inputValue(), /CHEM101/);
    await s.page.keyboard.press('Escape');
    await s.page.getByRole('link', { name: 'ChemWorks' }).click();
    await s.page.locator(tid('home')).waitFor();
    assert.equal(new URL(s.page.url()).pathname, '/');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('losing a booking race shows a plain message and reloads the open times', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s);
    const base = s.onGas;
    let weeks = 0;
    s.onGas = (b) => { if (b.action === 'csGetWeek') weeks++; return b.action === 'csBook' ? { result: 'error', error: 'slot_taken' } : base(b); };
    await s.page.goto(s.url + '/');
    await signIn(s.page);
    await s.page.goto(s.url + '/Scheduler/');
    await s.page.locator(`${tid('cs-week')} ${tid('cs-slot')}`).click();
    await s.page.locator('#cs-topic').fill('Moles');
    await s.page.locator(tid('cs-book')).click();
    await waitText(s.page.locator(`${tid('cs-dialog')} .cs-error`), 'That time is no longer available. Pick another one.');
    assert.ok(weeks >= 2, 'open times reloaded');
  } finally { await s.close(); }
});

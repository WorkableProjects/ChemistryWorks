// Chem Scheduler admin inside the ChemistryWorks admin panel: owner adds slots, sees bookings, edits people; viewer is read-only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid, unlockAdmin } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

function mock(s, role) {
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(16, 0, 0, 0);
  const e = new Date(d.getTime() + 30 * 60000);
  const state = { calls: [], slots: [{ id: 'sl1', tutor_email: 'ana@x.org', start: d.toISOString(), end: e.toISOString(), location: 'Rm 12', status: 'booked', blocked: false }] };
  s.onGas = (b) => {
    if (!String(b.action).startsWith('cs')) return null;
    state.calls.push(b);
    if (b.action === 'csListAll') {
      return { result: 'success', me: { email: 'own@x.org', role }, window: { from: '', to: '' }, slots: state.slots,
        bookings: [{ id: 'bk1', slot_id: 'sl1', student_email: 'sam@x.org', student_name: 'Sam Lee', class_id: 'c1', test_id: 'CHEM101', note: 'Moles', status: 'booked',
          start: d.toISOString(), end: e.toISOString(), location: 'Rm 12', tutor_email: 'ana@x.org', flagged: true }],
        events: [], assignments: [], classes: [{ id: 'c1', name: 'Period 1', period: '1' }],
        people: [{ email: 'own@x.org', name: 'Owner', role: 'owner' }, { email: 'ana@x.org', name: 'Ana', role: 'tutor' }],
        policies: { studentCancel: true, cancelCutoffHours: 12, revealHours: 24, maxPerWindow: 1, atRiskCount: 2, atRiskWindow: 5, reminderHour: 12, atRiskDiscord: false } };
    }
    return { result: 'success' };
  };
  return state;
}

test('owner: bookings with Email student, add slots on two dates, assign a tutor', async () => {
  const s = await newSession(env);
  try {
    const st = mock(s, 'owner');
    await unlockAdmin(s.page, s.url, { path: '/?admin=true#scheduler', dashboard: true });
    await s.page.locator(tid('csa-bookings')).waitFor();
    assert.match(await s.page.locator(tid('csa-bookings')).textContent(), /Sam Lee.*On a day off/s);
    assert.match(await s.page.locator('a', { hasText: 'Email student' }).getAttribute('href'), /^mailto:sam%40x\.org\?subject=/);
    await s.page.locator(tid('csa-tab-slots')).click();
    const form = s.page.locator(tid('csa-slot-form'));
    await form.locator('input[type="date"]').fill('2030-01-07');
    await form.getByRole('button', { name: 'Add date' }).click();
    await form.locator('input[type="date"]').fill('2030-01-08');
    await form.getByRole('button', { name: 'Add slots' }).click();
    await s.page.waitForFunction(() => document.querySelector('.cs-toast'));
    const save = st.calls.find((c) => c.action === 'csSaveSlots');
    assert.equal(save.slots.length, 2);
    assert.equal(new Date(save.slots[0].end) - new Date(save.slots[0].start), 30 * 60000);
    await s.page.locator(tid('csa-tab-assignments')).click();
    await s.page.locator(tid('csa-assign')).locator('select').selectOption('ana@x.org');
    await s.page.waitForFunction(() => document.querySelector('.cs-toast'));
    assert.deepEqual(st.calls.filter((c) => c.action === 'csSaveAssignment').map((c) => [c.classId, c.tutorEmail]), [['c1', 'ana@x.org']]);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('viewer sees lists without edit controls or owner tabs', async () => {
  const s = await newSession(env);
  try {
    mock(s, 'viewer');
    await unlockAdmin(s.page, s.url, { path: '/?admin=true#scheduler', dashboard: true });
    await s.page.locator(tid('csa-bookings')).waitFor();
    assert.equal(await s.page.getByRole('button', { name: 'Cancel', exact: true }).count(), 0);
    assert.equal(await s.page.locator(tid('csa-tab-people')).count(), 0);
    await s.page.locator(tid('csa-tab-slots')).click();
    assert.equal(await s.page.locator(tid('csa-slot-form')).count(), 0);
  } finally { await s.close(); }
});

test('feed link tab and the at-risk students list', async () => {
  const s = await newSession(env);
  try {
    mock(s, 'owner');
    const base = s.onGas;
    s.onGas = (b) => {
      if (b.action === 'csFeed') return { result: 'success', token: 'tok1' };
      if (b.action === 'csRotateFeed') return { result: 'success', token: 'tok2' };
      if (b.action === 'csAtRiskList') return { result: 'success', students: [{ email: 'sam@x.org', name: 'Sam Lee', count: 2, latestId: 's3', bookedFor: '', failed: [{ code: 'CHEM101', pct: 62 }, { code: 'CHEM102', pct: 58 }] }] };
      return base(b);
    };
    await unlockAdmin(s.page, s.url, { path: '/?admin=true#scheduler', dashboard: true });
    await s.page.locator(tid('csa-tab-feed')).click();
    await s.page.waitForFunction(() => document.querySelector('[data-testid="csa-feed-url"]')?.value.endsWith('k=tok1'));
    await s.page.getByRole('button', { name: 'Make a new link' }).click();
    await s.page.getByRole('button', { name: 'Make new link' }).click();
    await s.page.waitForFunction(() => document.querySelector('[data-testid="csa-feed-url"]')?.value.endsWith('k=tok2'));
    await s.page.locator(tid('tab-atrisk')).click();
    await s.page.locator(`table${tid('atrisk-list')}`).waitFor();
    assert.match(await s.page.locator(tid('atrisk-list')).textContent(), /Sam Lee.*CHEM101.*62%.*Not booked/s);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

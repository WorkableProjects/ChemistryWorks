// Chem Scheduler attendance (ChemSIS phase 2): Present / Late / Absent in the session inspector, Mark all present.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid } from './helpers.mjs';
import { mockScheduler, openApp, at } from './scheduler-helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const waitToast = (s, re) => s.page.waitForFunction((src) => [...document.querySelectorAll('.cs-toast')].some((t) => new RegExp(src).test(t.textContent)), re.source);
const slotAt = (id, tutor, start, mins, extra = {}) => ({ id, tutor_email: tutor, start: start.toISOString(), end: new Date(start.getTime() + mins * 60000).toISOString(), location: 'Rm 12',
  status: 'open', blocked: false, tutors: [tutor], ...extra });

/* ------------------------------------------------------------------ attendance (ChemSIS phase 2) */

test('inspector: mark Present / Late / Absent per student, Mark all present, revert on error, and nothing before the session starts', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0); // keep the session on today's agenda when CI runs just after midnight
    const start = new Date(Math.max(Date.now() - 20 * 60000, midnight.getTime())), end = new Date(Date.now() + 40 * 60000);
    const bk = (id, name) => ({ id, slot_id: 'p1', student_email: `${id}@x.org`, student_name: name, status: 'booked', class_id: 'c1', topic: 'Moles', start: start.toISOString(), end: end.toISOString(), tutor_email: 'ana@x.org', tutors: ['ana@x.org'] });
    const st = mockScheduler(s, { slots: [{ id: 'p1', tutor_email: 'ana@x.org', start: start.toISOString(), end: end.toISOString(), location: 'Rm 12', status: 'open', blocked: false, tutors: ['ana@x.org'] }],
      bookings: [bk('b1', 'Sam Student'), bk('b2', 'Sue Two'), bk('b3', 'Tom Three')] });
    const base = s.onGas;
    let failNext = false;
    s.onGas = (b) => {
      if (b.action !== 'csMarkAttendance') return base(b);
      st.calls.push(b);
      if (failNext) { failNext = false; return { result: 'error', error: 'too_early' }; }
      return { result: 'success', bookings: (b.marks || [b]).map((m) => ({ id: m.bookingId, attendance: m.attendance, attendance_by: 'own@x.org', attendance_at: new Date().toISOString() })) };
    };
    await openApp(s);
    await s.page.keyboard.press('a');
    await s.page.locator(tid('csa-agenda')).locator('button').filter({ hasText: /Sam Student|3 students|Moles/ }).first().click();
    const pop = s.page.locator(tid('csa-pop'));
    const rows = pop.locator(tid('csa-att-row'));
    await rows.first().waitFor();
    assert.equal(await rows.count(), 3);
    const first = rows.nth(0);
    assert.equal(await first.locator('[role=radiogroup]').getAttribute('aria-label'), 'Attendance for Sam Student');
    assert.equal(await first.locator('[role=radio]').count(), 3);
    // 44px targets
    const box = await first.locator('[role=radio]').first().boundingBox();
    assert.ok(box.height >= 44, `height ${box.height}`);
    await first.getByRole('radio', { name: 'Late' }).click();
    assert.equal(await first.getByRole('radio', { name: 'Late' }).getAttribute('aria-checked'), 'true');
    assert.deepEqual(st.calls.filter((c) => c.action === 'csMarkAttendance').at(-1), { action: 'csMarkAttendance', bookingId: 'b1', attendance: 'late' });
    // arrow keys move within the group and select
    await first.getByRole('radio', { name: 'Late' }).focus();
    await s.page.keyboard.press('ArrowRight');
    assert.equal(await first.getByRole('radio', { name: 'Absent' }).getAttribute('aria-checked'), 'true');
    assert.equal(await first.getByRole('radio', { name: 'Absent' }).evaluate((el) => document.activeElement === el), true);
    assert.equal(st.calls.filter((c) => c.action === 'csMarkAttendance').at(-1).attendance, 'no_show');
    // a failed save reverts and shows a toast
    failNext = true;
    await first.getByRole('radio', { name: 'Present' }).click();
    await waitToast(s, /Attendance opens when the session starts/);
    assert.equal(await first.getByRole('radio', { name: 'Absent' }).getAttribute('aria-checked'), 'true');
    assert.equal(await first.getByRole('radio', { name: 'Present' }).getAttribute('aria-checked'), 'false');
    // Mark all present
    await pop.locator(tid('csa-att-all')).click();
    await s.page.waitForFunction(() => document.querySelectorAll('[data-testid="csa-att-row"] [aria-checked="true"]').length === 3);
    const bulk = st.calls.filter((c) => c.action === 'csMarkAttendance').at(-1);
    assert.equal(bulk.slotId, 'p1');
    assert.deepEqual(bulk.marks.map((m) => [m.bookingId, m.attendance]), [['b1', 'attended'], ['b2', 'attended'], ['b3', 'attended']]);
    for (let i = 0; i < 3; i++) assert.equal(await rows.nth(i).getByRole('radio', { name: 'Present' }).getAttribute('aria-checked'), 'true');
  } finally { await s.close(); }

  const t = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    mockScheduler(t, { slots: [slotAt('f1', 'ana@x.org', at(1, 16), 30)],
      bookings: [{ id: 'bf', slot_id: 'f1', student_email: 'f@x.org', student_name: 'Fay Future', status: 'booked', start: at(1, 16).toISOString(), end: at(1, 16, 30).toISOString(), tutor_email: 'ana@x.org', tutors: ['ana@x.org'] }] });
    await openApp(t);
    await t.page.keyboard.press('a');
    await t.page.locator(tid('csa-agenda')).locator('button').filter({ hasText: /Fay Future/ }).first().click();
    const pop = t.page.locator(tid('csa-pop'));
    await pop.locator(tid('csa-att-soon')).waitFor();
    assert.equal(await pop.locator(tid('csa-att-row')).count(), 0);
  } finally { await t.close(); }
});

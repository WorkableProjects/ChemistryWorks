// Chem Scheduler accessibility: zero axe violations (any impact) on the student week, the booking dialog, My sessions and the
// scheduler admin, at 375, 768 and 1280 px, light and dark.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid, signIn } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

async function axe(page, label) {
  // Screens fade in (csa-enter uses --cs-slow, 320 ms): mid-fade text has a lighter blended colour, so wait until nothing is animating.
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'));
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

function backend(s) {
  const t = (d, hh, mm = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(hh, mm, 0, 0); return x.toISOString(); };
  const from = new Date(); from.setDate(from.getDate() - ((from.getDay() + 1) % 7));
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const to = new Date(from); to.setDate(from.getDate() + 7);
  const daysLeft = Math.max(0, Math.round((to - new Date()) / 86400000) - 1);
  const slot = { start: t(daysLeft, 16), end: t(daysLeft, 16, 30) };
  const mine = { start: t(daysLeft, 17), end: t(daysLeft, 17, 30) };
  s.onGas = (b) => {
    if (b.action === 'csGetWeek') return { result: 'success', window: { from: ymd(from), to: ymd(to) }, policies: {}, events: [{ title: 'Staff day', type: 'holiday', start_date: ymd(from), end_date: ymd(from) }],
      times: [{ ...slot, locations: ['Room 12'] }], sessions: [{ id: 'b1', status: 'booked', ...mine, location: 'Room 12', tutor: 'Ana', canCancel: true }] };
    if (b.action === 'csListAll') return { result: 'success', me: { email: 'own@x.org', role: 'owner' }, window: { from: ymd(from), to: ymd(to) },
      slots: [{ id: 's1', tutor_email: 'ana@x.org', ...slot, location: 'Room 12', status: 'booked' }],
      bookings: [{ id: 'b1', slot_id: 's1', student_email: 'sam@x.org', student_name: 'Sam', status: 'booked', ...slot, location: 'Room 12', tutor_email: 'ana@x.org' }],
      events: [], assignments: [], classes: [{ id: 'c1', name: 'P1', period: '1' }], people: [{ email: 'own@x.org', name: 'Own', role: 'owner' }, { email: 'ana@x.org', name: 'Ana', role: 'tutor' }],
      policies: { studentCancel: true, cancelCutoffHours: 12, revealHours: 24, maxPerWindow: 1, atRiskCount: 2, atRiskWindow: 5, reminderHour: 12, atRiskDiscord: false } };
    return null;
  };
}

for (const theme of ['light', 'dark']) {
  test(`scheduler screens have no axe violations (${theme})`, async () => {
    const found = [];
    for (const width of [375, 768, 1280]) {
      const s = await newSession(env, { viewport: { width, height: 900 } });
      try {
        backend(s);
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        await s.page.goto(s.url + '/');
        await signIn(s.page);
        await s.page.goto(s.url + '/Scheduler/');
        await s.page.locator(width < 721 ? tid('cs-agenda') : tid('cs-week')).waitFor();
        await s.page.waitForTimeout(350);
        found.push(...await axe(s.page, `${theme} ${width} week`));
        await s.page.locator(width < 721 ? '.cs-chip' : `${tid('cs-week')} ${tid('cs-slot')}`).first().click();
        await s.page.locator(tid('cs-dialog')).waitFor();
        await s.page.waitForTimeout(350);
        found.push(...await axe(s.page, `${theme} ${width} dialog`));
        await s.page.keyboard.press('Escape');
        await s.page.locator(tid('cs-tab-sessions')).click();
        await s.page.waitForTimeout(350); // let the enter animation finish so axe sees final colors
        found.push(...await axe(s.page, `${theme} ${width} sessions`));
        await s.page.goto(s.url + '/?admin=true&app=cs');
        await s.page.locator(width < 721 ? tid('csa-agenda') : tid('csa-month')).waitFor();
        await s.page.waitForTimeout(350);
        found.push(...await axe(s.page, `${theme} ${width} admin calendar`));
        if (width >= 721) {
          await s.page.locator(tid('csa-view-week')).click();
          await s.page.locator(tid('csa-timegrid')).waitFor();
          await s.page.waitForTimeout(400); // csa-enter uses --cs-slow
          found.push(...await axe(s.page, `${theme} ${width} admin week`));
          const ev = s.page.locator(`${tid('csa-timegrid')} ${tid('csa-ev')}`);
          if (await ev.count()) {
            await ev.first().click();
            await s.page.locator(tid('csa-pop')).waitFor();
            await s.page.waitForTimeout(350);
            found.push(...await axe(s.page, `${theme} ${width} admin card`));
            await s.page.keyboard.press('Escape');
          }
        }
        if (width < 901) { await s.page.locator('.csa-menu').click(); await s.page.waitForTimeout(300); }
        await s.page.locator(tid('csa-tab-bookings')).click();
        await s.page.locator(tid('csa-bookings')).waitFor();
        await s.page.waitForTimeout(200);
        found.push(...await axe(s.page, `${theme} ${width} admin bookings`));
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

// New in 8.1: the custom time range, the preset-location control and the Locations settings.
for (const theme of ['light', 'dark']) {
  test(`create dialog (custom range, locations) and the Locations settings have no axe violations (${theme})`, async () => {
    const { mockScheduler } = await import('./scheduler-helpers.mjs');
    const found = [];
    for (const width of [360, 1280]) {
      const s = await newSession(env, { viewport: { width, height: 900 } });
      try {
        mockScheduler(s, { policies: { locations: ['Room 214', 'Library', 'Zoom'], allow_custom_location: true, default_location: 'Library' } });
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        await s.page.goto(s.url + '/?admin=true&app=cs');
        await s.page.locator(width < 721 ? tid('csa-agenda') : tid('csa-month')).waitFor();
        await s.page.locator(tid('csa-create')).click();
        const form = s.page.locator(tid('csa-slot-form'));
        await form.waitFor();
        await form.locator(tid('csa-time-mode-custom')).click();
        await form.locator(tid('csa-start-time')).fill('16:00');
        await form.locator(tid('csa-end-time')).fill('15:00'); // shows the inline error
        await form.locator(tid('csa-loc-select')).selectOption('__custom');
        await s.page.waitForTimeout(450);
        found.push(...await axe(s.page, `${theme} ${width} create dialog`));
        await s.page.keyboard.press('Escape');
        await s.page.locator(tid('csa-gear')).click();
        await s.page.locator(tid('csa-tab-policies')).click();
        await s.page.locator(tid('csa-locations')).waitFor();
        await s.page.waitForTimeout(450);
        found.push(...await axe(s.page, `${theme} ${width} policies`));
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

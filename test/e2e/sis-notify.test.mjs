// ChemSIS Phase 10: bell notifications for a student (new score, now missing, attendance marked; never an unreleased score) and the
// tutor route into ChemSIS. The backend is the real Apps Script code in the vm harness, seeded from test/fixtures/sis/seed.json, "now" 2026-12-12.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid, signInStudentAs } from './helpers.mjs';
import { makeSisGas, F, TUTOR } from '../unit/helpers/sis-seed.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NOW = new Date('2026-12-12T12:00:00-08:00');
const P5 = 'cl_fx0005';
// student05 of period 5: one new score or more, one missing item and a marked session in the last 14 days; Quiz 4 is held back from them.
const EMAIL = 'student05.p5@example.test';
const STUDENT = { name: 'Echo Fixturewick', email: EMAIL };
const held = F.staff[P5].scores.filter((r) => r.email === EMAIL && r.status === 'notReleased').map((r) => F.staff[P5].items.find((i) => i.id === r.itemId).title);

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

async function studentSession({ email = EMAIL, reply, viewport } = {}) {
  const s = await newSession(env, viewport ? { viewport } : {});
  const g = makeSisGas();
  s.sis = { g, asked: [] };
  s.onGas = (b) => {
    if (b.action !== 'sisMyNotifications') return null;
    s.sis.asked.push(b);
    return reply ? reply(b) : g.as(/^mock\.(.+)$/.exec(String(b.idToken || ''))?.[1] || email, { action: b.action, ...(b.since ? { since: b.since } : {}) });
  };
  await s.context.clock.setFixedTime(NOW);
  await signInStudentAs(s, { name: STUDENT.name, email });
  return s;
}
const items = (s) => s.page.locator(`${tid('bell-panel')} .bell__title`).allTextContents();

test('the bell shows a new score, a missing item and attendance for a student, and nothing unreleased', async () => {
  const s = await studentSession();
  try {
    await s.page.goto(s.url + '/');
    await s.page.locator(tid('bell')).waitFor();
    await s.page.locator(`${tid('bell-count')}:not([hidden])`).waitFor();
    const reply = s.sis.g.as(EMAIL, { action: 'sisMyNotifications' });
    const count = Number(await s.page.locator(tid('bell-count')).textContent());
    assert.equal(count, reply.notifications.length);
    assert.match(await s.page.locator(tid('bell')).getAttribute('aria-label'), new RegExp(`^Notifications, ${count} unread$`));
    await s.page.locator(tid('bell')).click();
    const titles = await items(s);
    assert.equal(titles.length, count);
    assert.ok(titles.some((t) => /^New score: .+ in Chemistry \(fixture\) P5$/.test(t)), titles.join(' / '));
    assert.ok(titles.some((t) => /^.+ is now missing$/.test(t)), titles.join(' / '));
    assert.ok(titles.some((t) => /^Attendance marked: (Present|Late|Absent), [A-Z][a-z]{2} \d{1,2}$/.test(t)), titles.join(' / '));
    // the meta line names the app and the age
    assert.match(await s.page.locator(`${tid('bell-panel')} .bell__meta`).first().textContent(), /^ChemSIS/);
    // an unreleased score never reaches the bell, in any wording
    assert.ok(held.length >= 1);
    for (const name of held) assert.ok(!titles.some((t) => t.includes(name)), `no notification for the unreleased "${name}"`);
    assert.ok(!JSON.stringify(reply).includes(held[0]));
    assert.deepEqual(await axe(s.page, 'bell open'), []);

    // read state stays in this browser: mark all read, reload, still read
    await s.page.locator(tid('bell-mark-all')).click();
    await s.page.locator(tid('bell-count')).waitFor({ state: 'hidden' });
    assert.equal(s.gas.some((b) => b.action === 'markNotificationsRead'), false, 'derived items are not sent to the hub read list');
    await s.page.reload();
    await s.page.locator(tid('bell')).waitFor();
    await s.page.waitForFunction(() => Object.keys(localStorage).some((k) => k.includes('sisnotif')));
    assert.equal(await s.page.locator(tid('bell-count')).isHidden(), true);
    await s.page.locator(tid('bell')).click();
    assert.equal((await items(s)).length, count, 'the items are still listed');
    assert.equal(await s.page.locator(`${tid('bell-panel')} .is-unread`).count(), 0);
    assert.deepEqual(s.errors.filter((e) => !/fonts\.googleapis|cdnjs/.test(e)), []);
  } finally { await s.close(); }
});

// #111: in the ChemSIS student view the bell sits in the navy app header. Its panel must keep the page's colours (not the header's
// white text on a see-through fill) in both themes, and stay on screen on a phone.
for (const theme of ['light', 'dark']) {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 800 }]) {
    test(`ChemSIS student view: the open bell panel is readable and on screen (${theme}, ${viewport.width}px)`, async () => {
      const s = await studentSession({ viewport });
      try {
        await s.page.goto(s.url + '/?view=sis');
        await s.page.locator(tid('sis-student')).waitFor();
        await s.page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
        await s.page.locator(`${tid('bell-count')}:not([hidden])`).waitFor();
        await s.page.locator(tid('bell')).click();
        await s.page.locator(`${tid('bell-panel')} .bell__title`).first().waitFor();
        const got = await s.page.evaluate(() => {
          const panel = document.querySelector('[data-testid="bell-panel"]');
          const root = getComputedStyle(document.documentElement);
          const probe = (v) => { const d = document.createElement('div'); d.style.color = v; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
          const r = panel.getBoundingClientRect();
          return {
            bg: getComputedStyle(panel).backgroundColor, pageBg: probe(root.getPropertyValue('--bg-elev')),
            title: getComputedStyle(panel.querySelector('.bell__title')).color, head: getComputedStyle(panel.querySelector('.bell__head strong')).color, text: probe(root.getPropertyValue('--text')),
            left: r.left, right: r.right, vw: innerWidth,
          };
        });
        assert.equal(got.bg, got.pageBg, 'the panel is filled with the page surface, not the header tint');
        assert.equal(got.title, got.text, 'item titles use the page text colour');
        assert.equal(got.head, got.text, 'the "Notifications" heading uses the page text colour');
        assert.ok(got.left >= 0 && got.right <= got.vw, `the panel stays on screen (${got.left}..${got.right} of ${got.vw})`);
      } finally { await s.close(); }
    });
  }
}

test('a backend without ChemSIS, or an error, leaves the bell as it was', async () => {
  const s = await studentSession({ reply: () => ({ result: 'error', error: 'rate_limited' }) });
  try {
    await s.page.goto(s.url + '/');
    await s.page.locator(tid('bell')).waitFor();
    await s.page.locator(tid('bell')).click();
    await s.page.locator(`${tid('bell-panel')} .empty`).waitFor();
    assert.equal(await s.page.locator(tid('bell-count')).isHidden(), true);
  } finally { await s.close(); }
});

test('a student with nothing released sees an empty bell', async () => {
  const s = await studentSession({ email: 'stranger@example.test' });
  try {
    await s.page.goto(s.url + '/');
    await s.page.locator(tid('bell')).waitFor();
    await s.page.locator(tid('bell')).click();
    await s.page.locator(`${tid('bell-panel')} .empty`).waitFor();
    assert.match(await s.page.locator(`${tid('bell-panel')} .empty`).textContent(), /all caught up/);
  } finally { await s.close(); }
});

// ---- a Chem Scheduler tutor who is not a ChemistryWorks admin reaches ChemSIS ----
const GOOGLE = { GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com', ALLOW_DEMO_SIGNIN: false };
const signedInAs = (page, name, email, token) => page.addInitScript(([n, e, t]) => {
  sessionStorage.setItem('cw:user', JSON.stringify({ name: n, email: e, provider: 'google', idToken: t, idTokenExp: 4102444800 }));
}, [name, email, token]);

async function tutorSession(email) {
  const g = makeSisGas();
  const token = g.login(email);
  const s = await newSession(env, { config: GOOGLE });
  s.sis = { g, calls: [] };
  s.onGas = (b) => { s.sis.calls.push(b.action); return g.post(b); }; // the real backend decides who is admin, tutor or nothing
  await s.context.clock.setFixedTime(NOW);
  await signedInAs(s.page, 'Tutor Ay', email, token);
  return s;
}

test('a tutor who is not a ChemWorks admin opens ?admin=true&app=sis and lands in ChemSIS, with no way into ChemWorks admin pages', async () => {
  const s = await tutorSession(TUTOR);
  try {
    await s.page.goto(s.url + '/?admin=true&app=sis&page=reports&class=cl_fx0002');
    await s.page.locator(tid('sis-root')).waitFor();
    await s.page.locator(tid('sis-rpt-pick')).waitFor();
    assert.equal(await s.page.locator(tid('admin-gate')).count(), 0, 'no admin sign-in prompt');
    assert.equal(await s.page.locator(tid('admin')).count(), 0, 'not the ChemistryWorks admin panel');
    assert.equal(await s.page.locator(tid('csa-month')).count(), 0, 'not the scheduler either');
    // the tutor can read the class: ChemSIS reports build from the real staff replies
    await s.page.locator(tid('sis-rpt-pick-distribution')).click();
    await s.page.locator(tid('sis-report-page')).first().waitFor();
    // "Back to apps" does not open the launcher or ChemWorks admin: a tutor goes to Chem Scheduler
    await s.page.locator(tid('sis-apps')).click();
    await s.page.locator(tid('csa-month')).waitFor();
    assert.equal(await s.page.locator(tid('apps')).count(), 0);
    assert.equal(await s.page.locator(tid('admin')).count(), 0);
    assert.equal(await s.page.evaluate(() => sessionStorage.getItem('cw:adminConfirmed') || ''), '', 'never confirmed as a ChemistryWorks admin');
  } finally { await s.close(); }
});

test('a Chem Scheduler viewer is not let into ChemSIS: they get Chem Scheduler', async () => {
  const s = await tutorSession('viewer@example.test');
  try {
    await s.page.goto(s.url + '/?admin=true&app=sis');
    await s.page.locator(tid('csa-month')).waitFor();
    assert.equal(await s.page.locator(tid('sis-root')).count(), 0);
  } finally { await s.close(); }
});

test('a tutor opening ?admin=true without an app still gets Chem Scheduler (unchanged)', async () => {
  const s = await tutorSession(TUTOR);
  try {
    await s.page.goto(s.url + '/?admin=true');
    await s.page.locator(tid('csa-month')).waitFor();
    assert.equal(await s.page.locator(tid('sis-root')).count(), 0);
  } finally { await s.close(); }
});

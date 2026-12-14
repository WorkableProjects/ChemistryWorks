// ChemSIS Phase 4: launcher card, staff shell (rail, command bar, drawer, deep links), Home, Students, the student shell, axe.
// The backend is the real Apps Script code in the vm harness, seeded from test/fixtures/sis/seed.json (36 students x 2 classes), "now" 2026-12-12.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid, signIn, STUDENT } from './helpers.mjs';
import { makeSisGas, F } from '../unit/helpers/sis-seed.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NOW = new Date('2026-12-12T12:00:00-08:00');
const P2 = 'cl_fx0002', P5 = 'cl_fx0005';
const APP = '/?admin=true&app=sis';

/** A session wired to the seeded backend; admin demo sign-in has no token, so every sis action runs as staff. */
async function session(opts = {}) {
  const s = await newSession(env, opts);
  const g = makeSisGas();
  s.sis = { g, calls: [] };
  s.onGas = (b) => {
    if (!/^sis/.test(String(b.action))) return null;
    s.sis.calls.push(b.action);
    if (b.action === 'sisMyRecord') { // a signed-in student reads only their own record (the demo sign-in sends no token)
      const who = /^mock\.(.+)$/.exec(String(b.idToken || ''));
      return g.as(who ? who[1] : STUDENT.email, { action: b.action });
    }
    return g.staff(b);
  };
  await s.context.clock.setFixedTime(NOW);
  return s;
}
const open = async (s, search = APP) => { await s.page.goto(s.url + search); await s.page.locator(tid('sis-root')).waitFor(); await s.page.locator(tid('sis-state')).waitFor({ state: 'attached' }); };
const ready = (s) => s.page.waitForSelector('[data-testid="sis-frame"][data-state="ready"], [data-testid="sis-frame"][data-state="empty"]');
const path = (s) => new URL(s.page.url()).searchParams;

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => {
      const d = (n.any || []).map((c) => c.data).find((c) => c && c.contrastRatio);
      return n.target.join(' ') + (d ? ` [${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}]` : '');
    }).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

test('launcher shows three cards and ChemSIS opens the shell at Home', async () => {
  const s = await session();
  try {
    await s.page.goto(s.url + '/?admin=true');
    await s.page.locator(tid('apps')).waitFor();
    assert.equal(await s.page.locator(`${tid('apps')} .cs-app`).count(), 3);
    for (const id of ['app-cw', 'app-cs', 'app-sis']) assert.equal(await s.page.locator(tid(id)).count(), 1, id);
    assert.match(await s.page.locator(tid('app-sis')).textContent(), /ChemSIS/);
    await s.page.locator(tid('app-sis')).click();
    await s.page.locator(tid('sis-root')).waitFor();
    await ready(s);
    assert.match(s.page.url(), /admin=true&app=sis&page=home/);
    assert.equal((await s.page.locator(tid('sis-title')).textContent()).trim(), 'Home');
    await s.page.locator(tid('sis-apps')).click();
    await s.page.locator(tid('apps')).waitFor();
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('rail: seven items, navigates, marks the current page, unbuilt pages show a proper empty frame', async () => {
  const s = await session();
  try {
    await open(s);
    await ready(s);
    const names = await s.page.locator(`${tid('sis-rail')} .sis-nav__label`).allTextContents();
    assert.deepEqual(names, ['Home', 'Gradebook', 'Assignments', 'Tutoring', 'Students', 'Reports', 'Setup']);
    for (const [id, title] of [['tutoring', 'Tutoring'], ['setup', 'Setup']]) { // pages not built yet; Assignments and Reports have their own tests
      await s.page.locator(tid(`sis-nav-${id}`)).click();
      await s.page.waitForSelector(`[data-testid="sis-frame"][data-state="empty"]`);
      assert.equal(path(s).get('page'), id);
      assert.equal(await s.page.locator(`${tid(`sis-nav-${id}`)}[aria-current="page"]`).count(), 1);
      assert.equal((await s.page.locator(tid('sis-title')).textContent()).trim(), title);
      assert.match(await s.page.locator(tid('sis-empty')).textContent(), /Coming soon/);
      assert.equal(await s.page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-title', 'focus moves to the page title');
    }
    for (const id of ['assignments', 'reports']) {
      await s.page.locator(tid(`sis-nav-${id}`)).click();
      assert.equal(path(s).get('page'), id);
      assert.equal(await s.page.locator(`${tid(`sis-nav-${id}`)}[aria-current="page"]`).count(), 1);
    }
    await s.page.locator(tid('sis-nav-gradebook')).click();
    assert.equal(path(s).get('page'), 'gradebook');
    await s.page.locator(tid('sis-nav-students')).click();
    await s.page.locator(tid('sis-students')).waitFor();
    assert.equal(await s.page.locator(`${tid('sis-footer')}`).count(), 1);
    assert.match(await s.page.locator(tid('sis-footer')).textContent(), /not an official grade/);
    assert.deepEqual(s.errors.filter((e) => !/gradebook/.test(e)), []);
  } finally { await s.close(); }
});

test('command bar: the class persists in the URL and restores on reload; class picker follows the page; an old quarter= link is ignored', async () => {
  const s = await session();
  try {
    await open(s, `${APP}&page=students&class=${P5}&quarter=q1`);
    await ready(s);
    assert.equal(await s.page.locator(tid('sis-class')).inputValue(), P5);
    assert.equal(await s.page.locator(tid('sis-students-count')).textContent(), '36 of 36 students');
    // The old quarter picker is gone, and `quarter=` neither does anything nor survives in the URL.
    assert.equal(await s.page.locator(tid('sis-quarters')).count(), 0);
    assert.equal(await s.page.locator(tid('sis-quarter-select')).count(), 0);
    assert.equal(path(s).get('quarter'), null);
    assert.match(await s.page.locator(tid('sis-term-name')).textContent(), /^Semester 1 · Aug 6 – Dec 18$/);
    await s.page.locator(tid('sis-class')).selectOption(P2);
    await ready(s);
    assert.equal(path(s).get('class'), P2);
    assert.equal(path(s).get('quarter'), null);
    await s.page.reload();
    await s.page.locator(tid('sis-root')).waitFor();
    await ready(s);
    assert.equal(path(s).get('page'), 'students');
    assert.equal(await s.page.locator(tid('sis-class')).inputValue(), P2);
    // Students is an all-classes page; a class-bound page has no "All classes" option and falls back to the first class.
    assert.equal(await s.page.locator(`${tid('sis-class')} option`).first().textContent(), 'All classes');
    await s.page.locator(tid('sis-class')).selectOption('');
    await ready(s);
    assert.equal(path(s).get('class'), null);
    assert.equal(await s.page.locator(tid('sis-students-count')).textContent(), '72 of 72 students');
    await s.page.locator(tid('sis-nav-tutoring')).click();
    await s.page.waitForSelector('[data-testid="sis-frame"][data-state="empty"]');
    assert.equal(path(s).get('class'), P2);
    assert.notEqual(await s.page.locator(`${tid('sis-class')} option`).first().textContent(), 'All classes');
    // Old links to any page with a quarter open normally and the same view.
    await open(s, `${APP}&page=home&quarter=q3`);
    await ready(s);
    assert.equal(await s.page.locator(tid('sis-summary-row')).count(), 2);
    assert.equal(await s.page.locator(tid('sis-banner-not-started')).count(), 0);
    assert.equal(path(s).get('quarter'), null);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

/** Point the seeded backend (and the browser clock) at a day, optionally pinning the sheet's term. */
async function atDay(s, iso, term) {
  const t = new Date(`${iso}T12:00:00-08:00`);
  s.sis.g.setClock(t.getTime());
  await s.context.clock.setFixedTime(t);
  if (term !== undefined) assert.equal(s.sis.g.staff({ action: 'sisSaveGradebook', categories: F.staff[P2].settings.categories, term }).result, 'success');
}

test('grading-period indicator: Semester 1 current with days left, a real labelled element, read-only', async () => {
  const s = await session();
  try {
    await open(s);
    await ready(s);
    const el = s.page.locator(tid('sis-term'));
    assert.equal(await el.count(), 1);
    assert.equal((await s.page.locator(tid('sis-term-name')).textContent()).trim(), 'Semester 1 · Aug 6 – Dec 18');
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Current · 6 days left');
    assert.equal(await el.getAttribute('aria-label'), 'Grading period: Semester 1, August 6 to December 18, current, 6 days left');
    assert.equal(await el.getAttribute('role'), 'group');
    assert.equal(await el.evaluate((n) => n.matches('button, a, select, input, [tabindex]')), false, 'not a control');
    assert.equal(await s.page.locator('.sis-cmd button[aria-pressed]').count(), 0, 'no picker');
    // It stays on every page, including Setup.
    await s.page.locator(tid('sis-nav-setup')).click();
    assert.equal(await s.page.locator(tid('sis-term')).isVisible(), true);
    // Days left show only inside the last 14 days: 15 days out it says just "Current".
    await atDay(s, '2026-12-03');
    await open(s);
    await ready(s);
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Current');
    assert.equal(await s.page.locator(tid('sis-term')).getAttribute('aria-label'), 'Grading period: Semester 1, August 6 to December 18, current');
    await atDay(s, '2026-12-04');
    await open(s);
    await ready(s);
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Current · 14 days left');
    await atDay(s, '2026-12-17');
    await open(s);
    await ready(s);
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Current · 1 day left');
    await atDay(s, '2026-12-18');
    await open(s);
    await ready(s);
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Current · last day');
    assert.equal(await s.page.locator(tid('sis-banner-ended')).count(), 0, 'Dec 18 is still current');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('grading-period indicator: after Dec 18 it says Ended, and staff get the start-a-new-sheet banner without a button', async () => {
  const s = await session();
  try {
    await atDay(s, '2026-12-20');
    await open(s);
    await ready(s);
    assert.equal((await s.page.locator(tid('sis-term-name')).textContent()).trim(), 'Semester 1 · Aug 6 – Dec 18');
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Ended Dec 18');
    assert.equal(await s.page.locator(tid('sis-term')).getAttribute('aria-label'), 'Grading period: Semester 1, August 6 to December 18, ended');
    const b = s.page.locator(tid('sis-banner-ended'));
    assert.match((await b.textContent()).replace(/\s+/g, ' ').trim(), /Semester 1 has ended\. Start a new sheet for Semester 2 \(same setup\)\./);
    assert.equal(await b.locator('button, a').count(), 0, 'no button');
    assert.equal(await s.page.locator(tid('sis-banner-not-started')).count(), 0);
    assert.equal(await s.page.locator(tid('sis-summary-row')).count(), 2, 'the ended semester stays readable');
    // The banner is for Home only.
    await s.page.locator(tid('sis-nav-students')).click();
    await s.page.locator(tid('sis-students-list')).waitFor();
    assert.equal(await s.page.locator(tid('sis-banner-ended')).count(), 0);
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Ended Dec 18');
    // The winter gap shows the same, and Jan 11 is Semester 2 by date.
    await atDay(s, '2027-01-10');
    await open(s);
    await ready(s);
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Ended Dec 18');
    await atDay(s, '2027-01-11', '');
    await open(s);
    await ready(s);
    assert.equal((await s.page.locator(tid('sis-term-name')).textContent()).trim(), 'Semester 2 · Jan 11 – Jun 3');
    assert.match((await s.page.locator(tid('sis-term-status')).textContent()).trim(), /^Current$/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('grading-period indicator: a sheet set to Semester 2 before it starts shows Starts Jan 11 and the not-started Home', async () => {
  const s = await session();
  try {
    await atDay(s, '2027-01-05', 's2');
    await open(s);
    await ready(s);
    assert.equal((await s.page.locator(tid('sis-term-name')).textContent()).trim(), 'Semester 2 · Jan 11 – Jun 3');
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Starts Jan 11');
    assert.equal(await s.page.locator(tid('sis-term')).getAttribute('aria-label'), 'Grading period: Semester 2, January 11 to June 3, upcoming');
    const b = await s.page.locator(tid('sis-banner-not-started')).textContent();
    assert.match(b, /Semester 2 starts Jan 11\./);
    assert.match(b, /Nothing is due yet\./);
    assert.equal(await s.page.locator(`${tid('sis-banner-not-started')} button`).count(), 0);
    assert.equal(await s.page.locator(tid('sis-banner-ended')).count(), 0);
    assert.equal(await s.page.locator(tid('sis-attention')).count(), 0);
    assert.match(await s.page.locator(tid('sis-summary-row')).first().textContent(), /—/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('rail becomes a drawer at 900 px: menu button, scrim, Escape, selecting closes it', async () => {
  const s = await session({ viewport: { width: 900, height: 800 } });
  try {
    await open(s);
    await ready(s);
    assert.equal(await s.page.locator(tid('sis-menu')).isVisible(), true);
    assert.equal(await s.page.locator(tid('sis-rail')).isVisible(), false, 'rail hidden until opened');
    await s.page.locator(tid('sis-menu')).click();
    await s.page.locator(tid('sis-rail')).waitFor({ state: 'visible' });
    assert.equal(await s.page.locator(tid('sis-menu')).getAttribute('aria-expanded'), 'true');
    await s.page.keyboard.press('Escape');
    await s.page.locator(tid('sis-rail')).waitFor({ state: 'hidden' });
    assert.equal(await s.page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-menu');
    await s.page.locator(tid('sis-menu')).click();
    await s.page.locator(tid('sis-scrim')).click({ position: { x: 600, y: 300 } });
    await s.page.locator(tid('sis-rail')).waitFor({ state: 'hidden' });
    await s.page.locator(tid('sis-menu')).click();
    await s.page.locator(tid('sis-nav-students')).click();
    await s.page.locator(tid('sis-rail')).waitFor({ state: 'hidden' });
    assert.equal(path(s).get('page'), 'students');
    // At 1000 px the rail is inline and there is no menu button.
    await s.page.setViewportSize({ width: 1000, height: 800 });
    assert.equal(await s.page.locator(tid('sis-rail')).isVisible(), true);
    assert.equal(await s.page.locator(tid('sis-menu')).isVisible(), false);
    // At 400 px the header shows the mark only and the pickers sit behind one button.
    await s.page.setViewportSize({ width: 400, height: 800 });
    assert.equal(await s.page.locator('.sis-brand__lockup.sis-light').isVisible(), false);
    assert.equal(await s.page.locator('.sis-brand__mark.sis-light').isVisible(), true);
    assert.equal(await s.page.locator(tid('sis-class')).isVisible(), false);
    await s.page.locator(tid('sis-cmd-toggle')).click();
    assert.equal(await s.page.locator(tid('sis-class')).isVisible(), true);
    assert.equal(await s.page.locator(tid('sis-term')).isVisible(), true);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Home: class summary, needs attention, and the banner count equals the Assignments badge', async () => {
  const s = await session();
  try {
    await open(s, `${APP}&page=home`);
    await ready(s);
    assert.equal(await s.page.locator(tid('sis-summary-row')).count(), 2);
    const row = s.page.locator(`${tid('sis-summary-row')}[data-class-id="${P2}"]`);
    const cells = await row.locator('td').allTextContents();
    assert.equal(cells[0], '2');
    assert.match(cells[1], /Chemistry \(fixture\) P2/);
    assert.equal(cells[2].trim(), '36');
    assert.match(cells[3], /73\.87%/, 'class average through the engine formatter');
    assert.equal(await row.locator('.sis-grade__chip').first().getAttribute('data-grade'), 'C');
    assert.match(cells[4], /31/);
    assert.equal(cells[5].trim(), '14');
    assert.match(await s.page.locator(tid('sis-meta')).textContent(), /^Semester 1 · Aug 6 – Dec 18$/);
    // Banner and badge agree with sisHome.
    const home = s.sis.g.staff({ action: 'sisHome' });
    const banner = await s.page.locator(tid('sis-banner-needs-category')).textContent();
    assert.match(banner, new RegExp(`^\\s*${home.needsCategoryCount} assignments need a category`));
    assert.equal((await s.page.locator(tid('sis-badge-assignments')).textContent()).trim(), String(home.needsCategoryCount));
    // Needs attention: four rows at most, the rest behind "See all".
    assert.equal(await s.page.locator(tid('sis-attention-item')).count(), 4);
    assert.match(await s.page.locator(tid('sis-attention-item')).first().textContent(), /Student\w* ?|Testerson|missing/i);
    const all = home.attention.length;
    await s.page.locator(tid('sis-attention-all')).click();
    await s.page.locator(tid('sis-attention-dialog')).waitFor();
    assert.equal(await s.page.locator(`${tid('sis-attention-dialog')} ${tid('sis-attention-item')}`).count(), all);
    await s.page.keyboard.press('Escape');
    await s.page.locator(tid('sis-attention-dialog')).waitFor({ state: 'detached' });
    // The banner action opens Assignments with the Needs category filter.
    await s.page.locator(tid('sis-banner-needs-category-action')).click();
    assert.equal(path(s).get('page'), 'assignments');
    assert.equal(path(s).get('filter'), 'needs-category');
    // Home filtered to one class.
    await s.page.locator(tid('sis-nav-home')).click();
    await ready(s);
    await s.page.locator(tid('sis-class')).selectOption(P5);
    await s.page.waitForFunction((id) => document.querySelectorAll('[data-testid="sis-summary-row"]').length === 1 && document.querySelector('[data-testid="sis-summary-row"]').dataset.classId === id, P5);
    // Each class link opens its gradebook.
    await s.page.locator(tid('sis-open-gradebook')).first().click();
    assert.equal(path(s).get('page'), 'gradebook');
    assert.equal(path(s).get('class'), P5);
    assert.deepEqual(s.errors.filter((e) => !/gradebook/.test(e)), []);
  } finally { await s.close(); }
});

test('Students: both classes, search, needs attention, sort, class filter, cards on a phone', async () => {
  const s = await session();
  try {
    await open(s, `${APP}&page=students`);
    await ready(s);
    await s.page.locator(tid('sis-student-row')).first().waitFor();
    assert.equal(await s.page.locator(tid('sis-student-row')).count(), 72);
    assert.equal(await s.page.locator(tid('sis-students-count')).textContent(), '72 of 72 students');
    // Search by name or email.
    const first = s.page.locator(tid('sis-student-row')).first();
    await s.page.locator(tid('sis-students-search')).fill('student06.p2');
    await s.page.waitForFunction(() => document.querySelectorAll('[data-testid="sis-student-row"]').length === 1);
    const row = s.page.locator(tid('sis-student-row'));
    assert.equal(await row.getAttribute('data-email'), 'student06.p2@example.test');
    assert.match(await row.textContent(), /Period 2/);
    assert.match(await row.textContent(), /missing/i);
    await s.page.locator(tid('sis-students-search')).fill('');
    // Needs attention uses the same list as Home.
    const home = s.sis.g.staff({ action: 'sisHome' });
    await s.page.locator(tid('sis-students-attention')).click();
    await s.page.waitForFunction((n) => document.querySelectorAll('[data-testid="sis-student-row"]').length === n, new Set(home.attention.map((a) => a.email)).size);
    await s.page.locator(tid('sis-students-attention')).click();
    // Lowest first.
    await s.page.locator(tid('sis-students-sort')).selectOption('lowest');
    const firstGrade = await s.page.locator(`${tid('sis-student-row')} .sis-grade__pct`).first().textContent();
    const lastGrade = await s.page.locator(`${tid('sis-student-row')} .sis-grade__pct`).last().textContent();
    assert.ok(parseFloat(firstGrade) <= parseFloat(lastGrade), `${firstGrade} then ${lastGrade}`);
    // A search with no match.
    await s.page.locator(tid('sis-students-search')).fill('zzzz');
    await s.page.locator(tid('sis-students-none')).waitFor();
    await s.page.locator(tid('sis-students-search')).fill('');
    // Class filter comes from the command bar.
    await s.page.locator(tid('sis-class')).selectOption(P2);
    await s.page.waitForFunction(() => document.querySelectorAll('[data-testid="sis-student-row"]').length === 36);
    // Open a student: the profile arrives in a later phase, the page says so.
    await s.page.locator(tid('sis-student-link')).first().click();
    assert.ok(path(s).get('student'));
    await s.page.waitForSelector('[data-testid="sis-frame"][data-state="empty"]');
    await s.page.locator(tid('sis-empty-action')).click();
    await s.page.locator(tid('sis-students-list')).waitFor();
    // Phone: cards replace the table.
    await s.page.setViewportSize({ width: 360, height: 800 });
    assert.equal(await s.page.locator(tid('sis-students-table')).isVisible(), false);
    assert.equal(await s.page.locator(tid('sis-students-cards')).isVisible(), true);
    assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no horizontal page scroll at 360');
    assert.ok(first);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('page states: offline and error keep the table and say when it is from; Try again recovers', async () => {
  const s = await session();
  try {
    await open(s, `${APP}&page=home`);
    await ready(s);
    // The connection drops: the next load shows the offline notice and keeps the table, with the time of the data.
    s.modes.gas = 'fail';
    await s.page.locator(tid('sis-class')).selectOption(P5);
    await s.page.locator(tid('sis-offline')).waitFor();
    assert.match(await s.page.locator(tid('sis-offline')).textContent(), /You're offline\..*Showing data from \d{1,2}:\d{2}/);
    assert.equal(await s.page.locator(tid('sis-summary-table')).isVisible(), true);
    s.modes.gas = 'ok';
    await s.page.locator(tid('sis-retry')).click();
    await s.page.waitForFunction(() => !document.querySelector('[data-testid="sis-offline"]'));
    // The backend answers with an error: the error notice, Try again.
    const real = s.onGas;
    s.onGas = (b) => (b.action === 'sisHome' ? { result: 'error', error: 'server_error' } : real(b));
    await s.page.locator(tid('sis-class')).selectOption(P2); // the shell's read memo answers this one (the clock is frozen, so it never ages out)
    await ready(s);
    await s.page.locator(tid('sis-class')).selectOption(P5);
    await s.page.locator(tid('sis-error')).waitFor();
    assert.match(await s.page.locator(tid('sis-error')).textContent(), /Couldn't load this page\..*Showing data from/);
    s.onGas = real;
    await s.page.locator(tid('sis-retry')).click();
    await s.page.waitForFunction(() => !document.querySelector('[data-testid="sis-error"]'));
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('not allowed: a backend refusal sends the person to their own ChemSIS view with a toast, never a blank screen', async () => {
  const s = await session();
  try {
    const real = s.onGas;
    s.onGas = (b) => (b.action === 'sisGetSettings' ? { result: 'error', error: 'forbidden' } : real(b));
    await s.page.goto(s.url + APP);
    await s.page.locator(tid('sis-student')).waitFor();
    assert.match(s.page.url(), /view=sis/);
    assert.match(await s.page.locator(tid('toast')).first().textContent(), /That page is for staff/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('a signed-in student sees their own shell at ?view=sis and the card on their home', async () => {
  const s = await session();
  try {
    await s.page.goto(s.url + '/');
    await signIn(s.page);
    await s.page.locator(tid('home')).waitFor();
    assert.equal(await s.page.locator(tid('app-sis')).count(), 1);
    assert.match(await s.page.locator(tid('app-sis')).textContent(), /ChemSIS.*Your grades and tutoring/);
    await s.page.locator(tid('app-sis')).click();
    await s.page.locator(tid('sis-student')).waitFor();
    assert.match(s.page.url(), /view=sis/);
    assert.equal((await s.page.locator(tid('sis-student-title')).textContent()).trim(), 'Dashboard');
    assert.equal(await s.page.locator(`${tid('sis-student-tabs')} a`).count(), 4);
    assert.equal(await s.page.locator(tid('sis-rail')).count(), 0, 'students get no staff rail');
    await s.page.locator(tid('sis-term')).waitFor();
    assert.equal((await s.page.locator(tid('sis-term-name')).textContent()).trim(), 'Semester 1 · Aug 6 – Dec 18');
    assert.equal((await s.page.locator(tid('sis-term-status')).textContent()).trim(), 'Current · 6 days left');
    assert.equal(await s.page.locator(tid('sis-term')).getAttribute('aria-label'), 'Grading period: Semester 1, August 6 to December 18, current, 6 days left');
    await s.page.locator(tid('sis-student-tab-tutoring')).click();
    assert.match(s.page.url(), /tab=tutoring/);
    assert.equal(await s.page.locator(`${tid('sis-student-tab-tutoring')}[aria-current="page"]`).count(), 1);
    assert.match(await s.page.locator(tid('sis-tutoring-empty')).textContent(), /No sessions yet/); // Phase 9: the Tutoring tab is built
    assert.match(await s.page.locator(tid('sis-student-footer')).textContent(), /not an official grade/);
    await s.page.reload();
    await s.page.locator(tid('sis-student')).waitFor();
    assert.equal(await s.page.locator(`${tid('sis-student-tab-tutoring')}[aria-current="page"]`).count(), 1);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

for (const theme of ['light', 'dark']) {
  test(`ChemSIS shell, Home, Students and the student shell have no axe violations (${theme})`, async () => {
    const found = [];
    for (const width of [360, 768, 1366]) {
      const s = await session({ viewport: { width, height: 900 } });
      try {
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        await open(s, `${APP}&page=home`);
        await ready(s);
        await s.page.waitForTimeout(400);
        found.push(...await axe(s.page, `${theme} ${width} home`));
        await s.page.locator(tid('sis-attention-all')).click();
        await s.page.locator(tid('sis-attention-dialog')).waitFor();
        await s.page.waitForTimeout(300);
        found.push(...await axe(s.page, `${theme} ${width} attention dialog`));
        await s.page.keyboard.press('Escape');
        await open(s, `${APP}&page=students`);
        await s.page.locator(tid('sis-student-row, sis-students-cards')).first().waitFor({ state: 'attached' }).catch(() => {});
        await s.page.locator(tid('sis-students-list')).waitFor();
        await s.page.waitForTimeout(300);
        found.push(...await axe(s.page, `${theme} ${width} students`));
        await open(s, `${APP}&page=setup`);
        await s.page.locator(tid('sis-empty')).waitFor();
        await s.page.waitForTimeout(400);
        found.push(...await axe(s.page, `${theme} ${width} placeholder`));
        await atDay(s, '2026-12-20');
        await open(s, `${APP}&page=home`);
        await ready(s);
        await s.page.waitForTimeout(400);
        found.push(...await axe(s.page, `${theme} ${width} ended banner`));
        await atDay(s, '2027-01-05', 's2');
        await open(s, `${APP}&page=home`);
        await ready(s);
        await s.page.waitForTimeout(400);
        found.push(...await axe(s.page, `${theme} ${width} not started`));
        await atDay(s, '2026-12-12', '');
        if (width === 768) {
          await s.page.locator(tid('sis-menu')).click();
          await s.page.waitForTimeout(350);
          found.push(...await axe(s.page, `${theme} ${width} drawer`));
        }
        await s.page.goto(s.url + '/');
        await signIn(s.page);
        await s.page.goto(s.url + '/?view=sis');
        await s.page.locator(tid('sis-student')).waitFor();
        await s.page.locator(tid('sis-term')).waitFor();
        await s.page.waitForTimeout(300);
        found.push(...await axe(s.page, `${theme} ${width} student shell`));
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

// Command palettes (#88): the teacher palette (Ctrl and Cmd K: tests, students, sections, actions, pins, recent), the student palette,
// "G then X" and the "?" shortcut map, the runner keeping its own keys, and the Chem Scheduler palette still working on the shared component.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, withSession, tid, poll, unlockAdmin, withAdminKey, signInStudentAs, createMockBackend, startTest, STUDENT } from './helpers.mjs';
import { mockScheduler, openApp } from './scheduler-helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const [ADA, BEN] = ['ada@example.org', 'ben@example.org'];

function backend() {
  const be = createMockBackend({
    classes: [{ id: 'c1', name: 'Period 3 Chemistry', period: '3', emails: [ADA, BEN] }],
    tests: [{ code: 'PAL1', title: 'Moles quiz' }, { code: 'PAL2', title: 'Bonding test' }],
    students: { [ADA]: 'Ada Lovelace', [BEN]: 'Ben Okafor' },
  });
  be.state.assignments.push({ id: 'a1', classId: 'c1', testCode: 'PAL1', title: 'Moles homework', dueAt: '2030-01-10T20:00:00.000Z', lateAllowed: true, modes: [] });
  const row = (email, name) => ({ timestamp: '2026-01-10T10:00:00Z', submission_id: `${email}-PAL1`, student_name: name, student_email: email, test_code: 'PAL1', test_title: 'Moles quiz', score_achieved: 5, score_total: 10, percentage: 50, status: 'Auto-graded', responses: [] });
  const released = [];
  const handle = (b) => {
    switch (b.action) {
      case 'getResults': return { result: 'success', rows: [row(ADA, 'Ada Lovelace'), row(BEN, 'Ben Okafor')], now: Date.now() };
      case 'listBank': return { result: 'success', items: [{ id: 'b1', question: { type: 'mcq', text: 'How many particles are in one mole?' }, tags: { topic: 'Moles' } }] };
      case 'releaseAll': released.push(b.testCode); return { result: 'success', released: 2 };
      default: return be.handle(b);
    }
  };
  return { be, handle, released };
}

const items = (page, id = 'command-palette-item') => page.locator(tid(id)).allTextContents();
const tab = (page) => page.locator('.ash-panel:not(.ash-ghost)').getAttribute('data-tab');

async function openAdmin(s, handle) {
  s.onGas = handle;
  await withAdminKey(s);
  await unlockAdmin(s.page, s.url);
}

test('teacher palette: Ctrl+K and Meta+K open it; it finds a test and a student; Escape returns focus', async () => {
  const { handle } = backend();
  await withSession(env, {}, async (s) => {
    await openAdmin(s, handle);
    const { page } = s;
    const input = page.locator(tid('command-palette-input'));

    await page.locator(tid('new-test')).focus();
    await page.keyboard.press('Control+k');
    await input.waitFor();
    assert.equal(await input.getAttribute('role'), 'combobox');
    assert.equal(await page.locator('[role="listbox"]').count(), 1);
    await input.fill('moles');
    await poll(async () => (await items(page)).some((t) => /PAL1 Moles quiz/.test(t)));
    await poll(async () => (await items(page)).some((t) => /How many particles/.test(t)), { message: 'a bank question is found' });
    assert.match(await page.locator(tid('command-palette') + ' [role="status"]').textContent(), /\d+ results?/, 'results are announced');
    assert.ok(await input.getAttribute('aria-activedescendant'));

    await page.keyboard.press('Escape');
    await input.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'new-test', 'focus returns to where it was');

    await page.keyboard.press('Meta+k');
    await input.waitFor();
    await input.fill('lovelace');
    await poll(async () => (await items(page)).some((t) => /Ada Lovelace/.test(t)));
    await page.keyboard.press('Enter'); // the best match is the student
    await page.locator(tid('student-panel')).waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+k');
    await input.waitFor();
    await page.keyboard.press('Meta+k');
    await input.waitFor({ state: 'detached' }); // the same key closes it
  });
});

test('teacher palette: every sidebar section is searchable, a section opens, actions run (New test, Grade, Release with confirm)', async () => {
  const { handle, released } = backend();
  await withSession(env, {}, async (s) => {
    await openAdmin(s, handle);
    const { page } = s;
    const input = page.locator(tid('command-palette-input'));
    const open = async () => { await page.keyboard.press('Control+k'); await input.waitFor(); };

    // The palette reads the same nav list as the sidebar, so a section that exists there is found here.
    const sidebar = await page.locator('[data-testid^="tab-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid').slice(4)));
    assert.ok(sidebar.includes('gradebook'));
    await open();
    await input.fill('gradebook');
    assert.ok((await items(page)).some((t) => /Gradebook/.test(t) && /Section/.test(t)));
    await page.keyboard.press('Enter');
    await page.locator(tid('gb-class')).waitFor();
    assert.equal(await tab(page), 'gradebook');

    await open();
    await input.fill('new test');
    await page.keyboard.press('Enter');
    await poll(async () => (await tab(page)) === 'builder');

    await open();
    await input.fill('grade pal1');
    await poll(async () => (await items(page))[0]?.startsWith('Grade PAL1'));
    await page.keyboard.press('Enter');
    await poll(async () => (await tab(page)) === 'grading');

    await open();
    await input.fill('release grades for pal2');
    await poll(async () => (await items(page))[0]?.startsWith('Release grades for PAL2'));
    await page.keyboard.press('Enter');
    await page.locator(tid('palette-confirm')).waitFor();
    assert.deepEqual(released, [], 'nothing is released before the teacher confirms');
    await page.locator(tid('palette-confirm-ok')).click();
    await poll(() => released.length === 1);
    assert.deepEqual(released, ['PAL2']);
    await page.locator(tid('palette-confirm')).waitFor({ state: 'detached' });
    await poll(async () => /Released 2 submissions for PAL2/.test(await page.locator('#toast-root, .toast').first().textContent().catch(() => '')));

    // Cancel keeps it.
    await open();
    await input.fill('release grades for pal1');
    await page.keyboard.press('Enter');
    await page.locator(tid('palette-confirm')).waitFor();
    await page.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(released.length, 1);
  });
});

test('teacher palette: pin with Ctrl+P and the button, pins and recent come first and survive a reload', async () => {
  const { handle } = backend();
  await withSession(env, {}, async (s) => {
    await openAdmin(s, handle);
    const { page } = s;
    const input = page.locator(tid('command-palette-input'));
    const open = async () => { await page.keyboard.press('Control+k'); await input.waitFor(); };

    await open();
    await input.fill('bonding');
    await poll(async () => (await items(page))[0]?.includes('PAL2'));
    await page.keyboard.press('Control+p');
    assert.match((await items(page))[0], /Pinned/);
    assert.match(await page.locator(tid('command-palette-pin')).textContent(), /Unpin/);
    await page.locator(tid('command-palette-pin')).click(); // unpin with the button
    assert.doesNotMatch((await items(page))[0], /Pinned/);
    await page.locator(tid('command-palette-pin')).click(); // pin again
    await page.keyboard.press('Escape');

    // Run something so it becomes recent: first run Library.
    await open();
    await input.fill('library');
    await page.keyboard.press('Enter');
    await poll(async () => (await tab(page)) === 'library');

    await page.reload();
    await page.locator(tid('admin')).waitFor();
    await open();
    const list = await items(page);
    assert.match(list[0], /PAL2 Bonding test/);
    assert.match(list[0], /Pinned/);
    assert.match(list[1], /Library/);
    assert.match(list[1], /Recent/);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('cw:palette:admin')));
    assert.deepEqual(stored.pins, ['test:PAL2']);
    assert.ok(stored.recents.length <= 8);
  });
});

test('G then X jumps between sections; "?" opens one map with global and page shortcuts; typing in a field is left alone', async () => {
  const { handle } = backend();
  await withSession(env, {}, async (s) => {
    await openAdmin(s, handle);
    const { page } = s;
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    const seq = async (second, want) => {
      await page.keyboard.press('g');
      await page.keyboard.press(second);
      await poll(async () => (await tab(page)) === want, { message: `G ${second} -> ${want}` });
    };
    await seq('l', 'library');
    await seq('b', 'builder');
    await seq('c', 'classes');
    await seq('g', 'grading');
    await seq('k', 'gradebook');
    await seq('h', 'dashboard');

    await page.keyboard.press('?');
    const modal = page.locator(tid('shortcuts-modal'));
    await modal.waitFor();
    const text = await modal.textContent();
    for (const want of ['Teacher panel', 'Everywhere', 'Open the command palette', 'Open Grading', 'Open Library', 'Open Builder', 'Open Classes', 'Go home', 'Open Chem Scheduler', 'Open Gradebook', 'Pin or unpin']) assert.ok(text.includes(want), want);
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'detached' });

    // Typing "g" then "l" in a field must not navigate.
    await page.locator(tid('tab-library')).click();
    await poll(async () => (await tab(page)) === 'library');
    const field = page.locator('input[type="search"], input[type="text"]').first();
    await field.click();
    await page.keyboard.type('gl?');
    assert.equal(await tab(page), 'library');
    assert.equal(await page.locator(tid('shortcuts-modal')).count(), 0);
  });
});

test('student palette: Ctrl+K, finds pages, assignments and topics; "?" and G H work; none of it runs inside a test', async () => {
  const { be } = backend();
  await withSession(env, {}, async (s) => {
    be.attach(s);
    await signInStudentAs(s, { name: 'Ada Lovelace', email: ADA });
    const { page } = s;
    await page.goto(s.url + '/');
    await page.locator(tid('home-code-input')).waitFor();
    await page.keyboard.press('Control+k');
    const input = page.locator(tid('student-palette-input'));
    await input.waitFor();
    assert.equal(await page.locator(tid('command-palette-input')).count(), 0, 'not the teacher palette');
    await input.fill('moles');
    await poll(async () => (await items(page, 'student-palette-item')).some((t) => /Open Moles homework/.test(t)));
    await input.fill('study hub');
    await poll(async () => /Study hub/.test((await items(page, 'student-palette-item'))[0] || ''));
    for (const [q, label] of [['portfolio', 'Portfolio'], ['skills', 'My skills'], ['explorer', 'Explorer'], ['tutoring', 'Book tutoring'], ['mixed', 'Mixed practice']]) {
      await input.fill(q);
      await poll(async () => (await items(page, 'student-palette-item')).some((t) => t.includes(label)), { message: label });
    }

    await input.fill('portfolio');
    await page.keyboard.press('Enter');
    await page.locator(tid('portfolio')).waitFor();

    await page.keyboard.press('Meta+k');
    await input.waitFor();
    await input.fill('explorer');
    await page.keyboard.press('Control+p'); // pin works here too
    assert.match((await items(page, 'student-palette-item'))[0], /Pinned/);
    await page.keyboard.press('Enter');
    await page.locator(tid('explorer')).waitFor();

    // "?" and G then H outside a test.
    await page.keyboard.press('?');
    await page.locator(tid('shortcuts-modal')).waitFor();
    assert.ok(!(await page.locator(tid('shortcuts-modal')).textContent()).includes('Open Grading'), 'teacher shortcuts are not listed for a student');
    await page.keyboard.press('Escape');
    await page.locator(tid('shortcuts-modal')).waitFor({ state: 'hidden' }); // shortcuts stay quiet while a dialog is open
    // The explorer focuses its search box (keys in a field are left alone); under load that can land after a single blur.
    await poll(async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('g');
      await page.keyboard.press('h');
      return (await page.locator(tid('home-code-input')).count()) > 0;
    }, { timeout: 10000, message: 'G then H opens home' });
  });
});

test('the test runner keeps its own keys: no palette, G still flags, "?" shows its own list', async () => {
  await withSession(env, {}, async (s) => {
    await startTest(s);
    const { page } = s;
    await page.keyboard.press('Control+k');
    assert.equal(await page.locator(tid('student-palette')).count(), 0);
    await page.keyboard.press('?');
    const modal = page.locator(tid('shortcuts-modal'));
    await modal.waitFor();
    const text = await modal.textContent();
    assert.ok(text.includes('Flag or unflag the current question') && text.includes('In a test'));
    assert.ok(!text.includes('Everywhere'), 'the global palette and G-then-X are off during a test');
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'detached' });
    assert.ok(STUDENT.name);
  });
});

test('Chem Scheduler palette still works on the shared component', async () => {
  await withSession(env, {}, async (s) => {
    mockScheduler(s);
    await openApp(s);
    await s.page.keyboard.press('Control+k');
    const input = s.page.locator(tid('csa-palette-input'));
    await input.waitFor();
    assert.equal(await s.page.locator(tid('csa-palette')).evaluate((d) => d.tagName), 'DIALOG');
    await input.fill('tutors');
    await poll(async () => (await s.page.locator('.csa-palette__item').allTextContents()).some((t) => /Tutors view/.test(t)));
    await s.page.keyboard.press('Enter');
    await input.waitFor({ state: 'detached' });
    await s.page.keyboard.press('Meta+k');
    await input.waitFor();
    await input.fill('zzzz nothing');
    assert.match(await s.page.locator(tid('csa-palette-empty')).textContent(), /Nothing matches/);
    await s.page.keyboard.press('Escape');
    await input.waitFor({ state: 'detached' });
  });
});

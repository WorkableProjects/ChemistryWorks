// Test builder layout (#61): the 8.0 builder has a title bar with the code, title and stats, a foldable "Test setup"
// card, an outline column, a Student view panel that draws the selected question, and an admin sidebar that starts
// as the icon rail. Multipart numbering in the builder is covered in console-layout.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, tid, unlockAdmin, addQuestion, nextFrames, noHorizontalScroll, poll } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const box = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; });

async function openBuilder(page, url) {
  await unlockAdmin(page, url);
  await page.locator(tid('new-test')).click();
  await page.locator(tid('builder')).waitFor();
  await page.locator(tid('test-code')).fill('LAYB');
  await page.locator(tid('test-title')).fill('Layout builder test');
}

test('wide screen: icon-rail sidebar, title bar, outline, questions and the Student view side by side', () => withSession(env, { viewport: { width: 1440, height: 900 } }, async ({ page, url }) => {
  await openBuilder(page, url);
  await addQuestion(page, 'mcq');
  await page.locator(tid('q-text')).first().fill('Which gas makes up most of air?');
  await page.locator(tid('option-text-0')).fill('Oxygen');
  await page.locator(tid('option-text-1')).fill('Nitrogen');

  // The sidebar starts as the icon rail: narrow, no visible labels.
  const admin = page.locator(tid('admin'));
  assert.equal(await admin.getAttribute('data-nav'), 'rail', 'the builder opens with the icon rail');
  const side = await box(page.locator(tid('admin-sidebar')));
  assert.ok(side.width <= 100, `the rail is narrow (${Math.round(side.width)} px)`);
  assert.ok(await page.locator(`${tid('admin-sidebar')} .ash-item`).first().isVisible(), 'rail items are still there');
  for (const b of await page.locator(`${tid('admin-sidebar')} .ash-item`).all()) {
    if (!(await b.isVisible())) continue;
    const accessible = (await b.getAttribute('aria-label')) || (await b.textContent()) || '';
    assert.ok(accessible.trim().length > 0, 'every rail item has an accessible name');
  }

  // Title bar: code, name and stats, above the editing area, inside the centre column.
  const title = page.locator('.bld-titlebar');
  await title.waitFor();
  assert.match(await page.locator('.bld-title__code').textContent(), /LAYB/);
  assert.match(await page.locator('.bld-title__name').textContent(), /Layout builder test/);
  assert.ok((await page.locator('.bld-title__chip').count()) >= 1, 'stats chips are shown');
  assert.ok(await page.locator(tid('builder-preview-toggle')).isVisible(), 'the preview toggle sits in the title bar');

  // Three columns: outline, questions, Student view.
  await page.evaluate(() => { window.scrollTo({ top: 0, behavior: 'instant' }); });
  await page.waitForTimeout(300);
  const [o, t, q, l] = await Promise.all([box(page.locator(tid('builder-outline'))), box(title), box(page.locator(tid('question-editor')).first()), box(page.locator(tid('builder-live')))]);
  assert.ok(o.right <= t.left + 1, 'the outline is left of the title bar');
  assert.ok(l.left >= t.right - 1, 'the Student view is right of the questions');
  assert.ok(Math.abs(o.top - t.top) <= 2 && l.top - t.top < 500, `outline starts level with the title bar (${o.top} vs ${t.top}), the Student view high in the right column (${l.top})`);
  assert.ok(q.left >= t.left - 1 && q.right <= t.right + 1, 'the question editor stays inside the centre column');
  assert.ok(q.width >= 400, `the editing column keeps room to work (${Math.round(q.width)} px)`);
  assert.ok(await noHorizontalScroll(page), 'no sideways scroll');

  // Student view panel: draws the selected question and follows edits.
  const live = page.locator(tid('builder-live-body'));
  await live.locator('.q-text').first().waitFor();
  assert.match(await live.textContent(), /Which gas makes up most of air/);
  await page.locator(tid('q-text')).first().fill('Which gas is used in breathing?');
  await poll(async () => /used in breathing/.test(await live.textContent()), { message: 'the Student view follows the question text' });
  assert.equal(await live.getAttribute('role'), 'region');
  assert.ok((await live.getAttribute('aria-label')).length > 0, 'the Student view is labelled');
}));

test('Test setup folds away and stays folded; Student view and outline stay usable at laptop and tablet widths', () => withSession(env, { viewport: { width: 1366, height: 768 } }, async ({ page, url }) => {
  await openBuilder(page, url);
  await addQuestion(page, 'mcq');
  await page.locator(tid('q-text')).first().fill('A question');
  const setup = page.locator(tid('builder-setup'));
  const summary = setup.locator('.bld-setup__summary');
  assert.equal(await setup.evaluate((el) => el.open), true, 'setup starts open for a new test');
  const openH = (await box(setup)).height;
  assert.ok(await page.locator(tid('test-code')).isVisible());
  await summary.click();
  assert.equal(await setup.evaluate((el) => el.open), false, 'clicking the summary folds the setup');
  assert.ok((await box(setup)).height < openH / 2, 'a folded setup is much shorter');
  assert.ok((await box(summary)).height >= 44, 'the summary is a 44 px target');
  assert.equal(await page.locator(tid('test-code')).isVisible(), false);
  // The first question is now close to the top.
  const firstQ = await box(page.locator(tid('question-editor')).first());
  assert.ok(firstQ.top < 600, `the first question moves up (${Math.round(firstQ.top)} px)`);
  // keyboard: Enter on the summary unfolds it
  await summary.focus();
  await page.keyboard.press('Enter');
  assert.equal(await setup.evaluate((el) => el.open), true, 'Enter unfolds the setup');

  // Tablet landscape and portrait: no sideways scroll, Student view is still there (below the questions when narrow).
  for (const [width, height] of [[1180, 820], [1024, 768], [820, 1180], [768, 1024]]) {
    await page.setViewportSize({ width, height });
    await nextFrames(page);
    assert.ok(await noHorizontalScroll(page), `${width}: no sideways scroll`);
    assert.ok(await page.locator(tid('builder-live')).count() === 1, `${width}: the Student view exists`);
    const t = await box(page.locator('.bld-titlebar'));
    assert.ok(t.left >= -1 && t.right <= width + 1, `${width}: the title bar fits`);
    const e = await box(page.locator(tid('question-editor')).first());
    assert.ok(e.left >= -1 && e.right <= width + 1, `${width}: the question editor fits`);
  }
}));

test('phone: the sidebar becomes a drawer, the title bar stacks, nothing scrolls sideways', () => withSession(env, { viewport: { width: 390, height: 844 } }, async ({ page, url }) => {
  await unlockAdmin(page, url);
  assert.equal(await page.locator(tid('admin')).getAttribute('data-nav'), 'drawer');
  await page.locator(tid('new-test')).dispatchEvent('click'); // the button sits in a header that is still settling on phones
  await page.locator(tid('builder')).waitFor();
  await page.locator(tid('test-code')).fill('PHONEB');
  await page.locator(tid('test-title')).fill('Phone builder test with a rather long title that has to wrap onto several lines');
  await addQuestion(page, 'mcq');
  assert.ok(await noHorizontalScroll(page), 'no sideways scroll on a phone');
  const t = await box(page.locator('.bld-titlebar'));
  assert.ok(t.left >= -1 && t.right <= 391, 'the title bar fits on a phone');
  const sidebar = page.locator(tid('admin-sidebar'));
  assert.equal(await sidebar.evaluate((el) => el.inert), true, 'the drawer is closed (inert) until opened');
  await page.locator(tid('admin-nav-toggle')).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="admin-sidebar"]')?.inert === false);
  await poll(async () => (await box(sidebar)).right > 100, { message: 'the drawer slides in' });
}));

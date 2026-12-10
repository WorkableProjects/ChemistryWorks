// Style guide (#87): the admin-only page renders every shared component, switches theme and accent, and has no console errors.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, tid, unlockAdmin } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const SECTIONS = ['buttons', 'cards', 'forms', 'choices', 'table', 'overlays', 'colors', 'scale', 'icons'];

test('renders every section and the real components', () => withSession(env, {}, async ({ page, url, errors }) => {
  await page.goto(`${url}/?view=styleguide`);
  await page.locator(tid('styleguide')).waitFor();
  for (const id of SECTIONS) assert.equal(await page.locator(tid(`sg-section-${id}`)).count(), 1, id);
  for (const sel of ['.btn--primary', '.btn--ghost', '.btn--danger', '.card', '.pill', '.seg', '.notice', '.empty-state', '.table', '.input', '.select', '.textarea', '.check', '.switch', '.choice', '.tile', '.slot', '.dialog', '.sheet']) {
    assert.ok(await page.locator(`.sg ${sel}`).count() > 0, `${sel} is shown`);
  }
  assert.ok(await page.locator('.sg-icon').count() > 30, 'the icon set is listed');
  await page.locator(tid('sg-open-dialog')).click();
  await page.locator('.modal-overlay .modal').waitFor();
  assert.deepEqual(errors, []);
}));

test('theme and accent switchers change the page', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(`${url}/?view=styleguide`);
  await page.locator(tid('styleguide')).waitFor();
  await page.locator(tid('sg-theme-dark')).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal(await page.locator(tid('sg-theme-dark')).getAttribute('aria-pressed'), 'true');
  const seen = new Set();
  for (const a of ['navy', 'rose', 'green']) {
    await page.locator(tid(`sg-accent-${a}`)).click();
    await page.waitForFunction((x) => document.documentElement.dataset.accent === x, a);
    await page.waitForTimeout(450);
    seen.add(await page.evaluate(() => getComputedStyle(document.querySelector('.sg .btn--primary')).backgroundColor));
  }
  assert.equal(seen.size, 3, 'each accent paints primary buttons differently');
}));

test('the admin settings tab links to the style guide', () => withSession(env, {}, async ({ page, url }) => {
  await unlockAdmin(page, url);
  await page.locator(tid('tab-settings')).click();
  const link = page.locator(tid('open-styleguide'));
  await link.waitFor();
  assert.match(await link.getAttribute('href'), /view=styleguide/);
}));

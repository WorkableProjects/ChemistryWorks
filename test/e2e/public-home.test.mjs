// 2027 overhaul, plan step 4 (docs/public-site-routes.md): signed-out visitors who open the bare root go to the public site;
// links with parameters, the direct links and signed-in students stay in the app. The public Home greets a signed-in student.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, signIn, tid } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const ON = { config: { PUBLIC_HOME: true } };

test('a signed-out visitor at / lands on the public site', async () => {
  const s = await newSession(env, ON);
  try {
    await s.page.goto(s.url + '/');
    await s.page.waitForURL(/\/site\/$/);
    await s.page.locator('.site-hero h1').waitFor();
    assert.equal(await s.page.locator('.site-hero h1').textContent(), 'Chemistry, worked out.');
  } finally { await s.close(); }
});

test('links with parameters stay in the app: ?code=, ?admin=true, ?signin=1', async () => {
  const s = await newSession(env, ON);
  try {
    for (const q of ['/?code=CHEM101', '/?signin=1']) {
      await s.page.goto(s.url + q);
      await s.page.locator(tid('signin-card')).waitFor();
      assert.ok(!/\/site\//.test(s.page.url()), `${q} stays in the app`);
    }
    await s.page.goto(s.url + '/?admin=true');
    await s.page.waitForTimeout(800);
    assert.ok(!/\/site\//.test(s.page.url()), '?admin=true stays in the app');
  } finally { await s.close(); }
});

test('the public Log in page reaches the app sign-in, and a signed-in student is greeted on the public Home', async () => {
  const s = await newSession(env, ON);
  try {
    await s.page.goto(s.url + '/site/login/');
    await s.page.getByRole('link', { name: /Continue as a student/ }).click();
    await s.page.locator(tid('signin-card')).waitFor();
    await signIn(s.page);
    await s.page.locator(tid('home')).waitFor();
    // signed in: / stays in the app
    await s.page.goto(s.url + '/');
    await s.page.locator(tid('home')).waitFor();
    assert.ok(!/\/site\//.test(s.page.url()));
    // the public Home greets them by first name
    await s.page.goto(s.url + '/site/');
    await s.page.locator('.site-hero h1').waitFor();
    assert.match(await s.page.locator('.site-hero h1').textContent(), /^Good (morning|afternoon|evening), Ada\.$/);
    assert.equal(await s.page.locator('.site-hero__actions .site-btn--ghost [data-label]').textContent(), 'Open ChemWorks');
  } finally { await s.close(); }
});

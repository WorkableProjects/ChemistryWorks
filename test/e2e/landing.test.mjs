import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, signIn, landingReady, tid, waitText, STUDENT } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

test('unauthenticated visitor sees the sign-in card only', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await page.locator(tid('signin-card')).waitFor();
  assert.equal(await page.locator(tid('home')).count(), 0);
  assert.match(await page.locator(tid('signin-card')).textContent(), /Sign in.*Student.*Admin/s);
  // Only two roles: the Admin tab points to the admin panel; the student form is hidden meanwhile.
  assert.equal(await page.locator('.signin-roles [role="tab"]').count(), 2);
  await page.locator(tid('role-admin')).click();
  assert.match(await page.locator(tid('role-go-admin')).getAttribute('href'), /\?admin=true$/);
  assert.equal(await page.locator(tid('demo-name')).isVisible(), false);
  await page.locator(tid('role-student')).click();
  assert.equal(await page.locator(tid('demo-name')).isVisible(), true);
}));

test('demo sign-in rejects a bad email and a missing name', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await landingReady(page);
  await page.locator(tid('demo-name')).fill('Ada');
  await page.locator(tid('demo-email')).fill('ada@localhost');
  await page.locator(tid('demo-signin')).click();
  await waitText(page.locator(tid('signin-error')), /valid email/i);
  assert.equal(await page.locator(tid('home')).count(), 0);

  await page.locator(tid('demo-name')).fill('');
  await page.locator(tid('demo-email')).fill('ada@example.org');
  await page.locator(tid('demo-signin')).click();
  await waitText(page.locator(tid('signin-error')), /name/i);
}));

test('sign in shows the student home and the profile', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await signIn(page);
  await page.locator(tid('home')).waitFor();
  await waitText(page.locator(`${tid('home-header')} h1`), /Ada/);
  await page.locator(tid('profile-link')).click();
  await page.locator(tid('profile')).waitFor();
  const text = await page.locator(tid('profile')).textContent();
  assert.ok(text.includes(STUDENT.name), text);
  assert.ok(text.includes(STUDENT.email), text);
  assert.equal(await page.locator(tid('signin-card')).count(), 0);
}));

test('unknown code shows code-error', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await signIn(page);
  await page.locator(tid('home-code-input')).fill('NOPE99');
  await page.locator(tid('home-code-submit')).click();
  await waitText(page.locator(tid('code-error')), /No test found with code .*NOPE99/);
  assert.equal(await page.locator(tid('runner')).count(), 0);
}));

test('empty code asks for a code', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await signIn(page);
  await page.locator(tid('home-code-input')).fill('   ');
  await page.locator(tid('home-code-submit')).click();
  await waitText(page.locator(tid('code-error')), /Enter the test code/);
}));

test('valid (lower-case) code opens the runner', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await signIn(page);
  await page.locator(tid('home-code-input')).fill('chem101');
  await page.locator(tid('home-code-submit')).click();
  await page.locator(tid('runner')).waitFor();
  await page.locator('[data-testid="question-card"].is-active').first().waitFor();
  await waitText(page.locator(tid('progress-text')), '0 of 7 answered');
}));

test('every bundled test opens from its code', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await signIn(page);
  for (const [code, n] of [['CHEM102', 10], ['CHEM110', 10], ['CHEM201', 10]]) {
    await page.locator(tid('home-code-input')).fill(code);
    await page.locator(tid('home-code-submit')).click();
    await page.locator(tid('runner')).waitFor();
    await waitText(page.locator(tid('progress-text')), `0 of ${n} answered`);
    await page.locator(tid('brand')).click();
    await page.locator(tid('home')).waitFor();
  }
}));

test('?code= link: sign in first, then the runner opens directly', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(`${url}/?code=CHEM101`);
  await page.locator(tid('signin-card')).waitFor();
  const title = await page.locator(`${tid('signin-card')} .card__title`).textContent();
  assert.match(title, /CHEM101/);
  await signIn(page);
  await page.locator(tid('runner')).waitFor();
  assert.equal(await page.locator(tid('home')).count(), 0);
}));

test('sign out returns to the sign-in card', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await signIn(page);
  await page.locator(tid('home')).waitFor();
  await page.locator(tid('profile-link')).click();
  await page.locator(tid('sign-out')).click();
  await page.locator(tid('signin-card')).waitFor();
  assert.equal(await page.locator(tid('home')).count(), 0);
  await page.reload();
  await page.locator(tid('signin-card')).waitFor(); // session really cleared
}));

test('each tab says who should use it', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await page.locator(tid('signin-card')).waitFor();
  assert.match(await page.locator('#signin-pane-student').textContent(), /Students sign in here/);
  await page.locator(tid('role-admin')).click();
  assert.match(await page.locator('#signin-pane-admin').textContent(), /Teachers and tutors sign in here/);
}));

test('the tab used last is remembered', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await page.locator(tid('signin-card')).waitFor();
  assert.equal(await page.locator(tid('role-student')).getAttribute('aria-selected'), 'true');
  await page.locator(tid('role-admin')).click();
  await page.reload();
  await page.locator(tid('signin-card')).waitFor();
  assert.equal(await page.locator(tid('role-admin')).getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator(tid('role-go-admin')).isVisible(), true);
  assert.equal(await page.locator(tid('demo-name')).isVisible(), false);
  await page.locator(tid('role-student')).click();
  await page.reload();
  await page.locator(tid('signin-card')).waitFor();
  assert.equal(await page.locator(tid('role-student')).getAttribute('aria-selected'), 'true');
}));

test('a ?code= link always shows the student form, whatever tab was used last', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(url + '/');
  await page.locator(tid('role-admin')).click();
  await page.goto(`${url}/?code=CHEM101`);
  await page.locator(tid('demo-name')).waitFor();
  assert.equal(await page.locator(tid('demo-name')).isVisible(), true);
}));

const GOOGLE = { GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com', ALLOW_DEMO_SIGNIN: false };
const signedInAs = (page, name, email) => page.addInitScript(([n, e]) => {
  sessionStorage.setItem('cw:user', JSON.stringify({ name: n, email: e, provider: 'google', idToken: 'test-token', idTokenExp: Math.floor(Date.now() / 1000) + 3600 }));
}, [name, email]);
const csData = (role, email) => ({ result: 'success', me: { email, role }, window: { from: '', to: '' }, slots: [], bookings: [], events: [], assignments: [],
  classes: [], people: [{ email, name: 'Tutor', role }], policies: { studentCancel: true, cancelCutoffHours: 12, revealHours: 24, maxPerWindow: 1, atRiskCount: 2, atRiskWindow: 5, reminderHour: 12, atRiskDiscord: false } });

test('a tutor who is not an admin signs in through Admin and lands in Chem Scheduler without admin-only tools', () => withSession(env, { config: GOOGLE }, async (s) => {
  const { page, url } = s;
  await signedInAs(page, 'Tia Tutor', 'tia@example.org');
  s.onGas = (b) => {
    if (b.action === 'whoami') return { result: 'error', error: 'not_admin' };
    if (b.action === 'csWhoami') return { result: 'success', role: 'tutor', email: 'tia@example.org' };
    if (b.action === 'csListAll') return csData('tutor', 'tia@example.org');
    return null;
  };
  await page.goto(`${url}/?admin=true`);
  await page.locator(tid('csa-month')).waitFor();
  assert.equal(await page.locator(tid('admin')).count(), 0, 'not the ChemistryWorks admin panel');
  assert.equal(await page.locator(tid('admin-gate')).count(), 0);
  const body = await page.locator('body').innerText();
  assert.match(body, /tia@example\.org · tutor|tutor/i);
  for (const ownerOnly of ['Policies', 'People', 'Analytics', 'Assignments']) {
    assert.equal(await page.getByRole('button', { name: ownerOnly, exact: true }).count(), 0, `${ownerOnly} is owner-only`);
  }
}));

test('a teacher on the Admins sheet who signs in through Admin gets the admin panel', () => withSession(env, { config: GOOGLE }, async (s) => {
  const { page, url } = s;
  await signedInAs(page, 'Tess Teacher', 'tess@example.org');
  s.onGas = (b) => (b.action === 'whoami' ? { result: 'success', email: 'tess@example.org', role: 'teacher', via: 'sheet' } : null);
  await page.goto(`${url}/?admin=true&app=cw`);
  await page.locator(tid('admin')).waitFor();
  assert.equal(await page.locator(tid('admin-gate')).count(), 0);
}));

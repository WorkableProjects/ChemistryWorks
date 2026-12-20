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

test('the theme picker really changes the colors, and the phone menu covers the page', async () => {
  const s = await newSession(env, ON);
  try {
    const p = s.page;
    await p.setViewportSize({ width: 420, height: 860 });
    await p.goto(s.url + '/site/');
    await p.locator('.site-hero h1').waitFor();
    const bg = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
    // The phone menu used to be only as tall as the 72 px bar (the nav's backdrop-filter), so the page showed through.
    await p.click('.site-nav__menu');
    const box = await p.locator('#site-menu').boundingBox();
    assert.ok(box && box.height > 600, `the open menu fills the screen (height ${box && box.height})`);
    // Light used to set data-theme without changing anything, because the light rules never matched <html>.
    // The switch fades (a View Transition applies the theme a frame later), so wait for it to land.
    const settled = (t) => p.waitForFunction((want) => document.documentElement.dataset.theme === want && !/site-theme-fad/.test(document.documentElement.className), t);
    await p.click('.site-nav [data-theme-pick="dark"]'); await settled('dark');
    const dark = await bg();
    await p.click('.site-nav [data-theme-pick="light"]'); await settled('light');
    assert.notEqual(await bg(), dark, 'Light changes the page background');
    // The tutor-room frame stays navy in light mode, so its periodic-table tiles must stay light on it (they used to vanish).
    const room = await p.evaluate(() => {
      const t = document.querySelector('.room-tiles text');
      return { fill: getComputedStyle(t).fill, frame: getComputedStyle(document.querySelector('.site-expand__frame')).backgroundColor };
    });
    const lum = (c) => { const k = c.startsWith('color(') ? 255 : 1; const [r, g, b] = c.match(/[\d.]+/g).map(Number).map((n) => n * k); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    assert.ok(lum(room.fill) - lum(room.frame) > 60, `room symbols ${room.fill} are readable on the frame ${room.frame}`);
  } finally { await s.close(); }
});

test('switching the theme fades instead of flipping, and reduced motion switches at once', async () => {
  const s = await newSession(env, ON);
  try {
    const p = s.page;
    await p.goto(s.url + '/site/');
    await p.locator('.site-hero h1').waitFor();
    await p.click('.site-nav [data-theme-pick="dark"]');
    await p.waitForFunction(() => !/site-theme-fad/.test(document.documentElement.className));
    await p.click('.site-nav [data-theme-pick="light"]');
    assert.match(await p.evaluate(() => document.documentElement.className), /site-theme-fad(e|ing)/, 'a switch runs the fade');
    await p.waitForFunction(() => !/site-theme-fad/.test(document.documentElement.className));
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.click('.site-nav [data-theme-pick="dark"]');
    assert.doesNotMatch(await p.evaluate(() => document.documentElement.className), /site-theme-fad/, 'no fade with reduced motion');
    assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'dark');
  } finally { await s.close(); }
});

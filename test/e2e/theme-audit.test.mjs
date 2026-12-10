// Theme audit (#64, #87): the main screens, in light and dark, with each of the seven accents. For every combination axe's
// color-contrast rule must pass, and key elements must take their colours from the token set (computed colours equal the
// computed value of a token), so nothing is off-palette.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { startEnv, withSession, startTest, signIn, tid, answerCHEM101, submit, unlockAdmin, nextFrames } from './helpers.mjs';
import { mockScheduler, openApp } from './scheduler-helpers.mjs';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const ACCENTS = ['navy', 'blue', 'violet', 'teal', 'rose', 'orange', 'green'];
const THEMES = ['light', 'dark'];

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

async function contrastFailures(page) {
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: ['color-contrast'], resultTypes: ['violations'] });
    return r.violations.flatMap((v) => v.nodes.slice(0, 4).map((n) => {
      const d = (n.any || []).map((c) => c.data).find((x) => x && x.contrastRatio) || {};
      return `${n.target.join(' ')} [${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}, needs ${d.expectedContrastRatio}]`;
    }));
  });
}

/** Computed colour of `selector`'s `prop` against a probe element painted with the token: both must serialise the same. */
async function offPalette(page, checks) {
  return page.evaluate((list) => {
    const probe = document.createElement('i');
    document.body.appendChild(probe);
    const bad = [];
    for (const { selector, prop, tokens } of list) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const actual = getComputedStyle(el)[prop];
      el.appendChild(probe); // resolve the token where the element is, so scoped overrides (.runner) count
      const ok = tokens.some((t) => { probe.style.color = `var(${t})`; return getComputedStyle(probe).color === actual; });
      probe.remove();
      if (!ok) bad.push(`${selector} ${prop} = ${actual} (not one of ${tokens.join(', ')})`);
    }
    probe.remove();
    return bad;
  }, checks);
}

async function setLook(page, theme, accent) {
  await page.evaluate(async ([t, a]) => {
    const m = await import('/js/lib/theme.js');
    m.setThemePref(t);
    m.setAccent(a);
  }, [theme, accent]);
  await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
  await page.waitForTimeout(800); // theme and accent transitions (400 ms) plus the explorer re-ink
}

const BASE_CHECKS = [{ selector: 'body', prop: 'color', tokens: ['--text', '--ink', '--paper-ink'] }];

/** Visit every theme x accent on the screen already open; `prepare` re-applies per-look state; `checks` are token checks. */
async function audit(page, name, { checks = [], prepare } = {}) {
  const failures = [];
  for (const theme of THEMES) {
    for (const accent of ACCENTS) {
      await setLook(page, theme, accent);
      if (prepare) await prepare();
      const label = `${name} (${theme}, ${accent})`;
      for (const f of await contrastFailures(page)) failures.push(`${label}: contrast ${f}`);
      for (const f of await offPalette(page, [...BASE_CHECKS, ...checks])) failures.push(`${label}: ${f}`);
    }
  }
  assert.deepEqual(failures, [], `\n${failures.join('\n')}`);
}

const PRIMARY_BTN = { selector: '.btn--primary', prop: 'backgroundColor', tokens: ['--primary'] };

test('sign-in card', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(`${url}/`);
  await page.locator(tid('signin-card')).waitFor();
  await audit(page, 'sign-in', { checks: [PRIMARY_BTN] });
}));

test('student home', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(`${url}/`);
  await signIn(page);
  await page.locator(tid('home')).waitFor();
  await audit(page, 'home');
}));

test('test console', () => withSession(env, {}, async (s) => {
  await startTest(s);
  await audit(s.page, 'console', { checks: [{ selector: '.app-header', prop: 'backgroundColor', tokens: ['--header-bg'] }] });
}));

test('results summary and review', () => withSession(env, {}, async (s) => {
  await startTest(s);
  await answerCHEM101(s.page);
  await submit(s.page);
  await audit(s.page, 'results');
}));

test('explorer: periodic table heat maps', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(`${url}/?view=explorer&tab=table`);
  await page.locator(tid('ex-table')).waitFor();
  for (const heat of ['electronegativity', 'radius', 'ionization']) {
    const btn = page.locator(`[data-testid^="ex-heat-"]`).filter({ hasText: /./ });
    const id = await page.evaluate((h) => [...document.querySelectorAll('[data-testid^="ex-heat-"]')].map((b) => b.dataset.testid).find((t) => t.includes(h.slice(0, 5))), heat);
    if (!id) continue;
    await page.locator(tid(id)).click();
    await nextFrames(page);
    await audit(page, `explorer ${heat}`);
    void btn;
  }
}));

test('explorer: molecule viewer', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(`${url}/?view=explorer`);
  await page.locator(tid('explorer')).waitFor();
  await audit(page, 'explorer molecules');
}));

test('admin panel library', () => withSession(env, {}, async ({ page, url }) => {
  await unlockAdmin(page, url);
  await audit(page, 'admin library', { checks: [PRIMARY_BTN] });
}));

test('admin settings and style guide', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(`${url}/?view=styleguide`);
  await page.locator(tid('styleguide')).waitFor();
  await audit(page, 'styleguide', { checks: [PRIMARY_BTN] });
}));

test('Chem Scheduler admin calendar', () => withSession(env, {}, async (s) => {
  mockScheduler(s, { role: 'owner' });
  await openApp(s);
  await audit(s.page, 'scheduler admin');
}));

test('what is new dialog', () => withSession(env, {}, async ({ page, url }) => {
  await page.goto(`${url}/`);
  await page.locator(tid('landing-whatsnew')).click();
  await page.locator('.changelog').waitFor();
  await audit(page, 'whats new');
}));

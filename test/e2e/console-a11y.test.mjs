// Test console and builder accessibility (#68): axe on the console for every question type (light and dark, phone and laptop)
// and on the builder, the question number heading, focus order, the question map as a dialog, the hidden timer still
// announcing 5 and 1 minutes, the matching rows, decorative number tile and ruled lines, 44 px targets and reduced motion.
// Serious and critical axe violations fail the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scan } from './console-axe.mjs';
import { startEnv, newSession, withSession, startTest, tid, activeCard, nextFrames, settled, poll, unlockAdmin, addQuestion, STUDENT } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const fixture = (type) => JSON.parse(fs.readFileSync(new URL(`../fixtures/types/${type}.json`, import.meta.url), 'utf8'));
const TYPES = fs.readdirSync(new URL('../fixtures/types/', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
const opts = (...texts) => texts.map((t, i) => ({ id: String.fromCharCode(97 + i), text: t }));

/** Jump to a question through the question map. */
async function openQuestion(page, id) {
  await page.locator(tid('qnav-btn')).click();
  await page.locator(`${tid('navigator')}.is-open`).waitFor();
  await page.locator(tid(`nav-item-${id}`)).click();
  await page.locator(`${tid('navigator')}.is-open`).waitFor({ state: 'detached' });
  await poll(async () => (await activeCard(page).getAttribute('data-question-id')) === id, { message: `question ${id} is open` });
  await page.locator('[data-testid="question-card"]:not(.is-active)').first().waitFor({ state: 'detached' }).catch(() => {});
}
const instant = (t) => t.split(',').every((x) => parseFloat(x) <= 0.001);

const withTheme = (s, theme) => s.context.addInitScript((t) => { try { localStorage.setItem('cw:theme', JSON.stringify(t)); } catch { /* ignore */ } }, theme);
const CODE = 'CONSOLEA11Y';
// Two sections (first half, second half) so the section header is scanned too; the question order is unchanged.
const allTypesTest = () => ({
  code: CODE, title: 'Every question type', description: '', timeLimitMinutes: null,
  sections: [{ id: 's1', title: 'Part A: Vocabulary', instructions: 'Choose the best answer.' }, { id: 's2', title: 'Part B: Problems', instructions: '' }],
  questions: TYPES.map((t, i) => ({ ...fixture(t).question, id: `all-${t}`, section: i < TYPES.length / 2 ? 's1' : 's2' })),
});

/* ---------------------------------------------------------------- axe: every type on the console */

for (const theme of ['light', 'dark']) {
  for (const width of [360, 1366]) {
    test(`axe on the console: every question type, ${theme}, ${width}px`, { timeout: 300000 }, async () => {
      const s = await newSession(env, { viewport: { width, height: 900 } });
      const problems = [];
      try {
        await s.page.emulateMedia({ reducedMotion: 'reduce' });
        await withTheme(s, theme);
        s.serveTest(CODE, allTypesTest());
        await startTest(s, CODE);
        for (let i = 0; i < TYPES.length; i++) {
          await nextFrames(s.page);
          problems.push(...await scan(s.page, `${theme} ${width}px ${TYPES[i]}`));
          if (i === 0) { // the question map open, once
            await s.page.locator(tid('qnav-btn')).click();
            await s.page.locator(`${tid('navigator')}.is-open`).waitFor();
            await settled(s.page, tid('navigator'));
            problems.push(...await scan(s.page, `${theme} ${width}px question map`));
            await s.page.keyboard.press('Escape');
            await s.page.locator(`${tid('navigator')}.is-open`).waitFor({ state: 'detached' });
          }
          if (i < TYPES.length - 1) await s.page.locator(tid('next-btn')).click();
        }
      } finally { await s.close(); }
      assert.deepEqual(problems, []);
    });
  }
}

/* ---------------------------------------------------------------- axe: the builder */

for (const theme of ['light', 'dark']) {
  test(`axe on the builder: an editor for each question type, ${theme}`, { timeout: 300000 }, async () => {
    const s = await newSession(env, { viewport: { width: 1366, height: 900 } });
    const problems = [];
    try {
      await s.page.emulateMedia({ reducedMotion: 'reduce' });
      await withTheme(s, theme);
      await unlockAdmin(s.page, s.url);
      await s.page.locator(tid('new-test')).click();
      await s.page.locator(tid('test-code')).fill('A11YBUILD');
      await s.page.locator(tid('test-title')).fill('Builder a11y');
      problems.push(...await scan(s.page, `${theme} builder (empty)`));
      for (const type of TYPES) {
        await s.page.locator(tid('add-question')).click();
        const item = s.page.locator(tid(`add-question-${type}`));
        if (!await item.count()) { await s.page.keyboard.press('Escape'); continue; }
        await item.click();
        await s.page.waitForFunction(() => document.activeElement?.dataset?.testid === 'q-text', null, { timeout: 8000 }).catch(() => {});
        await s.page.waitForTimeout(150);
        problems.push(...await scan(s.page, `${theme} builder with ${type}`));
      }
    } finally { await s.close(); }
    assert.deepEqual(problems, []);
  });
}

/* ---------------------------------------------------------------- heading, focus order, decorative parts */

const mix = () => ({
  code: 'CONSOLEMIX', title: 'Console mix', description: '', timeLimitMinutes: null,
  tools: { explorer: false }, // the explorer reference pane (on by default since 8.1) would add its own tab stops before the bottom bar
  questions: [
    { id: 'q1', type: 'mcq', text: 'Pick B', points: 1, options: opts('A', 'B', 'C'), correctAnswer: 'b' },
    { id: 'q2', type: 'mcq', text: 'Pick C', points: 2, options: opts('A', 'B', 'C'), correctAnswer: 'c' },
    { id: 'q3', type: 'formula', text: 'Sulfuric acid', points: 1, correctAnswer: 'H2SO4' },
    { id: 'q4', type: 'matching', text: 'Match', points: 2, left: opts('Na', 'K'), right: opts('Sodium', 'Potassium', 'Lithium'), correctAnswer: { a: 'a', b: 'b' } },
  ],
});

test('the question heading reads "Question 3 of 4", is announced on change, and the number tile is decorative', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CONSOLEMIX', mix());
  await startTest(s, 'CONSOLEMIX');
  await openQuestion(page, 'q3');
  await poll(async () => (await page.locator('[data-testid="question-card"].is-active h2.q-card__num').textContent()).trim() === 'Question 3 of 4', { message: 'heading text' });
  assert.equal(await page.locator('[data-testid="question-card"].is-active').getAttribute('aria-label'), 'Question 3 of 4');
  assert.match(await page.locator('[role="status"].sr-only').first().textContent(), /Question 3 of 4/);
  assert.equal(await activeCard(page).locator('.q-card__badge').getAttribute('aria-hidden'), 'true', 'the number tile is hidden from screen readers');
  // ruled lines are a background image on the prompt, so there is nothing for a screen reader to find
  const lines = await activeCard(page).locator('.q-prompt .q-text').evaluate((el) => ({ bg: getComputedStyle(el).backgroundImage, kids: el.querySelectorAll('[class*="rule"], hr').length }));
  assert.match(lines.bg, /gradient/);
  assert.equal(lines.kids, 0);
}));

test('focus order: prompt heading, then the answer, then Mark for review, then the bottom bar (Back, map, Next, Submit)', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CONSOLEMIX', mix());
  await startTest(s, 'CONSOLEMIX');
  await openQuestion(page, 'q2'); // a plain multiple choice question
  await nextFrames(page);
  await page.evaluate(() => document.querySelector('[data-testid="question-card"].is-active').focus());
  const seen = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    seen.push(await page.evaluate(() => { const a = document.activeElement; return a.dataset.testid || a.className || a.tagName; }));
  }
  const at = (re) => seen.findIndex((x) => re.test(x));
  const order = [/^option-/, /^flag-btn$/, /^qnav-btn$/, /^prev-btn$/, /^next-btn$/, /^submit-btn$/].map(at);
  assert.ok(order.every((n) => n >= 0), `all stops are reachable: ${seen.join(' > ')}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, `order is answer, flag, map, back, next, submit: ${seen.join(' > ')}`);
}));

/* ---------------------------------------------------------------- question map */

test('question map: a dialog that traps focus, closes with Escape, and announces each state (never colour alone)', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CONSOLEMIX', mix());
  await startTest(s, 'CONSOLEMIX');
  await activeCard(page).locator('.opt').first().click(); // q1 answered
  await openQuestion(page, 'q2');
  await activeCard(page).locator(tid('flag-btn')).click(); // q2 flagged
  const qnav = page.locator(tid('qnav-btn'));
  assert.equal(await qnav.getAttribute('aria-expanded'), 'false');
  await qnav.click();
  const map = page.locator(tid('navigator'));
  await page.locator(`${tid('navigator')}.is-open`).waitFor();
  assert.equal(await map.getAttribute('role'), 'dialog');
  assert.equal(await map.getAttribute('aria-modal'), 'true');
  assert.match(await map.evaluate((el) => document.getElementById(el.getAttribute('aria-labelledby')).textContent), /Questions/);
  assert.equal(await qnav.getAttribute('aria-expanded'), 'true');
  await poll(() => page.evaluate(() => document.querySelector('[data-testid="navigator"]').contains(document.activeElement)), { message: 'focus moves into the map' });
  // Tab and Shift+Tab never leave the map
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.querySelector('[data-testid="navigator"]').contains(document.activeElement)), `Tab ${i + 1} stays in the map`);
  }
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Shift+Tab');
    assert.ok(await page.evaluate(() => document.querySelector('[data-testid="navigator"]').contains(document.activeElement)), `Shift+Tab ${i + 1} stays in the map`);
  }
  // states are in the accessible name and in a visible glyph
  assert.equal(await page.locator(tid('nav-item-q1')).getAttribute('aria-label'), 'Question 1: answered');
  assert.equal(await page.locator(tid('nav-item-q2')).getAttribute('aria-label'), 'Question 2: unanswered, flagged');
  assert.equal(await page.locator(tid('nav-item-q2')).getAttribute('aria-current'), 'step');
  const glyph = (id, pseudo) => page.locator(tid(`nav-item-${id}`)).evaluate((el, p) => getComputedStyle(el, p).content, pseudo);
  assert.match(await glyph('q1', '::before'), /✓/, 'answered shows a tick');
  assert.match(await glyph('q2', '::after'), /⚑/, 'flagged shows a flag');
  assert.equal(await page.locator(tid('nav-item-q2')).evaluate((el) => getComputedStyle(el).borderTopStyle), 'dashed', 'flagged also has a dashed edge');
  assert.equal(await page.locator(tid('nav-item-q2')).evaluate((el) => getComputedStyle(el).textDecorationLine), 'underline', 'the current question is underlined');
  // Escape closes it and focus returns to the button that opened it
  await page.keyboard.press('Escape');
  await page.locator(`${tid('navigator')}.is-open`).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'qnav-btn', 'focus returns to the map button');
  assert.equal(await qnav.getAttribute('aria-expanded'), 'false');
  // picking a question closes the map and moves focus to it
  await qnav.click();
  await page.locator(`${tid('navigator')}.is-open`).waitFor();
  await page.locator(tid('nav-item-q4')).click();
  await page.locator(`${tid('navigator')}.is-open`).waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-testid="question-card"].is-active').getAttribute('data-question-id'), 'q4');
}));

/* ---------------------------------------------------------------- hidden timer */

async function timedSession(remainingSec, theme = 'light') {
  const s = await newSession(env, { viewport: { width: 1280, height: 800 } });
  await s.page.clock.install({ time: new Date('2026-12-12T12:00:00Z') });
  await withTheme(s, theme);
  const t = { ...mix(), code: 'TIMEDMIX', timeLimitMinutes: 10 };
  s.serveTest('TIMEDMIX', t);
  await s.context.addInitScript(({ key, remainingSec, total }) => {
    try {
      localStorage.setItem(key, JSON.stringify({
        answers: {}, flagged: [], index: 0, startedAt: Date.now() - (600 - remainingSec) * 1000, mode: 'focus', v: 5, total,
      }));
    } catch { /* ignore pages where localStorage is unavailable */ }
  }, { key: `cw:progress:${STUDENT.email}:TIMEDMIX`, remainingSec, total: t.questions.length });
  await s.page.goto(`${s.url}/`);
  await startTest(s, 'TIMEDMIX');
  await s.page.clock.pauseAt(await s.page.evaluate(() => Date.now() + 1000));
  return s;
}

test('timer Hide: the time is hidden but a screen reader still hears 5 minutes and 1 minute', async () => {
  // Start 60 seconds before 5 minutes, then advance after Hide is in place.
  const s = await timedSession(360);
  try {
    const { page } = s;
    await page.locator(tid('timer-hide')).click();
    assert.equal(await page.locator(tid('timer-hide')).getAttribute('aria-label'), 'Show the time');
    assert.equal(await page.locator(`${tid('timer')} .runner-timer__text`).evaluate((el) => getComputedStyle(el).visibility), 'hidden');
    const announcer = page.locator(tid('timer-announcer'));
    assert.equal(await announcer.evaluate((el) => el.offsetParent !== null || getComputedStyle(el).display !== 'none'), true, 'the announcer is not display:none');
    await page.clock.runFor(61000);
    await poll(async () => /5 minutes remaining/.test(await announcer.textContent()), { timeout: 9000, message: 'hidden timer announces 5 minutes' });
  } finally { await s.close(); }
  // Start 63 seconds before 1 minute, then advance after Hide is in place.
  const s2 = await timedSession(123);
  try {
    const { page } = s2;
    await page.locator(tid('timer-hide')).click();
    await page.clock.runFor(63000);
    await poll(async () => /^1 minute remaining/.test(await page.locator(tid('timer-announcer')).textContent()), { timeout: 9000, message: 'hidden timer announces 1 minute' });
  } finally { await s2.close(); }
  // Cross from 5 to 4 minutes with the timer hidden: no per-minute chatter. (283 s shows as 5 minutes; minutes round up.)
  const s3 = await timedSession(283);
  try {
    const { page } = s3;
    await page.locator(tid('timer-hide')).click();
    const before = await page.locator(tid('timer-announcer')).textContent();
    await page.clock.runFor(43000);
    assert.match(await page.locator(tid('timer')).getAttribute('title'), /^3:\d\d remaining$/, 'the clock crossed 4 minutes while hidden');
    assert.equal((await page.locator(tid('timer-announcer')).textContent()).trim(), before.trim(), 'no minute-by-minute chatter while the time is hidden');
  } finally { await s3.close(); }
  // Cross the same boundary with the timer shown, so 4 minutes is announced.
  const s4 = await timedSession(283);
  try {
    await s4.page.clock.runFor(43000);
    await poll(async () => /4 minutes remaining/.test(await s4.page.locator(tid('timer-announcer')).textContent()), { timeout: 9000, message: 'shown timer announces each minute' });
  } finally { await s4.close(); }
});

/* ---------------------------------------------------------------- matching, touch targets, reduced motion */

test('matching: every radio has a row label, and the arrow keys move within a row', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CONSOLEMIX', mix());
  await startTest(s, 'CONSOLEMIX');
  await openQuestion(page, 'q4');
  const labels = await page.locator('.q-dot__input').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  assert.ok(labels.length === 6 && labels.every((l) => /^\w+ matches \w+$/.test(l)), labels.join(' | '));
  assert.equal(await page.locator('th.q-match__row').count(), 2, 'each row has a row header');
  await page.locator(tid('match-a-a')).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.testid), 'match-a-b');
  assert.equal(await page.locator(tid('match-a-b')).isChecked(), true);
}));

test('touch targets are at least 44 px in the bottom bar and the Reference tab', () => withSession(env, { viewport: { width: 1280, height: 800 } }, async (s) => {
  const { page } = s;
  s.serveTest('CONSOLEREF', { ...mix(), code: 'CONSOLEREF', references: [{ id: 'pt', type: 'periodic-table', title: 'Periodic table' }, { id: 'notes', type: 'text', title: 'Notes', content: 'Some notes.' }] });
  await startTest(s, 'CONSOLEREF');
  await page.locator('[data-testid="reference-pane"]').waitFor();
  const small = await page.evaluate(() => {
    const sels = ['.runner-footer button', '.ref-pane .ref-tab', '.ref-pane__toggle'];
    const out = [];
    for (const sel of sels) for (const b of document.querySelectorAll(sel)) {
      if (b.offsetParent === null) continue;
      const r = b.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) out.push(`${sel} ${b.dataset.testid || b.textContent.trim().slice(0, 12)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  });
  assert.deepEqual(small, []);
}));

test('reduced motion: the question map and the question change do not animate', () => withSession(env, {}, async (s) => {
  const { page } = s;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  s.serveTest('CONSOLEMIX', mix());
  await startTest(s, 'CONSOLEMIX');
  const dur = (sel) => page.locator(sel).first().evaluate((el) => { const c = getComputedStyle(el); return { t: c.transitionDuration, a: c.animationName }; });
  const map = await dur(tid('navigator'));
  assert.ok(instant(map.t), `the map has no transition (${map.t})`);
  const overlay = await dur('.nav-overlay');
  assert.ok(instant(overlay.t), `the backdrop has no transition (${overlay.t})`);
  const card = await dur('[data-testid="question-card"].is-active');
  assert.ok(instant(card.t), `the question card has no transition (${card.t})`);
  await page.locator(tid('next-btn')).click();
  assert.equal(await page.locator('[data-testid="question-card"]').count(), 1, 'the old card is removed at once, no leaving animation');
}));

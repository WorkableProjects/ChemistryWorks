// Comfort options (#94): focus mode, answer eliminator, highlighter that survives a resume, reading options, line reader,
// breaks that stop the clock (backend accommodation), time per question in the submission, explorer tab, axe with the options on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { scan } from './console-axe.mjs';
import { startEnv, newSession, withSession, tid, adhocTest, startTest, submit, poll, activeCard, signInStudentAs, STUDENT } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const QUESTIONS = [
  { id: 'q1', type: 'mcq', text: 'Which is $\\ce{H2O}$? Water is H2O and nothing else.', points: 1, options: [{ id: 'a', text: 'Water' }, { id: 'b', text: 'Salt NaCl' }, { id: 'c', text: 'Gold' }], correctAnswer: 'a', explanation: 'x' },
  { id: 'q2', type: 'truefalse', text: 'Water is wet.', points: 1, correctAnswer: true, explanation: 'Yes.' },
  { id: 'q3', type: 'mcq', text: 'Pick B', points: 1, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correctAnswer: 'b', explanation: 'y' },
];
const make = (code, extra = {}) => adhocTest(code, { questions: QUESTIONS, ...extra });
const openPanel = async (page) => { await page.locator(tid('comfort-btn')).click(); await page.locator(tid('comfort-panel')).waitFor(); };

test('focus mode hides everything but the question and Back / Next, and Shift+F toggles it', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CF1', make('CF1'));
  await startTest(s, 'CF1');
  await openPanel(page);
  await page.locator(tid('comfort-focus')).check();
  await page.locator('.runner--calm').waitFor();
  assert.equal(await page.locator('.runner-top').isHidden(), true, 'header and bars are hidden');
  assert.equal(await page.locator(tid('submit-btn')).isHidden(), true);
  assert.equal(await page.locator(tid('prev-btn')).isVisible(), true);
  assert.equal(await page.locator(tid('next-btn')).isVisible(), true);
  assert.equal(await activeCard(page).locator(tid('flag-btn')).isHidden(), true);
  assert.equal(await page.locator(tid('focus-exit')).isVisible(), true);
  assert.match(await page.locator('[role="status"].sr-only').first().textContent(), /Focus mode on/);
  await page.locator(tid('next-btn')).click();
  assert.equal(await page.locator('[data-testid="question-card"].is-active').getAttribute('data-question-id'), 'q2');
  await page.keyboard.press('Shift+F');
  await page.locator('.runner--calm').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.runner-top').isVisible(), true);
  await page.keyboard.press('Shift+F');
  await page.locator('.runner--calm').waitFor();
  await page.locator(tid('focus-exit')).click();
  await page.locator('.runner--calm').waitFor({ state: 'detached' });
}));

test('focus mode can be turned off for a test', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CF2', make('CF2', { tools: { focus: false, reading: false, explorer: false } }));
  await startTest(s, 'CF2');
  assert.equal(await page.locator(tid('comfort-btn')).isHidden(), true, 'nothing to show when focus and reading are off');
  await page.keyboard.press('Shift+F');
  assert.equal(await page.locator('.runner--calm').count(), 0);
  assert.equal(await page.locator(tid('reference-pane')).count(), 0, 'explorer off: no reference pane');
}));

test('answer eliminator crosses out options (also true/false) and does not count as an answer', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CF3', make('CF3', { tools: { eliminator: true, explorer: false } }));
  await startTest(s, 'CF3');
  const card = activeCard(page);
  assert.equal(await card.locator(tid('mark-highlight')).isHidden(), true, 'highlighter is off, only the eliminator shows');
  await card.locator(tid('mark-strike-mode')).click();
  await card.locator(tid('option-b')).click();
  await card.locator(tid('option-c')).click();
  assert.match(await card.locator(tid('option-b')).getAttribute('class'), /is-struck/);
  assert.equal(await card.locator('.opt[aria-checked="true"]').count(), 0, 'crossing out does not choose an option');
  assert.equal(await page.locator(tid('progress-text')).textContent(), '0 of 3 answered');
  await card.locator(tid('mark-strike-mode')).click();
  await card.locator(tid('option-a')).click();
  assert.equal(await page.locator(tid('progress-text')).textContent(), '1 of 3 answered');
  await page.locator(tid('next-btn')).click();
  const tf = activeCard(page);
  await tf.locator(tid('mark-strike-mode')).click();
  await tf.locator(tid('tf-false')).click();
  assert.match(await tf.locator(tid('tf-false')).getAttribute('class'), /is-struck/);
  assert.equal(await page.locator(tid('progress-text')).textContent(), '1 of 3 answered');
  await submit(page);
  const sub = s.gas.find((b) => b.submission_id);
  assert.equal(sub.responses.find((r) => r.questionId === 'q1').givenAnswer, 'a', 'struck options are not part of the answer');
}));

test('a highlight stays after leaving and resuming the test', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CF4', make('CF4', { tools: { highlighter: true, explorer: false } }));
  await startTest(s, 'CF4');
  await page.evaluate(() => {
    const t = document.querySelector('.q-card.is-active .q-text');
    const w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
    let n; while ((n = w.nextNode())) if (n.textContent.includes('nothing else')) break;
    const r = document.createRange(); const i = n.textContent.indexOf('nothing else');
    r.setStart(n, i); r.setEnd(n, i + 'nothing else'.length);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  });
  await activeCard(page).locator(tid('mark-highlight')).click();
  assert.equal(await activeCard(page).locator('mark.tool-mark').first().textContent(), 'nothing else');
  await poll(() => page.evaluate(() => Object.keys(JSON.parse(Object.entries(localStorage).find(([k]) => k.includes('progress:'))?.[1] || '{}')).length > 0));
  await new Promise((r) => setTimeout(r, 700)); // autosave is debounced
  await page.goto(`${s.url}/`); // back to the landing page, same student, same test: resumes
  await page.locator(tid('home-code-input')).fill('CF4');
  await page.locator(tid('home-code-submit')).click();
  await page.locator(tid('runner')).waitFor();
  await activeCard(page).locator('mark.tool-mark').first().waitFor();
  assert.equal((await activeCard(page).locator('mark.tool-mark').allTextContents()).join(''), 'nothing else');
  await activeCard(page).locator(tid('mark-clear-highlights')).click();
  assert.equal(await activeCard(page).locator('mark.tool-mark').count(), 0);
}));

test('letter and line spacing, formula size and paper change the page and are remembered', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CF5', make('CF5', { tools: { explorer: false } }));
  await startTest(s, 'CF5');
  const q = '.q-card.is-active .q-text';
  const before = await page.locator(q).evaluate((el) => ({ ls: getComputedStyle(el).letterSpacing, lh: parseFloat(getComputedStyle(el).lineHeight) }));
  await openPanel(page);
  await page.locator(tid('comfort-letter')).fill('4');
  await page.locator(tid('comfort-line')).fill('3');
  await page.locator(tid('comfort-formula')).selectOption('1.5');
  await page.locator(tid('comfort-paper')).check();
  const after = await page.locator(q).evaluate((el) => ({ ls: parseFloat(getComputedStyle(el).letterSpacing), lh: parseFloat(getComputedStyle(el).lineHeight) }));
  assert.ok(after.ls > 0, `letter spacing applied (${before.ls} -> ${after.ls})`);
  assert.ok(after.lh > before.lh, 'line height grew');
  const vars = await page.locator(tid('runner')).evaluate((el) => ({ f: el.style.getPropertyValue('--cw-formula'), paper: el.classList.contains('runner--contrast') }));
  assert.deepEqual(vars, { f: '1.5', paper: true });
  // KaTeX itself is blocked in the test browser, so measure a stand-in element with its class.
  const sizes = await page.locator(q).evaluate((el) => {
    const k = document.createElement('span'); k.className = 'katex'; k.textContent = 'x'; el.appendChild(k);
    const r = { kx: parseFloat(getComputedStyle(k).fontSize), base: parseFloat(getComputedStyle(el).fontSize) };
    k.remove(); return r;
  });
  assert.ok(sizes.kx > sizes.base * 1.21 * 1.4, `formulas are drawn larger (${sizes.kx} vs ${sizes.base})`);
  // The settings follow the student: stored on the device, and sent to the profile for a signed-in student.
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('cw:comfort') || localStorage.getItem('comfort') || 'null'));
  assert.equal(stored.letterSpacing, 4);
  assert.equal(stored.paperContrast, true);
}));

test('line reader: shows a window, moves with the arrow keys', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CF6', make('CF6', { tools: { explorer: false } }));
  await startTest(s, 'CF6');
  await openPanel(page);
  await page.locator(tid('comfort-ruler')).check();
  const handle = page.locator(tid('line-reader'));
  await handle.waitFor();
  const y0 = Number(await handle.getAttribute('aria-valuenow'));
  await handle.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  assert.ok(Number(await handle.getAttribute('aria-valuenow')) > y0, 'moved down with the keyboard');
  await page.keyboard.press('Home');
  assert.equal(await handle.getAttribute('aria-valuenow'), '0');
  await page.locator(tid('comfort-ruler')).uncheck();
  await handle.waitFor({ state: 'detached' });
}));

test('with the breaks accommodation a break stops the clock and hides the question; the submission counts it', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.onGas = (b) => (b.action === 'getComfortAccommodation' ? { result: 'success', comfort: { breaks: true, breakLimit: 1, breakMinutes: 2 } } : null);
  await signInStudentAs(s, STUDENT);
  s.serveTest('CF7', make('CF7', { tools: { explorer: false } }));
  await page.goto(`${s.url}/`);
  await page.locator(tid('home-code-input')).fill('CF7');
  await page.locator(tid('home-code-submit')).click();
  await page.locator(tid('runner')).waitFor();
  await page.locator(tid('break-btn')).waitFor({ state: 'visible' });
  assert.match(await page.locator(tid('break-btn')).getAttribute('aria-label'), /1 break left/);
  const clock = () => page.locator(tid('timer')).textContent();
  await page.waitForTimeout(1200);
  await page.locator(tid('break-btn')).click();
  const overlay = page.locator(tid('break-overlay'));
  await overlay.waitFor();
  assert.equal(await page.locator(tid('runner')).evaluate((el) => el.inert), true, 'the question is hidden and inert');
  const frozen = await clock();
  await page.waitForTimeout(2500);
  assert.equal(await clock(), frozen, 'the clock does not move during a break');
  await page.locator(tid('break-resume')).click();
  await overlay.waitFor({ state: 'detached' });
  assert.equal(await page.locator(tid('break-btn')).isDisabled(), true, 'the limit of one break is used');
  assert.equal(await page.locator(tid('break-btn')).getAttribute('aria-label'), 'No breaks left');
  await page.waitForTimeout(1200);
  const secs = (t) => { const [m, x] = t.replace(/[^\d:]/g, '').split(':').map(Number); return m * 60 + x; };
  assert.ok(secs(await clock()) - secs(frozen) <= 2, 'the break time was not added to the clock');
  await submit(page);
  const sub = s.gas.find((b) => b.submission_id);
  assert.equal(sub.flags.breaks_taken, 1);
  assert.ok(sub.flags.break_seconds >= 2);
  assert.ok(sub.duration_seconds < 2 + 3 + sub.flags.break_seconds, 'time spent on the break is not part of the duration');
}));

test('the submission records active time per question', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CF8', make('CF8', { tools: { explorer: false } }));
  await startTest(s, 'CF8');
  await page.waitForTimeout(1500);
  await page.locator(tid('next-btn')).click();
  await page.waitForTimeout(600);
  await page.locator(tid('next-btn')).click();
  await submit(page);
  const sub = s.gas.find((b) => b.submission_id);
  const t = Object.fromEntries(sub.responses.map((r) => [r.questionId, r.timeSeconds]));
  assert.ok(t.q1 >= 1.3, `q1 time ${t.q1}`);
  assert.ok(t.q2 >= 0.4 && t.q2 < 3, `q2 time ${t.q2}`);
  assert.equal(typeof t.q3, 'number', 'the last question is counted when submitting');
}));

test('the explorer is a reference tab when the test turns it on (off by default)', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('CF9', make('CF9', { tools: { explorer: true } }));
  await startTest(s, 'CF9');
  await page.locator(tid('ref-panel-tool-explorer')).waitFor({ state: 'attached' });
  await page.locator(tid('ref-explorer')).waitFor({ state: 'attached' });
}));

test('axe passes with the comfort options on', async () => {
  const s = await newSession(env); // not withSession: axe fetches stylesheets, which the CSP logs as console errors
  const { page } = s;
  try {
    s.serveTest('CF10', make('CF10', { tools: { highlighter: true, eliminator: true, readAloud: true, breaks: true } }));
    await startTest(s, 'CF10');
    await openPanel(page);
    for (const id of ['comfort-dyslexia', 'comfort-ruler', 'comfort-paper']) await page.locator(tid(id)).check();
    await page.locator(tid('comfort-letter')).fill('3');
    await page.locator(tid('comfort-formula')).selectOption('1.25');
    assert.deepEqual(await scan(page, 'panel open, reading options on'), []);
    await page.locator(tid('comfort-focus')).check();
    await page.locator(tid('comfort-close')).click();
    assert.deepEqual(await scan(page, 'focus mode on'), []);
    await page.locator(tid('focus-exit')).click();
    await page.locator(tid('break-btn')).click();
    await page.locator(tid('break-overlay')).waitFor();
    assert.deepEqual(await scan(page, 'break overlay'), []);
  } finally { await s.close().catch(() => {}); }
});

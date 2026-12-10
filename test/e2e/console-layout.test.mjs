// Test console layout (#60): one test with a question of every type (test/fixtures/types) is walked at phone, tablet and
// laptop sizes in light and dark. The page never scrolls sideways, nothing in the card leaves the screen unless it sits
// inside its own scroller, the bottom bar stays on one row, and the question map never covers the bar (so Submit stays
// reachable). Plus: the matching grid becomes one dropdown per row on phones, and hotspot pins stay on the picture
// after rotating the device.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { startEnv, newSession, withSession, startTest, tid, activeCard, nextFrames, settled, poll, noHorizontalScroll, STUDENT } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const fixture = (type) => JSON.parse(readFileSync(new URL(`../fixtures/types/${type}.json`, import.meta.url), 'utf8'));
const TYPES = readdirSync(new URL('../fixtures/types/', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
const CODE = 'CONSOLEALL';
const allTypesTest = () => ({
  code: CODE, title: 'Every question type', description: '', timeLimitMinutes: null,
  sections: [{ id: 's1', title: 'Part A: Vocabulary', instructions: 'Choose the best answer.' }, { id: 's2', title: 'Part B: Problems', instructions: '' }],
  questions: TYPES.map((t, i) => ({ ...fixture(t).question, id: `all-${t}`, section: i < TYPES.length / 2 ? 's1' : 's2' })),
});

const VIEWPORTS = [
  { name: '360 phone', width: 360, height: 780 },
  { name: '390 phone', width: 390, height: 844 },
  { name: '768 tablet portrait', width: 768, height: 1024 },
  { name: '1024 tablet landscape', width: 1024, height: 768 },
  { name: '1366 laptop', width: 1366, height: 768 },
];

/** Problems on the page as it is: sideways scroll, elements outside the screen that are not inside a scroller, a wrapped bottom bar. */
async function problemsNow(page, label) {
  return page.evaluate((label) => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw) {
      const who = [...document.body.querySelectorAll('*')].filter((e) => !e.closest('svg') && e.getBoundingClientRect().right > vw + 1 && e.getBoundingClientRect().width > 0)
        .slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 30)}`);
      out.push(`${label}: the page scrolls sideways (${document.documentElement.scrollWidth} > ${vw}) ${who.join(' ')}`);
    }
    const card = document.querySelector('[data-testid="question-card"].is-active');
    const scrolls = (el) => { const o = getComputedStyle(el); return /(auto|scroll|hidden|clip)/.test(o.overflowX); };
    const bad = [];
    for (const el of card ? card.querySelectorAll('*') : []) {
      if (el.closest('svg, [hidden]')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !(r.right > vw + 1 || r.left < -1)) continue;
      let clipped = false;
      for (let p = el.parentElement; p && p !== card; p = p.parentElement) {
        if (scrolls(p)) { const pr = p.getBoundingClientRect(); if (pr.right <= vw + 1 && pr.left >= -1) { clipped = true; break; } }
      }
      if (!clipped) bad.push(String(el.className || el.tagName).slice(0, 40));
    }
    if (bad.length) out.push(`${label}: outside the screen: ${bad.slice(0, 4).join(', ')}`);
    const footer = document.querySelector('.runner-footer');
    const buttons = [...footer.querySelectorAll('button')].filter((b) => b.offsetParent !== null);
    const mid = buttons.map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; });
    if (mid.length && Math.max(...mid) - Math.min(...mid) > 6) out.push(`${label}: the bottom bar wraps onto two rows`);
    if (buttons.some((b) => b.getBoundingClientRect().right > vw + 1)) out.push(`${label}: a bottom bar button is off screen`);
    for (const b of buttons) { const r = b.getBoundingClientRect(); if (r.height < 43.5 || r.width < 43.5) out.push(`${label}: bottom bar target ${b.dataset.testid || b.className} is ${Math.round(r.width)}x${Math.round(r.height)}`); }
    return out;
  }, label);
}

for (const theme of ['light', 'dark']) {
  test(`every question type fits every width, ${theme}`, { timeout: 420000 }, async () => {
    const s = await newSession(env, { viewport: { width: 1366, height: 768 } });
    const problems = [];
    try {
      await s.page.emulateMedia({ reducedMotion: 'reduce' });
      await s.context.addInitScript((t) => { try { localStorage.setItem('cw:theme', JSON.stringify(t)); } catch { /* ignore */ } }, theme);
      s.serveTest(CODE, allTypesTest());
      await startTest(s, CODE);
      const { page } = s;
      assert.equal(await page.locator('[data-testid^="nav-item-"]').count(), TYPES.length, 'the test holds one question per type');
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        // back to the first question, then walk forward through all of them
        await page.locator(tid('qnav-btn')).click();
        await page.locator(`${tid('navigator')}.is-open`).waitFor();
        await settled(page, tid('navigator'));
        const map = await page.evaluate(() => {
          const m = document.querySelector('[data-testid="navigator"]').getBoundingClientRect();
          const f = document.querySelector('.runner-footer').getBoundingClientRect();
          const sub = document.querySelector('[data-testid="submit-btn"]');
          const sr = sub.getBoundingClientRect();
          const top = sr.width ? document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2) : sub;
          return { gap: f.top - m.bottom, left: m.left, right: m.right, vw: innerWidth, submitReachable: sub.contains(top) };
        });
        if (map.gap < -1) problems.push(`${theme} ${vp.name}: the question map overlaps the bottom bar by ${-map.gap}px`);
        if (map.left < -1 || map.right > map.vw + 1) problems.push(`${theme} ${vp.name}: the question map leaves the screen`);
        if (!map.submitReachable) problems.push(`${theme} ${vp.name}: the question map covers Submit`);
        await page.locator('[data-testid="nav-item-all-' + TYPES[0] + '"]').click();
        await page.locator(`${tid('navigator')}.is-open`).waitFor({ state: 'detached' });
        for (let i = 0; i < TYPES.length; i++) {
          await activeCard(page).locator('.q-text').first().waitFor().catch(() => {});
          await nextFrames(page);
          problems.push(...await problemsNow(page, `${theme} ${vp.name} ${TYPES[i]}`));
          if (i < TYPES.length - 1) await page.locator(tid('next-btn')).click();
        }
      }
    } finally { await s.close(); }
    assert.deepEqual(problems, []);
  });
}

test('matching: a grid from 600 px up, one dropdown per row on phones, both keep the answer', () => withSession(env, { viewport: { width: 1024, height: 768 } }, async (s) => {
  const { page } = s;
  const q = { id: 'm1', type: 'matching', text: 'Match each symbol to its element name.', points: 3, partialCredit: true,
    left: ['Na', 'K', 'Li'].map((text, i) => ({ id: `l${i}`, text })),
    right: ['Sodium', 'Potassium', 'Lithium', 'Lead', 'Iron', 'Zinc', 'Calcium'].map((text, i) => ({ id: `r${i}`, text })),
    correctAnswer: { l0: 'r0', l1: 'r1', l2: 'r2' } };
  s.serveTest('MATCHWIDE', { code: 'MATCHWIDE', title: 'Matching', description: '', timeLimitMinutes: null, questions: [q] });
  await startTest(s, 'MATCHWIDE');
  // wide: the grid is shown, the list is not
  assert.equal(await page.locator('.q-match').isVisible(), true);
  assert.equal(await page.locator(tid('match-list')).isVisible(), false);
  await page.locator(tid('match-l1-r1')).check({ force: true });
  // columns share one width
  const widths = await page.locator('.q-match__col').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  assert.ok(Math.max(...widths) - Math.min(...widths) <= 1, `equal column widths ${widths}`);
  // phone: one dropdown per row, keeps the answer, the page does not scroll sideways
  await page.setViewportSize({ width: 360, height: 780 });
  await nextFrames(page);
  assert.equal(await page.locator('.q-match').isVisible(), false);
  assert.equal(await page.locator(tid('match-list')).isVisible(), true);
  assert.equal(await page.locator(tid('match-select-l1')).inputValue(), 'r1', 'the dropdown shows the grid answer');
  await page.locator(tid('match-select-l0')).selectOption('r3');
  await page.locator(tid('match-select-l1')).selectOption('');
  assert.ok(await noHorizontalScroll(page));
  for (const l of ['l0', 'l1', 'l2']) {
    const label = await page.locator(`label[for="${await page.locator(tid(`match-select-${l}`)).getAttribute('id')}"]`).textContent();
    assert.ok(label.trim().length > 0, `row ${l} has a visible label`);
  }
  // back to wide: the grid shows the phone answer
  await page.setViewportSize({ width: 1024, height: 768 });
  await nextFrames(page);
  assert.equal(await page.locator(tid('match-l0-r3')).isChecked(), true);
  assert.equal(await page.locator(tid('match-l1-r1')).isChecked(), false);
  // a table wider than its box scrolls inside the table, not the page (600-700 px)
  await page.setViewportSize({ width: 620, height: 780 });
  await nextFrames(page);
  assert.ok(await noHorizontalScroll(page), 'no page scroll at 620');
  const inner = await page.locator('.q-match').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, ox: getComputedStyle(el).overflowX }));
  assert.ok(inner.sw > inner.cw && inner.ox === 'auto', `the table scrolls inside its box (${inner.sw} > ${inner.cw})`);
}));

test('hotspot: pins stay on the picture after rotating the phone, in the page and in the zoom', () => withSession(env, { viewport: { width: 390, height: 844 } }, async (s) => {
  const { page } = s;
  const fx = fixture('hotspot');
  const code = 'ROTATEHOT';
  s.serveTest(code, { code, title: 'Rotate', description: '', timeLimitMinutes: null, questions: [fx.question] });
  await startTest(s, code);
  await page.evaluate(([key, value]) => localStorage.setItem(`cw:${key}`, JSON.stringify(value)), [
    `progress:${STUDENT.email}:${code}`,
    { answers: { [fx.question.id]: fx.correct }, flagged: [], index: 0, startedAt: Date.now(), mode: 'focus', v: 5, total: 1 },
  ]);
  await page.goto(`${s.url}/?code=${code}`);
  await page.locator(tid('runner')).waitFor();
  const img = activeCard(page).locator('.q-hot__frame img');
  await img.waitFor();
  await img.evaluate((i) => i.decode().catch(() => {}));
  const off = async (scope) => scope.evaluate((root) => {
    const im = root.querySelector('img').getBoundingClientRect();
    return [...root.querySelectorAll('.q-hot__pin:not([hidden])')].map((p) => {
      const r = p.getBoundingClientRect();
      return { x: (r.left + r.width / 2 - im.left) / im.width, y: (r.top + r.height / 2 - im.top) / im.height };
    });
  });
  const expected = fx.correct;
  const check = async (scope, where) => {
    const pins = await off(scope);
    assert.equal(pins.length, fx.question.labels.length, `${where}: every label is placed`);
    fx.question.labels.forEach((l, i) => {
      const p = expected[l.id];
      assert.ok(Math.abs(pins[i].x - p.x) < 0.02 && Math.abs(pins[i].y - p.y) < 0.02, `${where}: pin ${i + 1} is at ${pins[i].x.toFixed(3)},${pins[i].y.toFixed(3)}, wanted ${p.x},${p.y}`);
    });
  };
  const stage = activeCard(page).locator('.q-hot__frame');
  await check(stage, 'portrait page');
  await page.setViewportSize({ width: 844, height: 390 });
  await nextFrames(page);
  await check(stage, 'landscape page');
  await page.setViewportSize({ width: 390, height: 844 });
  await nextFrames(page);
  // tap the picture: the zoom opens; pins line up there before and after rotating
  await img.click();
  const zoom = page.locator(tid('hotspot-zoom'));
  await zoom.waitFor();
  const zframe = zoom.locator('.q-hot__stage--zoom .q-hot__frame');
  await zframe.locator('img').evaluate((i) => i.decode().catch(() => {}));
  await check(zframe, 'portrait zoom');
  await page.setViewportSize({ width: 600, height: 340 });
  await nextFrames(page);
  await check(zframe, 'landscape zoom');
  assert.ok(await noHorizontalScroll(page), 'no sideways scroll with the zoom open');
  await poll(async () => (await page.locator(tid('hotspot-zoom-done')).boundingBox()) !== null);
}));

test('the Reference tab never covers the answer, on tablets in both directions or on a laptop', () => withSession(env, { viewport: { width: 1024, height: 768 } }, async (s) => {
  const { page } = s;
  s.serveTest('REFLAYOUT', {
    code: 'REFLAYOUT', title: 'Reference layout', description: '', timeLimitMinutes: null,
    references: [{ id: 'pt', type: 'periodic-table', title: 'Periodic table' }, { id: 'n', type: 'text', title: 'Notes', content: 'Some notes.' }],
    questions: [{ id: 'q1', type: 'mcq', text: 'Pick B', points: 1, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correctAnswer: 'b' }],
  });
  await startTest(s, 'REFLAYOUT');
  await page.locator(tid('reference-pane')).waitFor();
  for (const [width, height] of [[1024, 768], [768, 1024], [1366, 768], [1180, 820], [820, 1180]]) {
    await page.setViewportSize({ width, height });
    await nextFrames(page);
    const r = await page.evaluate(() => {
      const box = (sel) => document.querySelector(sel).getBoundingClientRect();
      const pane = box('[data-testid="reference-pane"]');
      const ans = box('.q-split__answer');
      return Math.min(pane.right, ans.right) > Math.max(pane.left, ans.left) + 1 && Math.min(pane.bottom, ans.bottom) > Math.max(pane.top, ans.top) + 1;
    });
    assert.equal(r, false, `${width}x${height}: the Reference pane overlaps the answer`);
    assert.ok(await noHorizontalScroll(page), `${width}x${height}: no sideways scroll`);
  }
}));

/* ---------------------------------------------------------------- 8.1: the console's own layout (#61) */

const mcqOptions = (n) => Array.from({ length: n }, (_, i) => ({ id: `o${i}`, text: `Option ${String.fromCharCode(65 + i)} is one reasonable answer` }));
const longMcq = (id, n = 8) => ({ id, type: 'mcq', text: 'Which statement about the periodic table is correct? '.repeat(4), points: 1, options: mcqOptions(n), correctAnswer: 'o1' });
const boxOf = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; });
const centreOf = (b) => b.left + b.width / 2;

test('split screen: two columns from 880 px up, stacked below; prompt and answer are each at least 40% wide', () => withSession(env, { viewport: { width: 1366, height: 768 } }, async (s) => {
  const { page } = s;
  s.serveTest('SPLITLAY', { code: 'SPLITLAY', title: 'Split', description: '', timeLimitMinutes: null, tools: { explorer: false }, questions: [longMcq('q1', 4)] });
  await startTest(s, 'SPLITLAY');
  const prompt = page.locator('.q-split__prompt');
  const answer = page.locator('.q-split__answer');
  // The split follows the width of the card (container query at 880 px), which is the screen width here.
  for (const width of [1920, 1366, 1100, 1024, 900]) {
    await page.setViewportSize({ width, height: 800 });
    await nextFrames(page);
    const [p, a, card] = await Promise.all([boxOf(prompt), boxOf(answer), boxOf(activeCard(page))]);
    assert.ok(a.left >= p.right - 1, `${width}: the answer sits to the right of the prompt`);
    assert.ok(Math.abs(a.top - p.top) <= 1, `${width}: both panels start on the same row`);
    assert.ok(p.width >= card.width * 0.4, `${width}: prompt is ${Math.round(p.width / card.width * 100)}% of the card, wanted 40% or more`);
    assert.ok(a.width >= card.width * 0.4, `${width}: answer is ${Math.round(a.width / card.width * 100)}% of the card, wanted 40% or more`);
    assert.ok(Math.abs(p.width + a.width - card.width) <= 2, `${width}: the two panels fill the card`);
  }
  for (const width of [820, 768, 600, 390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await nextFrames(page);
    const [p, a] = await Promise.all([boxOf(prompt), boxOf(answer)]);
    assert.ok(a.top >= p.bottom - 1, `${width}: the answer sits under the prompt`);
    assert.ok(Math.abs(a.left - p.left) <= 1 && Math.abs(a.width - p.width) <= 1, `${width}: stacked panels share the full width`);
    assert.ok(await noHorizontalScroll(page), `${width}: no sideways scroll`);
  }
}));

test('bottom bar: fixed to the bottom, never hides the last answer; the question map opens and closes', () => withSession(env, { viewport: { width: 1280, height: 520 } }, async (s) => {
  const { page } = s;
  s.serveTest('BARLAY', { code: 'BARLAY', title: 'Bar', description: '', timeLimitMinutes: null, tools: { explorer: false }, questions: [longMcq('q1', 10), longMcq('q2', 3)] });
  await startTest(s, 'BARLAY');
  const footer = page.locator('.runner-footer');
  for (const [width, height] of [[1280, 520], [768, 700], [390, 640]]) {
    await page.setViewportSize({ width, height });
    await nextFrames(page);
    assert.equal(await footer.evaluate((el) => getComputedStyle(el).position), 'sticky', `${width}: the bar is pinned`);
    // With the page at the top, then scrolled to the very end, the bar still touches the bottom of the screen.
    for (const where of ['top', 'end']) {
      await page.evaluate((w) => window.scrollTo({ top: w === 'end' ? document.documentElement.scrollHeight : 0, behavior: 'instant' }), where);
      // the page finishes settling (fonts, entrance transitions) a moment after the resize
      await poll(async () => Math.abs((await boxOf(footer)).bottom - height) <= 1.5, { timeout: 4000, message: `${width} (${where}): the bar reaches the bottom of the screen` });
      const f = await boxOf(footer);
      assert.ok(f.right <= width + 1 && f.left >= -1, `${width}: the bar stays on screen`);
    }
    // At the end of the page the last option is fully above the bar.
    const last = activeCard(page).locator('[data-testid^="option-"]').last();
    await last.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await page.waitForTimeout(600);
    const [l, f] = await Promise.all([boxOf(last), boxOf(footer)]);
    assert.ok(l.bottom <= f.top + 1, `${width}: the last option (bottom ${Math.round(l.bottom)}) is not under the bar (top ${Math.round(f.top)})`);
    assert.ok(await last.isVisible());
  }
  // The question map opens, shows every question, and closes with the same button and with Escape.
  await page.setViewportSize({ width: 1280, height: 800 });
  const qnav = page.locator(tid('qnav-btn'));
  await qnav.click();
  const map = page.locator(`${tid('navigator')}.is-open`);
  await map.waitFor();
  assert.equal(await page.locator('[data-testid^="nav-item-"]').count(), 2);
  await qnav.click();
  await map.waitFor({ state: 'detached' });
  await qnav.click();
  await map.waitFor();
  await page.keyboard.press('Escape');
  await map.waitFor({ state: 'detached' });
  await qnav.click();
  await map.waitFor();
  await page.locator('[data-testid="nav-item-q2"]').click();
  await map.waitFor({ state: 'detached' });
  assert.equal(await activeCard(page).getAttribute('data-question-id'), 'q2', 'picking a question in the map goes there');
}));

test('timer: centred in the header on wide screens, joins the header controls below 1200 px, and Hide hides only the time', () => withSession(env, { viewport: { width: 1366, height: 768 } }, async (s) => {
  const { page } = s;
  s.serveTest('CLOCKLAY', { code: 'CLOCKLAY', title: 'Clock', description: '', timeLimitMinutes: 30, tools: { explorer: false }, questions: [longMcq('q1', 3)] });
  await startTest(s, 'CLOCKLAY');
  const clock = page.locator('.runner-clock');
  const timerText = page.locator(`${tid('timer')} .runner-timer__text`);
  for (const width of [1920, 1366, 1280, 1200]) {
    await page.setViewportSize({ width, height: 768 });
    await nextFrames(page);
    const c = await boxOf(clock);
    assert.ok(Math.abs(centreOf(c) - width / 2) <= 2, `${width}: the clock is centred (centre ${Math.round(centreOf(c))}, screen centre ${width / 2})`);
  }
  for (const width of [1100, 768, 390]) {
    await page.setViewportSize({ width, height: 768 });
    await nextFrames(page);
    const c = await boxOf(clock);
    assert.ok(c.left >= -1 && c.right <= width + 1, `${width}: the clock is on screen`);
    assert.equal(await clock.evaluate((el) => getComputedStyle(el).position), 'static', `${width}: the clock flows with the header controls`);
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await nextFrames(page);
  const hide = page.locator(tid('timer-hide'));
  const before = await boxOf(clock);
  assert.equal(await timerText.evaluate((el) => getComputedStyle(el).visibility), 'visible');
  await hide.click();
  assert.equal(await timerText.evaluate((el) => getComputedStyle(el).visibility), 'hidden', 'Hide conceals the time');
  assert.equal(await hide.getAttribute('aria-label'), 'Show the time');
  assert.ok(await hide.isVisible(), 'the button to show it again stays');
  const after = await boxOf(clock);
  assert.ok(Math.abs(centreOf(after) - 1366 / 2) <= 2, 'the clock stays centred when the time is hidden');
  assert.ok(after.height === before.height, 'the header does not change height');
  await hide.click();
  assert.equal(await timerText.evaluate((el) => getComputedStyle(el).visibility), 'visible', 'Show brings the time back');
}));

test('multipart numbering: parts read 3A, 3B, 3C for students, in the preview and in the outline', () => withSession(env, { viewport: { width: 1366, height: 800 } }, async (s) => {
  const { page } = s;
  const mp = fixture('multipart').question;
  const nParts = mp.parts.length;
  assert.ok(nParts >= 2, 'the fixture has several parts');
  const letters = Array.from({ length: nParts }, (_, k) => String.fromCharCode(65 + k));
  const test3 = { code: 'MPNUM', title: 'Multipart numbering', description: '', timeLimitMinutes: null, tools: { explorer: false },
    questions: [longMcq('q1', 2), longMcq('q2', 2), { ...mp, id: 'q3' }] };
  s.serveTest('MPNUM', test3);
  await startTest(s, 'MPNUM');
  await page.locator(tid('qnav-btn')).click();
  await page.locator('[data-testid="nav-item-q3"]').click();
  await activeCard(page).waitFor();
  assert.equal(await activeCard(page).getAttribute('data-question-id'), 'q3');
  const labels = await activeCard(page).locator('.mp-part__label').allTextContents();
  assert.deepEqual(labels.map((t) => t.trim()), letters.map((l) => `3${l}`), 'student labels');
  assert.ok(!labels.some((t) => /\(/.test(t)), 'no (a), (b) style labels remain');
  await page.locator(tid('prev-btn')).click();
  await page.locator(tid('next-btn')).click();
  assert.deepEqual((await activeCard(page).locator('.mp-part__label').allTextContents()).map((t) => t.trim()), letters.map((l) => `3${l}`), 'labels survive navigating away and back');

  // Teacher: the builder's outline lists each part as its own row, and the Student view panel uses the same labels.
  const t = await s.context.newPage();
  await t.goto(`${s.url}/?admin=true&app=cw`);
  await t.locator(tid('admin')).waitFor();
  await t.locator(tid('tab-library')).click({ force: true });
  await t.locator(tid('new-test')).click();
  await t.locator(tid('test-code')).waitFor();
  await t.locator(tid('builder-mode-json')).click();
  await t.locator(tid('json-textarea')).fill(JSON.stringify({ ...test3, code: 'MPNUM2' }));
  await t.locator(tid('apply-json')).click();
  await t.locator(tid('builder-mode-visual')).click();
  await t.locator(tid('outline-list')).waitFor();
  const parts = await t.locator(tid('outline-part')).locator('.bld2-ol__num').allTextContents();
  assert.deepEqual(parts.map((x) => x.trim()), letters.map((l) => `3${l}`), 'outline rows');
  const aria = await t.locator(tid('outline-part')).locator('button').first().getAttribute('aria-label');
  assert.match(aria, /^Part 3A:/);
  await t.locator(tid('outline-item')).nth(2).click();
  await t.locator(`${tid('builder-live-body')} .mp-part__label`).first().waitFor();
  const live = await t.locator(`${tid('builder-live-body')} .mp-part__label`).allTextContents();
  assert.deepEqual(live.map((x) => x.trim()), letters.map((l) => `3${l}`), 'Student view panel labels');
  await t.close();
}));

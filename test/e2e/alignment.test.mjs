// Alignment guard: controls that sit side by side in a header or nav row must line up. Same vertical center (±1 px), and
// boxed controls (a visible border or background) the same height (±1 px). Catches the "one button is taller than its
// neighbour" class of bug on the screens people see first. Add a row selector here when a new header or toolbar ships.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startEnv, newSession, signIn, tid, unlockAdmin } from './helpers.mjs';
import { makeSisGas } from '../unit/helpers/sis-seed.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const ROWS = ['.ash-top__right', '.sis-top__right', '.sis-top__left', '.landing__topbar', '.signin-roles', '.app-header', '.app-header__right', '.app-bar__brand', '.app-bar__nav', '.app-bar__actions', '.site-nav__row', '.site-nav__end', '.status-page__actions', '.site-hero__actions',
  // 10.3.0: student home top bar and code row, Chem Scheduler headers (app switcher), the site theme pill.
  '.home-bar__nav', '.home-bar__tools', '.home-codeform', '.cs-page__actions', '.csa-top__right', '.site-theme'];

/** Every misaligned pair in the rows on the page, as readable strings. */
function misalignments(page) {
  return page.evaluate((rows) => {
    const out = [];
    const boxed = (el) => { const cs = getComputedStyle(el); return parseFloat(cs.borderTopWidth) > 0 || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent'); };
    const name = (el) => `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).join('.')}`;
    for (const sel of rows) {
      for (const row of document.querySelectorAll(sel)) {
        const cs = getComputedStyle(row);
        if (!/flex|grid/.test(cs.display) || (cs.display.includes('flex') && cs.flexDirection.startsWith('column'))) continue;
        if (cs.flexWrap === 'wrap' && row.getBoundingClientRect().height > 80) continue; // a wrapped row is several lines on purpose
        if (cs.display.includes('grid') && cs.gridTemplateColumns.trim().split(/\s+/).length < 2) continue; // a one-column grid is a vertical stack
        const kids = [...row.children].filter((k) => { const r = k.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(k).position !== 'absolute'; });
        for (let i = 1; i < kids.length; i++) {
          const a = kids[i - 1].getBoundingClientRect(), b = kids[i].getBoundingClientRect();
          const mid = Math.abs((a.top + a.height / 2) - (b.top + b.height / 2));
          if (mid > 1) out.push(`${sel}: ${name(kids[i - 1])} and ${name(kids[i])} centers differ by ${mid.toFixed(1)} px`);
          if (boxed(kids[i - 1]) && boxed(kids[i]) && Math.abs(a.height - b.height) > 1) out.push(`${sel}: ${name(kids[i - 1])} is ${a.height.toFixed(0)} px tall, ${name(kids[i])} ${b.height.toFixed(0)} px`);
        }
      }
    }
    return out;
  }, ROWS);
}

for (const width of [1440, 390]) {
  test(`app header and status page line up at ${width} px`, async () => {
    const s = await newSession(env, { viewport: { width, height: 900 } });
    const DEMO = JSON.parse(fs.readFileSync('test/fixtures/demo/DEMOV3.json', 'utf8'));
    s.onGas = (b) => (b.action === 'getStudentStatus' ? { result: 'success', submitted: true, blocking: true, attempts: 1, latest: { submission_id: 'x', submitted_at: '2026-11-01T10:00:00Z', released: false } } : null);
    s.serveTest('SINGLE1', { ...DEMO, code: 'SINGLE1', singleSubmission: true });
    try {
      await s.page.goto(s.url + '/');
      await s.page.locator(tid('signin-card')).waitFor();
      await s.page.waitForTimeout(1000);
      assert.deepEqual(await misalignments(s.page), [], 'sign-in screen');
      await signIn(s.page);
      assert.deepEqual(await misalignments(s.page), [], 'student home');
      await s.page.locator(tid('home-code-input')).fill('SINGLE1');
      await s.page.locator(tid('home-code-submit')).click();
      await s.page.locator(tid('already-submitted')).waitFor();
      await s.page.waitForTimeout(1200);
      assert.deepEqual(await misalignments(s.page), [], 'status page');
    } finally { await s.close(); }
  });

  test(`public site nav and hero line up at ${width} px`, async () => {
    const s = await newSession(env, { viewport: { width, height: 900 } });
    try {
      for (const path of ['/site/', '/site/login/']) {
        await s.page.goto(s.url + path);
        await s.page.waitForTimeout(1200);
        assert.deepEqual(await misalignments(s.page), [], path);
      }
    } finally { await s.close(); }
  });
}

test('teacher console and ChemSIS headers line up', async () => {
  const s = await newSession(env, { viewport: { width: 1440, height: 900 } });
  try {
    await unlockAdmin(s.page, s.url, { dashboard: true });
    await s.page.waitForTimeout(800);
    assert.deepEqual(await misalignments(s.page), [], 'teacher console');
    const g = makeSisGas();
    s.onGas = (b) => (/^sis/.test(String(b.action)) ? g.staff(b) : null);
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=home`);
    await s.page.locator(tid('sis-top')).waitFor();
    await s.page.waitForTimeout(800);
    assert.deepEqual(await misalignments(s.page), [], 'ChemSIS');
  } finally { await s.close(); }
});

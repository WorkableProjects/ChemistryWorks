#!/usr/bin/env node
// Screenshot Suite: ChemSIS screenshots for teachers and students, on the seed fixture (made-up students, "now" 2026-12-12).
//   node scripts/sis-screenshots.mjs [outDir]     (default docs/screenshots/<version>/)
// Teacher: grading (gradebook + inspector), mass-grading (Grade in bulk), student profile.
// Student: dashboard grade, gradebook details (every assignment, plus one crop per assignment), profile.
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startEnv, newSession, tid, signInStudentAs } from '../test/e2e/helpers.mjs';
import { makeSisGas, F } from '../test/unit/helpers/sis-seed.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const OUT = process.argv[2] || join(ROOT, 'docs', 'screenshots', `chemsis-${VERSION}`);
const NOW = new Date('2026-12-12T12:00:00-08:00');
const CLASS = 'cl_fx0002';
const PROFILE_STUDENT = 'student01.p2@example.test'; // accommodations, a note, a missing unit test
const GRADE_ITEM = 'it_moles'; // ChemWorks-linked: editing it shows the override reason in the inspector
const BULK_ITEM = 'it_nb1'; // manual, 3 Missing
const ME = F.staff[Object.keys(F.staff)[0]].students[0];

mkdirSync(join(OUT, 'teacher'), { recursive: true });
mkdirSync(join(OUT, 'student', 'assignments'), { recursive: true });

const env = await startEnv();
// Screenshots people look at: 2x.
const newContext = env.browser.newContext.bind(env.browser);
env.browser.newContext = (o = {}) => newContext({ ...o, deviceScaleFactor: 2 });

const shots = [];
async function shot(target, file, opts = {}) {
  const path = join(OUT, file);
  await target.screenshot({ path, animations: 'disabled', ...opts });
  shots.push(file);
}
const settle = (page) => page.evaluate(() => document.fonts.ready).then(() => page.waitForTimeout(300));

async function staff() {
  const s = await newSession(env, { viewport: { width: 1440, height: 900 } });
  const g = makeSisGas();
  s.onGas = (b) => (/^sis/.test(String(b.action)) ? g.staff(b) : null);
  await s.context.clock.setFixedTime(NOW);
  return s;
}
async function student() {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  const g = makeSisGas();
  s.onGas = (b) => {
    if (!/^sis/.test(String(b.action))) return null;
    return b.action === 'sisMyRecord' ? g.as(ME.email, { action: b.action }) : { result: 'error', error: 'forbidden' };
  };
  await signInStudentAs(s, { name: ME.name, email: ME.email });
  await s.context.clock.setFixedTime(NOW);
  return s;
}

try {
  // ---------- Teacher: grading ----------
  {
    const s = await staff();
    const { page } = s;
    await page.goto(`${s.url}/?admin=true&app=sis&page=gradebook&class=${CLASS}`);
    await page.locator('.sis-grid__table tbody tr').first().waitFor();
    await settle(page);
    await shot(page, 'teacher/01-grading-gradebook.png');
    const email = await page.locator('.sis-grid__table tbody tr').first().getAttribute('data-email');
    const cell = page.locator(`td[data-key="${email}|${GRADE_ITEM}"]`);
    await cell.click();
    await page.keyboard.type('9');
    await page.keyboard.press('Enter');
    await page.locator(tid('sis-inspector')).waitFor();
    await page.locator(tid('sis-insp-reason-box')).waitFor({ state: 'visible' });
    await page.locator(tid('sis-insp-reason')).fill('Regraded after the retake');
    await settle(page);
    await shot(page, 'teacher/02-grading-inspector.png');
    await s.close();
  }

  // ---------- Teacher: mass-grading ----------
  {
    const s = await staff();
    const { page } = s;
    await page.goto(`${s.url}/?admin=true&app=sis&page=assignments&class=${CLASS}`);
    await page.locator(tid('sis-assign-table')).waitFor({ state: 'attached' });
    const needs = page.locator(tid('sis-assign-needs'));
    if ((await needs.getAttribute('aria-pressed')) === 'true') await needs.click();
    await settle(page);
    await shot(page, 'teacher/03-mass-grading-assignments.png');
    await page.locator(`${tid('sis-bulk-open')}[data-item-id="${BULK_ITEM}"]:visible`).click();
    await page.locator(tid('sis-bulk-dialog')).waitFor();
    await page.locator(tid('sis-bulk-target-missing')).check(); // the 3 Missing students, marked Excused
    await settle(page);
    await shot(page, 'teacher/04-mass-grading-dialog.png');
    await s.close();
  }

  // ---------- Teacher: student profile ----------
  {
    const s = await staff();
    const { page } = s;
    await page.goto(`${s.url}/?admin=true&app=sis&page=students`);
    await page.locator(tid('sis-students-table')).waitFor();
    await settle(page);
    await shot(page, 'teacher/05-students-list.png');
    await page.goto(`${s.url}/?admin=true&app=sis&page=students&student=${encodeURIComponent(PROFILE_STUDENT)}`);
    await page.locator(tid('sis-profile')).waitFor();
    await page.locator(tid('sis-profile-totals')).waitFor();
    await settle(page);
    await shot(page, 'teacher/06-student-profile.png', { fullPage: true });
    await s.close();
  }

  // ---------- Student ----------
  {
    const s = await student();
    const { page } = s;
    const ready = () => page.waitForSelector('[data-testid="sis-student-frame"][data-state="ready"]');
    const open = async (q) => { await page.goto(`${s.url}/?view=sis${q}`); await page.locator(tid('sis-student')).waitFor(); await ready(); await settle(page); };

    await open('');
    await shot(page, 'student/01-dashboard-grade.png', { fullPage: true });

    await open('&tab=gradebook');
    await shot(page, 'student/02-gradebook-details.png', { fullPage: true });
    const rows = page.locator(tid('sis-item-row'));
    const n = await rows.count();
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      const id = await row.getAttribute('data-item-id');
      await row.scrollIntoViewIfNeeded();
      await shot(row, `student/assignments/${String(i + 1).padStart(2, '0')}-${id.replace(/^it_/, '')}.png`);
    }

    await open('&tab=profile');
    await shot(page, 'student/03-profile.png', { fullPage: true });
    if (s.errors.length) console.warn('page errors:', s.errors);
    await s.close();
  }
} finally {
  await env.close();
}
console.log(`${shots.length} screenshots in ${OUT}`);
for (const f of shots) console.log('  ' + f);

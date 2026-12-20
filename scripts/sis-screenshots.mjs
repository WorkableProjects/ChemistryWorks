#!/usr/bin/env node
// Screenshot Suite: ChemSIS screenshots for teachers and students, on the seed fixture (made-up students, "now" 2026-12-12).
//   node scripts/sis-screenshots.mjs [outDir]     (default docs/screenshots/<version>/)
// Teacher: grading (gradebook + inspector), mass-grading (Grade in bulk), student profile.
// Student: dashboard grade, gradebook details (every assignment, plus one crop per assignment), profile.
// Extra credit (9.1, teacher/ec/ and student/): Setup card, the Counts toward extra credit toggle, Import from ChemWorks, the staff profile,
// the Extra credit report (Progress and Final), and the EC status at the bottom of the other reports.
// Reports (10.3.0, reports/ and reports/pdf/): the Reports page picker, a screenshot of every report in it, and an example PDF of each
// (print media, Letter, made with page.pdf() from the page the Print button builds): class reports, Assignments by topic, Extra credit, Student reports
// (including one student with only Extra credit: progress under Include, #132).
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startEnv, newSession, tid, signInStudentAs } from '../test/e2e/helpers.mjs';
import { EC_DEFAULTS } from '../js/lib/sis/ec.js';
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

mkdirSync(join(OUT, 'teacher', 'ec'), { recursive: true });
mkdirSync(join(OUT, 'student', 'assignments'), { recursive: true });
mkdirSync(join(OUT, 'reports', 'pdf'), { recursive: true });

const env = await startEnv();
// Screenshots people look at: 2x.
const newContext = env.browser.newContext.bind(env.browser);
env.browser.newContext = (o = {}) => newContext({ ...o, deviceScaleFactor: 2 });

const shots = [];
const pdfs = [];
async function shot(target, file, opts = {}) {
  const path = join(OUT, file);
  await target.screenshot({ path, animations: 'disabled', ...opts });
  shots.push(file);
}
const settle = (page) => page.evaluate(() => document.fonts.ready).then(() => page.waitForTimeout(300));

const EC_ON = { ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true }; // the 10.2 extra credit settings, all defaults, switched on
// A published ChemWorks test no class is assigned: shows in Import from ChemWorks.
function addUnassignedTest(g) {
  const qs = Array.from({ length: 10 }, (_, i) => ({ id: `q${i + 1}`, type: 'mcq', text: 'Q', points: 1, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correct: 'a' }));
  g.ctx.getSheet_('Tests', g.run('TEST_HEADERS')).appendRow(['SCINOT', 'Scientific notation review', '2026-11-20', JSON.stringify({ code: 'SCINOT', title: 'Scientific notation review', questions: qs }), 'teacher@example.test']);
  g.reset();
}
async function staff({ ec = false, width = 1440 } = {}) {
  const s = await newSession(env, { viewport: { width, height: 900 } });
  const g = makeSisGas();
  if (ec) {
    g.staff({ action: 'sisSaveEc', ec: EC_ON }); addUnassignedTest(g);
    g.staff({ action: 'sisSaveEcStudent', email: PROFILE_STUDENT, adjust: 0.5, reason: 'Came to every tutoring session' }); // shows the +/- adjustment
  }
  s.onGas = (b) => (/^sis/.test(String(b.action)) ? g.staff(b) : null);
  await s.context.clock.setFixedTime(NOW);
  return s;
}
async function student() {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  const g = makeSisGas();
  g.staff({ action: 'sisSaveEc', ec: EC_ON }); // students see extra credit only while the teacher has it on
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

  // ---------- Teacher: extra credit ----------
  {
    // Wide enough that the report paper shows every column; the sticky top bar stays put so it never covers an element crop.
    const s = await staff({ ec: true, width: 1920 });
    const { page } = s;
    await page.addInitScript(() => { window.print = () => {}; });
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '.sis-top, .sis-rail { position: static !important; }'; document.head.append(st); }));
    const top = () => page.evaluate(() => window.scrollTo(0, 0));
    // Setup card
    await page.goto(`${s.url}/?admin=true&app=sis&page=setup`);
    await page.locator(tid('sis-setup-ec')).waitFor();
    await page.locator(tid('sis-setup-ec')).scrollIntoViewIfNeeded();
    await settle(page);
    await shot(page.locator(tid('sis-setup-ec')), 'teacher/ec/01-setup-extra-credit.png');
    // Assignments: the roomier table, the edit dialog's toggle, Import from ChemWorks
    await page.goto(`${s.url}/?admin=true&app=sis&page=assignments&class=${CLASS}`);
    await page.locator(tid('sis-assign-table')).waitFor({ state: 'attached' });
    const needs = page.locator(tid('sis-assign-needs'));
    if ((await needs.getAttribute('aria-pressed')) === 'true') await needs.click();
    await settle(page);
    await shot(page, 'teacher/ec/02-assignments.png', { fullPage: true });
    await page.locator(`${tid('sis-assign-row')}[data-item-id="it_atoms"] ${tid('sis-assign-edit')}`).click();
    await page.locator(tid('sis-item-dialog')).waitFor();
    await settle(page);
    await shot(page.locator('.modal.sis-item-modal'), 'teacher/ec/03-edit-counts-toward-extra-credit.png');
    await page.locator(tid('sis-item-cancel')).click();
    await page.locator(tid('sis-assign-import')).click();
    await page.locator(`${tid('sis-import-test')}[data-code="SCINOT"]`).check();
    await settle(page);
    await shot(page.locator('.modal.sis-item-modal'), 'teacher/ec/04-import-from-chemworks.png');
    await page.locator(tid('sis-import-cancel')).click();
    // Staff profile
    await page.goto(`${s.url}/?admin=true&app=sis&page=students&student=${encodeURIComponent(PROFILE_STUDENT)}`);
    await page.locator(tid('sis-profile-ec')).waitFor();
    await settle(page);
    await shot(page, 'teacher/ec/05-student-profile-extra-credit.png', { fullPage: true });
    // Extra credit report: Progress, then Final
    await page.goto(`${s.url}/?admin=true&app=sis&page=reports&class=${CLASS}&report=ec`);
    await page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec')}`).waitFor();
    await top(); await settle(page);
    await shot(page, 'teacher/ec/06-report-extra-credit-progress.png', { fullPage: true });
    await page.locator(tid('sis-rpt-ecmode-final')).check();
    await page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec')}[data-mode="final"]`).waitFor();
    await top(); await settle(page);
    await shot(page, 'teacher/ec/07-report-extra-credit-final.png', { fullPage: true });
    // EC status at the bottom of the other reports
    await page.goto(`${s.url}/?admin=true&app=sis&page=reports&class=${CLASS}&report=tutoring`);
    await page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec-footer')}`).waitFor();
    await top(); await settle(page);
    await shot(page, 'teacher/ec/08-report-tutoring-with-extra-credit.png', { fullPage: true });
    await page.goto(`${s.url}/?admin=true&app=sis&page=reports&class=${CLASS}&report=missing`);
    await page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec-footer')}`).waitFor();
    await page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec-footer')}`).scrollIntoViewIfNeeded();
    await settle(page);
    await shot(page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec-footer')}`), 'teacher/ec/09-report-missing-work-extra-credit-status.png');
    await page.goto(`${s.url}/?admin=true&app=sis&page=reports&class=${CLASS}&report=topic`);
    await page.locator(tid('sis-rpt-topic-tg_moles1')).check();
    const box = page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec-box')}`).first();
    await box.waitFor();
    await page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-page')}`).first().scrollIntoViewIfNeeded();
    await settle(page);
    await shot(page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-page')}`).first(), 'teacher/ec/10-report-topic-with-extra-credit.png');
    if (s.errors.length) console.warn('page errors:', s.errors);
    await s.close();
  }

  // ---------- Teacher: Reports suite (10.3.0): the picker, every report on screen, and an example PDF of each ----------
  {
    // Extra credit is on so the Extra credit and Final grade reports have something to show; 1920 wide so the paper shows every column.
    const s = await staff({ ec: true, width: 1920 });
    const { page } = s;
    // window.print() would block a headless page: count it instead, then make the PDF with page.pdf() (print media, Letter).
    await page.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '.sis-top, .sis-rail { position: static !important; }'; document.head.append(st); }));
    const base = `${s.url}/?admin=true&app=sis&page=reports`;
    const SCREEN = { width: 1920, height: 900 };
    const pages = page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-page')}`);
    const top = () => page.evaluate(() => window.scrollTo(0, 0));
    const waitReport = async (kind) => {
      await page.locator(`[data-testid="sis-reports"][data-report="${kind}"] ${tid('sis-report-page')}`).first().waitFor();
      await page.waitForFunction(() => document.querySelector('[data-testid="sis-rpt-preview"]')?.getAttribute('aria-busy') !== 'true');
    };
    // The Print button builds the print version in #print-root; with print media on and a Letter-sized viewport, page.pdf() lays it out as a printer would.
    const reportPdf = async (slug) => {
      const n = await page.evaluate(() => window.__prints);
      await page.locator(tid('sis-rpt-print')).click();
      await page.waitForFunction((was) => window.__prints > was, n);
      await page.emulateMedia({ media: 'print' });
      await page.setViewportSize({ width: 816, height: 1056 });
      const file = `reports/pdf/${slug}.pdf`;
      await page.pdf({ path: join(OUT, file), format: 'Letter', printBackground: true });
      await page.emulateMedia({ media: 'screen' });
      await page.setViewportSize(SCREEN);
      pdfs.push(file);
    };
    const openReport = async (kind, query = '') => { await page.goto(`${base}&report=${kind}${query}`); await page.locator(tid('sis-rpt-pick')).waitFor(); };

    // The picker: Reports page with the grouped list (Assignments by topic open, two topics chosen for one student).
    await openReport('topic');
    await page.locator(tid('sis-rpt-topic-tg_moles1')).check();
    await page.locator(tid('sis-rpt-topic-tg_stoich')).check();
    await pages.first().waitFor();
    await top(); await settle(page);
    await shot(page, 'reports/00-reports-picker.png');

    // Class reports, all classes (one section per class); Standings is one page of one row per class.
    const CLASS_REPORTS = [['missing', 'missing-work'], ['distribution', 'grade-distribution'], ['completion', 'assignment-completion'], ['final', 'final-grade-summary'],
      ['standings', 'standings'], ['tutoring', 'tutoring-vs-grade']];
    let n = 1;
    const num = () => String(n++).padStart(2, '0');
    for (const [kind, slug] of CLASS_REPORTS) {
      await openReport(kind); await waitReport(kind);
      await top(); await settle(page);
      await shot(page, `reports/${num()}-${slug}.png`, { fullPage: true });
      await reportPdf(slug);
    }
    // Assignments by topic: for one student, and for the whole class (a summary page per topic, then a page per student per topic).
    await openReport('topic');
    await page.locator(tid('sis-rpt-topic-tg_moles1')).check();
    await page.locator(tid('sis-rpt-topic-tg_stoich')).check();
    await pages.first().waitFor(); await top(); await settle(page);
    await shot(page, `reports/${num()}-assignments-by-topic-student.png`, { fullPage: true });
    await reportPdf('assignments-by-topic-student');
    await page.locator(tid('sis-rpt-scope-class')).click();
    await page.locator(tid('sis-rpt-summary')).filter({ hasText: /pages for 2 topics/ }).waitFor();
    await top(); await settle(page);
    await shot(page, `reports/${num()}-assignments-by-topic-class.png`, { clip: { x: 0, y: 0, width: 1920, height: 1500 } });
    await reportPdf('assignments-by-topic-class');
    // Extra credit: Progress, then Final.
    await openReport('ec'); await waitReport('ec');
    await top(); await settle(page);
    await shot(page, `reports/${num()}-extra-credit-progress.png`, { fullPage: true });
    await reportPdf('extra-credit-progress');
    await openReport('ec', '&ecmode=final'); await page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec')}[data-mode="final"]`).first().waitFor();
    await top(); await settle(page);
    await shot(page, `reports/${num()}-extra-credit-final.png`, { fullPage: true });
    await reportPdf('extra-credit-final');
    // Student reports: one student, one class, all classes. A page per student; the screen preview shows the first 20, the PDF has everyone.
    await openReport('student', '&sscope=one');
    await page.locator(tid('sis-rpt-student-q')).fill(PROFILE_STUDENT.split('@')[0]);
    await page.locator(`${tid('sis-rpt-student-match')}[data-email="${PROFILE_STUDENT}"]`).click();
    await waitReport('student'); await top(); await settle(page);
    await shot(page, `reports/${num()}-student-reports-one-student.png`, { fullPage: true });
    await reportPdf('student-reports-one-student');
    // The same student with only Extra credit: progress ticked under Include (#132).
    await page.locator(tid('sis-rpt-parts-none')).click();
    await page.locator(tid('sis-rpt-part-ec-progress')).check();
    await page.locator(`${tid('sis-rpt-preview')} [data-block="ec-progress"]`).waitFor();
    await waitReport('student'); await top(); await settle(page);
    await shot(page, `reports/${num()}-student-reports-one-student-ec-progress.png`, { fullPage: true });
    await reportPdf('student-reports-one-student-ec-progress');
    await openReport('student', `&sscope=class&sclass=${CLASS}`); await waitReport('student');
    await top(); await settle(page);
    await shot(page, `reports/${num()}-student-reports-one-class.png`, { clip: { x: 0, y: 0, width: 1920, height: 1500 } });
    await reportPdf('student-reports-one-class');
    await openReport('student', '&sscope=all'); await waitReport('student');
    await top(); await settle(page);
    await shot(page, `reports/${num()}-student-reports-all-classes.png`, { clip: { x: 0, y: 0, width: 1920, height: 1500 } });
    await reportPdf('student-reports-all-classes');
    if (s.errors.length) console.warn('page errors:', s.errors);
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
    await page.locator(tid('sis-myprof-ec')).scrollIntoViewIfNeeded();
    await shot(page.locator(tid('sis-myprof-ec')), 'student/04-profile-extra-credit.png');
    if (s.errors.length) console.warn('page errors:', s.errors);
    await s.close();
  }
} finally {
  await env.close();
}
console.log(`${shots.length} screenshots and ${pdfs.length} PDFs in ${OUT}`);
for (const f of [...shots, ...pdfs]) console.log('  ' + f);

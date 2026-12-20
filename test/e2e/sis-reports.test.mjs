// ChemSIS Phase 10: the Reports page, Assignments by topic. Student × topic and Class × topic reports are built from the seeded backend
// (the real Apps Script code in the vm harness, test/fixtures/sis/seed.json, "now" 2026-12-12), printed with print media emulated
// (one page per topic, ink on paper), downloaded as CSV and checked with axe.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid } from './helpers.mjs';
import { makeSisGas } from '../unit/helpers/sis-seed.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NOW = new Date('2026-12-12T12:00:00-08:00');
const P2 = 'cl_fx0002';
const APP = `/?admin=true&app=sis&page=reports&class=${P2}`;

async function session() {
  const s = await newSession(env);
  const g = makeSisGas();
  s.sis = { g, calls: [] };
  s.onGas = (b) => {
    if (!/^sis/.test(String(b.action))) return null;
    s.sis.calls.push(b.action);
    return g.staff(b);
  };
  await s.context.clock.setFixedTime(NOW);
  // window.print() would block a headless page; the test prints with page.pdf() instead.
  await s.page.addInitScript(() => { window.print = () => { window.__prints = (window.__prints || 0) + 1; }; });
  return s;
}
const open = async (s) => {
  await s.page.goto(s.url + APP);
  await s.page.locator(tid('sis-reports')).waitFor();
  await s.page.waitForSelector('[data-testid="sis-frame"][data-state="ready"]');
  await s.page.locator(tid('sis-rpt-topic-tg_moles1')).waitFor();
};
// Emulating print media makes Chromium fetch the app's non-blocking print-media web fonts and KaTeX CSS, which the page's CSP refuses; that is not a report error.
const clean = (errors) => errors.filter((e) => !/fonts\.googleapis\.com|cdnjs\.cloudflare\.com/.test(e));
const preview = (s) => s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-page')}`);
const pdfPages = (buf) => { const t = buf.toString('latin1'); return Math.max(0, ...[...t.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/g)].map((m) => Number(m[1])), ...[...t.matchAll(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)].map((m) => Number(m[1]))); };

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => {
      const d = (n.any || []).map((c) => c.data).find((c) => c && c.contrastRatio);
      return n.target.join(' ') + (d ? ` [${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}]` : '');
    }).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

/** Print the report the page built: the Print button fills #print-root; `inspect` runs in the page with print media on, then the PDF is made.
 *  (Chromium fires afterprint while it makes the PDF, which empties #print-root again, so everything to look at is read first.) */
async function printToPdf(s, inspect) {
  await s.page.locator(tid('sis-rpt-print')).click();
  await s.page.waitForFunction(() => window.__prints > 0);
  await s.page.emulateMedia({ media: 'print' });
  await s.page.setViewportSize({ width: 816, height: 1056 }); // Letter at 96 dpi: lay the page out as the printer will
  assert.equal(await s.page.evaluate(() => document.body.classList.contains('is-printing')), true);
  const seen = await s.page.evaluate(inspect);
  const pdf = await s.page.pdf({ format: 'Letter', printBackground: true });
  await s.page.emulateMedia({ media: 'screen' });
  await s.page.setViewportSize({ width: 1280, height: 720 });
  return { pdf, seen };
}

test('Student × topic: pick topics, preview, print one page per topic, CSV, axe', async () => {
  const s = await session();
  try {
    await open(s);
    // nothing chosen: Print and CSV wait, and say why
    assert.equal(await s.page.locator(tid('sis-rpt-print')).isDisabled(), true);
    assert.equal(await s.page.locator(tid('sis-rpt-csv')).isDisabled(), true);
    assert.match(await s.page.locator(tid('sis-rpt-reason')).textContent(), /Choose at least one topic to print\./);
    // the topic list holds only tags this class's tests use, and the untagged note counts the other assignments
    const names = await s.page.locator(`${tid('sis-rpt-topics')} .sis-rpt__topic`).allTextContents();
    assert.deepEqual(names.map((x) => x.trim()), ['Atomic structure', 'Bonding', 'Gas laws', 'Lewis structures', 'Molar mass', 'Moles', 'Stoichiometry', 'Units']);
    assert.match(await s.page.locator(tid('sis-rpt-info')).textContent(), /^9 of 17 assignments have no topics, so they can't appear in this report\.$/);
    // choose Moles and Stoichiometry for the first student
    await s.page.locator(tid('sis-rpt-topic-tg_moles1')).check();
    await s.page.locator(tid('sis-rpt-topic-tg_stoich')).check();
    await preview(s).first().waitFor();
    assert.equal(await preview(s).count(), 2, 'one page per topic');
    assert.deepEqual(await s.page.locator(`${tid('sis-rpt-preview')} .sis-report__title`).allTextContents(), ['Assignments by topic: Moles', 'Assignments by topic: Stoichiometry']);
    assert.match(await s.page.locator(tid('sis-rpt-summary')).textContent(), /2 pages for 2 topics/);
    assert.equal(await s.page.locator(tid('sis-rpt-print')).isDisabled(), false);
    // header, columns, totals, footer
    const first = preview(s).first();
    assert.deepEqual(await first.locator('.sis-report__table thead th').allTextContents(), ['#', 'Category', 'Assignment', 'Assigned', 'Correct', 'Of', 'Points', 'Max', '%', 'Turned in', 'Due', 'Counts']);
    assert.match(await first.locator('.sis-report__class').textContent(), /^Chemistry \(fixture\) P2 Semester 1 · Period 2$/);
    assert.match(await first.locator('.sis-report__totals').textContent(), /Topic total \(not the class grade\)/);
    assert.match(await first.locator('.sis-report__foot--screen').textContent(), /ChemSIS tutoring view: not an official grade\./);
    assert.ok((await first.locator('.sis-report__item').count()) > 0);
    // axe on the page with the preview (scrolled to the top: the sticky top bar would otherwise cover the picker)
    await s.page.evaluate(() => window.scrollTo(0, 0));
    assert.deepEqual(await axe(s.page, 'reports (student)'), []);

    // print: one page per topic, black on white, letter bands as text
    const { pdf, seen: printed } = await printToPdf(s, () => {
      const root = document.getElementById('print-root');
      const bad = [];
      for (const el of root.querySelectorAll('.sis-report, .sis-report *')) {
        const cs = getComputedStyle(el);
        if (cs.color !== 'rgb(0, 0, 0)') bad.push(`${el.tagName}.${el.className} color ${cs.color}`);
        if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'rgb(255, 255, 255)') bad.push(`${el.tagName}.${el.className} background ${cs.backgroundColor}`);
      }
      const visible = [...document.body.children].filter((el) => el.id !== 'print-root' && getComputedStyle(el).display !== 'none').map((el) => el.tagName + '#' + el.id);
      const pages = [...root.querySelectorAll('.sis-report__page')].map((p) => getComputedStyle(p).breakBefore);
      return { bad, visible, pages, text: root.textContent, guides: [...root.querySelectorAll('.sis-report__guide')].filter((g) => getComputedStyle(g).display !== 'none').length };
    });
    assert.equal(pdfPages(pdf), 2, 'two topics, two printed pages');
    assert.deepEqual(printed.bad, []);
    assert.deepEqual(printed.visible, [], 'only the report prints');
    assert.deepEqual(printed.pages, ['auto', 'page']);
    assert.equal(printed.guides, 0);
    assert.match(printed.text, /\d+\.\d\d% [A-F][+-]?/, 'the letter band is text beside the percent');

    // CSV
    const [dl] = await Promise.all([s.page.waitForEvent('download'), s.page.locator(tid('sis-rpt-csv')).click()]);
    assert.match(dl.suggestedFilename(), /^chemsis-chemistry-fixture-p2-[a-z]+-[a-z]+-moles-stoichiometry-semester-1\.csv$/);
    const text = fs.readFileSync(await dl.path(), 'utf8');
    assert.ok(text.startsWith('﻿'), 'UTF-8 with a BOM');
    const lines = text.slice(1).trim().split('\r\n');
    assert.equal(lines[0], 'Student,Email,Topic,#,Category,Assignment,Assigned,Correct,Of,Points,Max,Percent,Turned in,Due,Counts,Counts reason,Comment');
    assert.ok(lines.length > 5);
    const tbl = await s.page.locator(`${tid('sis-rpt-preview')} .sis-report__item`).count();
    assert.equal(lines.length - 1, tbl, 'one CSV row per printed assignment row');
    const who = (await s.page.locator(`${tid('sis-rpt-student')} option:checked`).textContent()).replace(/ \(.*\)$/, '');
    assert.ok(lines.slice(1).every((l) => l.startsWith(`${who},`)), 'every row is the chosen student');
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('Class × topic: a summary page per topic, then one page per student per topic', async () => {
  const s = await session();
  try {
    await open(s);
    await s.page.locator(tid('sis-rpt-scope-class')).click();
    assert.equal(await s.page.locator(tid('sis-rpt-student')).isVisible(), false);
    await s.page.locator(tid('sis-rpt-topic-tg_moles1')).check();
    await s.page.locator(tid('sis-rpt-topic-tg_gaslaw')).check();
    await s.page.locator(tid('sis-rpt-summary')).filter({ hasText: /pages for 2 topics/ }).waitFor();
    const pages = preview(s);
    const n = await pages.count();
    const kinds = await pages.evaluateAll((els) => els.map((e) => [e.dataset.kind, e.dataset.topic, e.dataset.email || '']));
    assert.deepEqual(kinds.slice(0, 2), [['summary', 'tg_gaslaw', ''], ['summary', 'tg_moles1', '']]);
    assert.ok(kinds.slice(2).every(([k]) => k === 'student'));
    // every student with assignments on a topic gets a page for it, and nothing else
    const perStudent = new Set(kinds.slice(2).map(([, , e]) => e));
    assert.ok(perStudent.size >= 30 && perStudent.size <= 36, `${perStudent.size} students`);
    const summary = pages.first().locator('.sis-report__table--summary');
    assert.equal(await summary.locator('tbody tr').count(), 36);
    assert.deepEqual(await summary.locator('thead th').allInnerTexts().then((a) => a.map((x) => x.trim())), ['Student', 'Points', 'Max', 'Perc', 'Mark', 'Missing']);
    // sorting is for the screen: click Perc
    await summary.locator('[data-sort="percent"]').click();
    assert.equal(await pages.first().locator('th[aria-sort="ascending"]').count(), 1);

    const { pdf, seen } = await printToPdf(s, () => ({
      alpha: [...document.querySelector('#print-root .sis-report__page[data-kind="summary"]').querySelectorAll('tbody th')].map((t) => t.textContent),
      heights: [...document.querySelectorAll('#print-root .sis-report__page')].map((p) => Math.round(p.getBoundingClientRect().height)),
    }));
    const { alpha } = seen;
    assert.equal(pdfPages(pdf), n, 'one printed page for every report page');
    assert.equal(alpha.length, 36);
    assert.deepEqual(alpha, [...alpha].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })), 'the printed summary is alphabetical');

    // CSV for the class has every student's rows
    const [dl] = await Promise.all([s.page.waitForEvent('download'), s.page.locator(tid('sis-rpt-csv')).click()]);
    const lines = fs.readFileSync(await dl.path(), 'utf8').slice(1).trim().split('\r\n');
    const itemsOnPages = await s.page.locator(`${tid('sis-rpt-preview')} .sis-report__item`).count();
    assert.equal(lines.length - 1, itemsOnPages);
    assert.ok(new Set(lines.slice(1).map((l) => l.split(',')[1])).size >= 30);
    assert.deepEqual(await axe(s.page, 'reports (class)'), []);
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('a class whose tests have no topics says so', async () => {
  const s = await session();
  try {
    s.onGas = ((prev) => (b) => (b.action === 'sisTopicOptions' ? { result: 'success', topics: [], itemsTotal: 5, itemsWithTopic: 0 } : prev(b)))(s.onGas);
    await s.page.goto(s.url + APP);
    await s.page.locator(tid('sis-rpt-topics-empty')).waitFor();
    assert.match(await s.page.locator(tid('sis-rpt-topics-empty')).textContent(), /None of this class's tests have topics\. Tag questions in ChemWorks to use this report\./);
    assert.equal(await s.page.locator(tid('sis-rpt-print')).isDisabled(), true);
  } finally { await s.close(); }
});

// ---- Phase 10: the report picker and the three class reports ----
const openKind = async (s, kind, search = `/?admin=true&app=sis&page=reports&report=${kind}`) => {
  await s.page.goto(s.url + search);
  await s.page.locator(tid('sis-rpt-pick')).waitFor();
  await s.page.waitForSelector(`[data-testid="sis-reports"][data-report="${kind}"] ${tid('sis-report-page')}`);
};
const KINDS = [
  ['missing', 'Missing work', /^chemsis-missing-work-all-classes-semester-1\.csv$/, 'Class,Period,Student,Email,Assignment,Category,Due,Max,Days overdue'],
  ['distribution', 'Grade distribution', /^chemsis-grade-distribution-all-classes-semester-1\.csv$/, 'Class,Period,Letter,Percent range,Students'],
  ['tutoring', 'Tutoring vs. grade', /^chemsis-tutoring-vs-grade-all-classes-semester-1\.csv$/, 'Class,Period,Student,Email,Percent,Letter,Present,Late,Absent,Cancelled'],
];

test('the picker lists the class and student reports and switches between them without leaving the page', async () => {
  const s = await session();
  try {
    await open(s);
    const picks = s.page.locator(`${tid('sis-rpt-pick')} button`);
    // 10.3.0 (issue #113 / #123): class reports, then the student reports section.
    assert.deepEqual((await picks.allTextContents()).map((x) => x.trim()), ['Missing work', 'Grade distribution', 'Assignment completion', 'Final grade summary', 'Standings', 'Assignments by topic', 'Tutoring vs. grade', 'Extra credit', 'Student reports']);
    assert.equal(await s.page.locator(`${tid('sis-rpt-pick-topic')}[aria-current="true"]`).count(), 1);
    await s.page.locator(tid('sis-rpt-pick-distribution')).click();
    await s.page.locator(`[data-testid="sis-reports"][data-report="distribution"] ${tid('sis-report-page')}`).waitFor();
    assert.equal(await s.page.locator(`${tid('sis-rpt-pick-distribution')}[aria-current="true"]`).count(), 1);
    assert.equal(await s.page.locator(tid('sis-rpt-pick-topic')).getAttribute('aria-current'), null);
    assert.equal(new URL(s.page.url()).searchParams.get('report'), 'distribution');
    await s.page.locator(tid('sis-rpt-pick-topic')).click();
    await s.page.locator(tid('sis-rpt-topic-tg_moles1')).waitFor();
    assert.equal(await s.page.locator(tid('sis-rpt-print')).isDisabled(), true, 'the topic report is back as it was');
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

for (const [kind, name, fileRe, csvHead] of KINDS) {
  test(`${name}: a page per class, prints on paper, downloads CSV, axe clean`, async () => {
    const s = await session();
    try {
      await openKind(s, kind);
      assert.equal(await preview(s).count(), 2, 'all classes: one section per class');
      assert.match(await s.page.locator(tid('sis-rpt-summary')).textContent(), /2 pages, one per class/);
      assert.deepEqual(await preview(s).evaluateAll((els) => els.map((e) => e.dataset.class)), ['cl_fx0002', 'cl_fx0005']);
      assert.match(await preview(s).first().locator('.sis-report__foot--screen').textContent(), /ChemSIS tutoring view: not an official grade\./);
      assert.equal(await s.page.locator(tid('sis-rpt-print')).isDisabled(), false);
      if (kind === 'distribution') {
        // letter bands are text as well as bars
        const first = preview(s).first();
        assert.deepEqual(await first.locator('tbody th').allTextContents(), ['A', 'B', 'C', 'D', 'F', 'No grade yet']);
        const counts = (await first.locator('tbody td.num').allTextContents()).map(Number);
        assert.equal(counts.reduce((a, b) => a + b, 0), 36);
        assert.match(await first.locator('tbody tr').first().textContent(), /90% and up/);
      }
      if (kind === 'tutoring') assert.match(await preview(s).first().textContent(), /ChemSIS does not combine them/);
      assert.deepEqual(await axe(s.page, `reports (${kind})`), []);

      // narrowing to one class (the shell's class bar) gives one page
      await s.page.locator(tid('sis-class')).selectOption(P2);
      await s.page.waitForFunction(() => document.querySelectorAll('[data-testid="sis-report-page"]').length === 1);
      assert.match(await s.page.locator(tid('sis-rpt-scope')).textContent(), /^Class: Chemistry \(fixture\) P2/);
      await s.page.locator(tid('sis-class')).selectOption('');
      await s.page.waitForFunction(() => document.querySelectorAll('[data-testid="sis-report-page"]').length === 2);

      const { pdf, seen } = await printToPdf(s, () => {
        const root = document.getElementById('print-root');
        const bad = [];
        for (const el of root.querySelectorAll('.sis-report, .sis-report *')) {
          const cs = getComputedStyle(el);
          if (cs.color !== 'rgb(0, 0, 0)') bad.push(`${el.tagName}.${el.className} color ${cs.color}`);
          if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'rgb(255, 255, 255)') bad.push(`${el.tagName}.${el.className} background ${cs.backgroundColor}`);
        }
        return { bad, breaks: [...root.querySelectorAll('.sis-report__page')].map((p) => getComputedStyle(p).breakBefore),
          visible: [...document.body.children].filter((el) => el.id !== 'print-root' && getComputedStyle(el).display !== 'none').length,
          footer: getComputedStyle(root.querySelector('.sis-report__foot--print')).position, text: root.textContent };
      });
      assert.deepEqual(seen.bad, []);
      assert.deepEqual(seen.breaks, ['auto', 'page'], 'each class starts a new page');
      assert.equal(seen.visible, 0, 'only the report prints');
      assert.equal(seen.footer, 'fixed', 'the footer repeats on every printed page');
      assert.match(seen.text, /ChemSIS tutoring view: not an official grade\./);
      assert.ok(pdfPages(pdf) >= 2, `${pdfPages(pdf)} printed pages`);

      const [dl] = await Promise.all([s.page.waitForEvent('download'), s.page.locator(tid('sis-rpt-csv')).click()]);
      assert.match(dl.suggestedFilename(), fileRe);
      const text = fs.readFileSync(await dl.path(), 'utf8');
      assert.ok(text.startsWith('﻿'), 'UTF-8 with a BOM');
      // 10.3.0: the first row is a "# report | options" comment (one quoted cell: the dates have a comma), then the header.
      const [comment, ...lines] = text.slice(1).trim().split('\r\n');
      assert.match(comment, /^"?# /);
      assert.equal(lines[0], csvHead);
      if (kind === 'distribution') assert.equal(lines.length, 1 + 2 * 6);
      if (kind === 'tutoring') assert.equal(lines.length, 1 + 72);
      if (kind === 'missing') assert.equal(lines.length - 1, await preview(s).locator('.sis-report__item').count());
      assert.deepEqual(clean(s.errors), []);
    } finally { await s.close(); }
  });
}

// ----- Student reports: choose what to include (#132), and print without stray sheets -----
const ONE = 'student27.p2@example.test';
async function openOneStudent(s, query = '') {
  await s.page.goto(`${s.url}/?admin=true&app=sis&page=reports&class=${P2}&report=student&sscope=one${query}`);
  await s.page.locator(tid('sis-rpt-student-q')).fill(ONE.split('@')[0]);
  await s.page.locator(`${tid('sis-rpt-student-match')}[data-email="${ONE}"]`).click();
}
const blocks = (s, root) => s.page.locator(`${root} [data-block]`).evaluateAll((els) => els.map((e) => e.dataset.block));
const ALL_PARTS = ['profile', 'ec-progress', 'ec-final', 'missing', 'distribution', 'completion', 'final', 'standings', 'tutoring'];

test('Student reports: the whole report of one student prints on one sheet, the page number inside the reserved footer space', async () => {
  const s = await session();
  try {
    await openOneStudent(s);
    await preview(s).first().waitFor();
    assert.deepEqual(await blocks(s, tid('sis-rpt-preview')), ALL_PARTS, 'every part by default');
    const { pdf, seen } = await printToPdf(s, () => ({
      screenFoot: [...document.querySelectorAll('#print-root .sis-report__foot--screen')].map((e) => getComputedStyle(e).display),
      pageno: [...document.querySelectorAll('#print-root .sis-report__pageno')].filter((e) => getComputedStyle(e).display !== 'none' && e.offsetParent)
        .map((e) => [e.closest('.sis-report__space') !== null, e.textContent]),
      frame: ['head', 'space'].map((k) => { const el = document.querySelector(`#print-root .sis-report__${k}`); const cs = getComputedStyle(el); return [cs.display, cs.breakInside]; }),
    }));
    // Before #132 the "Page 1 of 1" line spilled onto a second, nearly blank sheet.
    assert.equal(pdfPages(pdf), 1, 'no sheet holds just the page number');
    assert.deepEqual(seen.screenFoot, ['none']);
    assert.deepEqual(seen.pageno, [[true, 'Page 1 of 1']]);
    assert.deepEqual(seen.frame, [['table-header-group', 'avoid'], ['table-footer-group', 'avoid']], 'header and footer space repeat on every sheet');
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('Student reports: Include only Extra credit progress, so the page, the print and the CSV hold only that part', async () => {
  const s = await session();
  try {
    await openOneStudent(s);
    await preview(s).first().waitFor();
    const box = s.page.locator(tid('sis-rpt-parts'));
    assert.equal(await box.locator('legend').textContent(), 'Include');
    const ticks = box.locator('input[type="checkbox"]');
    assert.equal(await ticks.count(), ALL_PARTS.length);
    assert.deepEqual(await ticks.evaluateAll((els) => els.map((e) => e.checked)), ALL_PARTS.map(() => true));
    assert.equal(new URL(s.page.url()).searchParams.get('sparts'), null, 'all parts leave the address clean');
    // All and None line up: same height, same vertical center
    const [a, b] = await Promise.all([s.page.locator(tid('sis-rpt-parts-all')).boundingBox(), s.page.locator(tid('sis-rpt-parts-none')).boundingBox()]);
    assert.equal(Math.round(a.height), Math.round(b.height));
    assert.ok(Math.abs((a.y + a.height / 2) - (b.y + b.height / 2)) < 1);

    // None: a hint, and Print and CSV wait
    await s.page.locator(tid('sis-rpt-parts-none')).click();
    await s.page.locator(tid('sis-rpt-hint')).waitFor();
    assert.match(await s.page.locator(tid('sis-rpt-hint')).textContent(), /Tick at least one part to include\./);
    assert.equal(await s.page.locator(tid('sis-rpt-print')).isDisabled(), true);
    assert.equal(await s.page.locator(tid('sis-rpt-csv')).isDisabled(), true);
    assert.equal(new URL(s.page.url()).searchParams.get('sparts'), 'none');

    // Tick only Extra credit: progress
    await s.page.locator(tid('sis-rpt-part-ec-progress')).check();
    await s.page.locator(`${tid('sis-rpt-preview')} [data-block="ec-progress"]`).waitFor();
    assert.deepEqual(await blocks(s, tid('sis-rpt-preview')), ['ec-progress']);
    assert.match(await preview(s).first().locator(tid('sis-report-meta')).textContent(), /Includes\s*Extra credit: progress/);
    const url = new URL(s.page.url());
    assert.equal(url.searchParams.get('sparts'), 'ec-progress');
    assert.ok(!url.href.includes(ONE.split('@')[0]), 'the student stays out of the address');
    assert.equal(await s.page.locator(tid('sis-rpt-print')).isDisabled(), false);

    const { pdf, seen } = await printToPdf(s, () => [...document.querySelectorAll('#print-root [data-block]')].map((e) => e.dataset.block));
    assert.deepEqual(seen, ['ec-progress'], 'the print root has only that part');
    assert.equal(pdfPages(pdf), 1);

    const [dl] = await Promise.all([s.page.waitForEvent('download'), s.page.locator(tid('sis-rpt-csv')).click()]);
    const text = fs.readFileSync(await dl.path(), 'utf8');
    assert.match(text.split('\r\n')[0], /Includes: Extra credit: progress/);
    assert.ok(text.includes('\r\nExtra credit: progress\r\n'));
    for (const other of ['Profile summary', 'Missing work', 'Tutoring vs. grade']) assert.ok(!text.includes(`\r\n${other}\r\n`), `no ${other} in the CSV`);

    // A reload keeps the choice; All puts every part back and cleans the address
    await s.page.reload();
    await s.page.locator(`${tid('sis-rpt-preview')} [data-block="ec-progress"]`).waitFor();
    assert.equal(await s.page.locator(tid('sis-rpt-part-missing')).isChecked(), false);
    await s.page.evaluate(() => window.scrollTo(0, 0));
    assert.deepEqual(await axe(s.page, 'reports (student parts)'), []);
    await s.page.locator(tid('sis-rpt-parts-all')).click();
    await s.page.locator(`${tid('sis-rpt-preview')} [data-block="tutoring"]`).waitFor();
    assert.equal(new URL(s.page.url()).searchParams.get('sparts'), null);
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

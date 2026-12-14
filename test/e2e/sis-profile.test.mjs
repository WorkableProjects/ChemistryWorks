// ChemSIS Phase 8: the staff Student profile at ?admin=true&app=sis&page=students&student=<email>, on the real Apps Script code in the vm
// harness (seed fixture, "now" 2026-12-12). Opens from the Students list; notes add/edit/delete; accommodations; missing cost line; Totals; axe.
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
const ADA = 'student01.p2@example.test'; // three accommodations, one note, a missing unit test
const NONE = 'student02.p2@example.test'; // no accommodations

async function session(opts = {}) {
  const s = await newSession(env, opts);
  const g = makeSisGas();
  s.sis = { g, calls: [] };
  s.onGas = (b) => {
    if (!/^sis/.test(String(b.action))) return null;
    s.sis.calls.push(b);
    return g.staff(b);
  };
  await s.context.clock.setFixedTime(NOW);
  return s;
}
const direct = async (s, email, extra = '') => {
  await s.page.goto(`${s.url}/?admin=true&app=sis&page=students&student=${encodeURIComponent(email)}${extra}`);
  await s.page.locator(tid('sis-profile')).waitFor();
  await s.page.locator(tid('sis-profile-totals')).waitFor();
};

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

test('opens from the Students list and shows the header band, class summary, tutoring strip and trend state', async () => {
  const s = await session();
  try {
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=students`);
    await s.page.locator(tid('sis-students-table')).waitFor();
    await s.page.locator(tid('sis-students-search')).fill(ADA);
    await s.page.locator(`${tid('sis-student-row')}[data-email="${ADA}"] ${tid('sis-student-link')}`).click();
    await s.page.locator(tid('sis-profile')).waitFor();
    assert.match(s.page.url(), /student=student01\.p2%40example\.test/);
    assert.equal(await s.page.locator('h1').first().textContent(), 'Alfa Testerson');
    assert.equal(await s.page.locator(tid('sis-profile-email')).textContent(), ADA);
    assert.match(await s.page.locator(tid('sis-profile-band')).textContent(), /Period 2/);
    assert.equal(await s.page.locator(tid('sis-profile-class-row')).count(), 1);
    // Strip: 3 past sessions (present, late, no-show), 2 empty slots; the planned session is not shown.
    const tiles = s.page.locator(`${tid('sis-profile-summary')} ${tid('sis-strip')} li`);
    assert.equal(await tiles.count(), 5);
    assert.deepEqual(await s.page.locator(`${tid('sis-profile-summary')} ${tid('sis-strip')} li[data-status]`).evaluateAll((els) => els.map((e) => e.dataset.status)), ['present', 'late', 'absent']);
    // Trend: a sparkline with a sentence, or the "Needs 10 graded items" note: never both.
    const spark = await s.page.locator(`${tid('sis-profile-summary')} ${tid('sis-spark')}`).count() > 0 ? 1 : 0;
    const none = await s.page.locator(`${tid('sis-profile-summary')} ${tid('sis-spark-none')}`).count() > 0 ? 1 : 0;
    assert.equal(spark + none, 1);
    if (none) assert.equal(await s.page.locator(tid('sis-spark-none')).first().textContent(), 'Needs 10 graded items');
    else assert.match(await s.page.locator(tid('sis-spark')).first().getAttribute('aria-label'), /^Overall went from \d+\.\d\d% to \d+\.\d\d% over \d+ graded items$/);
    assert.ok(s.sis.calls.some((c) => c.action === 'sisGetStudent' && c.email === ADA));
  } finally { await s.close(); }
});

test('missing work lists each item with the cost line; no category items are not listed', async () => {
  const s = await session();
  try {
    await direct(s, ADA);
    const items = s.page.locator(tid('sis-missing-item'));
    assert.equal(await items.count(), 1);
    assert.match(await items.first().textContent(), /Unit 2 test/);
    assert.match(await items.first().textContent(), /\d+ days? late/);
    assert.match(await s.page.locator(tid('sis-missing-cost')).first().textContent(), /^Turning in Unit 2 test would raise Chemistry \(fixture\) P2 to \d+\.\d\d% \([A-F][+-]?\)$/);
    assert.equal(await s.page.locator(tid('sis-missing-item')).filter({ hasText: 'Moles practice set' }).count(), 0);
  } finally { await s.close(); }
});

test('Totals table: grouped like the syllabus, same numbers as the engine, Total row last', async () => {
  const s = await session();
  try {
    await direct(s, ADA);
    const t = s.page.locator(tid('sis-profile-totals'));
    assert.deepEqual(await t.locator('th[scope="rowgroup"]').allTextContents(), ['Assessments (55%)', 'Labs (30%)']);
    assert.equal(await t.locator('tbody tr[data-testid="sis-totals-row"]').count(), 5);
    const quizzes = t.locator('tr[data-category="cat_quizzes"]');
    assert.match(await quizzes.textContent(), /Quizzes.*20\.00%.*23.*30.*76\.66%/);
    assert.match(await t.locator(tid('sis-totals-total')).textContent(), /Total.*61\.23%/);
    assert.equal(await t.locator('tfoot .grade').getAttribute('data-grade'), 'D-');
    assert.deepEqual(await t.locator('thead th').allTextContents(), ['Category', 'Perc of grade', 'Points', 'Max', 'Perc', 'Grade']);
  } finally { await s.close(); }
});

test('accommodations: three on file for one student, "None on file" for another, staff-only label', async () => {
  const s = await session();
  try {
    await direct(s, ADA);
    const card = s.page.locator(tid('sis-accommodations'));
    assert.equal(await card.locator(tid('sis-acc-item')).count(), 3);
    assert.match(await card.textContent(), /Only staff see this/);
    assert.match(await card.textContent(), /All tests: Extra time 1\.5×, Read aloud/);
    assert.match(await card.textContent(), /FX-UNIT2: Reduced choices, Extension until 2026-11-21/);
    await direct(s, NONE);
    assert.equal(await s.page.locator(tid('sis-acc-none')).textContent(), 'None on file');
    assert.equal(await s.page.locator(tid('sis-acc-item')).count(), 0);
  } finally { await s.close(); }
});

test('tutor-only notes: add, edit, delete (with confirm); newest first; never sent to students', async () => {
  const s = await session();
  try {
    await direct(s, ADA);
    const notes = s.page.locator(tid('sis-note'));
    assert.equal(await notes.count(), 1);
    assert.match(await s.page.locator('.sis-notes').textContent(), /Students never see notes/);
    // Empty save is refused with a message.
    await s.page.locator(tid('sis-note-save')).click();
    assert.equal(await s.page.locator(tid('sis-note-error')).textContent(), 'Write a note first.');
    // Add
    await s.page.locator(tid('sis-note-input')).fill('Asked about retaking Unit 2 <b>after school</b>');
    await s.page.locator(tid('sis-note-save')).click();
    await s.page.waitForFunction(() => document.querySelectorAll('[data-testid="sis-note"]').length === 2);
    assert.match(await notes.first().textContent(), /Asked about retaking Unit 2 <b>after school<\/b>/, 'shown as text, not markup');
    assert.equal(await s.page.locator('.sis-notes b').count(), 0);
    assert.equal(await s.page.locator(tid('sis-note-input')).inputValue(), '');
    assert.ok(s.sis.calls.some((c) => c.action === 'sisSaveNote' && c.email === ADA && !c.id));
    // Edit the new note
    await notes.first().locator(tid('sis-note-edit')).click();
    await s.page.locator(tid('sis-note-edit-input')).fill('Retake booked for Tuesday');
    await s.page.locator(tid('sis-note-edit-save')).click();
    await s.page.waitForFunction(() => document.querySelector('[data-testid="sis-note-text"]')?.textContent === 'Retake booked for Tuesday');
    assert.equal(await notes.count(), 2);
    assert.ok(s.sis.calls.some((c) => c.action === 'sisSaveNote' && c.id && c.note === 'Retake booked for Tuesday'));
    // Delete asks first; Cancel keeps it
    await notes.first().locator(tid('sis-note-delete')).click();
    await s.page.locator(tid('sis-note-delete-cancel')).click();
    assert.equal(await notes.count(), 2);
    await notes.first().locator(tid('sis-note-delete')).click();
    await s.page.locator(tid('sis-note-delete-confirm')).click();
    await s.page.waitForFunction(() => document.querySelectorAll('[data-testid="sis-note"]').length === 1);
    assert.match(await notes.first().textContent(), /prefers working with a partner/);
    assert.ok(s.sis.calls.some((c) => c.action === 'sisSaveNote' && c.delete === true));
    // The backend keeps them private: the student's own record never has notes.
    assert.ok(!/"notes"/.test(JSON.stringify(s.sis.g.as(ADA, { action: 'sisMyRecord' }))));
  } finally { await s.close(); }
});

test('a failed note save shows an alert and keeps the text', async () => {
  const s = await session();
  try {
    await direct(s, ADA);
    const prev = s.onGas;
    s.onGas = (b) => (b.action === 'sisSaveNote' ? { result: 'error', error: 'server_error' } : prev(b));
    await s.page.locator(tid('sis-note-input')).fill('Keep me');
    await s.page.locator(tid('sis-note-save')).click();
    await s.page.locator(tid('sis-note-error')).waitFor({ state: 'visible' });
    assert.match(await s.page.locator(tid('sis-note-error')).textContent(), /Couldn’t save the note/);
    assert.equal(await s.page.locator(tid('sis-note-input')).inputValue(), 'Keep me');
  } finally { await s.close(); }
});

test('Print by topic opens Reports for this student and class; Back returns to the list', async () => {
  const s = await session();
  try {
    await direct(s, ADA);
    await s.page.locator(tid('sis-profile-print')).click();
    await s.page.locator(tid('sis-reports')).waitFor();
    const u = new URL(s.page.url());
    assert.equal(u.searchParams.get('page'), 'reports');
    assert.equal(u.searchParams.get('student'), ADA);
    assert.equal(u.searchParams.get('scope'), 'student');
    assert.equal(u.searchParams.get('class'), P2);
    await direct(s, ADA);
    await s.page.locator(tid('sis-profile-back')).click();
    await s.page.locator(tid('sis-students-table')).waitFor();
    assert.equal(new URL(s.page.url()).searchParams.get('student'), null);
  } finally { await s.close(); }
});

test('unknown student shows a not found state with a way back', async () => {
  const s = await session();
  try {
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=students&student=nobody%40example.test`);
    await s.page.getByText('Student not found').waitFor();
    await s.page.getByRole('button', { name: 'Back to students' }).click();
    await s.page.locator(tid('sis-students-table')).waitFor();
  } finally { await s.close(); }
});

test('phone: sections stack Missing work first, Totals become cards, no page scroll', async () => {
  const s = await session({ viewport: { width: 360, height: 800 } });
  try {
    await direct(s, ADA);
    const order = await s.page.evaluate(() => [...document.querySelectorAll('.sis-profile__grid > div > *')].sort((a, b) => Number(getComputedStyle(a).order) - Number(getComputedStyle(b).order)).map((e) => e.getAttribute('aria-labelledby') || e.dataset.testid));
    assert.deepEqual(order, ['sis-prof-missing', 'sis-prof-summary', 'sis-prof-totals', 'sis-prof-recent', 'sis-prof-acc', 'sis-notes-title']);
    assert.equal(await s.page.locator(tid('sis-profile-summary')).isVisible(), false);
    assert.equal(await s.page.locator(tid('sis-profile-summary-cards')).isVisible(), true);
    const wide = await s.page.evaluate(() => [...document.querySelectorAll('.sis-profile *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && e.offsetParent).slice(0, 5).map((e) => `${e.tagName}.${e.className && e.className.baseVal === undefined ? e.className : ''}`));
    assert.deepEqual(wide, []);
    assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  } finally { await s.close(); }
});

for (const theme of ['light', 'dark']) {
  test(`profile has no axe violations at 360, 768 and 1366 (${theme})`, async () => {
    const found = [];
    for (const width of [360, 768, 1366]) {
      const s = await session({ viewport: { width, height: 900 } });
      try {
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        await direct(s, ADA);
        await s.page.waitForTimeout(350);
        assert.equal(await s.page.evaluate(() => document.documentElement.dataset.theme), theme);
        found.push(...await axe(s.page, `${theme} ${width}`));
        await s.page.locator(tid('sis-note-input')).fill('x');
        await s.page.locator(tid('sis-note-edit')).first().click();
        found.push(...await axe(s.page, `${theme} ${width} editing`));
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

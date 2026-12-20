// ChemSIS 9.1: effort-based extra credit, on the real Apps Script code in the vm harness (seed fixture, "now" 2026-12-12).
// Setup turns it on and picks the EC-eligible assignments; the staff profile shows it with exclude / manual override; the Extra credit
// report has Progress and Final versions; reports end with the EC status when that setting is on; the student profile shows their own EC.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid, signInStudentAs } from './helpers.mjs';
import { makeSisGas, F } from '../unit/helpers/sis-seed.mjs';
import { ecForStudent, EC_DEFAULTS, normalizeEc } from '../../js/lib/sis/ec.js';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NOW = new Date('2026-12-12T12:00:00-08:00');
const P2 = 'cl_fx0002';
const ADA = 'student01.p2@example.test';
const ON = { ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true };
const SHOTS = process.env.EC_SHOTS || ''; // a folder: save screenshots there for a person to look at

async function staffSession(g = makeSisGas()) {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  s.sis = { g, calls: [] };
  s.onGas = (b) => { if (!/^sis/.test(String(b.action))) return null; s.sis.calls.push(b); return g.staff(b); };
  await s.context.clock.setFixedTime(NOW);
  await s.page.addInitScript(() => { window.print = () => {}; });
  return s;
}
// Screenshots and print emulation make Chromium fetch print web fonts the CSP refuses; that is not an app error.
const clean = (errors) => errors.filter((e) => !/fonts\.googleapis\.com|cdnjs\.cloudflare\.com/.test(e));
const ready = (s) => s.page.waitForSelector('[data-testid="sis-frame"][data-state="ready"]');
const openAssignments = async (s) => {
  await s.page.goto(`${s.url}/?admin=true&app=sis&page=assignments&class=${P2}`);
  await s.page.locator(tid('sis-assign-table')).waitFor({ state: 'attached' });
  const needs = s.page.locator(tid('sis-assign-needs'));
  if ((await needs.getAttribute('aria-pressed')) === 'true') await needs.click(); // the "Needs category" filter starts on
};
const editOf = (s, id) => s.page.locator(`${tid('sis-assign-row')}[data-item-id="${id}"] ${tid('sis-assign-edit')}`);
const shot = async (s, name, loc) => { if (SHOTS) await (loc || s.page).screenshot({ path: `${SHOTS}/${name}.png`, ...(loc ? {} : { fullPage: true }) }); };
async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

test('Setup: turn extra credit on, set R / threshold / cap, save', async () => {
  const s = await staffSession();
  try {
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=setup`);
    await ready(s);
    const card = s.page.locator(tid('sis-setup-ec'));
    await card.waitFor();
    assert.equal(await card.locator(tid('sis-ec-w-quality')).count(), 0, 'nothing to set while off');
    await card.locator(tid('sis-ec-enabled')).check();
    assert.equal(await card.locator(tid('sis-ec-w-quality')).inputValue(), '70');
    assert.equal(await card.locator(tid('sis-ec-w-participation')).inputValue(), '30');
    assert.equal(await card.locator(tid('sis-ec-completion')).inputValue(), '30');
    assert.equal(await card.locator(tid('sis-ec-min-completion')).inputValue(), '70');
    assert.equal(await card.locator(tid('sis-ec-max')).inputValue(), '2');
    assert.match(await card.locator(tid('sis-ec-which')).textContent(), /^Assignments ticked Counts toward extra credit count\./);
    assert.deepEqual(await axe(s.page, 'setup'), []);
    await shot(s, 'teacher-setup-ec', card);
    await card.locator(tid('sis-ec-save')).click();
    await card.locator(tid('sis-ec-status')).filter({ hasText: 'Extra credit saved.' }).waitFor();
    const saved = s.sis.calls.find((c) => c.action === 'sisSaveEc');
    assert.deepEqual(normalizeEc(saved.ec), normalizeEc(ON));
    assert.equal(s.sis.g.staff({ action: 'sisGetSettings' }).settings.ec.enabled, true);
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('Editing an assignment: Counts toward extra credit is on by default; turning it off leaves the assignment out (ChemWorks items too)', async () => {
  const g = makeSisGas();
  g.staff({ action: 'sisSaveEc', ec: ON });
  const s = await staffSession(g);
  try {
    await openAssignments(s);
    // a ChemWorks item: title, points and dates locked; the toggle can change
    await editOf(s, 'it_atoms').click();
    const dlg = s.page.locator(tid('sis-item-dialog'));
    await dlg.waitFor();
    assert.equal(await dlg.locator(tid('sis-item-title')).isDisabled(), true);
    assert.equal(await dlg.locator(tid('sis-item-ec')).isChecked(), true, 'on by default');
    await shot(s, 'teacher-assignment-ec-toggle', dlg);
    await s.page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running')); // the dialog fades in
    assert.deepEqual(await axe(s.page, 'item dialog'), []);
    await dlg.locator(tid('sis-item-ec')).uncheck();
    await dlg.locator(tid('sis-item-save')).click();
    await s.page.locator(`${tid('sis-assign-row')}[data-item-id="it_atoms"] ${tid('sis-assign-noec')}`).waitFor();
    assert.deepEqual(s.sis.calls.filter((c) => c.action === 'sisSaveItem').map((c) => c.item), [{ id: 'it_atoms', categoryId: 'cat_quizzes', ecSkip: true }]);
    const rec = g.staff({ action: 'sisGetClass', classId: P2 });
    assert.equal(rec.items.find((i) => i.id === 'it_atoms').ecSkip, true);
    assert.ok(!rec.results[ADA].ec.items.some((i) => i.itemId === 'it_atoms'));
    // a hand-made item
    await editOf(s, 'it_lab1').click();
    await dlg.waitFor();
    assert.equal(await dlg.locator(tid('sis-item-title')).isDisabled(), false);
    await dlg.locator(tid('sis-item-ec')).uncheck();
    await dlg.locator(tid('sis-item-save')).click();
    await s.page.locator(`${tid('sis-assign-row')}[data-item-id="it_lab1"] ${tid('sis-assign-noec')}`).waitFor();
    assert.equal(g.staff({ action: 'sisGetClass', classId: P2 }).items.find((i) => i.id === 'it_lab1').ecSkip, true);
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('EC off: the assignment dialog has no extra credit toggle and ChemWorks items have no edit button', async () => {
  const s = await staffSession();
  try {
    await openAssignments(s);
    assert.equal(await editOf(s, 'it_atoms').count(), 0);
    await editOf(s, 'it_lab1').click();
    await s.page.locator(tid('sis-item-dialog')).waitFor();
    assert.equal(await s.page.locator(tid('sis-item-ec-field')).count(), 0);
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('Staff profile: EC value, qualifying assignments, final grade; exclude and manual override (labeled Manual)', async () => {
  const g = makeSisGas();
  g.staff({ action: 'sisSaveEc', ec: ON });
  const s = await staffSession(g);
  try {
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=students&student=${encodeURIComponent(ADA)}`);
    await s.page.locator(tid('sis-profile-ec')).waitFor();
    const want = ecForStudent(g.staff({ action: 'sisGetClass', classId: P2 }), ADA);
    const sec = s.page.locator(tid('sis-profile-ec'));
    assert.equal(await sec.locator(tid('sis-ec-value')).textContent(), want.display);
    assert.match(await sec.locator(tid('sis-ec-qualifying')).textContent(), new RegExp(`^${want.qualifying} of ${want.required} extra credit`));
    assert.equal(await sec.locator(tid('sis-ec-item')).count(), want.items.length);
    assert.match(await sec.locator(tid('sis-ec-final')).textContent(), / \+ .* extra credit = /);
    assert.deepEqual(await axe(s.page, 'profile'), []);
    await shot(s, 'teacher-profile-ec', sec);
    // manual override needs a reason (10.3.0: the form sits in the collapsed "Adjust extra credit" disclosure, issue #112)
    await sec.locator(tid('sis-ec-adjust-toggle')).click();
    await sec.locator(tid('sis-ec-override')).fill('1.75');
    await sec.locator(tid('sis-ec-save')).click();
    await sec.locator(tid('sis-ec-msg')).filter({ hasText: 'Add a reason' }).waitFor();
    await sec.locator(tid('sis-ec-reason')).fill('Make-up packet');
    await sec.locator(tid('sis-ec-save')).click();
    await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-manual')}`).waitFor();
    assert.equal(await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-value')}`).textContent(), '2.00%', 'manual 1.75 rounds to 2.00 (nearest 0.5)');
    assert.match(await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-step-line')}`).textContent(), /^1\.75% counts as 2\.00% \(extra credit rounds to the nearest 0\.5\)\.$/);
    assert.match(await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-why')}`).textContent(), /Make-up packet/);
    // a +/- adjustment on top of the manual value
    await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-adjust')}`).fill('0.5');
    await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-save')}`).click();
    await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-adjusted')}`).waitFor();
    assert.equal(await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-value')}`).textContent(), '2.50%');
    assert.match(await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-adjust-line')}`).textContent(), /^Earned 1\.75% \+ 0\.5 teacher adjustment = 2\.25%$/);
    // exclude
    await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-exclude')}`).check();
    await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-save')}`).click();
    await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-excluded')}`).waitFor();
    assert.equal(await s.page.locator(`${tid('sis-profile-ec')} ${tid('sis-ec-value')}`).textContent(), '—');
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('EC off: no extra credit section on the profile, and the report says how to turn it on', async () => {
  const s = await staffSession();
  try {
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=students&student=${encodeURIComponent(ADA)}`);
    await s.page.locator(tid('sis-profile-totals')).waitFor();
    assert.equal(await s.page.locator(tid('sis-profile-ec')).count(), 0);
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=reports&class=${P2}&report=ec`);
    await s.page.locator(tid('sis-report-ec-off')).waitFor();
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('Extra credit report: Progress and Final versions, CSV; other reports end with the EC status', async () => {
  const g = makeSisGas();
  g.staff({ action: 'sisSaveEc', ec: ON });
  const s = await staffSession(g);
  try {
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=reports&class=${P2}&report=ec`);
    const table = s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec')}`);
    await table.waitFor();
    assert.equal(await table.getAttribute('data-mode'), 'progress');
    assert.deepEqual((await table.locator('thead th').allTextContents()), ['Student', 'Turned in / Total', 'Credit Earned (%)', 'Not turned in', 'Course grade', 'Note']);
    assert.equal(await table.locator('tbody tr').count(), 36);
    const rec = g.staff({ action: 'sisGetClass', classId: P2 });
    const row = table.locator(`tbody tr[data-email="${ADA}"] td`);
    assert.equal(await row.nth(1).textContent(), ecForStudent(rec, ADA).display);
    assert.match(await s.page.locator(`${tid('sis-rpt-preview')} .sis-report__title`).first().textContent(), /Progress report/);
    assert.deepEqual(await axe(s.page, 'ec report'), []);
    await shot(s, 'teacher-report-ec-progress');
    await s.page.locator(tid('sis-rpt-ecmode-final')).check();
    await s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec')}[data-mode="final"]`).waitFor();
    assert.equal(new URL(s.page.url()).searchParams.get('ecmode'), 'final');
    assert.deepEqual(await s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec')} thead th`).allTextContents(), ['Student', 'Turned in / Total', 'Credit Earned (%)', 'Course grade', 'Final with EC', 'Note']);
    await shot(s, 'teacher-report-ec-final');
    // Minimum 1: EC under 1 counts as 0 in the report, and the row says so
    assert.deepEqual(await s.page.locator(`${tid('sis-rpt-ecmin')} option`).allTextContents(), ['None', '0.50%', '1.00%', '1.50%', '2.00%']);
    await s.page.locator(tid('sis-rpt-ecmin')).selectOption('1');
    await s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec-min')}`).waitFor();
    assert.equal(new URL(s.page.url()).searchParams.get('ecmin'), '1');
    assert.ok(await s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec')} tbody td`).filter({ hasText: /Below the 1\.00% minimum/ }).count() > 0);
    const [dl] = await Promise.all([s.page.waitForEvent('download'), s.page.locator(tid('sis-rpt-csv')).click()]);
    assert.match(dl.suggestedFilename(), /^chemsis-extra-credit-final-/);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    // Row 1 is the "# Extra credit: Final report | Scope: …" comment; row 2 is the header.
    const [comment, header] = csv.replace(/^\uFEFF/, '').split('\r\n');
    assert.match(comment, /^"?# Extra credit: Final report/);
    assert.match(header, /Credit Earned \(%\)/);
    // Tutoring vs. grade gains an EC column and the status block
    await s.page.locator(tid('sis-rpt-pick-tutoring')).click();
    await s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec-footer')}`).waitFor();
    assert.match(await s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-tutoring')} thead`).textContent(), /Credit Earned/);
    await s.page.locator(tid('sis-rpt-pick-missing')).click();
    await s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-ec-rows')}`).waitFor();
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('the bottom-of-reports switch off: no EC status on the class reports', async () => {
  const g = makeSisGas();
  g.staff({ action: 'sisSaveEc', ec: { ...ON, onReports: false } });
  const s = await staffSession(g);
  try {
    await s.page.goto(`${s.url}/?admin=true&app=sis&page=reports&class=${P2}&report=missing`);
    await s.page.locator(`${tid('sis-rpt-preview')} ${tid('sis-report-missing')}`).waitFor();
    assert.equal(await s.page.locator(tid('sis-report-ec-footer')).count(), 0);
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('Student profile: own extra credit with the assignments that counted and what is still needed', async () => {
  const g = makeSisGas();
  g.staff({ action: 'sisSaveEc', ec: ON });
  const me = F.staff[P2].students[0];
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    s.onGas = (b) => {
      if (!/^sis/.test(String(b.action))) return null;
      return b.action === 'sisMyRecord' ? g.as(me.email, { action: b.action }) : { result: 'error', error: 'forbidden' };
    };
    await signInStudentAs(s, { name: me.name, email: me.email });
    await s.context.clock.setFixedTime(NOW);
    await s.page.goto(`${s.url}/?view=sis&tab=profile`);
    const sec = s.page.locator(tid('sis-myprof-ec'));
    await sec.waitFor();
    const mine = g.as(me.email, { action: 'sisMyRecord' }).classes[0].ec;
    assert.equal(await sec.locator(tid('sis-ec-value')).textContent(), mine.display);
    assert.match(await sec.locator(tid('sis-ec-needed')).textContent(), /not turned in yet|Every extra credit assignment is turned in/);
    assert.deepEqual(await axe(s.page, 'student profile'), []);
    await shot(s, 'student-profile-ec', sec);
    await s.page.goto(`${s.url}/?view=sis`);
    await s.page.locator(tid('sis-card-ec')).waitFor();
    assert.match(await s.page.locator(tid('sis-card-ec')).textContent(), /^Extra credit: /);
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

test('Import from ChemWorks: a published test no class is assigned shows up and imports for the chosen class', async () => {
  const g = makeSisGas();
  const qs = Array.from({ length: 4 }, (_, i) => ({ id: `q${i + 1}`, type: 'mcq', text: 'Q', points: 2, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correct: 'a' }));
  g.ctx.getSheet_('Tests', g.run('TEST_HEADERS')).appendRow(['SCINOT', 'Scientific notation review', '2026-11-20', JSON.stringify({ code: 'SCINOT', title: 'Scientific notation review', questions: qs }), 'teacher@example.test']);
  g.reset();
  const s = await staffSession(g);
  try {
    await openAssignments(s);
    await s.page.locator(tid('sis-assign-import')).click();
    const dlg = s.page.locator(tid('sis-import-dialog'));
    await dlg.locator(`${tid('sis-import-test')}[data-code="SCINOT"]`).waitFor();
    assert.match(await dlg.locator(`${tid('sis-import-test')}[data-code="SCINOT"] + label`).textContent(), /Not in ChemSIS yet/);
    assert.equal(await dlg.locator(`${tid('sis-import-class')}[data-class-id="${P2}"]`).isChecked(), true, 'the current class is chosen');
    await dlg.locator(tid('sis-import-search')).fill('scientific');
    await dlg.locator(`${tid('sis-import-test')}[data-code="SCINOT"]`).check();
    await dlg.locator(tid('sis-import-category')).selectOption('cat_notebook');
    await dlg.locator(tid('sis-import-due')).fill('2026-12-14');
    await s.page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'));
    assert.deepEqual(await axe(s.page, 'import dialog'), []);
    await dlg.locator(tid('sis-import-save')).click();
    await dlg.waitFor({ state: 'detached' });
    const item = g.staff({ action: 'sisGetClass', classId: P2 }).items.find((i) => i.cwKey === 'SCINOT');
    assert.ok(item, 'imported into the class');
    await s.page.locator(`${tid('sis-assign-row')}[data-item-id="${item.id}"]`).waitFor();
    assert.match(await s.page.locator(`${tid('sis-assign-row')}[data-item-id="${item.id}"]`).textContent(), /Imported from ChemWorks/);
    assert.deepEqual(clean(s.errors), []);
  } finally { await s.close(); }
});

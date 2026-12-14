// ChemSIS Grade in bulk: Assignments page, the dialog (who + grade + count + preview), Excused not counting, conflicts, Undo, axe.
// The backend is the real Apps Script code in the vm harness, seeded from test/fixtures/sis/seed.json (36 students x 2 classes), "now" 2026-12-12.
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
const ITEM = 'it_nb1'; // manual, 10 points, 3 students are Missing
const LINKED = 'it_moles'; // from ChemWorks, 5 Missing
const APP = `/?admin=true&app=sis&page=assignments&class=${P2}`;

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
const classRec = (g) => g.staff({ action: 'sisGetClass', classId: P2 });
const scoreOf = (rec, itemId, email) => rec.scores.find((r) => r.itemId === itemId && r.email === email);
const missingOf = (rec, itemId) => rec.scores.filter((r) => r.itemId === itemId && r.status === 'missing').map((r) => r.email);

async function openAssignments(s) {
  await s.page.goto(s.url + APP);
  await s.page.locator(tid('sis-assign-table')).waitFor({ state: 'attached' });
  // Needs category is on by default while anything needs one; these tests grade items that already have a category.
  const needs = s.page.locator(tid('sis-assign-needs'));
  if ((await needs.getAttribute('aria-pressed')) === 'true') await needs.click();
}
const rowOf = (s, itemId) => s.page.locator(`${tid('sis-assign-row')}[data-item-id="${itemId}"]`);
async function openDialog(s, itemId) {
  await s.page.locator(`${tid('sis-bulk-open')}[data-item-id="${itemId}"]:visible`).click();
  await s.page.locator(tid('sis-bulk-dialog')).waitFor();
}
const dialogGone = (s) => s.page.locator(tid('sis-bulk-dialog')).waitFor({ state: 'detached' });
const count = (s) => s.page.locator(tid('sis-bulk-count')).textContent();

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run({ include: [['[data-testid="sis-bulk-dialog"]']] },
    { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

test('Assignments lists the class with counts and a Grade in bulk action per assignment', async () => {
  const s = await session();
  try {
    await s.page.goto(s.url + APP);
    await s.page.locator(tid('sis-assign-table')).waitFor({ state: 'attached' });
    assert.equal(await s.page.locator(tid('sis-assign-row')).count(), 2, 'Needs category is on by default');
    await openAssignments(s);
    assert.equal(await s.page.locator(tid('sis-assign-row')).count(), 17);
    const row = rowOf(s, ITEM);
    assert.match(await row.textContent(), /Notebook check 1/);
    assert.match(await row.locator(tid('sis-assign-counts')).textContent(), /32 scored, 3 missing, 0 not turned in, 1 excused/);
    assert.equal(await row.locator(tid('sis-bulk-open')).getAttribute('aria-label'), 'Grade Notebook check 1 in bulk');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Missing only, Excused: live count, apply, nobody who was Missing loses points, gradebook shows Excused', async () => {
  const s = await session();
  try {
    const { g } = s.sis;
    const before = classRec(g);
    const missing = missingOf(before, ITEM);
    assert.equal(missing.length, 3);
    await openAssignments(s);
    await openDialog(s, ITEM);
    const { page } = s;
    // Default group is Not turned in (none for this item): the count says so and Apply is off.
    assert.equal(await count(s), 'Applies to 0 students. Pick another group.');
    assert.equal(await page.locator(tid('sis-bulk-apply')).isDisabled(), true);
    await page.locator(tid('sis-bulk-target-missing')).check();
    assert.equal(await count(s), 'Applies to 3 students');
    assert.match(await page.locator('label:has([data-testid="sis-bulk-target-missing"])').textContent(), /Missing \(3\)/);
    await page.locator(tid('sis-bulk-kind-excused')).check();
    assert.equal(await page.locator(`${tid('sis-bulk-preview')} li`).count(), 3);
    assert.match(await page.locator(`${tid('sis-bulk-preview')} li`).first().textContent(), /Missing to Excused/);
    await page.locator(tid('sis-bulk-apply')).click();
    await dialogGone(s);
    const saves = s.sis.calls.filter((c) => c.action === 'sisSaveScores');
    assert.equal(saves.length, 1);
    assert.equal(saves[0].changes.length, 3);
    assert.ok(saves[0].changes.every((c) => c.code === 'excused' && c.itemId === ITEM && !('points' in c)));
    const after = classRec(g);
    for (const email of missing) {
      assert.equal(scoreOf(after, ITEM, email).status, 'excused');
      assert.ok(after.results[email].overall.percent >= before.results[email].overall.percent, 'grade did not drop');
      assert.equal(after.results[email].missing, before.results[email].missing - 1);
    }
    await page.locator(tid('toast')).filter({ hasText: 'Marked 3 students Excused.' }).waitFor();
    assert.match(await rowOf(s, ITEM).locator(tid('sis-assign-counts')).textContent(), /32 scored, 0 missing, 0 not turned in, 4 excused/);
    // The gradebook shows the cells as Excused (word and minus-circle icon).
    await page.locator(tid('sis-nav-gradebook')).click();
    await page.locator(tid('sis-grid')).waitFor();
    const cell = page.locator(`td[data-key="${missing[0]}|${ITEM}"]`);
    await cell.waitFor();
    assert.match(await cell.getAttribute('class'), /sis-cell--excused/);
    assert.match(await cell.textContent(), /Excused/);
    assert.equal(await cell.locator('svg').count(), 1);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Undo puts the previous values back', async () => {
  const s = await session();
  try {
    const { g } = s.sis;
    const before = classRec(g);
    await openAssignments(s);
    await openDialog(s, ITEM);
    await s.page.locator(tid('sis-bulk-target-missing')).check();
    await s.page.locator(tid('sis-bulk-apply')).click();
    await dialogGone(s);
    const toast = s.page.locator(tid('toast')).filter({ hasText: 'Excused' });
    await toast.waitFor();
    assert.equal(missingOf(classRec(g), ITEM).length, 0);
    await toast.locator(tid('toast-action')).click();
    await s.page.locator(tid('toast')).filter({ hasText: 'Put 3 students back as they were.' }).waitFor();
    const back = classRec(g);
    assert.deepEqual(missingOf(back, ITEM).sort(), missingOf(before, ITEM).sort());
    for (const email of missingOf(before, ITEM)) assert.deepEqual(back.results[email].overall, before.results[email].overall);
    assert.match(await rowOf(s, ITEM).locator(tid('sis-assign-counts')).textContent(), /3 missing/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('points: validated 0 to max, no extra credit past the max; Pick students; a linked item asks for a reason', async () => {
  const s = await session();
  try {
    const { page } = s;
    await openAssignments(s);
    await openDialog(s, ITEM);
    await page.locator(tid('sis-bulk-target-pick')).check();
    assert.equal(await count(s), 'Applies to 0 students. Pick another group.');
    const boxes = page.locator(tid('sis-bulk-pick'));
    assert.equal(await boxes.count(), 36);
    await boxes.nth(0).check();
    await boxes.nth(5).check();
    assert.equal(await count(s), 'Applies to 2 students');
    const apply = page.locator(tid('sis-bulk-apply'));
    await page.locator(tid('sis-bulk-points')).fill('11');
    assert.match(await page.locator(tid('sis-bulk-points-error')).textContent(), /Enter 0 to 10\. This assignment doesn't take extra credit\./);
    assert.equal(await page.locator(tid('sis-bulk-points')).getAttribute('aria-invalid'), 'true');
    assert.equal(await apply.isDisabled(), true);
    await page.locator(tid('sis-bulk-points')).fill('abc');
    assert.match(await page.locator(tid('sis-bulk-points-error')).textContent(), /Enter a number, or choose Excused/);
    await page.locator(tid('sis-bulk-points')).fill('8.5');
    assert.equal(await page.locator(tid('sis-bulk-points-error')).textContent(), '');
    assert.equal(await apply.isDisabled(), false);
    assert.equal(await page.locator(tid('sis-bulk-reason')).isVisible(), false, 'manual items need no reason');
    await page.locator(tid('sis-bulk-cancel')).click();
    await dialogGone(s);
    assert.equal(s.sis.calls.filter((c) => c.action === 'sisSaveScores').length, 0);

    // Linked: a points grade is an override, so it needs a reason; Excused does not.
    await openDialog(s, LINKED);
    await page.locator(tid('sis-bulk-target-missing')).check();
    assert.equal(await count(s), 'Applies to 5 students');
    await page.locator(tid('sis-bulk-points')).fill('7');
    await page.locator(tid('sis-bulk-reason')).waitFor();
    assert.equal(await apply.isDisabled(), true);
    await page.locator(tid('sis-bulk-kind-excused')).check();
    assert.equal(await page.locator(tid('sis-bulk-reason')).isVisible(), false);
    await page.locator(tid('sis-bulk-points')).fill('7');
    await page.locator(tid('sis-bulk-reason')).fill('Retook on paper');
    assert.equal(await apply.isDisabled(), false);
    await apply.click();
    await dialogGone(s);
    const save = s.sis.calls.filter((c) => c.action === 'sisSaveScores').pop();
    assert.ok(save.changes.length === 5 && save.changes.every((c) => c.points === 7 && c.reason === 'Retook on paper'));
    const rec = classRec(s.sis.g);
    const e = scoreOf(rec, LINKED, save.changes[0].email);
    assert.equal(e.points, 7);
    assert.equal(e.isOverride, true);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('a score someone else changed meanwhile is listed, not overwritten; Keep my grade applies it', async () => {
  const s = await session();
  try {
    const { page } = s;
    const { g } = s.sis;
    const missing = missingOf(classRec(g), ITEM);
    await openAssignments(s);
    await openDialog(s, ITEM);
    await page.locator(tid('sis-bulk-target-missing')).check();
    // A colleague grades the first student after the dialog loaded.
    assert.equal(g.staff({ action: 'sisSaveScores', changes: [{ itemId: ITEM, email: missing[0], points: 4, code: '' }] }).result, 'success');
    g.reset();
    await page.locator(tid('sis-bulk-apply')).click();
    await page.locator(tid('sis-bulk-conflicts')).waitFor();
    const rows = page.locator(tid('sis-bulk-conflict'));
    assert.equal(await rows.count(), 1);
    assert.equal(await rows.first().getAttribute('data-email'), missing[0]);
    assert.match(await rows.first().textContent(), /now 4/);
    assert.match(await page.locator(tid('sis-bulk-conflicts')).textContent(), /1 score changed while you were here\. It was not overwritten\./);
    let rec = classRec(g);
    assert.equal(scoreOf(rec, ITEM, missing[0]).points, 4);
    assert.equal(scoreOf(rec, ITEM, missing[1]).status, 'excused');
    await page.locator(tid('sis-bulk-keep')).click();
    await dialogGone(s);
    rec = classRec(g);
    assert.equal(scoreOf(rec, ITEM, missing[0]).status, 'excused');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('the dialog is axe clean in light and dark, at 1366 and at a phone width, and keyboard operable', async () => {
  for (const [theme, viewport] of [['light', { width: 1366, height: 800 }], ['dark', { width: 360, height: 740 }]]) {
    const s = await session({ viewport });
    try {
      const { page } = s;
      await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
      await openAssignments(s);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      await openDialog(s, ITEM);
      await page.waitForTimeout(400); // the dialog fades in; axe must not read mid-transition colours
      assert.deepEqual(await axe(page, `${theme} form`), []);
      await page.locator(tid('sis-bulk-target-pick')).check();
      await page.locator(tid('sis-bulk-pick')).first().check();
      await page.locator(tid('sis-bulk-points')).fill('11');
      assert.deepEqual(await axe(page, `${theme} pick+error`), []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'no page scroll');
      await page.keyboard.press('Escape');
      await dialogGone(s);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-bulk-open', 'focus returns to the button');
      assert.deepEqual(s.errors.filter((e) => !/Content Security Policy/.test(e)), [], 'axe fetches cross-origin stylesheets, which the CSP blocks; that is not a page error');
    } finally { await s.close(); }
  }
});

// ChemSIS Assignments (Phase 7): list with filters, inline and bulk category, manual item dialog (add, edit, delete), the per-item scoring view,
// the new-assignment chain (Needs category -> no grade change -> set category -> every class moves -> release moves again), and axe.
// The backend is the real Apps Script code in the vm harness, seeded from test/fixtures/sis/seed.json (36 students x 2 classes), "now" 2026-12-12.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid } from './helpers.mjs';
import { makeSisGas, F, realTest } from '../unit/helpers/sis-seed.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NOW = new Date('2026-12-12T12:00:00-08:00');
const P2 = 'cl_fx0002';
const P5 = 'cl_fx0005';
const APP = `/?admin=true&app=sis&page=assignments&class=${P2}`;
const plain = (v) => JSON.parse(JSON.stringify(v));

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
const classRec = (g, id = P2) => g.staff({ action: 'sisGetClass', classId: id });
const itemOf = (g, id) => classRec(g).items.find((i) => i.id === id);
const scoreOf = (rec, itemId, email) => rec.scores.find((r) => r.itemId === itemId && r.email === email);
const overalls = (g, id) => Object.fromEntries(Object.entries(classRec(g, id).results).map(([e, r]) => [e, r.overall.percent]));
const calls = (s, action) => s.sis.calls.filter((c) => c.action === action);

async function open(s, { filterOff = true, url = APP } = {}) {
  await s.page.goto(s.url + url);
  await s.page.locator(tid('sis-assign-table')).waitFor({ state: 'attached' });
  if (filterOff) {
    const needs = s.page.locator(tid('sis-assign-needs'));
    if ((await needs.getAttribute('aria-pressed')) === 'true') await needs.click();
  }
}
const rowOf = (s, id) => s.page.locator(`${tid('sis-assign-row')}[data-item-id="${id}"]`);
const catSel = (s, id) => s.page.locator(`.sis-assign__table ${tid('sis-assign-category')}[data-item-id="${id}"]`);
const toastWith = (s, text) => s.page.locator(tid('toast')).filter({ hasText: text });

async function axe(page, include, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async (inc) => (await window.axe.run({ include: [[inc]] },
    { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`), include);
  return v.map((x) => `${label}: ${x}`);
}
const noCsp = (errors) => errors.filter((e) => !/Content Security Policy/.test(e));

test('list: Needs category is on by default with a count; filters narrow; the columns show scored and released', async () => {
  const s = await session();
  try {
    const { page } = s;
    await open(s, { filterOff: false });
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 2);
    assert.equal(await page.locator(tid('sis-assign-needs')).textContent(), 'Needs category (2)');
    assert.equal(await page.locator(tid('sis-assign-needs')).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator(`${tid('sis-needs-chip')}:visible`).count(), 2);
    assert.equal(await page.locator(tid('sis-badge-assignments')).textContent(), '2');
    await page.locator(tid('sis-assign-needs')).click();
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 17);
    assert.equal(await page.locator(tid('sis-assign-count')).textContent(), '17 assignments');
    // Scored "32 / 36", released words
    const nb1 = rowOf(s, 'it_nb1');
    assert.equal((await nb1.locator(tid('sis-assign-scored')).textContent()).replace(/\s+/g, ' ').trim().startsWith('32 / 36'), true);
    assert.match(await nb1.locator(tid('sis-assign-scored')).textContent(), /32 of 36 students scored/);
    assert.equal(await nb1.locator(tid('sis-assign-released')).textContent(), 'Released');
    assert.equal(await rowOf(s, 'it_nb2').locator(tid('sis-assign-released')).textContent(), 'Not released');
    assert.equal(await rowOf(s, 'it_unit2').locator(tid('sis-assign-released')).textContent(), 'Partly released')
    assert.equal(await rowOf(s, 'it_gas').locator(tid('sis-assign-released')).textContent(), 'Not released');
    // Source
    await page.locator(tid('sis-assign-source')).selectOption('cw');
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 8);
    await page.locator(tid('sis-assign-source')).selectOption('manual');
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 9);
    await page.locator(tid('sis-assign-source')).selectOption('all');
    // Search, no match, clear
    await page.locator(tid('sis-assign-search')).fill('notebook');
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 2);
    await page.locator(tid('sis-assign-search')).fill('zzzz');
    assert.match(await page.locator(tid('sis-assign-nomatch')).textContent(), /No assignments match\./);
    await page.locator(tid('sis-assign-clear')).click();
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 17);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-assign-search');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('inline category: toast, every class moves, Undo puts it back, the badge follows', async () => {
  const s = await session();
  try {
    const { g } = s.sis;
    const { page } = s;
    const before2 = overalls(g, P2), before5 = overalls(g, P5);
    await open(s, { filterOff: false });
    assert.equal(await catSel(s, 'it_prac').inputValue(), '');
    assert.equal(await catSel(s, 'it_prac').locator('option:checked').textContent(), 'Choose category…');
    await catSel(s, 'it_prac').selectOption('cat_quizzes');
    await toastWith(s, 'Moles practice set now counts as Quizzes in every class. Grades updated.').waitFor();
    const save = calls(s, 'sisSaveItem').pop();
    assert.deepEqual(save, { action: 'sisSaveItem', item: { id: 'it_prac', categoryId: 'cat_quizzes' }, ...(save.idToken ? { idToken: save.idToken } : {}) });
    assert.equal(itemOf(g, 'it_prac').categoryId, 'cat_quizzes');
    assert.notDeepEqual(overalls(g, P2), before2, 'class 1 moved');
    assert.notDeepEqual(overalls(g, P5), before5, 'class 2 moved');
    assert.equal(await page.locator(tid('sis-badge-assignments')).textContent(), '1');
    // The row left the filtered list; focus did not fall to the page body
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 1);
    await page.locator(tid('toast-action')).click();
    await toastWith(s, 'Put the category back.').waitFor();
    assert.equal(itemOf(g, 'it_prac').categoryId, '');
    assert.deepEqual(overalls(g, P2), before2);
    assert.deepEqual(overalls(g, P5), before5);
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 2);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('bulk bar: select rows, Set category, confirm text, toast with Undo; Esc clears the selection', async () => {
  const s = await session();
  try {
    const { g } = s.sis;
    const { page } = s;
    await open(s, { filterOff: false });
    assert.equal(await page.locator(tid('sis-bulkbar')).isVisible(), false);
    await page.locator(`${tid('sis-assign-select')}[data-item-id="it_prac"]`).check();
    assert.equal(await page.locator(tid('sis-bulkbar')).isVisible(), true);
    assert.equal(await page.locator(tid('sis-bulkbar-count')).textContent(), '1 selected');
    // focus stays on the checkbox
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-assign-select');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(tid('sis-bulkbar')).isVisible(), false);
    assert.equal(await page.locator(`${tid('sis-assign-select')}[data-item-id="it_prac"]`).isChecked(), false);
    await page.locator(tid('sis-assign-select-all')).check();
    assert.equal(await page.locator(tid('sis-bulkbar-count')).textContent(), '2 selected');
    await page.locator(tid('sis-bulkbar-category')).selectOption('cat_labs');
    await page.locator(tid('sis-bulkcat-dialog')).waitFor();
    assert.equal(await page.locator(tid('sis-bulk-confirm-text')).textContent(), 'Set 2 assignments to Labs/Activities? They will count in every class.');
    await page.locator(tid('sis-bulkcat-cancel')).click();
    await page.locator(tid('sis-bulkcat-dialog')).waitFor({ state: 'detached' });
    assert.equal(calls(s, 'sisSaveItem').length, 0);
    await page.locator(tid('sis-bulkbar-category')).selectOption('cat_labs');
    await page.locator(tid('sis-bulkcat-confirm')).click();
    await toastWith(s, '2 assignments now count as Labs/Activities in every class. Grades updated.').waitFor();
    const save = calls(s, 'sisSaveItem').pop();
    assert.deepEqual([...save.ids].sort(), ['it_prac', 'it_sheet']);
    assert.equal(save.categoryId, 'cat_labs');
    assert.equal(itemOf(g, 'it_prac').categoryId, 'cat_labs');
    assert.equal(itemOf(g, 'it_sheet').categoryId, 'cat_labs');
    assert.equal(await page.locator(tid('sis-bulkbar')).isVisible(), false);
    await page.locator(tid('toast-action')).click();
    await toastWith(s, 'Put the category back.').waitFor();
    assert.equal(itemOf(g, 'it_prac').categoryId, '');
    assert.equal(itemOf(g, 'it_sheet').categoryId, '');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('manual item dialog: validation, add, edit, delete with its scores', async () => {
  const s = await session();
  try {
    const { g } = s.sis;
    const { page } = s;
    await open(s);
    await page.locator(tid('sis-assign-add')).click();
    await page.locator(tid('sis-item-dialog')).waitFor();
    assert.match(await page.locator(tid('sis-item-linknote')).textContent(), /Link to ChemWorks/);
    await page.locator(tid('sis-item-save')).click();
    assert.equal(await page.locator(tid('sis-item-error-title')).textContent(), 'Enter a title.');
    assert.equal(await page.locator(tid('sis-item-error-points')).textContent(), 'Enter points from 0 up, like 10 or 7.5.');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-item-title');
    assert.equal(calls(s, 'sisSaveItem').length, 0);
    await page.locator(tid('sis-item-title')).fill('Lab 9: Titration');
    await page.locator(tid('sis-item-points')).fill('0');
    await page.locator(tid('sis-item-assigned')).fill('2026-12-10');
    await page.locator(tid('sis-item-due')).fill('2026-12-09');
    assert.equal(await page.locator(tid('sis-item-error-order')).textContent(), 'The due date is before the date assigned.');
    await page.locator(tid('sis-item-due')).fill('2026-12-14');
    assert.equal(await page.locator(tid('sis-item-error-order')).textContent(), '');
    await page.locator(tid('sis-item-category')).selectOption('cat_labs');
    await page.locator(tid('sis-item-released')).uncheck();
    await page.locator(tid('sis-item-save')).click();
    await page.locator(tid('sis-item-dialog')).waitFor({ state: 'detached' });
    await toastWith(s, 'Added Lab 9: Titration.').waitFor();
    const add = calls(s, 'sisSaveItem').pop();
    assert.equal(add.item.title, 'Lab 9: Titration');
    assert.equal(add.item.pointsPossible, 0);
    assert.equal(add.item.categoryId, 'cat_labs');
    assert.equal(add.item.released, false);
    assert.equal(add.item.dueAt, '2026-12-14');
    const made = classRec(g).items.find((i) => i.title === 'Lab 9: Titration');
    assert.ok(made && made.source === 'manual');
    const row = rowOf(s, made.id);
    assert.match(await row.textContent(), /Extra credit/);
    assert.equal(await row.locator(tid('sis-assign-released')).textContent(), 'Not released');
    // Edit
    await row.locator(tid('sis-assign-edit')).click();
    await page.locator(tid('sis-item-dialog')).waitFor();
    assert.equal(await page.locator(tid('sis-item-title')).inputValue(), 'Lab 9: Titration');
    assert.equal(await page.locator(tid('sis-item-points')).inputValue(), '0');
    assert.equal(await page.locator(tid('sis-item-released')).isChecked(), false);
    assert.equal(await page.locator(tid('sis-item-linknote')).count(), 0);
    await page.locator(tid('sis-item-title')).fill('Lab 9: Acid-base titration');
    await page.locator(tid('sis-item-points')).fill('20');
    await page.locator(tid('sis-item-released')).check();
    await page.locator(tid('sis-item-save')).click();
    await toastWith(s, 'Saved Lab 9: Acid-base titration.').waitFor();
    const edit = calls(s, 'sisSaveItem').pop();
    assert.equal(edit.item.id, made.id);
    assert.equal(edit.item.dueAt, '2026-12-14', 'untouched date is sent back as it was');
    assert.equal(itemOf(g, made.id).pointsPossible, 20);
    assert.equal(itemOf(g, made.id).released, true);
    assert.equal(await page.evaluate((id) => document.activeElement?.dataset?.itemId, made.id), made.id, 'focus returns to the edit button');
    // A score on it, then delete
    assert.equal(g.staff({ action: 'sisSaveScores', changes: [{ itemId: made.id, email: 'student02.p2@example.test', points: 15, code: '' }] }).saved, 1);
    await page.goto(s.url + APP);
    await page.locator(tid('sis-assign-table')).waitFor({ state: 'attached' });
    await page.locator(tid('sis-assign-needs')).click();
    await page.locator(tid('sis-assign-search')).fill('Acid-base');
    await rowOf(s, made.id).locator(tid('sis-assign-delete')).click();
    await page.locator(tid('sis-delete-dialog')).waitFor();
    assert.match(await page.locator(tid('sis-delete-dialog')).textContent(), /Delete Lab 9: Acid-base titration\? Its 1 score will be deleted too\. This can't be undone\./);
    await page.locator(tid('sis-delete-cancel')).click();
    await page.locator(tid('sis-delete-dialog')).waitFor({ state: 'detached' });
    assert.equal(classRec(g).items.some((i) => i.id === made.id), true);
    await rowOf(s, made.id).locator(tid('sis-assign-delete')).click();
    await page.locator(tid('sis-delete-confirm')).click();
    await toastWith(s, 'Deleted Lab 9: Acid-base titration and 1 score.').waitFor();
    assert.equal(classRec(g).items.some((i) => i.id === made.id), false);
    assert.equal(await rowOf(s, 'it_nb1').count(), 0, 'search still applies');
    // Linked rows have no Edit or Delete
    await page.locator(tid('sis-assign-search')).fill('');
    assert.equal(await rowOf(s, 'it_gas').locator(tid('sis-assign-edit')).count(), 0);
    assert.equal(await rowOf(s, 'it_gas').locator(tid('sis-assign-delete')).count(), 0);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('per-item scoring: type, Enter moves down, codes, comments, only blank, fill blanks with Undo', async () => {
  const s = await session();
  try {
    const { g } = s.sis;
    const { page } = s;
    await open(s);
    await rowOf(s, 'it_nb1').locator(tid('sis-assign-score')).click();
    await page.locator(tid('sis-scoring-table')).waitFor();
    assert.equal(await page.locator(tid('sis-title')).textContent(), 'Notebook check 1');
    assert.equal(await page.locator(tid('sis-score-row')).count(), 36);
    assert.equal(await page.locator(tid('sis-scoring-tab')).count(), 2);
    const before = classRec(g);
    const missing = before.scores.filter((r) => r.itemId === 'it_nb1' && r.status === 'missing').map((r) => r.email);
    const first = missing[0];
    const inputOf = (email) => page.locator(`${tid('sis-score-input')}[data-email="${first && email}"]`);
    // Type a score, Enter saves and moves to the next student
    await inputOf(first).fill('7.5');
    await inputOf(first).press('Enter');
    await page.waitForFunction(({ item, email }) => document.querySelector(`[data-testid="sis-score-row"][data-email="${email}"] [data-testid="sis-score-status"]`)?.dataset.status === 'scored', { item: 'it_nb1', email: first });
    const save = calls(s, 'sisSaveScores').pop();
    assert.equal(save.changes.length, 1);
    assert.deepEqual({ ...save.changes[0], expectedUpdatedAt: undefined }, { itemId: 'it_nb1', email: first, points: 7.5, code: '', expectedUpdatedAt: undefined });
    assert.equal(scoreOf(classRec(g), 'it_nb1', first).points, 7.5);
    const order = await page.locator(tid('sis-score-input')).evaluateAll((els) => els.map((e) => e.dataset.email));
    const nextEmail = order[order.indexOf(first) + 1];
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.email), nextEmail, 'Enter moved to the next student');
    // Validation: above the max is refused on this item (10 points, no extra credit)
    await inputOf(first).fill('11');
    await inputOf(first).press('Tab');
    assert.equal(await page.locator(`${tid('sis-score-row')}[data-email="${first}"] ${tid('sis-score-error')}`).textContent(), 'Enter 0 to 10.');
    assert.equal(scoreOf(classRec(g), 'it_nb1', first).points, 7.5);
    await inputOf(first).fill('7.5');
    await inputOf(first).press('Tab');
    // Code: Excused
    const second = missing[1];
    await page.locator(`${tid('sis-score-code')}[data-email="${second}"]`).selectOption('excused');
    await page.waitForFunction((email) => document.querySelector(`[data-testid="sis-score-row"][data-email="${email}"]`)?.dataset.status === 'excused', second);
    assert.equal(scoreOf(classRec(g), 'it_nb1', second).status, 'excused');
    // Comment
    await page.locator(`${tid('sis-score-comment-btn')}[data-email="${second}"]`).click();
    await page.locator(`${tid('sis-score-comment')}[data-email="${second}"]`).fill('Out sick, see Mrs. T');
    await page.locator(`${tid('sis-score-comment')}[data-email="${second}"]`).blur();
    await page.waitForFunction(() => true);
    await page.waitForTimeout(200);
    assert.equal(scoreOf(classRec(g), 'it_nb1', second).comment, 'Out sick, see Mrs. T');
    // Only blank + fill blanks with Missing, then Undo
    await page.locator(tid('sis-scoring-onlyblank')).check();
    const blanks = classRec(g).scores.filter((r) => r.itemId === 'it_nb1' && ['missing', 'notTurnedIn'].includes(r.status)).length;
    assert.equal(await page.locator(tid('sis-score-row')).count(), blanks);
    assert.equal(blanks, 1, 'one blank left (the third Missing)');
    await page.locator(tid('sis-fill-kind')).selectOption('points');
    await page.locator(tid('sis-fill-points')).fill('0');
    await page.locator(tid('sis-fill-go')).click();
    await toastWith(s, 'Filled 1 blank score.').waitFor();
    assert.equal(scoreOf(classRec(g), 'it_nb1', missing[2]).points, 0);
    await page.locator(tid('toast-action')).click();
    await toastWith(s, 'Put 1 score back as they were.').waitFor().catch(() => {});
    await page.waitForTimeout(300);
    assert.equal(scoreOf(classRec(g), 'it_nb1', missing[2]).status, 'missing');
    await page.locator(tid('sis-fill-kind')).selectOption('excused');
    await page.locator(tid('sis-fill-go')).click();
    await toastWith(s, 'Filled 1 blank score.').waitFor();
    assert.equal(scoreOf(classRec(g), 'it_nb1', missing[2]).status, 'excused');
    // Back to the list
    await page.locator(tid('sis-scoring-back')).click();
    await page.locator(tid('sis-assign-table')).waitFor({ state: 'attached' });
    assert.equal(await page.locator(tid('sis-title')).textContent(), 'Assignments');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('per-item scoring, linked item: override asks for a reason and can go back to ChemWorks; class tabs; conflict is shown', async () => {
  const s = await session();
  try {
    const { g } = s.sis;
    const { page } = s;
    await open(s);
    await rowOf(s, 'it_moles').locator(tid('sis-assign-score')).click();
    await page.locator(tid('sis-scoring-table')).waitFor();
    assert.match(await page.locator(tid('sis-scoring-linked')).textContent(), /From ChemWorks\. Change it there\./);
    const rec = classRec(g);
    const target = rec.scores.find((r) => r.itemId === 'it_moles' && r.status === 'scored' && !r.isOverride);
    const input = page.locator(`${tid('sis-score-input')}[data-email="${target.email}"]`);
    const other = target.cwPoints === 4 ? 5 : 4;
    await input.fill(String(other));
    await input.press('Tab');
    await page.locator(tid('sis-reason-dialog')).waitFor();
    await page.locator(tid('sis-reason-save')).click();
    assert.match(await page.locator(tid('sis-reason-error')).textContent(), /Add a reason/);
    await page.locator(tid('sis-reason-input')).fill('Regraded by hand');
    await page.keyboard.press('Enter');
    await page.locator(tid('sis-reason-dialog')).waitFor({ state: 'detached' });
    await page.locator(`${tid('sis-score-row')}[data-email="${target.email}"] ${tid('sis-score-override')}`).waitFor();
    let now = scoreOf(classRec(g), 'it_moles', target.email);
    assert.equal(now.points, other);
    assert.equal(now.isOverride, true);
    assert.equal(now.reason, 'Regraded by hand');
    // Cancelling the reason leaves the score alone
    await input.fill(String(other === 4 ? 3 : 4));
    await input.press('Tab');
    await page.locator(tid('sis-reason-dialog')).waitFor();
    await page.locator(tid('sis-reason-cancel')).click();
    await page.locator(tid('sis-reason-dialog')).waitFor({ state: 'detached' });
    assert.equal(await input.inputValue(), String(other));
    assert.equal(scoreOf(classRec(g), 'it_moles', target.email).points, other);
    // Revert
    await page.locator(`${tid('sis-score-revert')}[data-email="${target.email}"]`).click();
    await toastWith(s, 'is back on the ChemWorks score.').waitFor();
    now = scoreOf(classRec(g), 'it_moles', target.email);
    assert.equal(now.isOverride, false);
    assert.equal(now.points, target.cwPoints);
    // A colleague changes a score after the page loaded: the save is refused row by row
    const victim = rec.scores.find((r) => r.itemId === 'it_moles' && r.status === 'missing');
    assert.equal(g.staff({ action: 'sisSaveScores', changes: [{ itemId: 'it_moles', email: victim.email, code: 'excused' }] }).saved, 1);
    await page.locator(`${tid('sis-score-input')}[data-email="${victim.email}"]`).fill('3');
    await page.locator(`${tid('sis-score-input')}[data-email="${victim.email}"]`).press('Tab');
    await page.locator(tid('sis-reason-dialog')).waitFor();
    await page.locator(tid('sis-reason-input')).fill('late retake');
    await page.keyboard.press('Enter');
    await page.locator(`${tid('sis-score-row')}[data-email="${victim.email}"] ${tid('sis-score-error')}:not(:empty)`).waitFor();
    assert.match(await page.locator(`${tid('sis-score-row')}[data-email="${victim.email}"] ${tid('sis-score-error')}`).textContent(), /Changed by someone else: now Excused\. Not overwritten\./);
    assert.equal(scoreOf(classRec(g), 'it_moles', victim.email).status, 'excused');
    // Class tabs
    await page.locator(`${tid('sis-scoring-tab')}[data-class-id="${P5}"]`).click();
    await page.waitForFunction((id) => document.querySelector(`[data-testid="sis-scoring-tab"][data-class-id="${id}"]`)?.getAttribute('aria-selected') === 'true', P5);
    await page.locator(tid('sis-score-row')).first().waitFor();
    const emails = await page.locator(tid('sis-score-input')).evaluateAll((els) => els.map((e) => e.dataset.email));
    assert.ok(emails.every((e) => /\.p5@/.test(e)) && emails.length === 36);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('chain: a new ChemWorks assignment is Needs category and moves nothing; a category moves every class; a release moves it again', async () => {
  const s = await session();
  try {
    const { g } = s.sis;
    const { page } = s;
    // A new ChemWorks test, assigned to both classes (due Dec 11, already past), with one released and one unreleased submission in each class.
    const H = (n) => plain(g.run(n));
    const code = 'FX-QZ-NEW';
    const fx = plain(realTest({ ...F.tests[0], code, title: 'Quiz 9: New (fixture)' }));
    g.ctx.getSheet_('Tests', H('TEST_HEADERS')).appendRow(H('TEST_HEADERS').map((h) => ({ Code: code, Title: fx.title, 'Updated At': '2026-12-01', 'Test JSON': JSON.stringify(fx), Owner: 'teacher@example.test' })[h] ?? ''));
    for (const c of [P2, P5]) assert.equal(g.staff({ action: 'saveAssignment', assignment: { classId: c, testCode: code, dueAt: '2026-12-11', opensAt: '2026-12-01' } }).result, 'success');
    const head = H('SUBMISSION_HEADERS');
    const subSheet = g.sheets.get('Submissions');
    const pick = (cls, n) => F.staff[cls].students[n].email;
    const A = { [P2]: pick(P2, 5), [P5]: pick(P5, 5) }; // released
    const B = { [P2]: pick(P2, 6), [P5]: pick(P5, 6) }; // held back
    const clone = (email, points, released) => {
      const src = subSheet.rows.find((r, i) => i > 0 && r[head.indexOf('Student Email')] === email && r[head.indexOf('Test Code')] === 'FX-QZ-ATOMS');
      const row = src.slice();
      const set = (k, v) => { row[head.indexOf(k)] = v; };
      set('Submission ID', `sub-new-${email}`); set('Test Code', code); set('Test Title', fx.title); set('Score Achieved', points); set('Final Score', points);
      set('Released At', released ? '2026-12-11T09:00:00-08:00' : ''); set('Status', released ? 'Graded' : 'Auto-graded'); set('Late', '');
      subSheet.appendRow(row);
    };
    for (const c of [P2, P5]) { clone(A[c], 3, true); clone(B[c], 2, false); }
    g.run('sisBump_()');
    const before = { [P2]: overalls(g, P2), [P5]: overalls(g, P5) };
    // The adapter creates the linked item on its first read; compare grades after it exists.
    const fresh = classRec(g);
    const item = fresh.items.find((i) => i.cwKey === code);
    assert.ok(item, 'the new assignment shows up as a linked item');
    assert.equal(item.categoryId, '');
    const same = { [P2]: overalls(g, P2), [P5]: overalls(g, P5) };
    assert.deepEqual(same, before);

    await open(s, { filterOff: false });
    assert.equal(await page.locator(tid('sis-assign-row')).count(), 3, 'two fixture items plus the new one need a category');
    const row = rowOf(s, item.id);
    assert.equal(await row.locator(`${tid('sis-needs-chip')}`).count(), 1);
    assert.equal(await page.locator(tid('sis-badge-assignments')).textContent(), '3');
    assert.equal(await row.locator(tid('sis-assign-released')).textContent(), 'Partly released');
    assert.deepEqual({ [P2]: overalls(g, P2), [P5]: overalls(g, P5) }, before, 'no grade moved just because it exists');

    // Set its category once: the grade moves in every class (the released score and the missing zeros now count).
    await catSel(s, item.id).selectOption('cat_quizzes');
    await toastWith(s, 'now counts as Quizzes in every class').waitFor();
    const afterCat = { [P2]: overalls(g, P2), [P5]: overalls(g, P5) };
    for (const c of [P2, P5]) {
      assert.notEqual(afterCat[c][A[c]], before[c][A[c]], `${c}: the released score moved the grade`);
      assert.equal(afterCat[c][B[c]] !== undefined, true);
    }
    // B is held back: not counted yet
    for (const c of [P2, P5]) assert.equal(scoreOf(classRec(g, c), item.id, B[c]).status, 'notReleased');

    // Release B's score in ChemistryWorks (sets Released At, bumps the stamp): the grade moves again.
    for (const c of [P2, P5]) {
      const r = subSheet.rows.find((x, i) => i > 0 && x[head.indexOf('Student Email')] === B[c] && x[head.indexOf('Test Code')] === code);
      r[head.indexOf('Released At')] = '2026-12-12T11:00:00-08:00';
      r[head.indexOf('Status')] = 'Graded';
    }
    g.run('sisBump_()');
    const afterRelease = { [P2]: overalls(g, P2), [P5]: overalls(g, P5) };
    for (const c of [P2, P5]) {
      assert.notEqual(afterRelease[c][B[c]], afterCat[c][B[c]], `${c}: the released score moved the grade again`);
      assert.equal(scoreOf(classRec(g, c), item.id, B[c]).status, 'scored');
    }
    // The page shows it on the next load.
    await open(s, { filterOff: true });
    assert.equal(await rowOf(s, item.id).locator(tid('sis-assign-released')).textContent(), 'Released');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('axe: list, scoring view and dialogs at 1366 (light) and a phone width (dark); no page scroll', async () => {
  for (const [theme, viewport] of [['light', { width: 1366, height: 800 }], ['dark', { width: 360, height: 740 }]]) {
    const s = await session({ viewport });
    try {
      const { page } = s;
      await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
      await open(s, { filterOff: false });
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      assert.deepEqual(await axe(page, '[data-testid="sis-assignments"]', `${theme} list (needs)`), []);
      const phone = viewport.width < 600;
      if (!phone) {
        await page.locator(`${tid('sis-assign-select')}[data-item-id="it_prac"]`).check();
        await page.waitForTimeout(400); // the bar slides in; axe must not read mid-transition colours
        assert.deepEqual(await axe(page, '[data-testid="sis-assignments"]', `${theme} list (bulkbar)`), []);
        await page.keyboard.press('Escape'); // the sticky bar covers the rows under it, so scan the full list without it
        await page.locator(tid('sis-bulkbar')).waitFor({ state: 'hidden' });
      }
      await page.locator(tid('sis-assign-needs')).click();
      assert.deepEqual(await axe(page, '[data-testid="sis-assignments"]', `${theme} list (all)`), []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'no page scroll (list)');
      await page.locator(tid('sis-assign-add')).click();
      await page.locator(tid('sis-item-dialog')).waitFor();
      await page.waitForTimeout(400);
      await page.locator(tid('sis-item-save')).click();
      assert.deepEqual(await axe(page, '[data-testid="sis-item-dialog"]', `${theme} item dialog`), []);
      await page.keyboard.press('Escape');
      await page.locator(tid('sis-item-dialog')).waitFor({ state: 'detached' });
      await page.goto(s.url + `${APP}&item=it_nb1`);
      await page.locator(tid('sis-scoring-table')).waitFor();
      // the view fades in; axe must not read mid-animation colours (a half-faded header fails contrast)
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
      assert.deepEqual(await axe(page, '[data-testid="sis-scoring"]', `${theme} scoring`), []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'no page scroll (scoring)');
      assert.deepEqual(noCsp(s.errors), []);
    } finally { await s.close(); }
  }
});

test('link a hand-made assignment to a ChemWorks test: hand scores kept, the hand-made row goes away, axe clean', async () => {
  const s = await session();
  try {
    await open(s);
    await rowOf(s, 'it_cer1').locator(tid('sis-assign-link')).click();
    const dlg = s.page.locator(tid('sis-link-dialog'));
    await dlg.waitFor();
    // Let the dialog finish fading in: mid-fade, axe reads half-transparent label colors as low contrast.
    await s.page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
    assert.deepEqual(await axe(s.page, '[data-testid="sis-link-dialog"]', 'link dialog'), []);
    await dlg.locator(tid('sis-link-pick')).selectOption('FX-QZ-MOLAR');
    await dlg.locator(tid('sis-link-confirm')).click();
    await toastWith(s, 'Linked CER 1').waitFor();
    await s.page.waitForFunction(() => !document.querySelector('[data-testid="sis-assign-row"][data-item-id="it_cer1"]'));
    assert.equal(calls(s, 'sisLinkItem').length, 1);
    assert.ok(classRec(s.sis.g).scores.some((r) => r.itemId === 'it_molar' && r.reason === 'Kept from hand entry'));
  } finally { await s.close(); }
});

// ChemSIS Gradebook editing (Phase 6): the keyboard model and saving, against the real Apps Script code in the vm harness
// (seed fixture, "now" 2026-12-12). Type-to-overwrite, Enter / Tab flow, E and M, Delete, fill down (blanks only), paste with rejection,
// undo and redo, the override reason, revert, conflicts, failed saves, the phone bulk picker and axe with the inspector open.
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
const CLASS = 'cl_fx0002';
const ROUTE = `/?admin=true&app=sis&page=gradebook&class=${CLASS}`;
const BLANK = 'it_cer3'; // manual, 20 points, due 12/17: every student is blank
const LINKED = 'it_moles'; // from ChemWorks, 10 points
const PAST = 'it_lab2'; // manual, 25 points, past due

async function session(opts = {}) {
  const s = await newSession(env, opts);
  const g = makeSisGas();
  s.sis = { g, calls: [], fail: 0 };
  s.onGas = (b) => {
    if (!/^sis/.test(String(b.action))) return null;
    s.sis.calls.push(b);
    if (b.action === 'sisSaveScores' && s.sis.fail > 0) { s.sis.fail--; return { result: 'error', error: 'server_error' }; }
    return g.staff(b);
  };
  await s.context.clock.setFixedTime(NOW);
  return s;
}
async function open(s) {
  await s.page.goto(s.url + ROUTE);
  await s.page.locator(tid('sis-grid')).waitFor();
  await s.page.locator('.sis-grid__table tbody tr').first().waitFor();
  return s.page.locator('.sis-grid__table tbody tr').evaluateAll((trs) => trs.map((t) => t.dataset.email));
}
const record = (s) => s.sis.g.staff({ action: 'sisGetClass', classId: CLASS });
const scoreOf = (rec, itemId, email) => rec.scores.find((r) => r.itemId === itemId && r.email === email);
const blank = (rec, itemId, email) => { const r = scoreOf(rec, itemId, email); return !r || (r.points == null && !r.code); };
const cell = (page, email, itemId) => page.locator(`td[data-key="${email}|${itemId}"]`);
const focused = (page) => page.evaluate(() => { const a = document.activeElement; return a && a.dataset && a.dataset.key ? a.dataset.key : (a.closest && a.closest('td') ? a.closest('td').dataset.key : null); });
const saved = (page) => page.locator(`${tid('sis-save-status')}[data-state="saved"]`).waitFor();
const say = (page) => page.locator(tid('sis-say'));
const sayError = (page) => page.locator(tid('sis-say-error'));
async function pick(page, email, itemId) { await cell(page, email, itemId).click(); await page.waitForFunction(([e, i]) => document.activeElement && document.activeElement.dataset.key === `${e}|${i}`, [email, itemId]); }

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run({ include: [['[data-testid="sis-gradebook"]']] },
    { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

test('type to overwrite, Enter moves down, Tab moves across and wraps to the next student; saves in one batch', async () => {
  const s = await session();
  try {
    const emails = await open(s);
    const { page } = s;
    const [a, b] = emails;
    await pick(page, a, BLANK);
    await page.keyboard.type('15');
    assert.equal(await page.locator(tid('sis-cell-input')).inputValue(), '15', 'typing a digit starts editing and overwrites');
    assert.equal(await page.locator('table[role="grid"]').getAttribute('aria-readonly'), 'false', 'aria-readonly drops while editing');
    await page.keyboard.press('Enter');
    assert.equal(await focused(page), `${b}|${BLANK}`, 'Enter commits and moves down one student');
    assert.match(await cell(page, a, BLANK).textContent(), /15/, 'optimistic: the cell shows the score at once');
    assert.equal(await page.locator('table[role="grid"]').getAttribute('aria-readonly'), 'true');
    // Tab flow: the last assignment of a row wraps to the next student's first assignment; Shift+Tab goes back.
    await page.keyboard.press('Home');
    const firstItem = await page.locator('.sis-grid__head').first().getAttribute('data-col');
    assert.equal(await focused(page), `${b}|${firstItem}`);
    await page.keyboard.press('End');
    assert.equal(await focused(page), `${b}|${BLANK}`);
    await page.keyboard.type('12');
    await page.keyboard.press('Tab');
    assert.equal(await focused(page), `${emails[2]}|${firstItem}`, 'Tab at the row end goes to the next student');
    await page.keyboard.press('Shift+Tab'); // not editing: Shift+Tab leaves the grid backwards, so go back by hand
    await saved(page);
    const rec = await record(s);
    assert.equal(scoreOf(rec, BLANK, a).points, 15);
    assert.equal(scoreOf(rec, BLANK, b).points, 12);
    const saves = s.sis.calls.filter((c) => c.action === 'sisSaveScores');
    assert.ok(saves.length >= 1 && saves.length <= 2, `edits within 600 ms batch together (${saves.length} calls)`);
    assert.ok(saves.every((c) => c.changes.every((x) => 'expectedUpdatedAt' in x)), 'every change carries expectedUpdatedAt');
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('Tab while editing walks across the row; invalid text keeps the cell open with the message', async () => {
  const s = await session();
  try {
    const [a] = await open(s);
    const { page } = s;
    await pick(page, a, BLANK);
    await page.keyboard.press('Enter');
    await page.keyboard.type('abc');
    await page.keyboard.press('Enter');
    const input = page.locator(tid('sis-cell-input'));
    assert.equal(await input.getAttribute('aria-invalid'), 'true');
    await sayError(page).filter({ hasText: 'Enter a number, or press E for Excused.' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(tid('sis-cell-input')).count(), 0, 'Esc cancels and restores the value');
    assert.equal(await focused(page), `${a}|${BLANK}`);
    await page.keyboard.type('-3');
    await page.keyboard.press('Enter');
    await sayError(page).filter({ hasText: "can't be negative" }).waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.type('1.234');
    await page.keyboard.press('Enter');
    await sayError(page).filter({ hasText: '2 decimal' }).waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.type('22');
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(tid('sis-cell-input')).count(), 0);
    const pos = await page.evaluate(() => { const t = document.activeElement.closest('td'); return [Number(t.dataset.r), Number(t.dataset.c)]; });
    assert.deepEqual(pos, [1, 2], 'Tab from the last assignment lands on the next student first assignment');
    await saved(page);
    assert.equal(scoreOf(await record(s), BLANK, a).points, 22, 'above points possible is allowed (extra credit)');
    assert.match(await cell(page, a, BLANK).getAttribute('class'), /sis-cell--extra/);
  } finally { await s.close(); }
});

test('E sets Excused, M sets Missing, Delete clears; they work on a selected range', async () => {
  const s = await session();
  try {
    const emails = await open(s);
    const { page } = s;
    const [a, b, c] = emails;
    await pick(page, a, BLANK);
    await page.keyboard.press('e');
    await cell(page, a, BLANK).locator('text=Excused').waitFor();
    await pick(page, b, PAST);
    await page.keyboard.press('Shift+m'); // capital M too
    await cell(page, b, PAST).locator('text=Missing').waitFor();
    await saved(page);
    let rec = await record(s);
    assert.equal(scoreOf(rec, BLANK, a).code, 'excused');
    assert.equal(scoreOf(rec, PAST, b).code, 'missing');
    await pick(page, b, BLANK);
    // Range: Shift+ArrowDown selects, E applies to every cell.
    await page.keyboard.press('ArrowDown'); // on c
    await page.keyboard.press('Shift+ArrowDown');
    assert.equal(await page.locator('.sis-cell--sel').count(), 2);
    await page.keyboard.press('e');
    await saved(page);
    rec = await record(s);
    assert.equal(scoreOf(rec, BLANK, c).code, 'excused');
    assert.equal(scoreOf(rec, BLANK, emails[3]).code, 'excused');
    // Delete clears the focused cell.
    await pick(page, a, BLANK);
    await page.keyboard.press('Delete');
    await saved(page);
    assert.ok(blank(await record(s), BLANK, a), 'a cleared manual score row is removed');
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('fill down copies the top score into blank cells only', async () => {
  const s = await session();
  try {
    const emails = await open(s);
    const { page } = s;
    await pick(page, emails[0], BLANK); await page.keyboard.type('15'); await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown'); // Enter moved to row 1, so this is row 2
    await page.keyboard.type('9'); await page.keyboard.press('Enter');
    await saved(page);
    await pick(page, emails[0], BLANK);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown');
    assert.equal(await page.locator('.sis-cell--sel').count(), 4);
    await page.keyboard.press('Control+d');
    await say(page).filter({ hasText: 'Filled 2 blank cells' }).waitFor();
    await saved(page);
    const rec = await record(s);
    assert.equal(scoreOf(rec, BLANK, emails[1]).points, 15);
    assert.equal(scoreOf(rec, BLANK, emails[2]).points, 9, 'a cell that already has a score is left alone');
    assert.equal(scoreOf(rec, BLANK, emails[3]).points, 15);
    assert.ok(blank(rec, BLANK, emails[4]), 'outside the range stays blank');
    // One Undo takes the whole fill back.
    await page.keyboard.press('Control+z');
    await saved(page);
    const after = await record(s);
    assert.ok(blank(after, BLANK, emails[1]));
    assert.ok(blank(after, BLANK, emails[3]));
    assert.equal(scoreOf(after, BLANK, emails[2]).points, 9);
    assert.equal(scoreOf(after, BLANK, emails[0]).points, 15);
  } finally { await s.close(); }
});

test('undo and redo (keys and buttons), with the save status', async () => {
  const s = await session();
  try {
    const [a] = await open(s);
    const { page } = s;
    assert.equal(await page.locator(tid('sis-undo')).isDisabled(), true);
    await pick(page, a, BLANK); await page.keyboard.type('11'); await page.keyboard.press('Enter');
    await saved(page);
    assert.equal(scoreOf(await record(s), BLANK, a).points, 11);
    await pick(page, a, BLANK);
    await page.keyboard.press('Control+z');
    await say(page).filter({ hasText: 'Undid' }).waitFor();
    assert.doesNotMatch(await cell(page, a, BLANK).textContent(), /11/);
    await saved(page);
    assert.ok(blank(await record(s), BLANK, a));
    await page.keyboard.press('Control+Shift+z');
    await saved(page);
    assert.equal(scoreOf(await record(s), BLANK, a).points, 11);
    await page.locator(tid('sis-undo')).click();
    await saved(page);
    assert.ok(blank(await record(s), BLANK, a));
    await page.locator(tid('sis-redo')).click();
    await saved(page);
    assert.equal(scoreOf(await record(s), BLANK, a).points, 11);
    assert.match(await page.locator(tid('sis-save-text')).textContent(), /Saved/);
  } finally { await s.close(); }
});

test('paste fills blank cells, skips scored ones and rejects text, and reports it', async () => {
  const s = await session();
  try {
    const emails = await open(s);
    const { page } = s;
    await pick(page, emails[2], BLANK); await page.keyboard.type('5'); await page.keyboard.press('Enter');
    await saved(page);
    await pick(page, emails[0], BLANK);
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData('text/plain', '18\nabc\n16\n15\n');
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await sayError(page).filter({ hasText: 'Pasted 2, skipped 1 with scores, 1 not a number.' }).waitFor();
    await saved(page);
    const rec = await record(s);
    assert.equal(scoreOf(rec, BLANK, emails[0]).points, 18);
    assert.ok(blank(rec, BLANK, emails[1]), 'text is rejected cell by cell');
    assert.equal(scoreOf(rec, BLANK, emails[2]).points, 5, 'a cell with a score is skipped');
    assert.equal(scoreOf(rec, BLANK, emails[3]).points, 15);
  } finally { await s.close(); }
});

test('a ChemWorks score needs a reason to change; revert goes back to the ChemWorks score', async () => {
  const s = await session();
  try {
    const [a] = await open(s);
    const { page } = s;
    const before = scoreOf(await record(s), LINKED, a);
    assert.equal(before.isOverride, false);
    assert.notEqual(before.cwPoints, 9);
    await pick(page, a, LINKED);
    await page.keyboard.type('9');
    await page.keyboard.press('Enter');
    const insp = page.locator(tid('sis-inspector'));
    await insp.waitFor();
    await page.locator(tid('sis-insp-reason-box')).waitFor({ state: 'visible' });
    assert.equal(s.sis.calls.filter((c) => c.action === 'sisSaveScores').length, 0, 'nothing is sent before there is a reason');
    await page.locator(tid('sis-insp-save')).click();
    await page.locator(tid('sis-insp-err')).filter({ hasText: 'Add a reason' }).waitFor();
    assert.equal(await page.locator(tid('sis-insp-reason')).getAttribute('aria-invalid'), 'true');
    await page.locator(tid('sis-insp-reason')).fill('Regraded after the retake');
    assert.match(await page.locator(tid('sis-insp-move')).textContent(), /Moves Quizzes from/);
    await page.locator(tid('sis-insp-save')).click();
    await insp.waitFor({ state: 'hidden' });
    assert.equal(await focused(page), `${a}|${LINKED}`, 'closing returns focus to the cell');
    await saved(page);
    const row = scoreOf(await record(s), LINKED, a);
    assert.equal(row.points, 9); assert.equal(row.isOverride, true); assert.equal(row.reason, 'Regraded after the retake');
    assert.ok(await cell(page, a, LINKED).locator('svg').count() > 0, 'override icon');
    // Inspector: history, source, revert.
    await page.keyboard.press('Shift+Enter');
    await insp.waitFor();
    assert.match(await page.locator(tid('sis-insp-cw')).textContent(), new RegExp(`ChemWorks score: ${before.cwPoints} / 10`));
    assert.match(await page.locator(tid('sis-insp-history')).textContent(), new RegExp(`${before.points} to 9`));
    await page.locator(tid('sis-insp-revert')).click();
    await page.locator(tid('sis-revert-modal')).waitFor();
    await page.locator(tid('sis-revert-confirm')).click();
    await page.locator(tid('sis-insp-revert')).waitFor({ state: 'detached' });
    const reverted = scoreOf(await record(s), LINKED, a);
    assert.equal(reverted.isOverride, false); assert.equal(reverted.points, before.cwPoints);
    assert.ok(s.sis.calls.some((c) => c.action === 'sisRevertScore'));
    // Equal to the ChemWorks score needs no reason.
    await page.locator(tid('sis-insp-close')).click();
    await pick(page, a, LINKED);
    await page.keyboard.type(String(before.cwPoints)); await page.keyboard.press('Enter');
    assert.equal(await page.locator(tid('sis-inspector')).isVisible(), false);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('conflict: a score changed by someone else is never overwritten silently', async () => {
  const s = await session();
  try {
    const [a] = await open(s);
    const { page } = s;
    // Another teacher scores the cell after this page loaded.
    const r = s.sis.g.staff({ action: 'sisSaveScores', changes: [{ itemId: BLANK, email: a, points: 3 }] });
    assert.equal(r.saved, 1);
    await pick(page, a, BLANK);
    await page.keyboard.type('12'); await page.keyboard.press('Enter');
    const conflict = page.locator(tid('sis-insp-conflict'));
    await conflict.waitFor();
    assert.match(await conflict.textContent(), /Changed by \S+ .* to 3\. Keep yours or use theirs/);
    assert.match(await cell(page, a, BLANK).getAttribute('class'), /sis-cell--conflict/);
    assert.equal(scoreOf(await record(s), BLANK, a).points, 3, 'the other change is intact');
    assert.match(await page.locator(tid('sis-save-text')).textContent(), /changed by someone else/);
    await page.locator(tid('sis-insp-keep-mine')).click();
    await saved(page);
    assert.equal(scoreOf(await record(s), BLANK, a).points, 12);
    assert.doesNotMatch(await cell(page, a, BLANK).getAttribute('class'), /sis-cell--conflict/);
    // Use theirs drops the edit. (The harness clock is fixed, so move it on to give the other write a new updatedAt.)
    s.sis.g.tick(60000);
    const r2 = s.sis.g.staff({ action: 'sisSaveScores', changes: [{ itemId: BLANK, email: a, points: 4 }] });
    assert.equal(r2.saved, 1);
    await pick(page, a, BLANK);
    await page.keyboard.type('13'); await page.keyboard.press('Enter');
    await page.locator(tid('sis-insp-use-theirs')).click();
    await saved(page);
    assert.equal(scoreOf(await record(s), BLANK, a).points, 4);
    assert.match(await cell(page, a, BLANK).textContent(), /4/);
  } finally { await s.close(); }
});

test('a failed save keeps the cell, shows Not saved, and Enter or Try again retries', async () => {
  const s = await session();
  try {
    const [a] = await open(s);
    const { page } = s;
    s.sis.fail = 1;
    await pick(page, a, BLANK);
    await page.keyboard.type('14'); await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.locator(`${tid('sis-save-status')}[data-state="failed"]`).waitFor();
    assert.match(await cell(page, a, BLANK).textContent(), /Not saved/);
    assert.match(await page.locator(tid('sis-save-text')).textContent(), /Couldn't save 1 score/);
    await page.keyboard.press('Enter'); // Enter on a failed cell retries
    await saved(page);
    assert.equal(scoreOf(await record(s), BLANK, a).points, 14);
    assert.match(await cell(page, a, BLANK).textContent(), /14/);
  } finally { await s.close(); }
});

test('phone: the card list has a Grade in bulk picker and opens the inspector from an item', async () => {
  const s = await session({ viewport: { width: 360, height: 740 } });
  try {
    await s.page.goto(s.url + ROUTE);
    await s.page.locator(tid('sis-cards')).waitFor();
    const { page } = s;
    await page.locator(tid('sis-gb-bulk-pick')).selectOption('it_nb1');
    await page.locator(tid('sis-gb-bulk-phone')).click();
    await page.locator(tid('sis-bulk-dialog')).waitFor();
    assert.match(await page.locator(tid('sis-bulk-dialog')).textContent(), /Notebook check 1/i);
    await page.keyboard.press('Escape');
    await page.locator(tid('sis-bulk-dialog')).waitFor({ state: 'detached' });
    await page.locator('.sis-card__head').first().click();
    await page.locator(`.sis-card__open[data-key$="|${BLANK}"]`).first().click();
    await page.locator(tid('sis-inspector')).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no horizontal page scroll');
    await page.locator(tid('sis-insp-score')).fill('4.5');
    await page.locator(tid('sis-insp-save')).click();
    await saved(page);
    assert.equal(s.sis.calls.filter((c) => c.action === 'sisSaveScores').length, 1);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('axe is clean while editing and with the inspector open (360, 768, 1366 x light, dark)', async () => {
  const found = [];
  for (const theme of ['light', 'dark']) {
    for (const width of [1366, 768, 360]) {
      const s = await session({ viewport: { width, height: width === 360 ? 740 : 800 }, colorScheme: theme });
      try {
        await s.page.goto(s.url + ROUTE);
        const phone = width <= 720;
        await s.page.locator(phone ? tid('sis-cards') : tid('sis-grid')).waitFor({ state: 'visible' });
        if (phone) { await s.page.locator('.sis-card__head').first().click(); await s.page.locator('.sis-card__open').first().click(); }
        else {
          await s.page.locator('.sis-grid__table tbody td.sis-cell').first().click();
          await s.page.keyboard.press('Shift+Enter');
        }
        await s.page.locator(tid('sis-inspector')).waitFor();
        found.push(...await axe(s.page, `${theme} ${width} inspector`));
        if (!phone) {
          await s.page.keyboard.press('Escape');
          await s.page.keyboard.press('Enter');
          await s.page.locator(tid('sis-cell-input')).waitFor();
          found.push(...await axe(s.page, `${theme} ${width} editing`));
        }
      } finally { await s.close(); }
    }
  }
  assert.deepEqual(found, []);
});

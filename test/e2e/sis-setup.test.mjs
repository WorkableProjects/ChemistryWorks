// ChemSIS Gradebook setup (Phase 6): weight meter, save, "This sheet is for" picker, semester dates, unsaved guard, axe.
// Runs at ?admin=true&app=sis&page=setup against a small stateful fake of sisGetSettings / sisSaveGradebook.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid } from './helpers.mjs';
import { activeTerm } from '../../js/lib/sis/terms.js';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const F = JSON.parse(fs.readFileSync(new URL('../fixtures/sis/seed.json', import.meta.url), 'utf8'));
const CLASS = 'cl_fx0002';
const rec = F.staff[CLASS];
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NOW = new Date('2026-12-12T12:00:00-08:00');

/** Stateful backend: the saved settings live in `db`, validated like Sis.gs (weights total 100, terms start < end and no overlap). */
function backend(s, { forceTermsInvalid = false } = {}) {
  const db = { settings: JSON.parse(JSON.stringify(rec.settings)) };
  const saves = [];
  const termOf = () => { const a = activeTerm({ settingTerm: db.settings.term, today: NOW, terms: db.settings.terms }); return { ...a.term, status: a.status, daysLeft: a.daysLeft }; };
  s.onGas = (b) => {
    if (!String(b.action).startsWith('sis')) return null;
    switch (b.action) {
      case 'sisGetSettings': return { result: 'success', settings: db.settings, term: termOf(), needsCategoryCount: 2, version: 'v1' };
      case 'sisGetItems': return { result: 'success', version: 'v1', items: rec.items };
      case 'sisHome': return { result: 'success', version: 'v1', term: termOf(), needsCategoryCount: 2, attention: [],
        classes: [{ id: CLASS, name: rec.class.name, period: rec.class.period, students: 36, average: { percent: null, letter: '' }, missing: 0, tutoringThisWeek: 0 }] };
      case 'sisGetClass': return { ...rec };
      case 'sisSaveGradebook': {
        saves.push(b);
        const total = b.categories.reduce((a, c) => a + Math.round(c.weight * 100), 0);
        if (total !== 10000) return { result: 'error', error: 'weights_not_100' };
        if (forceTermsInvalid) return { result: 'error', error: 'terms_invalid' };
        const ts = (b.terms || db.settings.terms).slice().sort((x, y) => (x.start < y.start ? -1 : 1));
        if (ts.some((t) => t.end <= t.start) || ts.some((t, i) => i && t.start <= ts[i - 1].end)) return { result: 'error', error: 'terms_invalid' };
        db.settings = { ...db.settings, categories: b.categories, terms: b.terms || db.settings.terms, term: b.term ?? db.settings.term, missingZero: b.missingZero !== false };
        return { result: 'success', settings: db.settings, version: 'v2' };
      }
      default: return { result: 'success', version: 'v1' };
    }
  };
  return { db, saves };
}

async function open(s, opts) {
  await s.context.clock.setFixedTime(NOW);
  const b = backend(s, opts);
  await s.page.goto(s.url + '/?admin=true&app=sis&page=setup');
  await s.page.locator(tid('sis-setup')).waitFor();
  await s.page.locator(tid('sis-cat-row')).first().waitFor();
  return b;
}
const weights = (page) => page.locator(tid('sis-cat-weight')).evaluateAll((els) => els.map((e) => e.value));
const totalText = async (page) => (await page.locator(tid('sis-weight-total')).textContent()).replace(/\s+/g, ' ').trim();
const setWeight = async (page, name, value) => page.getByRole('spinbutton', { name: new RegExp(`Weight.*${name}`) }).fill(value);

test('setup shows the syllabus categories, a 100.00% meter, the letter scale, and Save starts off', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 900 } });
  try {
    await open(s);
    const { page } = s;
    assert.deepEqual(await weights(page), ['35.00', '20.00', '20.00', '10.00', '15.00']);
    assert.equal(await totalText(page), '100.00% of 100%');
    assert.equal(await page.locator(tid('sis-weight-total')).getAttribute('data-state'), 'exact');
    assert.match(await page.locator(tid('sis-weightbar')).getAttribute('aria-label'), /Unit Tests 35\.00%/);
    assert.equal(await page.locator('.sis-weightbar__seg').count(), 5);
    assert.deepEqual(await page.locator(`${tid('sis-setup-cats')} section > h3`).allTextContents(), ['Assessments', 'Labs', 'No group']);
    assert.equal(await page.locator(tid('sis-scale-row')).count(), 13);
    assert.match(await page.locator(tid('sis-setup-rules')).textContent(), /The scale is fixed for now\./);
    assert.equal(await page.locator(tid('sis-setup-save')).isDisabled(), true);
    // Rows are fieldsets with a hidden legend.
    assert.equal((await page.locator('fieldset.sis-setup__row legend').nth(1).textContent()), 'Category 2 of 5');
    // Both semesters with their dates; the picker shows the saved choice (Semester 1).
    assert.equal(await page.locator(tid('sis-term-s1-start')).inputValue(), '2026-08-06');
    assert.equal(await page.locator(tid('sis-term-s2-end')).inputValue(), '2027-06-03');
    assert.equal(await page.locator(tid('sis-term-s1')).isChecked(), true);
    assert.match(await page.locator(tid('sis-term-picker')).textContent(), /Each semester uses its own spreadsheet\. On Dec 18 start a new sheet for Semester 2\./);
    // The one gap (Dec 19 to Jan 10) is a warning, not an error, and does not block anything.
    assert.match(await page.locator(tid('sis-term-warning')).textContent(), /Dec 19 – Jan 10 isn't in any semester/);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('the weight meter blocks a 95% save; at 100 it saves, asks about the impact, and persists', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 900 } });
  try {
    const { db, saves } = await open(s);
    const { page } = s;
    await setWeight(page, 'Notebook', '10');
    assert.equal(await totalText(page), '95.00% · 5.00% left to give');
    assert.equal(await page.locator(tid('sis-weight-total')).getAttribute('data-state'), 'under');
    assert.equal(await page.locator(tid('sis-setup-save')).isDisabled(), true);
    assert.match(await page.locator(tid('sis-weights-msg')).textContent(), /Weights add up to 95\.00%\. Add 5\.00% more to save\./);
    assert.match(await page.locator(tid('sis-setup-why')).textContent(), /100%/);
    await page.locator(tid('sis-setup-save')).click({ force: true }).catch(() => {});
    assert.equal(saves.length, 0, 'a 95% save never reaches the backend');
    // Over is blocked too, with its own wording.
    await setWeight(page, 'Notebook', '20');
    assert.equal(await totalText(page), '105.00% · 5.00% over');
    assert.match(await page.locator(tid('sis-weights-msg')).textContent(), /Take off 5\.00% to save/);
    assert.equal(await page.locator(tid('sis-setup-save')).isDisabled(), true);
    // Back to exactly 100: 25 + 10 moved between categories.
    await setWeight(page, 'Notebook', '10');
    await setWeight(page, 'Quizzes', '25');
    assert.equal(await totalText(page), '100.00% of 100%');
    assert.equal(await page.locator(tid('sis-setup-save')).isEnabled(), true);
    await page.locator(tid('sis-setup-save')).click();
    const dlg = page.locator(tid('sis-impact-dialog'));
    await dlg.waitFor();
    assert.match(await dlg.textContent(), /This changes every class\. 36 students will see new grades\./);
    assert.match(await dlg.textContent(), /Quizzes: 20% to 25%/);
    await page.locator(tid('sis-impact-cancel')).click();
    assert.equal(saves.length, 0);
    await page.locator(tid('sis-setup-save')).click();
    await page.locator(tid('sis-impact-confirm')).click();
    await page.getByText('Saved', { exact: true }).waitFor();
    assert.equal(saves.length, 1);
    assert.deepEqual(saves[0].categories.map((c) => [c.id, c.weight, c.order]), [['cat_tests', 35, 1], ['cat_quizzes', 25, 2], ['cat_cers', 20, 3], ['cat_labs', 10, 4], ['cat_notebook', 10, 5]]);
    assert.equal(saves[0].missingZero, true);
    assert.deepEqual(db.settings.categories.map((c) => c.weight), [35, 25, 20, 10, 10]);
    assert.equal(await page.locator(tid('sis-setup-save')).isDisabled(), true, 'clean again after saving');
    await page.reload();
    await page.locator(tid('sis-cat-row')).first().waitFor();
    assert.deepEqual(await weights(page), ['35.00', '25.00', '20.00', '10.00', '10.00']);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('"This sheet is for" saves Semester 2 and the command bar says Semester 2 after a reload', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 900 } });
  try {
    const { db, saves } = await open(s);
    const { page } = s;
    assert.match(await page.locator(tid('sis-term-name')).textContent(), /^Semester 1/);
    await page.locator(tid('sis-term-s2')).check();
    assert.match(await page.locator(tid('sis-setup-status')).textContent(), /1 change not saved/);
    await page.locator(tid('sis-setup-save')).click();
    await page.getByText('Saved', { exact: true }).waitFor();
    assert.equal(saves.length, 1, 'no weight change, so no impact dialog');
    assert.equal(saves[0].term, 's2');
    assert.equal(db.settings.term, 's2');
    assert.deepEqual(saves[0].terms.map((t) => [t.id, t.start, t.end]), [['s1', '2026-08-06', '2026-12-18'], ['s2', '2027-01-11', '2027-06-03']]);
    await page.reload();
    await page.locator(tid('sis-setup')).waitFor();
    assert.match(await page.locator(tid('sis-term-name')).textContent(), /^Semester 2 · Jan 11 – Jun 3$/);
    assert.equal(await page.locator(tid('sis-term-s2')).isChecked(), true);
    // By date goes back to blank.
    await page.locator(tid('sis-term-auto')).check();
    await page.locator(tid('sis-setup-save')).click();
    await page.getByText('Saved', { exact: true }).waitFor();
    assert.equal(saves[1].term, '');
    await page.reload();
    await page.locator(tid('sis-setup')).waitFor();
    assert.match(await page.locator(tid('sis-term-name')).textContent(), /^Semester 1/);
    assert.equal(await page.locator(tid('sis-term-auto')).isChecked(), true);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('semester dates are validated: end before start and overlap block Save; the server code terms_invalid is explained', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 900 } });
  try {
    const { saves } = await open(s);
    const { page } = s;
    const save = page.locator(tid('sis-setup-save'));
    await page.locator(tid('sis-term-s1-end')).fill('2026-08-01'); // before its own start
    assert.match(await page.locator(tid('sis-term-error')).textContent(), /Semester 1 must start before it ends\./);
    assert.equal(await save.isDisabled(), true);
    assert.match(await page.locator(tid('sis-setup-why')).textContent(), /semester dates/);
    assert.equal(await page.locator(tid('sis-term-s1-end')).getAttribute('aria-invalid'), 'true');
    await page.locator(tid('sis-term-s1-end')).fill('2027-01-20'); // runs into Semester 2
    assert.match(await page.locator(tid('sis-term-error')).textContent(), /Semester 1 and Semester 2 overlap on Jan 11\. Fix the dates to save\./);
    assert.equal(await save.isDisabled(), true);
    await page.locator(tid('sis-term-s1-end')).fill('');
    assert.match(await page.locator(tid('sis-term-error')).textContent(), /needs a start date and an end date/);
    assert.equal(await save.isDisabled(), true);
    // A valid edit (end Dec 20) saves with the new date and leaves a shorter gap.
    await page.locator(tid('sis-term-s1-end')).fill('2026-12-20');
    assert.equal(await page.locator(tid('sis-term-error')).count(), 0);
    assert.match(await page.locator(tid('sis-term-warning')).textContent(), /Dec 21 – Jan 10/);
    await save.click();
    await page.getByText('Saved', { exact: true }).waitFor();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].terms[0].end, '2026-12-20');
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
  const s2 = await newSession(env, { viewport: { width: 1366, height: 900 } });
  try {
    const { saves } = await open(s2, { forceTermsInvalid: true });
    await s2.page.locator(tid('sis-term-s2')).check();
    await s2.page.locator(tid('sis-setup-save')).click();
    await s2.page.locator(tid('sis-setup-status')).filter({ hasText: /semester dates weren't accepted/ }).waitFor();
    assert.equal(saves.length, 1);
    assert.equal(await s2.page.locator(tid('sis-setup-save')).isEnabled(), true, 'still dirty, can fix and retry');
  } finally { await s2.close(); }
});

test('categories: add, reorder with the keyboard, delete is blocked while in use, discard confirms', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 900 } });
  try {
    const { saves } = await open(s);
    const { page } = s;
    // Every seeded category is used by an assignment, so none can be deleted, and the reason is in the name/description.
    assert.equal(await page.locator(tid('sis-cat-delete')).evaluateAll((els) => els.every((e) => e.disabled)), true);
    assert.match(await page.locator(tid('sis-cat-delete')).first().getAttribute('title'), /is used by \d+ assignments?\. Move (it|them) to another category first\./);
    // Reorder: Quizzes up swaps it with Unit Tests; focus stays on a usable button.
    const up = page.getByRole('button', { name: 'Move Quizzes up' });
    await up.focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.locator(tid('sis-cat-name')).evaluateAll((els) => els.slice(0, 2).map((e) => e.value)), ['Quizzes', 'Unit Tests']);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Move Quizzes down', 'focus moved to the remaining enabled arrow');
    assert.equal(await page.getByRole('button', { name: 'Move Quizzes up' }).isDisabled(), true);
    // Add a category: focus lands in its name; it is unnamed at 0 so Save asks for a name.
    await page.locator(tid('sis-cat-add')).click();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-cat-name');
    assert.match(await page.locator(tid('sis-setup-why')).textContent(), /every category has a name/);
    await page.keyboard.type('Warm-ups');
    assert.equal(await page.locator(tid('sis-setup-save')).isEnabled(), true);
    assert.equal(await totalText(page), '100.00% of 100%');
    // Delete the new unused one.
    await page.getByRole('button', { name: 'Delete Warm-ups' }).click();
    assert.equal(await page.locator(tid('sis-cat-row')).count(), 5);
    // Discard goes back to the saved order after a confirm.
    assert.equal(await page.locator(tid('sis-setup-discard')).isEnabled(), true);
    await page.locator(tid('sis-setup-discard')).click();
    await page.locator(tid('sis-confirm-dialog')).waitFor();
    await page.locator(tid('sis-confirm-cancel')).click();
    assert.equal(await page.locator(tid('sis-setup-discard')).isEnabled(), true);
    await page.locator(tid('sis-setup-discard')).click();
    await page.locator(tid('sis-confirm-ok')).click();
    assert.deepEqual(await page.locator(tid('sis-cat-name')).evaluateAll((els) => els.slice(0, 2).map((e) => e.value)), ['Unit Tests', 'Quizzes']);
    assert.equal(await page.locator(tid('sis-setup-save')).isDisabled(), true);
    assert.equal(saves.length, 0);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('unsaved changes are guarded: in-app navigation asks first, and the browser warns on unload', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 900 } });
  try {
    await open(s);
    const { page } = s;
    await page.locator(tid('sis-term-s2')).check();
    await page.locator(tid('sis-nav-home')).click();
    const dlg = page.locator(tid('sis-confirm-dialog'));
    await dlg.waitFor();
    assert.match(await dlg.textContent(), /Leave without saving\?/);
    assert.match(await dlg.textContent(), /You changed 1 thing/);
    await page.locator(tid('sis-confirm-cancel')).click();
    assert.equal(await page.locator(tid('sis-setup')).isVisible(), true);
    assert.equal(await page.locator(tid('sis-term-s2')).isChecked(), true, 'edits are kept');
    assert.equal(await page.evaluate(() => new URL(location.href).searchParams.get('page')), 'setup');
    // beforeunload is wired while dirty.
    const prevented = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    assert.equal(prevented, true);
    await page.locator(tid('sis-nav-home')).click();
    await dlg.waitFor();
    await page.locator(tid('sis-confirm-ok')).click();
    await page.locator(tid('sis-home')).waitFor();
    assert.equal(await page.evaluate(() => new URL(location.href).searchParams.get('page')), 'home');
    // Clean pages navigate freely and no longer warn.
    await page.locator(tid('sis-nav-setup')).click();
    await page.locator(tid('sis-setup')).waitFor();
    await page.locator(tid('sis-nav-home')).click();
    await page.locator(tid('sis-home')).waitFor();
    const quiet = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    assert.equal(quiet, false);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run({ include: [['[data-testid="sis-root"]']] },
    { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

for (const theme of ['light', 'dark']) {
  test(`setup has no axe violations at 360, 768 and 1366 (${theme}), also with errors showing`, async () => {
    const found = [];
    for (const width of [360, 768, 1366]) {
      const s = await newSession(env, { viewport: { width, height: 900 } });
      try {
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        await open(s);
        await s.page.waitForTimeout(350);
        assert.equal(await s.page.evaluate(() => document.documentElement.dataset.theme), theme);
        assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `no page scroll at ${width}`);
        found.push(...await axe(s.page, `${theme} ${width}`));
        await setWeight(s.page, 'Notebook', '25');
        await s.page.locator(tid('sis-term-s1-end')).fill('2027-02-01');
        await s.page.locator(tid('sis-term-error')).waitFor();
        found.push(...await axe(s.page, `${theme} ${width} errors`));
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

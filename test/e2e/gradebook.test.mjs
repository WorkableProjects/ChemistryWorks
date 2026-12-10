// Gradebook end to end: open it, see weighted totals, edit a cell, change a weight, export CSV, and the student late-policy notice.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startEnv, newSession, tid, poll, unlockAdmin, withAdminKey, createMockBackend, adhocTest, startTest } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const [ADA, BEN] = ['ada@example.org', 'ben@example.org'];
const past = '2026-01-10T20:00:00.000Z';

function backend() {
  const be = createMockBackend({
    classes: [{ id: 'c1', name: 'Period 3 Chemistry', period: '3', emails: [ADA, BEN] }],
    tests: [{ code: 'GB1', title: 'Quiz one' }, { code: 'GB2', title: 'Lab one' }],
    students: { [ADA]: 'Ada Lovelace', [BEN]: 'Ben Okafor' },
  });
  be.state.assignments.push(
    { id: 'a1', classId: 'c1', testCode: 'GB1', title: 'Quiz one', dueAt: past, lateAllowed: true, modes: [] },
    { id: 'a2', classId: 'c1', testCode: 'GB2', title: 'Lab one', dueAt: past, lateAllowed: true, modes: [] });
  const gb = { settings: null, overrides: {} };
  const sub = (email, code, pct, ts) => ({ timestamp: ts, submission_id: `${email}-${code}`, student_name: email === ADA ? 'Ada Lovelace' : 'Ben Okafor', student_email: email, test_code: code, test_title: code, score_achieved: pct, score_total: 100, percentage: pct, status: 'Auto-graded', responses: [] });
  const results = { GB1: [sub(ADA, 'GB1', 90, '2026-01-10T10:00:00Z')], GB2: [sub(ADA, 'GB2', 70, '2026-01-10T11:00:00Z'), sub(BEN, 'GB2', 100, '2026-01-10T12:00:00Z')] };
  const handle = (b) => {
    switch (b.action) {
      case 'getResults': return { result: 'success', rows: results[b.testCode] || [], now: Date.now() };
      case 'getGradebook': return { result: 'success', settings: gb.settings || {}, overrides: gb.overrides };
      case 'saveGradebookSettings': gb.settings = b.settings; return { result: 'success', settings: b.settings };
      case 'saveGradebookCell': {
        const mine = { ...(gb.overrides[b.email] || {}) };
        if (Object.keys(b.cell).length) mine[b.assignmentId] = b.cell; else delete mine[b.assignmentId];
        gb.overrides = { ...gb.overrides, [b.email]: mine };
        return { result: 'success', cell: b.cell };
      }
      default: return be.handle(b);
    }
  };
  return { be, gb, handle };
}

test('open the gradebook, edit a cell, change a weight, export CSV', async () => {
  const { gb, handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await withAdminKey(s);
    await unlockAdmin(s.page, s.url);
    const { page } = s;
    await page.locator(tid('tab-gradebook')).click();
    await page.locator(tid('gb-class')).waitFor();
    await page.locator(tid(`gb-cell-${ADA}-a1`)).waitFor();

    // No categories: one "All work" average. Ada (90, 70) = 80, Ben (missing 0, 100) = 50.
    assert.equal((await page.locator(tid(`gb-total-${ADA}`)).textContent()).trim(), '80%');
    assert.equal((await page.locator(tid(`gb-total-${BEN}`)).textContent()).trim(), '50%');
    assert.equal(await page.locator(tid(`gb-letter-${ADA}`)).getAttribute('data-grade'), 'B-');
    assert.equal(await page.locator(tid(`gb-cell-${BEN}-a1`)).getAttribute('data-state'), 'missing');
    assert.match(await page.locator(tid(`gb-cell-${BEN}-a1`)).textContent(), /Missing/);

    // Excuse Ben's missing quiz with the keyboard: his total becomes 100.
    await page.locator(tid(`gb-cell-${BEN}-a1`)).focus();
    await page.keyboard.press('Enter');
    await page.locator(tid('gb-edit')).waitFor();
    await page.locator(tid('gb-edit-excused')).check();
    await page.locator(tid('gb-edit-save')).click();
    await poll(async () => (await page.locator(tid(`gb-total-${BEN}`)).textContent()).trim() === '100%', { message: 'Ben total after excusing' });
    assert.deepEqual(gb.overrides[BEN].a1, { excused: true });
    assert.match(await page.locator(tid(`gb-cell-${BEN}-a1`)).textContent(), /Excused/);

    // Settings: two categories, change the weights, add a late policy.
    await page.locator(tid('gb-settings-btn')).click();
    await page.locator(tid('gb-settings')).waitFor();
    await page.locator(tid('gb-add-cat')).click();
    await page.locator(tid('gb-add-cat')).click();
    await page.locator(tid('gb-cat-name-0')).fill('Tests');
    await page.locator(tid('gb-cat-weight-0')).fill('75');
    await page.locator(tid('gb-cat-name-1')).fill('Labs');
    await page.locator(tid('gb-cat-weight-1')).fill('25');
    await page.locator(tid('gb-link-a1')).selectOption({ label: 'Tests' });
    await page.locator(tid('gb-link-a2')).selectOption({ label: 'Labs' });
    await page.locator(tid('gb-late-per')).fill('10');
    await page.locator(tid('gb-settings-save')).click();
    await poll(() => gb.settings && gb.settings.categories.length === 2, { message: 'settings saved' });
    assert.deepEqual(gb.settings.categories.map((c) => [c.name, c.weight]), [['Tests', 75], ['Labs', 25]]);
    assert.equal(gb.settings.latePolicy.percentPerDay, 10);
    // Ada: Tests 90 * 0.75 + Labs 70 * 0.25 = 85
    await poll(async () => (await page.locator(tid(`gb-total-${ADA}`)).textContent()).trim() === '85%', { message: 'weighted total' });

    // Export CSV
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator(tid('gb-export')).click()]);
    const csv = readFileSync(await dl.path(), 'utf8');
    assert.match(csv, /^Last Name,First Name,Email,Quiz one,Lab one,Tests average,Labs average,Total %,Letter/);
    assert.match(csv, /Lovelace,Ada,ada@example\.org,90,70,90,70,85,B/);
  } finally { await s.close(); }
});

test('student sees the late policy before submitting a late test', async () => {
  const { be, handle } = backend();
  const s = await newSession(env);
  try {
    be.attach(s);
    s.onGas = (b) => (b.action === 'getLatePolicy' ? { result: 'success', policy: { percentPerDay: 10, cap: 50, graceHours: 0 }, dueAt: past } : handle(b));
    s.serveTest('CHEM101', adhocTest('CHEM101'));
    await startTest(s, 'CHEM101');
    const { page } = s;
    await page.locator(tid('submit-btn')).click();
    await page.locator(tid('submit-modal')).waitFor();
    // The notice stays hidden (no empty box) until the policy arrives, then shows its text.
    await page.locator(tid('late-policy')).waitFor();
    assert.match(await page.locator(tid('late-policy')).textContent(), /Late work loses 10% per day, up to 50%\./);
  } finally { await s.close(); }
});

test('no late policy: the submit dialog shows no empty notice', async () => {
  const { be, handle } = backend();
  const s = await newSession(env);
  try {
    be.attach(s);
    s.onGas = (b) => (b.action === 'getLatePolicy' ? { result: 'success', policy: null } : handle(b));
    s.serveTest('CHEM101', adhocTest('CHEM101'));
    await startTest(s, 'CHEM101');
    const { page } = s;
    await page.locator(tid('submit-btn')).click();
    await page.locator(tid('submit-modal')).waitFor();
    await page.waitForTimeout(300); // let the policy request answer
    assert.equal(await page.locator(tid('late-policy')).isVisible(), false);
  } finally { await s.close(); }
});

// Portfolio (#80): growth chart and table, stalled-growth cue, reflections, corrections with teacher credit, the printed report,
// the teacher's review in the student overview, the stalled list under At-risk, and the builder's corrections setting.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, withSession, tid, poll, waitText, signInStudentAs, createMockBackend, adhocTest, unlockAdmin, withAdminKey, STUDENT } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const AXE_SOURCE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
async function axeProblems(page) {
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`));
}

const EMAIL = STUDENT.email;
const day = (n) => `2026-10-${String(n).padStart(2, '0')}T10:00:00.000Z`;
const SCORES = [['T1', 1, 50], ['T2', 8, 52], ['T3', 15, 49], ['T4', 22, 48]];
const serverResults = SCORES.map(([code, d, pct]) => ({ testCode: code, title: `Test ${code}`, submittedAt: day(d), status: 'released', released: true, percentage: pct, scoreAchieved: pct / 10, scoreTotal: 10 }));
const localT4 = { submission_id: 'sub-t4', student_email: EMAIL, student_name: STUDENT.name, test_code: 'T4', test_title: 'Test T4', submitted_at: day(22),
  responses: [
    { questionId: 'q1', questionText: 'Pick B', givenAnswerText: 'A', correctAnswerText: 'B', pointsPossible: 1, pointsEarned: 0 },
    { questionId: 'q2', questionText: 'Water is wet.', givenAnswerText: 'False', correctAnswerText: 'True', pointsPossible: 1, pointsEarned: 0 },
  ] };
const LONG = 'I picked A because I rushed. B is right since the units match.';

async function stubPrint(s) {
  await s.context.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
}

test('growth chart, stalled cue, reflection, corrections and the printed report', async () => {
  const be = createMockBackend({ classes: [{ id: 'c1', name: 'Period 3', period: '3', emails: [EMAIL] }], tests: [], students: { [EMAIL]: STUDENT.name }, profile: { results: serverResults } });
  const s = await newSession(env);
  try {
    const state = { corrections: [], reflections: [] };
    s.onGas = (b) => {
      switch (b.action) {
        case 'getFeedback': return { result: 'success', released: true, grades: {}, tagIndex: {}, comments: {} };
        case 'portfolioData': return { result: 'success', corrections: state.corrections, reflections: state.reflections, settings: { T4: { enabled: true, maxCreditBack: 50 } } };
        case 'submitCorrection':
          for (const it of b.items) state.corrections.push({ id: `cor-${state.corrections.length + 1}`, submissionId: b.submissionId, email: EMAIL, testCode: 'T4', questionId: it.questionId, explanation: it.explanation, status: 'pending',
            pointsPossible: 1, pointsEarned: 0, creditPoints: 0, teacherNote: '', submittedAt: new Date().toISOString() });
          return { result: 'success', saved: b.items.length, corrections: state.corrections };
        case 'saveReflection': state.reflections = [{ testCode: b.testCode, text: b.text, updatedAt: new Date().toISOString() }]; return { result: 'success' };
        case 'csMySessions': return { result: 'success', sessions: [{ id: 'k1', status: 'booked', start: day(20), end: day(20), note: 'Moles help', title: '' }] };
        default: return be.handle(b);
      }
    };
    for (const [code, , ] of SCORES) s.serveTest(code, adhocTest(code, { title: `Test ${code}`, ...(code === 'T4' ? { unit: 'Unit 2', passingPercent: 70, corrections: { enabled: true, maxCreditBack: 50 } } : {}) }));
    await s.context.addInitScript((r) => { if (!localStorage.getItem('cw:localResults')) localStorage.setItem('cw:localResults', JSON.stringify([r])); }, localT4);
    await stubPrint(s);
    await s.page.emulateMedia({ reducedMotion: 'reduce' }); // a fading dialog would be scanned half transparent
    await signInStudentAs(s);
    const page = s.page;
    await page.goto(s.url + '/');
    await page.locator(tid('portfolio-link')).click();
    await page.locator(tid('portfolio')).waitFor();
    assert.match(page.url(), /view=portfolio/);

    // Totals, accessible chart and its table, growth by unit.
    await waitText(page.locator(tid('pf-stat-tests')), /4/);
    await waitText(page.locator(tid('pf-stat-average')), /50%/);
    const chart = page.locator(`${tid('pf-chart')} svg`);
    await chart.waitFor();
    assert.equal(await chart.getAttribute('role'), 'img');
    assert.match(await chart.getAttribute('aria-label'), /4 test scores, from 50% to 48%/);
    assert.equal(await chart.locator('circle').count(), 4);
    assert.equal(await page.locator(`${tid('pf-chart-table')} tbody tr`).count(), 4);
    assert.equal(await page.locator(`${tid('pf-units')} tbody tr`).count(), 4, 'Unit 2 for T4, the title for the others');
    assert.match(await page.locator(tid('pf-units')).textContent(), /Unit 2/);
    // The last four scores are flat or falling and below the pass mark.
    await page.locator(tid('pf-stall')).waitFor();
    assert.match(await page.locator(tid('pf-stall')).textContent(), /flat or dropped/);
    assert.match(await page.locator(tid('pf-sessions')).textContent(), /Moles help/);

    // Reflection.
    const t4 = page.locator('[data-testid^="pf-test-"][data-code="T4"]');
    await t4.locator('summary').click();
    await page.locator(tid('pf-reflect-T4')).fill('Slow down and check the units');
    await page.locator(tid('pf-reflect-save-T4')).click();
    await waitText(page.locator(tid('pf-reflect-status-T4')), /Saved\. Your teacher can read this/);
    const refl = s.gas.find((b) => b.action === 'saveReflection');
    assert.equal(refl.testCode, 'T4');
    assert.equal(refl.text, 'Slow down and check the units');
    assert.equal(await page.locator('[data-testid^="pf-correct-"]').count(), 1, 'only the test with corrections on offers them');

    assert.deepEqual(await axeProblems(page), [], 'the portfolio with data has no serious axe violations');

    // Corrections: an explanation is required for each question you send.
    await page.locator(tid('pf-correct-T4')).click();
    const dlg = page.locator(tid('pf-correction'));
    await dlg.waitFor();
    assert.equal(await dlg.locator('[data-testid^="pf-corr-item-"]').count(), 2);
    assert.match(await dlg.textContent(), /up to 50% of the points you missed/);
    assert.deepEqual(await axeProblems(page), [], 'the corrections dialog has no serious axe violations');
    await dlg.locator(tid('pf-corr-send')).click();
    assert.match(await dlg.locator(tid('pf-corr-error')).textContent(), /at least one question/);
    await dlg.locator(tid('pf-corr-text-T4:q1')).fill('too short');
    await dlg.locator(tid('pf-corr-send')).click();
    assert.match(await dlg.locator(tid('pf-corr-error')).textContent(), /at least 10 characters/);
    await dlg.locator(tid('pf-corr-text-T4:q1')).fill(LONG);
    await dlg.locator(tid('pf-corr-send')).click();
    await dlg.waitFor({ state: 'detached' });
    const sent = s.gas.find((b) => b.action === 'submitCorrection');
    assert.equal(sent.submissionId, 'sub-t4');
    assert.deepEqual(sent.items, [{ questionId: 'q1', explanation: LONG }]);
    await waitText(page.locator(tid('pf-corr-status-T4')), /Question q1: waiting for your teacher/);

    // Printed report: the document is built from the same data.
    await page.locator(tid('pf-report-from')).fill('2026-08-01');
    await page.locator(tid('pf-report-print')).click();
    await page.waitForFunction(() => window.__printed === 1);
    const doc = page.locator(`#print-root ${tid('pf-report-doc')}`);
    const text = await doc.textContent();
    assert.match(text, /Student report/);
    assert.match(text, /Ada Lovelace/);
    assert.match(text, /Recent scores are flat or falling and below the pass mark/);
    assert.match(text, /Slow down and check the units/);
    assert.match(text, /Moles help/);
    assert.equal(await doc.locator('tbody tr').filter({ hasText: /Test T[1-4]/ }).count() >= 4, true);
    assert.deepEqual(s.errors.filter((e) => !/Content Security Policy/.test(e)), [], 'axe asks for the blocked web fonts; nothing else may be logged');
  } finally { await s.close(); }
});

test('the teacher reviews a correction, sees stalled growth, and finds the student under At-risk', () => withSession(env, {}, async (s) => {
  const { page } = s;
  await withAdminKey(s);
  const corr = { id: 'cor-1', submissionId: 'sub-t4', email: EMAIL, name: STUDENT.name, testCode: 'T4', questionId: 'q1', questionText: 'Pick B', explanation: LONG, status: 'pending', pointsPossible: 2, pointsEarned: 0, creditPoints: 0, teacherNote: '', submittedAt: day(23) };
  const row = (code, d, pct) => ({ timestamp: day(d), submission_id: `s-${code}`, student_name: STUDENT.name, student_email: EMAIL, test_code: code, test_title: `Test ${code}`, score_achieved: pct, score_total: 100, percentage: pct, status: 'Auto-graded', responses: [], flags: {} });
  const calls = [];
  s.onGas = (b) => {
    calls.push(b);
    switch (b.action) {
      case 'getStudentProfileAdmin': return { result: 'success', profile: { email: EMAIL, name: STUDENT.name, lastSeen: day(23), streakDays: 1 }, classes: [{ id: 'c1', name: 'Period 3', period: '3' }], attempts: [], accommodations: [], results: [] };
      case 'getResults': return { result: 'success', rows: SCORES.map(([c, d, p]) => row(c, d, p)), now: Date.now() };
      case 'listAssignments': return { result: 'success', assignments: [] };
      case 'listCorrections': return { result: 'success', corrections: [corr], settings: { T4: { enabled: true, maxCreditBack: 50 } } };
      case 'listReflections': return { result: 'success', reflections: [{ email: EMAIL, name: STUDENT.name, testCode: 'T4', text: 'Check units first', updatedAt: day(23) }] };
      case 'reviewCorrection':
        if (b.creditPoints > 1) return { result: 'error', error: 'credit_too_high', max: 1 };
        Object.assign(corr, { status: b.status, creditPoints: b.status === 'approved' ? b.creditPoints : 0, teacherNote: b.note || '' });
        return { result: 'success', correction: corr, max: 1 };
      case 'csAtRiskList': return { result: 'success', students: [] };
      default: return null;
    }
  };
  await unlockAdmin(page, s.url, { dashboard: true });
  // Any linked student name opens the overview panel; stand in for one.
  await page.evaluate((em) => {
    const a = document.createElement('a');
    a.href = `?admin=true&section=student&email=${encodeURIComponent(em)}`; a.textContent = 'Ada Lovelace'; a.dataset.testid = 'fake-student-link';
    document.querySelector('[data-testid="admin"]').append(a);
  }, EMAIL);
  await page.locator(tid('fake-student-link')).click();
  await page.locator(tid('student-view')).waitFor();
  const panel = page.locator(tid('student-corrections'));
  await panel.waitFor();
  const item = panel.locator(tid('corr-cor-1'));
  await item.waitFor();
  assert.match(await item.textContent(), /Student explanation.*I picked A because I rushed/s);
  assert.match(await item.textContent(), /Up to 1 back/);
  assert.match(await panel.locator(tid('student-reflections')).textContent(), /Check units first/);
  await page.locator(tid('student-growth-stalled')).waitFor();
  assert.match(await page.locator(tid('student-growth-stalled')).textContent(), /50%, 52%, 49%, 48%/);

  // More than the test allows is refused; the default credit is accepted.
  await item.locator(tid('corr-credit-cor-1')).fill('1.5');
  await item.locator(tid('corr-approve-cor-1')).click();
  await poll(() => calls.some((b) => b.action === 'reviewCorrection'), { message: 'review sent' });
  await waitText(item.locator('.field-error'), /more than this test allows/);
  await item.locator(tid('corr-credit-cor-1')).fill('1');
  await item.locator(tid('corr-note-cor-1')).fill('Good fix');
  await item.locator(tid('corr-approve-cor-1')).click();
  await waitText(page.locator(`${tid('corr-cor-1')} .pill`), /Approved, \+1/);
  const ok = calls.filter((b) => b.action === 'reviewCorrection').at(-1);
  assert.deepEqual([ok.id, ok.status, ok.creditPoints, ok.note], ['cor-1', 'approved', 1, 'Good fix']);

  // At-risk students lists the stalled student too.
  await page.keyboard.press('Escape');
  await page.locator(tid('tab-atrisk')).click();
  await page.locator(tid('growth-stalled')).waitFor();
  const stalled = page.locator(tid(`stalled-${EMAIL}`));
  await stalled.waitFor();
  assert.match(await stalled.textContent(), /50%, 52%, 49%, 48%/);
  assert.match(await stalled.textContent(), /points per test/);
}));

test('the builder has a corrections setting that is saved with the test', () => withSession(env, {}, async ({ page, url }) => {
  await unlockAdmin(page, url);
  await page.locator(tid('new-test')).click();
  await page.locator(tid('test-code')).fill('CORR1');
  await page.locator(tid('test-title')).fill('Corrections test');
  const setting = page.locator(tid('corrections-setting'));
  await setting.waitFor();
  assert.equal(await page.locator(tid('corrections-credit')).isDisabled(), true, 'the credit is only editable once corrections are on');
  await page.locator(`${tid('corrections-enabled')}`).evaluate((el) => el.click());
  await page.locator(tid('corrections-credit')).fill('40');
  await page.locator(tid('builder-mode-json')).click();
  const obj = JSON.parse(await page.locator(tid('json-textarea')).inputValue());
  assert.deepEqual(obj.corrections, { enabled: true, maxCreditBack: 40 });
}));

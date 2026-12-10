import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, tid, poll, waitText, unlockAdmin } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const OPTIONS = [{ id: 'a', text: 'Alpha' }, { id: 'b', text: 'Beta' }, { id: 'c', text: 'Gamma' }];
const mcq = (id, text, correct) => ({ id, type: 'mcq', text, points: 1, options: OPTIONS, correctAnswer: correct });
const TEST = {
  code: 'ITEM1', title: 'Item analysis sample', description: '', timeLimitMinutes: null,
  questions: [mcq('q1', 'Everybody knows this', 'a'), mcq('q2', 'Separates the class', 'a'), mcq('q3', 'Keyed to the wrong letter', 'a'), mcq('q4', 'More separation', 'a')],
};
// q1: all right. q2 and q4: the top six students are right. q3: only the bottom six are right (strong students pick Beta).
const scores = (i) => [1, i < 6 ? 1 : 0, i < 6 ? 0 : 1, i < 6 ? 1 : 0];
const response = (qid, s) => ({ questionId: qid, type: 'mcq', questionText: qid, pointsPossible: 1, pointsEarned: s, isCorrect: s === 1, answered: true, needsGrading: false, manual: false,
  givenAnswer: s === 1 ? 'a' : 'b', givenAnswerText: s === 1 ? 'Alpha' : 'Beta', correctAnswerText: 'Alpha' });
const rows = Array.from({ length: 12 }, (_, i) => {
  const sc = scores(i);
  const total = sc.reduce((a, b) => a + b, 0);
  return { submission_id: `sub-${i}`, timestamp: `2026-03-01T10:${String(i).padStart(2, '0')}:00Z`, student_name: `Student ${i}`, student_email: `s${i}@example.org`,
    test_code: 'ITEM1', test_title: 'Item analysis sample', score_achieved: total, score_total: 4, percentage: total * 25, duration_seconds: 600, status: 'Auto-graded',
    grades: null, comments: {}, released_at: '', responses: sc.map((s, j) => response(`q${j + 1}`, s)) };
});

async function openReport(s) {
  const { page, url } = s;
  s.serveTest('ITEM1', TEST);
  s.onGas = (body) => {
    if (body.action === 'getResults') return { result: 'success', rows };
    if (body.action === 'applyRegrade') return { result: 'success', regraded: body.updates.length };
    return null;
  };
  await unlockAdmin(page, url);
  await page.evaluate(() => sessionStorage.setItem('cw:adminKey', JSON.stringify('secret')));
  await page.locator(tid('tab-grading')).click();
  await page.locator(tid('grading-test-filter')).selectOption('ITEM1');
  await page.locator(tid('grading-status-filter')).selectOption('all');
  await page.locator(tid('grading-row')).first().waitFor();
  await page.locator(tid('item-analysis')).click();
  await page.locator(tid('ia-table')).waitFor();
}

test('item analysis: statistics, flags, reliability and CSV export', () => withSession(env, {}, async (s) => {
  const { page } = s;
  await openReport(s);
  assert.equal(await page.locator(tid('ia-row')).count(), 4);
  await waitText(page.locator(tid('ia-n-total')), '12');
  const row = (id) => page.locator(`${tid('ia-row')}[data-qid="${id}"]`);
  await waitText(row('q1').locator(tid('ia-p')), '100%');
  await waitText(row('q2').locator(tid('ia-p')), '50%');
  await row('q1').locator(tid('ia-flag-too-easy')).waitFor();
  await row('q3').locator(tid('ia-flag-keyed-wrong')).waitFor();
  assert.equal(await row('q2').locator(tid('ia-flag-keyed-wrong')).count(), 0);
  await page.locator(tid('ia-reliability')).waitFor();
  assert.match(await page.locator(tid('ia-no-time')).textContent(), /not recorded/);

  // Details: option counts and the fix actions.
  await page.locator(tid('ia-toggle-q3')).click();
  await page.locator(tid('ia-distractors')).waitFor();
  assert.equal(await page.locator(tid('ia-distractor')).count(), 3);
  assert.equal(await page.locator(tid('ia-fix-key')).isVisible(), true);

  // The disclosure explains the numbers in words.
  await page.locator(tid('ia-help')).locator('summary').click();
  await waitText(page.locator(tid('ia-help')), /correlation/);

  const [download] = await Promise.all([page.waitForEvent('download'), page.locator(tid('ia-export-csv')).click()]);
  assert.equal(download.suggestedFilename(), 'item-analysis-ITEM1.csv');
  const csv = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^Question,Id,Type,Text,Points,Responses,Difficulty \(% correct\),Discrimination/);
  assert.match(lines[1], /^1,q1,mcq,Everybody knows this,1,12,100,/);
  assert.match(lines[1], /Too easy/);
  assert.match(lines[3], /May be keyed wrong/);
}));

test('item analysis: give everyone credit asks first, then sends applyRegrade', () => withSession(env, {}, async (s) => {
  const { page } = s;
  await openReport(s);
  await page.locator(tid('ia-toggle-q3')).click();
  await page.locator(tid('ia-credit')).click();
  await page.locator(tid('ia-confirm-modal')).waitFor();
  assert.equal(s.gas.filter((b) => b.action === 'applyRegrade').length, 0); // nothing before the confirm
  await page.locator(tid('ia-confirm')).click();
  await poll(() => s.gas.some((b) => b.action === 'applyRegrade'), { message: 'applyRegrade POST' });
  const call = s.gas.find((b) => b.action === 'applyRegrade');
  assert.equal(call.testCode, 'ITEM1');
  assert.equal(call.updates.length, 12);
  const u = call.updates.find((x) => x.submissionId === 'sub-0'); // student 0 missed q3
  assert.equal(u.responses[2].pointsEarned, 1);
  assert.equal(u.scoreAchieved, 4);
  await page.locator(tid('toast')).filter({ hasText: 'Updated 12' }).waitFor();
}));

test('item analysis: back returns to the submissions list; the button needs one test selected', () => withSession(env, {}, async (s) => {
  const { page } = s;
  await openReport(s);
  await page.locator(tid('ia-back')).click();
  await page.locator(tid('grading-table')).waitFor();
  await page.locator(tid('grading-test-filter')).selectOption('all');
  assert.equal(await page.locator(tid('item-analysis')).count(), 0);
}));

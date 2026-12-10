// #92: tips for wrong answers, worked solutions, "Try one like this", mistakes by skill, and the teacher's timing settings.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, startTest, submit, goNext, A, tid, waitText, STUDENT, unlockAdmin, addQuestion } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const testObj = (code, feedbackTiming) => ({
  code, title: 'Feedback plus', description: '', timeLimitMinutes: null, showResults: true, showCorrectAnswers: true,
  ...(feedbackTiming ? { feedbackTiming } : {}),
  questions: [
    { id: 'q1', type: 'formula', text: 'Write the formula for aluminium oxide.', points: 1, correctAnswer: 'Al2O3', tags: ['ions'],
      solution: 'Al is 3+ and O is 2-. Two Al give +6, three O give -6.' },
    { id: 'q2', type: 'formula', text: 'Write the formula for magnesium chloride.', points: 1, correctAnswer: 'MgCl2', tags: ['ions'] },
    { id: 'q3', type: 'numeric', text: 'Double {m} g.', points: 1, correctAnswer: 0, tolerance: 0, toleranceType: 'absolute', unit: 'g',
      variables: { m: { pick: [10] } }, answerFormula: '= m * 2', solution: 'Double {m} g to get {answer} g.' },
  ],
});

async function takeAndSubmit(s, code) {
  const { page } = s;
  await startTest(s, code);
  await A.formula(page, 'AlO'); await goNext(page); // wrong: charges not balanced
  await A.formula(page, 'MgCl2'); await goNext(page); // right
  await A.numeric(page, '5'); // wrong
  await submit(page);
}

test('immediate: tip, worked solution, Try one like this and Mistakes by skill', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('FBK1', testObj('FBK1', { solutions: 'immediate', wrongAnswerTips: 'immediate', retrySimilar: 'immediate' }));
  await takeAndSubmit(s, 'FBK1');

  const q1 = page.locator(tid('help-q1'));
  await waitText(q1.locator(tid('wrong-answer-tip')), /Charges must add to zero: Al³⁺ and O²⁻ need a 2:3 ratio/);
  const sol = q1.locator(tid('worked-solution'));
  assert.equal(await sol.evaluate((d) => d.open), false);
  await sol.locator('summary').click();
  await waitText(sol, /Two Al give \+6/);
  assert.equal(await page.locator(tid('help-q2')).count(), 0, 'a right answer has no help block');

  // Try one like this: another question with the same tag (q2) opens as ungraded practice.
  await q1.locator(tid('try-similar-q1')).click();
  const round = page.locator(tid('practice-round'));
  await round.waitFor();
  await waitText(round, /magnesium chloride/);
  await round.locator(tid('formula-input')).fill('MgCl2');
  await round.locator(tid('practice-check')).click();
  await round.locator(tid('practice-result')).waitFor();
  assert.equal(await round.locator(tid('practice-result')).getAttribute('data-outcome'), 'correct');
  await round.locator(tid('practice-done')).click();
  await page.locator(tid('practice-dialog')).waitFor({ state: 'detached' });

  // Algorithmic: a new variant, and the worked solution uses the student's own numbers.
  const q3 = page.locator(tid('help-q3'));
  await q3.locator(tid('worked-solution') + ' summary').click();
  await waitText(q3.locator(tid('worked-solution')), /Double 10 g to get 20 g\./);
  await q3.locator(tid('try-similar-q3')).click();
  await page.locator(tid('practice-round')).waitFor();
  await waitText(page.locator(tid('practice-round')), /Double 10 g\./);
  await page.locator(tid('practice-close')).click();
  await page.locator(tid('practice-dialog')).waitFor({ state: 'detached' });

  // Mistakes by skill: grouped by tag, with a practice button.
  const row = page.locator(tid('mistakes-by-skill')).locator(tid('skill-row'));
  assert.equal(await row.count(), 1);
  await waitText(row, /1 missed/);
  await row.locator('button').click();
  await page.locator(tid('practice-round')).waitFor();
  await page.locator(tid('practice-close')).click();

  // Practice never touches the submission: only the one real submission was sent.
  assert.equal(s.gas.filter((b) => b.submission_id).length, 1);
}));

test('default timing is "when grades are released": nothing shows right after submit', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('FBK2', testObj('FBK2'));
  await takeAndSubmit(s, 'FBK2');
  assert.equal(await page.locator(tid('review-item-q1')).count(), 1);
  assert.equal(await page.locator(tid('wrong-answer-tip')).count(), 0);
  assert.equal(await page.locator(tid('worked-solution')).count(), 0);
  assert.equal(await page.locator('[data-testid^="try-similar-"]').count(), 0);
  assert.equal(await page.locator(tid('mistakes-by-skill')).count(), 0);
}));

test('never hides everything', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('FBK3', testObj('FBK3', { solutions: 'never', wrongAnswerTips: 'never', retrySimilar: 'never' }));
  await takeAndSubmit(s, 'FBK3');
  assert.equal(await page.locator(tid('review-item-q1')).count(), 1);
  assert.equal(await page.locator(tid('wrong-answer-tip')).count(), 0);
  assert.equal(await page.locator(tid('worked-solution')).count(), 0);
  assert.equal(await page.locator(tid('mistakes-by-skill')).count(), 0);
}));

test('released feedback page shows the help under the default timing', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('FBK4', testObj('FBK4'));
  await takeAndSubmit(s, 'FBK4');
  const sub = s.gas.find((b) => b.submission_id);
  s.onGas = (b) => (b.action === 'getFeedback' ? {
    result: 'success', released: true, released_at: '2026-03-01T10:00:00Z', status: 'Graded',
    final_score: 1, score_total: sub.score_total, final_percentage: 33.3, grades: {}, comments: {},
  } : null);
  await page.locator(tid('home-btn')).first().click();
  await page.locator(tid('home')).waitFor();
  await page.waitForLoadState('networkidle');
  await page.evaluate((x) => {
    const key = `cw:profile:${x.email}`;
    const rec = JSON.parse(localStorage.getItem(key) || '{}');
    rec.server = { profile: {}, attempts: [], assigned: [], hub: null, results: [{
      testCode: x.sub.test_code, title: x.sub.test_title, submittedAt: x.sub.submitted_at, released: true, status: 'released',
      percentage: 33.3, scoreAchieved: 1, scoreTotal: x.sub.score_total }] };
    localStorage.setItem(key, JSON.stringify(rec));
  }, { email: STUDENT.email.toLowerCase(), sub });
  await page.reload();
  await page.locator(tid('home')).waitFor();
  await page.locator('[data-testid^="view-feedback-"]').first().waitFor();
  await page.evaluate(async () => {
    const { getUser } = await import('/js/lib/auth.js');
    Object.assign(getUser(), { provider: 'google', idToken: 'test-token', idTokenExp: Math.floor(Date.now() / 1000) + 3600 });
  });
  await page.locator('[data-testid^="view-feedback-"]').first().click();
  await page.locator(tid('feedback-released')).waitFor();
  const q1 = page.locator(tid('help-q1'));
  await waitText(q1.locator(tid('wrong-answer-tip')), /Charges must add to zero/);
  await q1.locator(tid('worked-solution') + ' summary').click();
  await waitText(q1.locator(tid('worked-solution')), /Two Al give/);
  await q1.locator(tid('try-similar-q1')).click();
  await page.locator(tid('practice-round')).waitFor();
  await page.locator(tid('practice-close')).click();
  assert.equal(await page.locator(tid('mistakes-by-skill')).count(), 1);
}));

test('builder: timing settings, worked solution and wrong-answer messages end up in the test', () => withSession(env, {}, async ({ page, url }) => {
  await unlockAdmin(page, url);
  await page.locator(tid('new-test')).click();
  await page.locator(tid('test-code')).fill('FBB1');
  await page.locator(tid('test-title')).fill('Builder feedback');
  await page.locator(tid('timing-solutions')).selectOption('immediate');
  await page.locator(tid('timing-retrySimilar')).selectOption('never');
  await addQuestion(page, 'formula');
  await page.locator(tid('q-solution')).fill('Step 1: balance the charges.');
  await page.locator(tid('q-wrong-add')).click();
  await page.locator(tid('q-wrong-match-0')).fill('AlO');
  await page.locator(tid('q-wrong-message-0')).fill('Charges must add to zero.');
  await page.locator(tid('builder-mode-json')).click();
  const obj = JSON.parse(await page.locator(tid('json-textarea')).inputValue());
  assert.deepEqual(obj.feedbackTiming, { solutions: 'immediate', wrongAnswerTips: 'release', retrySimilar: 'never' });
  assert.equal(obj.questions[0].solution, 'Step 1: balance the charges.');
  assert.deepEqual(obj.questions[0].wrongAnswers, [{ match: 'AlO', message: 'Charges must add to zero.' }]);
}));

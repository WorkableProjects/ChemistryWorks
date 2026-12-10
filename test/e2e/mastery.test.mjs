// Mastery by skill and adaptive practice (#72): a student who misses ionic formula questions sees the skill as Developing,
// gets an adaptive practice set on it, and the teacher's heat map shows the skill move after the next test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, tid, poll, waitText, unlockAdmin, waitAttr, startTest, signIn, A, goNext, submit, STUDENT } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const TAG = 'tg_io12fm';
const TAG_NAME = 'Ionic formulas';
const NOT = { result: 'success', submitted: false, blocking: false, attempts: 0, latest: null, others: [] };

const ionTest = (code, n) => ({
  code, title: `Ionic formulas ${code}`, description: '', timeLimitMinutes: null, gameMode: true, showResults: true, showCorrectAnswers: true,
  questions: Array.from({ length: n }, (_, i) => ({
    id: `${code.toLowerCase()}q${i + 1}`, type: 'mcq', text: `Formula of compound ${code} ${i + 1}`, points: 1, tags: [TAG],
    options: [{ id: 'a', text: 'Wrong formula' }, { id: 'b', text: 'Right formula' }], correctAnswer: 'b', explanation: 'Balance the charges.',
  })),
});

/** Take a test in the runner: every answer `pick`, then submit. */
async function take(page, n, pick) {
  for (let i = 0; i < n; i++) {
    await A.mcq(page, pick);
    if (i < n - 1) await goNext(page);
  }
  await submit(page);
}

test('a student who misses ionic formulas gets an adaptive set and the teacher sees the skill move', () => withSession(env, {}, async (s) => {
  const { page } = s;
  const ion1 = ionTest('ION1', 3);
  const ion2 = ionTest('ION2', 6);
  s.serveTest('ION1', ion1);
  s.serveTest('ION2', ion2);
  const submissions = () => s.gas.filter((b) => b && Array.isArray(b.responses));
  let rows = [];
  s.onGas = (b) => {
    switch (b.action) {
      case 'getStudentStatus': return NOT;
      case 'getResults': return { result: 'success', rows, now: Date.now() };
      case 'listClasses': return { result: 'success', classes: [{ id: 'c1', name: 'Period 3 Chemistry', period: '3', emails: [STUDENT.email], updated_at: '', updated_by: '' }] };
      case 'listTags': return { result: 'success', tags: [{ id: TAG, ownerEmail: 'admin@example.org', ownerName: 'admin', name: TAG_NAME, color: 'teal', description: '', mergedInto: '', usage: { questions: 9, tests: 2 } }] };
      case 'listBank': return { result: 'success', items: [] };
      case 'publishTest': return { result: 'success', tags: [] };
      case 'saveAssignment': return { result: 'success', assignment: { id: 'asg1', classId: b.assignment.classId, testCode: b.assignment.testCode } };
      default: return null;
    }
  };

  // 1. The student answers every ionic formula question wrong. The mode switcher offers Adaptive practice.
  await startTest(s, 'ION1');
  await page.locator(tid('mode-option-adaptive')).waitFor();
  await take(page, 3, 'a');
  assert.equal(submissions().length, 1, 'the submission reached the backend');

  // 2. My skills lists the skill as Developing, by name, and offers to practise it.
  await page.evaluate(async () => {
    const { rememberTagIndex } = await import('/js/lib/tag-stats.js');
    for (const c of ['ION1', 'ION2']) rememberTagIndex(c, { tg_io12fm: { name: 'Ionic formulas', color: 'teal' } });
  });
  await page.locator(tid('home-btn')).first().click();
  await page.locator(tid('home')).waitFor();
  await page.locator(tid('skills-link')).click();
  const card = page.locator(tid(`skill-${TAG}`));
  await card.waitFor();
  assert.equal(await card.getAttribute('data-level'), 'developing');
  await waitText(card, new RegExp(TAG_NAME));
  assert.match(await card.textContent(), /Developing/, 'the level is text, not only colour');
  assert.doesNotMatch(await page.locator(tid('skills')).textContent(), new RegExp(TAG), 'the tag id is never shown');
  await page.locator(tid(`skills-next-${TAG}`)).waitFor();

  // 3. Practise: an adaptive set built from this skill. Right answers, a summary with the skill change.
  await page.locator(tid(`skill-practise-${TAG}`)).click();
  await page.locator(`${tid('mode-shell')}[data-mode="adaptive"]`).waitFor();
  await page.locator(tid('mode-start')).click();
  for (let i = 0; i < 3; i++) {
    await page.locator(tid('mode-question')).waitFor();
    await waitText(page.locator(tid('adaptive-skill')), new RegExp(TAG_NAME));
    await page.locator(`${tid('mode-widget')} ${tid('option-b')}`).click();
    await page.locator(tid('mode-check')).click();
    await page.locator(`${tid('mode-feedback')}[data-outcome="correct"]`).waitFor();
    await page.locator(tid('mode-next')).click();
  }
  await page.locator(tid('adaptive-summary')).waitFor();
  await waitText(page.locator(tid('adaptive-correct')), '3 of 3');
  const change = page.locator(tid('adaptive-change'));
  assert.equal(await change.count(), 1);
  assert.equal(await change.getAttribute('data-tag'), TAG);
  assert.match(await change.textContent(), new RegExp(`${TAG_NAME}.*Developing.*Developing`), 'before and after are written out');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => /progress:.*ADAPTIVE-/i.test(k)).length), 0, 'the mixed set leaves no unfinished test behind');

  // The practice answers count as evidence: back on My skills the skill has six items.
  await page.locator(tid('adaptive-skills')).click();
  await waitText(page.locator(tid(`skill-${TAG}`)).locator('.skill-card__meta'), /from 6 questions/);

  // 4. A follow-up test, all right.
  await page.locator(tid('skills-back')).click();
  await page.locator(tid('home')).waitFor();
  await page.locator(tid('home-code-input')).fill('ION2');
  await page.locator(tid('home-code-submit')).click();
  await page.locator(tid('runner')).waitFor();
  await take(page, 6, 'b');
  assert.equal(submissions().length, 2);

  // 5. The teacher's heat map: Developing after the first test, Proficient after the second.
  const admin = await s.context.newPage();
  admin.on('pageerror', (e) => s.errors.push(`pageerror: ${e.message}`));
  const cell = admin.locator(tid(`mastery-cell-${STUDENT.email}-${TAG}`));
  const open = async () => {
    await unlockAdmin(admin, s.url);
    await admin.evaluate(() => sessionStorage.setItem('cw:adminKey', JSON.stringify('secret')));
    await admin.locator(tid('tab-mastery')).click();
    await admin.locator(tid('mastery-class')).waitFor();
    await poll(async () => (await admin.locator(`${tid('mastery-class')} option`).count()) > 1, { message: 'class list' });
    await admin.locator(tid('mastery-class')).selectOption('c1');
    await cell.waitFor();
  };
  rows = [submissions()[0]];
  await open();
  await waitAttr(cell, 'data-level', 'developing');
  assert.match(await cell.getAttribute('aria-label'), new RegExp(`${TAG_NAME}: Developing`));
  assert.ok(await admin.locator(`${tid('mastery-skill-' + TAG)}`).textContent().then((t) => t.includes(TAG_NAME)), 'the column is named from the Sheet tag');

  // Click the cell: the wrong answers behind it, then assign practice.
  await cell.click();
  await admin.locator(tid('mastery-drawer')).waitFor();
  assert.equal(await admin.locator(tid('mastery-wrong-item')).count(), 3);
  assert.match(await admin.locator(tid('mastery-wrong')).textContent(), /Wrong formula/);
  await admin.locator(tid('mastery-assign')).click();
  await poll(() => s.gas.some((b) => b.action === 'saveAssignment'), { message: 'assignment saved' });
  const pub = s.gas.find((b) => b.action === 'publishTest');
  assert.ok(pub, 'the practice test was published');
  assert.equal(pub.test.questions.length, 3);
  assert.ok(pub.test.questions.every((q) => q.tags.includes(TAG)));
  assert.match(pub.test.title, /Practice: Ionic formulas/);
  assert.ok(Array.isArray(pub.tagDefs) && pub.tagDefs.length === 0 || pub.tagDefs.every((t) => t.id === TAG));
  const asg = s.gas.find((b) => b.action === 'saveAssignment');
  assert.equal(asg.assignment.classId, 'c1');
  assert.equal(asg.assignment.testCode, pub.test.code);
  assert.equal(asg.assignment.required, false);
  assert.match(asg.assignment.instructions, /Ada Lovelace/);

  // After the follow-up test the same cell has moved up.
  rows = submissions();
  await open();
  await waitAttr(cell, 'data-level', 'proficient');
  assert.match(await cell.textContent(), /Proficient/);
  assert.deepEqual(s.errors, []);
}));

test('a student with no graded work sees an empty My skills page', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.onGas = (b) => (b.action === 'getStudentStatus' ? NOT : null);
  await page.goto(`${s.url}/`);
  await signIn(page);
  await page.locator(tid('home')).waitFor();
  await page.locator(tid('skills-link')).click();
  await page.locator(tid('skills-empty')).waitFor();
  assert.match(await page.locator(tid('skills-empty')).textContent(), /No skills yet/);
}));

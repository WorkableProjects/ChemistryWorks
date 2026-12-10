// Study hub (#91): a day-by-day plan for a test, the review sheet, the timed practice test (never submitted), the mistake
// notebook, the weekly goal and the tutoring link. A bundled test names its topics from its own tag data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, withSession, tid, poll, waitText, startTest, signIn, A, goNext, submit, createMockBackend, signInStudentAs, STUDENT } from './helpers.mjs';
import { ymd, addDays, at } from './scheduler-helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const TA = 'tg_aaaaaa';
const TB = 'tg_bbbbbb';
const NOT = { result: 'success', submitted: false, blocking: false, attempts: 0, latest: null, others: [] };
const molesTest = (code) => ({
  code, title: `Moles ${code}`, description: '', timeLimitMinutes: null, gameMode: true, showResults: true, showCorrectAnswers: true, announcement: 'Bring a calculator',
  tagIndex: { [TA]: { name: 'Mole conversions', color: 'blue' }, [TB]: { name: 'Molar mass', color: 'teal' } },
  questions: [['q1', TA], ['q2', TA], ['q3', TB], ['q4', TB]].map(([id, tag]) => ({
    id, type: 'mcq', text: `Question ${id} about moles`, points: 1, tags: [tag], options: [{ id: 'a', text: 'Wrong answer' }, { id: 'b', text: 'Right answer' }], correctAnswer: 'b', explanation: 'Check the units.',
  })),
});

test('plan, review sheet, notebook, practice test and tutoring link', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('MOLES1', molesTest('MOLES1'));
  s.onGas = (b) => {
    if (b.action === 'getStudentStatus') return NOT;
    if (b.action === 'csGetWeek') {
      const t = at(1, 16);
      return { result: 'success', window: { from: ymd(new Date()), to: ymd(addDays(new Date(), 6)) }, classId: 'c1', policies: { studentCancel: true, cancelCutoffHours: 0, maxPerWindow: 1 },
        times: [{ start: t.toISOString(), end: new Date(t.getTime() + 1800000).toISOString(), locations: ['Room 12'] }], events: [], sessions: [] };
    }
    return null;
  };
  const submissions = () => s.gas.filter((b) => b && Array.isArray(b.responses));

  // 1. A student misses three of four questions on a test.
  await startTest(s, 'MOLES1');
  await A.mcq(page, 'a'); await goNext(page);
  await A.mcq(page, 'a'); await goNext(page);
  await A.mcq(page, 'b'); await goNext(page);
  await A.mcq(page, 'a');
  await submit(page);
  assert.equal(submissions().length, 1);

  // 2. Study hub: plan for that test, five days out.
  await page.locator(tid('home-btn')).first().click();
  await page.locator(tid('home')).waitFor();
  await page.locator(tid('study-link')).click();
  await page.locator(tid('study-list')).waitFor();
  assert.match(await page.locator(tid('study-list')).textContent(), /No tests with a due date/);
  await page.locator(tid('study-code')).fill('moles1');
  await page.locator(tid('study-date-input')).fill(ymd(addDays(new Date(), 5)));
  await page.locator(tid('study-plan-go')).click();
  await page.locator(tid('study-detail')).waitFor();
  await waitText(page.locator(tid('study-daysleft')), /5 days left/);
  assert.match(page.url(), /view=study&code=MOLES1/);

  const topics = page.locator(tid('study-topics'));
  await waitText(topics, /Mole conversions/);
  assert.match(await topics.textContent(), /Molar mass/);
  assert.doesNotMatch(await page.locator(tid('study')).textContent(), /tg_[0-9a-z]{6}/, 'a tag id is never shown');
  assert.match(await page.locator(tid(`study-topic-${TA}`)).textContent(), /Developing/, 'the level is text');

  const days = page.locator('[data-testid^="study-day-"]');
  assert.equal(await days.count(), 5);
  assert.equal(await days.last().getAttribute('data-kind'), 'practice-test');
  const firstTask = days.first().locator('[data-testid^="study-task-"]').first();
  assert.equal(await firstTask.getAttribute('data-type'), 'practice');
  assert.match(await firstTask.textContent(), /Mole conversions/, 'the weakest topic comes first');

  // Tick a task: minutes count toward the weekly goal and the first tick earns XP.
  await days.first().locator('input[type="checkbox"]').first().check();
  await waitText(page.locator(tid('study-progress')), /^1 of \d+ tasks done/);
  await waitText(page.locator(tid('study-goal-text')), /10 of 120 minutes/);
  assert.equal(await page.locator(tid('study-streak')).count(), 1);
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('cw:xp:ada@example.org')).xp) >= 5, 'XP recorded through xp.js');

  // 3. Review sheet: teacher notes and the missed questions.
  await page.locator(tid('study-sheet-open')).click();
  const sheet = page.locator(`${tid('study-sheet-modal')} ${tid('study-sheet')}`);
  await sheet.waitFor();
  assert.match(await sheet.textContent(), /Bring a calculator/);
  assert.match(await sheet.textContent(), /Mole conversions/);
  assert.equal((await sheet.textContent()).match(/Question q\d about moles/g).length, 3, 'the three missed questions');
  assert.match(await sheet.textContent(), /Right answer/);
  await page.locator(tid('study-sheet-print')).waitFor();
  await page.keyboard.press('Escape');

  // 4. Mistake notebook: three questions, a note that survives a reload, mark one fixed.
  const items = page.locator('[data-testid^="notebook-item-"]');
  await poll(async () => (await items.count()) === 3, { message: 'three notebook items' });
  const note = page.locator(tid('notebook-note-MOLES1:q1'));
  await note.fill('Convert grams to moles first');
  await note.blur();
  await page.reload();
  await page.locator(tid('study-detail')).waitFor();
  assert.equal(await page.locator(tid('notebook-note-MOLES1:q1')).inputValue(), 'Convert grams to moles first');
  await page.locator(tid('notebook-fixed-MOLES1:q2')).click();
  await poll(async () => (await items.count()) === 2, { message: 'fixed one leaves two' });

  // 5. Practice test: timed console, ungraded, full review, nothing sent to the backend.
  const before = s.gas.length;
  await page.locator(tid('study-practice-test')).click();
  await page.locator(tid('pt')).waitFor();
  assert.match(await page.locator(tid('pt-timer')).textContent(), /Time left \d+:\d\d/);
  assert.equal(await page.locator('[data-testid^="pt-nav-"]').count(), 4);
  await page.locator(`${tid('pt-widget')} ${tid('option-b')}`).click(); // question 1: right
  await page.locator(tid('pt-next')).click();
  await page.locator(`${tid('pt-widget')} ${tid('option-a')}`).click(); // question 2: wrong
  await waitAttrClass(page.locator(tid('pt-nav-1')), 'is-answered');
  await page.locator(tid('pt-finish')).click();
  await page.locator(tid('pt-confirm')).waitFor();
  assert.match(await page.locator(tid('pt-confirm')).textContent(), /2 questions have no answer yet/);
  await page.locator(tid('pt-confirm-finish')).click();
  await page.locator(tid('pt-result')).waitFor();
  await waitText(page.locator(tid('pt-score')), /^25%/);
  const outcomes = await page.locator('[data-testid^="pt-review-"]').evaluateAll((els) => els.map((e) => e.dataset.outcome));
  assert.deepEqual(outcomes, ['right', 'wrong', 'blank', 'blank']);
  assert.match(await page.locator(tid('pt-result')).textContent(), /not sent to your teacher/);
  assert.equal(s.gas.slice(before).filter((b) => b && (b.submission_id || /submit|saveGrade/i.test(b.action || ''))).length, 0, 'the practice test is never submitted');
  assert.equal(submissions().length, 1);
  await page.locator(tid('pt-back')).click();
  await page.locator(tid('study-detail')).waitFor();
  assert.ok(Number((await page.locator(tid('study-goal-text')).textContent()).match(/^(\d+) of/)[1]) >= 11, 'practice minutes count toward the goal');

  // 6. Book tutoring for a weak topic: Chem Scheduler opens with the topic filled in.
  await page.locator(tid(`study-topic-tutoring-${TA}`)).click();
  await page.locator(tid('cs-week')).waitFor();
  assert.match(page.url(), /view=scheduler/);
  assert.match(page.url(), /topic=Help\+with\+Mole\+conversions|topic=Help%20with%20Mole%20conversions/);
  await page.locator(`${tid('cs-week')} ${tid('cs-slot')}`).first().click();
  await page.locator(tid('cs-dialog')).waitFor();
  assert.equal(await page.locator('#cs-topic').inputValue(), 'Help with Mole conversions');
}));

async function waitAttrClass(locator, cls) {
  await poll(async () => ((await locator.getAttribute('class')) || '').split(/\s+/).includes(cls), { message: `class ${cls}` });
}

test('upcoming tests come from the Class Hub, the date is the due date, and Study opens the plan', async () => {
  const be = createMockBackend({ classes: [{ id: 'c1', name: 'Period 3', period: '3', emails: [STUDENT.email] }], tests: [{ code: 'MOLES2', title: 'Moles quiz' }], students: { [STUDENT.email]: STUDENT.name } });
  const s = await (await import('./helpers.mjs')).newSession(env);
  try {
    be.attach(s);
    s.serveTest('MOLES2', molesTest('MOLES2'));
    be.state.assignments.push({ id: 'asg1', classId: 'c1', testCode: 'MOLES2', title: 'Moles quiz', instructions: '', opensAt: '', dueAt: new Date(Date.now() + 4 * 86400000).toISOString(), lateAllowed: true, required: true, modes: [], createdAt: new Date().toISOString() });
    await signInStudentAs(s);
    await s.page.goto(s.url + '/');
    await s.page.locator(tid('assignment-study-asg1')).click();
    await s.page.locator(tid('study-detail')).waitFor();
    await waitText(s.page.locator(tid('study-daysleft')), /4 days left/);
    await waitText(s.page.locator(tid('study-topics')), /Mole conversions/);
    await s.page.locator(tid('study-back')).click();
    const card = s.page.locator(tid('study-card-MOLES2'));
    await card.waitFor();
    await waitText(card, /Moles quiz/);
    await waitText(card.locator('.pill').first(), /Mole conversions|Molar mass/);
    assert.match(await card.textContent(), /4 days left/);
    await s.page.locator(tid('study-plan-MOLES2')).click();
    await s.page.locator(tid('study-detail')).waitFor();
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

/* ---------------------------------------------------------------- accessibility */

const AXE_SOURCE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
async function scan(page, label) {
  await page.evaluate(AXE_SOURCE);
  const res = await page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ['violations'] });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
  });
  return res.map((v) => `${label}: ${v.id} (${v.impact}) ${v.nodes.join(' | ')}`);
}

for (const [theme, width] of [['light', 1366], ['dark', 360]]) {
  test(`study hub and portfolio have no serious axe violations (${theme}, ${width}px)`, async () => {
    const s = await newSession(env, { viewport: { width, height: 900 } });
    const problems = [];
    try {
      await s.page.emulateMedia({ reducedMotion: 'reduce' });
      s.serveTest('MOLES1', molesTest('MOLES1'));
      s.onGas = (b) => (b.action === 'getStudentStatus' ? NOT : null);
      const payload = { submission_id: 'sub-a1', student_email: STUDENT.email, student_name: STUDENT.name, test_code: 'MOLES1', test_title: 'Moles MOLES1', submitted_at: new Date(Date.now() - 86400000).toISOString(),
        responses: ['q1', 'q2', 'q3'].map((id) => ({ questionId: id, questionText: `Question ${id} about moles`, givenAnswerText: 'Wrong answer', correctAnswerText: 'Right answer', pointsPossible: 1, pointsEarned: 0 })) };
      const date = ymd(addDays(new Date(), 6));
      await s.context.addInitScript(([t, r, d]) => {
        try {
          localStorage.setItem('cw:theme', JSON.stringify(t));
          if (!localStorage.getItem('cw:localResults')) localStorage.setItem('cw:localResults', JSON.stringify([r]));
          if (!localStorage.getItem('cw:study:ada@example.org')) localStorage.setItem('cw:study:ada@example.org', JSON.stringify({ dates: { MOLES1: d } }));
        } catch { /* ignore */ }
      }, [theme, payload, date]);
      await s.page.goto(s.url + '/');
      await signIn(s.page);
      await s.page.locator(tid('home')).waitFor();
      const check = async (name, fn) => {
        try { await fn(); problems.push(...await scan(s.page, `${theme} ${width}px ${name}`)); } catch (e) { problems.push(`${theme} ${width}px ${name}: could not reach this view (${e.message.split('\n')[0]})`); }
      };
      await check('study list', async () => { await s.page.goto(s.url + '/?view=study'); await s.page.locator(tid('study-list')).waitFor(); });
      await check('study detail', async () => {
        await s.page.goto(s.url + '/?view=study&code=MOLES1');
        await s.page.locator(tid('study-days')).waitFor();
        await poll(async () => (await s.page.locator('[data-testid^="notebook-item-"]').count()) === 3, { message: 'notebook' });
      });
      await check('review sheet', async () => { await s.page.locator(tid('study-sheet-open')).click(); await s.page.locator(tid('study-sheet')).waitFor(); });
      await s.page.keyboard.press('Escape');
      await check('practice test', async () => { await s.page.locator(tid('study-practice-test')).click(); await s.page.locator(tid('pt-question')).waitFor(); });
      await check('practice result', async () => {
        await s.page.locator(tid('pt-finish')).click();
        await s.page.locator(tid('pt-confirm-finish')).click();
        await s.page.locator(tid('pt-result')).waitFor();
      });
      await check('portfolio', async () => { await s.page.goto(s.url + '/?view=portfolio'); await s.page.locator(tid('pf-totals')).waitFor(); });
      assert.deepEqual(problems, []);
    } finally { await s.close(); }
  });
}

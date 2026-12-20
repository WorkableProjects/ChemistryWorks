// Live class sessions end to end: a teacher and two students in separate browser contexts, all talking to the real
// Apps Script code (apps-script/Code.gs + LiveSession.gs) running in the unit-test harness.
// Teacher: open the lobby, start, lock, reveal the chart, next, finish. Students: join with the code, answer, see results.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid, poll, signIn, unlockAdmin, withAdminKey, noHorizontalScroll } from './helpers.mjs';
import { makeGas } from '../unit/helpers/gas.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const ADA = { name: 'Ada Lovelace', email: 'ada@example.org' };
const BEN = { name: 'Ben Okafor', email: 'ben@example.org' };
const SLOW = { timeout: 15000 };

/** One shared backend: live actions go to the real Apps Script code, the rest get an empty success. */
function backend() {
  const g = makeGas({ ALLOW_UNVERIFIED_EMAIL: 'true' });
  const handle = (b) => {
    if (/^live/.test(String(b.action))) return g.post(b);
    if (b.action === 'listTests') return { result: 'success', tests: [] };
    if (b.action === 'listBank') return { result: 'success', items: [] };
    return { result: 'success' };
  };
  return { g, handle };
}

async function teacher(be) {
  const s = await newSession(env);
  s.onGas = be.handle;
  await withAdminKey(s);
  await unlockAdmin(s.page, s.url);
  await s.page.locator(tid('tab-livesession')).click();
  await s.page.locator(tid('ls-setup')).waitFor();
  return s;
}

async function student(be, user, code, opts = {}) {
  const s = await newSession(env, opts);
  s.onGas = be.handle;
  await s.page.goto(`${s.url}/?view=join&code=${code}`);
  await signIn(s.page, user.name, user.email); // a signed-out visit keeps the link and continues to the session
  await s.page.locator(tid('join-lobby')).waitFor(SLOW);
  return s;
}

const card = (page) => page.locator(tid('join-question'));

test('teacher runs a check for understanding with two students', async () => {
  const be = backend();
  const t = await teacher(be);
  const sa = [];
  try {
    const tp = t.page;
    // Set up: CHEM101, three questions, check for understanding.
    await tp.locator(`${tid('ls-test')} option[value="CHEM101"]`).waitFor({ state: 'attached', ...SLOW });
    await tp.locator(tid('ls-test')).selectOption('CHEM101');
    await tp.locator(tid('ls-q-0')).waitFor();
    await tp.locator(tid('ls-select-all')).click(); // clears every question
    for (const i of [0, 3, 4]) await tp.locator(tid(`ls-q-${i}`)).check();
    await tp.locator(tid('ls-mode-cfu')).check({ force: true });
    await tp.locator(tid('ls-create')).click();
    await tp.locator(tid('ls-code')).waitFor();
    const code = await tp.locator(tid('ls-code')).getAttribute('data-code');
    assert.match(code, /^[ACDEFGHJKMNPRTUWXY]{5}$/);

    // Students join with the link (signed out first, then sign in).
    const ada = await student(be, ADA, code);
    const ben = await student(be, BEN, code);
    sa.push(ada, ben);
    await poll(async () => /2 students joined/.test(await tp.locator(tid('ls-joined-count')).textContent()), { timeout: 15000, message: 'two students in the lobby' });
    assert.match(await tp.locator(tid('ls-joined')).textContent(), /Ada Lovelace/);

    // Question 1 (multiple choice): Ada right, Ben wrong.
    await tp.locator(tid('ls-begin')).click();
    for (const s of [ada, ben]) await card(s.page).waitFor(SLOW);
    await card(ada.page).locator(tid('option-b')).click();
    await card(ben.page).locator(tid('option-a')).click();
    for (const s of [ada, ben]) await poll(async () => /Answer sent/.test(await s.page.locator(tid('join-sent')).textContent()), { message: 'answer sent' });
    await poll(async () => /2 of 2 answered/.test(await tp.locator(tid('ls-answered')).textContent()), { timeout: 15000, message: 'teacher sees both answers' });

    // Lock: students can no longer change their answer.
    await tp.locator(tid('ls-lock')).click();
    await ada.page.locator(tid('join-locked')).waitFor(SLOW);
    await tp.locator(tid('ls-reopen')).waitFor();
    await tp.locator(tid('ls-reveal')).click();

    // Reveal: the chart is anonymous and marks the right answer.
    await tp.locator(tid('ls-chart')).waitFor();
    assert.equal(await tp.locator(tid('ls-bar-b')).getAttribute('data-count'), '1');
    assert.equal(await tp.locator(tid('ls-bar-b')).getAttribute('data-correct'), 'true');
    assert.equal(await tp.locator(tid('ls-bar-a')).getAttribute('data-count'), '1');
    assert.equal(await tp.locator(tid('ls-bar-c')).getAttribute('data-count'), '0'); // options nobody picked still show
    assert.match(await tp.locator(tid('ls-correct-text')).textContent(), /Proton/);
    assert.doesNotMatch(await tp.locator(tid('ls-chart')).textContent(), /Ada|Ben/);
    await ada.page.locator(`${tid('join-result')}[data-outcome="correct"]`).waitFor(SLOW);
    await ben.page.locator(`${tid('join-result')}[data-outcome="wrong"]`).waitFor(SLOW);
    assert.match(await ben.page.locator(tid('join-result')).textContent(), /Proton/);

    // Question 2 (formula): both wrong, the same way. The chart lists the common wrong answer.
    await tp.locator(tid('ls-next')).click();
    for (const s of [ada, ben]) await s.page.locator(`${tid('join-question')}[data-index="1"]`).waitFor(SLOW);
    for (const s of [ada, ben]) await card(s.page).locator(tid('formula-input')).fill('H2SO3');
    for (const s of [ada, ben]) await poll(async () => /Answer sent/.test(await s.page.locator(tid('join-sent')).textContent()), { message: 'formula answer sent' });
    await poll(async () => /2 of 2 answered/.test(await tp.locator(tid('ls-answered')).textContent()), { timeout: 15000, message: 'both formula answers' });
    await tp.locator(tid('ls-reveal')).click();
    await tp.locator(tid('ls-common')).waitFor();
    assert.match(await tp.locator(tid('ls-common')).textContent(), /H2SO3/);

    // Ben reloads in the middle of question 3 and rejoins as himself with his answer intact.
    await tp.locator(tid('ls-next')).click();
    await ben.page.locator(`${tid('join-question')}[data-index="2"]`).waitFor(SLOW);
    await card(ben.page).locator(tid('tf-false')).click();
    await poll(async () => /Answer sent/.test(await ben.page.locator(tid('join-sent')).textContent()), { message: 'tf answer sent' });
    await ben.page.reload();
    await ben.page.locator(`${tid('join-question')}[data-index="2"]`).waitFor(SLOW);
    await poll(async () => /Answer sent/.test(await ben.page.locator(tid('join-sent')).textContent()), { message: 'answer restored after reload' });
    await ada.page.locator(`${tid('join-question')}[data-index="2"]`).waitFor(SLOW);
    await card(ada.page).locator(tid('tf-true')).click();
    await poll(async () => /2 of 2 answered/.test(await tp.locator(tid('ls-answered')).textContent()), { timeout: 15000, message: 'both tf answers' });
    assert.equal(be.g.rows('LiveJoins').length, 2); // the reload did not add a student

    // Finish: summary for the teacher, results for each student.
    await tp.locator(tid('ls-reveal')).click();
    await tp.locator(tid('ls-chart')).waitFor();
    await tp.locator(tid('ls-next')).click(); // last question: Finish session
    await tp.locator(tid('ls-summary')).waitFor();
    assert.match(await tp.locator(tid('ls-summary')).textContent(), /2 students took part/);
    await ada.page.locator(tid('join-ended')).waitFor(SLOW);
    assert.match(await ada.page.locator(tid('join-ended')).textContent(), /2 of 3/);
    assert.match(await ben.page.locator(tid('join-ended')).textContent(), /0 of 3/);
    assert.equal(await tp.locator(tid('ls-phase')).getAttribute('data-phase'), 'ended');

    // A check for understanding keeps the answers (Ada 3 + Ben 3).
    assert.equal(be.g.rows('LiveAnswers').length, 6);
    // A code that has ended cannot be joined any more.
    const late = await newSession(env);
    sa.push(late);
    late.onGas = be.handle;
    await late.page.goto(`${late.url}/`);
    await signIn(late.page, 'Cy Late', 'cy@example.org');
    await late.page.locator(tid('join-live-link')).click();
    await late.page.locator(tid('join-code')).fill(code);
    await late.page.locator(tid('join-submit')).click();
    await poll(async () => /ended/i.test(await late.page.locator(tid('join-error')).textContent()), { message: 'ended session message' });
    for (const s of [t, ...sa]) assert.deepEqual(s.errors, []);
  } finally {
    for (const s of [t, ...sa]) await s.close();
  }
});

test('a wrong code shows a plain message; the join page works on a phone', async () => {
  const be = backend();
  const s = await newSession(env, { viewport: { width: 375, height: 740 } });
  try {
    s.onGas = be.handle;
    await s.page.goto(`${s.url}/`);
    await signIn(s.page, ADA.name, ADA.email);
    // Below 1024 px the student home keeps Join a live session in the More menu (10.3.0 home redesign).
    await s.page.locator(tid('home-more')).click();
    await s.page.locator(tid('join-live-link')).click();
    await s.page.locator(tid('join-code')).fill('zzzzz');
    await s.page.locator(tid('join-submit')).click();
    await poll(async () => /No live session has that code/.test(await s.page.locator(tid('join-error')).textContent()), { message: 'not found message' });
    assert.equal(await noHorizontalScroll(s.page), true);
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});

test('a student sees a connection banner while the backend is unreachable and recovers', async () => {
  const be = backend();
  const t = await teacher(be);
  let st;
  try {
    await t.page.locator(`${tid('ls-test')} option[value="CHEM101"]`).waitFor({ state: 'attached', ...SLOW });
    await t.page.locator(tid('ls-test')).selectOption('CHEM101');
    await t.page.locator(tid('ls-q-0')).waitFor();
    await t.page.locator(tid('ls-create')).click();
    await t.page.locator(tid('ls-code')).waitFor();
    const code = await t.page.locator(tid('ls-code')).getAttribute('data-code');
    st = await student(be, ADA, code);
    st.modes.gas = 'fail';
    await st.page.locator(tid('join-offline')).waitFor({ state: 'visible', timeout: 20000 });
    st.modes.gas = 'ok';
    await st.page.locator(tid('join-offline')).waitFor({ state: 'hidden', timeout: 30000 });
    await t.page.locator(tid('ls-end')).click();
    await t.page.locator(tid('ls-end-confirm')).click();
    await t.page.locator(tid('ls-summary')).waitFor();
    await st.page.locator(tid('join-ended')).waitFor(SLOW);
  } finally {
    await t.close();
    if (st) await st.close();
  }
});

test('team mode: students pick a team in the lobby and the teacher sees the teams', async () => {
  const be = backend();
  const t = await teacher(be);
  let st;
  try {
    const tp = t.page;
    await tp.locator(`${tid('ls-test')} option[value="CHEM101"]`).waitFor({ state: 'attached', ...SLOW });
    await tp.locator(tid('ls-test')).selectOption('CHEM101');
    await tp.locator(tid('ls-q-0')).waitFor();
    await tp.locator(tid('ls-mode-team')).check({ force: true });
    await tp.locator(tid('ls-create')).click();
    await tp.locator(tid('ls-code')).waitFor();
    const code = await tp.locator(tid('ls-code')).getAttribute('data-code');
    st = await student(be, ADA, code);
    await st.page.locator(tid('join-team-1')).click({ force: true });
    await poll(async () => /Ada Lovelace/.test(await tp.locator(tid('ls-team-1')).textContent()), { timeout: 15000, message: 'Ada on team 2' });
  } finally {
    await t.close();
    if (st) await st.close();
  }
});

// `stoich` and `empirical`: the student fills the step cards, submits and reads step comments; the builder shows a live worked example.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, startTest, goNext, submit, tid, unlockAdmin, addQuestion, poll } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const NOT = { result: 'success', submitted: false, blocking: false, attempts: 0, latest: null, others: [] };
const CODE = 'STOICH1';
const RAW = {
  code: CODE, title: 'Stoichiometry', description: '', timeLimitMinutes: null, showResults: true, showCorrectAnswers: true,
  questions: [
    { id: 'st', type: 'stoich', text: 'How many grams of water form from 4.00 g of hydrogen?', points: 4, equation: 'H2 + O2 -> H2O', mode: 'mass-mass',
      given: { species: 'H2', value: '4.00', unit: 'g' }, target: 'H2O' },
    { id: 'em', type: 'empirical', text: 'An iron oxide is 69.94 % iron and 30.06 % oxygen. What is its empirical formula?', points: 4, mode: 'empirical', dataType: 'percent',
      data: [{ element: 'Fe', value: '69.94' }, { element: 'O', value: '30.06' }] },
  ],
};

async function session() {
  const s = await newSession(env);
  s.onGas = (b) => (b.action === 'getStudentStatus' ? NOT : null);
  s.serveTest(CODE, RAW);
  return s;
}
const fill = (page, id, v) => page.locator(tid(id)).fill(v);

test('stoich step cards: fill every step with the keyboard, submit, full marks', async () => {
  const s = await session();
  try {
    const { page } = s;
    await startTest(s, CODE);
    await page.locator(tid('stoich-widget')).waitFor();
    assert.equal(await page.locator(`${tid('stoich-widget')} li.qs-step`).count(), 7);
    assert.match(await page.locator(tid('stoich-given')).innerText(), /4\.00 g of H2/);
    // the balance step takes the keyboard: type, Enter moves on
    await page.locator(tid('stoich-coef-0')).focus();
    await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    await page.keyboard.type('1');
    await page.keyboard.press('Enter');
    await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'stoich-molarMass');
    await fill(page, 'stoich-molarMass', '2.02');
    await fill(page, 'stoich-moles', '1.98');
    await fill(page, 'stoich-ratio', '1');
    await fill(page, 'stoich-molesTarget', '1.98');
    await fill(page, 'stoich-molarMassTarget', '18.02');
    await fill(page, 'stoich-value', '35.7');
    await goNext(page);
    await page.locator(tid('empirical-widget')).waitFor();
    for (const [id, v] of [['moles_Fe', '1.2523'], ['moles_O', '1.8788'], ['ratio_Fe', '1'], ['ratio_O', '1.5'], ['multiplier', '2'], ['formula', 'Fe2O3']]) await fill(page, `empirical-${id}`, v);
    await submit(page);
    assert.match(await page.locator(tid('score-points')).innerText(), /8 \/ 8/);
    for (const id of ['st', 'em']) assert.equal(await page.locator(`${tid(`review-item-${id}`)}[data-correct="true"]`).count(), 1, id);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('a wrong molar mass carries forward and the review names the step', async () => {
  const s = await session();
  try {
    const { page } = s;
    await startTest(s, CODE);
    await page.locator(tid('stoich-widget')).waitFor();
    for (const [i, v] of ['2', '1', '2'].entries()) await fill(page, `stoich-coef-${i}`, v);
    await fill(page, 'stoich-molarMass', '5');
    await fill(page, 'stoich-moles', '0.8');
    await fill(page, 'stoich-ratio', '1');
    await fill(page, 'stoich-molesTarget', '0.8');
    await fill(page, 'stoich-molarMassTarget', '18.02');
    await fill(page, 'stoich-value', '14.4');
    await goNext(page);
    // 1.5 rounded to 2
    for (const [id, v] of [['moles_Fe', '1.2523'], ['moles_O', '1.8788'], ['ratio_Fe', '1'], ['ratio_O', '2'], ['multiplier', '1'], ['formula', 'FeO2']]) await fill(page, `empirical-${id}`, v);
    await submit(page);
    assert.match(await page.locator(tid('score-points')).innerText(), /^(?!8 \/ 8)/);
    const st = page.locator(tid('review-item-st'));
    await st.locator('.results-item__head').click();
    assert.equal(await st.locator(`${tid('stoich-feedback')}`).first().count(), 1);
    assert.match(await st.innerText(), /Step 2, molar mass of H2/);
    const em = page.locator(tid('review-item-em'));
    await em.locator('.results-item__head').click();
    assert.match(await em.innerText(), /1\.5 is not close to a whole number: multiply every ratio by 2/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('the step guide off shows only the final answer box', async () => {
  const s = await newSession(env);
  s.onGas = (b) => (b.action === 'getStudentStatus' ? NOT : null);
  s.serveTest('STOICH2', { ...RAW, code: 'STOICH2', questions: [{ ...RAW.questions[0], guide: false }] });
  try {
    await startTest(s, 'STOICH2');
    await s.page.locator(tid('stoich-widget')).waitFor();
    assert.equal(await s.page.locator(`${tid('stoich-widget')} li.qs-step`).count(), 1);
    await fill(s.page, 'stoich-value', '35.7');
    await submit(s.page);
    assert.equal(await s.page.locator(`${tid('review-item-st')}[data-correct="true"]`).count(), 1);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('builder: the stoich editor shows the balanced equation and a worked example that follows the mode', async () => {
  const s = await newSession(env);
  try {
    const { page } = s;
    await unlockAdmin(page, s.url);
    await page.locator(tid('new-test')).click();
    await addQuestion(page, 'stoich');
    await page.locator(tid('stoich-ed-equation')).waitFor();
    assert.match(await page.locator(tid('stoich-ed-balanced')).innerText(), /2 H2 \+ O2 → 2 H2O/);
    assert.match(await page.locator(tid('stoich-ed-example')).innerText(), /Mass of H2O: 35\.68/);
    await page.locator(tid('stoich-ed-mode')).selectOption('limiting');
    await page.locator(tid('stoich-ed-given2-species')).waitFor();
    await page.locator(tid('stoich-ed-given2-species')).selectOption('O2');
    await page.locator(tid('stoich-ed-given2-value')).fill('8.00');
    await poll(async () => /Limiting reactant: O2/.test(await page.locator(tid('stoich-ed-example')).innerText()), { message: 'example follows the mode' });
    await page.locator(tid('stoich-ed-guide')).uncheck({ force: true });
    await addQuestion(page, 'empirical');
    await page.locator(tid('empirical-ed-mode')).waitFor();
    assert.match(await page.locator(tid('empirical-ed-example')).innerText(), /Empirical formula: CH2O/);
    await page.locator(tid('empirical-ed-mode')).selectOption('molecular');
    await page.locator(tid('empirical-ed-empirical')).fill('CH2O');
    await page.locator(tid('empirical-ed-molarmass')).fill('180.2');
    await poll(async () => /Molecular formula: C6H12O6/.test(await page.locator(tid('empirical-ed-example')).innerText()), { message: 'molecular example' });
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

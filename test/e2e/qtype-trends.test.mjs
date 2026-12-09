// Periodic trends, bond polarity and intermolecular forces: a student answers each type through the real widgets, submits and
// reads the review; a teacher adds each type in the builder and sees the worked-out answer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, startTest, goNext, submit, tid, unlockAdmin, addQuestion, poll } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const NOT = { result: 'success', submitted: false, blocking: false, attempts: 0, latest: null, others: [] };
const CODE = 'TRENDS1';
const QUESTIONS = [
  { id: 'tr', type: 'trend', text: 'Rank by atomic radius.', points: 1, mode: 'rank', property: 'radius', direction: 'increasing', reasons: true, items: ['Na', 'Mg', 'Al', 'Cl'] },
  { id: 'ta', type: 'trend', text: 'Which way does ionization energy increase?', points: 1, mode: 'arrows', property: 'ionization', items: ['Na', 'Mg'] },
  { id: 'pb', type: 'polarity', text: 'Classify each bond.', points: 1, mode: 'bond', marking: true, pairs: [['H', 'Cl'], ['C', 'H'], ['Na', 'Cl']] },
  { id: 'pm', type: 'polarity', text: 'Shape and polarity.', points: 1, mode: 'molecule', formula: 'H2O', shape: 'bent', pairs: [['O', 'H'], ['O', 'H']] },
  { id: 'is', type: 'imf', text: 'Strongest force.', points: 1, mode: 'strongest', substances: [{ formula: 'CH4' }, { formula: 'HCl' }, { formula: 'CH3OH' }, { formula: 'NaCl' }] },
  { id: 'ir', type: 'imf', text: 'Rank by boiling point.', points: 1, mode: 'rank', substances: [{ formula: 'H2O' }, { formula: 'CH4' }, { formula: 'HCl' }] },
];

/** Move items with the arrow buttons until the list reads `want` from the top. */
async function arrange(page, want) {
  const card = page.locator(`${tid('question-card')}.is-active`);
  const order = () => card.locator('.q-order__item').evaluateAll((els) => els.map((el) => el.dataset.item));
  for (let i = 0; i < want.length; i++) {
    for (let guard = 0; guard < 10; guard++) {
      const now = await order();
      if (now.indexOf(want[i]) <= i) break;
      await card.locator(tid(`ordering-up-${want[i]}`)).click();
      await poll(async () => (await order()).join() !== now.join(), { message: 'item moved' });
    }
  }
  assert.deepEqual(await order(), want);
}

async function answerAll(page, { right }) {
  const card = page.locator(`${tid('question-card')}.is-active`);
  // trend rank
  await card.locator(tid('trend-widget')).waitFor();
  await arrange(page, right ? ['Cl', 'Al', 'Mg', 'Na'] : ['Na', 'Mg', 'Al', 'Cl']);
  await card.locator(tid('trend-reason')).selectOption(right ? 'protons' : 'shells');
  await goNext(page);
  // trend arrows
  await card.locator(tid('trend-across-right')).click();
  await card.locator(tid(right ? 'trend-down-up' : 'trend-down-down')).click();
  await goNext(page);
  // polarity, bond mode
  await card.locator(tid('polarity-0-polar')).click();
  await card.locator(tid(`polarity-0-pole-${right ? 'Cl' : 'H'}`)).click();
  await card.locator(tid('polarity-1-nonpolar')).click();
  await card.locator(tid(`polarity-2-${right ? 'ionic' : 'polar'}`)).click();
  await goNext(page);
  // polarity, molecule mode
  await card.locator(tid('polarity-shape')).selectOption('bent');
  await card.locator(tid(right ? 'polarity-polar' : 'polarity-nonpolar')).click();
  await goNext(page);
  // imf, strongest
  const forces = right ? ['london', 'dipole', 'hbond', 'iondipole'] : ['london', 'dipole', 'dipole', 'iondipole'];
  for (let i = 0; i < forces.length; i++) await card.locator(tid(`imf-select-${i}`)).selectOption(forces[i]);
  await goNext(page);
  // imf, rank (H2O = 0, CH4 = 1, HCl = 2; right order CH4, HCl, H2O)
  await arrange(page, right ? ['1', '2', '0'] : ['0', '1', '2']);
  await card.locator(tid('imf-reason')).selectOption(right ? 'type' : 'covalent');
}

async function session() {
  const s = await newSession(env);
  s.onGas = (b) => (b.action === 'getStudentStatus' ? NOT : null);
  s.serveTest(CODE, { code: CODE, title: 'Trends', description: '', timeLimitMinutes: null, showResults: true, showCorrectAnswers: true, questions: QUESTIONS });
  return s;
}

test('a student answers all six trend, polarity and force questions and gets full marks', async () => {
  const s = await session();
  try {
    const { page } = s;
    await startTest(s, CODE);
    await answerAll(page, { right: true });
    await submit(page);
    for (const q of QUESTIONS) {
      await page.locator(tid(`review-item-${q.id}`)).waitFor();
      assert.equal(await page.locator(`${tid(`review-item-${q.id}`)}[data-correct="true"]`).count(), 1, `${q.id} is correct`);
    }
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('wrong answers are marked wrong and the review names the misconception', async () => {
  const s = await session();
  try {
    const { page } = s;
    await startTest(s, CODE);
    await answerAll(page, { right: false });
    await submit(page);
    for (const q of QUESTIONS) {
      await page.locator(tid(`review-item-${q.id}`)).waitFor();
      assert.equal(await page.locator(`${tid(`review-item-${q.id}`)}[data-correct="false"]`).count(), 1, `${q.id} is wrong`);
    }
    const text = (id) => page.locator(tid(`review-item-${id}`)).innerText();
    assert.match(await text('tr'), /Radius decreases across a period: more protons pull the same shell closer/);
    assert.match(await text('ta'), /Ionization energy decreases down a group/);
    assert.match(await text('pb'), /ΔEN is 2.23, above 1.7/);
    assert.match(await text('pm'), /do not cancel/);
    assert.match(await text('is'), /Hydrogen is bonded to nitrogen, oxygen or fluorine/);
    assert.match(await text('ir'), /does not break the bonds inside molecules/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('the widgets work with the keyboard: radio groups and selects, no pointer needed', async () => {
  const s = await session();
  try {
    const { page } = s;
    await startTest(s, CODE);
    await goNext(page);
    const card = page.locator(`${tid('question-card')}.is-active`);
    await card.locator(tid('trend-widget')).waitFor();
    const radios = card.locator('input[type="radio"]');
    assert.equal(await radios.count(), 4);
    await radios.first().focus();
    await page.keyboard.press('Space');
    assert.equal(await card.locator(`${tid('trend-across-left')} input`).isChecked(), true);
    assert.equal(await card.locator('.qtr-table').getAttribute('role'), 'img');
    assert.match(await card.locator('.qtr-table').getAttribute('aria-label'), /Marked: Na, Mg/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('the builder adds each type and shows the answer it works out', async () => {
  const s = await newSession(env);
  try {
    const { page, url } = s;
    s.onGas = (b) => (b.action === 'getResults' ? { result: 'success', rows: [] } : null);
    await unlockAdmin(page, url);
    await page.locator(tid('tab-builder')).click();
    await addQuestion(page, 'trend');
    await poll(async () => /Answer: Cl → Mg → Na/.test(await page.locator(tid('trend-ed-check')).innerText()), { message: 'trend answer' });
    await page.locator(tid('trend-ed-items')).fill('Na, Cl, Br');
    await poll(async () => /one period, from one group/.test(await page.locator(tid('trend-ed-check')).innerText()), { message: 'trend error' });
    await addQuestion(page, 'polarity');
    await poll(async () => /H–Cl: ΔEN 0.96, polar covalent, δ− on Cl/.test(await page.locator(tid('polarity-ed-check')).innerText()), { message: 'polarity answer' });
    await addQuestion(page, 'imf');
    await poll(async () => /CH3OH: hydrogen bonding/.test(await page.locator(tid('imf-ed-check')).innerText()), { message: 'imf answer' });
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

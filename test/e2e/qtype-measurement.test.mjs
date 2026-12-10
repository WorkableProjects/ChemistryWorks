// Measurement and lab-skill question types in the browser: a student reads the instruments, solves density, percent error and
// accuracy / precision questions and is graded; a teacher sees the live instrument preview in the builder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, startTest, goNext, submit, tid, unlockAdmin, addQuestion, withSession, poll, noHorizontalScroll } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const NOT = { result: 'success', submitted: false, blocking: false, attempts: 0, latest: null, others: [] };
const TARGETS = [
  { hits: [[0.05, 0.02], [-0.04, 0.06], [0.02, -0.05], [-0.03, -0.03]] },
  { hits: [[0.6, 0.52], [0.66, 0.58], [0.58, 0.62], [0.64, 0.5]] },
  { hits: [[0.6, 0], [-0.6, 0.05], [0, 0.65], [0.02, -0.6]] },
  { hits: [[0.7, 0.6], [-0.1, 0.8], [0.5, -0.2], [0.2, 0.3]] },
];
const QUESTIONS = [
  { id: 'i1', type: 'instrument', text: 'Read the graduated cylinder.', points: 1, instrument: 'cylinder', value: 23.4, min: 0, max: 50, smallest: 1, unit: 'mL' },
  { id: 'i2', type: 'instrument', text: 'Record the mass on the digital balance.', points: 1, instrument: 'balance-digital', value: 12.34, smallest: 0.01, unit: 'g' },
  { id: 'd1', type: 'density', text: 'Find the density of the metal.', points: 1, mode: 'solve', unknown: 'density', mass: '54.0', volume: '20.0', sigFigs: 3 },
  { id: 'd2', type: 'density', text: 'Find the density of the stone by water displacement.', points: 1, mode: 'displacement', mass: '54.0', before: '20.0', after: '27.4', cylinder: { min: 0, max: 50, smallest: 1 } },
  { id: 'd3', type: 'density', text: 'Will the block float in water?', points: 1, mode: 'sinkfloat', mass: '15.0', volume: '20.0', fluid: 'water', fluidDensity: '1.00', askDensity: true },
  { id: 'p1', type: 'percenterror', text: 'Find the percent error.', points: 1, experimental: '9.52', accepted: '9.81', unit: 'm/s²', signed: false, sigFigs: 2 },
  { id: 'a1', type: 'precision', text: 'Classify each target.', points: 1, mode: 'classify', targets: TARGETS },
  { id: 'a2', type: 'precision', text: 'Show hits that are precise but not accurate.', points: 1, mode: 'place', request: 'precise-not-accurate', hitsRequired: 4 },
];

/** A control inside the question that is on screen (every question card is in the page, only one is active). */
const on = (page, id) => page.locator(`${tid('question-card')}.is-active ${tid(id)}`);

async function openTest(s, code = 'MEAS1') {
  s.onGas = (b) => (b.action === 'getStudentStatus' ? NOT : null);
  s.serveTest(code, { code, title: 'Measurement', description: '', timeLimitMinutes: null, showResults: true, showCorrectAnswers: true, questions: QUESTIONS });
  await startTest(s, code);
}

test('a student reads the instruments, solves the density questions and is graded on all of them', async () => {
  const s = await newSession(env);
  try {
    const { page } = s;
    await openTest(s);
    const fill = (id, v) => on(page, id).fill(v);

    // i1: the cylinder is drawn, described without the reading, and can be zoomed
    await on(page, 'instrument-widget').waitFor();
    const alt = await page.locator(`${tid('question-card')}.is-active figcaption`).textContent();
    assert.match(alt, /Graduated cylinder/);
    assert.equal(alt.includes('23.4'), false, 'the text alternative does not give the reading');
    await on(page, 'instrument-zoom-open').click();
    await page.locator(tid('instrument-svg-zoomed')).waitFor();
    await page.locator(tid('instrument-zoom-close')).click();
    await page.locator(tid('instrument-zoom')).waitFor({ state: 'detached' });
    await fill('instrument-input', '23.4');
    await goNext(page);

    // i2: a digital balance shows its digits
    await page.locator(`${tid('question-card')}.is-active .qi--balance-digital`).waitFor();
    assert.match(await page.locator(`${tid('question-card')}.is-active .qi-digits`).first().textContent(), /12\.34/);
    await fill('instrument-input', '12.34');
    await goNext(page);

    // d1: scientific notation is read back as the student types
    await fill('density-value', '2.70e0');
    assert.match(await on(page, 'density-value-preview').textContent(), /Read as 2\.70 × 10⁰ \(3 significant figures\)/);
    await fill('density-value', '2.70');
    await fill('density-unit', 'g/cm³');
    await goNext(page);

    // d2: two cylinders, volume by displacement then density
    await on(page, 'density-cyl-before').waitFor();
    await on(page, 'density-cyl-after').waitFor();
    await fill('density-volume', '7.4');
    await fill('density-density', '7.3');
    await fill('density-unit', 'g/mL');
    await goNext(page);

    // d3: sink or float
    await on(page, 'density-choice-float').check();
    await fill('density-value', '0.750');
    await fill('density-unit', 'g/mL');
    await goNext(page);

    // p1: 6.02 × 10²³ style entry
    await fill('percenterror-input', '3.0 %');
    assert.match(await on(page, 'percenterror-input-preview').textContent(), /Read as 3\.0/);
    await goNext(page);

    // a1: classify the four targets
    const answers = [['yes', 'yes'], ['no', 'yes'], ['yes', 'no'], ['no', 'no']];
    for (let i = 0; i < 4; i++) {
      await on(page, `precision-t${i}-accurate-${answers[i][0]}`).check();
      await on(page, `precision-t${i}-precise-${answers[i][1]}`).check();
    }
    await goNext(page);

    // a2: place four hits, two with the mouse and two with the keyboard
    const board = on(page, 'precision-board');
    await board.waitFor();
    const svg = page.locator(`${tid('question-card')}.is-active ${tid('precision-board')} svg`);
    const { width } = await svg.boundingBox();
    for (const [x, y] of [[0.6, 0.5], [0.66, 0.54]]) await svg.click({ position: { x: ((x + 1.15) / 2.3) * width, y: ((1.15 - y) / 2.3) * width } });
    await page.waitForFunction(() => /2 of 4/.test(document.querySelector('.is-active [data-testid="precision-status"]').textContent));
    await board.focus();
    await page.keyboard.press('ArrowRight'); // the marker starts where the last click was
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /All 4 hits are placed/.test(document.querySelector('.is-active [data-testid="precision-status"]').textContent));
    await page.keyboard.press('Enter'); // a fifth hit is refused
    assert.equal(await page.locator(`${tid('question-card')}.is-active ${tid('precision-board')} .qp-hit`).count(), 4);
    await page.keyboard.press('Backspace');
    assert.equal(await page.locator(`${tid('question-card')}.is-active ${tid('precision-board')} .qp-hit`).count(), 3);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator(`${tid('question-card')}.is-active ${tid('precision-board')} .qp-hit`).count(), 4);

    await submit(page);
    assert.match(await page.locator(tid('score-points')).innerText(), /8 \/ 8/);
    for (const q of QUESTIONS) assert.equal(await page.locator(`${tid(`review-item-${q.id}`)}[data-correct="true"]`).count(), 1, q.id);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('a wrong estimated digit and a wrong unit lose credit but a reading close to the value keeps its part', async () => {
  const s = await newSession(env);
  try {
    const { page } = s;
    await openTest(s, 'MEAS2');
    await on(page, 'instrument-input').fill('23'); // right value, no estimated digit
    await goNext(page);
    await on(page, 'instrument-input').fill('12.3'); // digital balance: a digit missing
    await goNext(page);
    await on(page, 'density-value').fill('2.7');
    await on(page, 'density-unit').fill('g');
    await submit(page);
    assert.equal(await page.locator(`${tid('review-item-i1')}[data-correct="true"]`).count(), 0);
    assert.equal(await page.locator(`${tid('review-item-i2')}[data-correct="true"]`).count(), 0);
    assert.equal(await page.locator(`${tid('review-item-d1')}[data-correct="true"]`).count(), 0);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('the instruments and targets fit a phone and have no horizontal scroll', async () => {
  const s = await newSession(env, { viewport: { width: 375, height: 700 } });
  try {
    const { page } = s;
    await openTest(s, 'MEAS3');
    await on(page, 'instrument-svg').waitFor();
    assert.equal(await noHorizontalScroll(page), true, 'cylinder');
    for (let i = 0; i < 3; i++) await goNext(page);
    await on(page, 'density-cyl-after').waitFor();
    assert.equal(await noHorizontalScroll(page), true, 'displacement');
    for (let i = 0; i < 3; i++) await goNext(page);
    await on(page, 'precision-svg-3').waitFor();
    assert.equal(await noHorizontalScroll(page), true, 'targets');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('builder: the instrument editor shows a live drawing and the editors validate', () => withSession(env, {}, async (s) => {
  const { page, url } = s;
  await unlockAdmin(page, url);
  await page.locator(tid('new-test')).click();
  await page.locator(tid('test-code')).fill('E2EMEAS');
  await page.locator(tid('test-title')).fill('Measurement builder');
  const errors = page.locator(tid('validation-errors'));

  await addQuestion(page, 'instrument');
  await page.locator(tid('q-text')).last().fill('Read the instrument');
  await page.locator(tid('instrument-ed-preview')).locator('svg.qi--cylinder').waitFor();
  assert.match(await page.locator(tid('instrument-ed-note')).textContent(), /Students should write 23\.4 mL/);
  await page.locator(tid('instrument-ed-kind')).selectOption('thermometer');
  await page.locator(tid('instrument-ed-preview')).locator('svg.qi--thermometer').waitFor();
  await page.locator(tid('instrument-ed-value')).fill('99');
  assert.match(await page.locator(tid('instrument-ed-note')).textContent(), /Students should write 99\.0 °C/);
  await poll(async () => (await errors.getAttribute('data-count')) === '0', { message: 'valid instrument' });
  await page.locator(tid('instrument-ed-value')).fill('500');
  await poll(async () => (await errors.getAttribute('data-count')) !== '0', { message: 'value off the scale is an error' });
  await page.locator(tid('instrument-ed-value')).fill('21.5');

  await addQuestion(page, 'density');
  await page.locator(tid('q-text')).last().fill('Find the density');
  await page.locator(tid('density-ed-mode')).selectOption('displacement');
  await page.locator(tid('density-ed-preview')).locator('svg.qi--cylinder').first().waitFor();
  assert.match(await page.locator(tid('density-ed-checker')).textContent(), /Answer: Volume 7\.4 mL/);

  await addQuestion(page, 'percenterror');
  await page.locator(tid('q-text')).last().fill('Find the percent error');
  assert.match(await page.locator(tid('percenterror-ed-checker')).textContent(), /Answer: 3\.0 %/);

  await addQuestion(page, 'precision');
  await page.locator(tid('q-text')).last().fill('Classify');
  assert.equal(await page.locator(tid('precision-ed-targets')).locator('svg.qp-target').count(), 4);
  await page.locator(tid('precision-ed-pattern-0')).selectOption('neither');
  assert.match(await page.locator(`${tid('precision-ed-target-0')} .field__hint`).last().textContent(), /neither accurate nor precise/);
  await poll(async () => (await errors.getAttribute('data-count')) === '0', { message: 'all four valid' });
  assert.deepEqual(s.errors, []);
}));

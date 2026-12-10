// `sketch` question type and "Show your work" (#86): draw with mouse and touch, autosave, undo/redo and keyboard drawing, submit,
// the teacher opens the drawing at full size, marks it in red, scores it with the rubric, it shows in the PDF export and in the
// grade-by-question grid.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, tid, startTest, activeCard, submit, unlockAdmin, poll, STUDENT } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const sketchQ = {
  id: 'sk1', type: 'sketch', text: 'Draw a water molecule.', points: 4, background: 'grid',
  rubric: [{ text: 'Two hydrogens on one oxygen', points: 2 }, { text: 'Bent shape', points: 2 }],
};
const sketchTest = { code: 'SKT1', title: 'Sketch test', description: '', timeLimitMinutes: null, questions: [sketchQ] };
const workQ = { id: 'n1', type: 'numeric', text: 'How many moles are in 36 g of water?', points: 2, correctAnswer: 2, tolerance: 0.01, showWork: true };
const workTest = { code: 'SKW1', title: 'Work test', description: '', timeLimitMinutes: null, questions: [workQ] };

const progress = (page, code) => page.evaluate(([email, c]) => JSON.parse(localStorage.getItem(`cw:progress:${email}:${c}`) || 'null'), [STUDENT.email, code]);

/** Mouse drag across the canvas, in fractions of its size. */
async function boxOf(canvas) {
  await canvas.evaluate((el) => el.scrollIntoView({ block: 'center' })); // the runner's footer must not cover it
  return canvas.boundingBox();
}

async function drag(page, canvas, points) {
  const box = await boxOf(canvas);
  const at = ([fx, fy]) => [box.x + fx * box.width, box.y + fy * box.height];
  const [x0, y0] = at(points[0]);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (const p of points.slice(1)) { const [x, y] = at(p); await page.mouse.move(x, y, { steps: 4 }); }
  await page.mouse.up();
}

const stored = (page, id = 'sk1') => progress(page, 'SKT1').then((p) => (p && p.answers ? p.answers[id] : null));
const strokeCount = (a) => (a && a.strokes ? a.strokes.split(';').filter(Boolean).length : 0);

test('student draws with mouse, touch and keyboard; autosave, undo, redo, clear and resume work', () => withSession(env, { viewport: { width: 1100, height: 900 } }, async (s) => {
  const { page } = s;
  s.serveTest('SKT1', sketchTest);
  await startTest(s, 'SKT1');
  const card = activeCard(page);
  const canvas = card.locator(tid('sketch-canvas'));
  await canvas.waitFor();
  assert.equal(await canvas.evaluate((c) => getComputedStyle(c).touchAction), 'none', 'touch-action: none on the canvas');
  assert.equal(await page.locator('body').evaluate(() => getComputedStyle(document.body).touchAction), 'auto', 'and only on the canvas');
  assert.equal(await card.locator(tid('sketch-toolbar')).getAttribute('role'), 'toolbar');

  // Mouse: a pen stroke, then a box.
  await drag(page, canvas, [[0.1, 0.2], [0.2, 0.4], [0.35, 0.3], [0.5, 0.5]]);
  await poll(async () => strokeCount(await stored(page)) === 1, { message: 'first stroke autosaved' });
  await card.locator(tid('sketch-tool-rect')).click();
  await drag(page, canvas, [[0.55, 0.2], [0.8, 0.6]]);
  await poll(async () => strokeCount(await stored(page)) === 2, { message: 'second stroke autosaved' });
  assert.match((await stored(page)).strokes, /(^|;)r/, 'the box is stored as a rectangle');

  // Text label.
  await card.locator(tid('sketch-tool-text')).click();
  const box = await boxOf(canvas);
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.8);
  await card.locator(tid('sketch-text-input')).fill('H2O');
  await page.keyboard.press('Enter');
  await poll(async () => ((await stored(page)).texts || []).some((t) => t.s === 'H2O'), { message: 'text label autosaved' });

  // Touch (real touch events through the browser): the stroke arrives as a pointer event of type touch.
  const cdp = await s.context.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await card.locator(tid('sketch-tool-pen')).click();
  await boxOf(canvas);
  const touchPath = [[0.1, 0.7], [0.2, 0.75], [0.3, 0.7], [0.4, 0.78]].map(([fx, fy]) => ({ x: box.x + fx * box.width, y: box.y + fy * box.height }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchPath[0]] });
  for (const p of touchPath.slice(1)) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await poll(async () => strokeCount(await stored(page)) === 3, { message: 'touch stroke autosaved' });

  // Stylus with pressure (synthetic pointer events of type pen).
  await canvas.evaluate((c, [x, y, w, h]) => {
    const fire = (type, dx, pressure) => c.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'pen', isPrimary: true, bubbles: true, pressure, clientX: x + dx, clientY: y + h * 0.1 * (dx / 40), buttons: type === 'pointerup' ? 0 : 1 }));
    fire('pointerdown', 0, 0.9); fire('pointermove', 40, 0.9); fire('pointermove', 80, 0.9); fire('pointerup', 80, 0);
  }, [box.x + box.width * 0.6, box.y + box.height * 0.8, box.width, box.height]);
  await poll(async () => strokeCount(await stored(page)) === 4, { message: 'stylus stroke autosaved' });
  const widths = (await stored(page)).strokes.split(';').map((p) => parseInt(p.slice(2, p.indexOf(':')), 36));
  assert.ok(widths[3] > widths[0], `pressure makes the pen line wider (${widths[3]} vs ${widths[0]})`);

  // Undo / redo with the keyboard shortcuts and the buttons.
  await canvas.focus();
  await page.keyboard.press('Control+z');
  await poll(async () => strokeCount(await stored(page)) === 3, { message: 'undo' });
  await page.keyboard.press('Control+Shift+z');
  await poll(async () => strokeCount(await stored(page)) === 4, { message: 'redo' });
  await card.locator(tid('sketch-undo')).click();
  await poll(async () => strokeCount(await stored(page)) === 3, { message: 'undo button' });

  // Eraser removes the whole stroke under the pointer.
  await card.locator(tid('sketch-tool-eraser')).click();
  const eb = await boxOf(canvas);
  await page.mouse.click(eb.x + eb.width * 0.8, eb.y + eb.height * 0.4); // the right edge of the box
  await poll(async () => strokeCount(await stored(page)) === 2, { message: 'eraser removed the box' });

  // Keyboard drawing: focus the canvas, Space starts a line, arrows move, Space finishes.
  await card.locator(tid('sketch-tool-line')).click();
  await canvas.focus();
  await page.keyboard.press('Space');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await poll(async () => strokeCount(await stored(page)) === 3, { message: 'keyboard line' });

  // Description for screen readers is stored with the drawing.
  await card.locator(tid('sketch-alt')).fill('Two lines and a label');
  await poll(async () => (await stored(page)).alt === 'Two lines and a label', { message: 'description saved' });

  // Toolbar: arrow keys move between buttons (one tab stop).
  await card.locator(tid('sketch-tool-pen')).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.testid), 'sketch-tool-highlighter');

  // Resume: reload keeps the drawing (autosave + restore).
  await poll(async () => (await progress(page, 'SKT1'))?.answers?.sk1, { message: 'saved before reload' });
  await page.goto(`${s.url}/?code=SKT1`);
  await page.locator(tid('runner')).waitFor();
  await page.locator(tid('sketch-canvas')).waitFor();
  assert.equal(strokeCount(await stored(page)), 3);
  assert.equal(await page.locator(tid('sketch-alt')).inputValue(), 'Two lines and a label');

  // Clear asks first, and can be undone.
  const c2 = activeCard(page);
  await c2.locator(tid('sketch-clear')).click();
  await page.locator(tid('sketch-clear-modal')).waitFor();
  await page.locator(tid('sketch-clear-confirm')).click();
  await poll(async () => !(await stored(page)), { message: 'cleared answer is removed' });
  await c2.locator(tid('sketch-undo')).click();
  await poll(async () => strokeCount(await stored(page)) === 3, { message: 'undo after clear' });

  // Submit: the drawing travels in the response and the results show it as a picture.
  await submit(page);
  const body = s.gas.find((b) => b && Array.isArray(b.responses));
  assert.ok(body, 'submission reached the backend');
  const res = body.responses.find((r) => r.questionId === 'sk1');
  assert.equal(res.needsGrading, true);
  assert.equal(res.answered, true);
  assert.equal(res.givenAnswer.v, 1);
  assert.ok(JSON.stringify(res.givenAnswer).length < 40000);
  assert.equal(res.rubric.length, 2);
  const item = page.locator(tid('review-item-sk1'));
  await item.waitFor();
  if ((await item.locator('.results-item__head').getAttribute('aria-expanded')) !== 'true') await item.locator('.results-item__head').click();
  const img = item.locator(tid('sketch-image')).first();
  await img.waitFor();
  assert.match(await img.getAttribute('src'), /^data:image\/png;base64,/);
  assert.deepEqual(s.errors, []);
}));

test('a very detailed drawing is smoothed and the student is told', () => withSession(env, { viewport: { width: 1100, height: 900 } }, async (s) => {
  const { page } = s;
  await page.goto(`${s.url}/`);
  await page.evaluate(async () => {
    const { createSketchPad } = await import('/js/views/widgets/sketch-canvas.js');
    window.__answers = [];
    const pad = createSketchPad({ q: {}, maxChars: 1500, withAlt: false, onChange: (a) => window.__answers.push(a) });
    pad.el.style.cssText = 'position:fixed;left:10px;top:10px;width:800px;background:white;z-index:99999';
    document.body.append(pad.el);
  });
  const canvas = page.locator(tid('sketch-canvas'));
  await canvas.waitFor();
  const box = await canvas.boundingBox();
  for (let k = 0; k < 6; k++) {
    await page.mouse.move(box.x + 20, box.y + 40 + k * 50);
    await page.mouse.down();
    for (let i = 0; i < 55; i++) await page.mouse.move(box.x + 20 + i * 12, box.y + 40 + k * 50 + (i % 2 ? 20 : -10) + ((i * 7) % 13));
    await page.mouse.up();
  }
  await poll(async () => /smoothed/.test(await page.locator(tid('sketch-status')).textContent()), { message: 'smoothing notice' });
  assert.match(await page.locator(tid('sketch-status')).textContent(), /Drawing is very detailed: some detail was smoothed/);
  assert.ok((await page.evaluate(() => JSON.stringify(window.__answers.at(-1)).length)) <= 1500);
}));

/** A submitted drawing for the teacher views. */
async function drawingRow(page) {
  return page.evaluate(async () => {
    const { buildAnswer } = await import('/js/lib/sketch-strokes.js');
    const strokes = [{ t: 'p', c: 0, w: 5, p: [[100, 100], [200, 220], [300, 120], [400, 260]] }, { t: 'e', c: 1, w: 5, p: [[450, 100], [600, 200]] }];
    return buildAnswer({ w: 800, h: 500, strokes, texts: [{ x: 120, y: 400, s: 'H2O', c: 0 }], alt: 'A zigzag and an oval' }).answer;
  });
}

function submissionRow(answer, extra = {}) {
  return {
    submission_id: 'sub-sk-1', timestamp: '2026-03-01T10:00:00Z', student_name: 'Ada Lovelace', student_email: 'ada@example.org',
    test_code: 'SKT1', test_title: 'Sketch test', score_achieved: 0, score_total: 4, percentage: 0, duration_seconds: 60,
    status: 'Needs grading', final_score: null, final_percentage: null, grades: null, comments: {}, released_at: '',
    responses: [{
      questionId: 'sk1', type: 'sketch', questionText: 'Draw a water molecule.', pointsPossible: 4, pointsEarned: 0, isCorrect: false, answered: true, needsGrading: true, manual: true,
      givenAnswer: answer, givenAnswerText: 'Drawing with 2 strokes and 1 text label: "H2O"', correctAnswerText: 'Rubric:\n• Two hydrogens on one oxygen (2 pts)\n• Bent shape (2 pts)',
      rubric: sketchQ.rubric.map((r) => ({ text: r.text, points: r.points })),
    }],
    ...extra,
  };
}

test('teacher opens the drawing, marks it in red, scores with the rubric; export and the by-question grid show it', () => withSession(env, { viewport: { width: 1280, height: 1000 } }, async (s) => {
  const { page, url } = s;
  await page.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  const answer = await (async () => { await page.goto(`${url}/`); return drawingRow(page); })();
  const row = submissionRow(answer);
  s.serveTest('SKT1', sketchTest);
  s.onGas = (b) => {
    if (b.action === 'getResults') return { result: 'success', rows: [row] };
    if (b.action === 'saveGrade') return { result: 'success', grade: { status: 'Graded', final_score: 2, score_total: 4, final_percentage: 50, grades: b.grades, comments: b.comments, released_at: '', graded_at: '2026-03-02T00:00:00.000Z', teacher_note: b.note } };
    return null;
  };
  await unlockAdmin(page, url);
  await page.evaluate(() => sessionStorage.setItem('cw:adminKey', JSON.stringify('secret')));
  await page.locator(tid('tab-grading')).click();
  await page.locator(tid('grading-row')).first().click();
  const item = page.locator(tid('grade-item')).first();
  await item.waitFor();

  // Full-size drawing with the red layer on top.
  const annotator = item.locator(tid('grade-annotator'));
  await annotator.waitFor();
  const canvas = annotator.locator(tid('sketch-canvas'));
  const box = await boxOf(canvas);
  assert.ok(box.width > 500, `the viewer is large (${box.width}px)`);
  assert.equal(await annotator.locator(tid('sketch-color-1')).count(), 0, 'one red colour only in the marking layer');
  await drag(page, canvas, [[0.1, 0.1], [0.4, 0.3], [0.6, 0.15]]);
  await annotator.locator(tid('sketch-tool-text')).click();
  const tb = await boxOf(canvas);
  await page.mouse.click(tb.x + tb.width * 0.5, tb.y + tb.height * 0.8);
  await annotator.locator(tid('sketch-text-input')).fill('angle?');
  await page.keyboard.press('Enter');

  // Rubric tick fills in the points.
  await item.locator(tid('rubric-sk1-0')).check();
  assert.equal(await item.locator(tid('points-sk1')).inputValue(), '2');
  await item.locator(tid('save-grade')).or(page.locator(tid('save-grade'))).first().click();
  await poll(() => s.gas.some((b) => b.action === 'saveGrade'), { message: 'saveGrade POST' });
  const save = s.gas.find((b) => b.action === 'saveGrade');
  assert.equal(save.grades.sk1, 2);
  const inkKeys = Object.keys(save.comments).filter((k) => k.startsWith('sk1::ink'));
  assert.ok(inkKeys.length >= 1, 'the red marks are saved in the comments');
  for (const k of inkKeys) assert.ok(save.comments[k].length <= 2000, 'each part stays under the backend comment limit');
  const marks = await page.evaluate(async (comments) => {
    const m = await import('/js/lib/sketch-strokes.js');
    const a = m.decodeAnnotation(m.readAnnotation(comments, 'sk1'));
    return { strokes: a.strokes.length, texts: a.texts.map((t) => t.s) };
  }, save.comments);
  assert.deepEqual(marks, { strokes: 1, texts: ['angle?'] });

  // Export PDF: a picture of the drawing with the red marks drawn on it.
  row.comments = save.comments; row.status = 'Graded'; row.grades = save.grades;
  await page.locator(tid('export-pdf')).click();
  await page.waitForFunction(() => window.__printed === 1);
  const img = page.locator(`#print-root ${tid('export-item-sk1')} ${tid('sketch-image')}`).first();
  const hasRed = await img.evaluate(async (el) => {
    await new Promise((r) => { if (el.complete && el.naturalWidth) r(); else el.addEventListener('load', r, { once: true }); });
    const c = document.createElement('canvas'); c.width = el.naturalWidth; c.height = el.naturalHeight;
    const ctx = c.getContext('2d'); ctx.drawImage(el, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let red = 0; let blue = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] > 160 && d[i + 1] < 80 && d[i + 2] < 80) red++; if (d[i + 2] > 150 && d[i] < 80) blue++; }
    return { red, blue, w: el.naturalWidth };
  });
  assert.ok(hasRed.red > 50, `red marks are in the export image (${hasRed.red} red pixels)`);
  assert.ok(hasRed.blue > 50, 'the student drawing is in the export image');
  assert.deepEqual(s.errors, []);
}));

test('grade by question shows every drawing in a grid', () => withSession(env, { viewport: { width: 1280, height: 1000 } }, async (s) => {
  const { page, url } = s;
  await page.goto(`${url}/`);
  const answer = await drawingRow(page);
  const rows = [submissionRow(answer), submissionRow(answer, { submission_id: 'sub-sk-2', student_name: 'Grace Hopper', student_email: 'grace@example.org' })];
  s.serveTest('SKT1', sketchTest);
  s.onGas = (b) => (b.action === 'getResults' ? { result: 'success', rows } : null);
  await unlockAdmin(page, url);
  await page.evaluate(() => sessionStorage.setItem('cw:adminKey', JSON.stringify('secret')));
  await page.locator(tid('tab-grading')).click();
  await page.locator(tid('grading-mode-question')).click();
  await page.locator(tid('gbq-view-grid')).click();
  const items = page.locator(tid('gbq-grid-item'));
  await items.first().waitFor();
  assert.equal(await items.count(), 2);
  assert.equal(await page.locator(`${tid('gbq-grid')} ${tid('sketch-image')}`).count(), 2);
  // Opening one thumbnail goes to that student's full-size card.
  await items.nth(1).locator(tid('gbq-grid-open')).click();
  const row2 = page.locator(`${tid('gbq-row')}[data-submission="sub-sk-2"]`);
  await row2.waitFor();
  await row2.locator(tid('gbq-annotator')).waitFor();
  await row2.locator(tid('gbq-rubric-1')).check();
  assert.equal(await row2.locator(tid('gbq-points')).inputValue(), '2');
  assert.deepEqual(s.errors, []);
}));

test('Show your work: a small drawing under a numeric question, stored beside the answer, shown to the teacher', () => withSession(env, { viewport: { width: 1100, height: 900 } }, async (s) => {
  const { page } = s;
  s.serveTest('SKW1', workTest);
  await startTest(s, 'SKW1');
  const card = activeCard(page);
  const area = card.locator(tid('show-work'));
  await area.waitFor();
  assert.equal(await area.evaluate((d) => d.open), false, 'collapsed until the student opens it');
  await area.locator('summary').click();
  const canvas = area.locator(tid('sketch-canvas'));
  await canvas.waitFor();
  await drag(page, canvas, [[0.1, 0.3], [0.5, 0.3], [0.7, 0.6]]);
  await card.locator(tid('numeric-input')).fill('2');
  await poll(async () => { const p = await progress(page, 'SKW1'); return p && p.answers && p.answers.n1__work && p.answers.n1 === '2'; }, { message: 'work and answer autosaved' });
  // A reload brings the work back, open.
  await page.goto(`${s.url}/?code=SKW1`);
  await page.locator(tid('runner')).waitFor();
  assert.equal(await page.locator(tid('show-work')).evaluate((d) => d.open), true);
  await page.locator(tid('show-work-pad')).waitFor();
  await submit(page);
  const body = s.gas.find((b) => b && Array.isArray(b.responses));
  const res = body.responses.find((r) => r.questionId === 'n1');
  assert.equal(res.isCorrect, true, 'the number is graded as usual');
  assert.equal(res.pointsEarned, 2, 'the work is never graded');
  assert.equal(res.work.v, 1);
  assert.ok(res.work.strokes.length > 0);

  // The teacher sees the work next to the answer.
  const row = { ...submissionRow(res.work), test_code: 'SKW1', test_title: 'Work test', status: 'Graded', score_achieved: 2, score_total: 2, percentage: 100,
    responses: [{ questionId: 'n1', type: 'numeric', questionText: workQ.text, pointsPossible: 2, pointsEarned: 2, isCorrect: true, answered: true, needsGrading: false, manual: false, givenAnswer: '2', givenAnswerText: '2', correctAnswerText: '2', work: res.work }] };
  s.onGas = (b) => (b.action === 'getResults' ? { result: 'success', rows: [row] } : null);
  await unlockAdmin(page, s.url);
  await page.evaluate(() => sessionStorage.setItem('cw:adminKey', JSON.stringify('secret')));
  await page.locator(tid('tab-grading')).click();
  await page.locator(tid('grading-status-filter')).selectOption('all');
  await page.locator(tid('grading-row')).first().click();
  const work = page.locator(`${tid('grade-item')} ${tid('grade-work')} ${tid('sketch-image')}`);
  await work.waitFor();
  assert.match(await work.getAttribute('src'), /^data:image\/png/);
  assert.deepEqual(s.errors, []);
}));

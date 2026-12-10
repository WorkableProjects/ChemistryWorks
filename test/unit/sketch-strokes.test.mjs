// Pure model for drawings: encoding round trip, simplification, the 40 000 character budget, and the annotation chunks.
import test from 'node:test';
import assert from 'node:assert/strict';

const S = await import('../../js/lib/sketch-strokes.js');
const { normalizeTest, validateTest } = await import('../../js/lib/schema.js');
const { gradeQuestion, isAnswered, formatAnswer } = await import('../../js/lib/grading.js');

const wave = (n, amp = 40) => Array.from({ length: n }, (_, i) => [Math.round(20 + i * 0.7), Math.round(250 + amp * Math.sin(i / 9) + (i % 3))]);
const mk = (n) => ({ t: 'p', c: 1, w: 5, p: wave(n) });

test('encode and decode round trip, including negative deltas and big widths', () => {
  const strokes = [
    { t: 'p', c: 0, w: 5, p: [[10, 20], [5, 30], [-3, 12], [400, 399]] },
    { t: 'h', c: 4, w: 44, p: [[0, 0], [799, 499]] },
    { t: 'a', c: 5, w: 10, p: [[300, 100], [100, 300]] },
    { t: 'r', c: 2, w: 3, p: [[50, 60], [250, 160]] },
    { t: 'e', c: 3, w: 5, p: [[50, 60], [250, 160]] },
    { t: 'l', c: 0, w: 1295, p: [[1, 1], [2, 2]] },
    { t: 'p', c: 0, w: 5, p: [[7, 7]] },
  ];
  assert.deepEqual(S.decodeStrokes(S.encodeStrokes(strokes)), strokes);
});

test('decodeStrokes never throws and skips bad strokes', () => {
  assert.deepEqual(S.decodeStrokes(''), []);
  assert.deepEqual(S.decodeStrokes(null), []);
  assert.deepEqual(S.decodeStrokes('zzz;p05:1;x05:1,2;p05:a,b,c;p0:1,2'), []);
  const mixed = S.decodeStrokes(`bad;${S.encodeStroke({ t: 'l', c: 1, w: 4, p: [[1, 2], [3, 4]] })}`);
  assert.equal(mixed.length, 1);
  assert.equal(S.decodeStrokes(Array(5000).fill('p05:0,0').join(';')).length, S.SKETCH_MAX_STROKES);
});

test('Ramer-Douglas-Peucker keeps the ends and drops collinear points', () => {
  const line = Array.from({ length: 50 }, (_, i) => [i, i * 2]);
  assert.deepEqual(S.rdp(line, 0.5), [[0, 0], [49, 98]]);
  const corner = [[0, 0], [10, 0], [20, 0], [20, 10], [20, 20]];
  assert.deepEqual(S.rdp(corner, 1), [[0, 0], [20, 0], [20, 20]]);
  assert.deepEqual(S.rdp([[0, 0], [1, 1]], 5), [[0, 0], [1, 1]]);
});

test('shapes keep two points; a dot stays a dot', () => {
  const rect = S.simplifyStroke({ t: 'r', c: 0, w: 5, p: [[0, 0], [5, 5], [9, 9], [100, 50]] }, 3);
  assert.deepEqual(rect.p, [[0, 0], [100, 50]]);
  assert.equal(S.simplifyStroke({ t: 'p', c: 0, w: 5, p: [[3.2, 4.8]] }, 3).p.length, 1);
});

test('a normal drawing fits and is not reported as smoothed', () => {
  const { answer, smoothed, over } = S.buildAnswer({ w: 800, h: 500, strokes: [mk(300), mk(200)], texts: [{ x: 10, y: 20, s: 'A', c: 0 }] });
  assert.equal(smoothed, false);
  assert.equal(over, false);
  assert.ok(JSON.stringify(answer).length < S.SKETCH_MAX_CHARS);
  assert.equal(answer.v, 1);
});

test('a very detailed drawing is smoothed to fit the budget', () => {
  const strokes = Array.from({ length: 40 }, (_, i) => ({ t: 'p', c: i % 6, w: 5, p: wave(700, 30 + (i % 20)).map(([x, y], k) => [x, y + ((k * 37 + i) % 5) - 2 + i]) }));
  const raw = JSON.stringify(S.buildAnswer({ w: 800, h: 500, strokes }, { maxChars: Infinity }).answer).length;
  assert.ok(raw > S.SKETCH_MAX_CHARS, `test drawing must be over budget, was ${raw}`);
  const { answer, smoothed, over } = S.buildAnswer({ w: 800, h: 500, strokes });
  assert.equal(smoothed, true);
  assert.equal(over, false);
  assert.ok(JSON.stringify(answer).length <= S.SKETCH_MAX_CHARS);
  assert.equal(S.decodeStrokes(answer.strokes).length, 40, 'every stroke is kept');
});

test('a drawing that cannot fit even when smoothed is reported over budget', () => {
  const strokes = Array.from({ length: 1500 }, (_, i) => ({ t: 'l', c: 0, w: 5, p: [[i % 800, 10], [(i * 7) % 800, 490]] }));
  const { over } = S.buildAnswer({ w: 800, h: 500, strokes }, { maxChars: 3000 });
  assert.equal(over, true);
});

test('parseAnswer and answerHasContent', () => {
  assert.equal(S.parseAnswer(null), null);
  assert.equal(S.parseAnswer({ strokes: 'x' }), null);
  assert.equal(S.answerHasContent({ v: 1, w: 800, h: 500, strokes: '', texts: [] }), false);
  assert.equal(S.answerHasContent({ v: 1, w: 800, h: 500, strokes: '', texts: [{ x: 1, y: 2, s: '  ' }] }), false);
  assert.equal(S.answerHasContent({ v: 1, w: 800, h: 500, strokes: '', texts: [{ x: 1, y: 2, s: 'H2O' }] }), true);
  assert.equal(S.answerHasContent({ v: 1, w: 800, h: 500, strokes: S.encodeStrokes([mk(5)]) }), true);
  assert.equal(S.answerHasContent({ v: 1, strokes: 'junk' }), false);
});

test('hit testing finds the stroke under the pointer', () => {
  const strokes = [{ t: 'l', c: 0, w: 5, p: [[0, 0], [100, 0]] }, { t: 'r', c: 0, w: 5, p: [[10, 50], [90, 90]] }, { t: 'e', c: 0, w: 5, p: [[200, 200], [300, 260]] }];
  assert.equal(S.strokeAt(strokes, 50, 3, 9), 0);
  assert.equal(S.strokeAt(strokes, 50, 50, 9), 1, 'on the box outline');
  assert.equal(S.strokeAt(strokes, 50, 70, 5), -1, 'inside the box, away from its edge');
  assert.equal(S.strokeAt(strokes, 250, 200, 9), 2, 'top of the oval');
  assert.equal(S.strokeAt(strokes, 250, 230, 5), -1, 'centre of the oval');
  assert.equal(S.textAt([{ x: 10, y: 40, s: 'abc' }], 20, 35), 0);
  assert.equal(S.textAt([{ x: 10, y: 40, s: 'abc' }], 20, 100), -1);
});

test('annotation chunks: round trip, backend limits, replacing and removing', () => {
  const strokes = Array.from({ length: 40 }, (_, i) => ({ t: 'p', c: 0, w: 5, p: wave(60, 20 + i) }));
  const text = S.encodeAnnotation({ w: 800, h: 500, strokes, texts: [{ x: 5, y: 30, s: 'check the bond angle here', c: 0 }] });
  assert.ok(text.length > 0 && text.length <= S.INK_CHUNK * S.INK_MAX_CHUNKS);
  assert.equal(text.includes(' '), false, 'spaces are escaped so a chunk never ends in one');
  const entries = S.annotationEntries('q1', text);
  for (const [k, v] of Object.entries(entries)) { assert.ok(S.isInkKey(k)); assert.ok(v.length <= 2000, 'under the backend comment cap'); assert.equal(v, v.trim()); }
  const comments = { q1: 'Nice work', ...entries, q2: 'x' };
  assert.equal(S.readAnnotation(comments, 'q1'), text);
  const back = S.decodeAnnotation(S.readAnnotation(comments, 'q1'));
  assert.equal(back.texts[0].s, 'check the bond angle here');
  assert.equal(back.strokes.length, 40);
  assert.equal(S.readAnnotation(comments, 'q2'), '');
  const replaced = S.withAnnotation(comments, 'q1', S.encodeAnnotation({ w: 800, h: 500, strokes: [], texts: [{ x: 1, y: 2, s: 'ok', c: 0 }] }));
  assert.equal(replaced.q1, 'Nice work');
  assert.equal(replaced.q2, 'x');
  assert.equal(S.decodeAnnotation(S.readAnnotation(replaced, 'q1')).texts[0].s, 'ok');
  assert.equal(Object.keys(replaced).filter(S.isInkKey).length, 1, 'old chunks are gone');
  const cleared = S.withAnnotation(replaced, 'q1', '');
  assert.deepEqual(cleared, { q1: 'Nice work', q2: 'x' });
  assert.equal(S.encodeAnnotation({ w: 800, h: 500, strokes: [], texts: [] }), '');
});

test('rubricTotal sums the ticked criteria', () => {
  const rubric = [{ points: 2 }, { points: 1.5 }, { points: 0.5 }];
  assert.equal(S.rubricTotal(rubric, [0, 2]), 2.5);
  assert.equal(S.rubricTotal(rubric, []), 0);
});

test('the sketch type: manual, never full credit, answered only with strokes or text', () => {
  const t = normalizeTest({ code: 'SK', title: 'Sketch', questions: [{ id: 's1', type: 'sketch', text: 'Draw it', points: 4, rubric: [{ text: 'a', points: 3 }, { text: 'b', points: 1 }] }] });
  assert.deepEqual(validateTest(t).errors, []);
  const q = t.questions[0];
  assert.equal(q.background, 'blank');
  assert.equal(q.tools.length, S.TOOL_IDS.length);
  const { answer } = S.buildAnswer({ w: 800, h: 500, strokes: [mk(20)], texts: [], alt: 'a wave' });
  assert.equal(isAnswered(q, answer), true);
  assert.equal(isAnswered(q, { v: 1, w: 800, h: 500, strokes: '', texts: [], alt: 'only a description' }), false);
  assert.equal(isAnswered(q, null), false);
  const g = gradeQuestion(q, answer);
  assert.equal(g.needsGrading, true);
  assert.equal(g.pointsEarned, 0);
  assert.match(formatAnswer(q, answer), /Drawing with 1 stroke/);
  assert.match(formatAnswer(q, answer), /a wave/);
});

test('work keys: workKey and workBase round trip', () => {
  assert.equal(S.workKey('q7'), 'q7__work');
  assert.equal(S.workBase('q7__work'), 'q7');
  assert.equal(S.workBase('q7'), '');
  assert.equal(S.workBase('__work'), '');
});

test('"Show your work" is kept on the result row and never graded', async () => {
  const { gradeTest } = await import('../../js/lib/grading.js');
  const t1 = normalizeTest({ code: 'W', title: 'W', questions: [
    { id: 'n1', type: 'numeric', text: 'x', points: 2, correctAnswer: 2, tolerance: 0.01, showWork: true },
    { id: 'n2', type: 'numeric', text: 'y', points: 1, correctAnswer: 1, tolerance: 0.01 },
  ] });
  assert.equal(t1.questions[0].showWork, true);
  const { answer } = S.buildAnswer({ w: 640, h: 280, strokes: [mk(10)] });
  const g = gradeTest(t1, { n1: '2', n2: '1', n1__work: answer, n2__work: answer });
  assert.equal(g.scoreAchieved, 3, 'the drawing adds and removes nothing');
  assert.deepEqual(g.results[0].work, answer);
  assert.equal('work' in g.results[1], false, 'only questions that ask for work carry it');
  assert.equal('work' in gradeTest(t1, { n1: '2', n1__work: null }).results[0], false);
  const off = normalizeTest({ code: 'W', title: 'W', questions: [{ id: 'a', type: 'numeric', text: 'x', correctAnswer: 1, showWork: false }] });
  assert.equal(off.questions[0].showWork, undefined);
});

test('fitDrawingsToBudget smooths every drawing in a submission until it fits the cell', () => {
  const big = () => S.buildAnswer({ w: 800, h: 500, strokes: Array.from({ length: 25 }, (_, i) => ({ t: 'p', c: 0, w: 5, p: wave(600, 25 + i).map(([x, y], k) => [x, y + ((k * 37 + i) % 5) + i * 3]) })) }, { maxChars: 20000 }).answer;
  const results = [{ questionId: 'a', type: 'sketch', givenAnswer: big(), answered: true }, { questionId: 'b', type: 'numeric', givenAnswer: '2', work: big() }, { questionId: 'c', type: 'sketch', givenAnswer: big() }];
  const before = JSON.stringify(results).length;
  assert.ok(before > 20000, `needs to start over the limit, was ${before}`);
  const out = S.fitDrawingsToBudget(results, 20000);
  assert.equal(out.smoothed, true);
  assert.ok(JSON.stringify(results).length <= 20000);
  assert.equal(results[1].givenAnswer, '2', 'plain answers are untouched');
  assert.equal(S.decodeStrokes(results[0].givenAnswer.strokes).length, 25, 'every stroke survives');
  const small = [{ questionId: 'a', givenAnswer: 'x' }];
  assert.deepEqual(S.fitDrawingsToBudget(small), { smoothed: false, size: JSON.stringify(small).length });
});

test('sketch validation: rubric total, picture background needs a description', () => {
  const bad = normalizeTest({ code: 'SK', title: 'Sketch', questions: [
    { id: 's1', type: 'sketch', text: 'x', points: 4, rubric: [{ text: 'a', points: 1 }] },
    { id: 's2', type: 'sketch', text: 'x', points: 1, background: 'image', backgroundImage: { url: 'https://example.com/a.png', alt: '' } },
    { id: 's3', type: 'sketch', text: 'x', points: 1, background: 'image' },
  ] });
  const errors = validateTest(bad).errors.join('\n');
  assert.match(errors, /rubric points add up to 1 but the question is worth 4/);
  assert.match(errors, /Question 2.*description/);
  assert.match(errors, /Question 3.*picture/);
});

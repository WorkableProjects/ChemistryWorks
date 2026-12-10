import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pearson, groupSize, reliability, reliabilityLabel, normalizeWrongAnswer, choiceModel, analyzeTest, usableRows, toItemAnalysisCsv, bulkQuestionUpdates, MIN_SUBMISSIONS } from '../../js/lib/item-analysis.js';
import { regradeRow } from '../../js/lib/regrade.js';

const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

// A test of mcq questions q1..qN (key 'a', wrong 'b') and rows built from score fractions.
const mcqTest = (n) => ({ code: 'T1', questions: Array.from({ length: n }, (_, i) => ({
  id: `q${i + 1}`, type: 'mcq', text: `Question ${i + 1}`, points: 1,
  options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }, { id: 'd', text: 'D' }], correctAnswer: 'a' })) });
const resp = (id, earned, over = {}) => ({ questionId: id, type: 'mcq', pointsPossible: 1, pointsEarned: earned, isCorrect: earned === 1, answered: true, needsGrading: false, givenAnswer: earned === 1 ? 'a' : 'b', givenAnswerText: earned === 1 ? 'A' : 'B', ...over });
const row = (i, scores, over = {}) => ({ submission_id: `s${i}`, timestamp: `2026-03-01T10:${String(i).padStart(2, '0')}:00Z`, student_name: `S${i}`, student_email: `s${i}@example.org`,
  test_code: 'T1', status: 'Auto-graded', responses: scores.map((s, j) => resp(`q${j + 1}`, s)), ...over });
const rowsOf = (matrix) => matrix.map((s, i) => row(i, s));

test('p, point-biserial, upper-lower and KR-20 on a hand-computed 4-student fixture', () => {
  // totals 3, 2, 1, 0
  const a = analyzeTest(mcqTest(3), rowsOf([[1, 1, 1], [1, 1, 0], [1, 0, 0], [0, 0, 0]]), { minN: 4 });
  assert.equal(a.n, 4);
  assert.equal(a.groupSize, 1);
  const [q1, q2, q3] = a.questions;
  assert.deepEqual([q1.p, q2.p, q3.p], [0.75, 0.5, 0.25]);
  // q2: item [1,1,0,0], rest [2,1,1,0] -> 1 / sqrt(1 * 2)
  close(q2.discrimination, 0.7071);
  // q1: item [1,1,1,0], rest [2,1,0,0] -> .75 / sqrt(.75 * 2.75)
  close(q1.discrimination, 0.5222);
  close(q3.discrimination, 0.5222);
  assert.deepEqual([q1.upperLower.index, q2.upperLower.index, q3.upperLower.index], [1, 1, 1]);
  assert.equal(q1.upperLower.upper, 1);
  assert.equal(q1.upperLower.lower, 0);
  // KR-20: k/(k-1) * (1 - sum(pq) / var(total)) = 1.5 * (1 - .625 / 1.25) = .75
  assert.equal(a.reliability.kind, 'KR-20');
  close(a.reliability.value, 0.75);
  assert.equal(a.reliability.label, 'Acceptable');
  close(a.meanPct, 50, 0.01);
});

test('pearson and groupSize', () => {
  close(pearson([1, 1, 0, 0], [2, 1, 1, 0]), 0.7071);
  assert.equal(pearson([1, 1, 1], [1, 2, 3]), null);
  assert.equal(pearson([1], [1]), null);
  assert.deepEqual([2, 4, 10, 30, 100].map(groupSize), [1, 1, 3, 8, 27]);
  assert.equal(groupSize(1), 0);
});

test('Cronbach alpha for partial-credit scores', () => {
  // totals 2, 1, 0, 1.5; var .546875; item vars .171875 + .125 -> 2 * (1 - .296875 / .546875) = .9143
  const r = reliability([[1, 1], [0.5, 0.5], [0, 0], [1, 0.5]]);
  assert.equal(r.kind, 'Cronbach’s alpha');
  close(r.value, 0.9143, 1e-3);
  assert.equal(reliability([[1, 0], [1, 0]]).value, null); // no spread
  assert.equal(reliability([[1]]).value, null);
  assert.deepEqual([0.85, 0.8, 0.75, 0.7, 0.5, null].map(reliabilityLabel), ['Good', 'Good', 'Acceptable', 'Acceptable', 'Low', 'Not enough variation to tell']);
});

test('flags: too easy, too hard, may be keyed wrong, low discrimination', () => {
  // q1 everyone right; q2 = q3 (top half); q4 inverse of q3; q5 only student 0.
  const m = Array.from({ length: 10 }, (_, i) => [1, i < 5 ? 1 : 0, i < 5 ? 1 : 0, i < 5 ? 0 : 1, i === 0 ? 1 : 0]);
  const a = analyzeTest(mcqTest(5), rowsOf(m));
  assert.equal(a.enough, true);
  const f = (i) => a.questions[i].flags;
  assert.deepEqual(f(0), ['too-easy']);
  assert.equal(a.questions[0].discrimination, null);
  assert.ok(f(3).includes('keyed-wrong'));
  assert.ok(f(3).includes('low-discrimination'));
  assert.ok(a.questions[3].discrimination < 0);
  assert.ok(f(4).includes('too-hard'));
  assert.equal(a.questions[4].p, 0.1);
  assert.ok(!f(1).includes('keyed-wrong'));
  // Below the minimum nothing is flagged and reliability is withheld.
  const small = analyzeTest(mcqTest(5), rowsOf(m.slice(0, 6)));
  assert.equal(small.enough, false);
  assert.ok(small.questions.every((q) => q.flags.length === 0));
  assert.equal(small.reliability.value, null);
  assert.equal(small.reliability.label, `Needs at least ${MIN_SUBMISSIONS} submissions`);
});

const rankedRows = (q1) => [[0, 1, 1, 1, 1, 1], [0, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 0], [1, 1, 1, 1, 0, 0], [1, 1, 1, 1, 0, 0], ...Array(5).fill([1, 0, 0, 0, 0, 0])]
  .map((s, i) => row(i, q1 ? [q1(i), ...s.slice(1)] : s));

test('distractors: counts split by top and bottom, nobody-picks and strong-students flags', () => {
  const t = mcqTest(6);
  // q2..q6 rank students (top 5 right). q1: students 0 and 1 (top) pick b; everyone else picks a.
  const rows = rankedRows();
  const a = analyzeTest(t, rows);
  const d = Object.fromEntries(a.questions[0].distractors.map((x) => [x.key, x]));
  assert.equal(a.groupSize, 3);
  assert.deepEqual([d.a.count, d.a.top, d.a.bottom, d.a.correct], [8, 1, 3, true]);
  assert.deepEqual([d.b.count, d.b.top, d.b.bottom], [2, 2, 0]);
  assert.deepEqual(d.b.flags, ['Strong students pick this']);
  assert.deepEqual(d.c.flags, ['Nobody picks this']);
  assert.deepEqual(d.d.flags, ['Nobody picks this']);
  assert.deepEqual(d.a.flags, []);
  // The most popular option among top scorers is a distractor -> keyed wrong.
  const rows2 = rankedRows((i) => (i < 5 ? 0 : 1));
  assert.ok(analyzeTest(t, rows2).questions[0].flags.includes('keyed-wrong'));
});

test('option models for true/false, multi, matching and dropdown', () => {
  const m = choiceModel({ type: 'truefalse', correctAnswer: true });
  assert.deepEqual(m.options.map((o) => [o.key, o.correct]), [['true', true], ['false', false]]);
  assert.deepEqual(m.picks(false), ['false']);
  assert.deepEqual(choiceModel({ type: 'multi', options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correctAnswer: ['a'] }).picks(['a', 'b']), ['a', 'b']);
  const match = choiceModel({ type: 'matching', left: [{ id: 'l1', text: 'Na' }], right: [{ id: 'r1', text: 'metal' }, { id: 'r2', text: 'gas' }], correctAnswer: { l1: 'r1' } });
  assert.deepEqual(match.options.map((o) => [o.label, o.correct]), [['Na → metal', true], ['Na → gas', false]]);
  assert.deepEqual(match.picks({ l1: 'r2' }), ['l1|r2']);
  const dd = choiceModel({ type: 'dropdown', blanks: [{ id: 'b1', options: ['metal', 'nonmetal'], answer: 'metal' }] });
  assert.deepEqual(dd.options.map((o) => [o.label, o.correct]), [['(1) metal', true], ['(1) nonmetal', false]]);
  assert.deepEqual(dd.picks({ b1: 'nonmetal' }), ['b1|nonmetal']);
  assert.equal(choiceModel({ type: 'formula' }), null);
});

test('common wrong answers are grouped by normalised answer', () => {
  const t = { code: 'T1', questions: [{ id: 'f1', type: 'formula', text: 'Aluminium oxide', points: 1, correctAnswer: ['Al2O3'] }, { id: 'n1', type: 'numeric', text: 'Moles', points: 1, correctAnswer: 0.025, unit: 'mol' }] };
  const fAns = ['Al2O3', 'Al2O3', 'Al2O3', 'Al2O3', 'Al2O3', 'AlO', 'AlO', 'AlO', 'Al3O2', 'Al3O2'];
  const nAns = ['0.0250 mol', '0.025', '0.0250', '0.0250', '0.025', '2.50x10^-2', '0.02501', '0.5', '0.5 mol', '12'];
  const rows = fAns.map((fa, i) => ({ ...row(i, []), responses: [
    { questionId: 'f1', type: 'formula', pointsPossible: 1, pointsEarned: fa === 'Al2O3' ? 1 : 0, answered: true, givenAnswer: [fa], givenAnswerText: fa },
    { questionId: 'n1', type: 'numeric', pointsPossible: 1, pointsEarned: i < 7 ? 1 : 0, answered: true, givenAnswer: nAns[i], givenAnswerText: nAns[i] },
  ] }));
  const a = analyzeTest(t, rows);
  assert.deepEqual(a.questions[0].commonWrong, [{ answer: 'AlO', count: 3 }, { answer: 'Al3O2', count: 2 }]);
  assert.deepEqual(a.questions[1].commonWrong, [{ answer: '0.5', count: 2 }, { answer: '12', count: 1 }]);
  assert.equal(a.questions[0].distractors, null);
  assert.equal(normalizeWrongAnswer({ type: 'numeric', unit: 'mol' }, '0.0250 mol'), normalizeWrongAnswer({ type: 'numeric' }, '2.5e-2'));
  assert.equal(normalizeWrongAnswer({ type: 'short' }, '  Ionic   BOND '), 'ionic bond');
  assert.equal(normalizeWrongAnswer({ type: 'short' }, '—'), '');
});

test('time sink needs per-question time; without it the report says so', () => {
  const m = Array.from({ length: 10 }, (_, i) => [1, i < 5 ? 1 : 0, 0]);
  const timed = rowsOf(m).map((r) => ({ ...r, responses: r.responses.map((x, j) => ({ ...x, timeSeconds: j === 1 ? 40 : 10 })) }));
  const a = analyzeTest(mcqTest(3), timed);
  assert.equal(a.timeAvailable, true);
  assert.deepEqual(a.questions.map((q) => q.flags.includes('time-sink')), [false, true, false]);
  const b = analyzeTest(mcqTest(3), rowsOf(m));
  assert.equal(b.timeAvailable, false);
  assert.ok(b.questions.every((q) => !q.flags.includes('time-sink')));
});

test('submissions that do not count', () => {
  const t = mcqTest(1);
  const rows = [
    row(1, [1]), row(2, [0]),
    row(3, [1], { status: 'Extra attempt' }),
    row(4, [1], { test_code: 'OTHER' }),
    { ...row(5, [0]), responses: [resp('q1', 0, { needsGrading: true })] },
    row(6, [0], { student_email: 's1@example.org', timestamp: '2026-03-02T00:00:00Z' }), // later retake of student 1
  ];
  const used = usableRows(t, rows);
  assert.deepEqual(used.map((r) => r.submission_id).sort(), ['s2', 's6']);
});

test('CSV has one row per question with flags and option counts', () => {
  const rows = rankedRows();
  const a = analyzeTest(mcqTest(6), rows);
  const lines = toItemAnalysisCsv(a).trim().split('\r\n');
  assert.equal(lines.length, 7);
  assert.match(lines[0], /^Question,Id,Type,Text,Points,Responses,Difficulty/);
  assert.match(lines[1], /^1,q1,mcq,Question 1,1,10,80,/);
  assert.match(lines[1], /A \(key\): 8 \/ 1 \/ 3; B: 2 \/ 2 \/ 0/);
  assert.match(lines[1], /C: 0 \/ 0 \/ 0/);
});

test('credit and drop updates, and a later regrade leaves a dropped question alone', () => {
  const r1 = row(1, [0, 1]);
  const r2 = row(2, [1, 1]);
  const credit = bulkQuestionUpdates([r1, r2, row(3, [], { responses: [] })], 'q1', 'credit');
  assert.equal(credit.length, 2);
  assert.deepEqual([credit[0].scoreAchieved, credit[0].scoreTotal, credit[0].percentage], [2, 2, 100]);
  assert.equal(credit[0].responses[0].isCorrect, true);
  const drop = bulkQuestionUpdates([r1], 'q1', 'drop');
  assert.deepEqual([drop[0].scoreAchieved, drop[0].scoreTotal, drop[0].percentage], [1, 1, 100]);
  assert.equal(drop[0].responses[0].dropped, true);
  assert.equal(drop[0].responses[0].givenAnswer, 'b'); // the answer itself is kept
  const regraded = regradeRow(mcqTest(2), { responses: drop[0].responses });
  assert.equal(regraded.responses[0].pointsPossible, 0);
  assert.equal(regraded.scoreTotal, 1);
  // Inputs are not modified.
  assert.equal(r1.responses[0].pointsEarned, 0);
});

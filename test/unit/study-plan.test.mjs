import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlan, planProgress, pickPracticeQuestions, practiceMinutes, mistakesFromResults, mergeNotebook, setNote, markFixed, notebookItems,
  testNotes, reviewSheet, minutesSince, goalProgress, studyStreak, toDay, dayString, TASK_MIN,
} from '../../js/lib/study-plan.js';

const topics = [{ tag: 'a', name: 'Moles' }, { tag: 'b', name: 'Bonding' }, { tag: 'c', name: 'Gases' }];
const mastery = { a: { level: 'mastered', score: 0.95, n: 8 }, b: { level: 'developing', score: 0.3, n: 4 }, c: { level: 'developing', score: 0.55, n: 3 } };

test('toDay and dayString read calendar dates', () => {
  assert.equal(dayString(toDay('2026-12-10')), '2026-12-10');
  assert.equal(toDay('2026-12-11') - toDay('2026-12-10'), 1);
  assert.equal(toDay('nope'), null);
  assert.equal(toDay(''), null);
});

test('plan runs from today to the day before the test and ends with a practice test', () => {
  const p = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-06', minutesPerDay: 30 });
  assert.equal(p.daysLeft, 5);
  assert.equal(p.days.length, 5);
  assert.equal(p.days[0].date, '2026-12-01');
  assert.equal(p.days.at(-1).date, '2026-12-05');
  assert.equal(p.days.at(-1).kind, 'practice-test');
  assert.deepEqual(p.days.at(-1).tasks.map((t) => t.type), ['practice-test']);
  assert.ok(p.days.slice(0, -1).every((d) => d.kind === 'study'));
});

test('weakest skill comes first and a mastered skill gets review, not new practice', () => {
  const p = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-08', minutesPerDay: 30 });
  assert.equal(p.days[0].tasks[0].tag, 'b');
  assert.equal(p.days[0].tasks[0].type, 'practice');
  const firstA = p.days.flatMap((d) => d.tasks).find((t) => t.tag === 'a');
  assert.equal(firstA.type, 'review');
});

test('each day respects the minutes budget and skills are spaced', () => {
  const p = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-10', minutesPerDay: 20 });
  for (const d of p.days) assert.ok(d.minutes <= 20, `day ${d.date} has ${d.minutes}`);
  const study = p.days.filter((d) => d.kind === 'study');
  assert.ok(study.every((d) => d.tasks.length <= 2));
  assert.ok(study.every((d) => new Set(d.tasks.map((t) => t.tag)).size === d.tasks.length), 'no skill twice in a day');
  assert.ok(study.every((d) => d.tasks.every((t) => t.minutes >= TASK_MIN)));
  // all three skills appear, the weakest at least as often as the strongest
  const count = (tag) => study.flatMap((d) => d.tasks).filter((t) => t.tag === tag).length;
  assert.ok(count('a') > 0 && count('b') > 0 && count('c') > 0);
  assert.ok(count('b') >= count('a'));
});

test('a mix of practice, flashcards and review appears over a long plan', () => {
  const p = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-14', minutesPerDay: 30 });
  const types = new Set(p.days.flatMap((d) => d.tasks.map((t) => t.type)));
  for (const t of ['practice', 'flashcards', 'review', 'practice-test']) assert.ok(types.has(t), t);
});

test('test tomorrow gives one practice-test day; test today gives today only', () => {
  const tomorrow = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-02' });
  assert.equal(tomorrow.days.length, 1);
  assert.equal(tomorrow.days[0].kind, 'practice-test');
  assert.equal(tomorrow.days[0].date, '2026-12-01');
  const today = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-01' });
  assert.equal(today.days.length, 1);
  assert.equal(today.days[0].offset, 0);
});

test('a far test gets the last 14 days; a past or missing date gives no plan', () => {
  const far = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2027-02-01' });
  assert.equal(far.days.length, 14);
  assert.equal(far.startsLate, true);
  assert.equal(far.days.at(-1).date, '2027-01-31');
  assert.equal(buildPlan({ topics, mastery, today: '2026-12-05', testDate: '2026-12-01' }).reason, 'past');
  assert.equal(buildPlan({ topics, mastery, today: '2026-12-05' }).reason, 'no_date');
});

test('no topics: the plan falls back to your weakest skills; plans are deterministic', () => {
  const p = buildPlan({ topics: [], mastery: {}, today: '2026-12-01', testDate: '2026-12-04' });
  assert.equal(p.days[0].tasks[0].name, 'Your weakest skills');
  assert.deepEqual(buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-09' }), buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-09' }));
});

test('minutesPerDay is clamped and task ids are unique', () => {
  const p = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-09', minutesPerDay: 2 });
  assert.equal(p.minutesPerDay, TASK_MIN);
  const ids = p.days.flatMap((d) => d.tasks.map((t) => t.id));
  assert.equal(new Set(ids).size, ids.length);
});

test('planProgress counts ticked tasks', () => {
  const p = buildPlan({ topics, mastery, today: '2026-12-01', testDate: '2026-12-04' });
  const ids = p.days.flatMap((d) => d.tasks.map((t) => t.id));
  assert.deepEqual(planProgress(p, { [ids[0]]: 1 }), { total: ids.length, done: 1, pct: Math.round(100 / ids.length) });
  assert.equal(planProgress(p, new Set(ids)).pct, 100);
  assert.equal(planProgress(null, {}).total, 0);
});

test('practice questions: tag match, no duplicate text, weakest tag first, size limit', () => {
  const pool = [
    { id: '1', text: 'Q one', tags: ['a'] }, { id: '2', text: 'Q two', tags: ['b'] }, { id: '3', text: 'q  two', tags: ['b'] },
    { id: '4', text: 'Q four', tags: ['b'] }, { id: '5', text: 'Other', tags: ['z'] }, { id: '6', text: 'Q six', tags: ['c'] },
  ];
  const got = pickPracticeQuestions(pool, ['a', 'b', 'c'], { size: 4, mastery });
  assert.deepEqual(got.map((q) => q.id), ['2', '6', '1', '4']);
  assert.equal(pickPracticeQuestions(pool, ['zz']).length, 0);
  assert.equal(pickPracticeQuestions(pool, ['a', 'b', 'c'], { size: 2, mastery }).length, 2);
  assert.equal(practiceMinutes(10), 15);
  assert.equal(practiceMinutes(1), 5);
  assert.equal(practiceMinutes(500), 90);
});

const result = {
  test_code: 'T1', test_title: 'Test one', submitted_at: '2026-11-01T10:00:00Z',
  responses: [
    { questionId: 'q1', questionText: 'Q1 text', givenAnswerText: '5', correctAnswerText: '6', pointsPossible: 2, pointsEarned: 0 },
    { questionId: 'q2', questionText: 'Q2 text', givenAnswerText: 'x', correctAnswerText: 'x', pointsPossible: 1, pointsEarned: 1 },
    { questionId: 'q3', questionText: 'Essay', givenAnswerText: 'long', pointsPossible: 3, pointsEarned: 0, needsGrading: true },
    { questionId: 'q4', questionText: 'Q4', givenAnswerText: 'p', correctAnswerText: 'q', pointsPossible: 2, pointsEarned: 1 },
  ],
};
const T1 = { code: 'T1', title: 'Test one', questions: [{ id: 'q1', tags: ['a'] }, { id: 'q4', tags: ['b', 'c'] }] };

test('mistakes: missed and partial answers, never ungraded ones, tags from the test', () => {
  const m = mistakesFromResults([result], { T1 });
  assert.deepEqual(m.map((x) => x.key), ['T1:q1', 'T1:q4']);
  assert.deepEqual(m[1].tags, ['b', 'c']);
  assert.equal(m[0].correct, '6');
  const graded = mistakesFromResults([{ ...result, grades: { q3: 1, q1: 2 } }], { T1 });
  assert.deepEqual(graded.map((x) => x.key), ['T1:q3', 'T1:q4']);
});

test('mistakes: the correct answer is hidden when the test does not show answers', () => {
  const m = mistakesFromResults([result], { T1: { ...T1, showCorrectAnswers: false } });
  assert.equal(m[0].correct, '');
  assert.equal(m[0].given, '5');
});

test('notebook merge keeps notes and fixed marks; notebookItems filters', () => {
  let nb = mergeNotebook({}, mistakesFromResults([result], { T1 }));
  nb = setNote(nb, 'T1:q1', 'Check the units');
  nb = markFixed(nb, 'T1:q4');
  const again = mergeNotebook(nb, mistakesFromResults([result], { T1 }));
  assert.equal(again['T1:q1'].note, 'Check the units');
  assert.equal(again['T1:q4'].fixed, true);
  assert.deepEqual(notebookItems(again).map((i) => i.key), ['T1:q1']);
  assert.equal(notebookItems(again, { includeFixed: true }).length, 2);
  assert.equal(notebookItems(again, { tag: 'b', includeFixed: true }).length, 1);
  assert.equal(notebookItems(again, { code: 'OTHER' }).length, 0);
  assert.equal(setNote(again, 'missing', 'x'), again);
  assert.equal(setNote(again, 'T1:q1', 'y'.repeat(5000))['T1:q1'].note.length, 1000);
});

test('a newer wrong answer re-opens a fixed mistake', () => {
  let nb = mergeNotebook({}, [{ key: 'T:1', code: 'T', qid: '1', at: 100 }]);
  nb = markFixed(nb, 'T:1');
  nb = mergeNotebook(nb, [{ key: 'T:1', code: 'T', qid: '1', at: 200 }]);
  assert.equal(nb['T:1'].fixed, false);
});

test('review sheet has teacher notes, topics and the missed questions', () => {
  const test = { code: 'T1', title: 'Test one', announcement: 'Bring a calculator', references: [{ type: 'text', title: 'Constants', content: 'R = 8.314' }, { type: 'image', title: 'x' }] };
  assert.deepEqual(testNotes(test).map((n) => n.title), ['From your teacher', 'Constants']);
  const s = reviewSheet({ test, items: [{ key: 'k' }], topics, mastery });
  assert.equal(s.notes.length, 2);
  assert.equal(s.topics.find((t) => t.tag === 'b').score, 30);
  assert.equal(s.items.length, 1);
  assert.equal(reviewSheet({}).notes.length, 0);
});

test('weekly minutes goal and study streak', () => {
  const now = Date.parse('2026-12-10T12:00:00');
  const day = 86400000;
  const log = [{ at: now - 1000, minutes: 30 }, { at: now - day, minutes: 40 }, { at: now - 2 * day, minutes: 20 }, { at: now - 9 * day, minutes: 100 }];
  assert.equal(minutesSince(log, now), 90);
  assert.deepEqual(goalProgress(log, 120, now), { minutes: 90, goal: 120, pct: 75, met: false });
  assert.equal(goalProgress(log, 60, now).met, true);
  assert.equal(studyStreak(log, now), 3);
  assert.equal(studyStreak([{ at: now - 3 * day, minutes: 10 }], now), 0);
  assert.equal(studyStreak([{ at: now - day, minutes: 10 }], now), 1);
  assert.equal(studyStreak([], now), 0);
});

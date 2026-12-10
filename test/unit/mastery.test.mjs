// Mastery model (js/lib/mastery.js), adaptive selection (js/lib/modes/adaptive.js) and the pure parts of js/lib/mastery-api.js.
const memory = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear(),
  };
};
globalThis.localStorage = memory();
globalThis.sessionStorage = memory();
import test from 'node:test';
import assert from 'node:assert/strict';

const M = await import('../../js/lib/mastery.js');
const A = await import('../../js/lib/modes/adaptive.js');
const API = await import('../../js/lib/mastery-api.js');
const { modeById } = await import('../../js/lib/modes/index.js');

const DAY = M.DAY_MS;
const NOW = Date.parse('2026-03-20T12:00:00Z');
const ev = (tag, correct, daysAgo, extra = {}) => M.makeEvent({ tag, correct, at: NOW - daysAgo * DAY, source: 'test', ...extra });
const many = (tag, results, daysAgoStart = 0) => results.map((c, i) => ev(tag, c, daysAgoStart + results.length - i));

test('levels: none, developing, proficient, mastered by score, items and days', () => {
  assert.equal(M.masteryFromEvents([], NOW).x, undefined);
  // two right answers are not enough evidence for Proficient
  assert.equal(M.masteryFromEvents(many('a', [1, 1]), NOW).a.level, 'developing');
  // three right: Proficient
  assert.equal(M.masteryFromEvents(many('a', [1, 1, 1]), NOW).a.level, 'proficient');
  // below 0.6 stays Developing however many items
  assert.equal(M.masteryFromEvents(many('a', [1, 0, 0, 1, 0, 0]), NOW).a.level, 'developing');
  // five right over several days: Mastered
  assert.equal(M.masteryFromEvents(many('a', [1, 1, 1, 1, 1]), NOW).a.level, 'mastered');
  // five right on one day is only Proficient (needs at least two days)
  const sameDay = [1, 1, 1, 1, 1].map((c, i) => M.makeEvent({ tag: 'a', correct: c, at: NOW - i * 1000, source: 'test' }));
  assert.equal(M.masteryFromEvents(sameDay, NOW).a.level, 'proficient');
  // 0.84 does not reach Mastered
  assert.equal(M.levelFor({ score: 0.84, n: 9, days: 5 }), 'proficient');
  assert.equal(M.levelFor({ score: 0.85, n: 5, days: 2 }), 'mastered');
  assert.equal(M.levelFor({ score: 0, n: 0, days: 0 }), 'none');
});

test('score: recent work counts most (21 day half-life) and practice counts half', () => {
  const old = M.masteryFromEvents([ev('a', 0, 63), ev('a', 1, 0)], NOW).a; // the old miss is worth 1/8
  assert.ok(Math.abs(old.score - 1 / (1 + 0.125)) < 0.002, String(old.score));
  const same = M.masteryFromEvents([ev('a', 0, 21), ev('a', 1, 21)], NOW).a;
  assert.equal(same.score, 0.5);
  // a skill answered right long ago and wrong now drops
  const drop = M.masteryFromEvents([ev('a', 1, 40), ev('a', 1, 39), ev('a', 1, 38), ev('a', 0, 0)], NOW).a;
  assert.ok(drop.score < 0.5);
  // practice weighs 0.5: one test miss and one practice hit
  const mix = M.masteryFromEvents([M.makeEvent({ tag: 'a', correct: 0, at: NOW, source: 'test' }), M.makeEvent({ tag: 'a', correct: 1, at: NOW, source: 'practice' })], NOW).a;
  assert.ok(Math.abs(mix.score - 1 / 3) < 0.002);
  assert.equal(M.SOURCE_WEIGHT.game, 0.5);
  assert.equal(M.HALF_LIFE_DAYS, 21);
});

test('makeEvent cleans its input', () => {
  assert.equal(M.makeEvent({ correct: 1 }), null);
  const e = M.makeEvent({ tag: 't', correct: 7, at: '2026-03-01T00:00:00Z', source: 'nope' });
  assert.equal(e.correct, 1);
  assert.equal(e.source, 'practice');
  assert.equal(e.weight, 0.5);
  assert.equal(e.at, Date.parse('2026-03-01T00:00:00Z'));
});

test('spaced repetition: 1, 3, 7 then 21 days after each successful review', () => {
  assert.deepEqual(M.REVIEW_DAYS, [1, 3, 7, 21]);
  const base = many('a', [1, 1, 1, 1, 1], 10);
  let m = M.masteryFromEvents(base, NOW).a;
  assert.equal(m.level, 'mastered');
  assert.equal(m.reviews, 0);
  assert.equal(M.nextReview(m), m.last + 1 * DAY);
  assert.ok(M.isDue(m, NOW));
  const review = (daysAgo, c = 1) => ev('a', c, daysAgo, { review: true, source: 'practice' });
  m = M.masteryFromEvents([...base, review(8)], NOW).a;
  assert.equal(m.reviews, 1);
  assert.equal(M.nextReview(m), m.last + 3 * DAY);
  m = M.masteryFromEvents([...base, review(8), review(5)], NOW).a;
  assert.equal(M.nextReview(m), m.last + 7 * DAY);
  m = M.masteryFromEvents([...base, review(8), review(5), review(2)], NOW).a;
  assert.equal(m.reviews, 3);
  assert.equal(M.nextReview(m), m.last + 21 * DAY);
  assert.equal(M.isDue(m, NOW), false);
  m = M.masteryFromEvents([...base, review(8), review(5), review(2), review(1)], NOW).a;
  assert.equal(M.nextReview(m), m.last + 21 * DAY); // stays at 21
  // a failed review day starts the run again
  m = M.masteryFromEvents([...base, review(8), review(5, 0)], NOW).a;
  assert.equal(m.reviews, 0);
  // Developing skills are always due; skills with no evidence have no date
  const dev = M.masteryFromEvents(many('b', [0, 0]), NOW).b;
  assert.equal(M.nextReview(dev), dev.last);
  assert.equal(M.nextReview({ level: 'none' }), null);
  assert.equal(M.nextReview(null), null);
});

const test1 = { code: 'T1', questions: [
  { id: 'q1', tags: ['ionic'] }, { id: 'q2', tags: ['ionic', 'naming'] }, { id: 'q3', tags: [] }, { id: 'q4' },
] };

test('masteryFromResults: per-question points by tag, graded answers only', () => {
  const result = (at, rows, grades) => ({ test_code: 'T1', submitted_at: at, responses: rows, ...(grades ? { grades } : {}) });
  const row = (id, earned, possible = 1, extra = {}) => ({ questionId: id, pointsEarned: earned, pointsPossible: possible, ...extra });
  const rs = [
    result('2026-03-19T10:00:00Z', [row('q1', 0), row('q2', 0), row('q3', 1), row('q4', 1)]),
    result('2026-03-20T10:00:00Z', [row('q1', 1), row('q2', 0.5, 1), row('q3', 0)]),
  ];
  const m = M.masteryFromResults(rs, { T1: test1 }, { ionic: { name: 'Ionic formulas' } }, NOW);
  assert.deepEqual(Object.keys(m).sort(), ['ionic', 'naming']);
  assert.equal(m.ionic.n, 4);
  assert.equal(m.naming.n, 2);
  assert.equal(m.ionic.name, 'Ionic formulas');
  assert.equal(m.naming.name, undefined);
  assert.equal(m.ionic.level, 'developing');
  assert.ok(m.ionic.score > 0.25 && m.ionic.score < 0.5);
  assert.ok(m.ionic.due != null);
  // teacher-graded answer with no grade yet is left out; a grade counts
  const manual = [result('2026-03-20T10:00:00Z', [row('q1', 0, 1, { needsGrading: true })])];
  assert.deepEqual(M.masteryFromResults(manual, { T1: test1 }, {}, NOW), {});
  const graded = [{ ...manual[0], grades: { q1: 1 } }];
  assert.equal(M.masteryFromResults(graded, { T1: test1 }, {}, NOW).ionic.score, 1);
  // tests can be a list or a Map; an unknown test adds nothing
  assert.equal(M.masteryFromResults(rs, [test1], {}, NOW).ionic.n, 4);
  assert.equal(M.masteryFromResults(rs, new Map([['T1', test1]]), {}, NOW).ionic.n, 4);
  assert.deepEqual(M.masteryFromResults(rs, {}, {}, NOW), {});
});

test('helpers: work on next, level change, stuck skills, streak, question history', () => {
  const events = [...many('a', [0, 0, 1], 30), ...many('b', [1, 1, 1, 1, 1], 9), ...[0.2, 0.1, 0].map((d) => ev('c', 1, d))];
  const m = M.masteryFromEvents(events, NOW);
  const next = M.workOnNext(m, NOW).map((e) => e.tag);
  assert.deepEqual(next, ['a', 'b']); // a is Developing, b is Mastered and due; c is Proficient and not due yet
  assert.equal(M.levelChange({ level: 'developing' }, { level: 'proficient' }), 'up');
  assert.equal(M.levelChange(undefined, { level: 'developing' }), 'up');
  assert.equal(M.levelChange({ level: 'mastered' }, { level: 'proficient' }), 'down');
  assert.equal(M.levelChange({ level: 'mastered' }, { level: 'mastered' }), 'same');
  assert.deepEqual(M.stuckSkills(m, NOW, 14), ['a']);
  assert.deepEqual(M.stuckSkills(m, NOW, 60), []);
  const days = [0, 1, 2, 4].map((d) => ev('x', 1, d));
  assert.equal(M.practiceStreak(days, NOW), 3);
  assert.equal(M.practiceStreak([ev('x', 1, 1), ev('x', 1, 2)], NOW), 2); // yesterday still counts
  assert.equal(M.practiceStreak([ev('x', 1, 3)], NOW), 0);
  const h = M.questionHistory([ev('a', 1, 1, { q: 'T:1' }), ev('a', 0, 1, { q: 'T:1' }), ev('a', 1, 1, { q: 'T:2' })]);
  assert.deepEqual(h['T:1'], { n: 2, correct: 1, pct: 0.5 });
});

/* ------------------------------------------------------------------ adaptive */

const mcq = (id, tags, points = 1, extra = {}) => ({ id, type: 'mcq', text: id, points, tags, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correctAnswer: 'a', ...extra });

test('adaptive mode is registered, auto-graded only and needs correctness shown', () => {
  const m = modeById('adaptive');
  assert.ok(m && m.title === 'Adaptive practice');
  const qs = [mcq('a', ['t']), mcq('b', ['t']), mcq('c', ['t'])];
  assert.deepEqual(m.available({ questions: qs }), { ok: true });
  assert.equal(m.available({ questions: qs.slice(0, 2) }).ok, false);
  assert.equal(m.available({ questions: qs, showCorrectAnswers: false }).ok, false);
  assert.deepEqual(m.scoring({}, [{ points: 100, outcome: 'correct' }, { points: 0, outcome: 'wrong' }]), { score: 100, detail: { correct: 1, resolved: 2 } });
});

test('selectNext picks the weakest skill, never a teacher-graded question, and runs dry', () => {
  const mastery = M.masteryFromEvents([...many('strong', [1, 1, 1, 1, 1], 0), ...many('weak', [0, 0, 1], 0)], NOW);
  const pool = [mcq('s1', ['strong']), mcq('w1', ['weak']), { id: 'open1', type: 'open', text: 'x', tags: ['weak'], points: 1 }, mcq('u1', ['new'])];
  const first = A.selectNext({ pool, asked: new Set(), mastery, now: NOW });
  assert.equal(first.id, 'w1');
  const second = A.selectNext({ pool, asked: new Set(['w1']), mastery, now: NOW });
  assert.equal(second.id, 'u1'); // unknown skill before a skill that is not due
  const last = A.selectNext({ pool, asked: new Set(['w1', 'u1']), mastery, now: NOW });
  assert.equal(last.id, 's1');
  assert.equal(A.selectNext({ pool, asked: new Set(['w1', 'u1', 's1']), mastery, now: NOW }), null);
});

test('selectNext aims at the tier difficulty and a focus tag sticks, except for a due review every fourth pick', () => {
  const mastery = M.masteryFromEvents([...many('focus', [0, 0], 0), ...many('old', [1, 1, 1, 1, 1], 12)], NOW);
  const pool = [mcq('easy', ['focus'], 1), mcq('hard', ['focus'], 5), mcq('f3', ['focus'], 3), mcq('rev', ['old'], 1)];
  assert.equal(A.selectNext({ pool, asked: new Set(), mastery, now: NOW, tier: 0, focus: 'focus' }).id, 'easy');
  assert.equal(A.selectNext({ pool, asked: new Set(), mastery, now: NOW, tier: 2, focus: 'focus' }).id, 'hard');
  assert.equal(A.selectNext({ pool, asked: new Set(), mastery, now: NOW, tier: 1, focus: 'focus' }).id, 'f3');
  const rev = A.selectNext({ pool, asked: new Set(), mastery, now: NOW, tier: 0, focus: 'focus', position: 3 });
  assert.deepEqual(rev, { id: 'rev', review: true });
  assert.equal(A.selectNext({ pool, asked: new Set(), mastery, now: NOW, tier: 0, focus: 'focus', position: 2 }).review, false);
});

test('difficulty comes from the history, else from points', () => {
  assert.equal(A.difficultyOf({ points: 1 }), 0);
  assert.equal(A.difficultyOf({ points: 5 }), 1);
  assert.equal(A.difficultyOf({ points: 1 }, { n: 4, pct: 0.25 }), 0.75);
  assert.equal(A.difficultyOf({ points: 5 }, { n: 1, pct: 1 }), 1); // one answer is not a history
});

test('three right in a row step the difficulty up; a wrong answer steps it down', () => {
  let s = { streak: 0, tier: 0 };
  s = A.nextState(s, true); s = A.nextState(s, true);
  assert.deepEqual(s, { streak: 2, tier: 0 });
  s = A.nextState(s, true);
  assert.deepEqual(s, { streak: 0, tier: 1 });
  for (let i = 0; i < 9; i++) s = A.nextState(s, true);
  assert.equal(s.tier, 2); // capped
  s = A.nextState(s, false);
  assert.deepEqual(s, { streak: 0, tier: 1 });
  assert.deepEqual(A.nextState({ streak: 0, tier: 0 }, false), { streak: 0, tier: 0 });
});

test('buildPool: focus skill first plus a few due reviews; weakest skills without a focus', () => {
  const mastery = M.masteryFromEvents([...many('focus', [0, 0], 0), ...many('old', [1, 1, 1, 1, 1], 12), ...[0.2, 0.1, 0].map((d) => ev('fine', 1, d))], NOW);
  const qs = [mcq('f1', ['focus']), mcq('f2', ['focus']), mcq('o1', ['old']), mcq('x1', ['fine']), mcq('n1', []), { id: 'm', type: 'short', text: 'm', tags: ['focus'], points: 1 }];
  assert.deepEqual(A.buildPool(qs, mastery, { tag: 'focus', now: NOW }).map((q) => q.id), ['f1', 'f2', 'o1']);
  const all = A.buildPool(qs, mastery, { now: NOW }).map((q) => q.id);
  assert.deepEqual(all.slice(0, 2), ['f1', 'f2']);
  assert.ok(!all.includes('n1') && !all.includes('m'));
});

/* ------------------------------------------------------------------ teacher side */

const resp = (id, earned, ok, extra = {}) => ({ questionId: id, questionText: `Question ${id}`, pointsPossible: 1, pointsEarned: earned, isCorrect: ok, needsGrading: false, givenAnswerText: ok ? 'right' : 'wrong', correctAnswerText: 'right', ...extra });
const row = (email, name, at, rs) => ({ student_email: email, student_name: name, test_code: 'T1', timestamp: at, status: 'auto', responses: rs, grades: null });

test('classHeatmap: students by skills, skills sorted by who is struggling', () => {
  const rows = [
    row('a@x.org', 'Ada', '2026-03-19T10:00:00Z', [resp('q1', 0, false), resp('q2', 0, false)]),
    row('a@x.org', 'Ada', '2026-03-20T10:00:00Z', [resp('q1', 1, true), resp('q2', 0, false)]),
    row('b@x.org', 'Bob', '2026-03-20T10:00:00Z', [resp('q1', 1, true), resp('q2', 1, true)]),
    row('c@x.org', 'Cy', '2026-03-20T10:00:00Z', [resp('q1', 0, false)]),
  ];
  const data = API.classHeatmap(rows, (c) => (c === 'T1' ? test1 : null), [{ email: 'a@x.org', name: '' }, { email: 'b@x.org', name: '' }], NOW);
  assert.deepEqual(data.students.map((s) => s.name), ['Ada', 'Bob']); // Cy is not in the class
  assert.equal(data.students[0].cells.ionic.n, 4); // q1 and q2 both carry it, in two submissions
  assert.equal(data.students[0].cells.naming.n, 2);
  assert.equal(data.skills[0].tag, 'ionic');
  const all = API.classHeatmap(rows, (c) => (c === 'T1' ? test1 : null), [], NOW);
  assert.equal(all.students.length, 3);
  // extra attempts do not count
  const extra = API.classHeatmap([{ ...rows[0], status: 'extra' }], () => test1, [], NOW);
  assert.equal(extra.students.length, 0);
});

test('wrongAnswers: newest first, only the chosen students and the tag', () => {
  const rows = [
    row('a@x.org', 'Ada', '2026-03-19T10:00:00Z', [resp('q1', 0, false), resp('q3', 0, false)]),
    row('a@x.org', 'Ada', '2026-03-20T10:00:00Z', [resp('q2', 0, false)]),
    row('b@x.org', 'Bob', '2026-03-21T10:00:00Z', [resp('q1', 0, false)]),
  ];
  const t = (c) => (c === 'T1' ? test1 : null);
  const list = API.wrongAnswers(rows, t, 'ionic', ['a@x.org']);
  assert.deepEqual(list.map((w) => w.text), ['Question q2', 'Question q1']);
  assert.equal(list[0].given, 'wrong');
  assert.equal(API.wrongAnswers(rows, t, 'ionic', ['a@x.org', 'b@x.org']).length, 3);
  assert.equal(API.wrongAnswers(rows, t, 'naming', ['a@x.org']).length, 1);
  assert.equal(API.wrongAnswers(rows, t, 'none', []).length, 0);
});

test('practiceQuestions: tagged, auto-graded, no duplicates, renumbered', () => {
  const src = [mcq('x', ['t'], 1, { text: 'Same text' }), mcq('y', ['t'], 1, { text: 'same  text' }), mcq('z', ['other']), { id: 'm', type: 'short', text: 'manual', tags: ['t'], points: 1 }, mcq('w', ['t'], 1, { text: 'Other', section: 's1' })];
  const out = API.practiceQuestions('t', src);
  assert.deepEqual(out.map((q) => q.id), ['p1', 'p2']);
  assert.equal(out[1].section, undefined);
  assert.equal(API.practiceQuestions('t', src, 1).length, 1);
  const t = API.practiceTest('t', 'Ionic formulas', out, 1700000000000);
  assert.match(t.code, /^PR[0-9A-Z]{7}$/);
  assert.equal(t.title, 'Practice: Ionic formulas');
  assert.equal(t.gameMode, true);
});

test('originKey and the evidence store', () => {
  assert.equal(API.originKey('T1', 'q1'), 'T1:q1');
  assert.equal(API.originKey('ADAPTIVE-X', 'T2~q9'), 'T2:q9');
  assert.equal(API.isAdaptiveCode('adaptive-abc'), true);
  assert.equal(API.isAdaptiveCode('T1'), false);
  const email = 'Stu@Example.org';
  assert.equal(API.recordPractice(email, [{ tag: 'a', correct: 1, key: 'p:T1:q1:a' }, { tag: '', correct: 1 }], { at: NOW }), 1);
  API.recordPractice(email, [{ tag: 'a', correct: 0, key: 'p:T1:q1:a' }], { at: NOW + 1 }); // same key replaces
  API.recordPractice(email, [{ tag: 'a', correct: 1 }], { at: NOW + 2 });
  const snap = API.studentSnapshot('stu@example.org', NOW + 3);
  assert.equal(snap.events.length, 2);
  assert.equal(snap.mastery.a.n, 2);
  assert.equal(snap.mastery.a.level, 'developing');
  assert.equal(API.skillName('a', {}), 'Unknown tag');
  assert.equal(API.skillName('a', { a: { name: 'Ionic' } }), 'Ionic');
});

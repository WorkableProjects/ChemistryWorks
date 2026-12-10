// Live session model (js/lib/live-session.js): codes, polling pace, answer chart, scores, student records.
const memory = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear(),
  };
};
globalThis.localStorage = memory();
globalThis.sessionStorage = memory();
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeJoinCode, isJoinCode, spacedCode, joinUrl, pollDelay, POLL_MS, SLOW_POLL_MS, MAX_BACKOFF_MS, liveErrorText,
  sessionQuestion, isGradable, gradeLive, distribution, playerScores, teamScores, teamCounts, sessionSummary, teamName,
  recordLiveResult, readLiveRecord, recordTotals,
} from '../../js/lib/live-session.js';
import { studentSnapshot } from '../../js/lib/mastery-api.js';

beforeEach(() => globalThis.localStorage.clear());

const MCQ = { id: 'q1', type: 'mcq', text: 'Pick', points: 1, options: [{ id: 'a', text: 'Neutron' }, { id: 'b', text: 'Proton' }, { id: 'c', text: 'Electron' }], correctAnswer: 'b', tags: ['atoms'] };
const FORM = { id: 'q2', type: 'formula', text: 'Aluminum oxide', points: 2, correctAnswer: 'Al2O3', caseSensitive: true };
const TF = { id: 'q3', type: 'truefalse', text: 'Yes?', points: 1, correctAnswer: true };
const MULTI = { id: 'q4', type: 'multi', text: 'Noble', points: 2, options: [{ id: 'a', text: 'He' }, { id: 'b', text: 'N' }, { id: 'c', text: 'Ar' }], correctAnswer: ['a', 'c'] };

test('join codes: letters only, upper case, five at most', () => {
  assert.equal(normalizeJoinCode(' ab-cd1e fg'), 'ABCDE');
  assert.equal(normalizeJoinCode(null), '');
  assert.equal(isJoinCode('abcde'), true);
  assert.equal(isJoinCode('abcd'), false);
  assert.equal(spacedCode('ABCDE'), 'A B C D E');
  assert.match(joinUrl('abcde', 'https://x.org/app/?admin=true#top'), /^https:\/\/x\.org\/app\/\?view=join&code=ABCDE$/);
});

test('poll pace: 2 s jittered, 5 s idle or hidden, backoff after failures', () => {
  const mid = () => 0.5;
  assert.equal(pollDelay({ random: mid }), POLL_MS);
  assert.equal(pollDelay({ idle: true, random: mid }), SLOW_POLL_MS);
  assert.equal(pollDelay({ hidden: true, random: mid }), SLOW_POLL_MS);
  assert.equal(pollDelay({ random: () => 0 }), Math.round(POLL_MS * 0.8));
  assert.equal(pollDelay({ random: () => 1 }), Math.round(POLL_MS * 1.2));
  assert.ok(pollDelay({ failures: 1, random: mid }) > POLL_MS);
  assert.ok(pollDelay({ failures: 2, random: mid }) > pollDelay({ failures: 1, random: mid }));
  assert.equal(pollDelay({ failures: 50, random: mid }), MAX_BACKOFF_MS);
});

test('error text is plain and known codes are mapped', () => {
  assert.match(liveErrorText('not_found'), /code/i);
  assert.match(liveErrorText('weird'), /weird/);
  assert.doesNotMatch(liveErrorText('locked'), /!/);
});

test('sessionQuestion drops builder-only fields and carries tag names', () => {
  const q = sessionQuestion({ ...MCQ, section: 's1' }, { atoms: { name: 'Atoms', color: 'blue' } });
  assert.equal(q.section, undefined);
  assert.deepEqual(q.tagNames, { atoms: { name: 'Atoms', color: 'blue' } });
  assert.equal(sessionQuestion(MCQ).tagNames, undefined);
  assert.equal(MCQ.section, undefined); // the original is untouched
  assert.equal(isGradable(MCQ), true);
  assert.equal(isGradable({ id: 'o', type: 'open', text: 'Explain' }), false);
});

test('gradeLive: full, partial and blank', () => {
  assert.deepEqual([gradeLive(MCQ, 'b').correct, gradeLive(MCQ, 'a').correct, gradeLive(MCQ, undefined).answered], [true, false, false]);
  const partial = gradeLive({ ...MULTI, partialCredit: true }, ['a']);
  assert.equal(partial.correct, false);
  assert.ok(partial.fraction > 0 && partial.fraction < 1);
});

test('distribution of a choice question lists every option, even with no votes', () => {
  const d = distribution(MCQ, [{ answer: 'b' }, { answer: 'b' }, { answer: 'a' }], 4);
  assert.deepEqual(d.buckets.map((b) => [b.label, b.count, b.correct]), [['Neutron', 1, false], ['Proton', 2, true], ['Electron', 0, false]]);
  assert.equal(d.answered, 3);
  assert.equal(d.unanswered, 1);
  assert.equal(d.correctCount, 2);
  assert.ok(Math.abs(d.correctShare - 2 / 3) < 1e-9);
  assert.deepEqual(d.common.map((b) => b.label), ['Neutron']);
  assert.equal(d.answerText, 'Proton');
});

test('distribution groups formula answers by normalised text and ranks common wrong answers', () => {
  const answers = ['Al2O3', 'AlO', 'Al3O2', 'AlO', 'AlO ', 'Al2O3'].map((a) => ({ answer: a }));
  const d = distribution(FORM, answers, 6);
  assert.deepEqual(d.buckets.map((b) => [b.label, b.count]), [['AlO', 3], ['Al2O3', 2], ['Al3O2', 1]].map(([l, c]) => [l, c]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  assert.deepEqual(d.common.map((b) => [b.label, b.count]), [['AlO', 3], ['Al3O2', 1]]);
  assert.equal(d.buckets.find((b) => b.label === 'Al2O3').correct, true);
  assert.equal(d.correctCount, 2);
});

test('distribution of true/false and multi-select', () => {
  const tf = distribution(TF, [{ answer: true }, { answer: false }, { answer: true }]);
  assert.deepEqual(tf.buckets.map((b) => [b.label, b.count]), [['True', 2], ['False', 1]]);
  const mu = distribution(MULTI, [{ answer: ['c', 'a'] }, { answer: ['a', 'c'] }, { answer: ['a'] }]);
  const full = mu.buckets.find((b) => b.correct);
  assert.equal(full.count, 2);
  assert.equal(mu.correctCount, 2);
});

test('distribution ignores empty answers and handles no answers', () => {
  const d = distribution(MCQ, [{ answer: null }, {}], 3);
  assert.equal(d.answered, 0);
  assert.equal(d.correctShare, 0);
  assert.equal(d.unanswered, 3);
  assert.equal(distribution(FORM, [], 0).buckets.length, 0);
});

const JOINED = [{ email: 'a@x.org', name: 'Ada', team: 0 }, { email: 'b@x.org', name: 'Ben', team: 1 }, { email: 'c@x.org', name: 'Cy', team: 0 }];
const BY = {
  0: [{ email: 'a@x.org', answer: 'b' }, { email: 'b@x.org', answer: 'b' }, { email: 'c@x.org', answer: 'a' }],
  1: [{ email: 'a@x.org', answer: 'Al2O3' }, { email: 'b@x.org', answer: 'AlO' }],
};

test('player scores add graded points, best first, and only count questions up to the revealed one', () => {
  const all = playerScores([MCQ, FORM], BY, JOINED);
  assert.deepEqual(all.map((p) => [p.name, p.points, p.correct]), [['Ada', 3, 2], ['Ben', 1, 1], ['Cy', 0, 0]]);
  const first = playerScores([MCQ, FORM], BY, JOINED, { upTo: 0 });
  assert.deepEqual(first.map((p) => [p.name, p.points]), [['Ada', 1], ['Ben', 1], ['Cy', 0]]);
});

test('players who answered without joining the roster still count', () => {
  const p = playerScores([MCQ], { 0: [{ email: 'z@x.org', name: 'Zed', answer: 'b' }] }, []);
  assert.deepEqual(p.map((x) => [x.name, x.points]), [['Zed', 1]]);
});

test('team scores use the average per member, with totals', () => {
  const players = playerScores([MCQ, FORM], BY, JOINED);
  const t = teamScores(players, 2);
  assert.deepEqual(t.map((x) => [x.name, x.average, x.points, x.members]), [['Team 1', 1.5, 3, 2], ['Team 2', 1, 1, 1]]);
  assert.deepEqual(teamCounts(JOINED, 3), [2, 1, 0]);
  assert.equal(teamName(2), 'Team 3');
  assert.equal(teamName(-1), '');
  assert.equal(teamScores([], 2).every((x) => x.average === 0), true);
});

test('session summary finds the toughest question', () => {
  const s = sessionSummary([MCQ, FORM], BY, JOINED);
  assert.equal(s.students, 3);
  assert.equal(s.rows[0].answered, 3);
  assert.equal(s.hardest.id, 'q2'); // 1 of 2 correct vs 2 of 3 correct
  assert.ok(s.averageCorrect > 0 && s.averageCorrect < 1);
  assert.equal(sessionSummary([MCQ], {}, []).hardest, null);
});

test('student records: practice stays local, a check for understanding becomes skill evidence once', () => {
  const email = 'ada@x.org';
  const base = { email, sessionId: 'live-1', index: 0, question: { ...MCQ, tagNames: { atoms: { name: 'Atoms', color: 'blue' } } }, answer: 'b', at: Date.UTC(2026, 10, 1) };
  recordLiveResult({ ...base, mode: 'practice' });
  assert.equal(studentSnapshot(email).events.length, 0);
  assert.equal(readLiveRecord(email, 'live-1')[0].correct, true);

  recordLiveResult({ ...base, mode: 'cfu' });
  recordLiveResult({ ...base, mode: 'cfu' }); // a reload grades it again: still one event
  const snap = studentSnapshot(email, Date.UTC(2026, 10, 2));
  assert.equal(snap.events.length, 1);
  assert.equal(snap.events[0].tag, 'atoms');
  assert.equal(snap.events[0].correct, 1);
  assert.equal(snap.names.atoms.name, 'Atoms');

  recordLiveResult({ email, sessionId: 'live-1', mode: 'cfu', index: 1, question: FORM, answer: 'AlO' });
  const totals = recordTotals(readLiveRecord(email, 'live-1'));
  assert.deepEqual([totals.questions, totals.correct, totals.points, totals.possible], [2, 1, 1, 3]);
});

test('a wrong or blank check-for-understanding answer is recorded as evidence of 0, a blank one is not', () => {
  const email = 'ben@x.org';
  recordLiveResult({ email, sessionId: 's', mode: 'cfu', index: 0, question: MCQ, answer: 'a' });
  recordLiveResult({ email, sessionId: 's', mode: 'cfu', index: 1, question: { ...MCQ, id: 'q9' }, answer: undefined });
  const ev = studentSnapshot(email).events;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].correct, 0);
});

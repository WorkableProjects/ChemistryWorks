// Student home rules (js/lib/today.js): the Today strip, extra credit, practice suggestion, topic insights (#110 8.1 to 8.4).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildToday, buildTodayFull, ecSummary, practiceSuggestion, topicsFromEvents, insightsFrom, insightScore, insightItemsFromEvents, shownPercent,
  NOT_ENOUGH, TODAY_LIMIT,
} from '../../js/lib/today.js';
import { ecResult } from '../../js/lib/sis/ec.js';

const at = (y, mo, d, hh = 0, mm = 0) => new Date(y, mo - 1, d, hh, mm).getTime(); // local time, like the app
const NOW = at(2026, 12, 12, 9, 0); // Saturday 12 Dec 2026, 9:00
const asg = (id, dueAt, extra = {}) => ({ id, title: `Work ${id}`, testCode: `T${id}`, dueAt, status: 'open', ...extra });
const session = (id, start, extra = {}) => ({ id, start, end: start + 3600000, status: 'booked', title: 'Peer tutoring', ...extra });

/* ------------------------------------------------------------------ Today strip */

test('Today: overdue, due today, tutoring today, due tomorrow, extra credit, in that order', () => {
  const items = buildToday({
    now: NOW,
    upNext: [asg('tom', at(2026, 12, 13, 8)), asg('late', at(2026, 12, 11, 15)), asg('now', at(2026, 12, 12, 15))],
    tutoring: [session('s1', at(2026, 12, 12, 14))],
    ec: { notTurnedIn: [{ itemId: 'ec1', title: 'Bonus lab' }] },
    limit: 10,
  });
  assert.deepEqual(items.map((i) => [i.kind, i.id]), [['overdue', 'late'], ['due', 'now'], ['tutoring', 's1'], ['due', 'tom'], ['ec', 'ec1']]);
});

test('Today: inside a group the earliest time comes first, then the title', () => {
  const items = buildToday({ now: NOW, upNext: [asg('b', at(2026, 12, 12, 16), { title: 'Beta' }), asg('a', at(2026, 12, 12, 16), { title: 'Alpha' }), asg('c', at(2026, 12, 12, 10), { title: 'Zed' })] });
  assert.deepEqual(items.map((i) => i.id), ['c', 'a', 'b']);
});

test('Today: an assignment appears once, even listed twice or also as an extra-credit item', () => {
  const dup = asg('x', at(2026, 12, 12, 15));
  const items = buildToday({ now: NOW, upNext: [dup, { ...dup }], ec: { notTurnedIn: [{ itemId: 'x', title: 'Same work' }, { itemId: 'y', title: 'Other' }] }, limit: 10 });
  assert.deepEqual(items.map((i) => `${i.kind}:${i.id}`), ['due:x', 'ec:y']);
});

test('Today: at most 4 by default, with the number that did not fit', () => {
  const upNext = Array.from({ length: 7 }, (_, i) => asg(`a${i}`, at(2026, 12, 12, 10 + i)));
  const full = buildTodayFull({ now: NOW, upNext });
  assert.equal(TODAY_LIMIT, 4);
  assert.equal(full.items.length, 4);
  assert.equal(full.more, 3);
  assert.equal(full.total, 7);
  assert.deepEqual(full.items.map((i) => i.id), ['a0', 'a1', 'a2', 'a3']); // the earliest ones stay
  assert.equal(buildTodayFull({ now: NOW, upNext, limit: 2 }).more, 5);
});

test('Today: done, not-yet-open and undated work is left out; closed sessions and other days too', () => {
  const items = buildToday({
    now: NOW, limit: 10,
    upNext: [asg('done', at(2026, 12, 12, 15), { status: 'turned_in' }), asg('graded', at(2026, 12, 11, 15), { status: 'graded' }), asg('later', at(2026, 12, 20, 15)),
      asg('closed', at(2026, 12, 12, 15), { opensAt: at(2026, 12, 14) }), asg('nodue', ''), asg('keep', at(2026, 12, 12, 15))],
    tutoring: [session('tomorrow', at(2026, 12, 13, 10)), session('cancelled', at(2026, 12, 12, 14), { status: 'cancelled' }), session('over', at(2026, 12, 12, 7)), session('ok', at(2026, 12, 12, 13))],
  });
  assert.deepEqual(items.map((i) => i.id), ['keep', 'ok']);
});

test('Today: a late assignment already handed in is done; one not handed in stays overdue', () => {
  const items = buildToday({ now: NOW, upNext: [asg('l1', at(2026, 12, 10, 9), { status: 'late', submittedAt: at(2026, 12, 11) }), asg('l2', at(2026, 12, 10, 9), { status: 'missing' })] });
  assert.deepEqual(items.map((i) => [i.id, i.kind]), [['l2', 'overdue']]);
});

test('Today: an extension (effectiveDueAt) moves the item', () => {
  const items = buildToday({ now: NOW, upNext: [asg('e', at(2026, 12, 11, 9), { effectiveDueAt: at(2026, 12, 12, 17) })] });
  assert.equal(items[0].kind, 'due');
});

test('Today: every item says where it goes', () => {
  const [due, tut, ec] = buildToday({ now: NOW, limit: 10, upNext: [asg('1', at(2026, 12, 12, 15), { testCode: 'chem 101' })], tutoring: [session('s', at(2026, 12, 12, 16))], ec: { notTurnedIn: [{ itemId: 'e', title: 'Bonus' }] } });
  assert.deepEqual([due.href, due.view, due.params], ['?code=CHEM%20101', 'test', { code: 'CHEM 101' }]);
  assert.deepEqual([tut.href, tut.view, tut.params], ['?view=sis&tab=tutoring', 'sisstudent', { tab: 'tutoring' }]);
  assert.deepEqual([ec.href, ec.view, ec.params], ['?view=sis&tab=profile', 'sisstudent', { tab: 'profile' }]);
  for (const i of [due, tut, ec]) assert.ok(i.when && i.title);
});

test('Today: stale data stays and is marked, per source or for everything', () => {
  const args = { now: NOW, limit: 10, upNext: [asg('a', at(2026, 12, 12, 15))], tutoring: [session('s', at(2026, 12, 12, 16))], ec: { notTurnedIn: [{ itemId: 'e', title: 'Bonus' }] } };
  assert.deepEqual(buildToday(args).map((i) => i.stale), [false, false, false]);
  assert.deepEqual(buildToday({ ...args, stale: true }).map((i) => i.stale), [true, true, true]);
  assert.deepEqual(buildToday({ ...args, stale: { tutoring: true, ec: true } }).map((i) => [i.kind, i.stale]), [['due', false], ['tutoring', true], ['ec', true]]);
});

test('Today: nothing in, nothing out; bad input does not throw', () => {
  assert.deepEqual(buildToday({ now: NOW }), []);
  assert.deepEqual(buildToday(), []);
  assert.deepEqual(buildToday({ now: NOW, upNext: [null, {}, { id: 1 }], tutoring: [null, {}], ec: { notTurnedIn: [null, {}] } }), []);
});

/* ------------------------------------------------------------------ extra credit */

test('extra credit: rounds to the nearest 0.5 (halves up) at the boundaries', () => {
  const v = (unrounded) => ecSummary({ enabled: true, max: 2, unrounded }).value;
  assert.equal(v(1.24), 1);
  assert.equal(v(1.25), 1.5);
  assert.equal(v(1.74), 1.5);
  assert.equal(v(1.75), 2);
  assert.equal(v(0.24), 0);
  assert.equal(v(0.25), 0.5);
  assert.equal(v(0.75), 1);
});

test('extra credit: capped at the class maximum (2 by default)', () => {
  assert.equal(ecSummary({ enabled: true, unrounded: 2.4 }).value, 2);
  assert.equal(ecSummary({ enabled: true, unrounded: 2.4 }).display, '2.00%');
  assert.equal(ecSummary({ enabled: true, max: 1, unrounded: 1.9 }).value, 1);
  assert.equal(ecSummary({ enabled: true, max: 5, unrounded: 3.3 }).value, 3.5);
});

test('extra credit: shows the rounded value with a percent sign', () => {
  assert.equal(ecSummary({ enabled: true, unrounded: 1.25 }).display, '1.50%');
  assert.equal(ecSummary({ enabled: true, unrounded: 0 }).display, '0.00%');
});

test('extra credit: assignments not turned in are listed and count as 0 in the number', () => {
  // Real engine: three EC assignments, one scored in full, one never handed in, one marked missing.
  const items = [
    { id: 'e1', title: 'EC one', pointsPossible: 10, source: 'cw', dueAt: '2026-11-01' },
    { id: 'e2', title: 'EC two', pointsPossible: 10, source: 'cw', dueAt: '2026-11-08' },
    { id: 'e3', title: 'EC three', pointsPossible: 10, source: 'cw', dueAt: '2026-11-15' },
  ];
  const rows = { e1: { status: 'scored', points: 10, questionCount: 5, answered: 5 }, e3: { status: 'missing' } };
  const r = ecResult({ enabled: true, version: 2, max: 2 }, items, (id) => rows[id], {}, '2026-12-12');
  const s = ecSummary(JSON.parse(JSON.stringify({ ...r, exact: undefined })));
  assert.deepEqual(s.notTurnedIn.map((i) => [i.itemId, i.status]), [['e2', 'notTurnedIn'], ['e3', 'missing']]);
  assert.equal(s.missingCount, 2);
  // 1 of 3 turned in: the other two weigh in as 0 participation, so the points are below the maximum.
  assert.ok(s.value < 2 && s.value >= 0, `value ${s.value}`);
  assert.equal(s.value, r.ec);
  // Turning them all in raises it; the missing ones were not ignored.
  const all = ecResult({ enabled: true, version: 2, max: 2 }, items, () => ({ status: 'scored', points: 10, questionCount: 5, answered: 5 }), {}, '2026-12-12');
  assert.ok(ecSummary({ ...all, exact: undefined }).value > s.value);
  assert.equal(ecSummary({ ...all, exact: undefined }).notTurnedIn.length, 0);
});

test('extra credit: pending (handed in, not graded) is not "not turned in"', () => {
  const s = ecSummary({ enabled: true, unrounded: 0.5, items: [{ itemId: 'p', title: 'P', status: 'pending' }, { itemId: 'n', title: 'N', status: 'notTurnedIn' }] });
  assert.deepEqual(s.notTurnedIn.map((i) => i.itemId), ['n']);
});

test('extra credit: unavailable, off for the class, excluded student, no number yet', () => {
  assert.deepEqual([ecSummary(null).enabled, ecSummary(null).unavailable, ecSummary(null).display], [false, true, '—']);
  assert.deepEqual([ecSummary({ enabled: false }).enabled, ecSummary({ enabled: false }).unavailable], [false, false]);
  const ex = ecSummary({ enabled: true, excluded: true, unrounded: null });
  assert.deepEqual([ex.excluded, ex.value, ex.display], [true, null, '—']);
  const none = ecSummary({ enabled: true, unrounded: null, ec: null, items: [] });
  assert.deepEqual([none.value, none.display, none.missingCount], [null, '—', 0]);
});

test('extra credit: a manual override still goes through the same rounding', () => {
  const s = ecSummary({ enabled: true, manual: true, unrounded: 1.3 });
  assert.equal(s.value, 1.5);
  assert.equal(s.manual, true);
});

/* ------------------------------------------------------------------ practice suggestion */

const topic = (id, n, avg, name = id) => ({ id, name, n, avg });

test('practice: a topic needs 3 graded attempts (2 is not enough, 3 is)', () => {
  assert.equal(practiceSuggestion([topic('a', 2, 10)]), null);
  assert.equal(practiceSuggestion([topic('a', 3, 10)]).id, 'a');
  assert.equal(practiceSuggestion([topic('a', 2, 10), topic('b', 3, 90)]).id, 'b'); // the lower one is not eligible
});

test('practice: the lowest average wins, with a plain reason', () => {
  const pick = practiceSuggestion([topic('mole', 5, 80, 'The mole'), topic('bond', 4, 57.6, 'Bonding'), topic('gas', 6, 71, 'Gases')]);
  assert.equal(pick.id, 'bond');
  assert.equal(pick.name, 'Bonding');
  assert.equal(pick.reason, 'Lowest of your topics: 58% over 4 questions');
});

test('practice: ties go to fewer attempts, then to the name in alphabetical order', () => {
  assert.equal(practiceSuggestion([topic('a', 6, 50), topic('b', 4, 50)]).id, 'b');
  assert.equal(practiceSuggestion([topic('a', 4, 50, 'Zinc'), topic('b', 4, 50, 'Acids')]).id, 'b');
  assert.equal(practiceSuggestion([topic('b', 4, 50, 'Acids'), topic('a', 4, 50, 'Zinc')]).id, 'b'); // input order does not matter
  // 2 of 3 and 4 of 6 are the same average
  assert.equal(practiceSuggestion([topic('x', 6, (4 / 6) * 100), topic('y', 3, (2 / 3) * 100)]).id, 'y');
});

test('practice: nothing eligible, nothing suggested', () => {
  assert.equal(practiceSuggestion([]), null);
  assert.equal(practiceSuggestion(undefined), null);
  assert.equal(practiceSuggestion([topic('a', 1, 0), topic('b', 2, 0)]), null);
  assert.equal(practiceSuggestion([topic('a', 3, NaN)]), null);
});

test('practice: topics from graded evidence events (one event is one question)', () => {
  const ev = (tag, correct) => ({ tag, correct, at: 1 });
  const topics = topicsFromEvents([ev('a', 1), ev('a', 0), ev('a', 0), ev('a', 0), ev('b', 1), null, { correct: 1 }], { a: { name: 'Acids' } });
  assert.deepEqual(topics.map((t) => [t.id, t.name, t.n, t.avg]), [['a', 'Acids', 4, 25], ['b', 'b', 1, 100]]);
  assert.equal(practiceSuggestion(topics).reason, 'Lowest of your topics: 25% over 4 questions');
});

/* ------------------------------------------------------------------ topic insights */

const work = (topic, pct, extra = {}) => ({ topic, pct, status: 'scored', released: true, graded: true, at: 1, ...extra });

test('insights: excused, unreleased and ungraded work does not count', () => {
  const now = NOW;
  assert.equal(insightScore(work('a', 90, { status: 'excused' }), now), null);
  assert.equal(insightScore(work('a', 90, { released: false }), now), null);
  assert.equal(insightScore(work('a', 90, { graded: false }), now), null);
  assert.equal(insightScore(work('a', 90, { status: 'pending' }), now), null);
  assert.equal(insightScore(work('a', 90, { status: 'notTurnedIn' }), now), null);
  assert.equal(insightScore(work('a', 90), now), 90);
  assert.equal(insightScore({ topic: 'a', status: 'scored', points: 7, possible: 8 }, now), 87.5);
  assert.equal(insightScore({ topic: 'a', status: 'scored', points: 7, possible: 0 }, now), null);
});

test('insights: missing work counts as 0 only once its due date has passed', () => {
  assert.equal(insightScore({ topic: 'a', status: 'missing', dueAt: NOW - 1 }, NOW), 0);
  assert.equal(insightScore({ topic: 'a', status: 'missing', dueAt: NOW }, NOW), 0);
  assert.equal(insightScore({ topic: 'a', status: 'missing', dueAt: NOW + 1 }, NOW), null);
  assert.equal(insightScore({ topic: 'a', status: 'missing' }, NOW), null); // no due date: nothing says it is late
  const r = insightsFrom([work('a', 100), work('a', 100), { topic: 'a', status: 'missing', dueAt: NOW - 86400000 }, { topic: 'a', status: 'missing', dueAt: NOW + 86400000 }], { now: NOW });
  assert.equal(r.topics[0].n, 3);
  assert.ok(Math.abs(r.topics[0].avg - 200 / 3) < 1e-9);
});

test('insights: fewer than 3 items show "Not enough work yet" instead of an average', () => {
  const r = insightsFrom([work('sparse', 10), work('sparse', 20), work('ok', 80), work('ok', 90), work('ok', 100)]);
  const sparse = r.topics.find((t) => t.topic === 'sparse');
  assert.deepEqual([sparse.enough, sparse.avg, sparse.shown, sparse.label, sparse.below, sparse.trend], [false, null, null, NOT_ENOUGH, false, null]);
  assert.equal(r.topics.find((t) => t.topic === 'ok').avg, 90);
  assert.equal(r.belowCount, 0, 'a sparse topic is never "below 70%"');
});

test('insights: exactly 3 items is enough; 2 is not', () => {
  assert.equal(insightsFrom([work('a', 50), work('a', 50)]).topics[0].enough, false);
  assert.equal(insightsFrom([work('a', 50), work('a', 50), work('a', 50)]).topics[0].enough, true);
});

test('insights: "below 70%" at the boundary (69.99, 70, 70.01)', () => {
  const avg = (v) => insightsFrom([work('a', v), work('a', v), work('a', v)]).topics[0];
  assert.equal(avg(69.99).below, true);
  assert.equal(avg(70).below, false);
  assert.equal(avg(70.01).below, false);
  // what is printed never contradicts the flag
  assert.equal(avg(69.99).shown, 69);
  assert.equal(avg(70).shown, 70);
  assert.equal(shownPercent(69.6), 69);
  assert.equal(shownPercent(70.4), 70);
});

test('insights: the "below 70%" count uses eligible topics only', () => {
  const r = insightsFrom([
    work('low', 40), work('low', 50), work('low', 60),
    work('high', 90), work('high', 95), work('high', 100),
    work('thin', 0), work('thin', 0), // very low but too little work
    work('excused', 0, { status: 'excused' }), work('excused', 0, { status: 'excused' }), work('excused', 0, { status: 'excused' }),
  ]);
  assert.equal(r.belowCount, 1);
  assert.deepEqual(r.topics.map((t) => t.topic), ['high', 'low', 'thin']); // excused-only topic does not appear
});

test('insights: topics are listed alphabetically', () => {
  const r = insightsFrom([work('Zinc', 80), work('Zinc', 80), work('Zinc', 80), work('acids', 80), work('acids', 80), work('acids', 80)]);
  assert.deepEqual(r.topics.map((t) => t.topic), ['acids', 'Zinc']);
});

test('insights: trend compares the recent half with the earlier half', () => {
  const t = (vals) => insightsFrom(vals.map((v, i) => work('a', v, { at: i + 1 }))).topics[0];
  assert.deepEqual([t([50, 50, 60, 60]).trend, t([50, 50, 60, 60]).delta], ['up', 10]);
  assert.equal(t([80, 80, 60, 60]).trend, 'down');
  assert.equal(t([70, 71, 70, 71]).trend, 'steady'); // under 2 points
  assert.equal(t([60, 60, 62, 62]).trend, 'up'); // 2 points is the edge
  assert.equal(t([60, 60, 61.9, 61.9]).trend, 'steady');
  assert.equal(t([60, 90, 50, 80, 70]).trend, 'steady'); // order comes from `at`, not input order
  const shuffled = insightsFrom([work('a', 60, { at: 4 }), work('a', 50, { at: 1 }), work('a', 60, { at: 3 }), work('a', 50, { at: 2 })]).topics[0];
  assert.equal(shuffled.trend, 'up');
});

test('insights: equal trends are listed alphabetically with no "most improved" ranking', () => {
  const up = (topic, a, b) => [work(topic, a, { at: 1 }), work(topic, a, { at: 2 }), work(topic, b, { at: 3 }), work(topic, b, { at: 4 })];
  const tie = insightsFrom([...up('Bonding', 50, 60), ...up('Acids', 40, 50)]);
  assert.equal(tie.mostImproved, null);
  assert.deepEqual(tie.tied, ['Acids', 'Bonding']);
  assert.deepEqual(tie.improving, ['Acids', 'Bonding']);
  const clear = insightsFrom([...up('Bonding', 50, 60), ...up('Acids', 40, 70)]);
  assert.equal(clear.mostImproved, 'Acids');
  assert.deepEqual(clear.tied, []);
  const none = insightsFrom([...up('Gases', 60, 60)]);
  assert.deepEqual([none.mostImproved, none.tied, none.improving], [null, [], []]);
});

test('insights: no work, no topics; bad rows are ignored', () => {
  assert.deepEqual(insightsFrom([]).topics, []);
  assert.deepEqual(insightsFrom(undefined).topics, []);
  assert.deepEqual(insightsFrom([null, {}, { topic: '', pct: 50 }, { topic: 'x' }]).topics, []);
});

test('insights: built from graded evidence events', () => {
  const events = [1, 1, 0, 0, 1, 1].map((c, i) => ({ tag: 'k', correct: c, at: i + 1 }));
  const r = insightsFrom(insightItemsFromEvents(events, { k: { name: 'Kinetics' } }));
  assert.equal(r.topics[0].topic, 'Kinetics');
  assert.equal(r.topics[0].n, 6);
  assert.ok(Math.abs(r.topics[0].avg - (400 / 6)) < 1e-9);
});

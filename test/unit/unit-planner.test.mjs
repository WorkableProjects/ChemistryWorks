// Unit planner dates (js/lib/unit-planner.js), library bulk helpers (js/lib/library-bulk.js) and differentiated variants (js/lib/differentiate.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, isWeekend, blockedSet, parseHolidayText, isSchoolDay, nextSchoolDay, prevSchoolDay, addSchoolDays, schoolDaysBetween, shiftDate, shiftItems,
  moveByKey, monthGrid, weekDays, cleanItems, publishPlan, assignmentFor, localIso, firstDate, parseYmd,
} from '../../js/lib/unit-planner.js';
import { rangeKeys, retagTest, copyCode, normalizeMeta, applyMeta, folderList, passesMeta } from '../../js/lib/library-bulk.js';
import { accommodationBody, timeFactor, isEmptyVariant, describeVariant } from '../../js/lib/differentiate.js';

// 2026-09-07 is a Monday.
test('calendar basics: validation, adding days, weekends', () => {
  assert.equal(parseYmd('2026-02-30'), null);
  assert.deepEqual(parseYmd('2026-09-07'), { y: 2026, m: 9, d: 7 });
  assert.equal(addDays('2026-09-30', 1), '2026-10-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('nope', 1), '');
  assert.equal(isWeekend('2026-09-05'), true);
  assert.equal(isWeekend('2026-09-06'), true);
  assert.equal(isWeekend('2026-09-07'), false);
});

test('blockedSet expands spans and ignores plain events and one tutor\'s day off', () => {
  const s = blockedSet([
    { type: 'holiday', start_date: '2026-12-21', end_date: '2026-12-25' },
    { type: 'dayoff', start_date: '2026-11-06', end_date: '2026-11-06' },
    { type: 'dayoff', start_date: '2026-11-09', end_date: '2026-11-09', tutor_email: 't@x.org' },
    { type: 'event', start_date: '2026-11-12', end_date: '2026-11-12' },
    '2026-10-12', 'garbage', null,
  ]);
  assert.deepEqual([...s].sort(), ['2026-10-12', '2026-11-06', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
  assert.equal(blockedSet([{ type: 'holiday', start_date: '2026-01-10', end_date: '2026-01-05' }]).size, 1, 'a reversed span is one day');
});

test('parseHolidayText reads days, spans and reports lines it cannot read', () => {
  const r = parseHolidayText('2026-10-12\n2026-12-21 to 2026-12-23, 2026-11-26; oops\n2026-13-01');
  assert.deepEqual(r.days, ['2026-10-12', '2026-11-26', '2026-12-21', '2026-12-22', '2026-12-23']);
  assert.deepEqual(r.bad, ['oops', '2026-13-01']);
});

test('school days skip weekends and blocked days', () => {
  const blocked = new Set(['2026-09-08']); // Tuesday
  assert.equal(isSchoolDay('2026-09-08', blocked), false);
  assert.equal(isSchoolDay('2026-09-09', blocked), true);
  assert.equal(nextSchoolDay('2026-09-05', null), '2026-09-07', 'Saturday -> Monday');
  assert.equal(nextSchoolDay('2026-09-08', blocked), '2026-09-09');
  assert.equal(prevSchoolDay('2026-09-06', null), '2026-09-04', 'Sunday -> Friday');
  assert.equal(addSchoolDays('2026-09-07', 0, null), '2026-09-07');
  assert.equal(addSchoolDays('2026-09-07', 4, null), '2026-09-11');
  assert.equal(addSchoolDays('2026-09-07', 5, null), '2026-09-14', 'a weekend is skipped');
  assert.equal(addSchoolDays('2026-09-07', 1, blocked), '2026-09-09', 'a blocked day is skipped');
  assert.equal(addSchoolDays('2026-09-14', -1, null), '2026-09-11');
  assert.equal(addSchoolDays('2026-09-14', -3, blocked), '2026-09-09', 'walking back skips the weekend: Fri, Thu, Wed');
  assert.equal(addSchoolDays('2026-09-14', -4, blocked), '2026-09-07', 'and the blocked Tuesday: Mon');
  assert.equal(schoolDaysBetween('2026-09-07', '2026-09-14', null), 5);
  assert.equal(schoolDaysBetween('2026-09-07', '2026-09-14', blocked), 4);
  assert.equal(schoolDaysBetween('2026-09-14', '2026-09-07', null), -5);
  assert.equal(schoolDaysBetween('2026-09-07', '2026-09-07', null), 0);
});

test('shiftDate: same weekday pattern with no holidays', () => {
  const o = { sourceStart: '2025-09-01', targetStart: '2026-09-07' }; // both Mondays
  assert.equal(shiftDate('2025-09-01', o), '2026-09-07');
  assert.equal(shiftDate('2025-09-05', o), '2026-09-11');
  assert.equal(shiftDate('2025-09-08', o), '2026-09-14');
  assert.equal(shiftDate('2025-09-17', o), '2026-09-23');
});

test('shiftDate: a start on a weekend snaps to the next school day', () => {
  const o = { sourceStart: '2025-09-01', targetStart: '2026-09-05' }; // Saturday
  assert.equal(shiftDate('2025-09-01', o), '2026-09-07');
  assert.equal(shiftDate('2025-09-02', o), '2026-09-08');
});

test('shiftDate: weekends in the source are not counted, a Sunday date lands on the next school day', () => {
  const o = { sourceStart: '2025-09-04', targetStart: '2026-09-07' }; // Thursday -> Monday
  assert.equal(shiftDate('2025-09-04', o), '2026-09-07');
  assert.equal(shiftDate('2025-09-05', o), '2026-09-08');
  assert.equal(shiftDate('2025-09-08', o), '2026-09-09', 'the Monday after the weekend is the third school day');
  assert.equal(shiftDate('2025-09-07', o), '2026-09-09', 'a Sunday date goes to the same day as the Monday after it');
});

test('shiftDate: holidays in the target push later items out, in a multi-day span', () => {
  const targetBlocked = blockedSet([{ type: 'holiday', start_date: '2026-09-09', end_date: '2026-09-11' }]); // Wed-Fri
  const o = { sourceStart: '2025-09-01', targetStart: '2026-09-07', targetBlocked };
  assert.equal(shiftDate('2025-09-01', o), '2026-09-07');
  assert.equal(shiftDate('2025-09-02', o), '2026-09-08');
  assert.equal(shiftDate('2025-09-03', o), '2026-09-14', 'Wed would be the third school day; the break pushes it to the next Monday');
  assert.equal(shiftDate('2025-09-04', o), '2026-09-15');
  assert.equal(shiftDate('2025-09-05', o), '2026-09-16');
});

test('shiftDate: a holiday in the source calendar is not counted as a school day', () => {
  const sourceBlocked = blockedSet(['2025-09-02']);
  const o = { sourceStart: '2025-09-01', targetStart: '2026-09-07', sourceBlocked };
  assert.equal(shiftDate('2025-09-03', o), '2026-09-08', 'Wed was the 2nd school day last year');
});

test('shiftDate: a holiday span that crosses a weekend and the target start on a holiday', () => {
  const targetBlocked = blockedSet([{ type: 'holiday', start_date: '2026-09-07', end_date: '2026-09-14' }]);
  const o = { sourceStart: '2025-09-01', targetStart: '2026-09-07', targetBlocked };
  assert.equal(shiftDate('2025-09-01', o), '2026-09-15');
  assert.equal(shiftDate('2025-09-05', o), '2026-09-21');
});

test('shiftDate: items before the start move earlier by school days; bad input is returned as is', () => {
  const o = { sourceStart: '2025-09-08', targetStart: '2026-09-14' };
  assert.equal(shiftDate('2025-09-05', o), '2026-09-11');
  assert.equal(shiftDate('nonsense', o), 'nonsense');
  assert.equal(shiftDate('2025-09-05', { sourceStart: 'x', targetStart: '2026-09-14' }), '2025-09-05');
});

test('shiftItems copies a plan: new dates, no assignment links, range filter, input untouched', () => {
  const items = [
    { id: 'a', kind: 'lesson', title: 'Intro', date: '2025-09-01' },
    { id: 'b', kind: 'quiz', title: 'Quiz', date: '2025-09-12', testCode: 'Q1', assignmentId: 'asg-1', publishDate: '2025-09-10' },
    { id: 'c', kind: 'test', title: 'Later unit', date: '2025-11-03', testCode: 'T1' },
    { id: 'd', kind: 'lesson', title: 'No date', date: '' },
  ];
  const copy = JSON.parse(JSON.stringify(items));
  const out = shiftItems(items, { sourceStart: '2025-09-01', targetStart: '2026-09-07', rangeFrom: '2025-09-01', rangeTo: '2025-09-30', idFn: (i) => `n${i}` });
  assert.deepEqual(items, copy);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((i) => i.id), ['n0', 'n1']);
  assert.equal(out[1].date, '2026-09-18');
  assert.equal(out[1].publishDate, '2026-09-16');
  assert.equal(out[1].assignmentId, undefined);
  assert.equal(out[1].testCode, 'Q1');
  assert.equal(firstDate(items), '2025-09-01');
});

test('keyboard moves, month grid and week days', () => {
  assert.equal(moveByKey('2026-09-07', 'ArrowRight'), '2026-09-08');
  assert.equal(moveByKey('2026-09-07', 'ArrowLeft'), '2026-09-06');
  assert.equal(moveByKey('2026-09-07', 'ArrowDown'), '2026-09-14');
  assert.equal(moveByKey('2026-09-07', 'ArrowUp'), '2026-08-31');
  assert.equal(moveByKey('2026-09-07', 'Enter'), null);
  const g = monthGrid(2026, 9); // Sep 1 2026 is a Tuesday
  assert.equal(g[0][0], '2026-08-31');
  assert.equal(g[0][1], '2026-09-01');
  assert.ok(g.every((w) => w.length === 7));
  assert.equal(g[g.length - 1][6] >= '2026-09-30', true);
  assert.deepEqual(weekDays('2026-09-09'), ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13']);
  assert.equal(monthGrid(2026, 12).flat().includes('2027-01-01'), true);
});

test('cleanItems, publishPlan and assignmentFor', () => {
  const items = cleanItems([
    { id: 'a', kind: 'quiz', title: ' Quiz 1 ', date: '2026-09-11', testCode: 'q1' },
    { id: 'a', kind: 'lesson', title: 'Intro', date: '2026-09-07', testCode: 'IGNORED' },
    { id: 'b', kind: 'test', title: 'Unit test', date: '2026-09-25', time: '08:30', testCode: 'T1', assignmentId: 'asg-9' },
    { id: 'c', kind: 'lab', title: 'Lab', date: '2026-09-17' },
    { kind: 'quiz', date: 'bad' }, null,
  ]);
  assert.equal(items.length, 4);
  assert.equal(items[0].title, 'Quiz 1');
  assert.equal(items[0].testCode, 'Q1');
  assert.notEqual(items[1].id, 'a');
  assert.equal(items[1].testCode, undefined);
  const plan = publishPlan(items);
  assert.deepEqual(plan.toPublish.map((i) => i.testCode), ['Q1']);
  assert.deepEqual(plan.skipped.map((s) => s.reason).sort(), ['already published', 'no test chosen', 'not a graded item']);
  const a = assignmentFor({ ...items[0], publishDate: '2026-09-09' });
  assert.equal(a.testCode, 'Q1');
  assert.equal(a.dueAt, localIso('2026-09-11', '23:59'));
  assert.equal(a.publishAt, localIso('2026-09-09', '00:00'));
  assert.equal(assignmentFor(items[0]).publishAt, '');
  assert.equal(localIso('2026-02-30'), '');
});

test('rangeKeys selects between two keys in display order, either direction', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(rangeKeys(order, 'b', 'd'), ['b', 'c', 'd']);
  assert.deepEqual(rangeKeys(order, 'd', 'b'), ['b', 'c', 'd']);
  assert.deepEqual(rangeKeys(order, '', 'c'), ['c']);
  assert.deepEqual(rangeKeys(order, 'a', 'zzz'), []);
});

test('retagTest adds and removes tags on every question, respects the limit and does not mutate', () => {
  const t = { code: 'X', questions: [{ id: 'q1', tags: ['t1'] }, { id: 'q2' }, { id: 'q3', tags: ['t2', 't3'] }, { id: 'q4', tags: Array.from({ length: 10 }, (_, i) => `x${i}`) }] };
  const before = JSON.stringify(t);
  const added = retagTest(t, { add: ['t2'] });
  assert.equal(JSON.stringify(t), before);
  assert.deepEqual(added.test.questions.map((q) => q.tags), [['t1', 't2'], ['t2'], ['t2', 't3'], t.questions[3].tags]);
  assert.equal(added.changed, 2);
  assert.equal(added.full, 1);
  const removed = retagTest(t, { remove: ['t2', 't1'] });
  assert.deepEqual(removed.test.questions.map((q) => q.tags), [[], undefined, ['t3'], t.questions[3].tags]);
  assert.equal(removed.changed, 2);
});

test('copyCode adds -COPY, then -COPY2, and keeps within 32 characters', () => {
  assert.equal(copyCode('chem101', []), 'CHEM101-COPY');
  assert.equal(copyCode('CHEM101', ['CHEM101-COPY']), 'CHEM101-COPY2');
  assert.equal(copyCode('CHEM101-COPY', ['CHEM101-COPY', 'CHEM101-COPY2']), 'CHEM101-COPY3');
  const long = copyCode('A'.repeat(32), []);
  assert.equal(long.length, 32);
  assert.ok(long.endsWith('-COPY'));
});

test('test meta: normalize, apply, folders and the library filter', () => {
  let m = applyMeta({}, ['t1', 't2'], { folder: ' Unit 1 ' });
  assert.deepEqual(m, { T1: { folder: 'Unit 1', archived: false }, T2: { folder: 'Unit 1', archived: false } });
  m = applyMeta(m, ['T1'], { archived: true });
  assert.deepEqual(m.T1, { folder: 'Unit 1', archived: true });
  m = applyMeta(m, ['T2'], { folder: '' });
  assert.equal(m.T2, undefined, 'no folder and not archived: no entry');
  assert.deepEqual(folderList(m), ['Unit 1']);
  assert.deepEqual(normalizeMeta({ a: { folder: 'F', archived: 'true' }, b: {}, c: 5 }), { A: { folder: 'F', archived: true } });
  assert.equal(passesMeta('T1', m), false, 'archived is hidden by default');
  assert.equal(passesMeta('T1', m, { showArchived: true }), true);
  assert.equal(passesMeta('T9', m, { folder: 'Unit 1' }), false);
  assert.equal(passesMeta('T9', m, { folder: '__none__' }), true);
  assert.equal(passesMeta('T1', m, { folder: 'Unit 1', showArchived: true }), true);
});

test('differentiated variants map onto accommodations without weakening an existing one', () => {
  assert.equal(timeFactor(50), 1.5);
  assert.equal(timeFactor(0), 1);
  assert.equal(timeFactor(900), 4);
  assert.equal(isEmptyVariant({ extraTimePercent: 0 }), true);
  assert.equal(isEmptyVariant({ readAloud: true }), false);
  assert.equal(describeVariant({ extraTimePercent: 50, fewerChoices: true, readAloud: true }), '+50% time, fewer choices, read-aloud');
  assert.deepEqual(accommodationBody('Ada@X.org', 'q1', { extraTimePercent: 50, fewerChoices: true }),
    { email: 'ada@x.org', testCode: 'Q1', merge: true, extraTime: 1.5, reducedChoices: true, readAloud: false });
  assert.deepEqual(accommodationBody('ada@x.org', 'Q1', { extraTimePercent: 25 }, { extraTime: 2, readAloud: true }),
    { email: 'ada@x.org', testCode: 'Q1', merge: true, extraTime: 2, reducedChoices: false, readAloud: true });
});

test('to-do cards: counts, closing today from tests and assignments, at-risk, and no retake card', async () => {
  const { computeTodo } = await import('../../js/views/admin/dashboard.js');
  assert.deepEqual(computeTodo({ data: { toGradeTotal: 0, toGrade: [], schedule: [] } }), []);
  const data = {
    toGradeTotal: 12, toGrade: [{ code: 'CHEM101', n: 7 }, { code: 'CHEM102', n: 5 }],
    schedule: [{ code: 'CHEM102', kind: 'closes', today: true, title: 'Unit 2' }, { code: 'CHEM103', kind: 'opens', today: true }, { code: 'CHEM104', kind: 'closes', today: false }],
  };
  const cards = computeTodo({ data, atRisk: 2 });
  assert.deepEqual(cards.map((c) => c.id), ['grade', 'closes', 'risk']);
  assert.equal(cards[0].n, 12);
  assert.equal(cards[0].code, 'CHEM101');
  assert.equal(cards[1].label, 'CHEM102 closes today');
  assert.equal(cards[2].label, 'students at risk');
  const two = computeTodo({ data, dueToday: [{ code: 'CHEM105', title: 'Quiz' }, { code: 'CHEM102' }], atRisk: 1 });
  assert.equal(two[1].n, 2);
  assert.equal(two[1].label, 'tests close today');
  assert.equal(two[2].label, 'student at risk');
  assert.equal(computeTodo({ data, atRisk: null }).some((c) => c.id === 'risk'), false);
  assert.equal(computeTodo({ data, atRisk: 0 }).some((c) => c.id === 'risk'), false);
});

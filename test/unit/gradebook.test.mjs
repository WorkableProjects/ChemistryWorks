// Gradebook math: weights, drop lowest, late policy, letters, standards, settings cleaning and CSV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSettings, normalizeWeights, normalizeScale, latePenalty, latePolicyText, letterFor, standardLevel, categoryAverage, weightedTotal,
  computeGradebook, classSummary, toGradebookCsv, toClassroomTotalsCsv, pickSubmission, DEFAULT_SCALE,
} from '../../js/lib/gradebook.js';
import { letterGrade } from '../../js/views/admin/stats.js';

const due = '2026-11-10T20:00:00.000Z';
const row = (email, code, pct, extra = {}) => ({ student_email: email, student_name: email.split('@')[0], test_code: code, percentage: pct, timestamp: '2026-11-10T10:00:00.000Z', status: 'Auto-graded', responses: [], ...extra });
const A = (id, code, dueAt = due) => ({ id, testCode: code, title: `Test ${code}`, dueAt });
const NOW = Date.parse('2026-12-01T00:00:00Z');

test('default scale agrees with letterGrade in stats.js', () => {
  for (const p of [100, 99.9, 93, 92.9, 90, 87, 83, 80, 77, 73, 70, 67, 63, 60, 59.9, 0, 130]) assert.equal(letterFor(p), letterGrade(p), `pct ${p}`);
  assert.equal(letterFor(null), null);
  assert.equal(letterFor('x'), null);
  assert.equal(DEFAULT_SCALE.at(-1).min, 0);
});

test('custom scale picks the highest cut-off reached', () => {
  const scale = [{ letter: 'P', min: 60 }, { letter: 'N', min: 0 }];
  assert.equal(letterFor(60, scale), 'P');
  assert.equal(letterFor(59, scale), 'N');
});

test('normalizeScale sorts, dedupes, adds a zero floor and falls back to the default', () => {
  assert.deepEqual(normalizeScale([{ letter: 'B', min: 80 }, { letter: 'A', min: 90 }, { letter: 'A', min: 95 }]).map((s) => [s.letter, s.min]), [['A', 90], ['B', 80], ['F', 0]]);
  assert.deepEqual(normalizeScale('nope'), DEFAULT_SCALE);
  assert.deepEqual(normalizeScale([{ letter: '', min: 5 }, { letter: 'Q', min: 'x' }]), DEFAULT_SCALE);
});

test('weights are scaled to 100 and clamped', () => {
  assert.deepEqual(normalizeWeights([50, 30, 20]), [50, 30, 20]);
  assert.deepEqual(normalizeWeights([100, 100]), [50, 50]);
  assert.deepEqual(normalizeWeights([-5, 200]), [0, 100]);
  assert.deepEqual(normalizeWeights([0, 0]), [0, 0]);
  const t = normalizeWeights([1, 1, 1]);
  assert.equal(Math.round(t.reduce((a, b) => a + b, 0) * 10) / 10, 100);
});

test('normalizeSettings cleans categories, links, late policy and mode', () => {
  const s = normalizeSettings({
    categories: [{ id: 'tests', name: ' Tests ', weight: 70, dropLowest: 9 }, { id: 'tests', name: '', weight: 30, dropLowest: -1 }],
    assignmentCategory: { a1: 'tests', a2: 'ghost', 'bad id': 'tests' },
    latePolicy: { percentPerDay: 500, cap: -4, graceHours: 'x' }, mode: 'weird',
  });
  assert.equal(s.categories[0].name, 'Tests');
  assert.equal(s.categories[0].dropLowest, 5);
  assert.equal(s.categories[1].dropLowest, 0);
  assert.notEqual(s.categories[1].id, 'tests');
  assert.equal(s.categories[1].name, 'Category 2');
  assert.deepEqual(s.assignmentCategory, { a1: 'tests' });
  assert.deepEqual(s.latePolicy, { percentPerDay: 100, cap: 0, graceHours: 0 });
  assert.equal(s.mode, 'points');
  assert.deepEqual(normalizeSettings(null).categories, []);
});

test('late penalty: grace period, whole days, cap', () => {
  const p = { percentPerDay: 10, cap: 50, graceHours: 2 };
  assert.deepEqual(latePenalty({ submittedAt: '2026-11-10T19:00:00Z', dueAt: due }, p), { days: 0, penalty: 0 });
  assert.deepEqual(latePenalty({ submittedAt: '2026-11-10T21:30:00Z', dueAt: due }, p), { days: 0, penalty: 0 }); // inside grace
  assert.deepEqual(latePenalty({ submittedAt: '2026-11-10T22:30:00Z', dueAt: due }, p), { days: 1, penalty: 10 });
  assert.deepEqual(latePenalty({ submittedAt: '2026-11-12T23:00:00Z', dueAt: due }, p), { days: 3, penalty: 30 });
  assert.deepEqual(latePenalty({ submittedAt: '2026-12-30T00:00:00Z', dueAt: due }, p), { days: 50, penalty: 50 }); // capped
  assert.deepEqual(latePenalty({ submittedAt: '2026-11-20T00:00:00Z', dueAt: '' }, p), { days: 0, penalty: 0 });
  assert.equal(latePenalty({ submittedAt: '2026-11-20T00:00:00Z', dueAt: due }, { percentPerDay: 0 }).penalty, 0);
});

test('late policy text for students', () => {
  assert.equal(latePolicyText({ percentPerDay: 10, cap: 50, graceHours: 0 }), 'Late work loses 10% per day, up to 50%.');
  assert.match(latePolicyText({ percentPerDay: 5, cap: 100, graceHours: 12 }), /^Late work loses 5% per day\. You have a 12-hour grace period/);
  assert.equal(latePolicyText({ percentPerDay: 0 }), '');
  assert.equal(latePolicyText(null), '');
});

test('category average drops the lowest N but always keeps one', () => {
  assert.deepEqual(categoryAverage([100, 50, 90], 1), { avg: 95, count: 3, dropped: 1 });
  assert.deepEqual(categoryAverage([40, 80], 5), { avg: 80, count: 2, dropped: 1 });
  assert.deepEqual(categoryAverage([], 1), { avg: null, count: 0, dropped: 0 });
});

test('weighted total skips empty categories and rescales', () => {
  assert.equal(weightedTotal([{ avg: 80, weight: 50 }, { avg: 100, weight: 30 }, { avg: 60, weight: 20 }]), 82);
  assert.equal(weightedTotal([{ avg: 80, weight: 50 }, { avg: null, weight: 50 }]), 80);
  assert.equal(weightedTotal([{ avg: null, weight: 50 }]), null);
  assert.equal(weightedTotal([{ avg: 70, weight: 0 }, { avg: 90, weight: 0 }]), 80);
});

test('computeGradebook: weights, drop lowest, excused, missing and not-yet-due', () => {
  const settings = {
    categories: [{ id: 'tests', name: 'Tests', weight: 50, dropLowest: 1 }, { id: 'labs', name: 'Labs', weight: 30 }, { id: 'prac', name: 'Practice', weight: 20 }],
    assignmentCategory: { t1: 'tests', t2: 'tests', t3: 'tests', l1: 'labs', p1: 'prac' },
  };
  const assignments = [A('t1', 'T1'), A('t2', 'T2'), A('t3', 'T3'), A('l1', 'L1'), A('p1', 'P1', '2027-01-01T00:00:00Z')];
  const rows = [row('a@x.org', 'T1', 100), row('a@x.org', 'T2', 40), row('a@x.org', 'T3', 80), row('a@x.org', 'L1', 90)];
  const m = computeGradebook({ students: [{ email: 'a@x.org' }], assignments, rows, settings, now: NOW });
  const st = m.students[0];
  assert.equal(st.categories.tests.avg, 90); // drops the 40
  assert.equal(st.categories.tests.dropped, 1);
  assert.equal(st.categories.labs.avg, 90);
  assert.equal(st.categories.prac.avg, null); // not due yet: left out
  assert.equal(st.cells.p1.state, 'empty');
  assert.equal(st.total, 90);
  assert.equal(st.letter, 'A-');
  // Missing counts as zero once past due
  const m2 = computeGradebook({ students: [{ email: 'b@x.org' }], assignments, rows, settings, now: NOW });
  assert.equal(m2.students[0].cells.t1.state, 'missing');
  assert.equal(m2.students[0].total, 0);
  // Excused work does not use up the drop: t2 excused, drop 1 still removes the lowest of the two counted scores
  const ov = { 'a@x.org': { t2: { excused: true } } };
  const m3 = computeGradebook({ students: [{ email: 'a@x.org' }], assignments, rows, settings, overrides: ov, now: NOW });
  assert.equal(m3.students[0].cells.t2.state, 'excused');
  assert.equal(m3.students[0].categories.tests.count, 2);
  assert.equal(m3.students[0].categories.tests.avg, 100); // 100 and 80, drop 80
});

test('computeGradebook: late penalty, overrides and pending work', () => {
  const settings = { latePolicy: { percentPerDay: 10, cap: 50, graceHours: 0 } };
  const assignments = [A('a1', 'A1'), A('a2', 'A2'), A('a3', 'A3')];
  const rows = [
    row('s@x.org', 'A1', 80, { timestamp: '2026-11-11T21:00:00Z' }), // 2 days late -> 20% off the score
    row('s@x.org', 'A2', 90, { status: 'Needs grading' }),
    row('s@x.org', 'A3', 70),
  ];
  const m = computeGradebook({ students: [{ email: 's@x.org' }], assignments, rows, settings, now: NOW });
  const c = m.students[0].cells;
  assert.equal(c.a1.late, true);
  assert.equal(c.a1.penalty, 20);
  assert.equal(c.a1.pct, 64);
  assert.equal(c.a2.state, 'pending');
  assert.equal(c.a3.pct, 70);
  assert.equal(m.students[0].total, 67); // a1 and a3 only; pending is not counted
  // Late waived and a typed score
  const ov = { 's@x.org': { a1: { late: false }, a2: { score: 55 } } };
  const c2 = computeGradebook({ students: [{ email: 's@x.org' }], assignments, rows, settings, overrides: ov, now: NOW }).students[0].cells;
  assert.equal(c2.a1.pct, 80);
  assert.equal(c2.a1.late, false);
  assert.equal(c2.a2.pct, 55);
  assert.equal(c2.a2.state, 'graded');
  assert.equal(c2.a2.overridden, true);
  // A forced late with no automatic penalty takes one day
  const c3 = computeGradebook({ students: [{ email: 's@x.org' }], assignments, rows, settings, overrides: { 's@x.org': { a3: { late: true } } }, now: NOW }).students[0].cells;
  assert.equal(c3.a3.late, true);
  assert.equal(c3.a3.pct, 63);
});

test('forced missing without a submission, and unfiled assignments', () => {
  const settings = { categories: [{ id: 'c', name: 'Work', weight: 100 }], assignmentCategory: { x: 'c' } };
  const assignments = [A('x', 'X', '2027-01-01T00:00:00Z'), A('y', 'Y')];
  const m = computeGradebook({ students: [{ email: 's@x.org' }], assignments, rows: [], settings, overrides: { 's@x.org': { x: { missing: true } } }, now: NOW });
  assert.equal(m.students[0].cells.x.state, 'missing');
  assert.equal(m.students[0].total, 0);
  assert.deepEqual(m.uncategorized, ['y']);
  // No categories at all: one "All work" category counts everything
  const m2 = computeGradebook({ students: [{ email: 's@x.org' }], assignments: [A('y', 'Y')], rows: [row('s@x.org', 'Y', 88)], now: NOW });
  assert.equal(m2.students[0].total, 88);
  assert.deepEqual(m2.uncategorized, []);
});

test('newest submission wins and extra attempts are ignored', () => {
  const rows = [row('s@x.org', 'T', 50, { timestamp: '2026-11-01T00:00:00Z' }), row('s@x.org', 'T', 90, { timestamp: '2026-11-02T00:00:00Z' }), row('s@x.org', 'T', 10, { timestamp: '2026-11-03T00:00:00Z', status: 'Extra attempt' })];
  assert.equal(pickSubmission(rows, 'S@x.org', 't').percentage, 90);
  assert.equal(pickSubmission(rows, 'z@x.org', 'T'), null);
});

test('standards mode: levels per tag from percent, overall is the mean', () => {
  assert.deepEqual([100, 85, 84.9, 70, 69.9, 50, 49.9, 1, 0].map(standardLevel), [4, 4, 3, 3, 2, 2, 1, 1, 0]);
  const testObj = { code: 'T', questions: [{ id: 'q1', tags: ['bond'] }, { id: 'q2', tags: ['mole'] }, { id: 'q3', tags: ['mole'] }] };
  const resp = (a, b, c) => [{ questionId: 'q1', pointsEarned: a, pointsPossible: 1 }, { questionId: 'q2', pointsEarned: b, pointsPossible: 1 }, { questionId: 'q3', pointsEarned: c, pointsPossible: 1 }];
  const rows = [row('s@x.org', 'T', 66, { responses: resp(1, 1, 0) })];
  const m = computeGradebook({ students: [{ email: 's@x.org' }], assignments: [A('a', 'T')], rows, settings: { mode: 'standards' }, tests: { T: testObj }, now: NOW });
  const st = m.students[0];
  assert.deepEqual(st.standards.map((x) => [x.id, x.percent, x.level]).sort(), [['bond', 100, 4], ['mole', 50, 2]]);
  assert.equal(st.standardsOverall, 3);
  assert.equal(m.mode, 'standards');
});

test('class summary counts letters', () => {
  const m = computeGradebook({ students: [{ email: 'a@x.org' }, { email: 'b@x.org' }, { email: 'c@x.org' }], assignments: [A('a', 'T')], rows: [row('a@x.org', 'T', 95), row('b@x.org', 'T', 55)], now: NOW });
  const s = classSummary(m);
  assert.equal(s.count, 3);
  assert.equal(s.spread.A, 1);
  assert.equal(s.spread.F, 2); // c is missing: 0
});

test('gradebook CSV and Classroom totals CSV', () => {
  const settings = { categories: [{ id: 'c', name: 'Tests', weight: 100 }], assignmentCategory: { a: 'c' } };
  const rows = [row('ada@x.org', 'T', 92.5, { student_name: 'Ada Lovelace' })];
  const m = computeGradebook({ students: [{ email: 'ada@x.org' }, { email: 'ben@x.org', name: '=Evil' }], assignments: [A('a', 'T')], rows, settings, overrides: { 'ben@x.org': { a: { excused: true } } }, now: NOW });
  const csv = toGradebookCsv(m).trim().split('\r\n');
  assert.equal(csv[0], 'Last Name,First Name,Email,Test T,Tests average,Total %,Letter');
  assert.equal(csv[1], 'Lovelace,Ada,ada@x.org,92.5,92.5,92.5,A-');
  assert.equal(csv[2], ",'=Evil,ben@x.org,EX,,,"); // formula text is neutralised
  const cl = toClassroomTotalsCsv(m).trim().split('\r\n');
  assert.equal(cl[0], 'Last Name,First Name,Email Address,Course total (%)');
  assert.equal(cl[1], 'Lovelace,Ada,ada@x.org,92.5');
  assert.ok(cl[2].endsWith('ben@x.org,'));
});

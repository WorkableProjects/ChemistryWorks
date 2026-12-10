import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  growthSeries, byUnit, slope, isStalled, stalledStudents, correctionSettings, creditFor, validateCorrection, portfolioTotals, unitOf,
} from '../../js/lib/portfolio.js';

const res = (code, day, pct, extra = {}) => ({ code, title: `Test ${code}`, submittedAt: `2026-10-${String(day).padStart(2, '0')}T10:00:00Z`, percentage: pct, released: true, ...extra });

test('growth series keeps released scores in date order and picks the unit and pass mark from the test', () => {
  const tests = { A: { unit: 'Moles', passingPercent: 70 }, B: { title: 'Bonding' } };
  const s = growthSeries([res('B', 9, 55), res('A', 2, 80), res('C', 5, null), { ...res('A', 3, 90), released: false, percentage: null }], tests);
  assert.deepEqual(s.map((p) => p.code), ['A', 'B']);
  assert.equal(s[0].unit, 'Moles');
  assert.equal(s[0].passing, 70);
  assert.equal(s[1].unit, 'Bonding');
  assert.equal(s[1].passing, 60);
  assert.equal(unitOf({ title: 'T' }), 'T');
  assert.deepEqual(growthSeries(null), []);
});

test('byUnit groups in first-seen order with the change from first to latest', () => {
  const s = growthSeries([res('A', 1, 50), res('B', 2, 80), res('C', 3, 70)], { A: { unit: 'U1' }, B: { unit: 'U2' }, C: { unit: 'U1' } });
  assert.deepEqual(byUnit(s), [
    { unit: 'U1', tests: 2, first: 50, latest: 70, change: 20, average: 60 },
    { unit: 'U2', tests: 1, first: 80, latest: 80, change: 0, average: 80 },
  ]);
});

test('slope of a line, a flat run and too few values', () => {
  assert.equal(slope([10, 20, 30, 40]), 10);
  assert.equal(slope([50, 50, 50]), 0);
  assert.ok(slope([80, 70, 60, 50]) < 0);
  assert.equal(slope([5]), 0);
  assert.equal(slope([]), 0);
});

const series = (...pcts) => pcts.map((pct, i) => ({ at: i, pct, passing: 60 }));

test('stalled: last four scores flat or falling and the latest below passing', () => {
  assert.equal(isStalled(series(50, 52, 49, 48)).stalled, true);
  assert.equal(isStalled(series(40, 40, 40, 40)).stalled, true, 'flat counts');
  assert.equal(isStalled(series(40, 45, 50, 55)).stalled, false, 'improving');
  assert.equal(isStalled(series(90, 85, 80, 75)).stalled, false, 'falling but passing');
  assert.equal(isStalled(series(50, 49, 48)).stalled, false, 'fewer than four scores');
  // only the last four count
  assert.equal(isStalled(series(10, 20, 30, 50, 49, 48, 47)).stalled, true);
  assert.equal(isStalled(series(80, 30, 40, 50, 55)).stalled, false);
});

test('stalled uses the pass mark of the latest test', () => {
  const s = series(65, 66, 64, 65).map((p) => ({ ...p, passing: 70 }));
  assert.equal(isStalled(s).stalled, true);
  assert.equal(isStalled(s, { passing: 50 }).stalled, false);
});

const row = (email, code, day, pct, extra = {}) => ({ student_email: email, student_name: email.split('@')[0], test_code: code, test_title: code, timestamp: `2026-10-${String(day).padStart(2, '0')}T10:00:00Z`, percentage: pct, status: 'Auto-graded', ...extra });

test('stalledStudents lists only stalled students, lowest score first, ignoring extra attempts and ungraded work', () => {
  const rows = [
    ...[50, 51, 49, 48].map((p, i) => row('low@x.org', `T${i}`, i + 1, p)),
    ...[60, 59, 58, 57].map((p, i) => row('mid@x.org', `T${i}`, i + 1, p)),
    ...[40, 50, 60, 70].map((p, i) => row('up@x.org', `T${i}`, i + 1, p)),
    ...[90, 90, 90, 90].map((p, i) => row('ok@x.org', `T${i}`, i + 1, p)),
    ...[30, 30, 30].map((p, i) => row('few@x.org', `T${i}`, i + 1, p)),
    ...[50, 50, 50, 50].map((p, i) => row('x@x.org', `T${i}`, i + 1, p, { status: 'Extra attempt' })),
    ...[50, 50, 50, 50].map((p, i) => row('ng@x.org', `T${i}`, i + 1, p, { status: 'Needs grading' })),
  ];
  const out = stalledStudents(rows);
  assert.deepEqual(out.map((s) => s.email), ['low@x.org', 'mid@x.org']);
  assert.equal(out[0].latest, 48);
  assert.ok(out[0].slope <= 0);
  assert.deepEqual(out[0].scores, [50, 51, 49, 48]);
  assert.equal(stalledStudents(rows, { passingFor: () => 55 }).length, 1);
  assert.deepEqual(stalledStudents(null), []);
});

test('correction settings default to off and clamp the credit', () => {
  assert.deepEqual(correctionSettings({}), { enabled: false, maxCreditBack: 50 });
  assert.deepEqual(correctionSettings({ corrections: { enabled: true, maxCreditBack: 150 } }), { enabled: true, maxCreditBack: 100 });
  assert.deepEqual(correctionSettings({ corrections: { enabled: true, maxCreditBack: -5 } }), { enabled: true, maxCreditBack: 0 });
  assert.equal(correctionSettings(null).enabled, false);
  assert.equal(correctionSettings({ corrections: { enabled: 'yes' } }).enabled, false);
});

test('credit back is the missed points times the allowed share', () => {
  assert.equal(creditFor([{ pointsPossible: 2, pointsEarned: 0 }, { pointsPossible: 4, pointsEarned: 3 }], 50), 1.5);
  assert.equal(creditFor([{ pointsPossible: 2, pointsEarned: 2 }], 100), 0);
  assert.equal(creditFor([{ pointsPossible: 2, pointsEarned: 0 }], 0), 0);
  assert.equal(creditFor([{ pointsPossible: 2, pointsEarned: 0 }], 500), 2);
  assert.equal(creditFor(null, 50), 0);
});

test('a correction needs an explanation per question', () => {
  assert.equal(validateCorrection([]).length, 1);
  assert.equal(validateCorrection([{ key: 'a', explanation: 'too short' }]).length, 1);
  assert.deepEqual(validateCorrection([{ key: 'a', explanation: 'I forgot to convert units first.' }]), []);
  assert.equal(validateCorrection([{ key: 'a', explanation: '          ' }])[0].key, 'a');
});

test('portfolio totals', () => {
  const s = growthSeries([res('A', 1, 60), res('B', 2, 80)]);
  const t = portfolioTotals({ results: [1, 2, 3], series: s, skills: { a: { level: 'mastered' }, b: { level: 'developing' }, c: { level: 'proficient' } },
    corrections: [{ status: 'approved', creditPoints: 1.5 }, { status: 'pending', creditPoints: 0 }, { status: 'approved', creditPoints: 0.5 }], sessions: [{}], badges: [1, 2] });
  assert.deepEqual(t, { tests: 3, scored: 2, average: 70, best: 80, latest: 80, mastered: 1, proficient: 1, developing: 1, correctionsSent: 3, correctionsApproved: 2, creditBack: 2, sessions: 1, badges: 2 });
  assert.equal(portfolioTotals().average, null);
});

test('semester start and period filter', async () => {
  const { semesterStart, inPeriod } = await import('../../js/lib/portfolio.js');
  assert.equal(semesterStart(new Date(2026, 8, 15).getTime()), '2026-08-01');
  assert.equal(semesterStart(new Date(2026, 2, 3).getTime()), '2026-01-01');
  assert.equal(semesterStart(new Date(2026, 6, 31).getTime()), '2026-01-01');
  const list = [{ at: new Date(2026, 0, 5, 12).getTime() }, { at: new Date(2026, 0, 31, 23, 30).getTime() }, { at: new Date(2026, 1, 1, 0, 30).getTime() }];
  assert.equal(inPeriod(list, '2026-01-01', '2026-01-31').length, 2);
  assert.equal(inPeriod(list, '2026-01-31', '').length, 2);
  assert.equal(inPeriod(list, '', '').length, 3);
  assert.equal(inPeriod(null, '', '').length, 0);
});

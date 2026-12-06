import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowDays, hourRange, placement, offOn, minutesBetween } from '../../js/lib/cs-time.js';
import { isAtRiskScore } from '../../js/views/admin/stats.js';

test('windowDays gives 7 consecutive dates across a month end', () => {
  assert.deepEqual(windowDays('2026-11-28'), ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
});
test('hourRange and placement', () => {
  const a = { start: new Date(2026, 10, 19, 15, 30).toISOString(), end: new Date(2026, 10, 19, 16, 0).toISOString() };
  const b = { start: new Date(2026, 10, 20, 16, 0).toISOString(), end: new Date(2026, 10, 20, 17, 15).toISOString() };
  assert.deepEqual(hourRange([a, b]), { first: 15, last: 18 });
  assert.deepEqual(hourRange([]), { first: 15, last: 18 });
  assert.deepEqual(placement(a, 15), { start: 30, dur: 30 });
  assert.equal(minutesBetween(b.start, b.end), 75);
});
test('offOn ignores plain events', () => {
  const ev = [{ type: 'event', start_date: '2026-11-19', end_date: '2026-11-19' }, { type: 'holiday', title: 'Break', start_date: '2026-11-25', end_date: '2026-11-27' }];
  assert.equal(offOn('2026-11-19', ev), null);
  assert.equal(offOn('2026-11-26', ev).title, 'Break');
});
test('isAtRiskScore: below 70 or below pass mark', () => {
  assert.equal(isAtRiskScore(69.9), true);
  assert.equal(isAtRiskScore(70), false);
  assert.equal(isAtRiskScore(75, 80), true);
  assert.equal(isAtRiskScore(null, 80), false);
});

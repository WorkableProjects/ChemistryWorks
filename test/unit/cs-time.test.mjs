import { test } from 'node:test';
import assert from 'node:assert/strict';
// Daylight-saving tests need a zone that has it; the other tests here use local-time Dates and do not care.
process.env.TZ = 'America/Los_Angeles';
import { windowDays, hourRange, placement, offOn, minutesBetween, localDate, fmtLength, parseClock, clockStr, validateRange, fitsInDay, snapTo, dragStep,
  buildTimes, clampMove, resizeLength, parseWhen, layoutBanners, isPresetLength, SLOT_MIN, SLOT_MAX } from '../../js/lib/cs-time.js';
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

// ----- daylight saving (US: starts Sun Mar 8 2026, ends Sun Nov 1 2026) -----
const hm = (iso) => { const d = new Date(iso); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
test('the zone for these tests really changes its offset', () => {
  assert.equal(new Date(2026, 2, 7, 12).getTimezoneOffset(), 480);
  assert.equal(new Date(2026, 2, 9, 12).getTimezoneOffset(), 420);
  assert.equal(new Date(2026, 10, 1, 12).getTimezoneOffset(), 480);
});
test('windowDays has no skipped or repeated date across the March and November changes', () => {
  assert.deepEqual(windowDays('2026-03-07'), ['2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13']);
  assert.deepEqual(windowDays('2026-10-31'), ['2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']);
});
test('a weekly series keeps its clock time across the March change, and the stored instants shift by an hour', () => {
  const t = buildTimes({ dates: ['2026-03-02', '2026-03-09'], startMin: 15 * 60 + 30, len: 45 });
  assert.deepEqual(t.map((x) => hm(x.start)), ['15:30', '15:30']);
  assert.deepEqual(t.map((x) => hm(x.end)), ['16:15', '16:15']);
  assert.equal(t[0].start, '2026-03-02T23:30:00.000Z'); // PST
  assert.equal(t[1].start, '2026-03-09T22:30:00.000Z'); // PDT: one hour earlier in UTC
  assert.equal(minutesBetween(t[1].start, t[1].end), 45);
});
test('a weekly series keeps its clock time across the November change', () => {
  const t = buildTimes({ dates: ['2026-10-26', '2026-11-02'], startMin: 16 * 60, len: 60 });
  assert.deepEqual(t.map((x) => hm(x.start)), ['16:00', '16:00']);
  assert.equal(t[0].start, '2026-10-26T23:00:00.000Z'); // PDT
  assert.equal(t[1].start, '2026-11-03T00:00:00.000Z'); // PST (next UTC day)
});
test('sessions before and after the change land on the same grid rows and dates', () => {
  const before = { start: new Date(2026, 2, 6, 15, 30).toISOString(), end: new Date(2026, 2, 6, 16, 0).toISOString() };
  const after = { start: new Date(2026, 2, 9, 15, 30).toISOString(), end: new Date(2026, 2, 9, 16, 0).toISOString() };
  assert.deepEqual(placement(before, 15), { start: 30, dur: 30 });
  assert.deepEqual(placement(after, 15), { start: 30, dur: 30 });
  assert.equal(localDate(before.start), '2026-03-06');
  assert.equal(localDate(after.start), '2026-03-09');
  assert.deepEqual(hourRange([before, after]), { first: 15, last: 16 });
});
test('back-to-back sessions on the change day itself are consecutive', () => {
  const t = buildTimes({ dates: ['2026-03-08'], startMin: 15 * 60, len: 30, count: 3, gap: 5 });
  assert.deepEqual(t.map((x) => hm(x.start)), ['15:00', '15:35', '16:10']);
  assert.equal(localDate(t[0].start), '2026-03-08');
});
test('length is elapsed time: a session over the spring-forward gap is 60 real minutes, over fall-back 60 too', () => {
  const springStart = new Date(2026, 2, 8, 1, 30).toISOString(), springEnd = new Date(2026, 2, 8, 3, 30).toISOString();
  assert.equal(minutesBetween(springStart, springEnd), 60);
  assert.equal(minutesBetween('2026-11-01T08:30:00Z', '2026-11-01T09:30:00Z'), 60);
});
test('the day of an item near midnight is its local day, not its UTC day', () => {
  assert.equal(localDate('2026-03-09T06:30:00Z'), '2026-03-08'); // 11:30 PM PDT on the 8th
  assert.equal(localDate('2026-11-02T07:30:00Z'), '2026-11-01'); // 11:30 PM PST on the 1st
});

// ----- custom range (#57) -----
test('parseClock, clockStr and fmtLength', () => {
  assert.equal(parseClock('15:10'), 15 * 60 + 10);
  assert.equal(parseClock('9:05'), 545);
  assert.equal(parseClock(''), null);
  assert.equal(parseClock('24:00'), null);
  assert.equal(parseClock('12:60'), null);
  assert.equal(clockStr(15 * 60 + 10), '15:10');
  assert.equal(clockStr(5), '00:05');
  assert.equal(fmtLength(75), '1 hr 15 min');
  assert.equal(fmtLength(60), '1 hr');
  assert.equal(fmtLength(45), '45 min');
  assert.equal(fmtLength(240), '4 hr');
  assert.equal(fmtLength(0), '0 min');
});
test('validateRange: 5 minutes to 4 hours, end after start, same day', () => {
  assert.deepEqual(validateRange(15 * 60 + 10, 16 * 60 + 25), { ok: true, mins: 75 });
  assert.equal(validateRange(900, 900).error, 'end_before_start');
  assert.equal(validateRange(900, 840).error, 'end_before_start'); // 23:00 to 01:00 reads as an end before the start: no crossing midnight
  assert.equal(validateRange(900, 903).error, 'too_short');
  assert.equal(validateRange(900, 900 + SLOT_MIN).ok, true);
  assert.equal(validateRange(900, 900 + SLOT_MAX).ok, true);
  assert.equal(validateRange(900, 900 + SLOT_MAX + 5).error, 'too_long');
  assert.equal(validateRange(null, 900).error, 'missing');
  assert.equal(validateRange(900, NaN).error, 'missing');
  assert.match(validateRange(900, 800).message, /after the start/);
});
test('fitsInDay and preset lengths', () => {
  assert.equal(fitsInDay(23 * 60, 60), true);
  assert.equal(fitsInDay(23 * 60 + 30, 60), false);
  assert.equal(isPresetLength(60), true);
  assert.equal(isPresetLength(75), false);
});
test('buildTimes: every date and back-to-back session keeps the same clock times (3:10 to 4:25 PM)', () => {
  const t = buildTimes({ dates: ['2026-11-23', '2026-11-25'], startMin: 15 * 60 + 10, len: 75 });
  assert.equal(t.length, 2);
  assert.deepEqual(t.map((x) => [hm(x.start), hm(x.end)]), [['15:10', '16:25'], ['15:10', '16:25']]);
  const g = buildTimes({ dates: ['2026-11-23'], startMin: 15 * 60 + 10, len: 25, count: 3, gap: 5 });
  assert.deepEqual(g.map((x) => hm(x.start)), ['15:10', '15:40', '16:10']);
});

// ----- grid drags -----
test('dragStep is 15 minutes, or 5 with Alt; snapTo rounds to the step', () => {
  assert.equal(dragStep(false), 15);
  assert.equal(dragStep(true), 5);
  assert.equal(snapTo(68, 15), 75);
  assert.equal(snapTo(68, 5), 70);
  assert.equal(snapTo(67, 5), 65);
});
test('moving a block near the grid edges is clamped inside the grid', () => {
  assert.equal(clampMove(-40, 30, 600), 0);
  assert.equal(clampMove(590, 30, 600), 570);
  assert.equal(clampMove(120, 30, 600), 120);
});
test('resizing: at least one step, at most 4 hours, never past the grid end', () => {
  assert.equal(resizeLength(60, 50, 15, 600), 15);
  assert.equal(resizeLength(60, 200, 15, 600), 140);
  assert.equal(resizeLength(60, 900, 15, 600), 240); // 4 h cap
  assert.equal(resizeLength(500, 900, 15, 600), 100); // grid end
  assert.equal(resizeLength(60, 100, 5, 600), 40);
});

// ----- palette dates (#65) -----
const WED = new Date(2026, 10, 18, 10, 30); // Wed Nov 18 2026
const dayOf = (q) => { const d = parseWhen(q, WED); return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null; };
test('parseWhen: today, tomorrow, weekdays, next weekday', () => {
  assert.equal(dayOf('today'), '2026-11-18');
  assert.equal(dayOf('tomorrow'), '2026-11-19');
  assert.equal(dayOf('Tomorrow '), '2026-11-19');
  assert.equal(dayOf('yesterday'), '2026-11-17');
  assert.equal(dayOf('fri'), '2026-11-20');
  assert.equal(dayOf('wed'), '2026-11-18');
  assert.equal(dayOf('mon'), '2026-11-23');
  assert.equal(dayOf('next mon'), '2026-11-23');
  assert.equal(dayOf('next wed'), '2026-11-25');
  assert.equal(dayOf('this fri'), '2026-11-20');
  assert.equal(dayOf('Monday'), '2026-11-23');
  assert.equal(dayOf('next week'), '2026-11-23');
  assert.equal(dayOf('in 3 days'), '2026-11-21');
  assert.equal(dayOf('in 2 weeks'), '2026-12-02');
});
test('parseWhen: numeric and written dates; past dates roll to next year; nonsense is null', () => {
  assert.equal(dayOf('12/15'), '2026-12-15');
  assert.equal(dayOf('12/15/2027'), '2027-12-15');
  assert.equal(dayOf('12/15/27'), '2027-12-15');
  assert.equal(dayOf('2026-12-15'), '2026-12-15');
  assert.equal(dayOf('dec 15'), '2026-12-15');
  assert.equal(dayOf('Dec. 15'), '2026-12-15');
  assert.equal(dayOf('december 15 2027'), '2027-12-15');
  assert.equal(dayOf('15 dec'), '2026-12-15');
  assert.equal(dayOf('jan 3'), '2027-01-03');
  assert.equal(dayOf('2/30'), null);
  assert.equal(dayOf('13/1'), null);
  assert.equal(dayOf('xyz'), null);
  assert.equal(dayOf(''), null);
  assert.equal(dayOf('ma'), null);
});

// ----- multi-day banners across week and month boundaries (#65) -----
const keysFrom = (start, n) => Array.from({ length: n }, (_, i) => { const [y, m, d] = start.split('-').map(Number); return localDate(new Date(y, m - 1, d + i)); });
test('layoutBanners: an event across a week boundary continues into the next week', () => {
  const finals = { id: 'f', title: 'Finals', start_date: '2026-12-10', end_date: '2026-12-16' };
  const w1 = layoutBanners([finals], keysFrom('2026-12-06', 7)); // Sun Dec 6 to Sat Dec 12
  const w2 = layoutBanners([finals], keysFrom('2026-12-13', 7)); // Sun Dec 13 to Sat Dec 19
  assert.deepEqual(w1.map((b) => [b.from, b.to, b.contFrom, b.contTo]), [[4, 6, false, true]]);
  assert.deepEqual(w2.map((b) => [b.from, b.to, b.contFrom, b.contTo]), [[0, 3, true, false]]);
  assert.deepEqual(layoutBanners([finals], keysFrom('2026-12-20', 7)), []);
});
test('layoutBanners: a break across a month boundary shows in both months; overlapping events take separate lanes', () => {
  const brk = { id: 'b', start_date: '2026-12-22', end_date: '2027-01-04' };
  const day = { id: 'd', start_date: '2026-12-31', end_date: '2026-12-31' };
  const wk = layoutBanners([day, brk], keysFrom('2026-12-27', 7)); // Dec 27 to Jan 2
  assert.equal(wk.length, 2);
  const b = wk.find((x) => x.e.id === 'b'), d = wk.find((x) => x.e.id === 'd');
  assert.deepEqual([b.from, b.to, b.contFrom, b.contTo, b.lane], [0, 6, true, true, 0]);
  assert.deepEqual([d.from, d.to, d.lane], [4, 4, 1]);
  const jan = layoutBanners([brk], keysFrom('2027-01-03', 7));
  assert.deepEqual(jan.map((x) => [x.from, x.to, x.contFrom, x.contTo]), [[0, 1, true, false]]);
});
test('layoutBanners: events with no end date count as one day; lanes are reused once free', () => {
  const a = { id: 'a', start_date: '2026-11-16' };
  const c = { id: 'c', start_date: '2026-11-18', end_date: '2026-11-19' };
  const out = layoutBanners([a, c], keysFrom('2026-11-15', 7));
  assert.deepEqual(out.map((x) => [x.e.id, x.from, x.to, x.lane]), [['a', 1, 1, 0], ['c', 3, 4, 0]]);
});

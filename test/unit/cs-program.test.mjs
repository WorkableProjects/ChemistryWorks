import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'America/Los_Angeles';
import { makeSeriesId, parseTopics, isBlockedDay, splitBlocked, seriesFrom, seriesImpact, topicMatches, sortByMatch, pickTopic, noShowMessage, bookingNote,
  attendanceCounts, needsLog, fmtHours, monthLabel, csvCell, hoursCsv, rowsBetween, sumMinutes, onboardingState, ONBOARDING, groupResources, practiceLink,
  barPercents, fmtChange } from '../../js/lib/cs-program.js';

const at = (y, m, d, h = 16) => new Date(y, m - 1, d, h).toISOString();

test('series ids are accepted by the backend pattern', () => {
  const id = makeSeriesId(() => 0.5, () => 1_700_000_000_000);
  assert.match(id, /^sr-[a-z0-9-]{4,40}$/);
  assert.notEqual(makeSeriesId(), makeSeriesId());
});

test('parseTopics: trims, drops blanks and case-insensitive duplicates', () => {
  assert.deepEqual(parseTopics(' Moles\nGas  laws, moles ;\n\nTitration'), ['Moles', 'Gas laws', 'Titration']);
  assert.deepEqual(parseTopics(''), []);
  assert.equal(parseTopics(Array.from({ length: 60 }, (_, i) => `t${i}`).join('\n')).length, 40);
});

test('holiday and day-off skipping for a repeating series', () => {
  const events = [
    { type: 'holiday', start_date: '2026-11-26', end_date: '2026-11-27' },
    { type: 'dayoff', start_date: '2026-12-03', end_date: '2026-12-03', tutor_email: 'ana@x.org' },
    { type: 'event', start_date: '2026-12-10', end_date: '2026-12-10' },
  ];
  assert.equal(isBlockedDay(at(2026, 11, 26), ['ana@x.org'], events), true);
  assert.equal(isBlockedDay(at(2026, 12, 3), ['ana@x.org'], events), true);
  assert.equal(isBlockedDay(at(2026, 12, 3), ['ana@x.org', 'ben@x.org'], events), false, 'a co-tutor is still free');
  assert.equal(isBlockedDay(at(2026, 12, 10), ['ana@x.org'], events), false, 'an event does not block');
  const list = [19, 26].map((d) => ({ start: at(2026, 11, d) })).concat([{ start: at(2026, 12, 3) }, { start: at(2026, 12, 10) }]);
  const { keep, skipped } = splitBlocked(list, events, 'ana@x.org');
  assert.equal(keep.length, 2);
  assert.deepEqual(skipped, ['2026-11-26', '2026-12-03']);
});

test('seriesFrom and seriesImpact', () => {
  const slots = [
    { id: 'a', series_id: 'sr-1', start: '2026-11-19T16:00:00Z', status: 'open' }, { id: 'b', series_id: 'sr-1', start: '2026-11-26T16:00:00Z', status: 'open' },
    { id: 'c', series_id: 'sr-1', start: '2026-12-03T16:00:00Z', status: 'cancelled' }, { id: 'd', series_id: 'sr-1', start: '2026-12-10T16:00:00Z', status: 'open' },
    { id: 'e', series_id: 'sr-2', start: '2026-12-10T16:00:00Z', status: 'open' }, { id: 'f', series_id: '', start: '2026-12-10T16:00:00Z', status: 'open' },
  ];
  assert.deepEqual(seriesFrom(slots, slots[1]).map((s) => s.id), ['b', 'd']);
  assert.deepEqual(seriesFrom(slots, slots[5]).map((s) => s.id), ['f']);
  assert.deepEqual(seriesImpact(slots, slots[0], (s) => (s.id === 'b' ? 2 : 0)), { total: 3, withStudents: 1 });
});

test('topic matching and sorting', () => {
  assert.equal(topicMatches(['Moles', 'Gas laws'], 'gas laws'), true);
  assert.equal(topicMatches(['Moles'], ''), false);
  assert.equal(topicMatches([], 'Moles'), false);
  const list = [{ id: 1, start: '1' }, { id: 2, start: '2' }, { id: 3, start: '3' }];
  const topics = { 1: [], 2: ['Moles'], 3: ['moles'] };
  assert.deepEqual(sortByMatch(list, 'Moles', (s) => topics[s.id]).map((s) => s.id), [2, 3, 1]);
  assert.deepEqual(sortByMatch(list, '', (s) => topics[s.id]).map((s) => s.id), [1, 2, 3]);
  assert.equal(pickTopic('GAS LAWS', ['Moles', 'Gas laws']), 'Gas laws');
  assert.equal(pickTopic('something else', ['Moles']), '');
  assert.equal(bookingNote('Moles', 'stuck on molar mass'), 'Moles — stuck on molar mass');
  assert.equal(bookingNote('', ' hi '), 'hi');
});

test('no-show message is plain and counts correctly', () => {
  assert.match(noShowMessage(3, 3), /3 booked sessions/);
  assert.match(noShowMessage(1, 1), /1 booked session this/);
});

test('attendance counts and sessions that need notes', () => {
  assert.deepEqual(attendanceCounts([{ attendance: 'attended' }, { attendance: 'late' }, { attendance: 'no_show' }, { attendance: '' }]), { attended: 1, late: 1, noShow: 1, unlogged: 1 });
  const now = Date.UTC(2026, 10, 18, 12);
  const s = (end, students) => ({ slot: { end: new Date(end).toISOString() }, students });
  const out = needsLog([s(now - 3600000, [{ attendance: '' }]), s(now - 3600000, [{ attendance: 'attended' }]), s(now + 3600000, [{ attendance: '' }]), s(now - 3600000, [])], now);
  assert.equal(out.length, 1);
});

test('hours formatting and CSV', () => {
  assert.equal(fmtHours(90), '1.5 h');
  assert.equal(fmtHours(45), '0.75 h');
  assert.equal(fmtHours(0), '0 h');
  assert.equal(monthLabel('2026-11'), 'November 2026');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('-1+1'), "'-1+1");
  assert.equal(csvCell(null), '');
  const csv = hoursCsv([{ name: 'Ana, A.', email: 'a@x.org', rows: [{ date: '2026-11-10', start: '2026-11-10T16:00:00Z', end: '2026-11-10T17:30:00Z', minutes: 90, students: 2, location: 'Rm 1' }] }]);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Tutor,Email,Date/);
  assert.match(lines[1], /^"Ana, A\.",a@x\.org,2026-11-10,/);
  assert.match(lines[1], /,90,1\.5,2,Rm 1$/);
  const t = { rows: [{ date: '2026-10-01', minutes: 60 }, { date: '2026-11-01', minutes: 30 }, { date: '2026-12-01', minutes: 45 }] };
  assert.equal(sumMinutes(rowsBetween(t, '2026-11-01', '2026-12-31')), 75);
  assert.equal(rowsBetween(t, '', '').length, 3);
});

test('onboarding checklist has 5 to 6 items and tracks done and dismissed', () => {
  assert.ok(ONBOARDING.length >= 5 && ONBOARDING.length <= 6);
  const st = onboardingState({ onboarding: { done: ['profile', 'slot'], dismissed: false } });
  assert.deepEqual([st.doneCount, st.total, st.dismissed], [2, ONBOARDING.length, false]);
  assert.equal(onboardingState({ onboarding: { dismissed: true } }).dismissed, true);
  assert.equal(onboardingState(null).doneCount, 0);
});

test('resources group by topic with the asked topic first and General last', () => {
  const list = [{ topic: '', title: 'x' }, { topic: 'Moles', title: 'a' }, { topic: 'moles', title: 'b' }, { topic: 'Acids', title: 'c' }];
  assert.deepEqual(groupResources(list).map((g) => [g.topic, g.items.length]), [['Acids', 1], ['Moles', 2], ['General', 1]]);
  assert.equal(groupResources(list, 'moles')[0].topic, 'Moles');
});

test('practice link opens Skills with the topic', () => {
  assert.equal(practiceLink('https://x.org/ChemistryWorks/?admin=true#scheduler', 'Gas laws'), 'https://x.org/ChemistryWorks/?view=skills&practice=Gas+laws');
});

test('analytics helpers', () => {
  assert.deepEqual(barPercents([{ sessions: 4 }, { sessions: 2 }, { sessions: 0 }]), [100, 50, 0]);
  assert.deepEqual(barPercents([]), []);
  assert.equal(fmtChange(20), '+20 points');
  assert.equal(fmtChange(-3.5), '-3.5 points');
  assert.equal(fmtChange(null), 'not enough data');
});

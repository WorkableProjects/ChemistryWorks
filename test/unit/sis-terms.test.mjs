// ChemSIS terms (js/lib/sis/terms.js): BUSD 2026-27 semesters, one sheet per semester.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TERMS, termById, termFor, activeTerm, inTerm, ymd } from '../../js/lib/sis/terms.js';

test('TERMS: two frozen BUSD semesters', () => {
  assert.deepEqual(TERMS.map((t) => [t.id, t.label, t.start, t.end]), [
    ['s1', 'Semester 1', '2026-08-06', '2026-12-18'], ['s2', 'Semester 2', '2027-01-11', '2027-06-03'],
  ]);
  assert.ok(Object.isFrozen(TERMS) && TERMS.every(Object.isFrozen));
  assert.equal(termById('s2').label, 'Semester 2');
  assert.equal(termById('q1'), null);
  assert.equal(termById(''), null);
});

test('termFor: ends are inclusive, gaps and summer are null', () => {
  assert.equal(termFor('2026-08-05'), null);
  assert.equal(termFor('2026-08-06').id, 's1');
  assert.equal(termFor('2026-12-18').id, 's1');
  assert.equal(termFor(new Date(2026, 11, 18)).id, 's1');
  assert.equal(termFor('2026-12-19'), null);
  assert.equal(termFor('2027-01-10'), null);
  assert.equal(termFor('2027-01-11').id, 's2');
  assert.equal(termFor('2027-01-11T08:00:00').id, 's2');
  assert.equal(termFor('2027-06-03').id, 's2');
  assert.equal(termFor('2027-06-04'), null);
  assert.equal(termFor(null), null);
  assert.equal(termFor('2026-08-06', [{ id: 'X', start: '2026-08-01', end: '2026-08-09' }]).id, 'X');
  assert.equal(inTerm('2026-12-18T23:00:00', TERMS[0]), true);
  assert.equal(inTerm(undefined, TERMS[0]), false);
  assert.equal(ymd(new Date(2026, 0, 5)), '2026-01-05');
});

test('activeTerm: by date, with the status and days left', () => {
  const at = (today, settingTerm = '') => activeTerm({ settingTerm, today });
  let a = at('2026-12-12');
  assert.deepEqual([a.term.id, a.status, a.daysLeft], ['s1', 'current', 6]);
  a = at('2026-12-18');
  assert.deepEqual([a.term.id, a.status, a.daysLeft], ['s1', 'current', 0], 'Dec 18 is still current');
  a = at('2026-08-06');
  assert.deepEqual([a.term.id, a.status], ['s1', 'current']);
  assert.equal(a.daysLeft, 134);
  a = at('2026-12-19');
  assert.deepEqual([a.term.id, a.status, a.daysLeft], ['s1', 'ended', null], 'Dec 19 is ended');
  a = at('2027-01-11');
  assert.deepEqual([a.term.id, a.status], ['s2', 'current'], 'Jan 11 is Semester 2 by date');
  a = at('2027-06-03');
  assert.deepEqual([a.term.id, a.status, a.daysLeft], ['s2', 'current', 0]);
});

test('activeTerm: in a gap, the most recent term that has ended; before the year, the first term', () => {
  for (const d of ['2026-12-19', '2026-12-25', '2027-01-10']) {
    const a = activeTerm({ today: d });
    assert.deepEqual([a.term.id, a.status], ['s1', 'ended'], d);
  }
  let a = activeTerm({ today: '2026-07-01' });
  assert.deepEqual([a.term.id, a.status], ['s1', 'upcoming']);
  a = activeTerm({ today: '2026-08-05' });
  assert.deepEqual([a.term.id, a.status, a.daysLeft], ['s1', 'upcoming', null]);
  a = activeTerm({ today: '2027-06-04' });
  assert.deepEqual([a.term.id, a.status], ['s2', 'ended'], 'after the last term: the last one, ended');
});

test('activeTerm: the sheet setting wins over the date', () => {
  let a = activeTerm({ settingTerm: 's2', today: '2027-01-05' });
  assert.deepEqual([a.term.id, a.status], ['s2', 'upcoming']);
  a = activeTerm({ settingTerm: 's1', today: '2027-02-01' });
  assert.deepEqual([a.term.id, a.status], ['s1', 'ended']);
  a = activeTerm({ settingTerm: 'nope', today: '2027-02-01' });
  assert.equal(a.term.id, 's2', 'an unknown setting falls back to the date');
  a = activeTerm({ settingTerm: '', today: '2026-10-01', terms: [{ id: 'x', label: 'X', start: '2026-09-01', end: '2026-10-31' }] });
  assert.equal(a.term.id, 'x');
});

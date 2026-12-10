// Gradebook backend (apps-script/Gradebook.gs): getGradebook, saveGradebookSettings, saveGradebookCell, getLatePolicy.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas, plain } from './helpers/gas.mjs';

let g, cls, asg;
beforeEach(() => {
  g = makeGas();
  cls = g.A({ action: 'saveClass', cls: { name: 'P1', emails: ['ada@x.org', 'ben@x.org'] } }).cls;
  g.A({ action: 'publishTest', test: { code: 'T1', title: 'Test T1', questions: [{ id: 'q1', type: 'truefalse', text: 'x', correctAnswer: true }] } });
  asg = g.A({ action: 'saveAssignment', assignment: { classId: cls.id, testCode: 'T1', title: 'Quiz', dueAt: '2026-11-10T20:00:00Z' } }).assignment;
});

const save = (settings, classId = cls.id) => g.A({ action: 'saveGradebookSettings', classId, settings });
const cell = (email, c, aid = asg.id) => g.A({ action: 'saveGradebookCell', classId: cls.id, email, assignmentId: aid, cell: c });

test('every gradebook admin action needs an admin', () => {
  const bodies = [{ action: 'getGradebook', classId: cls.id }, { action: 'saveGradebookSettings', classId: cls.id, settings: {} },
    { action: 'saveGradebookCell', classId: cls.id, email: 'ada@x.org', assignmentId: asg.id, cell: { excused: true } }];
  for (const b of bodies) {
    assert.equal(g.post(b).error, 'unauthorized', b.action);
    assert.equal(g.post({ ...b, idToken: g.login('ada@x.org') }).result, 'error', `${b.action} with a student token`);
  }
  assert.equal(g.rows('Gradebook').length, 0);
  assert.equal(g.rows('GradebookOverrides').length, 0);
});

test('getGradebook returns defaults for a class with nothing saved, and rejects unknown classes', () => {
  const r = g.A({ action: 'getGradebook', classId: cls.id });
  assert.equal(r.result, 'success');
  assert.equal(r.saved, false);
  assert.deepEqual(plain(r.settings.categories), []);
  assert.equal(r.settings.mode, 'points');
  assert.equal(r.settings.latePolicy.percentPerDay, 0);
  assert.equal(r.settings.scale[0].letter, 'A+');
  assert.deepEqual(plain(r.overrides), {});
  assert.equal(g.A({ action: 'getGradebook', classId: 'nope' }).error, 'unknown_class');
  assert.equal(g.A({ action: 'getGradebook' }).error, 'invalid_request');
  assert.equal(g.A({ action: 'getGradebook', classId: 'bad id!' }).error, 'invalid_request');
});

test('saveGradebookSettings stores one row per class and getGradebook reads it back', () => {
  const settings = {
    categories: [{ id: 'tests', name: 'Tests', weight: 50, dropLowest: 1 }, { id: 'labs', name: 'Labs', weight: 30 }, { id: 'prac', name: 'Practice', weight: 20 }],
    assignmentCategory: { [asg.id]: 'tests' }, latePolicy: { percentPerDay: 10, cap: 50, graceHours: 2 }, mode: 'points',
  };
  const r = save(settings);
  assert.equal(r.result, 'success');
  assert.equal(g.rows('Gradebook').length, 1);
  save({ ...settings, mode: 'standards' });
  assert.equal(g.rows('Gradebook').length, 1, 'updates in place');
  const back = g.A({ action: 'getGradebook', classId: cls.id });
  assert.equal(back.saved, true);
  assert.equal(back.settings.mode, 'standards');
  assert.deepEqual(plain(back.settings.categories).map((c) => [c.id, c.weight, c.dropLowest]), [['tests', 50, 1], ['labs', 30, 0], ['prac', 20, 0]]);
  assert.deepEqual(plain(back.settings.assignmentCategory), { [asg.id]: 'tests' });
  assert.deepEqual(plain(back.settings.latePolicy), { percentPerDay: 10, cap: 50, graceHours: 2 });
});

test('saveGradebookSettings sanitises everything', () => {
  const r = save({
    categories: [{ id: 'a', name: '  Tests  ', weight: 150, dropLowest: 99 }, { id: 'a', name: '', weight: 50, dropLowest: -3 }, 'junk', { name: 'N', weight: 'x' }],
    assignmentCategory: { [asg.id]: 'a', other: 'ghost', 'bad id': 'a' },
    latePolicy: { percentPerDay: 900, cap: -1, graceHours: 5000 },
    scale: [{ letter: 'B', min: 80 }, { letter: 'A', min: 150 }, { letter: 'B', min: 70 }, { letter: '', min: 10 }, { letter: 'Q', min: 'x' }],
    mode: 'nonsense',
  });
  assert.equal(r.result, 'success');
  const s = plain(r.settings);
  assert.equal(s.categories.length, 3, 'junk row dropped');
  assert.equal(s.categories[0].name, 'Tests');
  assert.equal(s.categories[0].dropLowest, 5);
  assert.equal(s.categories[1].dropLowest, 0);
  assert.equal(s.categories[1].name, 'Category 2');
  assert.equal(new Set(s.categories.map((c) => c.id)).size, 3, 'ids are unique');
  assert.equal(Math.round(s.categories.reduce((a, c) => a + c.weight, 0) * 10) / 10, 100, 'weights normalised to 100');
  assert.ok(s.categories.every((c) => c.weight >= 0 && c.weight <= 100));
  assert.deepEqual(s.assignmentCategory, { [asg.id]: 'a' });
  assert.deepEqual(s.latePolicy, { percentPerDay: 100, cap: 0, graceHours: 720 });
  assert.deepEqual(s.scale.map((x) => [x.letter, x.min]), [['A', 100], ['B', 80], ['F', 0]]);
  assert.equal(s.mode, 'points');
});

test('weights that already add up to 100 are kept, and all-zero weights stay zero', () => {
  const a = plain(save({ categories: [{ id: 'x', name: 'X', weight: 60 }, { id: 'y', name: 'Y', weight: 40 }] }).settings.categories);
  assert.deepEqual(a.map((c) => c.weight), [60, 40]);
  const z = plain(save({ categories: [{ id: 'x', name: 'X', weight: 0 }, { id: 'y', name: 'Y', weight: 0 }] }).settings.categories);
  assert.deepEqual(z.map((c) => c.weight), [0, 0]);
});

test('saveGradebookSettings validates its input', () => {
  assert.equal(save({}, 'nope').error, 'unknown_class');
  assert.equal(g.A({ action: 'saveGradebookSettings', classId: cls.id }).error, 'invalid_request');
  assert.equal(g.A({ action: 'saveGradebookSettings', classId: cls.id, settings: 'x' }).error, 'invalid_request');
  assert.equal(g.rows('Gradebook').length, 0);
  // Caps the number of categories and scale entries
  const many = Array.from({ length: 40 }, (_, i) => ({ name: `C${i}`, weight: 1 }));
  assert.equal(plain(save({ categories: many }).settings.categories).length, 12);
  const scale = Array.from({ length: 60 }, (_, i) => ({ letter: `L${i}`, min: i }));
  assert.ok(plain(save({ scale }).settings.scale).length <= 21);
});

test('saveGradebookCell stores, replaces and clears a teacher override', () => {
  let r = cell('Ada@X.org', { score: 88.456, excused: false, late: false, extra: 'ignored' });
  assert.equal(r.result, 'success');
  assert.deepEqual(plain(r.cell), { score: 88.46, late: false });
  assert.equal(g.rows('GradebookOverrides').length, 1);
  assert.deepEqual(plain(g.A({ action: 'getGradebook', classId: cls.id }).overrides), { 'ada@x.org': { [asg.id]: { score: 88.46, late: false } } });
  r = cell('ada@x.org', { excused: true });
  assert.deepEqual(plain(r.cell), { excused: true });
  assert.equal(g.rows('GradebookOverrides').length, 1, 'same cell is updated in place');
  assert.deepEqual(plain(g.A({ action: 'getGradebook', classId: cls.id }).overrides), { 'ada@x.org': { [asg.id]: { excused: true } } });
  r = cell('ada@x.org', {});
  assert.deepEqual(plain(r.cell), {});
  assert.deepEqual(plain(g.A({ action: 'getGradebook', classId: cls.id }).overrides), {});
  cell('ben@x.org', { missing: true });
  assert.deepEqual(Object.keys(plain(g.A({ action: 'getGradebook', classId: cls.id }).overrides)), ['ben@x.org']);
});

test('saveGradebookCell clamps scores and ignores junk values', () => {
  assert.deepEqual(plain(cell('ada@x.org', { score: 250 }).cell), { score: 100 });
  assert.deepEqual(plain(cell('ada@x.org', { score: -5 }).cell), { score: 0 });
  assert.deepEqual(plain(cell('ada@x.org', { score: 'abc', excused: 'yes', late: 'maybe' }).cell), {});
  assert.deepEqual(plain(cell('ada@x.org', { score: '' }).cell), {});
});

test('saveGradebookCell validates class, student and assignment', () => {
  assert.equal(g.A({ action: 'saveGradebookCell', classId: 'nope', email: 'ada@x.org', assignmentId: asg.id, cell: {} }).error, 'unknown_class');
  assert.equal(cell('not-an-email', { excused: true }).error, 'invalid_email');
  assert.equal(cell('', { excused: true }).error, 'invalid_email');
  assert.equal(cell('stranger@x.org', { excused: true }).error, 'not_on_roster');
  assert.equal(cell('ada@x.org', { excused: true }, 'asg-ghost').error, 'unknown_assignment');
  assert.equal(cell('ada@x.org', { excused: true }, 'bad id!').error, 'invalid_request');
  // An assignment of another class is not editable here
  const other = g.A({ action: 'saveClass', cls: { name: 'P2', emails: ['ada@x.org'] } }).cls;
  const a2 = g.A({ action: 'saveAssignment', assignment: { classId: other.id, testCode: 'T1', title: 'Other' } }).assignment;
  assert.equal(cell('ada@x.org', { excused: true }, a2.id).error, 'unknown_assignment');
  assert.equal(g.rows('GradebookOverrides').length, 0);
});

test('settings and overrides stay separate per class', () => {
  const other = g.A({ action: 'saveClass', cls: { name: 'P2', emails: ['zed@x.org'] } }).cls;
  save({ mode: 'standards' });
  save({ latePolicy: { percentPerDay: 5 } }, other.id);
  assert.equal(g.A({ action: 'getGradebook', classId: cls.id }).settings.mode, 'standards');
  assert.equal(g.A({ action: 'getGradebook', classId: other.id }).settings.mode, 'points');
  assert.equal(g.A({ action: 'getGradebook', classId: other.id }).settings.latePolicy.percentPerDay, 5);
  assert.equal(g.rows('Gradebook').length, 2);
});

test('getLatePolicy: a student sees the policy of their own class only', () => {
  const ada = g.login('ada@x.org');
  const none = g.post({ action: 'getLatePolicy', idToken: ada, testCode: 'T1' });
  assert.equal(none.result, 'success');
  assert.equal(none.policy, null, 'no policy saved yet');
  save({ latePolicy: { percentPerDay: 10, cap: 50, graceHours: 0 } });
  const r = g.post({ action: 'getLatePolicy', idToken: ada, testCode: 't1' });
  assert.equal(r.result, 'success');
  assert.deepEqual(plain(r.policy), { percentPerDay: 10, cap: 50, graceHours: 0 });
  assert.equal(r.dueAt, '2026-11-10T20:00:00Z');
  // A student outside the class sees nothing; so does a test that is not assigned
  assert.equal(g.post({ action: 'getLatePolicy', idToken: g.login('zed@x.org'), testCode: 'T1' }).policy, null);
  assert.equal(g.post({ action: 'getLatePolicy', idToken: ada, testCode: 'OTHER' }).policy, null);
  // A class with percentPerDay 0 has no policy to show
  save({ latePolicy: { percentPerDay: 0 } });
  assert.equal(g.post({ action: 'getLatePolicy', idToken: ada, testCode: 'T1' }).policy, null);
});

test('getLatePolicy needs a verified student and a test code', () => {
  assert.equal(g.post({ action: 'getLatePolicy', testCode: 'T1' }).result, 'error');
  assert.equal(g.post({ action: 'getLatePolicy', idToken: 'bogus', testCode: 'T1' }).result, 'error');
  assert.equal(g.post({ action: 'getLatePolicy', idToken: g.login('ada@x.org') }).error, 'invalid_request');
});

// Planner backend (apps-script/Planner.gs): getTestMeta, saveTestMeta (folders, archive), getPlanner, savePlanner, plannerHolidays.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas, plain } from './helpers/gas.mjs';

let g, cls;
beforeEach(() => {
  g = makeGas();
  cls = g.A({ action: 'saveClass', cls: { name: 'P1', emails: ['ada@x.org'] } }).cls;
});

test('every planner action needs an admin', () => {
  const bodies = [{ action: 'getTestMeta' }, { action: 'saveTestMeta', codes: ['T1'], folder: 'Unit 1' }, { action: 'getPlanner', classId: cls.id },
    { action: 'savePlanner', classId: cls.id, plan: { items: [] } }, { action: 'plannerHolidays' }];
  for (const b of bodies) {
    assert.equal(g.post(b).error, 'unauthorized', b.action);
    assert.equal(g.post({ ...b, idToken: g.login('ada@x.org') }).result, 'error', `${b.action} with a student token`);
  }
  assert.equal(g.rows('TestMeta').length, 0);
  assert.equal(g.rows('Planner').length, 0);
});

test('folders: set, move, clear, and a field left out stays as it was', () => {
  assert.deepEqual(plain(g.A({ action: 'getTestMeta' }).meta), {});
  const r = g.A({ action: 'saveTestMeta', codes: ['t1', 'T2'], folder: 'Unit 1: Atoms' });
  assert.equal(r.result, 'success');
  assert.equal(r.updated, 2);
  assert.deepEqual(plain(r.meta), { T1: { folder: 'Unit 1: Atoms', archived: false }, T2: { folder: 'Unit 1: Atoms', archived: false } });
  g.A({ action: 'saveTestMeta', codes: ['T1'], archived: true });
  let m = g.A({ action: 'getTestMeta' });
  assert.deepEqual(plain(m.meta.T1), { folder: 'Unit 1: Atoms', archived: true }, 'archiving keeps the folder');
  assert.deepEqual(plain(m.folders), ['Unit 1: Atoms']);
  g.A({ action: 'saveTestMeta', codes: ['T1', 'T2'], folder: 'Unit 2' });
  m = g.A({ action: 'getTestMeta' });
  assert.equal(m.meta.T1.archived, true, 'moving keeps the archive flag');
  assert.equal(m.meta.T2.folder, 'Unit 2');
  g.A({ action: 'saveTestMeta', codes: ['T1'], folder: '', archived: false });
  m = g.A({ action: 'getTestMeta' });
  assert.equal(m.meta.T1, undefined, 'a test with no folder that is not archived has no entry');
  assert.equal(g.rows('TestMeta').length, 2, 'one row per code, updated in place');
});

test('archive and unarchive many tests at once', () => {
  g.A({ action: 'saveTestMeta', codes: ['A1', 'B2', 'C3'], archived: true });
  assert.equal(Object.keys(g.A({ action: 'getTestMeta' }).meta).length, 3);
  g.A({ action: 'saveTestMeta', codes: ['A1', 'B2'], archived: false });
  assert.deepEqual(Object.keys(g.A({ action: 'getTestMeta' }).meta), ['C3']);
});

test('saveTestMeta validates input', () => {
  assert.equal(g.A({ action: 'saveTestMeta', codes: [], folder: 'x' }).error, 'invalid_request');
  assert.equal(g.A({ action: 'saveTestMeta', codes: ['T1'] }).error, 'invalid_request');
  assert.equal(g.A({ action: 'saveTestMeta', codes: ['bad code!'], folder: 'x' }).error, 'invalid_code');
  assert.equal(g.A({ action: 'saveTestMeta', codes: Array.from({ length: 201 }, (_, i) => `T${i + 10}`), folder: 'x' }).error, 'too_many_codes');
  assert.equal(g.rows('TestMeta').length, 0);
});

test('folder names are cleaned: no leading formula characters, no line breaks, 60 characters', () => {
  g.A({ action: 'saveTestMeta', codes: ['T1'], folder: '=SUM(A1)\nUnit' });
  assert.equal(g.A({ action: 'getTestMeta' }).meta.T1.folder, 'SUM(A1) Unit');
  g.A({ action: 'saveTestMeta', codes: ['T1'], folder: 'x'.repeat(100) });
  assert.equal(g.A({ action: 'getTestMeta' }).meta.T1.folder.length, 60);
});

test('planner: a class with nothing saved is empty; save, clean and read back', () => {
  const empty = g.A({ action: 'getPlanner', classId: cls.id });
  assert.equal(empty.saved, false);
  assert.deepEqual(plain(empty.plan), { items: [], holidays: [] });
  const r = g.A({ action: 'savePlanner', classId: cls.id, plan: {
    items: [
      { id: 'a', kind: 'quiz', title: 'Quiz 1', date: '2026-11-20', time: '08:00', testCode: 't1', publishDate: '2026-11-18', assignmentId: 'asg-1' },
      { id: 'a', kind: 'lesson', title: '', date: '2026-11-19', testCode: 'T9' },
      { id: 'bad', kind: 'quiz', title: 'No date', date: '2026-13-40' },
      { id: 'c', kind: 'nope', title: 'Odd kind', date: '2026-11-21' },
    ],
    holidays: ['2026-11-26', '2026-11-26', 'x', '2026-02-30', '2026-11-25'],
  } });
  assert.equal(r.result, 'success');
  const items = plain(r.plan.items);
  assert.equal(items.length, 3, 'the item with an impossible date is dropped');
  assert.deepEqual(items[0], { id: 'a', kind: 'quiz', title: 'Quiz 1', date: '2026-11-20', time: '08:00', testCode: 'T1', publishDate: '2026-11-18', assignmentId: 'asg-1' });
  assert.notEqual(items[1].id, 'a', 'a duplicate id is replaced');
  assert.equal(items[1].testCode, undefined, 'lessons carry no test');
  assert.equal(items[1].title, 'lesson');
  assert.equal(items[2].kind, 'lesson', 'an unknown kind becomes a lesson');
  assert.deepEqual(plain(r.plan.holidays), ['2026-11-25', '2026-11-26']);
  const back = g.A({ action: 'getPlanner', classId: cls.id });
  assert.equal(back.saved, true);
  assert.deepEqual(plain(back.plan), plain(r.plan));
  g.A({ action: 'savePlanner', classId: cls.id, plan: { items: [] } });
  assert.equal(g.rows('Planner').length, 1, 'one row per class');
});

test('planner rejects unknown classes and bad bodies', () => {
  assert.equal(g.A({ action: 'getPlanner', classId: 'nope' }).error, 'unknown_class');
  assert.equal(g.A({ action: 'getPlanner' }).error, 'invalid_request');
  assert.equal(g.A({ action: 'savePlanner', classId: cls.id }).error, 'invalid_request');
  assert.equal(g.A({ action: 'savePlanner', classId: cls.id, plan: [] }).error, 'invalid_request');
  assert.equal(g.A({ action: 'savePlanner', classId: 'nope', plan: {} }).error, 'unknown_class');
});

test('plannerHolidays returns school-wide holidays and days off, not events or one tutor\'s day off', () => {
  const sheet = g.ctx.getSheet_('CalendarEvents', plain(g.run('CS_EVENT_HEADERS')));
  const heads = plain(g.run('CS_EVENT_HEADERS'));
  const add = (o) => sheet.appendRow(heads.map((k) => (k in o ? o[k] : '')));
  add({ id: 'e1', title: 'Winter break', type: 'holiday', start_date: '2026-12-21', end_date: '2027-01-01' });
  add({ id: 'e2', title: 'Staff day', type: 'dayoff', start_date: '2026-11-06', end_date: '2026-11-06' });
  add({ id: 'e3', title: 'Tutor away', type: 'dayoff', start_date: '2026-11-09', end_date: '2026-11-09', tutor_email: 't@x.org' });
  add({ id: 'e4', title: 'Science fair', type: 'event', start_date: '2026-11-12', end_date: '2026-11-12' });
  const r = g.A({ action: 'plannerHolidays' });
  assert.equal(r.result, 'success');
  assert.deepEqual(plain(r.events).map((e) => e.title), ['Winter break', 'Staff day']);
});

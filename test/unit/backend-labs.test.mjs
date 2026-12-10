// Lab notebooks backend (apps-script/Labs.gs): publish, groups, shared notebook saves with conflict notices and the contribution log,
// the safety gate, submissions and rubric grades, and what a student may see.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeGas } from './helpers/gas.mjs';
import { normalizeLab } from '../../js/lib/lab.js';

let g, ada, bob, cy;
const A = (b) => g.A(b);
const lab = () => normalizeLab(JSON.parse(fs.readFileSync(new URL('../../data/templates/labs/LAB-HYDRATE.json', import.meta.url), 'utf8')));
const S = (tok, b) => g.post({ idToken: tok, code: 'LAB-HYDRATE', ...b });
const SAFE = { saf1: 'a', saf2: false, saf3: 'b', saf4: 'a' };

beforeEach(() => {
  g = makeGas();
  g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']).appendRow(['own@x.org', 'owner', '', '']);
  ada = g.login('ada@x.org', { name: 'Ada' }); bob = g.login('bob@x.org', { name: 'Bob' }); cy = g.login('cy@x.org', { name: 'Cy' });
  assert.equal(A({ action: 'labPublish', lab: lab() }).result, 'success');
});

const setGroups = () => A({ action: 'labSaveGroups', code: 'LAB-HYDRATE', groups: [{ id: 'g1', name: 'Bench 1', emails: ['ada@x.org', 'bob@x.org'], joinCode: 'ab12c' }, { id: 'g2', name: 'Bench 2', emails: [] }] });
const passSafety = (tok) => S(tok, { action: 'labSave', sectionId: 'safety', value: { answers: SAFE, passed: true } });

test('publish validates the lab, lists it and soft-deletes it', () => {
  assert.equal(A({ action: 'labPublish', lab: { code: 'x', title: 't', sections: [{ id: 'a' }] } }).error, 'invalid_code');
  assert.equal(A({ action: 'labPublish', lab: { code: 'LAB-2', title: '', sections: [{ id: 'a' }] } }).error, 'missing_title');
  assert.equal(A({ action: 'labPublish', lab: { code: 'LAB-2', title: 't', sections: [{ id: 'a' }, { id: 'a' }] } }).error, 'invalid_lab');
  assert.equal(A({ action: 'labPublish', lab: { code: 'lab-2', title: 't', sections: [{ id: 'a', kind: 'purpose' }] } }).code, 'LAB-2');
  assert.deepEqual(A({ action: 'labAdminList' }).labs.map((l) => l.code).sort(), ['LAB-2', 'LAB-HYDRATE']);
  assert.equal(A({ action: 'labAdminGet', code: 'LAB-HYDRATE' }).lab.title, 'Percent composition of a hydrate');
  assert.equal(A({ action: 'labDelete', code: 'LAB-2' }).status, 'deleted');
  assert.deepEqual(A({ action: 'labAdminList' }).labs.map((l) => l.code), ['LAB-HYDRATE']);
  assert.equal(S(ada, { action: 'labGet', code: 'LAB-2' }).error, 'not_found');
  assert.equal(g.post({ action: 'labPublish', lab: lab() }).result, 'error'); // admin only
});

test('students need a token; the lab can be limited to classes', () => {
  assert.equal(g.post({ action: 'labGet', code: 'LAB-HYDRATE' }).result, 'error');
  const c = A({ action: 'saveClass', cls: { name: 'P1', period: '1', emails: ['ada@x.org'] } });
  const l = lab(); l.classIds = [c.cls ? c.cls.id : c.id];
  A({ action: 'labPublish', lab: l });
  assert.equal(S(ada, { action: 'labGet' }).result, 'success');
  assert.equal(S(bob, { action: 'labGet' }).error, 'not_in_class');
  assert.deepEqual(g.post({ action: 'labMyList', idToken: ada }).labs.map((x) => x.code), ['LAB-HYDRATE']);
  assert.deepEqual(g.post({ action: 'labMyList', idToken: bob }).labs, []);
});

test('groups: teacher sets them, students join with a code, capacity and moving', () => {
  const r = setGroups();
  assert.equal(r.groups[1].joinCode.length, 5);
  assert.equal(S(ada, { action: 'labGet' }).group.id, 'g1');
  assert.equal(S(cy, { action: 'labGet' }).group, null);
  assert.equal(S(cy, { action: 'labJoinGroup', groupCode: 'nope' }).error, 'unknown_group_code');
  const code2 = r.groups[1].joinCode;
  assert.equal(S(cy, { action: 'labJoinGroup', groupCode: code2.toLowerCase() }).group.id, 'g2');
  assert.deepEqual(A({ action: 'labAdminGet', code: 'LAB-HYDRATE' }).groups[1].emails, ['cy@x.org']);
  // moving removes them from the old one; capacity is the lab's maxGroupSize (3)
  assert.equal(S(bob, { action: 'labJoinGroup', groupCode: code2 }).group.id, 'g2');
  assert.deepEqual(A({ action: 'labAdminGet', code: 'LAB-HYDRATE' }).groups[0].emails, ['ada@x.org']);
  assert.equal(S(ada, { action: 'labJoinGroup', groupCode: code2 }).group.id, 'g2');
  const d = g.login('dee@x.org');
  assert.equal(S(d, { action: 'labJoinGroup', groupCode: code2 }).error, 'group_full');
  // a student cannot be in two groups from the teacher screen either
  const again = A({ action: 'labSaveGroups', code: 'LAB-HYDRATE', groups: [{ name: 'A', emails: ['x@x.org', 'y@x.org'] }, { name: 'B', emails: ['y@x.org', 'bad'] }] });
  assert.deepEqual(again.groups.map((x) => x.emails), [['x@x.org', 'y@x.org'], []]);
});

test('a group lab needs a group before shared sections can be saved', () => {
  assert.equal(passSafety(cy).result, 'success');
  assert.equal(S(cy, { action: 'labSave', sectionId: 'data', value: { cells: {} } }).error, 'no_group');
});

test('safety must pass before data, calculations and photos can be saved', () => {
  setGroups();
  const data = { cells: { 0: { m_crucible: '18.50' } } };
  assert.equal(S(ada, { action: 'labSave', sectionId: 'data', value: data }).error, 'safety_required');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'calculations', value: { answers: {} } }).error, 'safety_required');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'safety', value: { answers: { saf1: 'b' }, passed: false } }).result, 'success');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'data', value: data }).error, 'safety_required');
  assert.equal(passSafety(ada).result, 'success');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'data', value: data }).result, 'success');
  // bob has not passed his own safety check, so he cannot write to the shared data either
  assert.equal(S(bob, { action: 'labSave', sectionId: 'data', value: data }).error, 'safety_required');
});

test('shared sections: both members see the same data, with versions, authors and a contribution log', () => {
  setGroups();
  passSafety(ada); passSafety(bob);
  const first = S(ada, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '18.50' } } }, summary: 'changed 1 data cell' });
  assert.equal(first.version, 1);
  assert.equal(first.conflict, undefined);
  const got = S(bob, { action: 'labGet' });
  assert.equal(got.sections.data.value.cells[0].m_crucible, '18.50');
  assert.equal(got.sections.data.byName, 'Ada');
  assert.equal(got.log.length, 1);
  assert.deepEqual([got.log[0].email, got.log[0].summary], ['ada@x.org', 'changed 1 data cell']);
  // someone who is not in the group sees none of it
  assert.equal(S(cy, { action: 'labGet' }).sections.data, undefined);
  // saving an identical value again adds no log line
  S(ada, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '18.50' } } }, summary: 'again', baseVersion: 1 });
  assert.equal(S(bob, { action: 'labGet' }).log.length, 1);
});

test('last write wins, and a stale save reports the conflict with who wrote the newer version', () => {
  setGroups();
  passSafety(ada); passSafety(bob);
  S(ada, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '18.50' } } } }); // v1
  const bobSave = S(bob, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '18.60' } } }, baseVersion: 1 }); // v2, in step
  assert.equal(bobSave.version, 2);
  assert.equal(bobSave.conflict, undefined);
  const stale = S(ada, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '18.55' } } }, baseVersion: 1 }); // she never saw v2
  assert.equal(stale.conflict, true);
  assert.equal(stale.previous.by, 'bob@x.org');
  assert.equal(stale.previous.name, 'Bob');
  assert.equal(stale.version, 3);
  assert.equal(S(bob, { action: 'labGet' }).sections.data.value.cells[0].m_crucible, '18.55'); // last write won
  // saving over your own newer version is not a conflict
  assert.equal(S(ada, { action: 'labSave', sectionId: 'data', value: { cells: {} }, baseVersion: 1 }).conflict, undefined);
});

test('individual sections stay private to the student', () => {
  setGroups();
  S(ada, { action: 'labSave', sectionId: 'conclusion', value: { answers: { c1: 'mine' } } });
  assert.equal(S(ada, { action: 'labGet' }).sections.conclusion.value.answers.c1, 'mine');
  assert.equal(S(bob, { action: 'labGet' }).sections.conclusion, undefined);
  passSafety(ada);
  S(ada, { action: 'labSave', sectionId: 'calculations', value: { answers: { m_hydrate: { 0: '1.5' } } } });
  assert.equal(S(bob, { action: 'labGet' }).sections.calculations, undefined);
  // the teacher sees the student's own work plus the group's shared sections
  S(ada, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '18.5' } } } });
  const nb = A({ action: 'labNotebook', code: 'LAB-HYDRATE', email: 'ada@x.org' });
  assert.deepEqual(Object.keys(nb.sections).sort(), ['calculations', 'conclusion', 'data', 'safety']);
  assert.deepEqual(Object.keys(A({ action: 'labNotebook', code: 'LAB-HYDRATE', email: 'bob@x.org' }).sections).sort(), ['data']);
});

test('photos are stored on their own, shared with the group, and only as images', () => {
  setGroups();
  passSafety(ada);
  assert.equal(S(ada, { action: 'labSave', sectionId: 'data~p1', value: { url: 'https://evil/x.png' } }).error, 'invalid_request');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'data~p5', value: { url: 'data:image/jpeg;base64,AAA' } }).error, 'unknown_section');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'data~p1', value: { url: 'data:image/jpeg;base64,AAA', caption: 'setup' }, summary: 'added a photo' }).result, 'success');
  assert.equal(S(bob, { action: 'labGet' }).sections['data~p1'].value.caption, 'setup');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'data', value: { big: 'x'.repeat(46000) } }).error, 'too_large');
});

test('unknown sections and bad values are refused', () => {
  setGroups();
  assert.equal(S(ada, { action: 'labSave', sectionId: 'nope', value: {} }).error, 'unknown_section');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'purpose', value: {} }).error, 'unknown_section');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'conclusion', value: 'text' }).error, 'invalid_request');
});

test('poll returns only newer sections and the log', () => {
  setGroups();
  passSafety(ada); passSafety(bob);
  const a = S(ada, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '1' } } } });
  g.tick(5000);
  const b = S(bob, { action: 'labSave', sectionId: 'procedure', value: { done: [true] } });
  const poll = S(ada, { action: 'labPoll', since: b.at });
  assert.deepEqual(Object.keys(poll.sections), ['procedure']);
  assert.equal(poll.sections.procedure.by, 'bob@x.org');
  assert.deepEqual(Object.keys(S(ada, { action: 'labPoll', since: a.at }).sections).sort(), ['data', 'procedure', 'safety']);
});

test('submit needs the safety check and a group; grades stay hidden until released', () => {
  setGroups();
  assert.equal(S(ada, { action: 'labSubmit' }).error, 'safety_required');
  passSafety(ada);
  assert.equal(S(cy, { action: 'labSubmit' }).error, 'no_group');
  const r = S(ada, { action: 'labSubmit', auto: { earned: 7, possible: 9 } });
  assert.equal(r.submission.status, 'submitted');
  assert.equal(S(ada, { action: 'labSubmit' }).error, 'already_submitted');
  // a submitted notebook is locked for the student's own sections
  assert.equal(S(ada, { action: 'labSave', sectionId: 'conclusion', value: { answers: {} } }).error, 'already_submitted');

  const results = A({ action: 'labResults', code: 'LAB-HYDRATE' });
  const row = results.students.find((s) => s.email === 'ada@x.org');
  assert.deepEqual([row.status, row.groupId, row.graded, row.auto.earned], ['submitted', 'g1', false, 7]);
  assert.equal(results.students.find((s) => s.email === 'bob@x.org').status, 'working');

  assert.equal(A({ action: 'labGrade', code: 'LAB-HYDRATE', email: 'bob@x.org', grades: {} }).error, 'not_submitted');
  const gr = A({ action: 'labGrade', code: 'LAB-HYDRATE', email: 'ada@x.org', grades: { data: 4, calc: 99, error: 2.5, bogus: 3 }, feedback: 'Good tables.' });
  assert.deepEqual(gr.submission.grades, { data: 4, calc: 4, error: 2.5 });
  assert.equal(gr.submission.total, 10.5);
  assert.equal(gr.submission.possible, 15);
  const hidden = S(ada, { action: 'labGet' }).submission;
  assert.equal(hidden.grades, undefined);
  assert.equal(hidden.released, false);
  A({ action: 'labGrade', code: 'LAB-HYDRATE', email: 'ada@x.org', grades: { data: 4, calc: 4, error: 2.5 }, feedback: 'Good tables.', release: true });
  const shown = S(ada, { action: 'labGet' }).submission;
  assert.deepEqual([shown.released, shown.total, shown.feedback, shown.grades.error], [true, 10.5, 'Good tables.', 2.5]);
  assert.equal(S(ada, { action: 'labGet' }).submission.gradedBy, undefined);

  // return for edits
  assert.equal(A({ action: 'labReturn', code: 'LAB-HYDRATE', email: 'ada@x.org' }).result, 'success');
  assert.equal(S(ada, { action: 'labSave', sectionId: 'conclusion', value: { answers: { c1: 'x' } } }).result, 'success');
  assert.equal(S(ada, { action: 'labSubmit' }).result, 'success');
});

test('a closed lab refuses saves and submits', () => {
  setGroups();
  passSafety(ada);
  A({ action: 'labSetStatus', code: 'LAB-HYDRATE', status: 'closed' });
  assert.equal(S(ada, { action: 'labSave', sectionId: 'conclusion', value: {} }).error, 'closed');
  assert.equal(S(ada, { action: 'labSubmit' }).error, 'closed');
  assert.equal(S(ada, { action: 'labGet' }).status, 'closed');
});

test('a lab without groups keeps everything private and needs no group', () => {
  const l = lab(); l.groups = false; l.code = 'LAB-SOLO';
  A({ action: 'labPublish', lab: l });
  const s = (tok, b) => g.post({ idToken: tok, code: 'LAB-SOLO', ...b });
  s(ada, { action: 'labSave', sectionId: 'safety', value: { answers: SAFE, passed: true } });
  assert.equal(s(ada, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '18.5' } } } }).result, 'success');
  assert.equal(s(bob, { action: 'labGet' }).sections.data, undefined);
  assert.equal(s(ada, { action: 'labGet' }).log.length, 0);
  assert.equal(s(ada, { action: 'labJoinGroup', groupCode: 'x' }).error, 'no_groups');
});

test('text from students is stored as text, never as a formula', () => {
  setGroups();
  S(ada, { action: 'labSave', sectionId: 'conclusion', value: { answers: { c1: '=HYPERLINK("x")' } } });
  passSafety(ada);
  S(ada, { action: 'labSave', sectionId: 'data', value: { cells: {} }, summary: '=SUM(1)' });
  const rows = g.rows('LabLog');
  assert.ok(rows.every((r) => !/^[=+\-@]/.test(String(r[6]))));
  const g2 = g.login('=evil@x.org', { name: '=Evil' });
  assert.ok(g2);
});

test('the contribution log shows the newest entries first and only for the group', () => {
  setGroups();
  passSafety(ada); passSafety(bob);
  S(ada, { action: 'labSave', sectionId: 'data', value: { cells: { 0: { m_crucible: '1' } } }, summary: 'first' });
  g.tick(1000);
  S(bob, { action: 'labSave', sectionId: 'procedure', value: { done: [true] }, summary: 'second' });
  const log = A({ action: 'labLog', code: 'LAB-HYDRATE', groupId: 'g1' }).log;
  assert.deepEqual(log.map((x) => x.summary), ['second', 'first']);
  assert.deepEqual(A({ action: 'labLog', code: 'LAB-HYDRATE', groupId: 'g2' }).log, []);
});

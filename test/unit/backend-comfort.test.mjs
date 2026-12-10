// Comfort accommodations backend (apps-script/Comfort.gs) and the new profile pref keys.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './helpers/gas.mjs';

let g, stu, other;
beforeEach(() => {
  g = makeGas();
  stu = g.login('s1@x.org', { name: 'Sam' });
  other = g.login('s2@x.org');
});

const save = (email, testCode, comfort) => g.A({ action: 'saveComfortAccommodation', email, testCode, comfort });
const mine = (tok, testCode) => g.post({ idToken: tok, action: 'getComfortAccommodation', testCode });

test('a student reads only their own comfort tools, merged from "all tests" and the test row', () => {
  assert.equal(save('s1@x.org', '', { focus: true, breaks: true, breakLimit: 2, breakMinutes: 10, bogus: true }).result, 'success');
  assert.equal(save('s1@x.org', 'chem1', { breakLimit: 4, breaks: true, eliminator: true }).result, 'success');
  assert.deepEqual(JSON.parse(JSON.stringify(mine(stu, 'CHEM1').comfort)), { focus: true, breaks: true, breakLimit: 4, breakMinutes: 10, eliminator: true });
  assert.deepEqual(JSON.parse(JSON.stringify(mine(stu, 'OTHER').comfort)), { focus: true, breaks: true, breakLimit: 2, breakMinutes: 10 });
  assert.deepEqual(JSON.parse(JSON.stringify(mine(other, 'CHEM1').comfort)), {});
});

test('needs a signed-in student and a test code', () => {
  assert.equal(g.post({ action: 'getComfortAccommodation', testCode: 'X' }).result, 'error');
  assert.equal(mine(stu, '').error, 'invalid_request');
});

test('admin list, update in place, and delete', () => {
  save('s1@x.org', '', { focus: true });
  save('s1@x.org', '', { focus: true, tts: true });
  const list = g.A({ action: 'getComfortAccommodations' }).list;
  assert.equal(list.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(list[0].comfort)), { focus: true, tts: true });
  assert.equal(g.A({ action: 'deleteComfortAccommodation', email: 's1@x.org' }).result, 'success');
  assert.equal(g.A({ action: 'getComfortAccommodations' }).list.length, 0);
  assert.equal(g.A({ action: 'deleteComfortAccommodation', email: 's1@x.org' }).error, 'not_found');
});

test('saving no tools removes the row; bad emails are refused; limits only count with breaks on', () => {
  save('s1@x.org', '', { focus: true });
  assert.equal(save('s1@x.org', '', {}).result, 'success');
  assert.equal(g.A({ action: 'getComfortAccommodations' }).list.length, 0);
  assert.equal(save('nope', '', { focus: true }).error, 'invalid_email');
  save('s1@x.org', '', { breakLimit: 3, focus: true });
  assert.deepEqual(JSON.parse(JSON.stringify(mine(stu, 'A').comfort)), { focus: true });
});

test('comfort accommodations are admin-only to write', () => {
  assert.notEqual(g.post({ idToken: stu, action: 'saveComfortAccommodation', email: 's1@x.org', comfort: { focus: true } }).result, 'success');
});

test('the new reading prefs are saved on the student profile', () => {
  const r = g.post({ idToken: stu, action: 'saveStudentProfile', prefs: { letterSpacing: 3, lineSpacing: 2, formulaScale: 1.5, paperContrast: true, lineReader: true, focusMode: false, speechRate: 1.2, notAPref: 'x' } });
  assert.equal(r.result, 'success');
  const prefs = JSON.parse(JSON.stringify(r.profile.prefs));
  assert.deepEqual(prefs, { letterSpacing: 3, lineSpacing: 2, formulaScale: 1.5, paperContrast: true, lineReader: true, focusMode: false, speechRate: 1.2 });
});

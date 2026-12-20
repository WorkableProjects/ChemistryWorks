// Universal navigation (issue #120): who sees which app, and the role hint stays non-personal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appDestinations, roleForView, APPS } from '../../js/lib/app-nav.js';

const ids = (role) => appDestinations(role).map((d) => d.id);

test('students and teachers get all four apps, homepage first', () => {
  assert.deepEqual(ids('student'), APPS);
  assert.deepEqual(ids('teacher'), APPS);
});

test('student destinations are student views only; teacher ones are teacher views only', () => {
  for (const d of appDestinations('student')) assert.ok(!/admin=true/.test(d.href), `${d.id} leaks a teacher link`);
  for (const d of appDestinations('teacher').filter((x) => x.id !== 'home')) assert.match(d.href, /admin=true&app=/);
});

test('a tutor-only account never sees the ChemWorks teacher panel', () => {
  assert.deepEqual(ids('tutor'), ['home', 'cs', 'sis']);
  assert.ok(appDestinations('tutor').every((d) => d.view !== 'admin' && d.view !== 'apps'));
});

test('homepage is a full page load to the public site and never signs out', () => {
  for (const r of ['student', 'teacher', 'tutor']) {
    const home = appDestinations(r)[0];
    assert.equal(home.href, 'site/');
    assert.equal(home.external, true);
  }
});

test('roleForView: staff views resolve to teacher, or tutor in a tutor-only session', () => {
  for (const v of ['admin', 'apps', 'sis', 'csadmin']) {
    assert.equal(roleForView(v, { tutor: false }), 'teacher');
    assert.equal(roleForView(v, { tutor: true }), 'tutor');
  }
  for (const v of ['home', 'scheduler', 'sisstudent', 'runner']) assert.equal(roleForView(v, { tutor: true }), 'student');
});

test('unknown roles fall back to the student set (safe, nothing staff-only)', () => {
  assert.deepEqual(ids('nobody'), ids('student'));
});

test('leave guards: pending work asks before switching apps; a declined confirm keeps the page', async () => {
  const { registerLeaveGuard, pendingLeaveMessage, confirmLeave } = await import('../../js/lib/app-nav.js');
  assert.equal(pendingLeaveMessage(), '');
  assert.equal(confirmLeave(() => { throw new Error('should not ask'); }), true);
  let dirty = true;
  const off = registerLeaveGuard(() => (dirty ? 'You have an unsaved grade.' : ''));
  registerLeaveGuard(() => { throw new Error('broken guard'); })(); // registered then removed; a broken guard never blocks
  assert.equal(pendingLeaveMessage(), 'You have an unsaved grade.');
  assert.equal(confirmLeave(() => false), false);
  assert.equal(confirmLeave(() => true), true);
  dirty = false;
  assert.equal(confirmLeave(() => false), true);
  off();
  dirty = true;
  assert.equal(pendingLeaveMessage(), '');
});

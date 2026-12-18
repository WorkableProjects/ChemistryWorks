// Workable Launcher sign-in (issue #129): one-time codes from a Google sign-in, traded for a device token that the
// backend then accepts as idToken (students and admins), until signed out or idle for 90 days.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas, plain } from './helpers/gas.mjs';

let g;
beforeEach(() => { g = makeGas(); });

const codeFor = (email, extra) => g.post({ action: 'launcherCode', idToken: g.login(email, extra) });
const redeem = (code, device) => g.post({ action: 'launcherRedeem', code, device });

test('a signed-in user gets a code; the code signs the Launcher in once', () => {
  const c = codeFor('ada@x.org', { name: 'Ada L' });
  assert.equal(c.result, 'success');
  assert.match(c.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const r = redeem(c.code.toLowerCase().replace('-', ' '), 'Ada’s MacBook');
  assert.equal(r.result, 'success');
  assert.match(r.token, /^cwl_[A-Za-z0-9]{40}$/);
  assert.deepEqual(plain(r.user), { email: 'ada@x.org', name: 'Ada L', picture: '' });
  assert.equal(redeem(c.code).error, 'invalid_code');
  const row = g.rows('LauncherDevices')[0];
  assert.equal(row[2], 'ada@x.org');
  assert.notEqual(row[1], r.token, 'only a hash is stored');
});

test('the device token works as idToken for student actions', () => {
  const { token } = redeem(codeFor('ada@x.org').code);
  const p = g.post({ action: 'getStudentProfile', idToken: token });
  assert.equal(p.result, 'success');
  assert.equal(p.profile.email, 'ada@x.org');
});

test('the device token works for admins (whoami)', () => {
  g.A({ action: 'saveAdmin', email: 'teach@x.org', role: 'owner' });
  const { token } = redeem(codeFor('teach@x.org').code);
  const w = g.post({ action: 'whoami', idToken: token });
  assert.equal(w.result, 'success');
  assert.equal(w.email, 'teach@x.org');
});

test('codes need a Google sign-in, expire, and bad codes are refused', () => {
  assert.equal(g.post({ action: 'launcherCode' }).error, 'unauthorized');
  const { token } = redeem(codeFor('ada@x.org').code);
  assert.equal(g.post({ action: 'launcherCode', idToken: token }).error, 'google_required');
  assert.equal(redeem('ZZZZ-ZZZZ').error, 'invalid_code');
  assert.equal(redeem('').error, 'invalid_code');
  const c = codeFor('ada@x.org');
  g.cacheStore.delete('lcode:' + c.code.replace('-', '')); // the cache entry lapses after 10 minutes
  assert.equal(redeem(c.code).error, 'invalid_code');
});

test('too many wrong codes lock redeeming for the hour', () => {
  for (let i = 0; i < 60; i++) redeem('AAAA-AAA' + 'B');
  const c = codeFor('ada@x.org');
  assert.equal(redeem(c.code).error, 'locked');
});

test('devices are listed and can be signed out; a signed-out token stops working', () => {
  const a = redeem(codeFor('ada@x.org').code, 'Mac A');
  const b = redeem(codeFor('ada@x.org').code, 'Mac B');
  redeem(codeFor('bob@x.org').code, 'Bob Mac');
  const list = g.post({ action: 'launcherDevices', idToken: a.token });
  assert.deepEqual(plain(list.devices).map((d) => [d.device, d.current]), [['Mac A', true], ['Mac B', false]]);
  assert.equal(g.post({ action: 'launcherSignOut', idToken: g.login('ada@x.org'), id: b.id }).revoked, 1);
  assert.equal(g.post({ action: 'getStudentProfile', idToken: b.token }).result, 'error');
  assert.equal(g.post({ action: 'launcherSignOut', idToken: a.token }).revoked, 1, 'a device signs itself out');
  assert.equal(g.post({ action: 'getStudentProfile', idToken: a.token }).result, 'error');
  assert.equal(g.post({ action: 'launcherSignOut', idToken: g.login('ada@x.org'), id: 'ld_other' }).revoked, 0);
});

test('a user cannot sign out another user’s device', () => {
  const bob = redeem(codeFor('bob@x.org').code);
  assert.equal(g.post({ action: 'launcherSignOut', idToken: g.login('ada@x.org'), id: bob.id }).revoked, 0);
  assert.equal(g.post({ action: 'getStudentProfile', idToken: bob.token }).result, 'success');
});

test('a token unused for 90 days stops working', () => {
  const { token } = redeem(codeFor('ada@x.org').code);
  g.cacheStore.clear();
  g.tick(91 * 86400000);
  assert.equal(g.post({ action: 'getStudentProfile', idToken: token }).result, 'error');
});

test('a made-up cwl_ token is refused', () => {
  assert.equal(g.post({ action: 'getStudentProfile', idToken: 'cwl_' + 'a'.repeat(40) }).result, 'error');
  assert.equal(g.post({ action: 'getStudentProfile', idToken: 'cwl_bad' }).result, 'error');
});

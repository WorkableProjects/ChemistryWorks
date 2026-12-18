// Workable Launcher sign-in on the site (issue #129): redeeming a code signs the page in with the device token,
// which is kept in localStorage and used as idToken; signing out forgets it and signs the device out.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mk = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
globalThis.localStorage = mk();
globalThis.sessionStorage = mk();
globalThis.window = globalThis;

const auth = await import('../../js/lib/auth.js');
const { redeemCode, createCode, launcherErrorText } = await import('../../js/lib/launcher.js');

const TOKEN = 'cwl_' + 'Ab1'.repeat(14).slice(0, 40);
const calls = [];
const fakeFetch = (reply) => async (_url, init) => { calls.push(JSON.parse(init.body)); return { ok: true, json: async () => reply }; };

test('a wrong code leaves the page signed out', async () => {
  const r = await redeemCode('ABCD-EFGH', { gasUrl: 'https://gas.test', fetchImpl: fakeFetch({ result: 'error', error: 'invalid_code' }) });
  assert.equal(r.ok, false);
  assert.equal(auth.getUser(), null);
  assert.match(launcherErrorText(r.error), /10 minutes/);
});

test('redeeming a code signs in with the device token and keeps it in localStorage', async () => {
  const r = await redeemCode('abcd efgh', { gasUrl: 'https://gas.test', fetchImpl: fakeFetch({ result: 'success', token: TOKEN, user: { email: 'Ada@x.org', name: 'Ada', picture: '' } }) });
  assert.equal(r.ok, true);
  assert.equal(calls.at(-1).action, 'launcherRedeem');
  const u = auth.getUser();
  assert.equal(u.email, 'ada@x.org');
  assert.equal(u.provider, 'google');
  assert.equal(u.launcher, true);
  assert.equal(auth.getIdToken(), TOKEN);
  assert.equal(await auth.getFreshIdToken(), TOKEN);
  assert.ok(localStorage.getItem('cw:launcherUser'));
  assert.equal(sessionStorage.getItem('cw:user'), null);
});

test('a Launcher session cannot make codes (the backend asks for Google)', async () => {
  const r = await createCode({ gasUrl: 'https://gas.test', fetchImpl: fakeFetch({ result: 'error', error: 'google_required' }) });
  assert.equal(calls.at(-1).idToken, TOKEN);
  assert.equal(r.error, 'google_required');
});

test('signing out forgets the device token', () => {
  auth.signOut();
  assert.equal(auth.getUser(), null);
  assert.equal(localStorage.getItem('cw:launcherUser'), null);
});

test('a malformed token is refused', () => {
  assert.throws(() => auth.signInWithLauncherToken({ token: 'nope', user: { email: 'a@x.org' } }));
  assert.equal(auth.getUser(), null);
});

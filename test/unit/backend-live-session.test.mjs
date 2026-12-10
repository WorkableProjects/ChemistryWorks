// Live sessions backend (apps-script/LiveSession.gs): create, join, state, answer, lock, reveal, end, code uniqueness and
// expiry, auth on the admin actions, rate limits.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './helpers/gas.mjs';

let g;
const QS = [
  { id: 'q1', type: 'mcq', text: 'Pick b', points: 1, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correctAnswer: 'b' },
  { id: 'q2', type: 'formula', text: 'Water', points: 1, correctAnswer: 'H2O' },
  { id: 'q3', type: 'truefalse', text: 'Yes?', points: 1, correctAnswer: true },
];
const create = (extra = {}) => g.A({ action: 'liveCreate', title: 'Quiz', mode: 'cfu', questions: QS, ...extra });
const ctl = (sessionId, op, extra = {}) => g.A({ action: 'liveControl', sessionId, op, ...extra });
const S = (email, body) => g.post({ idToken: g.login(email, { name: email.split('@')[0] }), ...body });
const join = (email, code, extra = {}) => S(email, { action: 'liveJoin', code, ...extra });

beforeEach(() => { g = makeGas(); });

test('create returns a 5 letter code from the unambiguous alphabet and stores the questions', () => {
  const r = create();
  assert.equal(r.result, 'success');
  assert.match(r.session.code, /^[ACDEFGHJKMNPRTUWXY]{5}$/);
  assert.equal(r.session.phase, 'lobby');
  assert.equal(r.session.total, 3);
  assert.equal(g.rows('LiveQuestions').length, 3);
  const qs = g.A({ action: 'liveQuestions', sessionId: r.session.sessionId });
  assert.deepEqual(qs.questions.map((q) => q.id), ['q1', 'q2', 'q3']);
});

test('create validates questions, mode and team count', () => {
  assert.equal(g.A({ action: 'liveCreate', questions: [] }).error, 'no_questions');
  assert.equal(g.A({ action: 'liveCreate', questions: [{ text: 'x' }] }).error, 'invalid_question');
  assert.equal(create({ mode: 'bogus' }).error, 'invalid_mode');
  assert.equal(create({ mode: 'team', teamCount: 1 }).error, 'invalid_team_count');
  assert.equal(create({ questions: Array.from({ length: 61 }, (_, i) => ({ id: `q${i}`, type: 'mcq' })) }).error, 'too_many_questions');
  assert.equal(create({ questions: [{ id: 'big', type: 'short', text: 'x'.repeat(46000) }] }).error, 'question_too_large');
});

test('admin actions need an admin; students cannot call them', () => {
  assert.equal(g.post({ action: 'liveCreate', questions: QS }).error, 'unauthorized');
  assert.equal(g.post({ idToken: g.login('kid@x.org'), action: 'liveCreate', questions: QS }).error, 'not_admin');
  const s = create().session;
  assert.equal(g.post({ action: 'liveResults', sessionId: s.sessionId }).error, 'unauthorized');
  assert.equal(g.post({ action: 'liveControl', sessionId: s.sessionId, op: 'start' }).error, 'unauthorized');
});

test('only the owner (or an owner-role admin, or the admin key) controls a session', () => {
  const admins = () => g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']);
  admins().appendRow(['own@x.org', 'owner', '', '']);
  admins().appendRow(['a@x.org', 'admin', '', '']);
  admins().appendRow(['b@x.org', 'admin', '', '']);
  const A = (email, body) => g.post({ idToken: g.login(email), ...body });
  const s = A('a@x.org', { action: 'liveCreate', questions: QS, mode: 'practice' }).session;
  assert.equal(A('b@x.org', { action: 'liveControl', sessionId: s.sessionId, op: 'start' }).error, 'forbidden');
  assert.equal(A('b@x.org', { action: 'liveResults', sessionId: s.sessionId }).error, 'forbidden');
  assert.equal(A('a@x.org', { action: 'liveControl', sessionId: s.sessionId, op: 'start' }).result, 'success');
  assert.equal(A('own@x.org', { action: 'liveControl', sessionId: s.sessionId, op: 'lock' }).result, 'success');
  assert.equal(A('b@x.org', { action: 'liveMine' }).sessions.length, 0);
  assert.equal(A('a@x.org', { action: 'liveMine' }).sessions.length, 1);
});

test('join, then state shows no question until the teacher starts', () => {
  const s = create().session;
  const j = join('ada@x.org', s.code.toLowerCase());
  assert.equal(j.result, 'success');
  assert.equal(j.session.phase, 'lobby');
  assert.equal(j.question, undefined);
  assert.equal(j.joined, 1);
  ctl(s.sessionId, 'start');
  const st = S('ada@x.org', { action: 'liveState', code: s.code });
  assert.equal(st.session.phase, 'question');
  assert.equal(st.question.id, 'q1');
  assert.equal(st.answered, false);
});

test('a student must join before polling, and a wrong code is not found', () => {
  const s = create().session;
  assert.equal(S('x@x.org', { action: 'liveState', code: s.code }).error, 'not_joined');
  assert.equal(join('x@x.org', 'AAAAA').error, 'not_found');
  assert.equal(join('x@x.org', 'zz').error, 'not_found');
  assert.equal(g.post({ action: 'liveJoin', code: s.code }).error, 'unauthorized');
});

test('state answers "unchanged" when the revision matches', () => {
  const s = create().session;
  const j = join('ada@x.org', s.code);
  const same = S('ada@x.org', { action: 'liveState', code: s.code, rev: j.session.rev });
  assert.equal(same.unchanged, true);
  ctl(s.sessionId, 'start');
  const next = S('ada@x.org', { action: 'liveState', code: s.code, rev: j.session.rev });
  assert.equal(next.unchanged, undefined);
  assert.equal(next.session.phase, 'question');
});

test('full flow: answer, change answer, lock, reveal, next, end', () => {
  const s = create().session;
  join('ada@x.org', s.code); join('bob@x.org', s.code);
  assert.equal(ctl(s.sessionId, 'start').session.phase, 'question');
  const ans = (email, index, answer) => S(email, { action: 'liveAnswer', code: s.code, index, answer });
  assert.equal(ans('ada@x.org', 0, 'a').result, 'success');
  assert.equal(ans('ada@x.org', 0, 'b').count, 1); // changed answer, still one
  assert.equal(ans('bob@x.org', 0, 'a').count, 2);
  assert.equal(S('ada@x.org', { action: 'liveState', code: s.code }).myAnswer, 'b');
  let r = g.A({ action: 'liveResults', sessionId: s.sessionId });
  assert.equal(r.joined.length, 2);
  assert.deepEqual(r.answers.map((a) => [a.email, a.answer]).sort(), [['ada@x.org', 'b'], ['bob@x.org', 'a']]);
  assert.equal(ctl(s.sessionId, 'lock').session.phase, 'locked');
  assert.equal(ans('ada@x.org', 0, 'a').error, 'locked');
  assert.equal(ctl(s.sessionId, 'reopen').session.phase, 'question');
  assert.equal(ctl(s.sessionId, 'reveal').session.phase, 'revealed');
  assert.equal(ans('ada@x.org', 0, 'a').error, 'locked');
  assert.equal(S('ada@x.org', { action: 'liveState', code: s.code }).session.phase, 'revealed');
  assert.equal(ctl(s.sessionId, 'next').session.index, 1);
  assert.equal(ans('ada@x.org', 0, 'a').error, 'wrong_question');
  assert.equal(ans('ada@x.org', 1, 'H2O').result, 'success');
  ctl(s.sessionId, 'reveal'); ctl(s.sessionId, 'next');
  assert.equal(ans('bob@x.org', 2, true).result, 'success');
  r = g.A({ action: 'liveResults', sessionId: s.sessionId, all: true });
  assert.deepEqual(Object.keys(r.answersByIndex).sort(), ['0', '1', '2']);
  assert.equal(r.answersByIndex['2'][0].answer, true);
  const done = ctl(s.sessionId, 'next'); // past the last question ends the session
  assert.equal(done.session.phase, 'ended');
  assert.equal(done.session.status, 'ended');
  assert.equal(S('ada@x.org', { action: 'liveState', code: s.code }).session.phase, 'ended');
  assert.equal(ans('ada@x.org', 2, true).error, 'session_ended');
  assert.equal(join('cy@x.org', s.code).error, 'session_ended');
  assert.equal(ctl(s.sessionId, 'start').error, 'session_ended');
});

test('invalid phase changes are refused', () => {
  const s = create().session;
  assert.equal(ctl(s.sessionId, 'lock').error, 'invalid_phase');
  assert.equal(ctl(s.sessionId, 'next').error, 'invalid_phase');
  assert.equal(ctl(s.sessionId, 'jump').error, 'invalid_op');
  ctl(s.sessionId, 'start');
  assert.equal(ctl(s.sessionId, 'start').error, 'invalid_phase');
  assert.equal(ctl(s.sessionId, 'reopen').error, 'invalid_phase');
  assert.equal(ctl('nope', 'start').error, 'not_found');
});

test('students are only sent the current question', () => {
  const s = create().session;
  join('ada@x.org', s.code);
  ctl(s.sessionId, 'start');
  const st = S('ada@x.org', { action: 'liveState', code: s.code });
  assert.ok(!JSON.stringify(st).includes('Water'));
  assert.ok(!JSON.stringify(st).includes('Yes?'));
});

test('cfu saves answers to LiveAnswers; practice saves nothing', () => {
  const cfu = create({ mode: 'cfu' }).session;
  const prac = create({ mode: 'practice' }).session;
  join('ada@x.org', cfu.code); join('ada@x.org', prac.code);
  ctl(cfu.sessionId, 'start'); ctl(prac.sessionId, 'start');
  S('ada@x.org', { action: 'liveAnswer', code: cfu.code, index: 0, answer: 'b' });
  S('ada@x.org', { action: 'liveAnswer', code: prac.code, index: 0, answer: 'b' });
  const saved = g.rows('LiveAnswers');
  assert.equal(saved.length, 1);
  assert.equal(saved[0][1], cfu.sessionId);
  assert.equal(saved[0][3], 'ada@x.org');
  assert.equal(JSON.parse(saved[0][6]), 'b');
  // the teacher still sees the practice answer (cache only)
  assert.equal(g.A({ action: 'liveResults', sessionId: prac.sessionId }).answers.length, 1);
});

test('cfu answers survive an empty cache (durable store)', () => {
  const s = create().session;
  join('ada@x.org', s.code);
  ctl(s.sessionId, 'start');
  S('ada@x.org', { action: 'liveAnswer', code: s.code, index: 0, answer: 'b' });
  g.cacheStore.clear();
  const r = g.A({ action: 'liveResults', sessionId: s.sessionId });
  assert.deepEqual(r.answers.map((a) => a.answer), ['b']);
  assert.equal(r.joined.length, 1);
  assert.equal(S('ada@x.org', { action: 'liveState', code: s.code }).myAnswer, 'b');
});

test('a student who reloads rejoins with the same identity', () => {
  const s = create().session;
  join('ada@x.org', s.code, { name: 'Ada' });
  ctl(s.sessionId, 'start');
  S('ada@x.org', { action: 'liveAnswer', code: s.code, index: 0, answer: 'a' });
  const again = join('ada@x.org', s.code);
  assert.equal(again.joined, 1);
  assert.equal(again.name, 'Ada');
  assert.equal(again.answered, true);
  assert.equal(g.rows('LiveJoins').length, 1);
});

test('team mode: auto balanced, pick in the lobby, locked after the start', () => {
  const s = create({ mode: 'team', teamCount: 2 }).session;
  const a = join('a@x.org', s.code), b = join('b@x.org', s.code), c = join('c@x.org', s.code);
  assert.deepEqual([a.team, b.team, c.team], [0, 1, 0]);
  assert.equal(join('c@x.org', s.code, { team: 1 }).team, 1);
  assert.equal(join('c@x.org', s.code, { team: 5 }).error, 'invalid_team');
  ctl(s.sessionId, 'start');
  assert.equal(join('c@x.org', s.code, { team: 0 }).team, 1); // no switching once it has started
  const r = g.A({ action: 'liveResults', sessionId: s.sessionId });
  assert.deepEqual(r.joined.map((j) => j.team).sort(), [0, 1, 1]);
});

test('non-team sessions have no teams', () => {
  const s = create().session;
  assert.equal(join('a@x.org', s.code).team, -1);
});

test('codes are unique among open sessions and a new session can reuse an ended one', () => {
  const codes = new Set();
  for (let i = 0; i < 5; i++) codes.add(create({ title: `S${i}` }).session.code);
  assert.equal(codes.size, 5);
  assert.equal(create().error, 'too_many_sessions');
  const first = g.A({ action: 'liveMine' }).sessions[0];
  ctl(first.sessionId, 'end');
  assert.equal(create().result, 'success');
});

test('code generation never returns the code of an open session', () => {
  const open = create().session;
  g.run(`LS_ALPHABET = '${open.code[0]}${open.code[1]}'`); // a tiny alphabet makes collisions likely
  for (let i = 0; i < 20; i++) assert.notEqual(g.run('ls_newCode_()'), open.code);
});

test('a session expires 3 hours after creation', () => {
  const s = create().session;
  join('ada@x.org', s.code);
  ctl(s.sessionId, 'start');
  g.tick(3 * 3600 * 1000 - 60000);
  assert.equal(S('ada@x.org', { action: 'liveState', code: s.code }).session.phase, 'question');
  g.tick(120000);
  const st = S('ada@x.org', { action: 'liveState', code: s.code });
  assert.equal(st.session.status, 'ended');
  assert.equal(join('bob@x.org', s.code).error, 'session_ended');
  assert.equal(S('ada@x.org', { action: 'liveAnswer', code: s.code, index: 0, answer: 'a' }).error, 'session_ended');
  assert.equal(g.A({ action: 'liveMine' }).sessions.length, 0);
  assert.equal(g.A({ action: 'liveResults', sessionId: s.sessionId }).session.status, 'ended');
});

test('an expired code can be reused by a new session', () => {
  const s = create().session;
  g.tick(4 * 3600 * 1000);
  g.run(`ls_newCode_ = function () { return '${s.code}'; }`);
  const n = create().session;
  assert.equal(n.code, s.code);
  assert.equal(join('ada@x.org', s.code).session.title, 'Quiz');
  assert.equal(g.A({ action: 'liveResults', sessionId: n.sessionId }).joined.length, 1);
  assert.equal(g.A({ action: 'liveResults', sessionId: s.sessionId }).joined.length, 0);
});

test('rate limits: joins, answers and creating sessions', () => {
  const s = create().session;
  let last;
  for (let i = 0; i < 21; i++) last = join('spam@x.org', s.code);
  assert.equal(last.error, 'rate_limited');
  assert.equal(join('ok@x.org', s.code).result, 'success'); // another student is unaffected
  ctl(s.sessionId, 'start');
  join('ada@x.org', s.code);
  let r;
  for (let i = 0; i < 41; i++) r = S('ada@x.org', { action: 'liveAnswer', code: s.code, index: 0, answer: i % 2 ? 'a' : 'b' });
  assert.equal(r.error, 'rate_limited');
  g.tick(61000);
  assert.equal(S('ada@x.org', { action: 'liveAnswer', code: s.code, index: 0, answer: 'a' }).result, 'success');
  g.run('LS_MAX_OPEN_PER_OWNER = 100');
  let c;
  for (let i = 0; i < 31; i++) c = g.A({ action: 'liveCreate', questions: QS });
  assert.equal(c.error, 'rate_limited');
});

test('answer validation', () => {
  const s = create().session;
  join('ada@x.org', s.code);
  assert.equal(S('ada@x.org', { action: 'liveAnswer', code: s.code, index: 0, answer: 'a' }).error, 'wrong_question'); // lobby
  ctl(s.sessionId, 'start');
  assert.equal(S('ada@x.org', { action: 'liveAnswer', code: s.code, index: 0 }).error, 'invalid_answer');
  assert.equal(S('ada@x.org', { action: 'liveAnswer', code: s.code, index: 0, answer: 'x'.repeat(2500) }).error, 'answer_too_large');
  assert.equal(S('nope@x.org', { action: 'liveAnswer', code: s.code, index: 0, answer: 'a' }).error, 'not_joined');
});

test('session size cap', () => {
  const s = create().session;
  g.run('LS_MAX_PARTICIPANTS = 2');
  assert.equal(join('a@x.org', s.code).result, 'success');
  assert.equal(join('b@x.org', s.code).result, 'success');
  assert.equal(join('c@x.org', s.code).error, 'session_full');
  assert.equal(join('a@x.org', s.code).result, 'success'); // already in: rejoin is fine
});

test('leaderboard flag is stored and board op toggles it', () => {
  const s = create({ leaderboard: true }).session;
  assert.equal(s.leaderboard, true);
  assert.equal(ctl(s.sessionId, 'board', { leaderboard: false }).session.leaderboard, false);
});

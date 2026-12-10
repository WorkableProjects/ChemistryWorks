// ===========================================================================
// Live teacher-paced class sessions (8.1.0). The teacher shows one question at a time; students join with a short code
// and answer on their own devices. Dispatched through Code.gs's extension hook: apiAdmin_<action>(body, auth) and
// apiPublic_<action>(body). Transport is polling: students call liveState every ~2 s, the teacher calls liveResults.
//
// Hot state lives in CacheService (session, answers of the current question, participants, code lookup) so a poll costs no
// Sheet read; the Sheets below are the durable copy and rebuild the cache when it is empty.
//
// Sheets
//   LiveSessions   sessionId | code | owner | title | mode | teamCount | leaderboard | phase | index | total | rev | status |
//                  createdAt | expiresAt | updatedAt | source                      one row per session
//   LiveQuestions  key (sessionId|index) | sessionId | index | json                one row per question
//   LiveAnswers    key (sessionId|index|email) | sessionId | index | email | name | team | answerJson | answeredAt | updatedAt
//                  (modes 'cfu' and 'team' only; practice keeps answers in the cache, nothing is saved)
//   LiveJoins      key (sessionId|email) | sessionId | email | name | team | joinedAt
//
// Modes: 'practice' (nothing saved), 'cfu' (check for understanding: answers saved), 'team' (answers saved, students on teams).
// Phases: lobby -> question -> locked -> revealed -> question (next) ... -> ended.
//
// Actions
//   admin   liveCreate { title, mode, teamCount, leaderboard, questions[], source }    -> { session }
//           liveControl { sessionId, op: start | lock | reopen | reveal | next | end | board, leaderboard? } -> { session }
//           liveResults { sessionId, index?, all? }  -> { session, joined[], answers[] | answersByIndex }
//           liveQuestions { sessionId }              -> { questions[] }
//           liveMine {}                              -> { sessions[] }   (the caller's open sessions, to resume after a reload)
//   student liveJoin { code, team?, name? } / liveState { code, rev? } / liveAnswer { code, index, answer }
//
// Answers are stored raw; the teacher's browser grades them (answer keys are in the question data, client side by design).
// Students are only ever sent the question that is on screen.
// ===========================================================================

var LS_SESSIONS = 'LiveSessions';
var LS_SESSION_HEADERS = ['sessionId', 'code', 'owner', 'title', 'mode', 'teamCount', 'leaderboard', 'phase', 'index', 'total', 'rev', 'status', 'createdAt', 'expiresAt', 'updatedAt', 'source'];
var LS_QUESTIONS = 'LiveQuestions';
var LS_QUESTION_HEADERS = ['key', 'sessionId', 'index', 'json'];
var LS_ANSWERS = 'LiveAnswers';
var LS_ANSWER_HEADERS = ['key', 'sessionId', 'index', 'email', 'name', 'team', 'answerJson', 'answeredAt', 'updatedAt'];
var LS_JOINS = 'LiveJoins';
var LS_JOIN_HEADERS = ['key', 'sessionId', 'email', 'name', 'team', 'joinedAt'];

var LS_TTL_MS = 3 * 60 * 60 * 1000;          // a join code expires 3 hours after the session is created
var LS_CACHE_SECONDS = 3 * 60 * 60 + 600;
var LS_ALPHABET = 'ACDEFGHJKMNPRTUWXY';       // no letters that look like digits or each other
var LS_CODE_LENGTH = 5;
var LS_MODES = ['practice', 'cfu', 'team'];
var LS_MAX_QUESTIONS = 60;
var LS_MAX_QUESTION_CHARS = 45000;
var LS_MAX_ANSWER_CHARS = 2000;
var LS_MAX_PARTICIPANTS = 200;
var LS_MAX_OPEN_PER_OWNER = 5;
var LS_MAX_CREATES_PER_HOUR = 30;
var LS_CACHE_VALUE_CHARS = 90000;             // CacheService values are limited to 100 KB

// ---------------------------------------------------------------- small helpers

function ls_now_() { return new Date().getTime(); }
function ls_cache_() { try { return CacheService.getScriptCache(); } catch (e) { return null; } }
function ls_cget_(key) {
  var c = ls_cache_();
  if (!c) return null;
  try { var v = c.get(key); return v ? JSON.parse(v) : null; } catch (e) { return null; }
}
// false when the value is too large (the key is removed so a stale copy is never read).
function ls_cput_(key, obj) {
  var c = ls_cache_();
  if (!c) return false;
  try {
    var s = JSON.stringify(obj);
    if (s.length > LS_CACHE_VALUE_CHARS) { c.remove(key); return false; }
    c.put(key, s, LS_CACHE_SECONDS);
    return true;
  } catch (e) { return false; }
}
function ls_cdel_(key) { var c = ls_cache_(); if (c) { try { c.remove(key); } catch (e) { /* ignore */ } } }

// Per-minute counter; false once `limit` calls were made in this minute. No cache -> always allowed.
function ls_rate_(name, limit) {
  var c = ls_cache_();
  if (!c) return true;
  try {
    var k = 'lsr:' + name + ':' + Math.floor(ls_now_() / 60000);
    var n = num_(c.get(k), 0);
    if (n >= limit) return false;
    c.put(k, String(n + 1), 120);
    return true;
  } catch (e) { return true; }
}

function ls_normCode_(code) { return String(code == null ? '' : code).toUpperCase().replace(/[^A-Z]/g, ''); }

function ls_cleanName_(v) { return String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40); }

function ls_nameFor_(who, body) {
  var given = ls_cleanName_(body && body.name);
  if (given) return given;
  if (who.name) return ls_cleanName_(who.name);
  return ls_cleanName_(String(who.email).split('@')[0]);
}

function ls_owner_(auth) { return auth && auth.email ? auth.email : 'ADMIN_KEY'; }

// ---------------------------------------------------------------- sessions

function ls_toSession_(o) {
  return {
    sessionId: String(o.sessionId), code: String(o.code), owner: String(o.owner || ''), title: String(o.title || ''),
    mode: LS_MODES.indexOf(String(o.mode)) >= 0 ? String(o.mode) : 'practice', teamCount: Math.max(0, Math.floor(num_(o.teamCount, 0))),
    leaderboard: o.leaderboard === true || o.leaderboard === 'true', phase: String(o.phase || 'lobby'),
    index: Math.max(0, Math.floor(num_(o.index, 0))), total: Math.max(0, Math.floor(num_(o.total, 0))), rev: Math.max(0, Math.floor(num_(o.rev, 0))),
    status: String(o.status || 'open'), createdAt: iso_(o.createdAt), expiresAt: iso_(o.expiresAt), updatedAt: iso_(o.updatedAt), source: String(o.source || '')
  };
}

function ls_sessionRows_() {
  var sheet = getSheet_(LS_SESSIONS, LS_SESSION_HEADERS);
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, LS_SESSION_HEADERS.length).getValues().map(function (v) {
    var o = {};
    for (var i = 0; i < LS_SESSION_HEADERS.length; i++) o[LS_SESSION_HEADERS[i]] = v[i];
    return ls_toSession_(o);
  }).filter(function (s) { return s.sessionId; });
}

function ls_expired_(s) {
  var at = Date.parse(s.expiresAt);
  return isFinite(at) && at <= ls_now_();
}

function ls_save_(s) {
  withLock_(function () {
    var sheet = getSheet_(LS_SESSIONS, LS_SESSION_HEADERS);
    var vals = [LS_SESSION_HEADERS.map(function (h) { return s[h]; })];
    var row = findRow_(sheet, 1, s.sessionId);
    if (row) sheet.getRange(row, 1, 1, LS_SESSION_HEADERS.length).setValues(vals);
    else sheet.appendRow(vals[0]);
    ls_cput_('ls:' + s.sessionId, s);
  });
}

// The session by id (cache first). An open session past its expiry is closed here, so every caller sees it as ended.
function ls_load_(sid) {
  sid = String(sid || '');
  if (!sid) return null;
  var s = ls_cget_('ls:' + sid);
  if (!s) {
    var sheet = getSheet_(LS_SESSIONS, LS_SESSION_HEADERS);
    var row = findRow_(sheet, 1, sid);
    if (!row) return null;
    var v = sheet.getRange(row, 1, 1, LS_SESSION_HEADERS.length).getValues()[0];
    var o = {};
    for (var i = 0; i < LS_SESSION_HEADERS.length; i++) o[LS_SESSION_HEADERS[i]] = v[i];
    s = ls_toSession_(o);
    ls_cput_('ls:' + sid, s);
  }
  if (s.status === 'open' && ls_expired_(s)) {
    s.status = 'ended'; s.phase = 'ended'; s.rev += 1; s.updatedAt = new Date(ls_now_()).toISOString();
    ls_save_(s);
  }
  return s;
}

// The open session that has this code, else the session that last had it (ended), else null.
function ls_byCode_(code) {
  code = ls_normCode_(code);
  if (code.length !== LS_CODE_LENGTH) return null;
  var sid = ls_cget_('lsc:' + code);
  var s = sid ? ls_load_(sid) : null;
  if (s && s.code === code && s.status === 'open') return s;
  var best = null;
  ls_sessionRows_().forEach(function (r) {
    if (r.code !== code) return;
    if (!best || (r.status === 'open' && best.status !== 'open') || (r.status === best.status && r.createdAt > best.createdAt)) best = r;
  });
  if (!best) return null;
  var fresh = ls_load_(best.sessionId);
  if (fresh && fresh.status === 'open') ls_cput_('lsc:' + code, fresh.sessionId);
  return fresh;
}

function ls_newCode_() {
  var used = {};
  ls_sessionRows_().forEach(function (r) { if (r.status === 'open' && !ls_expired_(r)) used[r.code] = true; });
  for (var tries = 0; tries < 200; tries++) {
    var code = '';
    for (var i = 0; i < LS_CODE_LENGTH; i++) code += LS_ALPHABET.charAt(Math.floor(Math.random() * LS_ALPHABET.length));
    if (!used[code]) return code;
  }
  return '';
}

function ls_publicSession_(s) {
  return { id: s.sessionId, code: s.code, title: s.title, mode: s.mode, teamCount: s.teamCount, phase: s.phase, index: s.index, total: s.total, rev: s.rev, status: s.status };
}

function ls_adminSession_(s) {
  var o = ls_publicSession_(s);
  o.sessionId = s.sessionId; o.leaderboard = s.leaderboard; o.createdAt = s.createdAt; o.expiresAt = s.expiresAt; o.updatedAt = s.updatedAt; o.source = s.source; o.owner = s.owner;
  return o;
}

// ---------------------------------------------------------------- questions

function ls_question_(sid, index) {
  var ck = 'lsq:' + sid + ':' + index;
  var hit = ls_cget_(ck);
  if (hit) return hit;
  var sheet = getSheet_(LS_QUESTIONS, LS_QUESTION_HEADERS);
  var row = findRow_(sheet, 1, sid + '|' + index);
  if (!row) return null;
  var q = parseJson_(sheet.getRange(row, 4).getValue(), null);
  if (q) ls_cput_(ck, q);
  return q;
}

// ---------------------------------------------------------------- participants

function ls_joins_(sid) {
  var ck = 'lsj:' + sid;
  var hit = ls_cget_(ck);
  if (hit) return hit;
  var map = {};
  readCols_(getSheet_(LS_JOINS, LS_JOIN_HEADERS), ['sessionId', 'email', 'name', 'team', 'joinedAt']).forEach(function (r) {
    if (String(r.sessionId) !== sid) return;
    map[String(r.email)] = { name: String(r.name), team: Math.floor(num_(r.team, -1)), at: iso_(r.joinedAt) };
  });
  ls_cput_(ck, map);
  return map;
}

function ls_smallestTeam_(map, count) {
  var n = [];
  for (var i = 0; i < count; i++) n.push(0);
  Object.keys(map).forEach(function (e) { var t = map[e].team; if (t >= 0 && t < count) n[t] += 1; });
  var best = 0;
  for (var j = 1; j < count; j++) if (n[j] < n[best]) best = j;
  return best;
}

// ---------------------------------------------------------------- answers

// email -> { name, team, answer, at } for one question. Cache first; durable modes rebuild it from LiveAnswers.
function ls_answers_(s, index) {
  var ck = 'lsa:' + s.sessionId + ':' + index;
  var hit = ls_cget_(ck);
  if (hit) return hit;
  var map = {};
  if (s.mode !== 'practice') {
    readCols_(getSheet_(LS_ANSWERS, LS_ANSWER_HEADERS), ['sessionId', 'index', 'email', 'name', 'team', 'answerJson', 'updatedAt']).forEach(function (r) {
      if (String(r.sessionId) !== s.sessionId || Math.floor(num_(r.index, -1)) !== index) return;
      map[String(r.email)] = { name: String(r.name), team: Math.floor(num_(r.team, -1)), answer: parseJson_(r.answerJson, null), at: iso_(r.updatedAt) };
    });
    ls_cput_(ck, map);
  }
  return map;
}

function ls_answersAll_(s) {
  var out = {};
  if (s.mode === 'practice') {
    for (var i = 0; i < s.total; i++) { var m = ls_answers_(s, i); if (Object.keys(m).length) out[i] = m; }
    return out;
  }
  readCols_(getSheet_(LS_ANSWERS, LS_ANSWER_HEADERS), ['sessionId', 'index', 'email', 'name', 'team', 'answerJson', 'updatedAt']).forEach(function (r) {
    if (String(r.sessionId) !== s.sessionId) return;
    var idx = Math.floor(num_(r.index, -1));
    if (idx < 0) return;
    if (!out[idx]) out[idx] = {};
    out[idx][String(r.email)] = { name: String(r.name), team: Math.floor(num_(r.team, -1)), answer: parseJson_(r.answerJson, null), at: iso_(r.updatedAt) };
  });
  return out;
}

function ls_answerList_(map) {
  return Object.keys(map).map(function (e) {
    return { email: e, name: map[e].name, team: map[e].team, answer: map[e].answer, at: map[e].at };
  });
}

// ---------------------------------------------------------------- teacher actions

function apiAdmin_liveCreate(body, auth) {
  var owner = ls_owner_(auth);
  if (!ls_rate_('create:' + owner, LS_MAX_CREATES_PER_HOUR)) return { result: 'error', error: 'rate_limited' };
  var qs = body && body.questions;
  if (!Array.isArray(qs) || !qs.length) return { result: 'error', error: 'no_questions' };
  if (qs.length > LS_MAX_QUESTIONS) return { result: 'error', error: 'too_many_questions' };
  var jsons = [];
  for (var i = 0; i < qs.length; i++) {
    var q = qs[i];
    if (!q || typeof q !== 'object' || Array.isArray(q) || !q.type || q.id === undefined || q.id === null) return { result: 'error', error: 'invalid_question' };
    var json = JSON.stringify(q);
    if (json.length > LS_MAX_QUESTION_CHARS) return { result: 'error', error: 'question_too_large' };
    jsons.push(json);
  }
  var mode = String(body.mode || 'practice');
  if (LS_MODES.indexOf(mode) < 0) return { result: 'error', error: 'invalid_mode' };
  var teamCount = mode === 'team' ? Math.floor(num_(body.teamCount, 2)) : 0;
  if (mode === 'team' && (teamCount < 2 || teamCount > 6)) return { result: 'error', error: 'invalid_team_count' };

  return withLock_(function () {
    var now = ls_now_();
    var mine = ls_sessionRows_().filter(function (r) { return r.owner === owner && r.status === 'open' && !ls_expired_(r); });
    if (mine.length >= LS_MAX_OPEN_PER_OWNER) return { result: 'error', error: 'too_many_sessions' };
    var code = ls_newCode_();
    if (!code) return { result: 'error', error: 'no_code_available' };
    var s = ls_toSession_({
      sessionId: newId_('live'), code: code, owner: owner, title: String(body.title || 'Live session').trim().slice(0, 120) || 'Live session',
      mode: mode, teamCount: teamCount, leaderboard: body.leaderboard === true, phase: 'lobby', index: 0, total: qs.length, rev: 1, status: 'open',
      createdAt: new Date(now).toISOString(), expiresAt: new Date(now + LS_TTL_MS).toISOString(), updatedAt: new Date(now).toISOString(),
      source: String(body.source || '').slice(0, 120)
    });
    var qSheet = getSheet_(LS_QUESTIONS, LS_QUESTION_HEADERS);
    var rows = jsons.map(function (j, n) { return [s.sessionId + '|' + n, s.sessionId, n, j]; });
    qSheet.getRange(qSheet.getLastRow() + 1, 1, rows.length, LS_QUESTION_HEADERS.length).setValues(rows);
    ls_save_(s);
    ls_cput_('lsc:' + code, s.sessionId);
    return { result: 'success', session: ls_adminSession_(s) };
  });
}

function ls_mayControl_(s, auth) {
  return !!s && (auth.via === 'key' || auth.role === 'owner' || s.owner === ls_owner_(auth));
}

function apiAdmin_liveControl(body, auth) {
  var op = String(body && body.op || '');
  if (['start', 'lock', 'reopen', 'reveal', 'next', 'end', 'board'].indexOf(op) < 0) return { result: 'error', error: 'invalid_op' };
  return withLock_(function () {
    var s = ls_load_(body.sessionId);
    if (!s) return { result: 'error', error: 'not_found' };
    if (!ls_mayControl_(s, auth)) return { result: 'error', error: 'forbidden' };
    if (op === 'board') {
      s.leaderboard = body.leaderboard === true;
    } else if (op === 'end') {
      s.status = 'ended'; s.phase = 'ended';
    } else {
      if (s.status !== 'open' || s.phase === 'ended') return { result: 'error', error: 'session_ended' };
      var p = s.phase;
      if (op === 'start') {
        if (p !== 'lobby') return { result: 'error', error: 'invalid_phase' };
        s.phase = 'question'; s.index = 0;
      } else if (op === 'lock') {
        if (p !== 'question') return { result: 'error', error: 'invalid_phase' };
        s.phase = 'locked';
      } else if (op === 'reopen') {
        if (p !== 'locked') return { result: 'error', error: 'invalid_phase' };
        s.phase = 'question';
      } else if (op === 'reveal') {
        if (p !== 'question' && p !== 'locked') return { result: 'error', error: 'invalid_phase' };
        s.phase = 'revealed';
      } else if (op === 'next') {
        if (p === 'lobby') return { result: 'error', error: 'invalid_phase' };
        if (s.index + 1 >= s.total) { s.status = 'ended'; s.phase = 'ended'; }
        else { s.index += 1; s.phase = 'question'; }
      }
    }
    s.rev += 1;
    s.updatedAt = new Date(ls_now_()).toISOString();
    ls_save_(s);
    return { result: 'success', session: ls_adminSession_(s) };
  });
}

function ls_joinedList_(s) {
  var map = ls_joins_(s.sessionId);
  return Object.keys(map).map(function (e) { return { email: e, name: map[e].name, team: map[e].team }; });
}

// { sessionId, index?, all? } -> the roster plus answers for one question (default: the current one) or for all of them.
function apiAdmin_liveResults(body, auth) {
  var s = ls_load_(body && body.sessionId);
  if (!s) return { result: 'error', error: 'not_found' };
  if (!ls_mayControl_(s, auth)) return { result: 'error', error: 'forbidden' };
  var out = { result: 'success', session: ls_adminSession_(s), joined: ls_joinedList_(s) };
  if (body.all === true) {
    var all = ls_answersAll_(s);
    out.answersByIndex = {};
    Object.keys(all).forEach(function (k) { out.answersByIndex[k] = ls_answerList_(all[k]); });
    return out;
  }
  var idx = body.index === undefined || body.index === null ? s.index : Math.floor(num_(body.index, s.index));
  out.index = idx;
  out.answers = s.phase === 'lobby' || idx < 0 || idx >= s.total ? [] : ls_answerList_(ls_answers_(s, idx));
  return out;
}

function apiAdmin_liveQuestions(body, auth) {
  var s = ls_load_(body && body.sessionId);
  if (!s) return { result: 'error', error: 'not_found' };
  if (!ls_mayControl_(s, auth)) return { result: 'error', error: 'forbidden' };
  var qs = [];
  for (var i = 0; i < s.total; i++) {
    var q = ls_question_(s.sessionId, i);
    if (q) qs.push(q);
  }
  return { result: 'success', session: ls_adminSession_(s), questions: qs };
}

function apiAdmin_liveMine(body, auth) {
  var owner = ls_owner_(auth);
  var list = ls_sessionRows_().filter(function (r) { return r.status === 'open' && !ls_expired_(r) && (auth.via === 'key' || r.owner === owner); });
  list.sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
  return { result: 'success', sessions: list.map(ls_adminSession_) };
}

// ---------------------------------------------------------------- student actions

// What a student needs: the session, their team, the question on screen (not before the session starts) and their own answer.
function ls_studentState_(s, email, join, joinedCount) {
  var out = { result: 'success', session: ls_publicSession_(s), team: join ? join.team : -1, name: join ? join.name : '' };
  if (joinedCount !== undefined) out.joined = joinedCount;
  if (s.status === 'open' && s.phase !== 'lobby' && s.phase !== 'ended') {
    out.question = ls_question_(s.sessionId, s.index);
    var mine = ls_answers_(s, s.index)[email];
    out.myAnswer = mine ? mine.answer : null;
    out.answered = !!mine;
  }
  return out;
}

function apiPublic_liveJoin(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  if (!ls_rate_('join:' + who.email, 20)) return { result: 'error', error: 'rate_limited' };
  var s = ls_byCode_(body && body.code);
  if (!s) return { result: 'error', error: 'not_found' };
  if (s.status !== 'open') return { result: 'error', error: 'session_ended' };
  return withLock_(function () {
    var map = ls_joins_(s.sessionId);
    var mine = map[who.email];
    var wantsTeam = body.team !== undefined && body.team !== null && body.team !== '';
    var team = -1;
    if (s.teamCount > 0) {
      var picked = wantsTeam ? Math.floor(num_(body.team, -1)) : -1;
      if (wantsTeam && (picked < 0 || picked >= s.teamCount)) return { result: 'error', error: 'invalid_team' };
      if (mine && mine.team >= 0) team = mine.team;
      if (picked >= 0 && (!mine || s.phase === 'lobby')) team = picked;
      if (team < 0) team = ls_smallestTeam_(map, s.teamCount);
    }
    var name = ls_cleanName_(body && body.name) || (mine ? mine.name : ls_nameFor_(who, body));
    if (!mine && Object.keys(map).length >= LS_MAX_PARTICIPANTS) return { result: 'error', error: 'session_full' };
    if (!mine || mine.team !== team || mine.name !== name) {
      var joinedAt = mine ? mine.at : new Date(ls_now_()).toISOString();
      map[who.email] = { name: name, team: team, at: joinedAt };
      var sheet = getSheet_(LS_JOINS, LS_JOIN_HEADERS);
      var key = s.sessionId + '|' + who.email;
      var row = findRow_(sheet, 1, key);
      var vals = [[key, s.sessionId, who.email, name, team, joinedAt]];
      if (row) sheet.getRange(row, 1, 1, LS_JOIN_HEADERS.length).setValues(vals); else sheet.appendRow(vals[0]);
      ls_cput_('lsj:' + s.sessionId, map);
    }
    return ls_studentState_(s, who.email, map[who.email], Object.keys(map).length);
  });
}

// { code, rev? }. A student who has not joined (or whose cache was lost) gets not_joined and joins again.
function apiPublic_liveState(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  if (!ls_rate_('state:' + who.email, 120)) return { result: 'error', error: 'rate_limited' };
  var s = ls_byCode_(body && body.code);
  if (!s) return { result: 'error', error: 'not_found' };
  var map = ls_joins_(s.sessionId);
  var join = map[who.email];
  if (!join) return { result: 'error', error: s.status === 'open' ? 'not_joined' : 'session_ended' };
  if (body.rev !== undefined && body.rev !== null && num_(body.rev, -1) === s.rev && s.status === 'open') {
    return { result: 'success', unchanged: true, session: { code: s.code, phase: s.phase, index: s.index, rev: s.rev, status: s.status }, joined: Object.keys(map).length };
  }
  return ls_studentState_(s, who.email, join, Object.keys(map).length);
}

// { code, index, answer }: only while the question is open. A student may change the answer until the teacher locks it.
function apiPublic_liveAnswer(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  if (!ls_rate_('answer:' + who.email, 40)) return { result: 'error', error: 'rate_limited' };
  var s = ls_byCode_(body && body.code);
  if (!s) return { result: 'error', error: 'not_found' };
  if (s.status !== 'open') return { result: 'error', error: 'session_ended' };
  var index = Math.floor(num_(body.index, -1));
  if (index !== s.index || s.phase === 'lobby') return { result: 'error', error: 'wrong_question' };
  if (s.phase !== 'question') return { result: 'error', error: 'locked' };
  var answer = body.answer;
  if (answer === undefined) return { result: 'error', error: 'invalid_answer' };
  var json = JSON.stringify(answer);
  if (json === undefined || json.length > LS_MAX_ANSWER_CHARS) return { result: 'error', error: 'answer_too_large' };
  return withLock_(function () {
    var join = ls_joins_(s.sessionId)[who.email];
    if (!join) return { result: 'error', error: 'not_joined' };
    var cur = ls_load_(s.sessionId); // the teacher may have locked while this call waited for the lock
    if (cur.phase !== 'question' || cur.index !== index) return { result: 'error', error: 'locked' };
    var map = ls_answers_(s, index);
    var nowIso = new Date(ls_now_()).toISOString();
    var first = map[who.email] ? map[who.email].at : nowIso;
    map[who.email] = { name: join.name, team: join.team, answer: answer, at: nowIso };
    if (!ls_cput_('lsa:' + s.sessionId + ':' + index, map) && s.mode === 'practice') return { result: 'error', error: 'too_many_answers' };
    if (s.mode !== 'practice') {
      var sheet = getSheet_(LS_ANSWERS, LS_ANSWER_HEADERS);
      var key = s.sessionId + '|' + index + '|' + who.email;
      var row = findRow_(sheet, 1, key);
      var vals = [[key, s.sessionId, index, who.email, join.name, join.team, json, first, nowIso]];
      if (row) sheet.getRange(row, 1, 1, LS_ANSWER_HEADERS.length).setValues(vals); else sheet.appendRow(vals[0]);
    }
    return { result: 'success', answered: true, count: Object.keys(map).length };
  });
}

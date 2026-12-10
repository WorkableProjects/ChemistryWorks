// ===========================================================================
// Virtual lab notebooks (#74): published labs, group notebooks with a contribution log, submissions with rubric grades.
// Dispatched through Code.gs's extension hook: apiAdmin_<action>(body, auth) and apiPublic_<action>(body).
//
// Sheets
//   Labs            code | title | labJson | status (open|closed|deleted) | updatedBy | updatedAt
//   LabNotebooks    key | code | scope | sectionId | valueJson | version | author | authorName | updatedAt
//                   one row per (lab, scope, section). scope is 'g:<groupId>' for a shared section of a group lab and
//                   's:<email>' for everything else. Photos use the section id '<dataSection>~p1' .. '~p4'.
//   LabLog          time | code | scope | sectionId | email | name | summary           (the contribution log)
//   LabGroups       code | groupsJson | updatedAt        groups: [{ id, name, emails, joinCode }]
//   LabSubmissions  key | code | email | name | status (submitted|returned) | submittedAt | gradesJson | feedback | total | possible
//                   | released | gradedBy | gradedAt | autoJson
//
// Saving a section is last-write-wins. The reply says `conflict: true` (with who wrote the version the student had not seen)
// when someone else saved the section after the student last loaded it, so the screen can tell them.
// The browser (js/lib/lab.js) does all the checking of data and calculations; the backend stores and shares.
// ===========================================================================

var LB_LABS = 'Labs';
var LB_LABS_HEADERS = ['code', 'title', 'labJson', 'status', 'updatedBy', 'updatedAt'];
var LB_NB = 'LabNotebooks';
var LB_NB_HEADERS = ['key', 'code', 'scope', 'sectionId', 'valueJson', 'version', 'author', 'authorName', 'updatedAt'];
var LB_LOG = 'LabLog';
var LB_LOG_HEADERS = ['time', 'code', 'scope', 'sectionId', 'email', 'name', 'summary'];
var LB_GROUPS = 'LabGroups';
var LB_GROUPS_HEADERS = ['code', 'groupsJson', 'updatedAt'];
var LB_SUB = 'LabSubmissions';
var LB_SUB_HEADERS = ['key', 'code', 'email', 'name', 'status', 'submittedAt', 'gradesJson', 'feedback', 'total', 'possible', 'released', 'gradedBy', 'gradedAt', 'autoJson'];
var LB_SHARED_KINDS = ['procedure', 'data', 'graph'];
var LB_MAX_VALUE = 45000;
var LB_MAX_GROUPS = 60;
var LB_LOG_TAIL = 40;
var LB_CODE_RE = /^[A-Z0-9_-]{2,32}$/;
var LB_JOIN_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function lbIsObj_(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function lbCode_(v) { return String(v == null ? '' : v).trim().toUpperCase(); }
function lbNow_() { return new Date().toISOString(); }
function lbClean_(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n); }
function lbKey_(a, b, c) { return [a, b, c].filter(function (x) { return x !== undefined; }).join('|'); }

// ---------- labs ----------
function lbLabRow_(code) {
  var rows = sheetRows_(LB_LABS, LB_LABS_HEADERS).values;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === code) {
      var lab = parseJson_(rows[i][2], null);
      if (!lab) return null;
      return { lab: lab, status: String(rows[i][3] || 'open'), title: String(rows[i][1]), updatedAt: iso_(rows[i][5]) };
    }
  }
  return null;
}

function lbSection_(lab, id) {
  var list = Array.isArray(lab.sections) ? lab.sections : [];
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
  return null;
}

// -> { section, photo } for a plain section id or a photo slot of a data section; null when it is not one of the lab's.
function lbResolve_(lab, sectionId) {
  var m = /^(.+)~p([1-4])$/.exec(String(sectionId));
  if (m) {
    var d = lbSection_(lab, m[1]);
    return d && d.kind === 'data' && d.photos !== false ? { section: d, photo: Number(m[2]) } : null;
  }
  var s = lbSection_(lab, String(sectionId));
  return s && ['purpose'].indexOf(s.kind) < 0 ? { section: s, photo: 0 } : null;
}

function lbShared_(lab, section) { return lab.groups === true && LB_SHARED_KINDS.indexOf(section.kind) >= 0; }

// ---------- groups ----------
function lbGroups_(code) {
  var rows = sheetRows_(LB_GROUPS, LB_GROUPS_HEADERS).values;
  for (var i = 0; i < rows.length; i++) if (String(rows[i][0]) === code) return parseJson_(rows[i][1], []) || [];
  return [];
}
function lbGroupOf_(groups, email) {
  for (var i = 0; i < groups.length; i++) if (groups[i].emails.indexOf(email) >= 0) return groups[i];
  return null;
}
function lbJoinCode_() {
  var s = '';
  for (var i = 0; i < 5; i++) s += LB_JOIN_CHARS.charAt(Math.floor(Math.random() * LB_JOIN_CHARS.length));
  return s;
}
function lbCleanGroups_(list) {
  var seenEmail = {};
  var seenId = {};
  var out = [];
  (Array.isArray(list) ? list : []).slice(0, LB_MAX_GROUPS).forEach(function (g, i) {
    if (!lbIsObj_(g)) return;
    var id = ID_SAFE_RE.test(String(g.id || '')) && String(g.id).length <= 20 ? String(g.id) : 'g' + (i + 1);
    if (seenId[id]) id = id + '-' + (i + 1);
    seenId[id] = true;
    var emails = cleanEmails_(g.emails).filter(function (e) { if (seenEmail[e]) return false; seenEmail[e] = true; return true; });
    var code = lbClean_(g.joinCode, 8).toUpperCase().replace(/[^A-Z0-9]/g, '');
    out.push({ id: id, name: lbClean_(g.name, 60) || 'Group ' + (i + 1), emails: emails, joinCode: code || lbJoinCode_() });
  });
  return out;
}
function lbSaveGroups_(code, groups) {
  upsertByKey_(getSheet_(LB_GROUPS, LB_GROUPS_HEADERS), ['code'], { code: code, groupsJson: JSON.stringify(groups), updatedAt: lbNow_() });
}

// ---------- notebook rows ----------
function lbNbRows_(code) {
  return sheetRows_(LB_NB, LB_NB_HEADERS).values.filter(function (v) { return String(v[1]) === code; }).map(function (v) {
    return { scope: String(v[2]), sectionId: String(v[3]), value: parseJson_(v[4], {}) || {}, version: num_(v[5], 0), by: String(v[6]), byName: String(v[7]), at: String(v[8]) };
  });
}
function lbSectionOut_(r) { return { value: r.value, version: r.version, by: r.by, byName: r.byName, at: r.at }; }

// The sections one student sees: their group's shared rows and their own. `since` (ISO text) limits to rows written at or after it.
function lbVisible_(lab, rows, email, group, since) {
  var sections = {};
  rows.forEach(function (r) {
    var res = lbResolve_(lab, r.sectionId);
    if (!res) return;
    var want = lbShared_(lab, res.section) ? (group ? 'g:' + group.id : '') : 's:' + email;
    if (!want || r.scope !== want) return;
    if (since && r.at < since) return;
    sections[r.sectionId] = lbSectionOut_(r);
  });
  return sections;
}

function lbLogTail_(code, scope) {
  var sheet = getSheet_(LB_LOG, LB_LOG_HEADERS);
  var last = sheet.getLastRow();
  var out = [];
  if (last < 2) return out;
  var from = Math.max(2, last - 400);
  sheet.getRange(from, 1, last - from + 1, LB_LOG_HEADERS.length).getValues().forEach(function (v) {
    if (String(v[1]) === code && String(v[2]) === scope) out.push({ at: String(v[0]), sectionId: String(v[3]), email: String(v[4]), name: String(v[5]), summary: String(v[6]) });
  });
  return out.slice(-LB_LOG_TAIL).reverse();
}

// ---------- submissions ----------
function lbSubRow_(code, email) {
  var rows = sheetRows_(LB_SUB, LB_SUB_HEADERS).values;
  for (var i = 0; i < rows.length; i++) if (String(rows[i][1]) === code && String(rows[i][2]) === email) return lbSubOut_(rows[i]);
  return null;
}
function lbSubOut_(v) {
  return { code: String(v[1]), email: String(v[2]), name: String(v[3]), status: String(v[4]), submittedAt: String(v[5]), grades: parseJson_(v[6], {}) || {}, feedback: String(v[7] || ''),
    total: num_(v[8], 0), possible: num_(v[9], 0), released: v[10] === true || String(v[10]).toLowerCase() === 'true', gradedBy: String(v[11] || ''), gradedAt: String(v[12] || ''),
    auto: parseJson_(v[13], null) };
}
// What a student may see of their own submission: grades only once released.
function lbSubForStudent_(s) {
  if (!s) return null;
  var o = { status: s.status, submittedAt: s.submittedAt, released: s.released };
  if (s.released) { o.grades = s.grades; o.feedback = s.feedback; o.total = s.total; o.possible = s.possible; }
  return o;
}
function lbSubWrite_(code, email, fields) {
  return upsertByKey_(getSheet_(LB_SUB, LB_SUB_HEADERS), ['key'], Object.assign({ key: lbKey_(code, email), code: code, email: email }, fields));
}

// -> { who, lab, status, group, groups } | { error }
function lbStudentLab_(body) {
  var who = studentFromToken_(body);
  if (who.error) return { error: who.error };
  var code = lbCode_(body.code);
  if (!LB_CODE_RE.test(code)) return { error: 'invalid_request' };
  var hit = lbLabRow_(code);
  if (!hit || hit.status === 'deleted') return { error: 'not_found' };
  var lab = hit.lab;
  if (Array.isArray(lab.classIds) && lab.classIds.length) {
    var mine = classesOfEmail_(who.email).map(function (c) { return c.id; });
    if (!lab.classIds.some(function (id) { return mine.indexOf(id) >= 0; })) return { error: 'not_in_class' };
  }
  var groups = lab.groups === true ? lbGroups_(code) : [];
  return { who: who, lab: lab, status: hit.status, code: code, groups: groups, group: lab.groups === true ? lbGroupOf_(groups, who.email) : null };
}

function lbGroupOut_(g) { return g ? { id: g.id, name: g.name, emails: g.emails, joinCode: g.joinCode } : null; }

// ---------- student actions ----------
// { code, idToken } -> { lab, status, group, sections, log, submission }
function apiPublic_labGet(body) {
  var c = lbStudentLab_(body);
  if (c.error) return { result: 'error', error: c.error };
  var rows = lbNbRows_(c.code);
  var out = { result: 'success', lab: c.lab, status: c.status, group: lbGroupOut_(c.group), sections: lbVisible_(c.lab, rows, c.who.email, c.group, ''),
    submission: lbSubForStudent_(lbSubRow_(c.code, c.who.email)), now: lbNow_() };
  out.log = c.group ? lbLogTail_(c.code, 'g:' + c.group.id) : [];
  return out;
}

// { idToken } -> { labs: [{ code, title, status, submission? }] }
function apiPublic_labMyList(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var mine = classesOfEmail_(who.email).map(function (c) { return c.id; });
  var labs = [];
  sheetRows_(LB_LABS, LB_LABS_HEADERS).values.forEach(function (v) {
    if (String(v[3] || 'open') === 'deleted') return;
    var lab = parseJson_(v[2], null);
    if (!lab) return;
    if (Array.isArray(lab.classIds) && lab.classIds.length && !lab.classIds.some(function (id) { return mine.indexOf(id) >= 0; })) return;
    labs.push({ code: String(v[0]), title: String(v[1]), status: String(v[3] || 'open'), submission: lbSubForStudent_(lbSubRow_(String(v[0]), who.email)) });
  });
  return { result: 'success', labs: labs };
}

// { code, sectionId, value, baseVersion?, summary?, idToken } -> { version, at, conflict?, previous? }
function apiPublic_labSave(body) {
  var c = lbStudentLab_(body);
  if (c.error) return { result: 'error', error: c.error };
  if (c.status === 'closed') return { result: 'error', error: 'closed' };
  var sectionId = String(body.sectionId || '');
  var res = lbResolve_(c.lab, sectionId);
  if (!res) return { result: 'error', error: 'unknown_section' };
  if (!lbIsObj_(body.value)) return { result: 'error', error: 'invalid_request' };
  var json = JSON.stringify(body.value);
  if (json.length > LB_MAX_VALUE) return { result: 'error', error: 'too_large' };
  if (res.photo && body.value.url !== undefined && !/^data:image\//.test(String(body.value.url))) return { result: 'error', error: 'invalid_request' };
  var shared = lbShared_(c.lab, res.section) || (res.photo && c.lab.groups === true);
  if (shared && !c.group) return { result: 'error', error: 'no_group' };
  var sub = lbSubRow_(c.code, c.who.email);
  if (sub && sub.status === 'submitted' && !shared) return { result: 'error', error: 'already_submitted' };
  // Data entry stays locked until this student passed the safety check.
  var needsSafety = ['data', 'calculations', 'graph'].indexOf(res.section.kind) >= 0 || res.photo;
  var hasSafety = (c.lab.sections || []).some(function (s) { return s.kind === 'safety'; });
  if (needsSafety && hasSafety) {
    var safeIds = (c.lab.sections || []).filter(function (s) { return s.kind === 'safety'; }).map(function (s) { return s.id; });
    var mine = lbNbRows_(c.code).filter(function (r) { return r.scope === 's:' + c.who.email && safeIds.indexOf(r.sectionId) >= 0 && r.value.passed === true; });
    if (mine.length < safeIds.length) return { result: 'error', error: 'safety_required' };
  }
  var scope = shared ? 'g:' + c.group.id : 's:' + c.who.email;
  var baseVersion = body.baseVersion === undefined || body.baseVersion === null ? null : num_(body.baseVersion, 0);
  var info = { changed: false };
  var now = lbNow_();
  var stored = upsertByKey_(getSheet_(LB_NB, LB_NB_HEADERS), ['key'], {
    key: lbKey_(c.code, scope, sectionId), code: c.code, scope: scope, sectionId: sectionId, valueJson: json, author: c.who.email, authorName: lbClean_(c.who.name, 120), updatedAt: now
  }, function (existing) {
    var prev = existing ? num_(existing.version, 0) : 0;
    info.changed = !existing || String(existing.valueJson) !== json;
    if (existing && baseVersion !== null && prev > baseVersion && String(existing.author) !== c.who.email) {
      info.conflict = true;
      info.previous = { by: String(existing.author), name: String(existing.authorName), at: String(existing.updatedAt), version: prev };
    }
    return { version: prev + 1 };
  });
  if (info.changed && shared) {
    getSheet_(LB_LOG, LB_LOG_HEADERS).appendRow([now, c.code, scope, sectionId, c.who.email, text_(lbClean_(c.who.name, 120)), text_(lbClean_(body.summary, 200) || 'edited ' + res.section.kind)]);
  }
  var out = { result: 'success', version: num_(stored.values.version, 1), at: now };
  if (info.conflict) { out.conflict = true; out.previous = info.previous; }
  return out;
}

// { code, since, idToken } -> { sections (written at or after `since`), log, group, now }
function apiPublic_labPoll(body) {
  var c = lbStudentLab_(body);
  if (c.error) return { result: 'error', error: c.error };
  var since = lbClean_(body.since, 40);
  return { result: 'success', sections: lbVisible_(c.lab, lbNbRows_(c.code), c.who.email, c.group, since), group: lbGroupOut_(c.group),
    log: c.group ? lbLogTail_(c.code, 'g:' + c.group.id) : [], status: c.status, now: lbNow_() };
}

// { code, groupCode, idToken } -> { group }. Moves the student out of any other group of this lab.
function apiPublic_labJoinGroup(body) {
  var c = lbStudentLab_(body);
  if (c.error) return { result: 'error', error: c.error };
  if (c.lab.groups !== true) return { result: 'error', error: 'no_groups' };
  var sub = lbSubRow_(c.code, c.who.email);
  if (sub && sub.status === 'submitted') return { result: 'error', error: 'already_submitted' };
  var want = lbClean_(body.groupCode, 12).toUpperCase();
  return withLock_(function () {
    var groups = lbGroups_(c.code);
    var target = groups.filter(function (g) { return String(g.joinCode).toUpperCase() === want; })[0];
    if (!want || !target) return { result: 'error', error: 'unknown_group_code' };
    if (target.emails.indexOf(c.who.email) < 0) {
      var cap = Math.max(2, num_(c.lab.maxGroupSize, 4));
      if (target.emails.length >= cap) return { result: 'error', error: 'group_full' };
      groups.forEach(function (g) { g.emails = g.emails.filter(function (e) { return e !== c.who.email; }); });
      target.emails.push(c.who.email);
      lbSaveGroups_(c.code, groups);
    }
    return { result: 'success', group: lbGroupOut_(target) };
  });
}

// { code, auto?, idToken } -> { submission }. The browser checked the notebook; the backend only requires a passed safety check.
function apiPublic_labSubmit(body) {
  var c = lbStudentLab_(body);
  if (c.error) return { result: 'error', error: c.error };
  if (c.status === 'closed') return { result: 'error', error: 'closed' };
  if (c.lab.groups === true && !c.group) return { result: 'error', error: 'no_group' };
  var sub = lbSubRow_(c.code, c.who.email);
  if (sub && sub.status === 'submitted') return { result: 'error', error: 'already_submitted' };
  var safeIds = (c.lab.sections || []).filter(function (s) { return s.kind === 'safety'; }).map(function (s) { return s.id; });
  if (safeIds.length) {
    var passed = lbNbRows_(c.code).filter(function (r) { return r.scope === 's:' + c.who.email && safeIds.indexOf(r.sectionId) >= 0 && r.value.passed === true; });
    if (passed.length < safeIds.length) return { result: 'error', error: 'safety_required' };
  }
  var auto = lbIsObj_(body.auto) ? { earned: num_(body.auto.earned, 0), possible: num_(body.auto.possible, 0) } : null;
  var now = lbNow_();
  lbSubWrite_(c.code, c.who.email, { name: lbClean_(c.who.name, 120), status: 'submitted', submittedAt: now, autoJson: auto ? JSON.stringify(auto) : '' });
  return { result: 'success', submission: { status: 'submitted', submittedAt: now, released: false } };
}

// ---------- admin actions ----------
// { lab, status? } -> { code, status }. The browser validates the lab; the backend checks only what it relies on.
function apiAdmin_labPublish(body, auth) {
  var lab = body.lab;
  if (!lbIsObj_(lab)) return { result: 'error', error: 'invalid_request' };
  var code = lbCode_(lab.code);
  if (!LB_CODE_RE.test(code)) return { result: 'error', error: 'invalid_code' };
  if (!String(lab.title || '').trim()) return { result: 'error', error: 'missing_title' };
  if (!Array.isArray(lab.sections) || !lab.sections.length) return { result: 'error', error: 'invalid_lab' };
  var ids = {};
  for (var i = 0; i < lab.sections.length; i++) {
    var s = lab.sections[i];
    if (!lbIsObj_(s) || !/^[A-Za-z][A-Za-z0-9_-]{0,38}$/.test(String(s.id || '')) || ids[s.id]) return { result: 'error', error: 'invalid_lab' };
    ids[s.id] = true;
  }
  lab.code = code;
  var json = JSON.stringify(lab);
  if (json.length > MAX_CELL_CHARS) return { result: 'error', error: 'lab_too_large' };
  var status = body.status === 'closed' ? 'closed' : 'open';
  upsertByKey_(getSheet_(LB_LABS, LB_LABS_HEADERS), ['code'], { code: code, title: lbClean_(lab.title, 200), labJson: json, status: status, updatedBy: actorOf_(auth), updatedAt: lbNow_() });
  appendLog_(auth, 'labPublish', code, lbClean_(lab.title, 100));
  return { result: 'success', code: code, status: status };
}

function apiAdmin_labSetStatus(body, auth) {
  var code = lbCode_(body.code);
  var hit = lbLabRow_(code);
  if (!hit) return { result: 'error', error: 'not_found' };
  var status = body.status === 'closed' ? 'closed' : body.status === 'deleted' ? 'deleted' : 'open';
  upsertByKey_(getSheet_(LB_LABS, LB_LABS_HEADERS), ['code'], { code: code, status: status, updatedBy: actorOf_(auth), updatedAt: lbNow_() });
  appendLog_(auth, 'labSetStatus', code, status);
  return { result: 'success', code: code, status: status };
}

function apiAdmin_labDelete(body, auth) {
  body.status = 'deleted';
  return apiAdmin_labSetStatus(body, auth);
}

function apiAdmin_labAdminList(body) {
  var subs = sheetRows_(LB_SUB, LB_SUB_HEADERS).values;
  var labs = [];
  sheetRows_(LB_LABS, LB_LABS_HEADERS).values.forEach(function (v) {
    var status = String(v[3] || 'open');
    if (status === 'deleted') return;
    var code = String(v[0]);
    var mine = subs.filter(function (s) { return String(s[1]) === code; });
    labs.push({ code: code, title: String(v[1]), status: status, updatedAt: iso_(v[5]), submitted: mine.length, graded: mine.filter(function (s) { return s[6] !== ''; }).length });
  });
  return { result: 'success', labs: labs };
}

function apiAdmin_labAdminGet(body) {
  var code = lbCode_(body.code);
  var hit = lbLabRow_(code);
  if (!hit || hit.status === 'deleted') return { result: 'error', error: 'not_found' };
  return { result: 'success', lab: hit.lab, status: hit.status, groups: lbGroups_(code), updatedAt: hit.updatedAt };
}

// { code, groups: [{ id?, name, emails, joinCode? }] } -> { groups } (cleaned; join codes made where missing)
function apiAdmin_labSaveGroups(body, auth) {
  var code = lbCode_(body.code);
  if (!lbLabRow_(code)) return { result: 'error', error: 'not_found' };
  var groups = lbCleanGroups_(body.groups);
  var json = JSON.stringify(groups);
  if (json.length > MAX_CELL_CHARS) return { result: 'error', error: 'too_large' };
  lbSaveGroups_(code, groups);
  appendLog_(auth, 'labSaveGroups', code, groups.length + ' groups');
  return { result: 'success', groups: groups };
}

// { code } -> { students: [{ email, name, groupId, status, submittedAt, total, possible, released, graded }], groups }
function apiAdmin_labResults(body) {
  var code = lbCode_(body.code);
  var hit = lbLabRow_(code);
  if (!hit) return { result: 'error', error: 'not_found' };
  var groups = lbGroups_(code);
  var by = {};
  var touch = function (email, name) { if (!by[email]) by[email] = { email: email, name: '', status: 'working' }; if (name && !by[email].name) by[email].name = name; return by[email]; };
  groups.forEach(function (g) { g.emails.forEach(function (e) { touch(e, '').groupId = g.id; }); });
  lbNbRows_(code).forEach(function (r) { if (r.scope.indexOf('s:') === 0) touch(r.scope.slice(2), r.byName); else if (r.by) touch(r.by, r.byName); });
  sheetRows_(LB_SUB, LB_SUB_HEADERS).values.forEach(function (v) {
    if (String(v[1]) !== code) return;
    var s = lbSubOut_(v);
    var o = touch(s.email, s.name);
    o.status = s.status; o.submittedAt = s.submittedAt; o.total = s.total; o.possible = s.possible; o.released = s.released; o.graded = !!s.gradedAt; o.auto = s.auto;
  });
  var list = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.email < b.email ? -1 : 1; });
  return { result: 'success', students: list, groups: groups, rubric: hit.lab.rubric || [] };
}

// { code, email } -> the notebook that student sees (their group's shared sections and their own), the log and the submission
function apiAdmin_labNotebook(body) {
  var code = lbCode_(body.code);
  var email = normEmail_(body.email);
  var hit = lbLabRow_(code);
  if (!hit) return { result: 'error', error: 'not_found' };
  var groups = hit.lab.groups === true ? lbGroups_(code) : [];
  var group = hit.lab.groups === true ? lbGroupOf_(groups, email) : null;
  return { result: 'success', lab: hit.lab, group: lbGroupOut_(group), sections: lbVisible_(hit.lab, lbNbRows_(code), email, group, ''), submission: lbSubRow_(code, email),
    log: group ? lbLogTail_(code, 'g:' + group.id) : [] };
}

// { code, email, grades: { rubricId: points }, feedback, release } -> { submission }
function apiAdmin_labGrade(body, auth) {
  var code = lbCode_(body.code);
  var email = normEmail_(body.email);
  var hit = lbLabRow_(code);
  if (!hit) return { result: 'error', error: 'not_found' };
  if (!lbSubRow_(code, email)) return { result: 'error', error: 'not_submitted' };
  var rubric = Array.isArray(hit.lab.rubric) ? hit.lab.rubric : [];
  var g = lbIsObj_(body.grades) ? body.grades : {};
  var grades = {};
  var total = 0;
  var possible = 0;
  rubric.forEach(function (r) {
    possible += num_(r.points, 0);
    if (g[r.id] === undefined || g[r.id] === null || g[r.id] === '') return;
    var n = Math.min(num_(r.points, 0), Math.max(0, Math.round(num_(g[r.id], 0) * 100) / 100));
    grades[r.id] = n;
    total += n;
  });
  var fields = { gradesJson: JSON.stringify(grades), feedback: lbClean_(body.feedback, 4000), total: Math.round(total * 100) / 100, possible: possible, gradedBy: actorOf_(auth), gradedAt: lbNow_() };
  if (body.release !== undefined) fields.released = body.release === true;
  lbSubWrite_(code, email, fields);
  appendLog_(auth, 'labGrade', code + ' ' + email, total + '/' + possible);
  return { result: 'success', submission: lbSubRow_(code, email) };
}

// { code, email } -> lets the student edit and hand in again
function apiAdmin_labReturn(body, auth) {
  var code = lbCode_(body.code);
  var email = normEmail_(body.email);
  if (!lbSubRow_(code, email)) return { result: 'error', error: 'not_submitted' };
  lbSubWrite_(code, email, { status: 'returned' });
  appendLog_(auth, 'labReturn', code + ' ' + email, '');
  return { result: 'success' };
}

// { code, groupId } -> { log }: the contribution log of one group
function apiAdmin_labLog(body) {
  var code = lbCode_(body.code);
  if (!lbLabRow_(code)) return { result: 'error', error: 'not_found' };
  var id = lbClean_(body.groupId, 30);
  return { result: 'success', log: lbLogTail_(code, 'g:' + id) };
}

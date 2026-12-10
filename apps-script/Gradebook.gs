// ===========================================================================
// Gradebook (8.1.0): per-class categories, weights, late policy, letter scale, grading mode and teacher cell overrides.
// Dispatched through Code.gs's extension hook: apiAdmin_<action>(body, auth) and apiPublic_<action>(body).
//
// Sheets
//   Gradebook          classId | settingsJson | updatedBy | updatedAt          one row per class
//   GradebookOverrides classId | email | assignmentId | json | updatedAt      one row per edited cell ('' json = cleared)
//
// Settings (the browser has the same rules in js/lib/gradebook.js normalizeSettings):
//   { categories: [{ id, name, weight 0-100 (scaled to 100), dropLowest 0-5 }], assignmentCategory: { assignmentId: categoryId },
//     latePolicy: { percentPerDay 0-100, cap 0-100, graceHours 0-720 }, scale: [{ letter, min 0-100 }], mode: 'points' | 'standards' }
// Cell: { score?: 0-100, excused?: true, late?: true|false, missing?: true }   (a cell with nothing set is removed)
// ===========================================================================

var GB_SHEET = 'Gradebook';
var GB_HEADERS = ['classId', 'settingsJson', 'updatedBy', 'updatedAt'];
var GB_OVR_SHEET = 'GradebookOverrides';
var GB_OVR_HEADERS = ['classId', 'email', 'assignmentId', 'json', 'updatedAt'];
var GB_MAX_CATEGORIES = 12;
var GB_MAX_SCALE = 20;
var GB_DEFAULT_SCALE = [['A+', 100], ['A', 93], ['A-', 90], ['B+', 87], ['B', 83], ['B-', 80], ['C+', 77], ['C', 73], ['C-', 70], ['D+', 67], ['D', 63], ['D-', 60], ['F', 0]];

function gbNum_(v, fallback) {
  var n = typeof v === 'number' ? v : parseFloat(v);
  return isFinite(n) ? n : fallback;
}
function gbClamp_(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
function gbRound_(n, places) { var f = Math.pow(10, places); return Math.round(n * f) / f; }
function gbIsObj_(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function gbDefaultScale_() {
  return GB_DEFAULT_SCALE.map(function (s) { return { letter: s[0], min: s[1] }; });
}

function gbCleanScale_(raw) {
  var out = [];
  var used = {};
  (Array.isArray(raw) ? raw : []).slice(0, GB_MAX_SCALE).forEach(function (s) {
    if (!gbIsObj_(s)) return;
    var letter = String(s.letter === undefined || s.letter === null ? '' : s.letter).trim().slice(0, 3);
    var min = gbNum_(s.min, NaN);
    if (!letter || !isFinite(min) || used[letter]) return;
    used[letter] = true;
    out.push({ letter: letter, min: gbRound_(gbClamp_(min, 0, 100), 2) });
  });
  if (!out.length) return gbDefaultScale_();
  out.sort(function (a, b) { return b.min - a.min; });
  if (out[out.length - 1].min > 0) out.push({ letter: used['F'] ? 'F*' : 'F', min: 0 });
  return out;
}

// Weights 0-100; when they do not add up to 100 they are scaled to 100 (all zero stays zero).
function gbCleanWeights_(list) {
  var w = list.map(function (x) { return gbClamp_(gbNum_(x, 0), 0, 100); });
  var sum = w.reduce(function (a, b) { return a + b; }, 0);
  if (sum <= 0 || Math.abs(sum - 100) < 0.05) return w.map(function (x) { return gbRound_(x, 1); });
  var scaled = w.map(function (x) { return gbRound_((x / sum) * 100, 1); });
  var diff = gbRound_(100 - scaled.reduce(function (a, b) { return a + b; }, 0), 1);
  if (diff !== 0) {
    var at = scaled.indexOf(Math.max.apply(null, scaled));
    scaled[at] = gbRound_(scaled[at] + diff, 1);
  }
  return scaled;
}

function gbCleanSettings_(raw) {
  var r = gbIsObj_(raw) ? raw : {};
  var seen = {};
  var cats = (Array.isArray(r.categories) ? r.categories : []).filter(gbIsObj_).slice(0, GB_MAX_CATEGORIES).map(function (c, i) {
    var id = ID_SAFE_RE.test(String(c.id || '')) ? String(c.id) : 'cat' + (i + 1);
    while (seen[id]) id += 'x';
    seen[id] = true;
    var name = String(c.name === undefined || c.name === null ? '' : c.name).trim().slice(0, 60) || 'Category ' + (i + 1);
    return { id: id, name: name, weight: gbClamp_(gbNum_(c.weight, 0), 0, 100), dropLowest: Math.round(gbClamp_(gbNum_(c.dropLowest, 0), 0, 5)) };
  });
  var weights = gbCleanWeights_(cats.map(function (c) { return c.weight; }));
  cats.forEach(function (c, i) { c.weight = weights[i]; });
  var link = {};
  if (gbIsObj_(r.assignmentCategory)) {
    Object.keys(r.assignmentCategory).slice(0, 500).forEach(function (aid) {
      if (ID_SAFE_RE.test(aid) && seen[String(r.assignmentCategory[aid])] === true) link[aid] = String(r.assignmentCategory[aid]);
    });
  }
  var lp = gbIsObj_(r.latePolicy) ? r.latePolicy : {};
  return {
    categories: cats,
    assignmentCategory: link,
    latePolicy: {
      percentPerDay: gbRound_(gbClamp_(gbNum_(lp.percentPerDay, 0), 0, 100), 2),
      cap: gbRound_(gbClamp_(gbNum_(lp.cap, 50), 0, 100), 2),
      graceHours: gbRound_(gbClamp_(gbNum_(lp.graceHours, 0), 0, 720), 2)
    },
    scale: gbCleanScale_(r.scale),
    mode: r.mode === 'standards' ? 'standards' : 'points'
  };
}

function gbDefaultSettings_() { return gbCleanSettings_({}); }

// A cell with only the allowed fields; {} when nothing is set.
function gbCleanCell_(raw) {
  var c = gbIsObj_(raw) ? raw : {};
  var out = {};
  if (c.score !== undefined && c.score !== null && c.score !== '') {
    var s = gbNum_(c.score, NaN);
    if (isFinite(s)) out.score = gbRound_(gbClamp_(s, 0, 100), 2);
  }
  if (c.excused === true) out.excused = true;
  if (c.late === true || c.late === false) out.late = c.late;
  if (c.missing === true) out.missing = true;
  return out;
}

function gbClassOrError_(body) {
  var classId = String((body && body.classId) || '').trim();
  if (!ID_SAFE_RE.test(classId)) return { error: 'invalid_request' };
  var hit = classesCached_().filter(function (c) { return c.id === classId; })[0];
  if (!hit) return { error: 'unknown_class' };
  return { id: classId, cls: hit };
}

function gbSettingsRow_(classId) {
  var rows = sheetRows_(GB_SHEET, GB_HEADERS).values;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === classId) return rows[i];
  }
  return null;
}

function gbOverrides_(classId) {
  var out = {};
  sheetRows_(GB_OVR_SHEET, GB_OVR_HEADERS).values.forEach(function (v) {
    if (String(v[0]) !== classId) return;
    var cell = gbCleanCell_(parseJson_(v[3], {}));
    if (!Object.keys(cell).length) return;
    var email = String(v[1]).toLowerCase();
    if (!out[email]) out[email] = {};
    out[email][String(v[2])] = cell;
  });
  return out;
}

// { classId } -> { settings, overrides, updatedAt }. A class with no saved settings gets the defaults.
function apiAdmin_getGradebook(body, auth) {
  var c = gbClassOrError_(body);
  if (c.error) return { result: 'error', error: c.error };
  var row = gbSettingsRow_(c.id);
  var settings = row ? gbCleanSettings_(parseJson_(row[1], {})) : gbDefaultSettings_();
  return { result: 'success', classId: c.id, settings: settings, overrides: gbOverrides_(c.id), updatedAt: row ? iso_(row[3]) : '', saved: !!row };
}

// { classId, settings } -> { settings } (the cleaned copy that was stored).
function apiAdmin_saveGradebookSettings(body, auth) {
  var c = gbClassOrError_(body);
  if (c.error) return { result: 'error', error: c.error };
  if (!gbIsObj_(body.settings)) return { result: 'error', error: 'invalid_request' };
  var settings = gbCleanSettings_(body.settings);
  var json = JSON.stringify(settings);
  if (json.length > MAX_CELL_CHARS) return { result: 'error', error: 'settings_too_large' };
  var stored = upsertByKey_(getSheet_(GB_SHEET, GB_HEADERS), ['classId'], {
    classId: c.id, settingsJson: json, updatedBy: actorOf_(auth), updatedAt: new Date()
  });
  return { result: 'success', classId: c.id, settings: settings, updatedAt: iso_(stored.values.updatedAt) };
}

// { classId, email, assignmentId, cell } -> { cell }. An empty cell clears the override.
function apiAdmin_saveGradebookCell(body, auth) {
  var c = gbClassOrError_(body);
  if (c.error) return { result: 'error', error: c.error };
  var email = normEmail_(body.email);
  if (!email || !EMAIL_RE.test(email)) return { result: 'error', error: 'invalid_email' };
  if (c.cls.emails.indexOf(email) < 0) return { result: 'error', error: 'not_on_roster' };
  var aid = String(body.assignmentId || '').trim();
  if (!ID_SAFE_RE.test(aid)) return { result: 'error', error: 'invalid_request' };
  var known = assignmentsCached_().filter(function (a) { return a.id === aid && a.classId === c.id; })[0];
  if (!known) return { result: 'error', error: 'unknown_assignment' };
  var cell = gbCleanCell_(body.cell);
  var empty = !Object.keys(cell).length;
  upsertByKey_(getSheet_(GB_OVR_SHEET, GB_OVR_HEADERS), ['classId', 'email', 'assignmentId'], {
    classId: c.id, email: email, assignmentId: aid, json: empty ? '' : JSON.stringify(cell), updatedAt: new Date()
  });
  return { result: 'success', classId: c.id, email: email, assignmentId: aid, cell: cell };
}

// Student, before submitting: { testCode } -> { policy, dueAt, text? }. Only the signed-in student's own classes count,
// and only a class with a late policy (percentPerDay > 0) returns one.
function apiPublic_getLatePolicy(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var code = normalizeCode_(body && body.testCode);
  if (!code) return { result: 'error', error: 'invalid_request' };
  var mine = assignmentsCached_().filter(function (a) {
    return a.testCode === code && rosterOf_(a.classId).indexOf(who.email) >= 0;
  });
  for (var i = 0; i < mine.length; i++) {
    var row = gbSettingsRow_(mine[i].classId);
    if (!row) continue;
    var policy = gbCleanSettings_(parseJson_(row[1], {})).latePolicy;
    if (policy.percentPerDay > 0) return { result: 'success', policy: policy, dueAt: mine[i].dueAt, assignmentId: mine[i].id };
  }
  return { result: 'success', policy: null, dueAt: mine.length ? mine[0].dueAt : '' };
}

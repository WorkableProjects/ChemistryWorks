// ===========================================================================
// Teacher planning (8.1.0): library folders and archive flags, and the unit planner (one plan per class).
// Dispatched through Code.gs's extension hook: apiAdmin_<action>(body, auth). Admin only.
//
// Sheets
//   TestMeta   code | folder | archived | updatedBy | updatedAt          one row per test code that has a folder or is archived
//   Planner    classId | planJson | updatedBy | updatedAt                one row per class
//
// Plan: { items: [{ id, kind, title, date 'YYYY-MM-DD', time?, testCode?, publishDate?, assignmentId? }], holidays: ['YYYY-MM-DD'] }
// The test rows themselves are not touched, so the Tests sheet format stays as it is. Archived tests stay published;
// archiving only hides them in the library.
// ===========================================================================

var PL_META_SHEET = 'TestMeta';
var PL_META_HEADERS = ['code', 'folder', 'archived', 'updatedBy', 'updatedAt'];
var PL_PLAN_SHEET = 'Planner';
var PL_PLAN_HEADERS = ['classId', 'planJson', 'updatedBy', 'updatedAt'];
var PL_MAX_CODES = 200;
var PL_MAX_ITEMS = 300;
var PL_MAX_HOLIDAYS = 800;
var PL_KINDS = ['lesson', 'practice', 'lab', 'quiz', 'test'];
var PL_ASSIGNABLE = ['practice', 'lab', 'quiz', 'test'];
var PL_CODE_RE = /^[A-Z0-9_-]{2,32}$/;
var PL_YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

function plFolder_(v) {
  // Leading = + - @ would be escaped as a formula by the sheet writer, so they are dropped here.
  return String(v === undefined || v === null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/^[=+\-@\s]+/, '').trim().slice(0, 60);
}

function plDateOk_(s) {
  if (!PL_YMD_RE.test(String(s))) return false;
  var p = String(s).split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
  return d.getUTCFullYear() === +p[0] && d.getUTCMonth() === +p[1] - 1 && d.getUTCDate() === +p[2];
}

function plMeta_() {
  var out = {};
  sheetRows_(PL_META_SHEET, PL_META_HEADERS).values.forEach(function (v) {
    var code = normalizeCode_(v[0]);
    var folder = plFolder_(v[1]);
    var archived = boolCell_(v[2]);
    if (!code || (!folder && !archived)) return;
    out[code] = { folder: folder, archived: archived };
  });
  return out;
}

// -> { meta: { CODE: { folder, archived } }, folders: [names] }
function apiAdmin_getTestMeta(body, auth) {
  var meta = plMeta_();
  var seen = {};
  Object.keys(meta).forEach(function (c) { if (meta[c].folder) seen[meta[c].folder] = 1; });
  return { result: 'success', meta: meta, folders: Object.keys(seen).sort() };
}

// { codes: [..], folder?: string, archived?: bool } -> { meta, updated }. A field that is left out stays as it was;
// folder '' takes the tests out of their folder.
function apiAdmin_saveTestMeta(body, auth) {
  var raw = Array.isArray(body && body.codes) ? body.codes : [];
  if (!raw.length) return { result: 'error', error: 'invalid_request' };
  if (raw.length > PL_MAX_CODES) return { result: 'error', error: 'too_many_codes' };
  var hasFolder = body.folder !== undefined && body.folder !== null;
  var hasArchived = body.archived !== undefined && body.archived !== null;
  if (!hasFolder && !hasArchived) return { result: 'error', error: 'invalid_request' };
  var codes = [];
  var seen = {};
  for (var i = 0; i < raw.length; i++) {
    var c = normalizeCode_(raw[i]);
    if (!PL_CODE_RE.test(c)) return { result: 'error', error: 'invalid_code' };
    if (!seen[c]) { seen[c] = 1; codes.push(c); }
  }
  var folder = hasFolder ? plFolder_(body.folder) : '';
  var archived = body.archived === true || body.archived === 'true';
  var sheet = getSheet_(PL_META_SHEET, PL_META_HEADERS);
  codes.forEach(function (code) {
    upsertByKey_(sheet, ['code'], { code: code, updatedBy: actorOf_(auth), updatedAt: new Date() }, function (existing) {
      var cur = existing || {};
      return {
        folder: hasFolder ? folder : plFolder_(cur.folder),
        archived: hasArchived ? archived : boolCell_(cur.archived)
      };
    });
  });
  return { result: 'success', updated: codes.length, meta: plMeta_() };
}

function plCleanPlan_(plan) {
  var p = plan && typeof plan === 'object' && !Array.isArray(plan) ? plan : {};
  var items = [];
  var ids = {};
  (Array.isArray(p.items) ? p.items : []).forEach(function (it) {
    if (items.length >= PL_MAX_ITEMS || !it || typeof it !== 'object' || !plDateOk_(it.date)) return;
    var id = String(it.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    if (!id || ids[id]) id = 'i' + (items.length + 1) + '-' + Math.floor(Math.random() * 1e6).toString(36);
    ids[id] = 1;
    var kind = PL_KINDS.indexOf(it.kind) >= 0 ? it.kind : 'lesson';
    var out = { id: id, kind: kind, title: String(it.title || '').trim().slice(0, 120) || kind, date: String(it.date) };
    if (/^\d{1,2}:\d{2}$/.test(String(it.time || ''))) out.time = String(it.time);
    var code = normalizeCode_(it.testCode);
    if (code && PL_CODE_RE.test(code) && PL_ASSIGNABLE.indexOf(kind) >= 0) out.testCode = code;
    if (plDateOk_(it.publishDate)) out.publishDate = String(it.publishDate);
    if (it.assignmentId && ID_SAFE_RE.test(String(it.assignmentId))) out.assignmentId = String(it.assignmentId);
    items.push(out);
  });
  var hol = [];
  var hs = {};
  (Array.isArray(p.holidays) ? p.holidays : []).forEach(function (d) {
    if (hol.length < PL_MAX_HOLIDAYS && plDateOk_(d) && !hs[d]) { hs[d] = 1; hol.push(String(d)); }
  });
  hol.sort();
  return { items: items, holidays: hol };
}

function plClassOrError_(body) {
  var classId = String((body && body.classId) || '').trim();
  if (!ID_SAFE_RE.test(classId)) return { error: 'invalid_request' };
  var hit = classesCached_().filter(function (c) { return c.id === classId; })[0];
  if (!hit) return { error: 'unknown_class' };
  return { id: classId, cls: hit };
}

function plPlanRow_(classId) {
  var rows = sheetRows_(PL_PLAN_SHEET, PL_PLAN_HEADERS).values;
  for (var i = 0; i < rows.length; i++) if (String(rows[i][0]) === classId) return rows[i];
  return null;
}

// { classId } -> { plan, saved, updatedAt }
function apiAdmin_getPlanner(body, auth) {
  var c = plClassOrError_(body);
  if (c.error) return { result: 'error', error: c.error };
  var row = plPlanRow_(c.id);
  return { result: 'success', classId: c.id, plan: plCleanPlan_(row ? parseJson_(row[1], {}) : {}), saved: !!row, updatedAt: row ? iso_(row[3]) : '' };
}

// { classId, plan } -> { plan } (the cleaned copy that was stored)
function apiAdmin_savePlanner(body, auth) {
  var c = plClassOrError_(body);
  if (c.error) return { result: 'error', error: c.error };
  if (!body.plan || typeof body.plan !== 'object' || Array.isArray(body.plan)) return { result: 'error', error: 'invalid_request' };
  var plan = plCleanPlan_(body.plan);
  var json = JSON.stringify(plan);
  if (json.length > MAX_CELL_CHARS) return { result: 'error', error: 'plan_too_large' };
  var stored = upsertByKey_(getSheet_(PL_PLAN_SHEET, PL_PLAN_HEADERS), ['classId'], {
    classId: c.id, planJson: json, updatedBy: actorOf_(auth), updatedAt: new Date()
  });
  return { result: 'success', classId: c.id, plan: plan, updatedAt: iso_(stored.values.updatedAt) };
}

// {} -> { events: [{ type, title, start_date, end_date }] }: school-wide holidays and days off from Chem Scheduler's
// calendar (a day off for one tutor is not a school closure, so it is left out).
function apiAdmin_plannerHolidays(body, auth) {
  var events = [];
  try {
    csEvents_().forEach(function (e) {
      if (e.type === 'holiday' || (e.type === 'dayoff' && !e.tutor_email)) {
        events.push({ type: e.type, title: String(e.title || ''), start_date: e.start_date, end_date: e.end_date });
      }
    });
  } catch (err) { events = []; }
  return { result: 'success', events: events };
}

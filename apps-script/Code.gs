/**
 * ChemistryWorks backend (Google Apps Script, V8 runtime).
 *
 * Stores submissions and published tests in the bound Google Sheet and serves them to the app.
 * Run setup() once from the editor, set the ADMIN_KEY script property, then deploy as a Web App
 * (Execute as: Me, Who has access: Anyone). See DEPLOYMENT.md.
 *
 * v3: set the GOOGLE_CLIENT_ID script property (same OAuth client as js/config.js) so student identity is
 * verified from Google ID tokens (getStudentStatus, single-submission enforcement). Optional: ALLOWED_DOMAINS
 * (comma-separated, e.g. "myschool.org"), ALLOW_UNVERIFIED_EMAIL=true (local/demo only).
 *
 * v4: admins sign in with Google. Every admin request carries the admin's ID token (idToken); the verified email
 * must be on the Admins sheet (seeded from the ADMIN_EMAILS script property). ADMIN_KEY still works during the
 * upgrade period (adminKey in the request body). Every admin write is appended to the Log sheet.
 */

var VERSION = '10.3.0';

var SUBMISSIONS_SHEET = 'Submissions';
var TESTS_SHEET = 'Tests';
var ADMINS_SHEET = 'Admins';
var LOG_SHEET = 'Log';

var SUBMISSION_HEADERS = [
  'Timestamp', 'Submission ID', 'Student Name', 'Student Email', 'Test Code', 'Test Title',
  'Score Achieved', 'Total Score', 'Percentage (%)', 'Duration (s)', 'Tab Switches', 'Auto Submitted',
  'Detailed Responses (JSON)', 'Flags (JSON)',
  'Status', 'Final Score', 'Final Percentage (%)', 'Grades (JSON)', 'Graded At', 'Teacher Note',
  'Comments (JSON)', 'Released At', 'Graded By', 'Retake Allowed At', 'Seed',
  'Drawn Questions', 'Time Limit Applied', 'Late', 'Class', 'Assignment ID', 'Due At', 'Identity'
];
// 1-based columns of the grading fields (appended after the original 14 columns; v2 adds 21-22).
// Older sheets get the missing headers appended automatically by getSheet_ (empty cells = safe defaults:
// no comments, not released).
var COL = { EMAIL: 4, RESPONSES: 13, STATUS: 15, FINAL_SCORE: 16, FINAL_PCT: 17, GRADES: 18, GRADED_AT: 19, NOTE: 20, COMMENTS: 21, RELEASED_AT: 22, GRADED_BY: 23, RETAKE: 24, SEED: 25, DRAWN: 26, TIME_LIMIT: 27, LATE: 28, CLASS: 29, ASSIGNMENT: 30, DUE: 31, IDENTITY: 32 };
var MAX_COMMENT_CHARS = 2000;
var STATUS_NEEDS_GRADING = 'Needs grading';
var STATUS_AUTO = 'Auto-graded';
var STATUS_GRADED = 'Graded';
var STATUS_CLOSED = 'Closed (not counted)'; // v4 S12: arrived after the window (and late window) closed
var STATUS_NOT_ROSTER = 'Not on roster';      // v4 S11: roster-only test, student on no assigned class
var STATUS_EXTRA = 'Extra attempt'; // v3: a second submission to a single-submission test (stored, never counted)
var TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo?id_token=';
var TOKEN_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
var TEST_HEADERS = ['Code', 'Title', 'Updated At', 'Test JSON', 'Owner'];
var TAGS_SHEET = 'Tags';
var TAG_HEADERS = ['id', 'ownerEmail', 'name', 'color', 'description', 'firstTestCode', 'createdAt', 'updatedAt', 'deletedAt', 'mergedInto'];
var TAG_COLORS = ['blue', 'violet', 'teal', 'green', 'orange', 'rose', 'gray'];
var TAG_ID_RE = /^tg_[0-9a-z]{6}$/;
var TAG_NAME_MAX = 40;
var TAG_DESC_MAX = 200;
var TAG_USAGE_KEY = 'tags:usage';
var ADMIN_HEADERS = ['Email', 'Role', 'Added by', 'Added at'];
var LOG_HEADERS = ['Time', 'Admin', 'Action', 'Target', 'Details'];
var ROLE_OWNER = 'owner';
var ROLE_ADMIN = 'admin';
var EMAIL_RE = /^[A-Za-z0-9_][^\s@,;'"<>=]*@[^\s@,;'"<>=]+\.[^\s@,;'"<>=]+$/;
var LOG_DEFAULT_LIMIT = 100;
var LOG_MAX_LIMIT = 500;
var ADMIN_KEY_MAX_FAILS = 10;

var HEADER_BACKGROUND = '#E2E8F0';
var MAX_CELL_CHARS = 49000; // Sheets cells hold at most 50,000 characters.

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

function doGet(e) {
  var action = '';
  resetRequest_();
  try {
    var p = (e && e.parameter) || {};
    action = String(p.action || '');
    if (p.action === 'ping') return json_({ result: 'success', version: VERSION });
    if (p.action === 'getTest') return json_(getTest_(p.code));
    if (p.action === 'ical') return csIcal_(p);
    if (p.action === 'csCancelLink') return csCancelLink_(p);
    return json_({ result: 'error', error: 'unknown_action' });
  } catch (err) {
    return serverError_(action, err);
  }
}

// Logs the full error to the Errors sheet and replies with a code plus a short reference. The error text never reaches the client.
function serverError_(action, err) {
  var ref = '';
  for (var i = 0; i < 6; i++) ref += Math.floor(Math.random() * 36).toString(36);
  try {
    var msg = String(err);
    var stack = err && err.stack ? String(err.stack) : '';
    getSheet_(ERRORS_SHEET, ERROR_HEADERS).appendRow([new Date(), text_('backend:' + String(action || '').slice(0, 60)), text_('[' + ref + '] ' + msg.slice(0, 480)),
      text_(stack.slice(0, 2000)), text_('apps-script')]);
  } catch (logErr) { /* logging must never throw */ }
  return json_({ result: 'error', error: 'server_error', ref: ref });
}

function doPost(e) {
  var action = '';
  resetRequest_();
  try {
    var raw = e && e.postData && e.postData.contents;
    var body;
    try {
      body = JSON.parse(raw);
    } catch (parseError) {
      return json_({ result: 'error', error: 'invalid_json' });
    }
    if (!body || typeof body !== 'object') return json_({ result: 'error', error: 'invalid_json' });
    action = String(body.action || '');
    if (/^cs[A-Z]/.test(action)) return json_(csHandle_(body));
    // Feature modules (other apps-script/*.gs files, or sections further down) add actions without touching these
    // switches: a global `apiAdmin_<action>(body, auth)` is an admin action (checked by handleAdmin_), a global
    // `apiPublic_<action>(body)` is a public/student action that checks its own token (studentFromToken_).
    if (extHandler_('apiAdmin_', action)) return json_(handleAdmin_(body));
    var pub = extHandler_('apiPublic_', action);
    if (pub) return json_(pub(body));

    switch (body.action) {
      case 'publishTest':
      case 'listTests':
      case 'deleteTest':
      case 'getResults':
      case 'saveGrade':
      case 'getSubmissionCounts':
      case 'releaseAll':
      case 'allowRetake':
      case 'whoami':
      case 'listAdmins':
      case 'saveAdmin':
      case 'removeAdmin':
      case 'getLog':
      case 'listClasses':
      case 'saveClass':
      case 'deleteClass':
      case 'listBank':
      case 'saveBankItem':
      case 'deleteBankItem':
      case 'getAccommodations':
      case 'saveAccommodation':
      case 'deleteAccommodation':
      case 'extendWindow':
      case 'applyRegrade':
      case 'getLive':
      case 'clearLeaderboard':
      case 'hideLeaderboardEntry':
      case 'getErrors':
      case 'getSettings':
      case 'saveSettings':
      case 'getStudentProfileAdmin':
      case 'diag':
      case 'saveAssignment':
      case 'deleteAssignment':
      case 'listAssignments':
      case 'listStream':
      case 'postStream':
      case 'deleteStreamPost':
      case 'getAssignmentStatus':
      case 'remindMissing':
      case 'listTags':
      case 'saveTag':
      case 'deleteTag':
      case 'mergeTags':
      case 'listClassroomCourses':
      case 'linkClassroomCourse':
      case 'importClassroomRoster':
      case 'previewGradeSync':
      case 'syncGrades':
      case 'batch':
        return json_(handleAdmin_(body));
      case 'getTest':
        return json_(getTestFor_(body));
      case 'progressPing':
        return json_(progressPing_(body));
      case 'submitGameScore':
        return json_(submitGameScore_(body));
      case 'getLeaderboard':
        return json_(getLeaderboard_(body));
      case 'reportError':
        return json_(reportError_(body));
      case 'getFeedback':
        return json_(getFeedback_(body));
      case 'getStudentStatus':
        return json_(getStudentStatus_(body));
      case 'getStudentProfile':
        return json_(getStudentProfile_(body));
      case 'saveStudentProfile':
        return json_(saveStudentProfile_(body));
      case 'syncProgress':
        return json_(syncProgress_(body));
      case 'getClassHub':
        return json_(getClassHub_(body));
      case 'markNotificationsRead':
        return json_(markNotificationsRead_(body));
      case undefined:
      case null:
      case '':
      case 'submit':
        return json_(handleSubmission_(body));
      default:
        return json_({ result: 'error', error: 'unknown_action' });
    }
  } catch (err) {
    return serverError_(action, err);
  }
}

// ---------------------------------------------------------------------------
// One-time setup (run from the Apps Script editor)
// ---------------------------------------------------------------------------

// What a fresh deployment still needs. Each item: { id, label, ok, hint } with ids adminKey, googleClientId, adminOwner, triggers, classroomScopes. Classroom is listed only when the
// Classroom advanced service is enabled in the manifest.
function setupChecklist_() {
  var props = PropertiesService.getScriptProperties();
  var items = [];
  var add = function (id, label, ok, hint) { items.push({ id: id, label: label, ok: !!ok, hint: ok ? '' : hint }); };
  add('adminKey', 'ADMIN_KEY script property is set', props.getProperty('ADMIN_KEY'),
    'Optional. Project Settings > Script properties > ADMIN_KEY, if you still want the shared key.');
  add('googleClientId', 'GOOGLE_CLIENT_ID script property is set', props.getProperty('GOOGLE_CLIENT_ID'),
    'Project Settings > Script properties > GOOGLE_CLIENT_ID (same client ID as js/config.js).');
  var owner = false;
  try { owner = ensureAdmins_().some(function (a) { return a.role === ROLE_OWNER; }); } catch (e) { owner = false; }
  add('adminOwner', 'Admins sheet has an owner', owner, 'Add a row to the Admins sheet (Email, Role = owner) and run setup again.');
  var have = {};
  try { ScriptApp.getProjectTriggers().forEach(function (t) { have[t.getHandlerFunction()] = true; }); } catch (e) { have = {}; }
  add('triggers', 'Background triggers are installed (daily cleanup, hourly Classroom publishing, tutoring reminders)', triggerList_().every(function (t) { return have[t.handler]; }),
    'Run setup() or setupTriggers() from the editor.');
  if (typeof Classroom !== 'undefined') {
    var granted = false;
    try { Classroom.Courses.list({ pageSize: 1 }); granted = true; } catch (e) { granted = false; }
    add('classroomScopes', 'Google Classroom permissions are granted', granted, 'Run setup() from the editor and accept the Classroom permissions.');
  }
  return items;
}

function setup() {
  getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  getSheet_(TESTS_SHEET, TEST_HEADERS);
  var admins = ensureAdmins_();
  getSheet_(LOG_SHEET, LOG_HEADERS);
  getSheet_(STUDENTS_SHEET, STUDENT_HEADERS);
  getSheet_(ATTEMPTS_SHEET, ATTEMPT_HEADERS);
  getSheet_(ASSIGNMENTS_SHEET, ASSIGNMENT_HEADERS);
  getSheet_(STREAM_SHEET, STREAM_HEADERS);
  csPeople_();
  getSheet_(CS_ASSIGN_SHEET, CS_ASSIGN_HEADERS);
  getSheet_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
  getSheet_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
  getSheet_(CS_EVENTS_SHEET, CS_EVENT_HEADERS);
  if (typeof cspEnsureSheets_ === 'function') cspEnsureSheets_();
  try { setupTriggers(); } catch (e) { Logger.log('Could not install the daily cleanup trigger: ' + e); }
  var hasKey = !!PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  Logger.log('Sheets "' + SUBMISSIONS_SHEET + '", "' + TESTS_SHEET + '", "' + ADMINS_SHEET + '" and "' + LOG_SHEET + '" are ready.');
  if (admins.length) {
    Logger.log(admins.length + ' admin(s) on the "' + ADMINS_SHEET + '" sheet. Add or remove rows there to change who can sign in as an admin.');
  } else {
    Logger.log('NEXT STEP: no admins yet. Add a row to the "' + ADMINS_SHEET + '" sheet (Email, Role = owner) or set the ADMIN_EMAILS script property ' +
      '(comma-separated, first = owner) and run setup again.');
  }
  if (hasKey) {
    Logger.log('ADMIN_KEY is set (still accepted during the upgrade to admin accounts; remove it once every admin is on the list).');
  } else {
    Logger.log('ADMIN_KEY is not set: only admins on the "' + ADMINS_SHEET + '" sheet (signed in with Google) can use the admin panel. ' +
      'To also allow the old shared key: Project Settings > Script properties > ADMIN_KEY.');
  }
  Logger.log('Then: Deploy > New deployment > Web app > Execute as "Me", Who has access "Anyone".');
  var checklist = setupChecklist_();
  checklist.forEach(function (c) { Logger.log((c.ok ? '[x] ' : '[ ] ') + c.label + (c.ok ? '' : ': ' + c.hint)); });
  return checklist;
}

// ---------------------------------------------------------------------------
// Sheet helpers
// ---------------------------------------------------------------------------

function getSpreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
    if (id) ss = SpreadsheetApp.openById(id);
  }
  if (!ss) throw new Error('no_spreadsheet: create this script from the Sheet (Extensions > Apps Script) or set SPREADSHEET_ID.');
  return ss;
}

function getSheet_(name, headers) {
  if (REQ_['sheet:' + name]) return REQ_['sheet:' + name];
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground(HEADER_BACKGROUND);
    sheet.setFrozenRows(1);
  } else {
    // Sheets created by an older version have fewer columns: add any missing headers at the end.
    var current = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    for (var i = 0; i < headers.length; i++) {
      if (current[i] === '' || current[i] === null || current[i] === undefined) {
        sheet.getRange(1, i + 1, 1, headers.length - i).setValues([headers.slice(i)]).setFontWeight('bold').setBackground(HEADER_BACKGROUND);
        break;
      }
    }
  }
  REQ_['sheet:' + name] = sheet;
  return sheet;
}

// Returns the 1-based sheet row whose `col` cell equals `value` (data rows only), or 0.
function findRow_(sheet, col, value) {
  var last = sheet.getLastRow();
  if (last < 2 || value === undefined || value === null || value === '') return 0;
  var found = sheet.getRange(2, col, last - 1, 1).createTextFinder(String(value)).matchEntireCell(true).findNext();
  return found ? found.getRow() : 0;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function num_(v, fallback) {
  var n = typeof v === 'number' ? v : parseFloat(v);
  return isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
}

function parseJson_(v, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch (err) {
    return fallback;
  }
}

function iso_(v) {
  if (v instanceof Date) return v.toISOString();
  return v === undefined || v === null ? '' : String(v);
}

function normalizeCode_(code) {
  return String(code === undefined || code === null ? '' : code).trim().toUpperCase();
}

// Per-execution memo (sheet handles, header rows, accommodations, row indexes). Reset at the start of every request.
var REQ_ = {};
var LOCK_DEPTH_ = 0;
function resetRequest_() { REQ_ = {}; LOCK_DEPTH_ = 0; }

// The script lock is taken once per execution: a nested call just runs.
function withLock_(fn) {
  if (LOCK_DEPTH_ > 0) return fn();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  LOCK_DEPTH_ = 1;
  try {
    return fn();
  } finally {
    LOCK_DEPTH_ = 0;
    lock.releaseLock();
  }
}
// Like withLock_ but gives up after `ms` and returns { busy: true } without running fn.
function tryLockRun_(ms, fn) {
  if (LOCK_DEPTH_ > 0) return fn();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(ms)) return { busy: true };
  LOCK_DEPTH_ = 1;
  try {
    return fn();
  } finally {
    LOCK_DEPTH_ = 0;
    lock.releaseLock();
  }
}

// ---------- row-index cache and header cache ----------
var ROW_INDEX_TTL = 21600;
function sheetName_(sheet) { return String(sheet.getName()); }
function headerOf_(sheet) {
  var k = 'head:' + sheetName_(sheet);
  if (!REQ_[k]) REQ_[k] = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0];
  return REQ_[k];
}
function rowKeyOf_(vals) { return vals.map(function (v) { return String(v === undefined || v === null ? '' : v).trim().toLowerCase(); }).join('|'); }
function rowIndexLoad_(ck) {
  if (REQ_[ck]) return REQ_[ck];
  try {
    var hit = CacheService.getScriptCache().get(ck);
    if (hit) return (REQ_[ck] = JSON.parse(hit));
  } catch (e) { /* miss */ }
  return null;
}
function rowIndexStore_(ck, map) {
  REQ_[ck] = map;
  try {
    var raw = JSON.stringify(map);
    if (raw.length < 90000) CacheService.getScriptCache().put(ck, raw, ROW_INDEX_TTL);
    else CacheService.getScriptCache().remove(ck);
  } catch (e) { /* no cache */ }
}
// Finds a row by key columns (header names) through a cached key -> row map. Reads one row when the cached row still holds
// the key; otherwise rebuilds the map from the key columns only. -> { row, vals } (row 0 when not found).
function indexedRow_(sheet, keyCols, keyVals) {
  var head = headerOf_(sheet);
  var key = rowKeyOf_(keyVals);
  var kidx = keyCols.map(function (c) { return head.indexOf(c); });
  var ck = 'rowidx:' + sheetName_(sheet) + ':' + keyCols.join('+');
  var has = function (m) { return Object.prototype.hasOwnProperty.call(m, key); };
  var map = rowIndexLoad_(ck);
  if (map && has(map)) {
    var v = sheet.getRange(map[key], 1, 1, head.length).getValues()[0];
    if (rowKeyOf_(kidx.map(function (i) { return v[i]; })) === key) return { row: map[key], vals: v };
  }
  var last = sheet.getLastRow();
  map = {};
  if (last >= 2) {
    var cols = kidx.map(function (i) { return sheet.getRange(2, i + 1, last - 1, 1).getValues(); });
    for (var r = 0; r < last - 1; r++) {
      var k = rowKeyOf_(cols.map(function (c) { return c[r][0]; }));
      if (!Object.prototype.hasOwnProperty.call(map, k)) map[k] = r + 2;
    }
  }
  rowIndexStore_(ck, map);
  if (!has(map)) return { row: 0, vals: null };
  return { row: map[key], vals: sheet.getRange(map[key], 1, 1, head.length).getValues()[0] };
}
// Records a row appended through indexedRow_'s sheet so the next lookup is a hit.
function indexedRowAdd_(sheet, keyCols, keyVals, row) {
  var ck = 'rowidx:' + sheetName_(sheet) + ':' + keyCols.join('+');
  var map = rowIndexLoad_(ck);
  if (!map) return;
  map[rowKeyOf_(keyVals)] = row;
  rowIndexStore_(ck, map);
}

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------

function normalizeSubmission_(body) {
  var d = body;
  return {
    submission_id: d.submission_id ? String(d.submission_id) : '',
    student_name: d.student_name || '',
    student_email: d.student_email || '',
    test_code: d.test_code || '',
    test_title: d.test_title || '',
    score_achieved: num_(d.score_achieved),
    score_total: num_(d.score_total),
    percentage: num_(d.percentage),
    duration_seconds: num_(d.duration_seconds),
    responses: parseJson_(d.responses_json !== undefined ? d.responses_json : d.responses, []),
    flags: parseJson_(d.flags_json !== undefined ? d.flags_json : d.flags, {}) || {},
    needs_grading: d.needs_grading === true || d.needs_grading === 'true',
    single_submission: d.single_submission === true || d.single_submission === 'true',
    submitted_at: d.submitted_at || '',
    seed: seedOf_(d),
    drawn: drawnOf_(d),
    time_limit_applied: d.time_limit_applied === undefined || d.time_limit_applied === null ? '' : d.time_limit_applied,
    id_token: d.idToken || d.id_token || ''
  };
}

// v4 (S10): the per-student instance seed (payload.instance.seed, or instance_json / instance_seed form fields). Text, max 200 chars.
function seedOf_(d) {
  var inst = d.instance;
  if (typeof d.instance_json === 'string' && d.instance_json) inst = parseJson_(d.instance_json, null);
  var seed = inst && typeof inst === 'object' && inst.seed !== undefined ? inst.seed : d.instance_seed;
  return seed === undefined || seed === null ? '' : String(seed).slice(0, 200);
}

function round2_(n) {
  return Math.round(n * 100) / 100;
}

// Final score = teacher points where given (clamped to 0..possible), otherwise the auto-graded points.
function applyGrades_(responses, grades) {
  var earned = 0;
  var total = 0;
  var list = Array.isArray(responses) ? responses : [];
  for (var i = 0; i < list.length; i++) {
    var r = list[i] || {};
    var possible = Math.max(0, num_(r.pointsPossible));
    var pts = num_(r.pointsEarned);
    if (grades && r.questionId !== undefined && Object.prototype.hasOwnProperty.call(grades, r.questionId)) {
      pts = Math.min(possible, Math.max(0, num_(grades[r.questionId])));
    }
    earned += pts;
    total += possible;
  }
  earned = round2_(earned);
  total = round2_(total);
  return { score: earned, total: total, percentage: total > 0 ? round2_((earned / total) * 100) : 0 };
}

function needsGrading_(s) {
  if (s.needs_grading) return true;
  var list = Array.isArray(s.responses) ? s.responses : [];
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].needsGrading) return true;
  return false;
}

// Sheets evaluates strings starting with = + - @ as formulas; prefix an apostrophe so student-supplied
// text is always stored as literal text (prevents formula injection into the teacher's sheet).
function text_(v) {
  var str = String(v == null ? '' : v);
  return /^[=+\-@]/.test(str) ? "'" + str : str;
}

// Who a submission belongs to -> { email, name?, verified } | { error }.
// With a valid ID token the email and name come from the token; any email in the body is ignored. Without a token the
// claimed email is accepted only when ALLOW_UNVERIFIED_EMAIL is 'true' (the row is then marked unverified).
function submissionIdentity_(s) {
  var props = PropertiesService.getScriptProperties();
  var clientId = props.getProperty('GOOGLE_CLIENT_ID');
  if (s.id_token && clientId) {
    var who = verifyIdToken_(String(s.id_token), clientId);
    if (who.error || !who.email) return { error: 'invalid_token' };
    return { email: who.email, name: who.name || '', verified: true };
  }
  var claimed = normEmail_(s.student_email);
  if (props.getProperty('ALLOW_UNVERIFIED_EMAIL') === 'true' && /^[^\s@]+@[^\s@]+$/.test(claimed) && domainAllowed_(claimed, '')) {
    return { email: claimed, verified: false };
  }
  return { error: 'unauthorized' };
}

function handleSubmission_(body) {
  var s = normalizeSubmission_(body);
  if (!s.submission_id) return { result: 'error', error: 'missing_submission_id' };
  s.submission_id = text_(s.submission_id);
  if (!s.test_code) return { result: 'error', error: 'missing_test_code' };
  var responsesJson = JSON.stringify(s.responses);
  var flagsJson = JSON.stringify(s.flags);
  if (responsesJson.length > MAX_CELL_CHARS) return { result: 'error', error: 'submission_too_large' };
  var pending = needsGrading_(s);
  // A repeat of a stored submission is answered before the identity check, so retrying is always safe.
  if (findRow_(getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS), 2, s.submission_id)) return { result: 'success', duplicate: true };
  var ident = submissionIdentity_(s);
  if (ident.error) return { result: 'error', error: ident.error };
  s.student_email = ident.email;
  if (ident.name) s.student_name = ident.name;

  // appendRow is atomic, so this path takes no script lock.
  return (function () {
    var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
    if (s.submission_id && indexedRow_(sheet, ['Submission ID'], [s.submission_id]).row) return { result: 'success', duplicate: true };
    // v3 backstop: a second submission to a single-submission test is stored (never lost) but marked Extra attempt.
    var extra = false;
    // v4 S11/S12: roster-only tests and the open/close window are enforced here too (the row is kept, never counted).
    var gate = submissionGate_(s, body);
    if (s.single_submission || testIsSingleSubmission_(s.test_code)) {
      var prior = findRowsByEmailCode_(sheet, s.student_email, s.test_code);
      for (var p = 0; p < prior.length; p++) if (!prior[p].retake_allowed_at) { extra = true; break; }
    }
    sheet.appendRow([
      new Date(),
      s.submission_id,
      text_(s.student_name),
      text_(s.student_email),
      text_(s.test_code),
      text_(s.test_title),
      s.score_achieved,
      s.score_total,
      s.percentage,
      s.duration_seconds,
      num_(s.flags.tab_switches),
      s.flags.auto_submitted === true || s.flags.auto_submitted === 'true',
      responsesJson,
      flagsJson,
      gate.status || (extra ? STATUS_EXTRA : (pending ? STATUS_NEEDS_GRADING : STATUS_AUTO)),
      pending || gate.status ? '' : gate.penalized ? gate.score : s.score_achieved,
      pending || gate.status ? '' : gate.penalized ? gate.percentage : s.percentage,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      text_(s.seed),
      text_(s.drawn),
      s.time_limit_applied === '' ? '' : num_(s.time_limit_applied),
      gate.late ? true : '',
      text_(gate.classId || ''),
      text_(gate.assignmentId || ''),
      text_(gate.dueAt || ''),
      ident.verified ? 'verified' : 'unverified'
    ]);
    if (s.submission_id) indexedRowAdd_(sheet, ['Submission ID'], [s.submission_id], sheet.getLastRow());
    emailCodeIndexAdd_(s.student_email, s.test_code, sheet.getLastRow());
    bust_('tests:list');
    if (typeof sisSetVer_ === 'function') sisSetVer_(); // ChemSIS stamp, lock-free (submissions take no script lock)
    if (gate.status) return { result: 'success', not_counted: gate.status };
    return extra ? { result: 'success', extra_attempt: true } : { result: 'success' };
  })();
}

// ---------------------------------------------------------------------------
// Tests (public read, admin write)
// ---------------------------------------------------------------------------

// The stored test JSON, whatever its window (server-side checks use this; students go through getTest_).
function readTest_(code) {
  var c = normalizeCode_(code);
  if (!c) return null;
  var sheet = getSheet_(TESTS_SHEET, TEST_HEADERS);
  var row = findRow_(sheet, 1, c);
  return row ? parseJson_(sheet.getRange(row, 4).getValue(), null) : null;
}

function getTest_(code) {
  var test = readTest_(code);
  if (!test) return { result: 'error', error: 'not_found' };
  // v4 S12: before it opens / after it closes (and after any late window) the test itself is not served.
  var w = windowState_(test, null, new Date());
  if (w.state === 'before') return { result: 'error', error: 'not_open', opensAt: test.opensAt, title: test.title || '' };
  if (w.state === 'closed') return { result: 'error', error: 'closed', closesAt: test.closesAt, title: test.title || '' };
  // Roster-only tests are served only through the POST path with a token (getTestFor_).
  if (test.rosterOnly === true) return { result: 'error', error: 'not_on_roster', title: test.title || '' };
  return { result: 'success', test: test, tagIndex: tagIndexFor_(test) };
}

// ---------------------------------------------------------------------------
// Admin operations
// ---------------------------------------------------------------------------

// -> { ok: true, email, role, via: 'google' | 'key' } | { ok: false, error }
// Google path (body.idToken present): the token is verified exactly like a student's (verifyIdToken_), then the
// verified, lower-cased email must be on the Admins sheet. Nothing else is accepted on this path: a bad token is
// 'invalid_token', an unlisted email is 'not_admin' (the key is NOT consulted as a fallback).
// Key path (no idToken): body.adminKey must equal the ADMIN_KEY script property (upgrade period). The key never
// reads the Admins sheet; it counts as owner for the admin-management actions only while no owner exists (isOwner_).
function requireAdmin_(body) {
  var token = body && body.idToken ? String(body.idToken) : '';
  if (token) {
    var clientId = PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID');
    if (!clientId) return { ok: false, error: 'identity_not_configured' };
    var who = verifyIdToken_(token, clientId);
    if (who.error || !who.email) return { ok: false, error: 'invalid_token' };
    var email = String(who.email).trim().toLowerCase();
    var admins = ensureAdmins_();
    for (var i = 0; i < admins.length; i++) {
      if (admins[i].email === email) return { ok: true, email: email, role: admins[i].role, via: 'google' };
    }
    return { ok: false, error: 'not_admin' };
  }
  var key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!key) return { ok: false, error: 'admin_key_not_configured' };
  var failKey = 'adminkey:fail:' + Math.floor(new Date().getTime() / 3600000);
  var fails = cacheCount_(failKey);
  if (fails >= ADMIN_KEY_MAX_FAILS) return { ok: false, error: 'locked' };
  if (!body || !body.adminKey || !safeEqual_(String(body.adminKey), key)) {
    cacheBump_(failKey, fails);
    return { ok: false, error: 'unauthorized' };
  }
  return { ok: true, email: '', role: ROLE_ADMIN, via: 'key' };
}

// Compares two strings without stopping at the first difference.
function safeEqual_(a, b) {
  a = String(a); b = String(b);
  var diff = a.length ^ b.length;
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// Hourly counters in CacheService (no cache available -> 0, so callers fail open).
function cacheCount_(key) {
  try { return Number(CacheService.getScriptCache().get(key) || 0); } catch (e) { return 0; }
}
function cacheBump_(key, current) {
  try { CacheService.getScriptCache().put(key, String(current + 1), 3700); } catch (e) { /* no cache */ }
}

// Admins sheet rows: [{ row, email, role, added_by, added_at }]. Emails trimmed + lower-cased, blank and duplicate
// emails ignored (first row wins), any role other than 'owner' reads as 'admin'.
function readAdminRows_() {
  var sheet = getSheet_(ADMINS_SHEET, ADMIN_HEADERS);
  var last = sheet.getLastRow();
  var out = [];
  if (last < 2) return out;
  var values = sheet.getRange(2, 1, last - 1, 4).getValues();
  var seen = {};
  for (var i = 0; i < values.length; i++) {
    var email = String(values[i][0] == null ? '' : values[i][0]).trim().toLowerCase();
    if (!email || seen[email]) continue;
    seen[email] = true;
    var role = String(values[i][1] == null ? '' : values[i][1]).trim().toLowerCase() === ROLE_OWNER ? ROLE_OWNER : ROLE_ADMIN;
    out.push({ row: i + 2, email: email, role: role, added_by: String(values[i][2] == null ? '' : values[i][2]), added_at: iso_(values[i][3]) });
  }
  return out;
}

// Reads the Admins sheet; when it is missing or has no emails, creates it and seeds it from the ADMIN_EMAILS
// script property (comma list, first = owner). With no property either, returns [] (only ADMIN_KEY works).
function ensureAdmins_() {
  var rows = readAdminRows_();
  if (rows.length) return rows;
  var raw = PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS');
  var emails = [];
  String(raw || '').split(',').forEach(function (e) {
    var v = e.trim().toLowerCase();
    if (v && EMAIL_RE.test(v) && emails.indexOf(v) < 0) emails.push(v);
  });
  if (!emails.length) return rows;
  return withLock_(function () {
    if (readAdminRows_().length) return readAdminRows_();
    var sheet = getSheet_(ADMINS_SHEET, ADMIN_HEADERS);
    for (var i = 0; i < emails.length; i++) sheet.appendRow([emails[i], i === 0 ? ROLE_OWNER : ROLE_ADMIN, 'ADMIN_EMAILS', new Date()]);
    return readAdminRows_();
  });
}

function hasOwner_(rows) {
  for (var i = 0; i < rows.length; i++) if (rows[i].role === ROLE_OWNER) return true;
  return false;
}

// Owner-only actions. A key caller is an owner only while the Admins sheet has no owner at all (bootstrap).
function isOwner_(auth, rows) {
  if (auth.role === ROLE_OWNER) return true;
  return auth.via === 'key' && !hasOwner_(rows);
}

function appendLog_(auth, action, target, details) {
  try {
    var who = auth.via === 'google' ? auth.email : 'ADMIN_KEY';
    getSheet_(LOG_SHEET, LOG_HEADERS).appendRow([new Date(), text_(who), text_(action), text_(target || ''), text_(details || '').slice(0, 500)]);
  } catch (err) { /* logging never blocks the action */ }
}

var LOGGED_ACTIONS_ = { publishTest: 1, deleteTest: 1, saveGrade: 1, releaseAll: 1, allowRetake: 1, saveAdmin: 1, removeAdmin: 1,
  saveClass: 1, deleteClass: 1, saveBankItem: 1, deleteBankItem: 1, saveAccommodation: 1, deleteAccommodation: 1, extendWindow: 1,
  applyRegrade: 1, clearLeaderboard: 1, hideLeaderboardEntry: 1, saveSettings: 1,
  saveAssignment: 1, deleteAssignment: 1, postStream: 1, deleteStreamPost: 1, remindMissing: 1,
  saveTag: 1, deleteTag: 1, mergeTags: 1, linkClassroomCourse: 1, importClassroomRoster: 1 };

function logTarget_(body) {
  switch (body.action) {
    case 'publishTest': return body.test && body.test.code ? normalizeCode_(body.test.code) : '';
    case 'deleteTest': return normalizeCode_(body.code);
    case 'releaseAll': return normalizeCode_(body.testCode);
    case 'saveGrade':
    case 'allowRetake': return body.submissionId ? String(body.submissionId) : '';
    case 'saveAdmin':
    case 'removeAdmin': return body.email ? String(body.email).trim().toLowerCase() : '';
    case 'saveClass':
    case 'deleteClass': return String(body.id || (body.cls && body.cls.id) || '');
    case 'saveBankItem':
    case 'deleteBankItem': return String(body.id || (body.item && body.item.id) || '');
    case 'saveAccommodation':
    case 'deleteAccommodation':
    case 'extendWindow': return String(body.email || '').trim().toLowerCase() + (body.testCode ? ' · ' + normalizeCode_(body.testCode) : '');
    case 'applyRegrade':
    case 'clearLeaderboard': return normalizeCode_(body.testCode);
    case 'saveAssignment': return String((body.assignment && body.assignment.id) || body.id || '');
    case 'deleteAssignment':
    case 'deleteStreamPost':
    case 'remindMissing': return String(body.id || '');
    case 'postStream': return String(body.classId || '');
    case 'saveTag': return String((body.tag && body.tag.id) || '');
    case 'deleteTag': return String(body.id || '');
    case 'mergeTags': return String(body.from || '') + ' > ' + String(body.into || '');
    case 'linkClassroomCourse':
    case 'importClassroomRoster': return String(body.classId || '');
  }
  return '';
}

function logDetails_(body, res) {
  switch (body.action) {
    case 'publishTest': return res.updated ? 'updated' : 'created';
    case 'releaseAll': return 'released ' + num_(res.released);
    case 'allowRetake': return body.allow === false ? 'revoked' : 'allowed';
    case 'saveAdmin': return 'role ' + (res.role || '');
    case 'saveGrade': return body.release === true ? 'released' : '';
    case 'linkClassroomCourse': return body.courseId ? 'linked ' + String(body.courseId) : 'unlinked';
    case 'importClassroomRoster': return 'added ' + num_(res.added) + ' of ' + num_(res.total);
  }
  return '';
}

function handleAdmin_(body) {
  var auth = requireAdmin_(body);
  if (!auth.ok) return { result: 'error', error: auth.error };
  var res = dispatchAdmin_(body, auth);
  if (res && res.result === 'success' && LOGGED_ACTIONS_[body.action]) appendLog_(auth, body.action, logTarget_(body), logDetails_(body, res));
  return res;
}

function dispatchAdmin_(body, auth) {
  var res = dispatchAdminRaw_(body, auth);
  if (res && res.result === 'success') {
    bustFor_(body);
    if (res.row === undefined) {
      try { var row = rowFor_(body, res); if (row !== undefined) res.row = row; } catch (e) { /* row is optional */ }
    }
  }
  return res;
}

function dispatchAdminRaw_(body, auth) {
  switch (body.action) {
    case 'publishTest': return publishTest_(body.test, body.tagDefs, auth);
    case 'listTests': return listTests_(body);
    case 'deleteTest': return deleteTest_(body.code);
    case 'getResults': return getResults_(body.testCode, body);
    case 'saveGrade':
      // "Graded by": a Google admin who sent no name is recorded by email.
      if (auth.via === 'google' && !String(body.gradedBy == null ? '' : body.gradedBy).trim()) body.gradedBy = auth.email;
      return autoSyncSavedGrade_(body, saveGrade_(body), auth);
    case 'getSubmissionCounts': return getSubmissionCounts_();
    case 'releaseAll': return autoSyncReleased_(body.testCode, releaseAll_(body.testCode), auth);
    case 'allowRetake': return allowRetake_(body);
    case 'whoami': return whoami_(auth);
    case 'listAdmins': return listAdmins_();
    case 'saveAdmin': return saveAdmin_(body, auth);
    case 'removeAdmin': return removeAdmin_(body, auth);
    case 'getLog': return getLog_(body);
    case 'listClasses': return listClasses_();
    case 'saveClass': return saveClass_(body, auth);
    case 'deleteClass': return deleteClass_(body);
    case 'listBank': return listBank_();
    case 'saveBankItem': return saveBankItem_(body, auth);
    case 'deleteBankItem': return deleteBankItem_(body);
    case 'getAccommodations': return getAccommodations_(body);
    case 'saveAccommodation': return saveAccommodation_(body, auth);
    case 'deleteAccommodation': return deleteAccommodation_(body);
    case 'extendWindow': return saveAccommodation_({ email: body.email, testCode: body.testCode, extensionUntil: body.until, merge: true }, auth);
    case 'applyRegrade': return applyRegrade_(body);
    case 'getLive': return getLive_(body);
    case 'clearLeaderboard': return clearLeaderboard_(body);
    case 'hideLeaderboardEntry': return hideLeaderboardEntry_(body);
    case 'getErrors': return getErrors_(body);
    case 'getSettings': return { result: 'success', settings: readSettings_() };
    case 'saveSettings': return saveSettings_(body);
    case 'getStudentProfileAdmin': return getStudentProfileAdmin_(body);
    case 'diag': return diag_();
    case 'batch': return batch_(body, auth);
    case 'saveAssignment': return saveAssignment_(body, auth);
    case 'deleteAssignment': return deleteAssignment_(body);
    case 'listAssignments': return listAssignments_(body);
    case 'listStream': return listStream_(body);
    case 'postStream': return postStream_(body, auth);
    case 'deleteStreamPost': return deleteStreamPost_(body);
    case 'getAssignmentStatus': return getAssignmentStatus_(body);
    case 'remindMissing': return remindMissing_(body, auth);
    case 'listTags': return listTags_();
    case 'saveTag': return saveTag_(body, auth);
    case 'deleteTag': return deleteTag_(body, auth);
    case 'mergeTags': return mergeTags_(body, auth);
    case 'listClassroomCourses': return listClassroomCourses_();
    case 'linkClassroomCourse': return linkClassroomCourse_(body);
    case 'importClassroomRoster': return importClassroomRoster_(body, auth);
    case 'previewGradeSync': return previewGradeSync_(body);
    case 'syncGrades': return syncGrades_(body, auth);
  }
  var ext = extHandler_('apiAdmin_', body.action);
  if (ext) return ext(body, auth);
  return { result: 'error', error: 'unknown_action' };
}

// The feature handler `<prefix><action>` when one is defined, else null. Only plain action names are looked up.
function extHandler_(prefix, action) {
  var name = String(action || '');
  if (!/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(name)) return null;
  var g = typeof globalThis !== 'undefined' ? globalThis : this;
  var fn = g[prefix + name];
  return typeof fn === 'function' ? fn : null;
}

// Any admin. A key caller reports role 'owner' only while no owner exists (the bootstrap case), else 'admin'.
function whoami_(auth) {
  var role = auth.role;
  if (auth.via === 'key') role = isOwner_(auth, ensureAdmins_()) ? ROLE_OWNER : ROLE_ADMIN;
  return { result: 'success', email: auth.email, role: role, via: auth.via };
}

function listAdmins_() {
  var rows = ensureAdmins_();
  return {
    result: 'success',
    admins: rows.map(function (r) { return { email: r.email, role: r.role, added_by: r.added_by, added_at: r.added_at }; })
  };
}

// Owner only. body: { email, role: 'owner' | 'admin' } -> adds the admin or changes the role of an existing one.
// The last owner cannot be demoted.
function saveAdmin_(body, auth) {
  var email = String(body && body.email != null ? body.email : '').trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email) || email.length > 200) return { result: 'error', error: 'invalid_email' };
  var role = String(body.role == null || body.role === '' ? ROLE_ADMIN : body.role).trim().toLowerCase();
  if (role !== ROLE_OWNER && role !== ROLE_ADMIN) return { result: 'error', error: 'invalid_role' };
  ensureAdmins_();
  return withLock_(function () {
    var rows = readAdminRows_();
    if (!isOwner_(auth, rows)) return { result: 'error', error: 'owner_only' };
    var existing = null;
    var owners = 0;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].role === ROLE_OWNER) owners++;
      if (rows[i].email === email) existing = rows[i];
    }
    var sheet = getSheet_(ADMINS_SHEET, ADMIN_HEADERS);
    if (existing) {
      if (existing.role === ROLE_OWNER && role !== ROLE_OWNER && owners <= 1) return { result: 'error', error: 'last_owner' };
      sheet.getRange(existing.row, 2, 1, 1).setValues([[role]]);
      return { result: 'success', email: email, role: role, updated: true };
    }
    sheet.appendRow([email, role, auth.via === 'google' ? auth.email : 'ADMIN_KEY', new Date()]);
    return { result: 'success', email: email, role: role, updated: false };
  });
}

// Owner only. body: { email }. Refuses removing yourself and removing the last owner.
function removeAdmin_(body, auth) {
  var email = String(body && body.email != null ? body.email : '').trim().toLowerCase();
  if (!email) return { result: 'error', error: 'invalid_email' };
  if (auth.via === 'google' && email === auth.email) return { result: 'error', error: 'cannot_remove_self' };
  ensureAdmins_();
  return withLock_(function () {
    var rows = readAdminRows_();
    if (!isOwner_(auth, rows)) return { result: 'error', error: 'owner_only' };
    var target = null;
    var owners = 0;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].role === ROLE_OWNER) owners++;
      if (rows[i].email === email) target = rows[i];
    }
    if (!target) return { result: 'error', error: 'not_found' };
    if (target.role === ROLE_OWNER && owners <= 1) return { result: 'error', error: 'last_owner' };
    var sheet = getSheet_(ADMINS_SHEET, ADMIN_HEADERS);
    // Also drop any duplicate rows for the same email (read as one admin, so all must go).
    var all = sheet.getLastRow() >= 2 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues() : [];
    for (var r = all.length - 1; r >= 0; r--) {
      if (String(all[r][0] == null ? '' : all[r][0]).trim().toLowerCase() === email) sheet.deleteRow(r + 2);
    }
    return { result: 'success', email: email };
  });
}

// Any admin. body: { limit } -> newest first (default 100, max 500).
function getLog_(body) {
  var limit = Math.floor(num_(body && body.limit, LOG_DEFAULT_LIMIT));
  if (limit < 1) limit = LOG_DEFAULT_LIMIT;
  if (limit > LOG_MAX_LIMIT) limit = LOG_MAX_LIMIT;
  var sheet = getSheet_(LOG_SHEET, LOG_HEADERS);
  var last = sheet.getLastRow();
  var rows = [];
  if (last >= 2) {
    var first = Math.max(2, last - limit + 1);
    var values = sheet.getRange(first, 1, last - first + 1, 5).getValues();
    for (var i = values.length - 1; i >= 0; i--) {
      rows.push({ time: iso_(values[i][0]), admin: String(values[i][1]), action: String(values[i][2]), target: String(values[i][3]), details: String(values[i][4]) });
    }
  }
  return { result: 'success', rows: rows };
}

function publishTest_(test, tagDefs, auth) {
  if (!test || typeof test !== 'object') return { result: 'error', error: 'invalid_test' };
  var code = normalizeCode_(test.code);
  if (!/^[A-Z0-9_-]{2,32}$/.test(code)) return { result: 'error', error: 'invalid_test: code must be 2-32 characters (A-Z, 0-9, _ or -)' };
  if (!test.title || !String(test.title).trim()) return { result: 'error', error: 'invalid_test: title is required' };
  if (!Array.isArray(test.questions) || test.questions.length === 0) return { result: 'error', error: 'invalid_test: questions must be a non-empty array' };
  test.code = code;
  var testJson = JSON.stringify(test);
  if (testJson.length > MAX_CELL_CHARS) return { result: 'error', error: 'test_too_large' };
  var who = tagOwner_(auth);
  var used = testTagIds_(test);

  return withLock_(function () {
    var tagResult = used.length ? upsertTagDefs_(used, tagDefs, who, code) : { tags: [] };
    if (tagResult.error) return tagResult;
    var sheet = getSheet_(TESTS_SHEET, TEST_HEADERS);
    var row = findRow_(sheet, 1, code);
    var values = [code, text_(String(test.title)), new Date(), testJson];
    if (row) {
      sheet.getRange(row, 1, 1, 4).setValues([values]);
      if (who && String(sheet.getRange(row, 5).getValue() || '') === '') sheet.getRange(row, 5).setValue(text_(who));
    } else {
      sheet.appendRow(values.concat([text_(who)]));
    }
    bust_(testShapeKey_(code, iso_(values[2])));
    return { result: 'success', code: code, updated: !!row, tags: tagResult.tags };
  });
}

// ---------------------------------------------------------------------------
// Tags: local in the browser until a published test uses them, then rows on the Tags sheet
// ---------------------------------------------------------------------------

// The caller's lower-cased email; '' for an ADMIN_KEY caller (who owns the rows with an empty owner).
function tagOwner_(auth) { return auth && auth.email ? String(auth.email).trim().toLowerCase() : ''; }

// Distinct tag ids used by a test's questions, in first-seen order.
function testTagIds_(test) {
  var seen = {};
  var out = [];
  var qs = test && Array.isArray(test.questions) ? test.questions : [];
  qs.forEach(function (q) {
    (q && Array.isArray(q.tags) ? q.tags : []).forEach(function (id) {
      id = String(id);
      if (!seen[id]) { seen[id] = 1; out.push(id); }
    });
  });
  return out;
}

function tagRowValues_(t) {
  return [t.id, text_(t.ownerEmail), text_(t.name), t.color, text_(t.description), text_(t.firstTestCode), t.createdAt, t.updatedAt, t.deletedAt, t.mergedInto];
}
function tagFromRow_(v, row) {
  return { row: row, id: String(v[0]), ownerEmail: String(v[1] || '').toLowerCase(), name: String(v[2] || ''), color: String(v[3] || 'gray'),
    description: String(v[4] || ''), firstTestCode: String(v[5] || ''), createdAt: iso_(v[6]), updatedAt: iso_(v[7]), deletedAt: iso_(v[8]), mergedInto: String(v[9] || '') };
}
// Every Tags row, deleted ones too. Reading never creates the sheet.
function readTagRows_() {
  var existing = getSpreadsheet_().getSheetByName(TAGS_SHEET);
  if (!existing || existing.getLastRow() < 2) return [];
  var sheet = getSheet_(TAGS_SHEET, TAG_HEADERS);
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, TAG_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) if (vals[i][0] !== '') out.push(tagFromRow_(vals[i], i + 2));
  return out;
}
function tagMap_(rows) {
  var m = {};
  rows.forEach(function (t) { m[t.id] = t; });
  return m;
}
function writeTagRow_(t) {
  getSheet_(TAGS_SHEET, TAG_HEADERS).getRange(t.row, 1, 1, TAG_HEADERS.length).setValues([tagRowValues_(t)]);
}
function cleanTagName_(v) { return String(v == null ? '' : v).trim().slice(0, TAG_NAME_MAX); }
function cleanTagDesc_(v) { return String(v == null ? '' : v).trim().slice(0, TAG_DESC_MAX); }
function cleanTagColor_(v, fallback) { v = String(v == null ? '' : v); return TAG_COLORS.indexOf(v) >= 0 ? v : fallback; }
function publicTag_(t) {
  return { id: t.id, ownerEmail: t.ownerEmail, name: t.name, color: t.color, description: t.description,
    firstTestCode: t.firstTestCode, createdAt: t.createdAt, updatedAt: t.updatedAt, mergedInto: t.mergedInto };
}
// Follows mergedInto to the live end of a chain (cycle-safe). null when the id is unknown.
function resolveTag_(map, id) {
  var cur = map[id];
  var hops = 0;
  while (cur && cur.mergedInto && map[cur.mergedInto] && hops < 20) { cur = map[cur.mergedInto]; hops++; }
  return cur || null;
}

// Runs inside the publish lock. -> { tags: [...] } or { result: 'error', error: 'unknown_tag', ids }
function upsertTagDefs_(used, tagDefs, who, testCode) {
  var defs = {};
  (Array.isArray(tagDefs) ? tagDefs : []).forEach(function (d) {
    if (d && typeof d === 'object' && TAG_ID_RE.test(String(d.id))) defs[String(d.id)] = d;
  });
  var rows = readTagRows_();
  var map = tagMap_(rows);
  var unknown = used.filter(function (id) { return !defs[id] && !map[id]; });
  if (unknown.length) return { result: 'error', error: 'unknown_tag', ids: unknown };
  var now = new Date();
  var nextRow = rows.reduce(function (m, t) { return Math.max(m, t.row); }, 1) + 1;
  var out = [];
  used.forEach(function (id) {
    var def = defs[id];
    var cur = map[id];
    var applied;
    if (!cur) {
      cur = { row: nextRow++, id: id, ownerEmail: who, name: cleanTagName_(def.name) || 'Tag', color: cleanTagColor_(def.color, 'gray'),
        description: cleanTagDesc_(def.description), firstTestCode: testCode, createdAt: now, updatedAt: now, deletedAt: '', mergedInto: '' };
      writeTagRow_(cur);
      map[id] = cur;
      applied = 'created';
    } else if (def && cur.ownerEmail === who) {
      var name = cleanTagName_(def.name) || cur.name;
      var color = cleanTagColor_(def.color, cur.color);
      var desc = def.description === undefined ? cur.description : cleanTagDesc_(def.description);
      if (name !== cur.name || color !== cur.color || desc !== cur.description) {
        cur.name = name; cur.color = color; cur.description = desc; cur.updatedAt = now;
        writeTagRow_(cur);
        applied = 'updated';
      } else applied = 'unchanged';
    } else if (def && cur.ownerEmail !== who && (cleanTagName_(def.name) !== cur.name || cleanTagColor_(def.color, cur.color) !== cur.color)) {
      applied = 'sheet_wins';
    } else applied = 'unchanged';
    var pub = publicTag_(cur);
    pub.applied = applied;
    out.push(pub);
  });
  return { tags: out };
}

// Counts over published tests, against the live end of any merge chain: { id: { questions, tests } }.
function tagUsage_(map) {
  var sheet = getSheet_(TESTS_SHEET, TEST_HEADERS);
  var usage = {};
  var last = sheet.getLastRow();
  if (last < 2) return usage;
  sheet.getRange(2, 4, last - 1, 1).getValues().forEach(function (r) {
    var t = parseJson_(r[0], null);
    if (!t || !Array.isArray(t.questions)) return;
    var inTest = {};
    t.questions.forEach(function (q) {
      var seen = {};
      (q && Array.isArray(q.tags) ? q.tags : []).forEach(function (raw) {
        var end = resolveTag_(map, String(raw));
        var id = end ? end.id : String(raw);
        if (seen[id]) return;
        seen[id] = 1;
        usage[id] = usage[id] || { questions: 0, tests: 0 };
        usage[id].questions++;
        if (!inTest[id]) { inTest[id] = 1; usage[id].tests++; }
      });
    });
  });
  return usage;
}

function listTags_() {
  var map = tagMap_(readTagRows_());
  var rows = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return a.row - b.row; });
  var usage = cached_(TAG_USAGE_KEY, CACHE_TTL, function () { return tagUsage_(map); });
  return {
    result: 'success',
    tags: rows.filter(function (t) { return !t.deletedAt; }).map(function (t) {
      var pub = publicTag_(t);
      pub.ownerName = t.ownerEmail ? t.ownerEmail.split('@')[0] : '';
      pub.usage = usage[t.id] || { questions: 0, tests: 0 };
      return pub;
    })
  };
}

// -> { tag } | { error: 'not_on_sheet' | 'owner_only' }
function ownedTag_(map, id, auth) {
  var t = map[String(id || '')];
  if (!t) return { error: 'not_on_sheet' };
  if (t.ownerEmail !== tagOwner_(auth)) return { error: 'owner_only' };
  return { tag: t };
}

function saveTag_(body, auth) {
  var d = body && body.tag;
  if (!d || typeof d !== 'object' || !TAG_ID_RE.test(String(d.id))) return { result: 'error', error: 'invalid_request' };
  return withLock_(function () {
    var map = tagMap_(readTagRows_());
    var o = ownedTag_(map, d.id, auth);
    if (o.error) return { result: 'error', error: o.error };
    var t = o.tag;
    if (d.name !== undefined) t.name = cleanTagName_(d.name) || t.name;
    if (d.color !== undefined) t.color = cleanTagColor_(d.color, t.color);
    if (d.description !== undefined) t.description = cleanTagDesc_(d.description);
    t.updatedAt = new Date();
    writeTagRow_(t);
    return { result: 'success', tag: publicTag_(t) };
  });
}

function deleteTag_(body, auth) {
  var id = String(body && body.id || '');
  return withLock_(function () {
    var map = tagMap_(readTagRows_());
    var o = ownedTag_(map, id, auth);
    if (o.error) return { result: 'error', error: o.error };
    var t = o.tag;
    if (!t.deletedAt) {
      t.deletedAt = new Date();
      t.updatedAt = t.deletedAt;
      writeTagRow_(t);
    }
    return { result: 'success', id: id };
  });
}

// Replaces `from` with `into` in the caller's own published tests (the Tests sheet's Owner column) and marks `from` merged.
function mergeTags_(body, auth) {
  var from = String(body && body.from || '');
  var into = String(body && body.into || '');
  if (!from || !into || from === into) return { result: 'error', error: 'invalid_request' };
  return withLock_(function () {
    var map = tagMap_(readTagRows_());
    var a = ownedTag_(map, from, auth);
    if (a.error) return { result: 'error', error: a.error };
    var b = ownedTag_(map, into, auth);
    if (b.error) return { result: 'error', error: b.error };
    if (a.tag.deletedAt || b.tag.deletedAt) return { result: 'error', error: 'not_on_sheet' };
    var end = resolveTag_(map, into);
    if (end && end.id === from) return { result: 'error', error: 'invalid_request' };
    var who = tagOwner_(auth);
    var sheet = getSheet_(TESTS_SHEET, TEST_HEADERS);
    var last = sheet.getLastRow();
    var rewrittenTests = 0;
    var rewrittenQuestions = 0;
    var now = new Date();
    if (last >= 2) {
      var vals = sheet.getRange(2, 1, last - 1, 5).getValues();
      for (var i = 0; i < vals.length; i++) {
        if (String(vals[i][4] || '').trim().toLowerCase() !== who) continue;
        var t = parseJson_(vals[i][3], null);
        if (!t || !Array.isArray(t.questions)) continue;
        var changed = 0;
        t.questions.forEach(function (q) {
          if (!q || !Array.isArray(q.tags) || q.tags.map(String).indexOf(from) < 0) return;
          var next = [];
          q.tags.forEach(function (x) {
            x = String(x) === from ? into : String(x);
            if (next.indexOf(x) < 0) next.push(x);
          });
          q.tags = next;
          changed++;
        });
        if (!changed) continue;
        var json = JSON.stringify(t);
        if (json.length > MAX_CELL_CHARS) continue;
        sheet.getRange(i + 2, 3, 1, 2).setValues([[now, json]]);
        rewrittenTests++;
        rewrittenQuestions += changed;
      }
    }
    a.tag.mergedInto = into;
    a.tag.deletedAt = now;
    a.tag.updatedAt = now;
    writeTagRow_(a.tag);
    return { result: 'success', into: publicTag_(b.tag), rewrittenTests: rewrittenTests, rewrittenQuestions: rewrittenQuestions };
  });
}

// { id: { name, color } } for the ids a test uses, keyed by the id as stored. Deleted tags keep their name, merged ids
// resolve to the live target, unknown ids are left out.
function tagIndexFor_(test) {
  var ids = testTagIds_(test);
  if (!ids.length) return {};
  var map = tagMap_(readTagRows_());
  var out = {};
  ids.forEach(function (id) {
    var t = resolveTag_(map, id);
    if (t) out[id] = { name: t.name, color: t.color };
  });
  return out;
}

function listTests_(body) {
  if (body && body.summary) return { result: 'success', tests: cached_('tests:list', CACHE_TTL, function () { return testSummaries_(''); }) };
  var sheet = getSheet_(TESTS_SHEET, TEST_HEADERS);
  var last = sheet.getLastRow();
  var tests = [];
  if (last >= 2) {
    var values = sheet.getRange(2, 1, last - 1, 3).getValues();
    for (var i = 0; i < values.length; i++) {
      tests.push({ code: String(values[i][0]), title: String(values[i][1]), updatedAt: iso_(values[i][2]) });
    }
  }
  return { result: 'success', tests: tests };
}

// v5 B2: one pass over Tests + Submissions (only the needed columns). onlyCode limits it to one test.
// status: scheduled (before opensAt) | open | closed (after closesAt, late window ignored).
function testShapeKey_(code, updatedAt) { return 'tshape:' + normalizeCode_(code) + ':' + updatedAt; }
function testSummaries_(onlyCode) {
  var only = normalizeCode_(onlyCode);
  var counts = {};
  var needs = {};
  readCols_(getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS), ['Submission ID', 'Test Code', 'Status']).forEach(function (r) {
    if (r['Submission ID'] === '' || r['Submission ID'] === null) return;
    var st = String(r.Status || '');
    if (st === STATUS_EXTRA || st === STATUS_CLOSED || st === STATUS_NOT_ROSTER) return;
    var c = normalizeCode_(r['Test Code']);
    if (!c || (only && c !== only)) return;
    counts[c] = (counts[c] || 0) + 1;
    if (st === STATUS_NEEDS_GRADING) needs[c] = (needs[c] || 0) + 1;
  });
  var now = new Date().getTime();
  var out = [];
  var testsSheet = getSheet_(TESTS_SHEET, TEST_HEADERS);
  readCols_(testsSheet, ['Code', 'Title', 'Updated At']).forEach(function (r, n) {
    var code = String(r.Code);
    if (!code || (only && normalizeCode_(code) !== only)) return;
    var updatedAt = iso_(r['Updated At']);
    // The parsed shape of a test only changes when its Updated At does, so it is cached under that key and the
    // Test JSON cell is read (and parsed) only on a miss.
    var shape = cached_(testShapeKey_(code, updatedAt), ROW_INDEX_TTL, function () {
      var t = parseJson_(testsSheet.getRange(n + 2, 4).getValue(), null) || {};
      var qs = Array.isArray(t.questions) ? t.questions : [];
      var points = 0;
      qs.forEach(function (q) { var p = q && q.points !== undefined && q.points !== null ? parseFloat(q.points) : 1; points += isFinite(p) ? p : 0; });
      return { questionCount: qs.length, points: round2_(points), opensAt: t.opensAt || '', closesAt: t.closesAt || '' };
    });
    var opens = shape.opensAt ? Date.parse(shape.opensAt) : NaN;
    var closes = shape.closesAt ? Date.parse(shape.closesAt) : NaN;
    var status = isFinite(opens) && now < opens ? 'scheduled' : (isFinite(closes) && now > closes ? 'closed' : 'open');
    out.push({ code: code, title: String(r.Title), updatedAt: updatedAt, status: status, questionCount: shape.questionCount,
      points: shape.points, needsGrading: needs[normalizeCode_(code)] || 0, submissionCount: counts[normalizeCode_(code)] || 0 });
  });
  return out;
}

function deleteTest_(code) {
  var c = normalizeCode_(code);
  return withLock_(function () {
    var sheet = getSheet_(TESTS_SHEET, TEST_HEADERS);
    var row = findRow_(sheet, 1, c);
    if (!row) return { result: 'error', error: 'not_found' };
    sheet.deleteRow(row);
    return { result: 'success' };
  });
}

function getResults_(testCode, opts) {
  var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  var last = sheet.getLastRow();
  var rows = [];
  var filter = normalizeCode_(testCode);
  opts = opts || {};
  var statusFilter = opts.status ? String(opts.status).trim().toLowerCase() : '';
  var since = sinceMs_(opts.since);
  var now = new Date().getTime();
  if (last >= 2) {
    var width = SUBMISSION_HEADERS.length;
    var values;
    if (opts.includeAnswers === true) {
      values = sheet.getRange(2, 1, last - 1, width).getValues();
    } else {
      // The answers JSON is the widest column: read the columns on either side of it and leave it blank.
      var before = sheet.getRange(2, 1, last - 1, COL.RESPONSES - 1).getValues();
      var after = sheet.getRange(2, COL.RESPONSES + 1, last - 1, width - COL.RESPONSES).getValues();
      values = before.map(function (b, n) { return b.concat([''], after[n]); });
    }
    for (var i = 0; i < values.length; i++) {
      var v = values[i];
      if (filter && normalizeCode_(v[4]) !== filter) continue;
      if (statusFilter && String(v[COL.STATUS - 1] || '').toLowerCase() !== statusFilter) continue;
      if (since !== null && changedMs_(v) <= since) continue;
      rows.push(submissionRow_(v));
    }
  }
  return { result: 'success', rows: rows, now: now, answersIncluded: opts.includeAnswers === true };
}

// Latest time a submission row changed: submitted, graded, released or retake-allowed.
function changedMs_(v) {
  var best = 0;
  [v[0], v[COL.GRADED_AT - 1], v[COL.RELEASED_AT - 1], v[COL.RETAKE - 1]].forEach(function (d) {
    var t = d instanceof Date ? d.getTime() : (d === '' || d === null ? NaN : Date.parse(d));
    if (isFinite(t) && t > best) best = t;
  });
  return best;
}
// ms epoch (number or numeric string) or an ISO string -> ms; anything else -> null (no filter).
function sinceMs_(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var s = String(v).trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  var t = Date.parse(s);
  return isFinite(t) ? t : null;
}

function submissionRow_(v) {
      var finalScore = v[COL.FINAL_SCORE - 1];
      var finalPct = v[COL.FINAL_PCT - 1];
      return ({
        timestamp: iso_(v[0]),
        submission_id: String(v[1]),
        student_name: String(v[2]),
        student_email: String(v[3]),
        test_code: String(v[4]),
        test_title: String(v[5]),
        score_achieved: num_(v[6]),
        score_total: num_(v[7]),
        percentage: num_(v[8]),
        duration_seconds: num_(v[9]),
        responses: parseJson_(v[12], []),
        flags: parseJson_(v[13], {}),
        status: String(v[COL.STATUS - 1] || ''),
        final_score: finalScore === '' || finalScore === null ? null : num_(finalScore),
        final_percentage: finalPct === '' || finalPct === null ? null : num_(finalPct),
        grades: parseJson_(v[COL.GRADES - 1], null),
        graded_at: iso_(v[COL.GRADED_AT - 1]),
        teacher_note: String(v[COL.NOTE - 1] || ''),
        comments: parseJson_(v[COL.COMMENTS - 1], {}) || {},
        released_at: iso_(v[COL.RELEASED_AT - 1]),
        graded_by: String(v[COL.GRADED_BY - 1] || ''),
        retake_allowed_at: iso_(v[COL.RETAKE - 1]),
        late: v[COL.LATE - 1] === true || v[COL.LATE - 1] === 'true',
        assignmentId: String(v[COL.ASSIGNMENT - 1] || ''),
        dueAt: iso_(v[COL.DUE - 1]),
        identity: String(v[COL.IDENTITY - 1] || '')
      });
}

// v5 B2: cache keys cleared by each write (reads cache tests:list, settings, classes:list, roster:<id>).
function bustFor_(body) {
  if (typeof sisBumpFor_ === 'function') sisBumpFor_(body);
  switch (body.action) {
    case 'publishTest': case 'deleteTest':
      return bust_('tests:list', TAG_USAGE_KEY);
    case 'saveGrade': case 'releaseAll': case 'allowRetake': case 'applyRegrade':
      return bust_('tests:list');
    case 'saveTag': case 'deleteTag': return bust_(TAG_USAGE_KEY);
    case 'mergeTags': return bust_(TAG_USAGE_KEY, 'tests:list');
    case 'saveClass': return bust_('classes:list', 'roster:' + String((body.cls && body.cls.id) || body.id || ''));
    case 'deleteClass': return bust_('classes:list', 'roster:' + String(body.id || ''));
    case 'saveSettings': return bust_('settings');
    case 'saveAssignment': case 'deleteAssignment': return bust_('assignments:list');
    case 'linkClassroomCourse': case 'importClassroomRoster': return bust_('classes:list', 'roster:' + String(body.classId || ''));
  }
}
// The changed row for a write: a test summary, or the submission row. Additive; old fields stay.
function rowFor_(body, res) {
  switch (body.action) {
    case 'publishTest': return testSummaries_(res.code)[0] || null;
    case 'deleteTest': return { code: normalizeCode_(body.code), deleted: true };
    case 'releaseAll': return testSummaries_(body.testCode)[0] || null;
    case 'saveGrade': case 'allowRetake': return submissionById_(body.submissionId);
  }
  return undefined;
}
function submissionById_(id) {
  var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  var row = findRow_(sheet, 2, String(id));
  return row ? submissionRow_(sheet.getRange(row, 1, 1, SUBMISSION_HEADERS.length).getValues()[0]) : null;
}

// Non-empty comments only, each trimmed and capped. Formatting is a safe Markdown subset rendered client-side
// with textContent (js/lib/comments.js); the backend stores plain text.
function cleanComments_(map) {
  var out = {};
  if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
  for (var k in map) {
    if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
    var c = String(map[k] == null ? '' : map[k]).replace(/\r\n?/g, '\n').replace(/^\s+|\s+$/g, '').slice(0, MAX_COMMENT_CHARS);
    if (c) out[k] = c;
  }
  return out;
}

// Completed submissions per test code. Every row in Submissions is a completed submission (in-progress
// answers only live in the student's browser; there are no drafts or soft-deleted rows in the sheet).
// Rows marked Extra attempt (v3) are skipped.
function getSubmissionCounts_() {
  var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  var last = sheet.getLastRow();
  var counts = {};
  if (last >= 2) {
    var values = sheet.getRange(2, 1, last - 1, COL.STATUS).getValues();
    for (var i = 0; i < values.length; i++) {
      if (values[i][1] === '' || values[i][1] === null) continue; // no submission id
      if (String(values[i][COL.STATUS - 1]) === STATUS_EXTRA) continue; // v3: extra attempts are not counted
      var code = normalizeCode_(values[i][4]);
      if (!code) continue;
      counts[code] = (counts[code] || 0) + 1;
    }
  }
  return { result: 'success', counts: counts };
}

// Student-facing (no admin key). Needs a valid ID token whose email equals the row's email, and the submission id.
// Returns grades and comments only after the teacher released them; otherwise { released: false }.
// Errors: unauthorized (no token), invalid_token, not_found (unknown id), not_authorized (row belongs to someone else).
function getFeedback_(body) {
  var id = body && body.submissionId ? String(body.submissionId) : '';
  var token = body && body.idToken ? String(body.idToken) : '';
  if (!token) return { result: 'error', error: 'unauthorized' };
  var clientId = PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID');
  if (!clientId) return { result: 'error', error: 'identity_not_configured' };
  var who = verifyIdToken_(token, clientId);
  if (who.error || !who.email) return { result: 'error', error: 'invalid_token' };
  if (!id) return { result: 'error', error: 'not_found' };
  var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  var row = findRow_(sheet, 2, id);
  if (!row) return { result: 'error', error: 'not_found' };
  var v = sheet.getRange(row, 1, 1, SUBMISSION_HEADERS.length).getValues()[0];
  if (String(v[COL.EMAIL - 1]).trim().toLowerCase() !== who.email) return { result: 'error', error: 'not_authorized' };
  var releasedAt = iso_(v[COL.RELEASED_AT - 1]);
  var idx = tagIndexFor_(publishedTest_(normalizeCode_(v[4])));
  if (!releasedAt) return { result: 'success', released: false, tagIndex: idx };
  var finalScore = v[COL.FINAL_SCORE - 1];
  var finalPct = v[COL.FINAL_PCT - 1];
  return {
    result: 'success',
    released: true,
    tagIndex: idx,
    released_at: releasedAt,
    status: String(v[COL.STATUS - 1] || ''),
    final_score: finalScore === '' || finalScore === null ? num_(v[6]) : num_(finalScore),
    score_total: num_(v[7]),
    final_percentage: finalPct === '' || finalPct === null ? num_(v[8]) : num_(finalPct),
    grades: parseJson_(v[COL.GRADES - 1], {}) || {},
    comments: parseJson_(v[COL.COMMENTS - 1], {}) || {},
    graded_by: String(v[COL.GRADED_BY - 1] || '')
  };
}

// body: { submissionId, grades: { [questionId]: points }, note, comments?: { [questionId]: text }, release?: boolean, gradedBy?: string }
// gradedBy omitted -> existing value kept.
// comments omitted -> existing comments kept. release: true -> set Released At (kept if already set),
// false -> clear it, omitted -> unchanged.
function saveGrade_(body) {
  var id = body && body.submissionId ? String(body.submissionId) : '';
  if (!id) return { result: 'error', error: 'missing_submission_id' };
  var grades = body.grades && typeof body.grades === 'object' && !Array.isArray(body.grades) ? body.grades : {};
  var clean = {};
  for (var k in grades) {
    if (Object.prototype.hasOwnProperty.call(grades, k) && grades[k] !== '' && grades[k] !== null && isFinite(parseFloat(grades[k]))) clean[k] = num_(grades[k]);
  }
  var note = String(body.note == null ? '' : body.note).slice(0, 5000);
  var hasGradedBy = body.gradedBy !== undefined && body.gradedBy !== null;
  var gradedBy = String(hasGradedBy ? body.gradedBy : '').trim().slice(0, 200);
  var hasComments = body.comments !== undefined && body.comments !== null;
  var comments = cleanComments_(body.comments);

  return withLock_(function () {
    var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
    var row = findRow_(sheet, 2, id);
    if (!row) return { result: 'error', error: 'not_found' };
    var responses = parseJson_(sheet.getRange(row, COL.RESPONSES).getValue(), []);
    var final = applyGrades_(responses, clean);
    var gradedAt = new Date();
    var existing = sheet.getRange(row, COL.COMMENTS, 1, 3).getValues()[0];
    if (!hasGradedBy) gradedBy = String(existing[2] || '');
    if (!hasComments) comments = parseJson_(existing[0], {}) || {};
    var commentsJson = JSON.stringify(comments);
    if (commentsJson.length > MAX_CELL_CHARS) return { result: 'error', error: 'comments_too_large' };
    var releasedAt = existing[1] instanceof Date || (existing[1] !== '' && existing[1] !== null) ? existing[1] : '';
    if (body.release === true && !releasedAt) releasedAt = gradedAt;
    if (body.release === false) releasedAt = '';
    sheet.getRange(row, COL.STATUS, 1, 9).setValues([[
      STATUS_GRADED, final.score, final.percentage, JSON.stringify(clean), gradedAt, text_(note), commentsJson, releasedAt, text_(gradedBy)
    ]]);
    return {
      result: 'success',
      grade: { status: STATUS_GRADED, final_score: final.score, score_total: final.total, final_percentage: final.percentage, grades: clean, graded_at: gradedAt.toISOString(), teacher_note: note, comments: comments, released_at: iso_(releasedAt), graded_by: gradedBy }
    };
  });
}

// ---------------------------------------------------------------------------
// v3: verified student identity, student status, teacher tools
// ---------------------------------------------------------------------------

function hex_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

function domainAllowed_(email, hd) {
  var raw = PropertiesService.getScriptProperties().getProperty('ALLOWED_DOMAINS');
  if (!raw) return true;
  var list = String(raw).split(',').map(function (d) { return d.trim().toLowerCase(); }).filter(function (d) { return d; });
  if (!list.length) return true;
  var domain = String(email).split('@')[1] || '';
  var h = String(hd || '').toLowerCase();
  return list.indexOf(domain.toLowerCase()) >= 0 || (h && list.indexOf(h) >= 0);
}

// -> { email, name } (lowercased, verified; name is '' when the token has none) | { error: 'unauthorized' | 'identity_not_configured' }
// Accepts a Google ID token only if aud = GOOGLE_CLIENT_ID, email_verified, not expired, issuer is Google.
// Dev fallback: ALLOW_UNVERIFIED_EMAIL=true accepts body.studentEmail without a token (off by default).
function verifyStudent_(body) {
  var props = PropertiesService.getScriptProperties();
  var clientId = props.getProperty('GOOGLE_CLIENT_ID');
  var allowUnverified = props.getProperty('ALLOW_UNVERIFIED_EMAIL') === 'true';
  var token = body && body.idToken ? String(body.idToken) : '';
  var claimed = body && body.studentEmail ? String(body.studentEmail).trim().toLowerCase() : '';
  if (!token || !clientId) {
    if (allowUnverified && claimed && /^[^\s@]+@[^\s@]+$/.test(claimed)) {
      return domainAllowed_(claimed, '') ? { email: claimed, name: '' } : { error: 'unauthorized' };
    }
    return { error: clientId ? 'unauthorized' : 'identity_not_configured' };
  }
  return verifyIdToken_(token, clientId);
}

// Shared by students and admins. -> { email } (lowercased) | { error: 'unauthorized' }
// Accepts a Google ID token only if aud = clientId, email_verified, not expired, issuer is Google, domain allowed.
function verifyIdToken_(token, clientId) {
  // Workable Launcher device tokens (apps-script/Launcher.gs) stand in for a Google ID token.
  if (String(token).indexOf('cwl_') === 0) return launcherWho_(String(token));
  var cache = null;
  var key = '';
  try {
    cache = CacheService.getScriptCache();
    key = 'tok:' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
    var hit = cache.get(key);
    if (hit) {
      if (hit.charAt(0) === '{') { var cachedWho = JSON.parse(hit); return { email: cachedWho.email, name: cachedWho.name || '', picture: cachedWho.picture || '' }; }
      return { email: hit, name: '' };
    }
  } catch (cacheErr) {
    cache = null;
  }
  var info;
  try {
    var res = UrlFetchApp.fetch(TOKENINFO_URL + encodeURIComponent(token), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return { error: 'unauthorized' };
    info = JSON.parse(res.getContentText());
  } catch (fetchErr) {
    return { error: 'unauthorized' };
  }
  var nowSec = Math.floor(Date.now() / 1000);
  var exp = num_(info && info.exp, 0);
  var email = String((info && info.email) || '').trim().toLowerCase();
  var name = String((info && info.name) || '').trim().slice(0, 120);
  var picture = googlePicture_(info && info.picture);
  if (!info || info.aud !== clientId) return { error: 'unauthorized' };
  if (!(info.email_verified === true || info.email_verified === 'true')) return { error: 'unauthorized' };
  if (!(exp > nowSec)) return { error: 'unauthorized' };
  if (TOKEN_ISSUERS.indexOf(String(info.iss)) < 0) return { error: 'unauthorized' };
  if (!email) return { error: 'unauthorized' };
  if (!domainAllowed_(email, info.hd)) return { error: 'unauthorized' };
  if (cache && key) {
    var ttl = Math.min(21600, exp - nowSec);
    try { if (ttl > 0) cache.put(key, JSON.stringify({ email: email, name: name, picture: picture }), ttl); } catch (putErr) { /* quota: ignore */ }
  }
  return { email: email, name: name, picture: picture };
}

// A Google profile photo URL (https on googleusercontent.com), or ''.
function googlePicture_(u) {
  u = String(u || '').trim();
  return /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\/[^\s"'<>]{1,400}$/i.test(u) ? u : '';
}

// Published test settings (bundled tests are not in the sheet -> null).
function publishedTest_(code) {
  return readTest_(code);
}

function testIsSingleSubmission_(code) {
  var t = publishedTest_(code);
  return !!(t && t.singleSubmission === true);
}

// Counted (non-Extra) rows for one student + test, oldest first. One getValues() pass per column block.
// -> [{ row, submission_id, submitted_at, status, released_at, retake_allowed_at }]
var EMAIL_CODE_INDEX_ = 'rowidx:Submissions:email|code';
function emailCodeKey_(email, code) { return String(email).trim().toLowerCase() + '|' + normalizeCode_(code); }
// Cached map 'email|code' -> [sheet rows]. Rebuilt from the email and code columns only.
function rebuildEmailCodeIndex_(sheet) {
  var last = sheet.getLastRow();
  var map = {};
  if (last >= 2) {
    var ids = sheet.getRange(2, 2, last - 1, 1).getValues();
    var ec = sheet.getRange(2, 4, last - 1, 2).getValues();
    for (var i = 0; i < ec.length; i++) {
      if (ids[i][0] === '' || ids[i][0] === null) continue;
      var k = emailCodeKey_(ec[i][0], ec[i][1]);
      (map[k] = map[k] || []).push(i + 2);
    }
  }
  rowIndexStore_(EMAIL_CODE_INDEX_, map);
  return map;
}
function readSubmissionRow_(sheet, row) {
  var v = sheet.getRange(row, 1, 1, COL.RETAKE).getValues()[0];
  return { v: v, ok: v[1] !== '' && v[1] !== null };
}
function findRowsByEmailCode_(sheet, email, code) {
  var e = String(email || '').trim().toLowerCase();
  var c = normalizeCode_(code);
  var out = [];
  if (!e || !c || sheet.getLastRow() < 2) return out;
  var key = emailCodeKey_(e, c);
  var map = rowIndexLoad_(EMAIL_CODE_INDEX_);
  var rows = map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
  var read = null;
  if (rows) {
    // Trust the cached rows only while every one still holds this student and test.
    read = rows.map(function (r) { return { row: r, d: readSubmissionRow_(sheet, r) }; });
    var good = read.every(function (x) { return x.d.ok && emailCodeKey_(x.d.v[3], x.d.v[4]) === key; });
    if (!good) rows = null;
  }
  if (!rows) {
    map = rebuildEmailCodeIndex_(sheet);
    rows = Object.prototype.hasOwnProperty.call(map, key) ? map[key] : [];
    read = rows.map(function (r) { return { row: r, d: readSubmissionRow_(sheet, r) }; });
  }
  read.forEach(function (x) {
    var v = x.d.v;
    var status = String(v[COL.STATUS - 1] || '');
    if (status === STATUS_EXTRA) return;
    out.push({
      row: x.row,
      submission_id: String(v[1]),
      submitted_at: iso_(v[0]),
      status: status,
      released_at: iso_(v[COL.RELEASED_AT - 1]),
      retake_allowed_at: iso_(v[COL.RETAKE - 1])
    });
  });
  return out;
}
// Adds a freshly appended Submissions row to the email|code index.
function emailCodeIndexAdd_(email, code, row) {
  var map = rowIndexLoad_(EMAIL_CODE_INDEX_);
  if (!map) return;
  var k = emailCodeKey_(email, code);
  (map[k] = map[k] || []).push(row);
  rowIndexStore_(EMAIL_CODE_INDEX_, map);
}

function stripAnswers_(responses) {
  var list = Array.isArray(responses) ? responses : [];
  return list.map(function (r) {
    var c = {};
    for (var k in r) if (Object.prototype.hasOwnProperty.call(r, k) && k !== 'correctAnswer' && k !== 'correctAnswerText') c[k] = r[k];
    return c;
  });
}

// Student-facing. body: { testCode, idToken } (or studentEmail under ALLOW_UNVERIFIED_EMAIL).
// -> { result, submitted, blocking, attempts, latest, others, feedback? } — feedback only for a released row;
// the teacher note is never returned.
function getStudentStatus_(body) {
  var who = verifyStudent_(body);
  if (who.error) return { result: 'error', error: who.error };
  var code = normalizeCode_(body && body.testCode);
  if (!code) return { result: 'error', error: 'missing_test_code' };
  var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  var rows = findRowsByEmailCode_(sheet, who.email, code);
  rows.sort(function (a, b) { return String(a.submitted_at) < String(b.submitted_at) ? -1 : String(a.submitted_at) > String(b.submitted_at) ? 1 : a.row - b.row; });
  var blocking = false;
  for (var i = 0; i < rows.length; i++) if (!rows[i].retake_allowed_at) blocking = true;
  var summary = function (r) {
    return { submission_id: r.submission_id, submitted_at: r.submitted_at, status: r.status, released: !!r.released_at, retake_allowed: !!r.retake_allowed_at };
  };
  var out = { result: 'success', email: who.email, submitted: rows.length > 0, blocking: blocking, attempts: rows.length, latest: rows.length ? summary(rows[rows.length - 1]) : null, others: [] };
  // v4 S11/S12: accommodations, window (incl. this student's extension) and roster for the client to act on.
  var acc = accommodationFor_(who.email, code);
  var ptest = publishedTest_(code);
  out.accommodations = acc;
  if (ptest) {
    out.window = windowState_(ptest, acc, new Date());
    out.roster = { required: ptest.rosterOnly === true, ok: rosterOk_(ptest, who.email).ok };
    if (acc && acc.extraAttempts > 0 && blocking) {
      var counted = 0;
      for (var ca = 0; ca < rows.length; ca++) if (!rows[ca].retake_allowed_at) counted++;
      if (counted <= acc.extraAttempts) { out.blocking = false; out.extraAttemptsLeft = acc.extraAttempts - counted + 1; }
    }
  }
  var releasedRow = null;
  for (var j = rows.length - 1; j >= 0; j--) if (rows[j].released_at) { releasedRow = rows[j]; break; }
  for (var k = 0; k < rows.length; k++) if (!releasedRow || rows[k].row !== releasedRow.row) out.others.push(summary(rows[k]));
  if (releasedRow) {
    var v = sheet.getRange(releasedRow.row, 1, 1, SUBMISSION_HEADERS.length).getValues()[0];
    var test = publishedTest_(code);
    var responses = parseJson_(v[COL.RESPONSES - 1], []);
    if (test && test.showCorrectAnswers === false) responses = stripAnswers_(responses);
    var finalScore = v[COL.FINAL_SCORE - 1];
    var finalPct = v[COL.FINAL_PCT - 1];
    out.feedback = {
      submission_id: String(v[1]),
      test_code: String(v[4]),
      test_title: String(v[5]),
      student_name: String(v[2]),
      student_email: String(v[3]),
      submitted_at: iso_(v[0]),
      released_at: iso_(v[COL.RELEASED_AT - 1]),
      status: String(v[COL.STATUS - 1] || ''),
      score_achieved: num_(v[6]),
      final_score: finalScore === '' || finalScore === null ? num_(v[6]) : num_(finalScore),
      score_total: num_(v[7]),
      final_percentage: finalPct === '' || finalPct === null ? num_(v[8]) : num_(finalPct),
      duration_seconds: num_(v[9]),
      grades: parseJson_(v[COL.GRADES - 1], {}) || {},
      comments: parseJson_(v[COL.COMMENTS - 1], {}) || {},
      graded_by: String(v[COL.GRADED_BY - 1] || ''),
      responses: responses
    };
  }
  return out;
}

// Admin: set Released At on every Graded / Auto-graded, not-yet-released row of a test.
function releaseAll_(testCode) {
  var code = normalizeCode_(testCode);
  if (!code) return { result: 'error', error: 'missing_test_code' };
  return withLock_(function () {
    var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
    var last = sheet.getLastRow();
    if (last < 2) return { result: 'success', released: 0 };
    var codes = sheet.getRange(2, 5, last - 1, 1).getValues();
    var statuses = sheet.getRange(2, COL.STATUS, last - 1, 1).getValues();
    var relRange = sheet.getRange(2, COL.RELEASED_AT, last - 1, 1);
    var rel = relRange.getValues();
    var who = sheet.getRange(2, 4, last - 1, 3).getValues(); // email, code, title (v4 release emails)
    var now = new Date();
    var n = 0;
    var mail = [];
    for (var i = 0; i < rel.length; i++) {
      if (normalizeCode_(codes[i][0]) !== code) continue;
      var st = String(statuses[i][0] || '');
      if (st !== STATUS_GRADED && st !== STATUS_AUTO) continue;
      if (rel[i][0] !== '' && rel[i][0] !== null) continue;
      rel[i][0] = now;
      n++;
      mail.push({ email: normEmail_(who[i][0]), code: code, title: String(who[i][2] || '') });
    }
    if (n) relRange.setValues(rel);
    var emailed = n ? sendReleaseEmails_(mail) : 0;
    return { result: 'success', released: n, emailed: emailed, _emails: mail.map(function (m) { return m.email; }) };
  });
}

// Admin: body { submissionId, allow } -> sets / clears Retake Allowed At on that row.
function allowRetake_(body) {
  var id = body && body.submissionId ? String(body.submissionId) : '';
  if (!id) return { result: 'error', error: 'missing_submission_id' };
  var allow = body.allow !== false;
  return withLock_(function () {
    var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
    var row = findRow_(sheet, 2, id);
    if (!row) return { result: 'error', error: 'not_found' };
    var value = allow ? new Date() : '';
    sheet.getRange(row, COL.RETAKE).setValue(value);
    return { result: 'success', retake_allowed_at: iso_(value) };
  });
}


// ===========================================================================
// v4 S11–S13 (+ S15 leaderboard, S17 errors). New sheets are created on first use by getSheet_.
// ===========================================================================

var CLASSES_SHEET = 'Classes';
var CLASS_HEADERS = ['ID', 'Name', 'Period', 'Emails (JSON)', 'Updated By', 'Updated At', 'classroomCourseId', 'autoSyncClassroom'];
var BANK_SHEET = 'Bank';
var BANK_HEADERS = ['ID', 'Question (JSON)', 'Tags (JSON)', 'Added By', 'Added At', 'Edited By', 'Edited At'];
var ACC_SHEET = 'Accommodations';
var ACC_HEADERS = ['Email', 'Test Code', 'Extra Time', 'Extra Attempts', 'Reduced Choices', 'Read Aloud', 'Extension Until', 'Notes', 'Updated By', 'Updated At'];
var SETTINGS_SHEET = 'Settings';
var SETTINGS_HEADERS = ['Key', 'Value'];
var LIVE_SHEET = 'Live';
var LIVE_HEADERS = ['Test Code', 'Email', 'Name', 'Answered', 'Total', 'Time Left (s)', 'Started', 'Last Ping', 'Submitted'];
var BOARD_SHEET = 'Leaderboard';
var BOARD_HEADERS = ['Test Code', 'Game', 'Email', 'Name', 'Score', 'Updated', 'Hidden'];
var ERRORS_SHEET = 'Errors';
var ERROR_HEADERS = ['Time', 'Page', 'Message', 'Detail', 'Browser'];
var BOARD_MAX_SCORE = 100000;
var BOARD_TOP = 10;
var ERRORS_PER_SENDER_HOUR = 20;
var ERRORS_GLOBAL_HOUR = 500;
var ID_SAFE_RE = /^[A-Za-z0-9_-]{1,64}$/;

function actorOf_(auth) { return auth && auth.via === 'google' ? auth.email : 'ADMIN_KEY'; }
function normEmail_(e) { return String(e == null ? '' : e).trim().toLowerCase(); }
function newId_(prefix) { return prefix + '-' + new Date().getTime().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36); }
function sheetRows_(name, headers) {
  var sheet = getSheet_(name, headers);
  var last = sheet.getLastRow();
  return { sheet: sheet, values: last < 2 ? [] : sheet.getRange(2, 1, last - 1, headers.length).getValues() };
}
function cleanEmails_(list) {
  var out = [];
  var seen = {};
  (Array.isArray(list) ? list : String(list || '').split(/[\s,;]+/)).forEach(function (e) {
    var v = normEmail_(e);
    if (v && EMAIL_RE.test(v) && !seen[v]) { seen[v] = true; out.push(v); }
  });
  return out;
}

// ---------- drawn questions (pools) ----------
function drawnOf_(d) {
  var inst = d.instance;
  if (typeof d.instance_json === 'string' && d.instance_json) inst = parseJson_(d.instance_json, null);
  var drawn = inst && typeof inst === 'object' && Array.isArray(inst.drawn) ? inst.drawn : [];
  return drawn.length ? JSON.stringify(drawn.map(String)).slice(0, 5000) : '';
}

// ---------- classes / rosters (S11) ----------
function listClasses_() {
  return { result: 'success', classes: classesCached_() };
}
function classesCached_() {
  return cached_('classes:list', CACHE_TTL, function () {
    var r = sheetRows_(CLASSES_SHEET, CLASS_HEADERS);
    return r.values.filter(function (v) { return String(v[0]); }).map(function (v) {
      return { id: String(v[0]), name: String(v[1]), period: String(v[2]), emails: parseJson_(v[3], []) || [], updated_by: String(v[4]), updated_at: iso_(v[5]),
        classroomCourseId: String(v[6] || ''), autoSyncClassroom: boolCell_(v[7]) };
    });
  });
}
// One class roster (lower-cased emails), cached per class. Unknown class -> [].
function rosterOf_(id) {
  return cached_('roster:' + id, CACHE_TTL, function () {
    var hit = classesCached_().filter(function (c) { return c.id === id; })[0];
    return hit ? hit.emails : [];
  });
}
function saveClass_(body, auth) {
  var c = body.cls && typeof body.cls === 'object' ? body.cls : body;
  var name = String(c.name || '').trim().slice(0, 120);
  if (!name) return { result: 'error', error: 'missing_name' };
  var id = c.id ? String(c.id) : newId_('class');
  if (!ID_SAFE_RE.test(id)) return { result: 'error', error: 'invalid_id' };
  var emails = cleanEmails_(c.emails);
  var json = JSON.stringify(emails);
  if (json.length > MAX_CELL_CHARS) return { result: 'error', error: 'class_too_large' };
  return withLock_(function () {
    var sheet = getSheet_(CLASSES_SHEET, CLASS_HEADERS);
    var row = findRow_(sheet, 1, id);
    var vals = [id, text_(name), text_(String(c.period || '').slice(0, 40)), json, text_(actorOf_(auth)), new Date()];
    if (row) sheet.getRange(row, 1, 1, vals.length).setValues([vals]); else { sheet.appendRow(vals); row = sheet.getLastRow(); }
    if (c.autoSyncClassroom !== undefined) sheet.getRange(row, CLASS_HEADERS.indexOf('autoSyncClassroom') + 1).setValue(c.autoSyncClassroom === true);
    var cls = { id: id, name: name, period: String(c.period || ''), emails: emails };
    return { result: 'success', cls: cls, row: cls };
  });
}
function deleteClass_(body) {
  var id = String(body.id || '');
  return withLock_(function () {
    var sheet = getSheet_(CLASSES_SHEET, CLASS_HEADERS);
    var row = findRow_(sheet, 1, id);
    if (!row) return { result: 'error', error: 'not_found' };
    sheet.deleteRow(row);
    return { result: 'success' };
  });
}
// -> { ok, classId } ; a test without rosterOnly is open to everyone (classId = first matching class, if any).
function rosterOk_(test, email) {
  var ids = Array.isArray(test && test.classes) ? test.classes.map(String) : [];
  var e = normEmail_(email);
  if (!ids.length) return { ok: test.rosterOnly !== true, classId: '' };
  for (var i = 0; i < ids.length; i++) if (rosterOf_(ids[i]).indexOf(e) >= 0) return { ok: true, classId: ids[i] };
  return { ok: test.rosterOnly !== true, classId: '' };
}

// ---------- question bank (S11), shared by all admins ----------
function listBank_() {
  var r = sheetRows_(BANK_SHEET, BANK_HEADERS);
  return { result: 'success', items: r.values.filter(function (v) { return String(v[0]); }).map(function (v) {
    return { id: String(v[0]), question: parseJson_(v[1], null), tags: parseJson_(v[2], {}) || {}, added_by: String(v[3]), added_at: iso_(v[4]), edited_by: String(v[5]), edited_at: iso_(v[6]) };
  }) };
}
function saveBankItem_(body, auth) {
  var it = body.item && typeof body.item === 'object' ? body.item : {};
  if (!it.question || typeof it.question !== 'object' || !it.question.type) return { result: 'error', error: 'missing_question' };
  var qJson = JSON.stringify(it.question);
  var tJson = JSON.stringify(it.tags && typeof it.tags === 'object' ? it.tags : {});
  if (qJson.length > MAX_CELL_CHARS || tJson.length > 5000) return { result: 'error', error: 'item_too_large' };
  var id = it.id ? String(it.id) : newId_('bank');
  if (!ID_SAFE_RE.test(id)) return { result: 'error', error: 'invalid_id' };
  return withLock_(function () {
    var sheet = getSheet_(BANK_SHEET, BANK_HEADERS);
    var row = findRow_(sheet, 1, id);
    var who = text_(actorOf_(auth));
    if (row) {
      var cur = sheet.getRange(row, 1, 1, BANK_HEADERS.length).getValues()[0];
      sheet.getRange(row, 1, 1, BANK_HEADERS.length).setValues([[id, qJson, tJson, cur[3], cur[4], who, new Date()]]);
    } else sheet.appendRow([id, qJson, tJson, who, new Date(), '', '']);
    return { result: 'success', id: id };
  });
}
function deleteBankItem_(body) {
  var id = String(body.id || '');
  return withLock_(function () {
    var sheet = getSheet_(BANK_SHEET, BANK_HEADERS);
    var row = findRow_(sheet, 1, id);
    if (!row) return { result: 'error', error: 'not_found' };
    sheet.deleteRow(row);
    return { result: 'success' };
  });
}

// ---------- accommodations + extensions (S12) ----------
function accRow_(v) {
  return {
    email: normEmail_(v[0]), testCode: normalizeCode_(v[1]) || '*', extraTime: num_(v[2], 1) || 1, extraAttempts: Math.max(0, Math.floor(num_(v[3], 0))),
    reducedChoices: v[4] === true || v[4] === 'true', readAloud: v[5] === true || v[5] === 'true', extensionUntil: iso_(v[6]), notes: String(v[7] || ''),
    updated_by: String(v[8] || ''), updated_at: iso_(v[9])
  };
}
function getAccommodations_(body) {
  var r = sheetRows_(ACC_SHEET, ACC_HEADERS);
  var code = body && body.testCode ? normalizeCode_(body.testCode) : '';
  var list = r.values.filter(function (v) { return String(v[0]); }).map(accRow_);
  if (code) list = list.filter(function (a) { return a.testCode === '*' || a.testCode === code; });
  return { result: 'success', accommodations: list };
}
// All accommodations, read once per request.
function accommodationsAll_() { return REQ_.acc || (REQ_.acc = getAccommodations_({}).accommodations); }
// Merged accommodation for a student on a test: test-specific values win over the '*' (all tests) row.
function accommodationFor_(email, code) {
  var e = normEmail_(email);
  if (!e) return null;
  var list = accommodationsAll_().filter(function (a) { return a.email === e && (a.testCode === '*' || a.testCode === normalizeCode_(code)); });
  if (!list.length) return null;
  list.sort(function (a, b) { return a.testCode === '*' ? -1 : b.testCode === '*' ? 1 : 0; });
  var out = { extraTime: 1, extraAttempts: 0, reducedChoices: false, readAloud: false, extensionUntil: '', notes: '' };
  list.forEach(function (a) {
    if (a.extraTime && a.extraTime !== 1) out.extraTime = a.extraTime;
    if (a.extraAttempts) out.extraAttempts = a.extraAttempts;
    if (a.reducedChoices) out.reducedChoices = true;
    if (a.readAloud) out.readAloud = true;
    if (a.extensionUntil) out.extensionUntil = a.extensionUntil;
    if (a.notes) out.notes = a.notes;
  });
  return out;
}
function saveAccommodation_(body, auth) {
  var email = normEmail_(body.email);
  if (!EMAIL_RE.test(email)) return { result: 'error', error: 'invalid_email' };
  var code = body.testCode ? normalizeCode_(body.testCode) : '*';
  return withLock_(function () {
    var sheet = getSheet_(ACC_SHEET, ACC_HEADERS);
    var last = sheet.getLastRow();
    var vals = last < 2 ? [] : sheet.getRange(2, 1, last - 1, ACC_HEADERS.length).getValues();
    var row = 0;
    for (var i = 0; i < vals.length; i++) if (normEmail_(vals[i][0]) === email && (normalizeCode_(vals[i][1]) || '*') === code) { row = i + 2; break; }
    var cur = row ? accRow_(vals[row - 2]) : { extraTime: 1, extraAttempts: 0, reducedChoices: false, readAloud: false, extensionUntil: '', notes: '' };
    var pick = function (k, d) { return body[k] === undefined ? (body.merge ? cur[k] : d) : body[k]; };
    var extraTime = Math.min(4, Math.max(1, num_(pick('extraTime', 1), 1)));
    var until = pick('extensionUntil', '');
    var untilDate = until ? new Date(until) : '';
    if (untilDate && isNaN(untilDate.getTime())) return { result: 'error', error: 'invalid_date' };
    var rowVals = [email, text_(code), extraTime, Math.max(0, Math.floor(num_(pick('extraAttempts', 0), 0))), pick('reducedChoices', false) === true,
      pick('readAloud', false) === true, untilDate, text_(String(pick('notes', '') || '').slice(0, 500)), text_(actorOf_(auth)), new Date()];
    if (row) sheet.getRange(row, 1, 1, rowVals.length).setValues([rowVals]); else sheet.appendRow(rowVals);
    REQ_.acc = null;
    return { result: 'success', accommodation: accRow_(rowVals) };
  });
}
function deleteAccommodation_(body) {
  var email = normEmail_(body.email);
  var code = body.testCode ? normalizeCode_(body.testCode) : '*';
  return withLock_(function () {
    var sheet = getSheet_(ACC_SHEET, ACC_HEADERS);
    var last = sheet.getLastRow();
    var vals = last < 2 ? [] : sheet.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < vals.length; i++) if (normEmail_(vals[i][0]) === email && (normalizeCode_(vals[i][1]) || '*') === code) { sheet.deleteRow(i + 2); REQ_.acc = null; return { result: 'success' }; }
    return { result: 'error', error: 'not_found' };
  });
}

// ---------- open / close window + late work (S12) ----------
// -> { state: 'open'|'before'|'late'|'closed', opensAt, closesAt, lateUntil, extensionUntil, penalty }
function windowState_(test, acc, now) {
  var t = now instanceof Date ? now.getTime() : Date.now();
  var d = function (v) { var x = v ? new Date(v) : null; return x && !isNaN(x.getTime()) ? x.getTime() : null; };
  var opens = d(test && test.opensAt);
  var closes = d(test && test.closesAt);
  var late = test && test.late && typeof test.late === 'object' ? test.late : null;
  var lateUntil = late ? d(late.until) : null;
  var ext = acc ? d(acc.extensionUntil) : null;
  var out = { state: 'open', opensAt: test && test.opensAt || '', closesAt: test && test.closesAt || '', lateUntil: late && late.until || '', extensionUntil: acc && acc.extensionUntil || '', penalty: late && late.penalty || null };
  if (opens !== null && t < opens) { out.state = 'before'; return out; }
  if (closes === null || t <= closes) return out;
  if (ext !== null && t <= ext) return out; // extension: on time
  if (lateUntil !== null && t <= lateUntil) { out.state = 'late'; return out; }
  out.state = 'closed';
  return out;
}
// Late penalty on a percentage: { type: 'percentPerDay'|'flat', value }.
function latePenalty_(penalty, closesAt, now) {
  if (!penalty || !closesAt) return 0;
  var v = Math.max(0, num_(penalty.value, 0));
  if (penalty.type === 'flat') return Math.min(100, v);
  var days = Math.ceil(Math.max(0, now.getTime() - new Date(closesAt).getTime()) / 86400000);
  return Math.min(100, v * days);
}
// Gate for a submission: { status?, late?, penalized?, score?, percentage?, classId? }.
function submissionGate_(s, body) {
  var test = publishedTest_(s.test_code);
  if (!test) return {};
  var email = normEmail_(s.student_email);
  var out = {};
  var r = rosterOk_(test, email);
  out.classId = r.classId;
  if (!r.ok) { out.status = STATUS_NOT_ROSTER; return out; }
  var now = new Date();
  var acc = accommodationFor_(email, s.test_code);
  var w = windowState_(test, acc, now);
  if (w.state === 'before' || w.state === 'closed') { out.status = STATUS_CLOSED; return out; }
  var asg = assignmentGate_(email, s.test_code, acc, now);
  if (asg) {
    out.assignmentId = asg.id; out.dueAt = asg.dueAt;
    if (asg.pastDue) { if (asg.lateAllowed) out.late = true; else { out.status = STATUS_CLOSED; return out; } }
  }
  if (w.state === 'late') {
    out.late = true;
    var pen = latePenalty_(w.penalty, test.closesAt, now);
    if (pen > 0) {
      out.penalized = true;
      out.score = round2_(s.score_achieved * (1 - pen / 100));
      out.percentage = round2_(num_(s.percentage) * (1 - pen / 100));
    }
  }
  return out;
}
// POST getTest with a verified token: applies the student's extension (and refuses roster-only tests for others).
function getTestFor_(body) {
  var c = normalizeCode_(body && body.code);
  if (!c) return { result: 'error', error: 'not_found' };
  var test = publishedTest_(c);
  if (!test) return { result: 'error', error: 'not_found' };
  var who = verifyStudent_(body);
  var acc = who.email ? accommodationFor_(who.email, c) : null;
  var w = windowState_(test, acc, new Date());
  if (w.state === 'before') return { result: 'error', error: 'not_open', opensAt: test.opensAt, title: test.title || '' };
  if (w.state === 'closed') return { result: 'error', error: 'closed', closesAt: test.closesAt, title: test.title || '' };
  if (test.rosterOnly === true && (!who.email || !rosterOk_(test, who.email).ok)) return { result: 'error', error: 'not_on_roster', title: test.title || '' };
  return { result: 'success', test: test, window: w, accommodations: acc, tagIndex: tagIndexFor_(test) };
}

// ---------- regrade (S12): the admin client re-grades stored answers with the fixed key and sends the new responses ----------
function applyRegrade_(body) {
  var code = normalizeCode_(body.testCode);
  var updates = Array.isArray(body.updates) ? body.updates : [];
  if (!code || !updates.length) return { result: 'error', error: 'nothing_to_regrade' };
  return withLock_(function () {
    var sheet = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
    var changed = 0;
    updates.forEach(function (u) {
      var row = findRow_(sheet, 2, String(u.submissionId || ''));
      if (!row) return;
      var v = sheet.getRange(row, 1, 1, SUBMISSION_HEADERS.length).getValues()[0];
      if (normalizeCode_(v[4]) !== code) return;
      var responses = Array.isArray(u.responses) ? u.responses : null;
      if (!responses) return;
      var json = JSON.stringify(responses);
      if (json.length > MAX_CELL_CHARS) return;
      var grades = parseJson_(v[COL.GRADES - 1], {}) || {};
      var final = applyGrades_(responses, grades); // teacher overrides are kept
      sheet.getRange(row, 7, 1, 3).setValues([[num_(u.scoreAchieved), num_(u.scoreTotal), num_(u.percentage)]]);
      sheet.getRange(row, COL.RESPONSES, 1, 1).setValues([[json]]);
      var status = String(v[COL.STATUS - 1] || '');
      if (status === STATUS_AUTO || status === STATUS_GRADED) sheet.getRange(row, COL.FINAL_SCORE, 1, 2).setValues([[final.score, final.percentage]]);
      changed++;
    });
    return { result: 'success', regraded: changed };
  });
}

// ---------- settings (error reports, release emails) ----------
var RETENTION_DEFAULTS_ = { retainLiveDays: 1, retainLogDays: 180, retainErrorsDays: 180, archiveStreamDays: 300 };
// A whole number from 1 to 3650, or null.
function retentionValue_(v) {
  var n = typeof v === 'number' ? v : (typeof v === 'string' && /^\d+$/.test(v.trim()) ? parseInt(v, 10) : NaN);
  return isFinite(n) && n === Math.floor(n) && n >= 1 && n <= 3650 ? n : null;
}
function readSettings_() {
  return cached_('settings', CACHE_TTL, function () {
    var r = sheetRows_(SETTINGS_SHEET, SETTINGS_HEADERS);
    var out = { errorReports: false, releaseEmails: false };
    for (var d in RETENTION_DEFAULTS_) out[d] = RETENTION_DEFAULTS_[d];
    r.values.forEach(function (v) {
      var k = String(v[0]);
      if (k === 'errorReports' || k === 'releaseEmails') out[k] = v[1] === true || v[1] === 'true';
      else if (RETENTION_DEFAULTS_.hasOwnProperty(k) && retentionValue_(v[1]) !== null) out[k] = retentionValue_(v[1]);
    });
    return out;
  });
}
function saveSettings_(body) {
  var incoming = body.settings && typeof body.settings === 'object' ? body.settings : {};
  return withLock_(function () {
    var sheet = getSheet_(SETTINGS_SHEET, SETTINGS_HEADERS);
    ['errorReports', 'releaseEmails'].concat(Object.keys(RETENTION_DEFAULTS_)).forEach(function (k) {
      if (incoming[k] === undefined) return;
      var isRetention = RETENTION_DEFAULTS_.hasOwnProperty(k);
      if (isRetention && retentionValue_(incoming[k]) === null) return;
      var row = findRow_(sheet, 1, k);
      var vals = [k, isRetention ? retentionValue_(incoming[k]) : incoming[k] === true];
      if (row) sheet.getRange(row, 1, 1, 2).setValues([vals]); else sheet.appendRow(vals);
    });
    bust_('settings');
    var fresh = readSettings_();
    return { result: 'success', settings: fresh, row: fresh };
  });
}
// Optional release email (Settings > releaseEmails). Needs the MailApp permission; no score in the email.
function sendReleaseEmails_(rows) {
  try {
    if (!readSettings_().releaseEmails || typeof MailApp === 'undefined') return 0;
    var site = PropertiesService.getScriptProperties().getProperty('SITE_URL') || '';
    var sent = 0;
    rows.forEach(function (r) {
      if (!r.email || !EMAIL_RE.test(r.email)) return;
      if (MailApp.getRemainingDailyQuota && MailApp.getRemainingDailyQuota() < 1) return;
      MailApp.sendEmail(r.email, 'Your grade for ' + (r.title || r.code) + ' is ready',
        'Your teacher has released your grade for ' + (r.title || r.code) + '.\n\n' + (site ? 'See it here: ' + site + '?code=' + encodeURIComponent(r.code) + '\n' : '') + '\n— ChemistryWorks');
      sent++;
    });
    return sent;
  } catch (err) { return 0; }
}

// ---------- live monitor (S13): one row per student per test, overwritten in place ----------
function progressPing_(body) {
  var who = verifyStudent_(body);
  if (who.error) return { result: 'error', error: who.error };
  var code = normalizeCode_(body.testCode);
  if (!code) return { result: 'error', error: 'missing_test_code' };
  return (function () {
    var sheet = getSheet_(LIVE_SHEET, LIVE_HEADERS);
    var last = sheet.getLastRow();
    var vals = last < 2 ? [] : sheet.getRange(2, 1, last - 1, 2).getValues();
    var row = 0;
    for (var i = 0; i < vals.length; i++) if (normalizeCode_(vals[i][0]) === code && normEmail_(vals[i][1]) === who.email) { row = i + 2; break; }
    var now = new Date();
    var started = row ? sheet.getRange(row, 7).getValue() : now;
    var rowVals = [text_(code), who.email, text_(String(body.name || '').slice(0, 120)), Math.max(0, Math.floor(num_(body.answered, 0))), Math.max(0, Math.floor(num_(body.total, 0))),
      body.timeLeft === null || body.timeLeft === undefined ? '' : Math.max(0, Math.floor(num_(body.timeLeft, 0))), started || now, now, body.submitted === true];
    if (row) sheet.getRange(row, 1, 1, rowVals.length).setValues([rowVals]); else sheet.appendRow(rowVals);
    return { result: 'success' };
  })();
}
function getLive_(body) {
  var code = normalizeCode_(body.testCode);
  var r = sheetRows_(LIVE_SHEET, LIVE_HEADERS);
  var now = new Date().getTime();
  return { result: 'success', now: new Date().toISOString(), students: r.values.filter(function (v) { return !code || normalizeCode_(v[0]) === code; }).map(function (v) {
    var lastPing = v[7] instanceof Date ? v[7].getTime() : new Date(v[7]).getTime();
    return { testCode: String(v[0]), email: String(v[1]), name: String(v[2]), answered: num_(v[3], 0), total: num_(v[4], 0), timeLeft: v[5] === '' ? null : num_(v[5], 0),
      startedAt: iso_(v[6]), lastPing: iso_(v[7]), submitted: v[8] === true || v[8] === 'true', idle: !isNaN(lastPing) && now - lastPing > 180000 };
  }) };
}

// ---------- class leaderboard (S15): only for tests with gameMode and gameOptions.leaderboard ----------
function boardAllowed_(code) {
  var test = publishedTest_(code);
  return !!(test && test.gameMode === true && test.gameOptions && test.gameOptions.leaderboard === true);
}
// Highest score a mode can reach for a test: min(100000, perQuestion * questions + flat). Higher scores are clamped.
// `perQuestion` is a number or 'points' (100 x the test's highest question points + 50). Unknown modes get the lowest per-question rate.
var GAME_CAPS_ = {
  classic: [1500, 0], lightning: [150, 0], survival: ['points', 0], boss: ['points', 1000],
  tower: [100, 0], matchup: [100, 0], mistakes: [100, 0], bingo: [100, 2500], quizshow: [500, 0], race: [150, 0],
  study: [0, 0], flashcards: [0, 0]
};
function gameScoreCap_(test, mode) {
  var questions = test && Array.isArray(test.questions) ? test.questions : [];
  var maxPoints = 1;
  for (var i = 0; i < questions.length; i++) maxPoints = Math.max(maxPoints, num_(questions[i] && questions[i].points, 1));
  var rule = Object.prototype.hasOwnProperty.call(GAME_CAPS_, mode) ? GAME_CAPS_[mode] : [100, 0];
  var per = rule[0] === 'points' ? 100 * maxPoints + 50 : rule[0];
  return Math.min(BOARD_MAX_SCORE, per * questions.length + rule[1]);
}
function submitGameScore_(body) {
  var who = verifyStudent_(body);
  if (who.error) return { result: 'error', error: who.error };
  var code = normalizeCode_(body.testCode);
  var game = String(body.gameId || body.game || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 40);
  if (!code || !game) return { result: 'error', error: 'missing_fields' };
  if (!boardAllowed_(code)) return { result: 'error', error: 'leaderboard_off' };
  var score = Math.max(0, Math.min(gameScoreCap_(publishedTest_(code), game), Math.floor(num_(body.score, 0))));
  var name = String(body.name || body.displayName || '').trim().slice(0, 60);
  return withLock_(function () {
    var sheet = getSheet_(BOARD_SHEET, BOARD_HEADERS);
    var last = sheet.getLastRow();
    var vals = last < 2 ? [] : sheet.getRange(2, 1, last - 1, BOARD_HEADERS.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (normalizeCode_(vals[i][0]) === code && String(vals[i][1]) === game && normEmail_(vals[i][2]) === who.email) {
        if (score > num_(vals[i][4], 0)) sheet.getRange(i + 2, 4, 1, 3).setValues([[text_(name), score, new Date()]]);
        else if (name && name !== String(vals[i][3])) sheet.getRange(i + 2, 4, 1, 1).setValues([[text_(name)]]);
        return { result: 'success', best: Math.max(score, num_(vals[i][4], 0)) };
      }
    }
    sheet.appendRow([code, game, who.email, text_(name), score, new Date(), false]);
    return { result: 'success', best: score };
  });
}
function getLeaderboard_(body) {
  var who = verifyStudent_(body);
  if (who.error) return { result: 'error', error: who.error };
  var code = normalizeCode_(body.testCode);
  var game = String(body.gameId || body.game || '');
  if (!boardAllowed_(code)) return { result: 'error', error: 'leaderboard_off' };
  var r = sheetRows_(BOARD_SHEET, BOARD_HEADERS);
  var rows = r.values.filter(function (v) { return normalizeCode_(v[0]) === code && String(v[1]) === game && !(v[6] === true || v[6] === 'true'); })
    .map(function (v) { return { email: normEmail_(v[2]), name: String(v[3]), score: num_(v[4], 0) }; })
    .sort(function (a, b) { return b.score - a.score; });
  var rank = 0;
  for (var i = 0; i < rows.length; i++) if (rows[i].email === who.email) { rank = i + 1; break; }
  var own = rank ? { rank: rank, score: rows[rank - 1].score } : null;
  return { result: 'success', top: rows.slice(0, BOARD_TOP).map(function (x, k) { return { rank: k + 1, name: x.name, score: x.score, me: x.email === who.email, you: x.email === who.email }; }),
    me: own, own: own, total: rows.length };
}
// Writes `kept` rows from `firstRow` in one call and drops the leftover rows below them in one call.
function compactRows_(sheet, firstRow, kept, width, last) {
  if (kept.length) sheet.getRange(firstRow, 1, kept.length, width).setValues(kept);
  var left = last - (firstRow + kept.length) + 1;
  if (left > 0) sheet.deleteRows(firstRow + kept.length, left);
}
function clearLeaderboard_(body) {
  var code = normalizeCode_(body.testCode);
  return withLock_(function () {
    var sheet = getSheet_(BOARD_SHEET, BOARD_HEADERS);
    var last = sheet.getLastRow();
    if (last < 2) return { result: 'success', removed: 0 };
    var vals = sheet.getRange(2, 1, last - 1, BOARD_HEADERS.length).getValues();
    var kept = vals.filter(function (v) { return !(normalizeCode_(v[0]) === code && (!body.gameId || String(v[1]) === String(body.gameId))); });
    var removed = vals.length - kept.length;
    if (removed) compactRows_(sheet, 2, kept, BOARD_HEADERS.length, last);
    return { result: 'success', removed: removed };
  });
}
function hideLeaderboardEntry_(body) {
  var code = normalizeCode_(body.testCode);
  var email = normEmail_(body.email);
  return withLock_(function () {
    var r = sheetRows_(BOARD_SHEET, BOARD_HEADERS);
    var n = 0;
    r.values.forEach(function (v, i) { if (normalizeCode_(v[0]) === code && normEmail_(v[2]) === email) { r.sheet.getRange(i + 2, 7, 1, 1).setValues([[body.hidden !== false]]); n++; } });
    return n ? { result: 'success', changed: n } : { result: 'error', error: 'not_found' };
  });
}

// ---------- error reports (S17): off unless Settings > errorReports; rate-limited; never stores answers ----------
// Who an error report counts against: the verified token's email, else the client-supplied ID; always hashed.
function errorSender_(body) {
  var raw = '';
  var token = body && body.idToken ? String(body.idToken) : '';
  var clientId = PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID');
  if (token && clientId) {
    var who = verifyIdToken_(token, clientId);
    if (who.email) raw = 'e:' + who.email;
  }
  if (!raw && body && body.clientId) raw = 'c:' + String(body.clientId).slice(0, 100);
  if (!raw) raw = 'anon';
  try { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw)).slice(0, 32); } catch (e) { return raw.replace(/[^A-Za-z0-9:@._-]/g, '').slice(0, 60); }
}
function reportError_(body) {
  if (!readSettings_().errorReports) return { result: 'error', error: 'error_reports_off' };
  var hour = Math.floor(new Date().getTime() / 3600000);
  var senderKey = 'errors:s:' + errorSender_(body) + ':' + hour;
  var globalKey = 'errors:g:' + hour;
  var senderN = cacheCount_(senderKey);
  var globalN = cacheCount_(globalKey);
  if (senderN >= ERRORS_PER_SENDER_HOUR || globalN >= ERRORS_GLOBAL_HOUR) return { result: 'error', error: 'rate_limited' };
  cacheBump_(senderKey, senderN);
  cacheBump_(globalKey, globalN);
  getSheet_(ERRORS_SHEET, ERROR_HEADERS).appendRow([new Date(), text_(String(body.page || '').slice(0, 200)), text_(String(body.message || '').slice(0, 500)),
    text_(String(body.detail || '').slice(0, 2000)), text_(String(body.browser || '').slice(0, 200))]);
  return { result: 'success' };
}
function getErrors_(body) {
  var r = sheetRows_(ERRORS_SHEET, ERROR_HEADERS);
  var limit = Math.min(500, Math.max(1, Math.floor(num_(body && body.limit, 100))));
  return { result: 'success', errors: r.values.slice(-limit).reverse().map(function (v) { return { time: iso_(v[0]), page: String(v[1]), message: String(v[2]), detail: String(v[3]), browser: String(v[4]) }; }) };
}


// ===========================================================================
// v5 B1: Students, Attempts, profile + sync, cache and batch base.
// ===========================================================================

var STUDENTS_SHEET = 'Students';
var STUDENT_HEADERS = ['email', 'name', 'picture', 'firstSeen', 'lastSeen', 'classIds', 'xp', 'level', 'streakDays', 'lastActiveDate', 'badgesJson', 'prefsJson', 'statsJson', 'updatedAt'];
var ATTEMPTS_SHEET = 'Attempts';
var ATTEMPT_HEADERS = ['email', 'code', 'mode', 'answeredCount', 'total', 'percentDone', 'updatedAt', 'answersJson'];
var XP_DAY_CAP = 600;
var PROFILE_WRITE_GAP_MS = 5000;
var ATTEMPT_ANSWERS_MAX = 40000;
var CACHE_TTL = 120;
var BATCH_MAX = 50;
var BATCH_ACTIONS_ = { publishTest: 1, deleteTest: 1, saveGrade: 1, releaseAll: 1, allowRetake: 1, saveClass: 1, deleteClass: 1,
  saveBankItem: 1, deleteBankItem: 1, saveAccommodation: 1, deleteAccommodation: 1, extendWindow: 1, applyRegrade: 1, saveSettings: 1,
  clearLeaderboard: 1, hideLeaderboardEntry: 1, saveAssignment: 1, deleteAssignment: 1, postStream: 1, deleteStreamPost: 1, remindMissing: 1 };
var PREF_KEYS = ['theme', 'accent', 'avatar', 'textSize', 'density', 'reduceMotion', 'dyslexia',
  'letterSpacing', 'lineSpacing', 'formulaScale', 'paperContrast', 'lineReader', 'focusMode', 'speechRate'];

// Reads only the named columns (header names) of a sheet: -> [{ name: value, ... }] (data rows, in order).
function readCols_(sheet, names) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var head = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0];
  var cols = names.map(function (n) { return head.indexOf(n) + 1; });
  var n = last - 1;
  var data = cols.map(function (c) { return c > 0 ? sheet.getRange(2, c, n, 1).getValues() : null; });
  var out = [];
  for (var i = 0; i < n; i++) {
    var o = {};
    for (var j = 0; j < names.length; j++) o[names[j]] = data[j] ? data[j][i][0] : '';
    out.push(o);
  }
  return out;
}

// CacheService.getScriptCache() read-through. Only JSON-safe, non-personal data.
function cached_(key, ttl, fn) {
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) { cache = null; }
  if (cache) {
    try {
      var hit = cache.get(key);
      if (hit) return JSON.parse(hit);
    } catch (e2) { /* miss */ }
  }
  var value = fn();
  if (cache) {
    try {
      var raw = JSON.stringify(value);
      if (raw !== undefined && raw.length < 90000) cache.put(key, raw, ttl || CACHE_TTL);
    } catch (e3) { /* too big or quota: skip */ }
  }
  return value;
}
function bust_() {
  var keys = Array.prototype.slice.call(arguments).filter(function (k) { return k; });
  if (!keys.length) return;
  try { CacheService.getScriptCache().removeAll(keys); } catch (e) { /* ignore */ }
}

// Insert or merge one row by key columns (header names). `row` is { header: value }; only given fields change.
// The row is found through the cached row index (one row read). `mutate(existing | null)` may return more fields to merge,
// computed from the stored row. -> { row: sheetRowNumber, created: bool, values: { header: value } (the stored row) }
function upsertByKey_(sheet, keyCols, row, mutate) {
  return withLock_(function () {
    var head = headerOf_(sheet);
    var hit = indexedRow_(sheet, keyCols, keyCols.map(function (k) { return row[k]; }));
    var found = hit.row;
    var cur = found ? hit.vals.slice() : head.map(function () { return ''; });
    if (typeof mutate === 'function') {
      var existing = null;
      if (found) { existing = {}; for (var e = 0; e < head.length; e++) existing[head[e]] = hit.vals[e]; }
      var more = mutate(existing) || {};
      var merged = {};
      for (var mk in row) if (Object.prototype.hasOwnProperty.call(row, mk)) merged[mk] = row[mk];
      for (var nk in more) if (Object.prototype.hasOwnProperty.call(more, nk)) merged[nk] = more[nk];
      row = merged;
    }
    var safe = {};
    for (var rk in row) if (Object.prototype.hasOwnProperty.call(row, rk)) safe[rk] = typeof row[rk] === 'string' ? text_(row[rk]) : row[rk];
    row = safe;
    for (var h = 0; h < head.length; h++) if (Object.prototype.hasOwnProperty.call(row, head[h])) cur[h] = row[head[h]];
    var rowNo;
    if (found) {
      sheet.getRange(found, 1, 1, head.length).setValues([cur]);
      rowNo = found;
    } else {
      sheet.appendRow(cur);
      rowNo = sheet.getLastRow();
      indexedRowAdd_(sheet, keyCols, keyCols.map(function (k) { return row[k]; }), rowNo);
    }
    var stored = {};
    for (var s2 = 0; s2 < head.length; s2++) stored[head[s2]] = cur[s2];
    return { row: rowNo, created: !found, values: stored };
  });
}

// -> { email } | { error }. Only the verified token's email is ever used; any email field in the body is ignored.
function studentFromToken_(body) {
  var who = verifyStudent_(body);
  if (who.error || !who.email) return { error: who.error || 'unauthorized' };
  return { email: String(who.email).trim().toLowerCase(), name: who.name || '' };
}

function xpForLevel_(level) { return 25 * Math.max(0, Math.floor(level) - 1) * Math.max(1, Math.floor(level)); }
function levelForXp_(xp) { var l = 1; while (xpForLevel_(l + 1) <= xp) l++; return l; }
function today_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }

function studentRow_(email) {
  var sheet = getSheet_(STUDENTS_SHEET, STUDENT_HEADERS);
  var hit = indexedRow_(sheet, ['email'], [email]);
  if (!hit.row) return null;
  var v = hit.vals;
  var o = {};
  for (var i = 0; i < STUDENT_HEADERS.length; i++) o[STUDENT_HEADERS[i]] = v[i];
  return o;
}

function profileOf_(o) {
  var xp = Math.max(0, num_(o.xp, 0));
  var level = Math.max(1, Math.floor(num_(o.level, 1)));
  return {
    email: String(o.email), name: String(o.name || ''), picture: String(o.picture || ''), firstSeen: iso_(o.firstSeen), lastSeen: iso_(o.lastSeen),
    classIds: String(o.classIds || '').split(',').filter(function (c) { return c; }), xp: xp, level: Math.max(level, levelForXp_(xp)),
    streakDays: Math.max(0, Math.floor(num_(o.streakDays, 0))), lastActiveDate: dayOf_(o.lastActiveDate),
    badges: parseJson_(o.badgesJson, []) || [], prefs: parseJson_(o.prefsJson, {}) || {}, stats: parseJson_(o.statsJson, {}) || {}
  };
}

// Classes this email is on: [{ id, name, period }]. The class list is cached; membership is matched per call.
function classesOfEmail_(email) {
  var list = classesCached_();
  return list.filter(function (c) { return c.emails.indexOf(email) >= 0; }).map(function (c) { return { id: c.id, name: c.name, period: c.period }; });
}

// The fields a sign-in sets on a student row: lastSeen and classIds always, the starting values on first sight.
function studentBase_(existing, email, claims) {
  var now = new Date();
  var classes = classesOfEmail_(email).map(function (c) { return c.id; }).join(',');
  var patch = { email: email, lastSeen: now, classIds: classes };
  if (!existing) {
    patch.name = claims && claims.name ? String(claims.name).slice(0, 120) : '';
    patch.firstSeen = now; patch.xp = 0; patch.level = 1; patch.streakDays = 0; patch.lastActiveDate = '';
    patch.badgesJson = '[]'; patch.prefsJson = '{}'; patch.statsJson = '{}'; patch.updatedAt = now;
  } else if (!existing.name && claims && claims.name) patch.name = String(claims.name).slice(0, 120);
  return patch;
}
// Creates the row on first sight. Returns the stored row object.
function ensureStudent_(email, claims) {
  return upsertByKey_(getSheet_(STUDENTS_SHEET, STUDENT_HEADERS), ['email'], { email: email }, function (existing) {
    return studentBase_(existing, email, claims);
  }).values;
}

function attemptsOf_(email) {
  return readCols_(getSheet_(ATTEMPTS_SHEET, ATTEMPT_HEADERS), ['email', 'code', 'mode', 'answeredCount', 'total', 'percentDone', 'updatedAt'])
    .filter(function (r) { return normEmail_(r.email) === email; })
    .map(function (r) { return { code: String(r.code), mode: String(r.mode), answeredCount: num_(r.answeredCount), total: num_(r.total), percentDone: num_(r.percentDone), updatedAt: num_(r.updatedAt) }; });
}

// This student's submissions. Score fields only when released (student view); `all` adds scores for staff.
function submissionsOf_(email, all) {
  var rows = readCols_(getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS),
    ['Timestamp', 'Student Email', 'Test Code', 'Test Title', 'Score Achieved', 'Total Score', 'Percentage (%)', 'Status', 'Final Score', 'Final Percentage (%)', 'Released At']);
  var out = [];
  rows.forEach(function (r) {
    if (normEmail_(r['Student Email']) !== email) return;
    var st = String(r.Status || '');
    if (st === STATUS_EXTRA || st === STATUS_CLOSED || st === STATUS_NOT_ROSTER) return;
    var released = !!r['Released At'];
    var o = { testCode: normalizeCode_(r['Test Code']), title: String(r['Test Title'] || ''), submittedAt: iso_(r.Timestamp), status: st, released: released };
    if (released || all) {
      var fs = r['Final Score'], fp = r['Final Percentage (%)'];
      o.scoreAchieved = fs === '' || fs === null ? num_(r['Score Achieved']) : num_(fs);
      o.scoreTotal = num_(r['Total Score']);
      o.percentage = fp === '' || fp === null ? num_(r['Percentage (%)']) : num_(fp);
    }
    out.push(o);
  });
  return out;
}

// Published tests assigned to any of the student's classes: [{ testCode, title, opensAt, closesAt, status }].
function assignedTests_(email, classIds) {
  if (!classIds.length) return [];
  var rows = readCols_(getSheet_(TESTS_SHEET, TEST_HEADERS), ['Code', 'Title', 'Test JSON']);
  var out = [];
  var now = new Date();
  rows.forEach(function (r) {
    if (!String(r.Code)) return;
    var t = parseJson_(r['Test JSON'], null);
    if (!t || !Array.isArray(t.classes)) return;
    var hit = t.classes.some(function (c) { return classIds.indexOf(String(c)) >= 0; });
    if (!hit) return;
    var w = windowState_(t, accommodationFor_(email, r.Code), now);
    out.push({ testCode: normalizeCode_(r.Code), title: String(r.Title || t.title || ''), opensAt: w.opensAt, closesAt: w.closesAt, status: w.state });
  });
  return out;
}

function studentBundle_(email, row, admin) {
  var profile = profileOf_(row);
  var out = { result: 'success', profile: profile, results: submissionsOf_(email, admin), attempts: attemptsOf_(email), assigned: assignedTests_(email, profile.classIds) };
  if (!admin) {
    try { out.hub = buildHub_(email, new Date()); } catch (e) { out.hub = null; }
  }
  return out;
}

function getStudentProfile_(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var row = ensureStudent_(who.email, { name: who.name || (body && body.name) });
  return studentBundle_(who.email, row, false);
}

function saveStudentProfile_(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var incoming = body && body.prefs && typeof body.prefs === 'object' ? body.prefs : null;
  if (!incoming) return { result: 'error', error: 'invalid_request' };
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) { cache = null; }
  var gateKey = 'sp:' + who.email;
  if (cache) {
    try {
      var last = num_(cache.get(gateKey), 0);
      if (last && Date.now() - last < PROFILE_WRITE_GAP_MS) return { result: 'error', error: 'rate_limited' };
      cache.put(gateKey, String(Date.now()), 60);
    } catch (e2) { /* ignore */ }
  }
  var row = ensureStudent_(who.email, null);
  var prefs = parseJson_(row.prefsJson, {}) || {};
  PREF_KEYS.forEach(function (k) {
    if (Object.prototype.hasOwnProperty.call(incoming, k)) {
      var v = incoming[k];
      if (typeof v === 'string') prefs[k] = v.slice(0, 64);
      else if (typeof v === 'boolean' || typeof v === 'number') prefs[k] = v;
    }
  });
  var json = JSON.stringify(prefs);
  if (json.length > 4000) return { result: 'error', error: 'too_large' };
  var stored = upsertByKey_(getSheet_(STUDENTS_SHEET, STUDENT_HEADERS), ['email'], { email: who.email, prefsJson: json, updatedAt: new Date() }).values;
  return { result: 'success', profile: profileOf_(stored) };
}

// Badge ids a student can earn; kept equal to BADGES in js/lib/xp.js (a unit test compares the two).
var BADGE_IDS = ['first_round', 'ten_in_row', 'noble_gas_master', 'perfect_round', 'high_scorer', 'all_rounder', 'balance_pro',
  'boss_slayer', 'puzzle_solver', 'daily_3', 'daily_7', 'level_5'];

// 'yyyy-MM-dd' of a stored date cell (a Date or text), or ''.
function dayOf_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, scriptTz_(), 'yyyy-MM-dd');
  var m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v == null ? '' : v));
  return m ? m[1] : '';
}
function dayBefore_(ymd) {
  var p = ymd.split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) - 86400000).toISOString().slice(0, 10);
}
function syncProgress_(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var res = tryLockRun_(1500, function () { return syncProgressFor_(who.email, body); });
  if (res && res.busy === true) return { result: 'error', error: 'busy', retryAfter: 30 };
  return res;
}
// The work of syncProgress for an already verified email: at most one attempt row and one student row are read and written.
function syncProgressFor_(email, body) {
  var att = body && body.attempt && typeof body.attempt === 'object' ? body.attempt : null;
  var xpIn = body && body.xp && typeof body.xp === 'object' ? body.xp : null;
  var out = { result: 'success' };
  if (att) {
    var code = normalizeCode_(att.code);
    if (!code) return { result: 'error', error: 'invalid_request' };
    var total = Math.max(0, Math.floor(num_(att.total, 0)));
    var answered = Math.max(0, Math.floor(num_(att.answeredCount, 0)));
    if (total) answered = Math.min(total, answered);
    var row = { email: email, code: code, mode: text_(String(att.mode || '').slice(0, 32)), answeredCount: answered, total: total,
      percentDone: total ? Math.round(1000 * answered / total) / 10 : 0, updatedAt: Date.now() };
    if (att.answers !== undefined && att.answers !== null) {
      var aj = JSON.stringify(att.answers);
      if (aj.length < ATTEMPT_ANSWERS_MAX) row.answersJson = aj;
    }
    upsertByKey_(getSheet_(ATTEMPTS_SHEET, ATTEMPT_HEADERS), ['email', 'code'], row);
    out.attempt = { code: code, mode: row.mode, answeredCount: answered, total: total, percentDone: row.percentDone, updatedAt: row.updatedAt };
  }
  var stored = upsertByKey_(getSheet_(STUDENTS_SHEET, STUDENT_HEADERS), ['email'], { email: email }, function (existing) {
    var patch = studentBase_(existing, email, null);
    patch.updatedAt = new Date();
    if (!xpIn) return patch;
    var cur = existing || patch;
    var stats = parseJson_(cur.statsJson, {}) || {};
    var day = today_();
    var gained = stats.xpDay === day ? num_(stats.xpToday, 0) : 0;
    var delta = Math.min(Math.max(num_(xpIn.delta, 0), 0), Math.max(0, XP_DAY_CAP - gained));
    var xp = Math.max(0, num_(cur.xp, 0)) + delta;
    stats.xpDay = day;
    stats.xpToday = gained + delta;
    var badges = parseJson_(cur.badgesJson, []) || [];
    (Array.isArray(xpIn.badges) ? xpIn.badges : []).forEach(function (b) {
      b = String(b).slice(0, 64);
      if (BADGE_IDS.indexOf(b) >= 0 && badges.indexOf(b) < 0) badges.push(b);
    });
    patch.xp = xp;
    patch.level = Math.max(num_(cur.level, 1), levelForXp_(xp));
    patch.badgesJson = JSON.stringify(badges);
    patch.statsJson = JSON.stringify(stats);
    // The streak comes from the server's own activity dates; streakDays / lastActiveDate in the body are ignored.
    if (delta > 0) {
      var last = dayOf_(cur.lastActiveDate);
      if (last !== day) {
        patch.streakDays = last && last === dayBefore_(day) ? Math.max(0, Math.floor(num_(cur.streakDays, 0))) + 1 : 1;
        patch.lastActiveDate = day;
      }
    }
    return patch;
  }).values;
  out.profile = profileOf_(stored);
  return out;
}

// Admin. Like getStudentProfile for any email, without xp / level / badges (Decision 6), with all scores + accommodations.
function getStudentProfileAdmin_(body) {
  var email = normEmail_(body && body.email);
  if (!EMAIL_RE.test(email)) return { result: 'error', error: 'invalid_request' };
  var classes = classesOfEmail_(email);
  var row = studentRow_(email) || { email: email, classIds: classes.map(function (c) { return c.id; }).join(',') };
  var out = studentBundle_(email, row, true);
  delete out.profile.xp; delete out.profile.level; delete out.profile.badges;
  out.classes = classes;
  out.accommodations = getAccommodations_({}).accommodations.filter(function (a) { return a.email === email; });
  return out;
}

// { action: 'batch', requests: [{ action, ... }] } (`ops` accepted as an alias). One admin check (done by handleAdmin_);
// each request is dispatched and logged on its own; one error does not stop the rest.
function batch_(body, auth) {
  var reqs = body && (body.requests || body.ops);
  if (!Array.isArray(reqs)) return { result: 'error', error: 'invalid_request' };
  if (reqs.length > BATCH_MAX) return { result: 'error', error: 'too_large' };
  var results = reqs.map(function (r) {
    try {
      if (!r || typeof r !== 'object' || !BATCH_ACTIONS_[r.action]) return { result: 'error', error: 'unknown_action' };
      var sub = {};
      for (var k in r) if (Object.prototype.hasOwnProperty.call(r, k)) sub[k] = r[k];
      var res = dispatchAdmin_(sub, auth);
      if (res && res.result === 'success' && LOGGED_ACTIONS_[sub.action]) appendLog_(auth, sub.action, logTarget_(sub), logDetails_(sub, res));
      return res;
    } catch (err) {
      return { result: 'error', error: String(err) };
    }
  });
  return { result: 'success', results: results };
}


// ===========================================================================
// v5 B3: Class Hub (assignments, stream, status, derived notifications).
// ===========================================================================

var ASSIGNMENTS_SHEET = 'Assignments';
var ASSIGNMENT_HEADERS = ['id', 'classId', 'testCode', 'title', 'instructions', 'opensAt', 'dueAt', 'lateAllowed', 'required', 'modesJson', 'publishAt', 'createdBy', 'createdAt', 'classroomCourseWorkId'];
var STREAM_SHEET = 'Stream';
var STREAM_ARCHIVE_SHEET = 'Stream_archive';
var STREAM_HEADERS = ['id', 'classId', 'type', 'body', 'pinned', 'createdBy', 'createdAt'];
var STREAM_BODY_MAX = 2000;
var HUB_STREAM_MAX = 100;
var DUE_SOON_MS = 24 * 3600 * 1000;
var NOTIF_READ_MAX = 200;
var MISSING_STATUSES_ = { not_started: 1, in_progress: 1, missing: 1 };
var DONE_STATUSES_ = { turned_in: 1, late: 1, graded: 1, released: 1 };

function scriptTz_() { try { return Session.getScriptTimeZone(); } catch (e) { return 'UTC'; } }

// Milliseconds for a Date, a number or ISO-like text. Text with an offset (Z, +01:00) is exact; text without one is wall-clock
// time in the script time zone; a bare date means the end of that day. Invalid -> null.
function parseWhen_(v, tz) {
  if (v === undefined || v === null || v === '') return null;
  if (v instanceof Date) { var t = v.getTime(); return isNaN(t) ? null : t; }
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var str = String(v).trim();
  if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?\s*(Z|[+-]\d\d:?\d\d)$/i.test(str)) {
    var ms = Date.parse(str.replace(' ', 'T').replace(/\s+/g, ''));
    return isNaN(ms) ? null : ms;
  }
  var m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?$/.exec(str);
  if (!m) { var d = Date.parse(str); return isNaN(d) ? null : d; }
  var hasTime = m[4] !== undefined;
  var guess = Date.UTC(+m[1], +m[2] - 1, +m[3], hasTime ? +m[4] : 23, hasTime ? +m[5] : 59, hasTime ? +(m[6] || 0) : 59);
  var off = tzOffsetMs_(guess, tz);
  var ms2 = guess - off;
  var off2 = tzOffsetMs_(ms2, tz);
  return off2 === off ? ms2 : guess - off2;
}
function tzOffsetMs_(ms, tz) {
  try {
    var z = Utilities.formatDate(new Date(ms), tz || scriptTz_(), 'Z'); // +0200
    var m = /^([+-])(\d\d)(\d\d)$/.exec(z);
    if (!m) return 0;
    return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 60000;
  } catch (e) { return 0; }
}

// Student's due time: max(dueAt, accommodation.extensionUntil). null when the assignment has no due date.
function effectiveDue_(assignment, accommodation, tz) {
  var due = parseWhen_(assignment && assignment.dueAt, tz);
  var ext = accommodation ? parseWhen_(accommodation.extensionUntil, tz) : null;
  if (due === null) return null;
  return ext !== null && ext > due ? ext : due;
}

// Pure. submission: { submittedAt, status, released } | null; attempt: { percentDone, answeredCount, mode } | null.
// -> { status, dueAt (ms|null), canSubmit, percentDone?, lastMode?, submittedAt?, late? }
// Precedence: released > graded > late / turned_in > in_progress > missing > not_started.
// Turned in at exactly the due time is on time. `now`: Date or ms.
function assignmentStatus_(assignment, submission, attempt, accommodation, now) {
  var tz = scriptTz_();
  var nowMs = now instanceof Date ? now.getTime() : (typeof now === 'number' ? now : Date.now());
  var due = effectiveDue_(assignment, accommodation, tz);
  var lateAllowed = !assignment || assignment.lateAllowed !== false;
  var pastDue = due !== null && nowMs > due;
  var out = { status: 'not_started', dueAt: due, canSubmit: !(pastDue && !lateAllowed) };
  if (submission) {
    var at = parseWhen_(submission.submittedAt, tz);
    var late = due !== null && at !== null && at > due;
    out.submittedAt = iso_(submission.submittedAt);
    out.late = late;
    out.canSubmit = false;
    if (submission.released) out.status = 'released';
    else if (submission.status === STATUS_GRADED) out.status = 'graded';
    else out.status = late ? 'late' : 'turned_in';
    return out;
  }
  if (attempt && (num_(attempt.percentDone) > 0 || num_(attempt.answeredCount) > 0)) {
    out.status = 'in_progress';
    out.percentDone = num_(attempt.percentDone);
    out.lastMode = String(attempt.mode || '');
    return out;
  }
  out.status = pastDue ? 'missing' : 'not_started';
  return out;
}

function boolCell_(v) { return v === true || v === 'true' || v === 'TRUE'; }
function assignmentRow_(v) {
  return {
    id: String(v[0]), classId: String(v[1]), testCode: normalizeCode_(v[2]), title: String(v[3] || ''), instructions: String(v[4] || ''),
    opensAt: iso_(v[5]), dueAt: iso_(v[6]), lateAllowed: v[7] === '' ? true : boolCell_(v[7]), required: boolCell_(v[8]),
    modes: parseJson_(v[9], []) || [], publishAt: iso_(v[10]), createdBy: String(v[11] || ''), createdAt: iso_(v[12]),
    classroomCourseWorkId: String(v[13] || '')
  };
}
// All assignments (cached 120 s, busted by saveAssignment / deleteAssignment). Not personal data.
function assignmentsCached_() {
  return cached_('assignments:list', CACHE_TTL, function () {
    return sheetRows_(ASSIGNMENTS_SHEET, ASSIGNMENT_HEADERS).values.filter(function (v) { return String(v[0]); }).map(assignmentRow_);
  });
}
function assignmentVisible_(a, nowMs) {
  var p = parseWhen_(a.publishAt, scriptTz_());
  return p === null || p <= nowMs;
}

// Stream posts. Body of assignment / reminder posts is JSON { text, assignmentId, testCode?, emails? }; plain text for posts.
function streamRow_(v) {
  var type = String(v[2] || 'post');
  var raw = String(v[3] || '');
  var meta = type === 'post' ? null : parseJson_(raw, null);
  return { id: String(v[0]), classId: String(v[1]), type: type, body: meta && typeof meta === 'object' ? String(meta.text || '') : raw,
    refId: meta && meta.assignmentId ? String(meta.assignmentId) : '', testCode: meta && meta.testCode ? String(meta.testCode) : '',
    emails: meta && Array.isArray(meta.emails) ? meta.emails : [], pinned: boolCell_(v[4]), createdBy: String(v[5] || ''), createdAt: iso_(v[6]) };
}
function streamAll_() {
  return sheetRows_(STREAM_SHEET, STREAM_HEADERS).values.filter(function (v) { return String(v[0]); }).map(streamRow_);
}
function appendStream_(classId, type, bodyText, pinned, by, meta) {
  var id = newId_('post');
  var body = type === 'post' ? bodyText : JSON.stringify({ text: bodyText, assignmentId: meta && meta.assignmentId || '', testCode: meta && meta.testCode || '', emails: meta && meta.emails || [] });
  var createdAt = new Date();
  withLock_(function () { getSheet_(STREAM_SHEET, STREAM_HEADERS).appendRow([id, text_(classId), text_(type), text_(body), !!pinned, text_(by), createdAt]); });
  return { id: id, classId: classId, type: type, body: bodyText, pinned: !!pinned, createdBy: by, createdAt: createdAt.toISOString() };
}
function publicPost_(p) { return { id: p.id, classId: p.classId, type: p.type, body: p.body, pinned: p.pinned, createdAt: p.createdAt, createdBy: p.createdBy }; }

function classExists_(id) { return classesCached_().some(function (c) { return c.id === id; }); }
function cleanWhen_(v) {
  // -> { ok, value } ; empty is allowed.
  if (v === undefined || v === null || String(v).trim() === '') return { ok: true, value: '' };
  var ms = parseWhen_(v, scriptTz_());
  return ms === null ? { ok: false } : { ok: true, value: String(v).trim() };
}

// ---------- admin ----------
function saveAssignment_(body, auth) {
  var a = body.assignment && typeof body.assignment === 'object' ? body.assignment : null;
  if (!a) return { result: 'error', error: 'invalid_request' };
  var classId = String(a.classId || '').trim();
  var code = normalizeCode_(a.testCode);
  if (!classId || !code) return { result: 'error', error: 'invalid_request' };
  if (!classExists_(classId)) return { result: 'error', error: 'not_found' };
  var opens = cleanWhen_(a.opensAt), due = cleanWhen_(a.dueAt), pub = cleanWhen_(a.publishAt);
  if (!opens.ok || !due.ok || !pub.ok) return { result: 'error', error: 'invalid_date' };
  var instructions = String(a.instructions || '').slice(0, STREAM_BODY_MAX);
  var modes = (Array.isArray(a.modes) ? a.modes : []).map(function (m) { return String(m).slice(0, 32); }).filter(function (m) { return m; }).slice(0, 16);
  var title = String(a.title || '').trim().slice(0, 160);
  if (!title) { var t = publishedTest_(code); title = (t && t.title) || code; }
  var existing = null;
  if (a.id) {
    existing = sheetRows_(ASSIGNMENTS_SHEET, ASSIGNMENT_HEADERS).values.filter(function (v) { return String(v[0]) === String(a.id); }).map(assignmentRow_)[0] || null;
    if (!existing) return { result: 'error', error: 'not_found' };
  }
  var id = existing ? existing.id : newId_('asg');
  var by = actorOf_(auth);
  var stored = upsertByKey_(getSheet_(ASSIGNMENTS_SHEET, ASSIGNMENT_HEADERS), ['id'], {
    id: text_(id), classId: text_(classId), testCode: code, title: text_(title), instructions: text_(instructions), opensAt: opens.value, dueAt: due.value,
    lateAllowed: a.lateAllowed !== false, required: a.required === true, modesJson: JSON.stringify(modes), publishAt: pub.value,
    createdBy: text_(existing ? existing.createdBy : by), createdAt: existing ? existing.createdAt : new Date()
  }).values;
  var row = assignmentRow_(ASSIGNMENT_HEADERS.map(function (h) { return stored[h]; }));
  var out = { result: 'success', assignment: row };
  if (!existing) out.post = appendStream_(classId, 'assignment', title, false, by, { assignmentId: id, testCode: code });
  if (body.postToClassroom === true || a.postToClassroom === true) postAssignmentToClassroom_(out);
  return out;
}

function deleteAssignment_(body) {
  var id = String(body.id || '').trim();
  if (!id) return { result: 'error', error: 'invalid_request' };
  var classroom = body.deleteInClassroom === true ? deleteClassroomWork_(id) : { deleted: false };
  return withLock_(function () {
    var sheet = getSheet_(ASSIGNMENTS_SHEET, ASSIGNMENT_HEADERS);
    var vals = sheet.getLastRow() < 2 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    var at = -1;
    for (var i = 0; i < vals.length; i++) if (String(vals[i][0]) === id) { at = i + 2; break; }
    if (at < 0) return { result: 'error', error: 'not_found' };
    sheet.deleteRow(at);
    var ss = getSheet_(STREAM_SHEET, STREAM_HEADERS);
    var n = ss.getLastRow();
    var rows = n < 2 ? [] : ss.getRange(2, 1, n - 1, STREAM_HEADERS.length).getValues();
    for (var j = rows.length - 1; j >= 0; j--) {
      var p = streamRow_(rows[j]);
      if (p.type !== 'post' && p.refId === id) ss.deleteRow(j + 2);
    }
    var res = { result: 'success', id: id, deleted: true, classroomDeleted: classroom.deleted };
    if (classroom.error) res.classroomError = classroom.error;
    return res;
  });
}

function listAssignments_(body) {
  var classId = body && body.classId ? String(body.classId) : '';
  var list = assignmentsCached_().filter(function (a) { return !classId || a.classId === classId; });
  return { result: 'success', assignments: list };
}

// Teacher-side stream of one class: pinned first, then newest, max 100 (same post shape as getClassHub).
function listStream_(body) {
  var classId = String((body && body.classId) || '').trim();
  if (!classId) return { result: 'error', error: 'invalid_request' };
  var posts = streamAll_().filter(function (p) { return p.classId === classId; });
  posts.sort(function (x, y) { return (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0) || (parseWhen_(y.createdAt) || 0) - (parseWhen_(x.createdAt) || 0); });
  return { result: 'success', posts: posts.slice(0, 100).map(publicPost_) };
}

function postStream_(body, auth) {
  var by = actorOf_(auth);
  if (body.id) { // edit the pin / text of an existing post
    return withLock_(function () {
      var sheet = getSheet_(STREAM_SHEET, STREAM_HEADERS);
      var n = sheet.getLastRow();
      var rows = n < 2 ? [] : sheet.getRange(2, 1, n - 1, STREAM_HEADERS.length).getValues();
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i][0]) !== String(body.id)) continue;
        if (body.pinned !== undefined) rows[i][4] = body.pinned === true;
        if (body.body !== undefined && String(rows[i][2]) === 'post') rows[i][3] = text_(String(body.body).slice(0, STREAM_BODY_MAX));
        sheet.getRange(i + 2, 1, 1, STREAM_HEADERS.length).setValues([rows[i]]);
        return { result: 'success', post: publicPost_(streamRow_(rows[i])) };
      }
      return { result: 'error', error: 'not_found' };
    });
  }
  var classId = String(body.classId || '').trim();
  var text = String(body.body == null ? '' : body.body).trim();
  if (!classId || !text || (body.type && body.type !== 'post')) return { result: 'error', error: 'invalid_request' };
  if (text.length > STREAM_BODY_MAX) return { result: 'error', error: 'too_large' };
  if (!classExists_(classId)) return { result: 'error', error: 'not_found' };
  return { result: 'success', post: appendStream_(classId, 'post', text, body.pinned === true, by, null) };
}

function deleteStreamPost_(body) {
  var id = String(body.id || '').trim();
  if (!id) return { result: 'error', error: 'invalid_request' };
  return withLock_(function () {
    var sheet = getSheet_(STREAM_SHEET, STREAM_HEADERS);
    var vals = sheet.getLastRow() < 2 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < vals.length; i++) if (String(vals[i][0]) === id) { sheet.deleteRow(i + 2); return { result: 'success', id: id, deleted: true }; }
    return { result: 'error', error: 'not_found' };
  });
}

// Latest counted submission per (email, test): { submittedAt, status, released, releasedAt, percentage, name }. testCode / email optional filters.
function latestSubmissions_(testCode, email) {
  var rows = readCols_(getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS),
    ['Timestamp', 'Student Name', 'Student Email', 'Test Code', 'Status', 'Percentage (%)', 'Final Percentage (%)', 'Released At']);
  var out = {};
  rows.forEach(function (r) {
    var e = normEmail_(r['Student Email']);
    var c = normalizeCode_(r['Test Code']);
    if ((email && e !== email) || (testCode && c !== testCode)) return;
    var st = String(r.Status || '');
    if (st === STATUS_EXTRA || st === STATUS_CLOSED || st === STATUS_NOT_ROSTER) return;
    var at = iso_(r.Timestamp);
    var key = e + '|' + c;
    if (out[key] && parseWhen_(out[key].submittedAt) > parseWhen_(at)) return;
    var fp = r['Final Percentage (%)'];
    out[key] = { email: e, testCode: c, name: String(r['Student Name'] || ''), submittedAt: at, status: st, released: !!r['Released At'], releasedAt: iso_(r['Released At']),
      percentage: fp === '' || fp === null ? num_(r['Percentage (%)']) : num_(fp) };
  });
  return out;
}
function attemptMap_(testCode, email) {
  var out = {};
  readCols_(getSheet_(ATTEMPTS_SHEET, ATTEMPT_HEADERS), ['email', 'code', 'mode', 'answeredCount', 'total', 'percentDone', 'updatedAt']).forEach(function (r) {
    var e = normEmail_(r.email), c = normalizeCode_(r.code);
    if ((email && e !== email) || (testCode && c !== testCode)) return;
    out[e + '|' + c] = { mode: String(r.mode), answeredCount: num_(r.answeredCount), total: num_(r.total), percentDone: num_(r.percentDone) };
  });
  return out;
}

function getAssignmentStatus_(body) {
  var id = String(body && body.id || '').trim();
  var a = assignmentsCached_().filter(function (x) { return x.id === id; })[0];
  if (!a) return { result: 'error', error: 'not_found' };
  return { result: 'success', assignment: a, rows: assignmentRows_(a) };
}
function assignmentRows_(a) {
  var now = Date.now();
  var subs = latestSubmissions_(a.testCode, '');
  var atts = attemptMap_(a.testCode, '');
  var names = {};
  readCols_(getSheet_(STUDENTS_SHEET, STUDENT_HEADERS), ['email', 'name']).forEach(function (r) { names[normEmail_(r.email)] = String(r.name || ''); });
  var accs = accommodationsAll_();
  return rosterOf_(a.classId).map(function (email) {
    var key = email + '|' + a.testCode;
    var sub = subs[key] || null;
    var acc = accs.filter(function (x) { return x.email === email && (x.testCode === '*' || x.testCode === a.testCode); })
      .reduce(function (m, x) { return x.extensionUntil ? x : m; }, null);
    var st = assignmentStatus_(a, sub, atts[key] || null, acc, now);
    var row = { email: email, name: names[email] || (sub && sub.name) || '', status: st.status };
    if (st.percentDone !== undefined) { row.percentDone = st.percentDone; row.lastMode = st.lastMode; }
    if (st.submittedAt) { row.submittedAt = st.submittedAt; row.late = st.late; }
    if (sub && (st.status === 'graded' || st.status === 'released')) row.score = sub.percentage;
    return row;
  });
}

function remindMissing_(body, auth) {
  var id = String(body && body.id || '').trim();
  var a = assignmentsCached_().filter(function (x) { return x.id === id; })[0];
  if (!a) return { result: 'error', error: 'not_found' };
  var emails = assignmentRows_(a).filter(function (r) { return MISSING_STATUSES_[r.status]; }).map(function (r) { return r.email; });
  if (!emails.length) return { result: 'success', reminded: 0 };
  var post = appendStream_(a.classId, 'reminder', 'Reminder: ' + a.title + (a.dueAt ? ' is due ' + a.dueAt.slice(0, 10) : ''), false, actorOf_(auth), { assignmentId: a.id, testCode: a.testCode, emails: emails });
  return { result: 'success', reminded: emails.length, post: post };
}

// ---------- student ----------
// getClassHub { idToken }. Identity comes only from the verified token; any client-supplied email is ignored.
// -> { classes, assignments, stream, notifications, reminders } (see docs/ARCHITECTURE.md Backend 5.0).
function getClassHub_(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var res = buildHub_(who.email, new Date());
  res.result = 'success';
  return res;
}
function buildHub_(email, nowDate) {
  var nowMs = nowDate.getTime();
  var classes = classesOfEmail_(email);
  var ids = {};
  classes.forEach(function (c) { ids[c.id] = true; });
  if (!classes.length) return { classes: classes, assignments: [], stream: [], notifications: [], reminders: [] };
  var mine = assignmentsCached_().filter(function (a) { return ids[a.classId] && assignmentVisible_(a, nowMs); });
  var subs = latestSubmissions_('', email);
  var atts = attemptMap_('', email);
  var visible = {};
  var notifs = [];
  var readInfo = readState_(email);
  var assignments = mine.map(function (a) {
    visible[a.id] = a;
    var key = email + '|' + a.testCode;
    var sub = subs[key] || null;
    var st = assignmentStatus_(a, sub, atts[key] || null, accommodationFor_(email, a.testCode), nowMs);
    var o = { id: a.id, classId: a.classId, testCode: a.testCode, title: a.title, instructions: a.instructions, opensAt: a.opensAt, dueAt: a.dueAt,
      lateAllowed: a.lateAllowed, required: a.required, modes: a.modes, status: st.status, canSubmit: st.canSubmit };
    if (st.dueAt !== null) o.effectiveDueAt = new Date(st.dueAt).toISOString();
    if (st.percentDone !== undefined) { o.percentDone = st.percentDone; o.lastMode = st.lastMode; }
    if (st.submittedAt) { o.submittedAt = st.submittedAt; o.late = st.late; }
    notifs.push({ id: 'new:' + a.id, type: 'assignment', refId: a.id, title: a.title, createdAt: a.publishAt || a.createdAt });
    if (st.dueAt !== null && !DONE_STATUSES_[st.status] && st.dueAt > nowMs && st.dueAt - nowMs <= DUE_SOON_MS) {
      notifs.push({ id: 'due:' + a.id, type: 'due_soon', refId: a.id, title: a.title, createdAt: new Date(st.dueAt - DUE_SOON_MS).toISOString() });
    }
    if (st.status === 'released' && sub) notifs.push({ id: 'feedback:' + a.id, type: 'feedback', refId: a.id, title: a.title, createdAt: sub.releasedAt || sub.submittedAt });
    return o;
  });
  var reminders = [];
  var stream = [];
  streamAll_().forEach(function (p) {
    if (!ids[p.classId]) return;
    if (p.type === 'assignment' && !visible[p.refId]) return;
    if (p.type === 'reminder') {
      if (p.emails.indexOf(email) < 0) return;
      var a = visible[p.refId];
      if (!a) return;
      var s = assignmentStatus_(a, subs[email + '|' + a.testCode] || null, atts[email + '|' + a.testCode] || null, accommodationFor_(email, a.testCode), nowMs).status;
      if (!MISSING_STATUSES_[s]) return;
      if (reminders.indexOf(a.testCode) < 0) reminders.push(a.testCode);
      notifs.push({ id: 'reminder:' + p.id, type: 'reminder', refId: a.id, title: a.title, createdAt: p.createdAt });
    }
    stream.push(p);
  });
  stream.sort(function (x, y) { return (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0) || (parseWhen_(y.createdAt) || 0) - (parseWhen_(x.createdAt) || 0); });
  notifs.sort(function (x, y) { return (parseWhen_(y.createdAt) || 0) - (parseWhen_(x.createdAt) || 0); });
  notifs.forEach(function (n) {
    n.read = readInfo.ids.indexOf(n.id) >= 0 || (parseWhen_(n.createdAt) || 0) <= readInfo.at;
  });
  return { classes: classes, assignments: assignments, stream: stream.slice(0, HUB_STREAM_MAX).map(publicPost_), notifications: notifs, reminders: reminders };
}

function readState_(email) {
  var row = studentRow_(email);
  var prefs = row ? (parseJson_(row.prefsJson, {}) || {}) : {};
  return { at: num_(prefs.notifReadAt, 0), ids: Array.isArray(prefs.notifRead) ? prefs.notifRead : [] };
}

// { idToken, ids?: [id], all?: true } -> { readAt }. Stored in Students.prefsJson (notifReadAt, notifRead max 200).
function markNotificationsRead_(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var all = body && body.all === true;
  var ids = body && Array.isArray(body.ids) ? body.ids.map(function (i) { return String(i).slice(0, 80); }) : null;
  if (!all && !ids) return { result: 'error', error: 'invalid_request' };
  var row = ensureStudent_(who.email, null);
  var prefs = parseJson_(row.prefsJson, {}) || {};
  var readAt = Date.now();
  if (all) { prefs.notifReadAt = readAt; prefs.notifRead = []; }
  else {
    var cur = Array.isArray(prefs.notifRead) ? prefs.notifRead : [];
    ids.forEach(function (i) { if (i && cur.indexOf(i) < 0) cur.push(i); });
    prefs.notifRead = cur.slice(-NOTIF_READ_MAX);
    prefs.notifReadAt = num_(prefs.notifReadAt, 0);
    readAt = prefs.notifReadAt || readAt;
  }
  upsertByKey_(getSheet_(STUDENTS_SHEET, STUDENT_HEADERS), ['email'], { email: who.email, prefsJson: JSON.stringify(prefs), updatedAt: new Date() });
  return { result: 'success', readAt: readAt };
}

// For submissions: the student's assignment for this test (latest due) -> { id, dueAt (ISO), pastDue, lateAllowed } | null.
function assignmentGate_(email, testCode, acc, now) {
  var ids = {};
  classesOfEmail_(email).forEach(function (c) { ids[c.id] = true; });
  var code = normalizeCode_(testCode);
  var best = null;
  var nowMs = now.getTime();
  assignmentsCached_().forEach(function (a) {
    if (!ids[a.classId] || a.testCode !== code || !assignmentVisible_(a, nowMs)) return;
    var due = effectiveDue_(a, acc, scriptTz_());
    if (due === null) return;
    if (!best || due > best.due) best = { a: a, due: due };
  });
  if (!best) return null;
  return { id: best.a.id, dueAt: new Date(best.due).toISOString(), pastDue: nowMs > best.due, lateAllowed: best.a.lateAllowed !== false };
}

// ---------------------------------------------------------------------------
// Housekeeping: triggers, pruning, diagnostics
// ---------------------------------------------------------------------------

// Every time-driven trigger the backend owns. setupTriggers() replaces them by handler name.
function triggerList_() {
  return [
    { handler: 'pruneSheets', schedule: { everyDays: 1, atHour: 3 } },
    { handler: 'publishDueClassroomWork', schedule: { everyHours: 1 } },
    { handler: 'csWeekendReminder', schedule: { everyHours: 1 } },
    { handler: 'cspSendReminders', schedule: { everyHours: 1 } },
    { handler: 'guardianDigestRun', schedule: { everyDays: 1, atHour: 7 } }
  ];
}
function setupTriggers() {
  var list = triggerList_();
  var names = {};
  list.forEach(function (t) { names[t.handler] = true; });
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (names[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t);
  });
  list.forEach(function (t) {
    var b = ScriptApp.newTrigger(t.handler).timeBased();
    if (t.schedule.everyHours) b.everyHours(t.schedule.everyHours);
    else b.everyDays(t.schedule.everyDays).atHour(t.schedule.atHour);
    b.create();
  });
  return list.map(function (t) { return t.handler; });
}

var PRUNE_CHUNK = 1000;
// Drops the rows of a sheet for which keep(rowValues) is false, reading in chunks and rewriting the range in place (one
// write per chunk, one delete at the end). `sink(rows)` receives the dropped rows. -> number dropped.
function pruneRows_(sheet, width, keep, sink) {
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var write = 2;
  var dropped = 0;
  for (var start = 2; start <= last; start += PRUNE_CHUNK) {
    var n = Math.min(PRUNE_CHUNK, last - start + 1);
    var vals = sheet.getRange(start, 1, n, width).getValues();
    var kept = [];
    var gone = [];
    vals.forEach(function (v) { (keep(v) ? kept : gone).push(v); });
    if (gone.length) {
      dropped += gone.length;
      if (sink) sink(gone);
    }
    if (kept.length && (gone.length || write !== start)) sheet.getRange(write, 1, kept.length, width).setValues(kept);
    write += kept.length;
  }
  if (dropped) sheet.deleteRows(write, last - write + 1);
  return dropped;
}
function cellMs_(v) {
  var t = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return isFinite(t) ? t : null;
}
// Daily trigger. Live, Log and Errors rows older than their retention are removed; unpinned Stream posts older than
// archiveStreamDays move to Stream_archive.
// Public so a time-driven trigger can call it (Apps Script cannot trigger functions ending in an underscore).
function pruneSheets() {
  resetRequest_();
  return pruneSheetsLocked_();
}
function pruneSheetsLocked_() {
  return withLock_(function () {
    var cfg = readSettings_();
    var now = new Date().getTime();
    var DAY = 86400000;
    var fresh = function (col, days) {
      var cutoff = now - days * DAY;
      return function (v) { var t = cellMs_(v[col]); return t === null || t >= cutoff; };
    };
    var removed = {};
    removed.Live = pruneRows_(getSheet_(LIVE_SHEET, LIVE_HEADERS), LIVE_HEADERS.length, fresh(7, cfg.retainLiveDays));
    removed.Log = pruneRows_(getSheet_(LOG_SHEET, LOG_HEADERS), LOG_HEADERS.length, fresh(0, cfg.retainLogDays));
    removed.Errors = pruneRows_(getSheet_(ERRORS_SHEET, ERROR_HEADERS), ERROR_HEADERS.length, fresh(0, cfg.retainErrorsDays));
    var archived = 0;
    var streamFresh = fresh(6, cfg.archiveStreamDays);
    pruneRows_(getSheet_(STREAM_SHEET, STREAM_HEADERS), STREAM_HEADERS.length, function (v) {
      return boolCell_(v[4]) || streamFresh(v);
    }, function (rows) {
      var arch = getSheet_(STREAM_ARCHIVE_SHEET, STREAM_HEADERS);
      arch.getRange(arch.getLastRow() + 1, 1, rows.length, STREAM_HEADERS.length).setValues(rows);
      archived += rows.length;
    });
    var result = { at: new Date().toISOString(), removed: removed, archived: archived };
    try { PropertiesService.getScriptProperties().setProperty('LAST_PRUNE', JSON.stringify(result)); } catch (e) { /* not recorded */ }
    return result;
  });
}

// Admin: row counts, timings with a throw-away student, and the last prune.
function diag_() {
  var sheets = getSpreadsheet_().getSheets().map(function (sh) { return { name: sh.getName(), rows: Math.max(0, sh.getLastRow() - 1) }; });
  var timings = {};
  var time = function (name, fn) {
    var t0 = Date.now();
    try { fn(); timings[name] = Date.now() - t0; } catch (e) { timings[name] = -1; }
  };
  var fake = 'diag@chemworks.invalid';
  time('listTests', function () { listTests_({}); });
  time('getResults', function () { getResults_('', {}); });
  time('getClassHub', function () { buildHub_(fake, new Date()); });
  try {
    time('syncProgress', function () {
      syncProgressFor_(fake, { attempt: { code: 'DIAG', mode: 'diag', answeredCount: 1, total: 2 }, xp: { delta: 1 } });
    });
  } finally {
    removeDiagRows_(fake);
  }
  var last = null;
  try { last = JSON.parse(PropertiesService.getScriptProperties().getProperty('LAST_PRUNE') || 'null'); } catch (e) { last = null; }
  return { result: 'success', version: VERSION, generatedAt: new Date().toISOString(), sheets: sheets, timings: timings, lastPrune: last, checklist: setupChecklist_() };
}
function removeDiagRows_(email) {
  withLock_(function () {
    [[STUDENTS_SHEET, STUDENT_HEADERS, 'email'], [ATTEMPTS_SHEET, ATTEMPT_HEADERS, 'email+code']].forEach(function (p) {
      var sheet = getSheet_(p[0], p[1]);
      var emails = sheet.getLastRow() < 2 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
      for (var i = emails.length - 1; i >= 0; i--) if (normEmail_(emails[i][0]) === email) sheet.deleteRow(i + 2);
      rowIndexStore_('rowidx:' + p[0] + ':' + p[2], {});
    });
  });
}


// ===========================================================================
// Google Classroom (advanced service `Classroom` v1, runs as the deploying account).
// ===========================================================================

var CLASSROOM_SYNC_SHEET = 'ClassroomSync';
var CLASSROOM_SYNC_HEADERS = ['assignmentId', 'email', 'courseWorkId', 'submissionId', 'sentGrade', 'sentAt', 'status', 'error'];
var CLASSROOM_BUDGET_MS = 25000;
var CLASSROOM_PATCH_GAP_MS = 100;
var CLASSROOM_PAGE_LIMIT = 200;
var CLASSROOM_PUBLISH_WINDOW_MS = 3 * 24 * 3600 * 1000;

function classroomOn_() { return typeof Classroom !== 'undefined' && !!Classroom; }
function syncAccount_() {
  try { return String(Session.getEffectiveUser().getEmail() || ''); } catch (e) { return ''; }
}
function sleep_(ms) {
  try { if (typeof Utilities.sleep === 'function') Utilities.sleep(ms); } catch (e) { /* no sleep available */ }
}

// A thrown Classroom error -> { error, detail, notFound }.
function classroomError_(e) {
  var msg = String((e && e.message) || e || '').replace(/\s+/g, ' ');
  var code = num_(e && (e.code || (e.details && e.details.code)), 0);
  var error = 'classroom_error';
  if (/ProjectPermissionDenied/i.test(msg)) error = 'classroom_not_our_coursework';
  else if (code === 403 || /\b403\b|PERMISSION_DENIED|does not have permission|forbidden/i.test(msg)) error = 'classroom_not_teacher';
  else if (code === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) error = 'classroom_rate_limited';
  return { error: error, detail: msg.slice(0, 200), notFound: code === 404 || /\b404\b|not found/i.test(msg) };
}
// Runs a Classroom call -> { ok: true, value } | { ok: false, err }.
function classroomGuard_(fn) {
  try { return { ok: true, value: fn() }; } catch (e) { return { ok: false, err: classroomError_(e) }; }
}
function classroomFail_(err) {
  var out = { result: 'error', error: err.error };
  if (err.error === 'classroom_error' && err.detail) out.detail = err.detail;
  return out;
}
function classroomUnavailable_() {
  return { result: 'error', error: 'classroom_error', detail: 'The Classroom service is not enabled for this script.' };
}
// All pages of a list call. `call(optionalArgs)` -> response; `key` names the array in the response.
function classroomPages_(call, key) {
  var out = [];
  var token = '';
  for (var guard = 0; guard < CLASSROOM_PAGE_LIMIT; guard++) {
    var r = call(token ? { pageToken: token } : {}) || {};
    (r[key] || []).forEach(function (x) { out.push(x); });
    token = r.nextPageToken || '';
    if (!token) break;
  }
  return out;
}
function classroomCourses_() {
  return classroomPages_(function (opt) {
    opt.teacherId = 'me';
    opt.courseStates = ['ACTIVE'];
    return Classroom.Courses.list(opt);
  }, 'courses');
}
function classroomStudents_(courseId) {
  return classroomPages_(function (opt) { return Classroom.Courses.Students.list(courseId, opt); }, 'students');
}
function classOfId_(id) {
  return classesCached_().filter(function (c) { return c.id === id; })[0] || null;
}
function setClassCols_(classId, patch) {
  return withLock_(function () {
    var sheet = getSheet_(CLASSES_SHEET, CLASS_HEADERS);
    var row = findRow_(sheet, 1, classId);
    if (!row) return false;
    var head = headerOf_(sheet);
    for (var k in patch) {
      if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;
      var col = head.indexOf(k);
      if (col >= 0) sheet.getRange(row, col + 1).setValue(typeof patch[k] === 'string' ? text_(patch[k]) : patch[k]);
    }
    return true;
  });
}

// ---------- courses and roster ----------
function listClassroomCourses_() {
  if (!classroomOn_()) return classroomUnavailable_();
  var g = classroomGuard_(classroomCourses_);
  if (!g.ok) return classroomFail_(g.err);
  var courses = g.value.map(function (c) {
    return { id: String(c.id), name: String(c.name || ''), section: String(c.section || ''), room: String(c.room || ''), courseState: String(c.courseState || '') };
  });
  return { result: 'success', courses: courses, syncAccount: syncAccount_() };
}

function linkClassroomCourse_(body) {
  var classId = String((body && body.classId) || '').trim();
  var courseId = String((body && body.courseId) == null ? '' : body.courseId).trim();
  if (!classId) return { result: 'error', error: 'invalid_request' };
  if (!classOfId_(classId)) return { result: 'error', error: 'not_found' };
  if (!courseId) {
    setClassCols_(classId, { classroomCourseId: '' });
    return { result: 'success', classId: classId, classroomCourseId: '', courseName: '', syncAccount: syncAccount_() };
  }
  if (!classroomOn_()) return classroomUnavailable_();
  var g = classroomGuard_(classroomCourses_);
  if (!g.ok) return classroomFail_(g.err);
  var course = g.value.filter(function (c) { return String(c.id) === courseId; })[0];
  if (!course) return { result: 'error', error: 'classroom_course_not_found' };
  setClassCols_(classId, { classroomCourseId: courseId });
  return { result: 'success', classId: classId, classroomCourseId: courseId, courseName: String(course.name || ''), syncAccount: syncAccount_() };
}

function importClassroomRoster_(body, auth) {
  var classId = String((body && body.classId) || '').trim();
  if (!classId) return { result: 'error', error: 'invalid_request' };
  var cls = classOfId_(classId);
  if (!cls) return { result: 'error', error: 'not_found' };
  if (!cls.classroomCourseId) return { result: 'error', error: 'classroom_not_linked' };
  if (!classroomOn_()) return classroomUnavailable_();
  var g = classroomGuard_(function () { return classroomStudents_(cls.classroomCourseId); });
  if (!g.ok) {
    if (g.err.notFound) return { result: 'error', error: 'classroom_course_not_found' };
    return classroomFail_(g.err);
  }
  var skipped = 0;
  var found = [];
  g.value.forEach(function (st) {
    var email = normEmail_(st && st.profile && st.profile.emailAddress);
    if (email && EMAIL_RE.test(email)) found.push(email); else skipped++;
  });
  var imported = cleanEmails_(found);
  var before = cls.emails || [];
  var roster = body.mode === 'replace' ? imported : cleanEmails_(before.concat(imported));
  var added = imported.filter(function (e) { return before.indexOf(e) < 0; }).length;
  var json = JSON.stringify(roster);
  if (json.length > MAX_CELL_CHARS) return { result: 'error', error: 'class_too_large' };
  setClassCols_(classId, { 'Emails (JSON)': json, 'Updated By': actorOf_(auth), 'Updated At': new Date() });
  return { result: 'success', added: added, total: roster.length, skippedNoEmail: skipped, syncAccount: syncAccount_() };
}

// ---------- coursework ----------
function testPoints_(test) {
  var qs = test && Array.isArray(test.questions) ? test.questions : [];
  var points = 0;
  qs.forEach(function (q) { var p = q && q.points !== undefined && q.points !== null ? parseFloat(q.points) : 1; points += isFinite(p) ? p : 0; });
  return round2_(points);
}
function assignmentFresh_(id) {
  return sheetRows_(ASSIGNMENTS_SHEET, ASSIGNMENT_HEADERS).values.filter(function (v) { return String(v[0]) === String(id); }).map(assignmentRow_)[0] || null;
}
function testLink_(code) {
  var site = String(PropertiesService.getScriptProperties().getProperty('SITE_URL') || '');
  return site ? site + (site.indexOf('?') < 0 ? '?' : '&') + 'code=' + encodeURIComponent(code) : '';
}

// Creates (or updates) the Classroom assignment for a saved assignment. Failures go on `out`; the assignment stays saved.
function postAssignmentToClassroom_(out) {
  var a = out.assignment;
  var fail = function (err) {
    out.classroomError = err.error;
    if (err.error === 'classroom_error' && err.detail) out.classroomDetail = err.detail;
  };
  if (!classroomOn_()) return fail({ error: 'classroom_error', detail: 'The Classroom service is not enabled for this script.' });
  var cls = classOfId_(a.classId);
  if (!cls || !cls.classroomCourseId) return fail({ error: 'classroom_not_linked' });
  var tz = scriptTz_();
  var link = testLink_(a.testCode);
  var resource = {
    title: a.title,
    description: [a.instructions, link ? 'Test link: ' + link : ''].filter(function (x) { return x; }).join('\n\n'),
    maxPoints: testPoints_(publishedTest_(a.testCode)) || 100,
    workType: 'ASSIGNMENT'
  };
  var dueMs = parseWhen_(a.dueAt, tz);
  if (dueMs !== null) {
    var d = new Date(dueMs);
    resource.dueDate = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
    resource.dueTime = { hours: d.getUTCHours(), minutes: d.getUTCMinutes() };
  }
  var pubMs = parseWhen_(a.publishAt, tz);
  var wantState = pubMs !== null && pubMs > Date.now() ? 'DRAFT' : 'PUBLISHED';
  var courseId = cls.classroomCourseId;
  var g = null;
  if (a.classroomCourseWorkId) {
    var mask = ['title', 'description', 'maxPoints'];
    if (resource.dueDate) mask.push('dueDate', 'dueTime');
    var patch = {};
    mask.forEach(function (k) { patch[k] = resource[k]; });
    if (wantState === 'PUBLISHED') { patch.state = 'PUBLISHED'; mask.push('state'); }
    g = classroomGuard_(function () { return Classroom.Courses.CourseWork.patch(patch, courseId, a.classroomCourseWorkId, { updateMask: mask.join(',') }); });
    if (!g.ok && !g.err.notFound) return fail(g.err);
  }
  if (!g || !g.ok) {
    resource.state = wantState;
    if (link) resource.materials = [{ link: { url: link, title: a.title } }];
    g = classroomGuard_(function () { return Classroom.Courses.CourseWork.create(resource, courseId); });
    if (!g.ok) return fail(g.err);
  }
  var cw = g.value || {};
  var cwId = String(cw.id || a.classroomCourseWorkId || '');
  upsertByKey_(getSheet_(ASSIGNMENTS_SHEET, ASSIGNMENT_HEADERS), ['id'], { id: a.id, classroomCourseWorkId: cwId });
  out.assignment.classroomCourseWorkId = cwId;
  out.classroomState = String(cw.state || wantState);
  out.syncAccount = syncAccount_();
}

// -> { deleted, error? }. Used by deleteAssignment when deleteInClassroom is true.
function deleteClassroomWork_(assignmentId) {
  var a = assignmentFresh_(assignmentId);
  if (!a || !a.classroomCourseWorkId) return { deleted: false };
  var cls = classOfId_(a.classId);
  if (!cls || !cls.classroomCourseId) return { deleted: false, error: 'classroom_not_linked' };
  if (!classroomOn_()) return { deleted: false, error: 'classroom_error' };
  var g = classroomGuard_(function () { return Classroom.Courses.CourseWork.remove(cls.classroomCourseId, a.classroomCourseWorkId); });
  if (g.ok) return { deleted: true };
  return g.err.notFound ? { deleted: false } : { deleted: false, error: g.err.error };
}

// Time-driven trigger (hourly). Publishes Classroom drafts whose publishAt has passed.
// Public so a trigger can call it (Apps Script cannot trigger functions ending in an underscore).
function publishDueClassroomWork() {
  resetRequest_();
  var out = { published: 0, failed: 0 };
  if (!classroomOn_()) return out;
  var tz = scriptTz_();
  var now = Date.now();
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) { cache = null; }
  sheetRows_(ASSIGNMENTS_SHEET, ASSIGNMENT_HEADERS).values.filter(function (v) { return String(v[0]); }).map(assignmentRow_).forEach(function (a) {
    if (!a.classroomCourseWorkId || !a.publishAt) return;
    var due = parseWhen_(a.publishAt, tz);
    if (due === null || due > now || now - due > CLASSROOM_PUBLISH_WINDOW_MS) return;
    var flag = 'cwpub:' + a.classroomCourseWorkId;
    try { if (cache && cache.get(flag)) return; } catch (e) { /* no cache */ }
    var cls = classOfId_(a.classId);
    if (!cls || !cls.classroomCourseId) return;
    var cur = classroomGuard_(function () { return Classroom.Courses.CourseWork.get(cls.classroomCourseId, a.classroomCourseWorkId); });
    if (cur.ok && cur.value && cur.value.state === 'DRAFT') {
      var pub = classroomGuard_(function () { return Classroom.Courses.CourseWork.patch({ state: 'PUBLISHED' }, cls.classroomCourseId, a.classroomCourseWorkId, { updateMask: 'state' }); });
      if (pub.ok) out.published++; else { out.failed++; return; }
    } else if (!cur.ok) { out.failed++; return; }
    try { if (cache) cache.put(flag, '1', 21600); } catch (e2) { /* no cache */ }
  });
  return out;
}

// ---------- grade sync ----------
function gradeNum_(v) {
  return v === undefined || v === null || v === '' || !isFinite(parseFloat(v)) ? null : parseFloat(v);
}
function gradeEq_(a, b) { return a !== null && b !== null && Math.abs(a - b) < 0.005; }

// Counted submission per student for one test -> { email: { fraction | null (still to grade), released } }.
function classroomLocalGrades_(testCode) {
  var rows = readCols_(getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS),
    ['Timestamp', 'Student Email', 'Test Code', 'Status', 'Score Achieved', 'Total Score', 'Percentage (%)', 'Final Score', 'Final Percentage (%)', 'Released At']);
  var out = {};
  var at = {};
  rows.forEach(function (r) {
    if (normalizeCode_(r['Test Code']) !== testCode) return;
    var st = String(r.Status || '');
    if (st === STATUS_EXTRA || st === STATUS_CLOSED || st === STATUS_NOT_ROSTER) return;
    var e = normEmail_(r['Student Email']);
    var when = parseWhen_(iso_(r.Timestamp)) || 0;
    if (out[e] && at[e] > when) return;
    at[e] = when;
    var total = num_(r['Total Score']);
    var earned = r['Final Score'] === '' || r['Final Score'] === null ? num_(r['Score Achieved']) : num_(r['Final Score']);
    var pct = r['Final Percentage (%)'] === '' || r['Final Percentage (%)'] === null ? num_(r['Percentage (%)']) : num_(r['Final Percentage (%)']);
    var fraction = st === STATUS_NEEDS_GRADING ? null : Math.max(0, Math.min(1, total > 0 ? earned / total : pct / 100));
    out[e] = { fraction: fraction, released: !!r['Released At'] };
  });
  return out;
}

function classroomSyncRows_(assignmentId) {
  var out = {};
  sheetRows_(CLASSROOM_SYNC_SHEET, CLASSROOM_SYNC_HEADERS).values.forEach(function (v) {
    if (String(v[0]) !== String(assignmentId)) return;
    out[normEmail_(v[1])] = { submissionId: String(v[3] || ''), sentGrade: gradeNum_(v[4]), sentAt: iso_(v[5]), status: String(v[6] || ''), error: String(v[7] || '') };
  });
  return out;
}

// new | update | same | skipped_teacher_changed. Both grade fields we would write must be empty or hold what we last sent.
function gradeAction_(grade, target, curDraft, curAssigned, sync) {
  var sent = sync ? sync.sentGrade : null;
  if (sync && sync.status === 'assigned' && target === 'draft' && gradeEq_(curAssigned, sent)) return 'same';
  var fields = target === 'assigned' ? [curDraft, curAssigned] : [curDraft];
  if (fields.every(function (v) { return gradeEq_(v, grade); })) return 'same';
  var ours = function (v) { return v === null || (sent !== null && gradeEq_(v, sent)); };
  if (!fields.every(ours)) return 'skipped_teacher_changed';
  return fields.every(function (v) { return v === null; }) ? 'new' : 'update';
}

// -> { error } | { courseId, courseWorkId, maxPoints, courseWorkState, rows } ; rows follow the class roster order.
function gradeSyncPlan_(a) {
  if (!classroomOn_()) return { error: classroomUnavailable_() };
  var cls = classOfId_(a.classId);
  if (!cls || !cls.classroomCourseId || !a.classroomCourseWorkId) return { error: { result: 'error', error: 'classroom_not_linked' } };
  var courseId = cls.classroomCourseId;
  var cwId = a.classroomCourseWorkId;
  var fail = function (g) { return { error: g.err.notFound ? { result: 'error', error: 'classroom_not_linked' } : classroomFail_(g.err) }; };
  var cwGet = classroomGuard_(function () { return Classroom.Courses.CourseWork.get(courseId, cwId); });
  if (!cwGet.ok) return fail(cwGet);
  var maxPoints = gradeNum_(cwGet.value && cwGet.value.maxPoints);
  if (maxPoints === null) maxPoints = testPoints_(publishedTest_(a.testCode)) || 100;
  var sg = classroomGuard_(function () { return classroomStudents_(courseId); });
  if (!sg.ok) return fail(sg);
  var subg = classroomGuard_(function () {
    return classroomPages_(function (opt) { return Classroom.Courses.CourseWork.StudentSubmissions.list(courseId, cwId, opt); }, 'studentSubmissions');
  });
  if (!subg.ok) return fail(subg);
  var byEmail = {};
  sg.value.forEach(function (st) {
    var email = normEmail_(st && st.profile && st.profile.emailAddress);
    if (email) byEmail[email] = { userId: String(st.userId || ''), name: String((st.profile.name && st.profile.name.fullName) || '') };
  });
  var byUser = {};
  subg.value.forEach(function (s) { byUser[String(s.userId)] = s; });
  var local = classroomLocalGrades_(a.testCode);
  var syncs = classroomSyncRows_(a.id);
  var names = {};
  readCols_(getSheet_(STUDENTS_SHEET, STUDENT_HEADERS), ['email', 'name']).forEach(function (r) { names[normEmail_(r.email)] = String(r.name || ''); });
  var rows = (cls.emails || []).map(function (email) {
    var st = byEmail[email];
    var sub = st ? byUser[st.userId] : null;
    var row = { email: email, name: names[email] || (st && st.name) || '', points: null, possible: maxPoints, released: false,
      classroomDraft: null, classroomAssigned: null, lastSent: null, action: '', target: '', submissionId: '' };
    var sync = syncs[email] || null;
    if (sync) row.lastSent = sync.sentGrade;
    if (!st || !sub) { row.action = 'skipped_not_on_roster'; return row; }
    row.submissionId = String(sub.id || '');
    row.classroomDraft = gradeNum_(sub.draftGrade);
    row.classroomAssigned = gradeNum_(sub.assignedGrade);
    var mine = local[email];
    if (!mine || mine.fraction === null) { row.action = 'skipped_not_graded'; return row; }
    row.points = round2_(mine.fraction * maxPoints);
    row.released = mine.released;
    row.target = mine.released ? 'assigned' : 'draft';
    row.action = gradeAction_(row.points, row.target, row.classroomDraft, row.classroomAssigned, sync);
    return row;
  });
  return { courseId: courseId, courseWorkId: cwId, maxPoints: maxPoints, courseWorkState: String((cwGet.value && cwGet.value.state) || ''), rows: rows };
}

function previewGradeSync_(body) {
  var a = assignmentFresh_(String((body && body.assignmentId) || '').trim());
  if (!a) return { result: 'error', error: 'not_found' };
  var plan = gradeSyncPlan_(a);
  if (plan.error) return plan.error;
  var counts = {};
  var rows = plan.rows.map(function (r) {
    counts[r.action] = (counts[r.action] || 0) + 1;
    return { email: r.email, name: r.name, points: r.points, possible: r.possible, released: r.released, classroomDraft: r.classroomDraft,
      classroomAssigned: r.classroomAssigned, lastSent: r.lastSent, action: r.action, target: r.target };
  });
  return { result: 'success', courseWorkId: plan.courseWorkId, courseWorkState: plan.courseWorkState, maxPoints: plan.maxPoints,
    syncAccount: syncAccount_(), counts: counts, rows: rows };
}

function recordClassroomSync_(a, plan, email, fields) {
  var row = { assignmentId: a.id, email: email, courseWorkId: plan ? plan.courseWorkId : a.classroomCourseWorkId };
  for (var k in fields) if (Object.prototype.hasOwnProperty.call(fields, k)) row[k] = fields[k];
  upsertByKey_(getSheet_(CLASSROOM_SYNC_SHEET, CLASSROOM_SYNC_HEADERS), ['assignmentId', 'email'], row);
}

// Patches the actionable rows from `opts.start`, about 100 ms apart, until done or the time budget is used.
// opts: { overwrite, emails, start, auth }.
function runGradeSync_(a, plan, opts) {
  var only = null;
  if (opts.emails) { only = {}; opts.emails.forEach(function (e) { only[normEmail_(e)] = true; }); }
  var rows = plan.rows.filter(function (r) { return !only || only[r.email]; });
  var out = { done: true, cursor: '', synced: 0, failed: 0, skipped: 0, results: [], error: '' };
  var t0 = Date.now();
  var wrote = 0;
  for (var i = opts.start || 0; i < rows.length; i++) {
    var r = rows[i];
    var go = r.action === 'new' || r.action === 'update' || (r.action === 'skipped_teacher_changed' && opts.overwrite === true);
    if (!go) { out.skipped++; continue; }
    if (wrote > 0) {
      if (Date.now() - t0 >= CLASSROOM_BUDGET_MS) { out.done = false; out.cursor = String(i); break; }
      sleep_(CLASSROOM_PATCH_GAP_MS);
    }
    var patch = { draftGrade: r.points };
    var mask = 'draftGrade';
    if (r.target === 'assigned') { patch.assignedGrade = r.points; mask += ',assignedGrade'; }
    var g = classroomGuard_(function () {
      return Classroom.Courses.CourseWork.StudentSubmissions.patch(patch, plan.courseId, plan.courseWorkId, r.submissionId, { updateMask: mask });
    });
    wrote++;
    if (g.ok) {
      recordClassroomSync_(a, plan, r.email, { submissionId: r.submissionId, sentGrade: r.points, sentAt: new Date(), status: r.target, error: '' });
      appendLog_(opts.auth || {}, 'syncGrades', a.id + ' · ' + r.email, r.target + ' ' + r.points);
      out.synced++;
      out.results.push({ email: r.email, status: r.target });
      continue;
    }
    if (g.err.error === 'classroom_rate_limited') { out.done = false; out.cursor = String(i); out.error = g.err.error; break; }
    recordClassroomSync_(a, plan, r.email, { submissionId: r.submissionId, status: 'failed', error: g.err.error });
    appendLog_(opts.auth || {}, 'syncGrades', a.id + ' · ' + r.email, 'failed ' + g.err.error);
    out.failed++;
    out.results.push({ email: r.email, status: 'failed', error: g.err.error });
  }
  return out;
}

function syncGrades_(body, auth) {
  var a = assignmentFresh_(String((body && body.assignmentId) || '').trim());
  if (!a) return { result: 'error', error: 'not_found' };
  var start = 0;
  if (body.cursor !== undefined && body.cursor !== null && body.cursor !== '') {
    if (!/^\d{1,6}$/.test(String(body.cursor))) return { result: 'error', error: 'invalid_request' };
    start = parseInt(body.cursor, 10);
  }
  var plan = gradeSyncPlan_(a);
  if (plan.error) return plan.error;
  var run = runGradeSync_(a, plan, { overwrite: body.overwrite === true, emails: Array.isArray(body.emails) ? body.emails : null, start: start, auth: auth });
  var res = { result: run.error ? 'error' : 'success', done: run.done, cursor: run.cursor, synced: run.synced, failed: run.failed, skipped: run.skipped,
    results: run.results, syncAccount: syncAccount_() };
  if (run.error) res.error = run.error;
  return res;
}

// ---------- auto-sync on release (best effort; a failure never fails the release) ----------
function autoSyncEmails_(code, emails, auth) {
  if (!classroomOn_() || !emails.length) return null;
  var total = { synced: 0, failed: 0 };
  try {
    var targets = assignmentsCached_().filter(function (a) {
      var cls = classOfId_(a.classId);
      return a.testCode === code && a.classroomCourseWorkId && cls && cls.autoSyncClassroom && cls.classroomCourseId;
    });
    if (!targets.length) return null;
    targets.forEach(function (cached) {
      var a = assignmentFresh_(cached.id) || cached;
      var cls = classOfId_(a.classId);
      var mine = emails.filter(function (e) { return (cls.emails || []).indexOf(e) >= 0; });
      if (!mine.length) return;
      var plan = gradeSyncPlan_(a);
      if (plan.error) {
        mine.forEach(function (e) {
          recordClassroomSync_(a, null, e, { status: 'failed', error: plan.error.error || 'classroom_error' });
          appendLog_(auth || {}, 'syncGrades', a.id + ' · ' + e, 'failed ' + (plan.error.error || 'classroom_error'));
        });
        total.failed += mine.length;
        return;
      }
      var run = runGradeSync_(a, plan, { overwrite: false, emails: mine, start: 0, auth: auth });
      total.synced += run.synced;
      total.failed += run.failed;
    });
  } catch (e) { /* best effort */ }
  return total;
}
function autoSyncReleased_(testCode, res, auth) {
  if (!res) return res;
  var emails = res._emails;
  delete res._emails;
  if (res.result !== 'success' || !emails || !emails.length) return res;
  var sum = autoSyncEmails_(normalizeCode_(testCode), emails, auth);
  if (sum) res.classroomSync = sum;
  return res;
}
function autoSyncSavedGrade_(body, res, auth) {
  if (!res || res.result !== 'success' || body.release !== true) return res;
  try {
    var sub = submissionById_(body.submissionId);
    if (!sub) return res;
    var sum = autoSyncEmails_(normalizeCode_(sub.test_code), [normEmail_(sub.student_email)], auth);
    if (sum) res.classroomSync = sum;
  } catch (e) { /* best effort */ }
  return res;
}

// ===========================================================================
// Chem Scheduler (CS): peer tutoring. Actions start with "cs". See docs/old/chem-scheduler-plan.md.
// ===========================================================================

var CS_SCHEDULERS_SHEET = 'Schedulers';
var CS_ASSIGN_SHEET = 'TutorAssignments';
var CS_SLOTS_SHEET = 'Slots';
var CS_BOOKINGS_SHEET = 'Bookings';
var CS_EVENTS_SHEET = 'CalendarEvents';
var CS_SCHEDULER_HEADERS = ['email', 'name', 'role', 'discord_user_id', 'added_by', 'added_at', 'picture'];
var CS_ASSIGN_HEADERS = ['class_id', 'tutor_email'];
// A slot is one tutoring session: tutor_email leads it, co_tutors (comma-separated) join it, any number of students can book it.
// color: a preset name or #rrggbb. title: optional session name students see. capacity: max students (blank = unlimited).
var CS_SLOT_HEADERS = ['id', 'tutor_email', 'start', 'end', 'location', 'status', 'created_by', 'updated_at', 'co_tutors', 'color', 'title', 'capacity', 'series_id'];
// topic: the tag the student picked; attendance: attended | late | no_show (set by the tutor); feedback: yes | no; reminded: reminders sent (d1,h1). See SchedulerProgram.gs.
var CS_BOOKING_HEADERS = ['id', 'slot_id', 'student_email', 'student_name', 'class_id', 'test_id', 'note', 'status', 'created_at', 'cancelled_by', 'cancel_reason',
  'topic', 'attendance', 'feedback', 'feedback_comment', 'reminded', 'attendance_by', 'attendance_at'];
var CS_EVENT_HEADERS = ['id', 'title', 'type', 'start_date', 'end_date', 'tutor_email', 'note', 'color', 'location', 'url', 'start_time', 'end_time', 'students', 'created_by', 'updated_at'];
var TIME_RE_ = /^([01]\d|2[0-3]):[0-5]\d$/;
var CS_EVENT_COLORS = ['', 'slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink'];
var CS_ROLES = ['owner', 'tutor', 'viewer'];
var CS_EVENT_TYPES = ['holiday', 'dayoff', 'event'];
var CS_POLICY_DEFAULTS = { studentCancel: true, cancelCutoffHours: 12, revealHours: 24, maxPerWindow: 1, atRiskCount: 2, atRiskWindow: 5,
  reminderHour: 12, atRiskDiscord: false, locations: [], allow_custom_location: true, default_location: '',
  no_show_limit: 3, share_scores_with_tutors: false, topics: [], semester_start: '', session_reminders: true };
var CS_MIN_SLOT_MS = 5 * 60000; // sessions run 5 minutes to 4 hours (js/lib/cs-time.js SLOT_MIN / SLOT_MAX)
var CS_MAX_SLOT_MS = 4 * 3600000;
var CS_MAX_LOCATIONS = 30;
var CS_MAX_LOCATION_LEN = 120;
var CS_MAX_BULK = 60;
var CS_MAX_TUTORS = 10; // lead + up to 9 co-tutors per session
var CS_MAX_CAPACITY = 500;
// A preset color name or a #rrggbb hex; anything else is ''.
function csColor_(v) {
  v = String(v == null ? '' : v).trim();
  if (CS_EVENT_COLORS.indexOf(v) >= 0) return v;
  return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '';
}
// 'A', 'A and B', 'A, B and C'.
function csJoinNames_(list) {
  return list.length < 3 ? list.join(' and ') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
}
// Discord pings for tutors (owner or tutor role) with a Discord ID: those on `emails`, or all of them when emails is null.
function csMentions_(emails) {
  var want = emails ? emails.map(normEmail_) : null;
  var ids = [];
  csPeople_().forEach(function (p) {
    var role = String(p.role).toLowerCase(), id = String(p.discord_user_id || '').trim();
    if (!id || (role !== 'owner' && role !== 'tutor')) return;
    if (want && want.indexOf(normEmail_(p.email)) < 0) return;
    if (ids.indexOf(id) < 0) ids.push(id);
  });
  return ids.slice(0, 100);
}
function csWithPings_(payload, ids) {
  if (ids.length) { payload.content = ids.map(function (id) { return '<@' + id + '>'; }).join(' '); payload.allowed_mentions = { parse: [], users: ids }; }
  return payload;
}
var DATE_RE_ = /^\d{4}-\d{2}-\d{2}$/;

var CS_STUDENT_ACTIONS_ = { csGetWeek: 1, csBook: 1, csCancel: 1, csMySessions: 1, csMyAtRisk: 1, csJoinWaitlist: 1, csLeaveWaitlist: 1, csFeedback: 1 };

// Discord posts made while handling a request are queued and sent after the handler (and its script lock) is done,
// so a rate-limit wait never holds the lock that every other booking needs.
var CS_DISCORD_QUEUE_ = null;
function csHandle_(body) {
  CS_DISCORD_QUEUE_ = [];
  var res;
  try { res = csHandleInner_(body); if (res && res.result === 'success' && typeof sisBumpForCs_ === 'function') sisBumpForCs_(body); } finally { var q = CS_DISCORD_QUEUE_; CS_DISCORD_QUEUE_ = null; csFlushDiscord_(q); }
  return res;
}
function csHandleInner_(body) {
  var a = String(body.action);
  if (CS_STUDENT_ACTIONS_[a]) {
    var who = studentFromToken_(body);
    if (who.error) return { result: 'error', error: who.error };
    if (a === 'csGetWeek') return csGetWeek_(who);
    if (a === 'csMySessions') return { result: 'success', sessions: csSessionsFor_(who.email) };
    if (a === 'csBook') return csBook_(body, who);
    if (a === 'csMyAtRisk') return csMyAtRisk_(who);
    if (a === 'csJoinWaitlist' || a === 'csLeaveWaitlist' || a === 'csFeedback') return cspStudent_(a, body, who);
    return csStudentCancel_(body, who);
  }
  // The at-risk list is for ChemistryWorks admins (teacher) as well as schedulers.
  if (a === 'csAtRiskList') { var adm = body.adminKey || !requireScheduler_(body).ok ? requireAdmin_(body) : { ok: true }; return adm.ok ? csAtRiskList_() : { result: 'error', error: adm.error }; }
  var auth = requireScheduler_(body);
  if (!auth.ok) return { result: 'error', error: auth.error };
  var write = auth.role !== 'viewer';
  var owner = auth.role === 'owner';
  switch (a) {
    case 'csWhoami': return { result: 'success', email: auth.email, role: auth.role, name: auth.name };
    case 'csListAll': return csListAll_(auth);
    case 'csSaveSlots': return write ? csSaveSlots_(body, auth) : csDenied_();
    case 'csDeleteSlot': return write ? csDeleteSlot_(body, auth) : csDenied_();
    case 'csJoinSlot': return write ? csJoinSlot_(body, auth) : csDenied_();
    case 'csCancelBooking': return write ? csCancelBooking_(body, auth.email) : csDenied_();
    case 'csMoveBooking': return write ? csMoveBooking_(body, auth) : csDenied_();
    case 'csSaveEvent': return write ? csSaveEvent_(body, auth) : csDenied_();
    case 'csDeleteEvent': return write ? csDeleteEvent_(body, auth) : csDenied_();
    case 'csSaveAssignment': return owner ? csSaveAssignment_(body) : csDenied_();
    case 'csSavePerson': return owner ? csSavePerson_(body, auth) : csDenied_();
    case 'csRemovePerson': return owner ? csRemovePerson_(body, auth) : csDenied_();
    case 'csSavePolicies': return owner ? csSavePolicies_(body) : csDenied_();
    case 'csFeed': return write ? { result: 'success', token: csFeedToken_(false) } : csDenied_();
    case 'csRotateFeed': return owner ? { result: 'success', token: csFeedToken_(true) } : csDenied_();
    default: return cspStaff_(a, body, auth, write, owner);
  }
}
function csDenied_() { return { result: 'error', error: 'forbidden' }; }

// ---------- generic row helpers ----------
function csRows_(name, headers) {
  var r = sheetRows_(name, headers);
  var out = [];
  for (var i = 0; i < r.values.length; i++) {
    var o = { _row: i + 2 };
    for (var j = 0; j < headers.length; j++) o[headers[j]] = r.values[i][j] instanceof Date ? r.values[i][j].toISOString() : r.values[i][j];
    if (String(o[headers[0]] || '') !== '') out.push(o);
  }
  return out;
}
function csWrite_(name, headers, o) {
  var sheet = getSheet_(name, headers);
  var vals = headers.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; });
  if (o._row) sheet.getRange(o._row, 1, 1, headers.length).setValues([vals]);
  else sheet.appendRow(vals);
}
function csDelete_(name, headers, row) { getSheet_(name, headers).deleteRow(row); }
function csPublic_(o) { var c = {}; for (var k in o) if (k !== '_row') c[k] = o[k]; return c; }
// Every tutor on a session, lead first.
function csTutorsOf_(s) {
  var out = [];
  [s.tutor_email].concat(String(s.co_tutors || '').split(/[\s,;]+/)).forEach(function (e) { e = normEmail_(e); if (e && out.indexOf(e) < 0) out.push(e); });
  return out;
}
// Sessions stay open to more students until cancelled. 'booked' is a status from before 7.6.0 (one student per slot).
function csLive_(s) { return s.status !== 'cancelled'; }
// slot id -> number of active bookings.
function csCounts_(bookings) {
  var n = {};
  bookings.forEach(function (b) { if (b.status === 'booked') n[b.slot_id] = (n[b.slot_id] || 0) + 1; });
  return n;
}
function csSlotOut_(s, events) {
  var o = csPublic_(s);
  if (o.status === 'booked') o.status = 'open';
  o.tutors = csTutorsOf_(s);
  o.co_tutors = o.tutors.slice(1).join(',');
  if (events) o.blocked = csBlocked_(s, events);
  return o;
}

// ---------- auth ----------
// Schedulers rows; on first use the sheet is seeded from Admins (owner stays owner, everyone else viewer).
function csPeople_() {
  var rows = csRows_(CS_SCHEDULERS_SHEET, CS_SCHEDULER_HEADERS);
  if (rows.length) return rows;
  var admins = readAdminRows_();
  if (!admins.length) return rows;
  return withLock_(function () {
    var again = csRows_(CS_SCHEDULERS_SHEET, CS_SCHEDULER_HEADERS);
    if (again.length) return again;
    admins.forEach(function (a) {
      csWrite_(CS_SCHEDULERS_SHEET, CS_SCHEDULER_HEADERS, { email: a.email, name: '', role: a.role === ROLE_OWNER ? 'owner' : 'viewer',
        discord_user_id: '', added_by: 'Admins import', added_at: new Date().toISOString() });
    });
    REQ_['sheet:' + CS_SCHEDULERS_SHEET] = null;
    return csRows_(CS_SCHEDULERS_SHEET, CS_SCHEDULER_HEADERS);
  });
}
function requireScheduler_(body) {
  var token = body && body.idToken ? String(body.idToken) : '';
  var clientId = PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID');
  if (!clientId) return { ok: false, error: 'identity_not_configured' };
  if (!token) return { ok: false, error: 'unauthorized' };
  var who = verifyIdToken_(token, clientId);
  if (who.error || !who.email) return { ok: false, error: 'invalid_token' };
  var email = normEmail_(who.email);
  var people = csPeople_();
  for (var i = 0; i < people.length; i++) {
    if (normEmail_(people[i].email) === email) {
      var role = String(people[i].role).toLowerCase();
      // Keep the tutor's Google profile photo current so everyone sees it on the calendar.
      if (who.picture && String(people[i].picture || '') !== who.picture) {
        try { var pr = people[i]; pr.picture = who.picture; csWrite_(CS_SCHEDULERS_SHEET, CS_SCHEDULER_HEADERS, pr); } catch (picErr) { /* best effort */ }
      }
      return { ok: true, email: email, role: CS_ROLES.indexOf(role) >= 0 ? role : 'viewer', name: String(people[i].name || ''), picture: who.picture || '' };
    }
  }
  return { ok: false, error: 'not_scheduler' };
}

// ---------- policies ----------
function csPolicies_() {
  var raw = parseJson_(PropertiesService.getScriptProperties().getProperty('CS_POLICIES'), {}) || {};
  var p = {};
  for (var k in CS_POLICY_DEFAULTS) p[k] = raw[k] === undefined ? CS_POLICY_DEFAULTS[k] : raw[k];
  p.locations = csCleanLocations_(p.locations);
  p.allow_custom_location = p.allow_custom_location !== false;
  p.default_location = csLocationCanon_(p.default_location, p.locations);
  if (p.locations.indexOf(p.default_location) < 0) p.default_location = '';
  p.no_show_limit = Math.max(0, Math.min(20, Math.floor(num_(p.no_show_limit, 3))));
  p.share_scores_with_tutors = p.share_scores_with_tutors === true;
  p.topics = cspTopicList_(p.topics);
  p.semester_start = DATE_RE_.test(String(p.semester_start || '')) ? String(p.semester_start) : '';
  p.session_reminders = p.session_reminders !== false;
  return p;
}
// Preset locations: trimmed, at most CS_MAX_LOCATION_LEN characters, no blanks, no case-insensitive duplicates, at most CS_MAX_LOCATIONS.
function csCleanLocations_(list) {
  var out = [], seen = {};
  (Array.isArray(list) ? list : []).forEach(function (v) {
    var t = text_(String(v == null ? '' : v).trim().slice(0, CS_MAX_LOCATION_LEN));
    var k = t.toLowerCase();
    if (!t || seen[k] || out.length >= CS_MAX_LOCATIONS) return;
    seen[k] = true; out.push(t);
  });
  return out;
}
// A location typed in any case becomes the preset's own spelling; anything else is kept as typed.
function csLocationCanon_(loc, presets) {
  var t = text_(String(loc == null ? '' : loc).trim().slice(0, CS_MAX_LOCATION_LEN));
  var k = t.toLowerCase();
  for (var i = 0; i < presets.length; i++) if (presets[i].toLowerCase() === k) return presets[i];
  return t;
}
// May this location be saved? Always, unless custom locations are off and presets exist; then only a preset, or the
// value the session or event already had (so old free-text rooms still save when something else is edited).
function csLocationOk_(loc, pol, was) {
  if (!loc || pol.allow_custom_location !== false || !pol.locations.length) return true;
  return pol.locations.indexOf(loc) >= 0 || (was != null && String(was) === loc);
}
function csSavePolicies_(body) {
  var inP = body.policies || {};
  var cur = csPolicies_();
  var clampInt = function (v, lo, hi, d) { var n = Math.floor(num_(v, d)); return Math.min(hi, Math.max(lo, n)); };
  var p = {
    studentCancel: inP.studentCancel === undefined ? cur.studentCancel : inP.studentCancel === true,
    cancelCutoffHours: clampInt(inP.cancelCutoffHours, 0, 168, cur.cancelCutoffHours),
    revealHours: clampInt(inP.revealHours, 0, 336, cur.revealHours),
    maxPerWindow: clampInt(inP.maxPerWindow, 1, 10, cur.maxPerWindow),
    atRiskCount: clampInt(inP.atRiskCount, 1, 10, cur.atRiskCount),
    atRiskWindow: clampInt(inP.atRiskWindow, 1, 20, cur.atRiskWindow),
    reminderHour: clampInt(inP.reminderHour, 0, 23, cur.reminderHour),
    atRiskDiscord: inP.atRiskDiscord === undefined ? cur.atRiskDiscord : inP.atRiskDiscord === true,
    locations: inP.locations === undefined ? cur.locations : csCleanLocations_(inP.locations),
    allow_custom_location: inP.allow_custom_location === undefined ? cur.allow_custom_location : inP.allow_custom_location !== false,
    default_location: '',
    no_show_limit: clampInt(inP.no_show_limit, 0, 20, cur.no_show_limit),
    share_scores_with_tutors: inP.share_scores_with_tutors === undefined ? cur.share_scores_with_tutors : inP.share_scores_with_tutors === true,
    topics: inP.topics === undefined ? cur.topics : cspTopicList_(inP.topics),
    semester_start: inP.semester_start === undefined ? cur.semester_start : (DATE_RE_.test(String(inP.semester_start)) ? String(inP.semester_start) : ''),
    session_reminders: inP.session_reminders === undefined ? cur.session_reminders : inP.session_reminders !== false
  };
  p.default_location = csLocationCanon_(inP.default_location === undefined ? cur.default_location : inP.default_location, p.locations);
  if (p.locations.indexOf(p.default_location) < 0) p.default_location = '';
  PropertiesService.getScriptProperties().setProperty('CS_POLICIES', JSON.stringify(p));
  return { result: 'success', policies: p };
}

// ---------- dates ----------
function csLocalDate_(iso) { return Utilities.formatDate(new Date(iso), scriptTz_(), 'yyyy-MM-dd'); }
function csAddDays_(dateStr, n) { var d = new Date(dateStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// Booking window: Saturday through Friday (local dates) containing today. -> { from, to } with `to` exclusive (next Saturday).
function csWindow_() {
  var today = csLocalDate_(new Date().toISOString());
  var dow = new Date(today + 'T00:00:00Z').getUTCDay();
  var from = csAddDays_(today, -((dow + 1) % 7));
  return { from: from, to: csAddDays_(from, 7) };
}
// Is the slot's date blocked by a holiday / day off for everyone, or a day off for every tutor on it?
function csBlocked_(slot, events) {
  var d = csLocalDate_(slot.start);
  var off = {};
  for (var i = 0; i < events.length; i++) {
    var e = events[i];
    if (e.type === 'event') continue;
    if (d < String(e.start_date) || d > String(e.end_date || e.start_date)) continue;
    if (!e.tutor_email) return true;
    off[normEmail_(e.tutor_email)] = 1;
  }
  var tutors = csTutorsOf_(slot);
  return tutors.length > 0 && tutors.every(function (t) { return off[t]; });
}
function csEvents_() {
  return csRows_(CS_EVENTS_SHEET, CS_EVENT_HEADERS).map(function (e) {
    e.start_date = String(e.start_date).slice(0, 10); e.end_date = String(e.end_date || e.start_date).slice(0, 10); return e;
  });
}

// ---------- student ----------
function csClassOf_(email) {
  var list = classesCached_();
  for (var i = 0; i < list.length; i++) if ((list[i].emails || []).indexOf(email) >= 0) return list[i];
  return null;
}
function csTutorFor_(classId) {
  if (!classId) return '';
  var rows = csRows_(CS_ASSIGN_SHEET, CS_ASSIGN_HEADERS);
  for (var i = 0; i < rows.length; i++) if (String(rows[i].class_id) === classId) return normEmail_(rows[i].tutor_email);
  return '';
}
// Open, bookable slots in the current window: future, not blocked.
function csBookable_(slots, events, win, counts) {
  var now = new Date().getTime();
  return slots.filter(function (s) {
    if (!csLive_(s)) return false;
    var cap = Number(s.capacity) || 0;
    if (cap > 0 && counts && (counts[s.id] || 0) >= cap) return false;
    if (new Date(s.start).getTime() <= now) return false;
    var d = csLocalDate_(s.start);
    if (d < win.from || d >= win.to) return false;
    return !csBlocked_(s, events);
  });
}
function csGetWeek_(who) {
  var win = csWindow_();
  var events = csEvents_();
  var slots = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
  var byId = {};
  slots.forEach(function (s) { byId[s.id] = s; });
  var mineAt = {};
  var bookings = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
  bookings.forEach(function (b) {
    var s = byId[b.slot_id];
    if (s && b.status === 'booked' && normEmail_(b.student_email) === who.email) mineAt[s.start + '|' + s.end] = 1;
  });
  var merged = {};
  var counts = csCounts_(bookings);
  var strong = cspStrongTopics_();
  var addTopics = function (m, s) {
    csTutorsOf_(s).forEach(function (t) { (strong[t] || []).forEach(function (tp) { if (m.topics.map(function (x) { return x.toLowerCase(); }).indexOf(tp.toLowerCase()) < 0) m.topics.push(tp); }); });
  };
  csBookable_(slots, events, win, counts).forEach(function (s) {
    var k = s.start + '|' + s.end;
    if (mineAt[k]) return;
    if (!merged[k]) merged[k] = { start: s.start, end: s.end, locations: [], titles: [], topics: [], spotsLeft: 0 };
    // v10.3.0: open seats summed over the sessions at this time; null when any of them has no limit (the student list says "Open").
    var capS = Number(s.capacity) || 0;
    if (capS <= 0 || merged[k].spotsLeft === null) merged[k].spotsLeft = null;
    else merged[k].spotsLeft += Math.max(0, capS - (counts[s.id] || 0));
    if (merged[k].locations.indexOf(s.location) < 0) merged[k].locations.push(s.location);
    if (s.title && merged[k].titles.indexOf(String(s.title)) < 0) merged[k].titles.push(String(s.title));
    addTopics(merged[k], s);
  });
  // Full times (every session at that time has reached its limit) are offered with "Join waitlist".
  var waitlist = cspWaitlistFor_(who.email, byId);
  var waitKeys = {};
  waitlist.forEach(function (w) { waitKeys[w.start + '|' + w.end] = 1; });
  var fullMerged = {};
  var nowMs = new Date().getTime();
  slots.forEach(function (s) {
    var cap = Number(s.capacity) || 0;
    if (!csLive_(s) || !(cap > 0 && (counts[s.id] || 0) >= cap) || new Date(s.start).getTime() <= nowMs) return;
    var d = csLocalDate_(s.start);
    var k = s.start + '|' + s.end;
    if (d < win.from || d >= win.to || csBlocked_(s, events) || merged[k] || mineAt[k]) return;
    if (!fullMerged[k]) fullMerged[k] = { start: s.start, end: s.end, locations: [], titles: [], topics: [], full: true, waitlisted: !!waitKeys[k] };
    if (fullMerged[k].locations.indexOf(s.location) < 0) fullMerged[k].locations.push(s.location);
    if (s.title && fullMerged[k].titles.indexOf(String(s.title)) < 0) fullMerged[k].titles.push(String(s.title));
  });
  var times = Object.keys(merged).map(function (k) { return merged[k]; }).concat(Object.keys(fullMerged).map(function (k) { return fullMerged[k]; }))
    .sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  var offs = events.filter(function (e) { return e.end_date >= win.from && e.start_date < win.to && (e.type === 'event' ? String(e.students) === 'true' : (!e.tutor_email || e.type === 'holiday')); })
    .map(function (e) { return { title: String(e.title), type: e.type, start_date: e.start_date, end_date: e.end_date, color: String(e.color || ''),
      start_time: String(e.start_time || ''), end_time: String(e.end_time || ''), location: e.type === 'event' ? String(e.location || '') : '' }; });
  var cls = csClassOf_(who.email);
  return { result: 'success', window: win, times: times, events: offs, sessions: csSessionsFor_(who.email), policies: csStudentPolicies_(),
    classId: cls ? cls.id : '', waitlist: waitlist, noShow: cspNoShowState_(who.email, bookings, byId, csPolicies_()) };
}
function csStudentPolicies_() { var p = csPolicies_(); return { studentCancel: p.studentCancel, cancelCutoffHours: p.cancelCutoffHours, maxPerWindow: p.maxPerWindow, topics: p.topics, noShowLimit: p.no_show_limit }; }
function csSessionsFor_(email) {
  var slots = {};
  csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).forEach(function (s) { slots[s.id] = s; });
  var people = {};
  csPeople_().forEach(function (p) { people[normEmail_(p.email)] = p.name || String(p.email).split('@')[0]; });
  var p = csPolicies_();
  var now = new Date().getTime();
  var win = csWindow_();
  var tutorsThisWeek = {};
  for (var id in slots) {
    var d = csLocalDate_(slots[id].start);
    if (d >= win.from && d < win.to && csLive_(slots[id])) csTutorsOf_(slots[id]).forEach(function (t) { tutorsThisWeek[t] = 1; });
  }
  var soleTutor = Object.keys(tutorsThisWeek).length === 1;
  return csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).filter(function (b) { return normEmail_(b.student_email) === email; }).map(function (b) {
    var s = slots[b.slot_id] || {};
    var start = new Date(s.start).getTime();
    var reveal = soleTutor || now >= start - p.revealHours * 3600000;
    return { id: b.id, status: b.status, start: s.start || '', end: s.end || '', location: s.location || '', note: b.note, test_id: b.test_id,
      title: String(s.title || ''), topic: String(b.topic || ''), attendance: String(b.attendance || ''), feedback: String(b.feedback || ''),
      canFeedback: (b.attendance === 'attended' || b.attendance === 'late') && !b.feedback,
      tutor: reveal && b.status === 'booked' ? csJoinNames_(csTutorsOf_(s).map(function (t) { return people[t] || t.split('@')[0]; })) : '',
      canCancel: b.status === 'booked' && p.studentCancel && now <= start - p.cancelCutoffHours * 3600000 };
  }).sort(function (a, b) { return a.start < b.start ? -1 : 1; });
}
function csBook_(body, who) {
  var start = String(body.start || ''), end = String(body.end || '');
  if (!start || !end || isNaN(new Date(start)) || isNaN(new Date(end))) return { result: 'error', error: 'invalid_time' };
  var note = text_(String(body.note || '').slice(0, 500));
  var testId = String(body.testId || '').slice(0, 40);
  var topic = text_(String(body.topic || '').trim().slice(0, 80));
  return withLock_(function () {
    var win = csWindow_();
    var events = csEvents_();
    var slots = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
    var all = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
    var counts = csCounts_(all);
    var candidates = csBookable_(slots, events, win, counts).filter(function (s) { return s.start === start && s.end === end; });
    if (!candidates.length) {
      // A time that exists but falls outside this Saturday-to-Friday window (e.g. a week-old tab) gets its own, clearer error.
      var outside = slots.some(function (s) {
        if (s.status === 'cancelled' || s.start !== start || s.end !== end) return false;
        var d = csLocalDate_(s.start);
        return d < win.from || d >= win.to;
      });
      return { result: 'error', error: outside ? 'outside_window' : 'slot_taken', window: win };
    }
    var p = csPolicies_();
    var byId = {};
    slots.forEach(function (s) { byId[s.id] = s; });
    var ns = cspNoShowState_(who.email, all, byId, p);
    if (ns.blocked) return { result: 'error', error: 'no_show_limit', limit: ns.limit, count: ns.count };
    var mine = all.filter(function (b) {
      if (normEmail_(b.student_email) !== who.email || b.status !== 'booked' || !byId[b.slot_id]) return false;
      var d = csLocalDate_(byId[b.slot_id].start);
      return d >= win.from && d < win.to;
    });
    if (mine.some(function (b) { return byId[b.slot_id].start === start && byId[b.slot_id].end === end; })) return { result: 'error', error: 'already_booked' };
    if (mine.length >= p.maxPerWindow) return { result: 'error', error: 'limit_reached', max: p.maxPerWindow };
    var cls = csClassOf_(who.email);
    var own = csTutorFor_(cls ? cls.id : '');
    // Same time from several sessions: the one with the student's own tutor, else one whose tutors are strong in the topic, else the one with the fewest students.
    var strong = cspStrongTopics_();
    var matches = function (s) { return !!topic && csTutorsOf_(s).some(function (t) { return (strong[t] || []).some(function (tp) { return cspSameTopic_(tp, topic); }); }); };
    var pick = candidates.filter(function (s) { return own && csTutorsOf_(s).indexOf(own) >= 0; })[0]
      || candidates.filter(matches).sort(function (x, y) { return (counts[x.id] || 0) - (counts[y.id] || 0); })[0]
      || candidates.slice().sort(function (x, y) { return (counts[x.id] || 0) - (counts[y.id] || 0); })[0];
    var b = { id: newId_('bk'), slot_id: pick.id, student_email: who.email, student_name: text_(who.name || ''), class_id: cls ? cls.id : '',
      test_id: testId, note: note, status: 'booked', created_at: new Date().toISOString(), cancelled_by: '', cancel_reason: '', topic: topic };
    csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, b);
    csNotifyBooking_('booked', b, pick);
    return { result: 'success', booking: { id: b.id, start: pick.start, end: pick.end, location: pick.location } };
  });
}
function csStudentCancel_(body, who) {
  return withLock_(function () {
    var b = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).filter(function (x) { return x.id === String(body.bookingId || ''); })[0];
    if (!b || normEmail_(b.student_email) !== who.email) return { result: 'error', error: 'not_found' };
    var s = csSessionsFor_(who.email).filter(function (x) { return x.id === b.id; })[0];
    if (!s || !s.canCancel) return { result: 'error', error: 'cancel_closed' };
    return csCancelBooking_({ bookingId: b.id, reason: 'Cancelled by student' }, who.email);
  });
}

// ---------- scheduler: read ----------
function csListAll_(auth) {
  var events = csEvents_();
  var slots = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
  var slotById = {};
  slots.forEach(function (s) { slotById[s.id] = s; });
  var strongTopics = cspStrongTopics_();
  var res = { result: 'success', me: { email: auth.email, role: auth.role, picture: auth.picture || '' }, window: csWindow_(),
    slots: slots.map(function (s) { return csSlotOut_(s, events); }),
    bookings: csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).map(function (b) {
      var o = csPublic_(b); var s = slotById[b.slot_id] || {};
      o.start = s.start || ''; o.end = s.end || ''; o.location = s.location || ''; o.tutor_email = s.tutor_email || ''; o.tutors = s.id ? csTutorsOf_(s) : [];
      o.flagged = b.status === 'booked' && !!s.start && csBlocked_(s, events);
      return o;
    }),
    events: events.map(csPublic_),
    assignments: csRows_(CS_ASSIGN_SHEET, CS_ASSIGN_HEADERS).map(csPublic_),
    people: csPeople_().map(function (p) { var o = csPublic_(p); o.topics = strongTopics[normEmail_(p.email)] || []; return o; }),
    classes: classesCached_().map(function (c) { return { id: c.id, name: c.name, period: c.period }; }),
    policies: csPolicies_(),
    waitlist: cspWaitRows_().filter(function (w) { return w.status === 'waiting'; }).map(function (w) { var o = csPublic_(w); var s = slotById[w.slot_id] || {}; o.start = s.start || ''; o.end = s.end || ''; return o; }),
    logs: csRows_(CSP_LOG_SHEET, CSP_LOG_HEADERS).map(csPublic_) };
  if (auth.role !== 'viewer') res.profile = cspProfile_(auth.email);
  return res;
}

// ---------- scheduler: slots ----------
function csSaveSlots_(body, auth) {
  var list = Array.isArray(body.slots) ? body.slots : [];
  if (!list.length || list.length > CS_MAX_BULK) return { result: 'error', error: 'invalid_slots' };
  var people = {};
  csPeople_().forEach(function (p) { people[normEmail_(p.email)] = String(p.role); });
  var pol = csPolicies_();
  var clean = [];
  for (var i = 0; i < list.length; i++) {
    var s = list[i] || {};
    var st = new Date(s.start), en = new Date(s.end);
    // 5 minutes to 4 hours, ending the same local day (exactly midnight counts as that day's end).
    if (isNaN(st) || isNaN(en) || en <= st || en - st < CS_MIN_SLOT_MS || en - st > CS_MAX_SLOT_MS || csLocalDate_(new Date(en - 1).toISOString()) !== csLocalDate_(st.toISOString())) return { result: 'error', error: 'invalid_time', index: i };
    var tutor = auth.role === 'owner' && s.tutor_email ? normEmail_(s.tutor_email) : auth.email;
    if (!people[tutor] || people[tutor] === 'viewer') return { result: 'error', error: 'invalid_tutor', index: i };
    var co = csTutorsOf_({ tutor_email: tutor, co_tutors: Array.isArray(s.co_tutors) ? s.co_tutors.join(',') : s.co_tutors }).slice(1);
    if (co.length > CS_MAX_TUTORS - 1) return { result: 'error', error: 'too_many_tutors', index: i, max: CS_MAX_TUTORS };
    for (var k = 0; k < co.length; k++) if (!people[co[k]] || people[co[k]] === 'viewer') return { result: 'error', error: 'invalid_tutor', index: i };
    // co_tutors left out (e.g. dragging a slot) keeps the session's current co-tutors.
    // color / title / capacity left out likewise keep their current values.
    var cap = s.capacity === undefined ? null : (s.capacity === '' || s.capacity === null ? '' : Math.floor(num_(s.capacity, 0)));
    if (cap !== null && cap !== '' && (cap < 1 || cap > CS_MAX_CAPACITY)) return { result: 'error', error: 'invalid_capacity', index: i };
    clean.push({ id: s.id ? String(s.id) : '', tutor_email: tutor, co_tutors: s.co_tutors === undefined ? null : co.join(','), start: st.toISOString(), end: en.toISOString(),
      location: csLocationCanon_(s.location, pol.locations), color: s.color === undefined ? null : csColor_(s.color),
      title: s.title === undefined ? null : text_(String(s.title || '').trim().slice(0, 80)), capacity: cap });
  }
  // A repeating series: new slots share one series id, and days that are holidays or the tutors' days off are skipped.
  var series = body.series && typeof body.series === 'object' ? body.series : null;
  var seriesId = series ? (/^sr-[a-z0-9-]{4,40}$/.test(String(series.id || '')) ? String(series.id) : newId_('sr')) : '';
  return withLock_(function () {
    var rows = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
    var counts = csCounts_(csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS));
    var saved = [], changes = [], skipped = [];
    if (series && series.skipBlocked !== false) {
      var evs = csEvents_();
      clean = clean.filter(function (c) {
        if (c.id || !csBlocked_({ start: c.start, tutor_email: c.tutor_email, co_tutors: c.co_tutors || '' }, evs)) return true;
        skipped.push(csLocalDate_(c.start));
        return false;
      });
      if (!clean.length) return { result: 'error', error: 'all_blocked', skipped: skipped };
    }
    // Check every location first so a rejected save changes nothing.
    for (var q = 0; q < clean.length; q++) {
      var was = clean[q].id ? rows.filter(function (r) { return r.id === clean[q].id; })[0] : null;
      if (!csLocationOk_(clean[q].location, pol, was ? was.location : null)) return { result: 'error', error: 'invalid_location', index: q };
    }
    for (var j = 0; j < clean.length; j++) {
      var c = clean[j];
      var cur = c.id ? rows.filter(function (r) { return r.id === c.id; })[0] : null;
      if (c.id && !cur) return { result: 'error', error: 'not_found', index: j };
      if (cur && auth.role !== 'owner' && normEmail_(cur.tutor_email) !== auth.email) return csDenied_();
      if (cur && counts[cur.id] && (cur.start !== c.start || cur.end !== c.end)) return { result: 'error', error: 'slot_booked', index: j };
      var prevCo = cur ? csTutorsOf_(cur).slice(1).join(',') : '';
      var o = cur || { id: newId_('sl'), status: 'open', created_by: auth.email, series_id: seriesId };
      if (o.status === 'booked') o.status = 'open';
      if (c.co_tutors === null) c.co_tutors = cur ? csTutorsOf_(cur).slice(1).filter(function (t) { return t !== c.tutor_email; }).join(',') : '';
      ['color', 'title', 'capacity'].forEach(function (k) { if (c[k] === null) c[k] = cur ? String(cur[k] == null ? '' : cur[k]) : ''; });
      if (c.capacity !== '' && counts[o.id] && Number(c.capacity) < counts[o.id]) return { result: 'error', error: 'capacity_below_booked', index: j, booked: counts[o.id] };
      var prevExtra = cur ? { title: String(cur.title || ''), capacity: String(cur.capacity == null ? '' : cur.capacity), color: String(cur.color || '') } : null;
      o.tutor_email = c.tutor_email; o.co_tutors = c.co_tutors; o.start = c.start; o.end = c.end; o.location = c.location; o.updated_at = new Date().toISOString();
      o.color = c.color; o.title = c.title; o.capacity = c.capacity;
      csWrite_(CS_SLOTS_SHEET, CS_SLOT_HEADERS, o);
      if (cur) cspPromote_(o); // a raised limit may free places for the waitlist
      saved.push(csSlotOut_(o));
      var withWho = o.co_tutors ? ' · with ' + csTutorsOf_(o).slice(1).map(csNameOf_).join(', ') : '';
      if (!cur) changes.push('**Added** ' + csFmtWhen_(o.start) + (o.title ? ' · ' + o.title : '') + (o.location ? ' · ' + o.location : '') + withWho);
      else {
        var d = [];
        if (cur.start !== o.start || cur.end !== o.end) d.push('time ~~' + csFmtWhen_(cur.start) + '~~ → ' + csFmtWhen_(o.start));
        if (String(cur.location || '') !== o.location) d.push('room ~~' + (cur.location || '—') + '~~ → ' + (o.location || '—'));
        if (normEmail_(cur.tutor_email) !== o.tutor_email) d.push('tutor ' + csNameOf_(cur.tutor_email) + ' → ' + csNameOf_(o.tutor_email));
        if (prevExtra.title !== String(o.title)) d.push('name ~~' + (prevExtra.title || '—') + '~~ → ' + (o.title || '—'));
        if (prevExtra.capacity !== String(o.capacity)) d.push('max students ' + (prevExtra.capacity || 'any') + ' → ' + (o.capacity === '' ? 'any' : o.capacity));
        if (prevExtra.color !== String(o.color)) d.push('color ' + (prevExtra.color || 'default') + ' → ' + (o.color || 'default'));
        if (prevCo !== o.co_tutors) d.push('co-tutors ' + (prevCo ? prevCo.split(',').map(csNameOf_).join(', ') : 'none') + ' → ' + (o.co_tutors ? o.co_tutors.split(',').map(csNameOf_).join(', ') : 'none'));
        if (d.length) changes.push('**Edited** ' + csFmtWhen_(o.start) + ': ' + d.join(', '));
      }
    }
    csNotifySlots_(changes, clean[0].tutor_email, auth.email);
    return { result: 'success', slots: saved, skipped: skipped, seriesId: seriesId };
  });
}
function csDeleteSlot_(body, auth) {
  return withLock_(function () {
    var s = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).filter(function (r) { return r.id === String(body.id || ''); })[0];
    if (!s) return { result: 'error', error: 'not_found' };
    if (auth.role !== 'owner' && normEmail_(s.tutor_email) !== auth.email) return csDenied_();
    var counts = csCounts_(csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS));
    // scope 'future': this session and every later one in its series. Sessions that already have students are kept.
    if (String(body.scope) === 'future' && s.series_id) {
      var all = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).filter(function (x) {
        return x.series_id === s.series_id && x.start >= s.start && (auth.role === 'owner' || normEmail_(x.tutor_email) === auth.email);
      });
      var gone = all.filter(function (x) { return !counts[x.id]; });
      var kept = all.length - gone.length;
      cspDropWaiting_(gone.map(function (x) { return x.id; }));
      // Delete from the bottom so row numbers stay valid.
      gone.sort(function (a, b) { return b._row - a._row; }).forEach(function (x) { csDelete_(CS_SLOTS_SHEET, CS_SLOT_HEADERS, x._row); });
      if (gone.length) csNotifySlots_(['**Removed** ' + gone.length + ' session' + (gone.length === 1 ? '' : 's') + ' in a repeating series from ' + csFmtWhen_(s.start)], s.tutor_email, auth.email);
      return { result: 'success', deleted: gone.length, kept: kept };
    }
    if (counts[s.id]) return { result: 'error', error: 'slot_booked' };
    cspDropWaiting_([s.id]);
    csDelete_(CS_SLOTS_SHEET, CS_SLOT_HEADERS, s._row);
    csNotifySlots_(['**Removed** ' + csFmtWhen_(s.start) + (s.location ? ' · ' + s.location : '')], s.tutor_email, auth.email);
    return { result: 'success', deleted: 1, kept: 0 };
  });
}

// "Me too": a tutor adds themselves to someone else's session as a co-tutor (leave: true takes them off again).
function csJoinSlot_(body, auth) {
  return withLock_(function () {
    var s = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).filter(function (r) { return r.id === String(body.id || ''); })[0];
    if (!s || !csLive_(s)) return { result: 'error', error: 'not_found' };
    var list = csTutorsOf_(s);
    var leave = body.leave === true;
    if (leave) {
      if (list[0] === auth.email) return { result: 'error', error: 'lead_cannot_leave' };
      if (list.indexOf(auth.email) < 0) return { result: 'success', slot: csSlotOut_(s) };
      list = list.filter(function (t) { return t !== auth.email; });
    } else {
      if (new Date(s.end).getTime() <= new Date().getTime()) return { result: 'error', error: 'slot_past' };
      if (list.indexOf(auth.email) >= 0) return { result: 'success', slot: csSlotOut_(s) };
      if (list.length >= CS_MAX_TUTORS) return { result: 'error', error: 'too_many_tutors', max: CS_MAX_TUTORS };
      list.push(auth.email);
    }
    s.co_tutors = list.slice(1).join(','); s.updated_at = new Date().toISOString();
    if (s.status === 'booked') s.status = 'open';
    csWrite_(CS_SLOTS_SHEET, CS_SLOT_HEADERS, s);
    csNotifySlots_(['**' + csNameOf_(auth.email) + (leave ? '** left ' : '** joined (me too) ') + csFmtWhen_(s.start) + (s.location ? ' · ' + s.location : '')
      + ' · now ' + csJoinNames_(list.map(csNameOf_))], s.tutor_email, auth.email);
    return { result: 'success', slot: csSlotOut_(s) };
  });
}

// ---------- scheduler: bookings ----------
function csCancelBooking_(body, by) {
  return withLock_(function () {
    var b = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).filter(function (x) { return x.id === String(body.bookingId || ''); })[0];
    if (!b) return { result: 'error', error: 'not_found' };
    if (b.status !== 'booked') return { result: 'error', error: 'not_booked' };
    b.status = 'cancelled'; b.cancelled_by = by; b.cancel_reason = text_(String(body.reason || '').slice(0, 300));
    csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, b);
    var s = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).filter(function (x) { return x.id === b.slot_id; })[0];
    if (s) csNotifyBooking_('cancelled', b, s);
    // The first student on the waitlist takes the place that just opened (same lock, so no one can slip in between).
    var promoted = s ? cspPromote_(s) : [];
    return { result: 'success', promoted: promoted.length };
  });
}
function csMoveBooking_(body, auth) {
  return withLock_(function () {
    var b = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).filter(function (x) { return x.id === String(body.bookingId || ''); })[0];
    if (!b || b.status !== 'booked') return { result: 'error', error: 'not_found' };
    var slots = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
    var to = slots.filter(function (x) { return x.id === String(body.slotId || ''); })[0];
    if (!to || !csLive_(to) || to.id === b.slot_id) return { result: 'error', error: 'slot_taken' };
    var dup = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).some(function (x) { return x.slot_id === to.id && x.status === 'booked' && normEmail_(x.student_email) === normEmail_(b.student_email); });
    if (dup) return { result: 'error', error: 'already_booked' };
    var from = slots.filter(function (x) { return x.id === b.slot_id; })[0];
    b.slot_id = to.id;
    csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, b);
    csNotifyBooking_('moved', b, to, from ? csFmtWhen_(from.start) : '');
    return { result: 'success', booking: csPublic_(b) };
  });
}

// ---------- scheduler: calendar events ----------
function csSaveEvent_(body, auth) {
  var e = body.event || {};
  var title = text_(String(e.title || '').trim().slice(0, 100));
  var type = CS_EVENT_TYPES.indexOf(String(e.type)) >= 0 ? String(e.type) : '';
  var sd = String(e.start_date || ''), ed = String(e.end_date || e.start_date || '');
  if (!title) return { result: 'error', error: 'missing_title' };
  if (!type) return { result: 'error', error: 'invalid_type' };
  if (!DATE_RE_.test(sd) || !DATE_RE_.test(ed) || ed < sd) return { result: 'error', error: 'invalid_date' };
  var tutor = e.tutor_email ? normEmail_(e.tutor_email) : '';
  // Tutors may add days off for themselves only; holidays and shared events are owner-only.
  if (auth.role !== 'owner' && (type !== 'dayoff' || tutor !== auth.email)) return csDenied_();
  return withLock_(function () {
    var rows = csEvents_();
    var cur = e.id ? rows.filter(function (r) { return r.id === String(e.id); })[0] : null;
    if (e.id && !cur) return { result: 'error', error: 'not_found' };
    if (cur && auth.role !== 'owner' && normEmail_(cur.tutor_email) !== auth.email) return csDenied_();
    var prev = cur ? csPublic_(cur) : null;
    var o = cur || { id: newId_('ev'), created_by: auth.email };
    o.title = title; o.type = type; o.start_date = sd; o.end_date = ed; o.tutor_email = tutor; o.note = text_(String(e.note || '').slice(0, 300));
    o.color = csColor_(e.color);
    var pol = csPolicies_();
    var loc = csLocationCanon_(e.location, pol.locations);
    if (!csLocationOk_(loc, pol, cur ? cur.location : null)) return { result: 'error', error: 'invalid_location' };
    o.location = loc;
    var url = String(e.url || '').trim();
    o.url = /^https:\/\/[^\s"'<>]{1,500}$/i.test(url) ? url : '';
    var st = String(e.start_time || ''), et = String(e.end_time || '');
    o.start_time = TIME_RE_.test(st) ? st : '';
    o.end_time = o.start_time && TIME_RE_.test(et) && et > o.start_time ? et : '';
    o.students = e.students === true || e.students === 'true' ? 'true' : '';
    o.updated_at = new Date().toISOString();
    csWrite_(CS_EVENTS_SHEET, CS_EVENT_HEADERS, o);
    var changed = prev ? csEventDiff_(prev, o) : null;
    if (!prev || changed.length) csNotifySchedule_(cur ? 'edited' : 'added', o, changed, auth.email);
    return { result: 'success', event: csPublic_(o) };
  });
}
function csDeleteEvent_(body, auth) {
  return withLock_(function () {
    var e = csEvents_().filter(function (r) { return r.id === String(body.id || ''); })[0];
    if (!e) return { result: 'error', error: 'not_found' };
    if (auth.role !== 'owner' && normEmail_(e.tutor_email) !== auth.email) return csDenied_();
    csDelete_(CS_EVENTS_SHEET, CS_EVENT_HEADERS, e._row);
    csNotifySchedule_('removed', e, null, auth.email);
    return { result: 'success' };
  });
}

// ---------- owner: assignments, people ----------
function csSaveAssignment_(body) {
  var classId = String(body.classId || '');
  if (!ID_SAFE_RE.test(classId)) return { result: 'error', error: 'invalid_id' };
  var tutor = body.tutorEmail ? normEmail_(body.tutorEmail) : '';
  if (tutor && !csPeople_().some(function (p) { return normEmail_(p.email) === tutor && p.role !== 'viewer'; })) return { result: 'error', error: 'invalid_tutor' };
  return withLock_(function () {
    var cur = csRows_(CS_ASSIGN_SHEET, CS_ASSIGN_HEADERS).filter(function (r) { return String(r.class_id) === classId; })[0];
    if (!tutor) { if (cur) csDelete_(CS_ASSIGN_SHEET, CS_ASSIGN_HEADERS, cur._row); return { result: 'success' }; }
    var o = cur || { class_id: classId };
    o.tutor_email = tutor;
    csWrite_(CS_ASSIGN_SHEET, CS_ASSIGN_HEADERS, o);
    return { result: 'success' };
  });
}
function csSavePerson_(body, auth) {
  var p = body.person || {};
  var email = normEmail_(p.email);
  if (!EMAIL_RE.test(email)) return { result: 'error', error: 'invalid_email' };
  var role = String(p.role || '').toLowerCase();
  if (CS_ROLES.indexOf(role) < 0) return { result: 'error', error: 'invalid_role' };
  var discord = String(p.discord_user_id || '').trim();
  if (discord && !/^\d{5,25}$/.test(discord)) return { result: 'error', error: 'invalid_discord_id' };
  return withLock_(function () {
    var rows = csPeople_();
    var cur = rows.filter(function (r) { return normEmail_(r.email) === email; })[0];
    if (cur && cur.role === 'owner' && role !== 'owner' && rows.filter(function (r) { return r.role === 'owner'; }).length < 2) return { result: 'error', error: 'last_owner' };
    var o = cur || { email: email, added_by: auth.email, added_at: new Date().toISOString() };
    o.name = text_(String(p.name || '').trim().slice(0, 80)); o.role = role; o.discord_user_id = discord;
    csWrite_(CS_SCHEDULERS_SHEET, CS_SCHEDULER_HEADERS, o);
    return { result: 'success', person: csPublic_(o) };
  });
}
function csRemovePerson_(body, auth) {
  var email = normEmail_(body.email);
  if (email === auth.email) return { result: 'error', error: 'cannot_remove_self' };
  return withLock_(function () {
    var cur = csPeople_().filter(function (r) { return normEmail_(r.email) === email; })[0];
    if (!cur) return { result: 'error', error: 'not_found' };
    csDelete_(CS_SCHEDULERS_SHEET, CS_SCHEDULER_HEADERS, cur._row);
    return { result: 'success' };
  });
}

// ---------- iCal feed ----------
// doGet?action=ical&k=<token>[&open=1]. The token lives in Script Properties (CS_ICAL_TOKEN); rotating it breaks old links.
function csFeedToken_(rotate) {
  var props = PropertiesService.getScriptProperties();
  var t = props.getProperty('CS_ICAL_TOKEN');
  if (!t || rotate) {
    t = '';
    for (var i = 0; i < 32; i++) t += Math.floor(Math.random() * 36).toString(36);
    props.setProperty('CS_ICAL_TOKEN', t);
  }
  return t;
}
function csIcsText_(s) { return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function csIcsStamp_(iso) { return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }
function csIcsFold_(line) {
  var out = [];
  while (line.length > 74) { out.push(line.slice(0, 74)); line = ' ' + line.slice(74); }
  out.push(line);
  return out.join('\r\n');
}
function csIcal_(p) {
  var token = PropertiesService.getScriptProperties().getProperty('CS_ICAL_TOKEN');
  if (!token || !p.k || !safeEqual_(String(p.k), token)) return ContentService.createTextOutput('Not found').setMimeType(ContentService.MimeType.TEXT);
  var names = {};
  csPeople_().forEach(function (x) { names[normEmail_(x.email)] = x.name || String(x.email).split('@')[0]; });
  var slots = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
  var byId = {};
  slots.forEach(function (s) { byId[s.id] = s; });
  var now = csIcsStamp_(new Date().toISOString());
  var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ChemistryWorks//Chem Scheduler//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Chem Scheduler'];
  var ev = function (uid, start, end, summary, location, desc, allDay) {
    lines.push('BEGIN:VEVENT', 'UID:' + uid + '@chem-scheduler', 'DTSTAMP:' + now);
    if (allDay) { lines.push('DTSTART;VALUE=DATE:' + start.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + csAddDays_(end, 1).replace(/-/g, '')); }
    else { lines.push('DTSTART:' + csIcsStamp_(start), 'DTEND:' + csIcsStamp_(end)); }
    lines.push('SUMMARY:' + csIcsText_(summary));
    if (location) lines.push('LOCATION:' + csIcsText_(location));
    if (desc) lines.push('DESCRIPTION:' + csIcsText_(desc));
    lines.push('END:VEVENT');
  };
  // One event per session, listing everyone booked into it.
  var bySlot = {};
  csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).forEach(function (b) {
    if (b.status === 'booked' && byId[b.slot_id]) (bySlot[b.slot_id] = bySlot[b.slot_id] || []).push(b);
  });
  slots.forEach(function (s) {
    if (!csLive_(s)) return;
    var who = csTutorsOf_(s).map(function (t) { return names[t] || t; }).join(', ');
    var list = bySlot[s.id] || [];
    if (list.length) {
      ev(s.id, s.start, s.end, 'Tutoring: ' + (list.length === 1 ? list[0].student_name || list[0].student_email : list.length + ' students') + ' with ' + who, s.location,
        list.map(function (b) { return [(b.student_name ? b.student_name + ' ' : '') + '<' + b.student_email + '>', b.test_id ? 'After test ' + b.test_id : '', b.note].filter(String).join(' · '); }).join('\n'));
    } else if (p.open === '1') ev(s.id, s.start, s.end, 'Open slot: ' + who, s.location, '');
  });
  csEvents_().forEach(function (e) {
    ev(e.id, e.start_date, e.end_date, e.title + (e.tutor_email ? ' (' + (names[normEmail_(e.tutor_email)] || e.tutor_email) + ')' : ''), '', e.note, true);
  });
  lines.push('END:VCALENDAR');
  return ContentService.createTextOutput(lines.map(csIcsFold_).join('\r\n') + '\r\n').setMimeType(ContentService.MimeType.ICAL);
}

// ---------- Discord ----------
var CS_DISCORD_COLORS = { booked: 109998, moved: 13208082, cancelled: 11805475, atrisk: 12079114, schedule: 4872300, reminder: 8783 };
var CS_DISCORD_PROPS = { bookings: 'DISCORD_WEBHOOK_BOOKINGS', schedule: 'DISCORD_WEBHOOK_SCHEDULE', reminders: 'DISCORD_WEBHOOK_REMINDERS' };
// Posts one message to a channel webhook. Retries once; failures are logged and never thrown (bookings never wait on Discord).
// Send queued posts. Neighbours on the same channel without pings share one message (Discord allows 10 embeds each).
var CS_DISCORD_MAX_WAIT_ = 5;
function csFlushDiscord_(queue) {
  var q = queue || [];
  for (var i = 0; i < q.length; i++) {
    var cur = q[i], payload = cur.payload;
    while (i + 1 < q.length && q[i + 1].channel === cur.channel && !payload.content && !q[i + 1].payload.content
      && payload.embeds && q[i + 1].payload.embeds && payload.embeds.length + q[i + 1].payload.embeds.length <= 10) {
      payload = { embeds: payload.embeds.concat(q[i + 1].payload.embeds) }; i++;
    }
    csDiscord_(cur.channel, payload, true);
  }
}
function csDiscord_(channel, payload, now) {
  if (CS_DISCORD_QUEUE_ && !now) {
    if (!PropertiesService.getScriptProperties().getProperty(CS_DISCORD_PROPS[channel])) return false;
    CS_DISCORD_QUEUE_.push({ channel: channel, payload: payload });
    return true;
  }
  var url = PropertiesService.getScriptProperties().getProperty(CS_DISCORD_PROPS[channel]);
  if (!url) return false;
  payload.username = 'Chem Scheduler';
  var opts = { method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true };
  var last = '';
  for (var attempt = 0; attempt < 3; attempt++) {
    try {
      var res = UrlFetchApp.fetch(url, opts), code = res.getResponseCode();
      if (code >= 200 && code < 300) return true;
      last = 'HTTP ' + code + ' ' + String(res.getContentText() || '').slice(0, 300);
      if (code !== 429 && code < 500) break;
      // Rate limited: wait as long as Discord asks, but never more than CS_DISCORD_MAX_WAIT_ s: a longer wait is
      // not worth holding the request for, so give up (the error is logged) instead of retrying into another 429.
      var wait = 0;
      try { wait = Number(JSON.parse(res.getContentText()).retry_after) || 0; } catch (e) { /* not JSON (Cloudflare page) */ }
      var hdr = (res.getHeaders() || {})['Retry-After'] || (res.getHeaders() || {})['retry-after'];
      if (!wait && hdr) wait = Number(hdr) || 0;
      if (!wait) wait = 1;
      if (wait > CS_DISCORD_MAX_WAIT_) { last += ' (retry_after ' + wait + 's, not waited)'; break; }
      if (attempt < 2) Utilities.sleep(Math.max(wait, 0.5) * 1000);
    } catch (err) { last = String(err); }
  }
  try { getSheet_(ERRORS_SHEET, ERROR_HEADERS).appendRow([new Date(), 'backend:discord:' + channel, text_(('Error: ' + last).slice(0, 400)), '', 'apps-script']); } catch (e) { /* never throws */ }
  return false;
}
function csFmtWhen_(iso) { return Utilities.formatDate(new Date(iso), scriptTz_(), "EEE, MMM d 'at' h:mm a"); }
function csAdminLink_() {
  var site = PropertiesService.getScriptProperties().getProperty('SITE_URL') || 'https://workableprojects.github.io/ChemistryWorks/';
  return site.replace(/\/?$/, '/') + '?admin=true#scheduler';
}
// kind: booked | moved | cancelled. b = booking row, s = slot row.
function csNotifyBooking_(kind, b, s, extra) {
  var names = {};
  csPeople_().forEach(function (x) { names[normEmail_(x.email)] = x.name || x.email; });
  var cls = (classesCached_().filter(function (c) { return c.id === b.class_id; })[0] || {});
  var label = { booked: '🟢 New booking', moved: '🟡 Moved', cancelled: '🔴 Cancelled' }[kind];
  var fields = [
    { name: 'Student', value: String(b.student_name || b.student_email), inline: true },
    { name: 'Class', value: cls.name ? cls.name + (cls.period ? ' (P' + cls.period + ')' : '') : '—', inline: true },
    { name: csTutorsOf_(s).length > 1 ? 'Tutors' : 'Tutor', value: csJoinNames_(csTutorsOf_(s).map(function (t) { return names[t] || t; })), inline: true },
    { name: 'Length', value: Math.round((new Date(s.end) - new Date(s.start)) / 60000) + ' min', inline: true },
    { name: 'Where', value: String(s.location || '—'), inline: true }
  ];
  if (b.test_id) fields.push({ name: 'After', value: String(b.test_id), inline: true });
  if (b.note) fields.push({ name: 'Note', value: String(b.note).slice(0, 1000) });
  if (kind === 'cancelled' && b.cancel_reason) fields.push({ name: 'Reason', value: String(b.cancel_reason).slice(0, 500) });
  if (extra) fields.push({ name: 'Was', value: extra });
  var mail = 'mailto:' + encodeURIComponent(b.student_email) + '?subject=' + encodeURIComponent('Chem Scheduler: tutoring on ' + csFmtWhen_(s.start));
  fields.push({ name: 'Links', value: '[Email student](' + mail + ') · [Open in admin](' + csAdminLink_() + ')' });
  if (s.title) fields.unshift({ name: 'Session', value: String(s.title).slice(0, 200), inline: true });
  csDiscord_('bookings', csWithPings_({ embeds: [{ title: label + ' · ' + csFmtWhen_(s.start), color: CS_DISCORD_COLORS[kind], fields: fields }] }, kind === 'booked' ? csMentions_(csTutorsOf_(s)) : []));
}
// Event colors for Discord embeds (same palette as the calendar).
var CS_EVENT_HEX = { slate: 0x475569, red: 0xC2332B, orange: 0xC2410C, amber: 0xA16207, green: 0x15803D, teal: 0x0F766E, blue: 0x1D4ED8,
  indigo: 0x4338CA, purple: 0x7E22CE, pink: 0xBE185D };
var CS_EVENT_LABELS = { title: 'Name', type: 'Type', start_date: 'From', end_date: 'To', start_time: 'Starts', end_time: 'Ends', tutor_email: 'Applies to',
  location: 'Location', url: 'Link', color: 'Color', students: 'Shown to students', note: 'Note' };
var CS_TYPE_LABELS = { holiday: 'Holiday', dayoff: 'Day off', event: 'Event' };
function csNameOf_(email) {
  if (!email) return 'Everyone';
  var n = '';
  csPeople_().forEach(function (x) { if (normEmail_(x.email) === normEmail_(email)) n = x.name || ''; });
  return n || String(email).split('@')[0];
}
function csEventValue_(k, v) {
  v = v == null ? '' : String(v);
  if (k === 'type') return CS_TYPE_LABELS[v] || v;
  if (k === 'tutor_email') return csNameOf_(v);
  if (k === 'students') return v === 'true' ? 'Yes' : 'No';
  if (k === 'color') return v ? v.charAt(0).toUpperCase() + v.slice(1) : 'Default';
  if (k === 'start_date' || k === 'end_date') return v ? csFmtDate_(v) : '—';
  return v ? v.slice(0, 200) : '—';
}
// -> ['**Name:** Old → New', ...] for each field that changed.
function csEventDiff_(a, b) {
  var out = [];
  for (var k in CS_EVENT_LABELS) {
    if (String(a[k] == null ? '' : a[k]) === String(b[k] == null ? '' : b[k])) continue;
    out.push('**' + CS_EVENT_LABELS[k] + ':** ~~' + csEventValue_(k, a[k]) + '~~ → ' + csEventValue_(k, b[k]));
  }
  return out;
}
function csFmtDate_(ymd) {
  try { return Utilities.formatDate(new Date(ymd + 'T12:00:00Z'), 'UTC', 'EEE, MMM d'); } catch (e) { return ymd; }
}
function csEventWhen_(e) {
  var d = csFmtDate_(e.start_date) + (e.end_date && e.end_date !== e.start_date ? ' – ' + csFmtDate_(e.end_date) : '');
  return d + (e.start_time ? ' · ' + e.start_time + (e.end_time ? '–' + e.end_time : '') : ' · All day');
}
// Calendar event added, edited (with exactly what changed) or removed, and who did it.
function csNotifySchedule_(verb, e, changed, actor) {
  var labels = { added: 'New', edited: 'Updated', removed: 'Removed' };
  var effect = e.type === 'event' ? 'Calendar only: slots stay open.' : (e.type === 'holiday' || !e.tutor_email
    ? 'Slots for everyone on these days are hidden from students.' : 'Slots for ' + csNameOf_(e.tutor_email) + ' on these days are hidden from students.');
  var fields = [{ name: 'When', value: csEventWhen_(e), inline: true }, { name: 'Type', value: CS_TYPE_LABELS[e.type] || e.type, inline: true },
    { name: 'Applies to', value: csNameOf_(e.tutor_email), inline: true }];
  if (e.location) fields.push({ name: 'Location', value: String(e.location).slice(0, 200), inline: true });
  if (e.url) fields.push({ name: 'Link', value: String(e.url).slice(0, 500), inline: true });
  if (e.note && verb !== 'edited') fields.push({ name: 'Note', value: String(e.note).slice(0, 300) });
  var embed = { title: labels[verb] + ' ' + (CS_TYPE_LABELS[e.type] || 'event').toLowerCase() + ': ' + e.title,
    color: verb === 'removed' ? CS_DISCORD_COLORS.cancelled : (CS_EVENT_HEX[e.color] || CS_DISCORD_COLORS.schedule),
    description: verb === 'edited' && changed && changed.length ? 'What changed:\n' + changed.join('\n') : (verb === 'removed' ? 'This was taken off the calendar.' : effect),
    fields: fields, footer: { text: (verb === 'removed' ? 'Removed' : verb === 'edited' ? 'Edited' : 'Added') + ' by ' + csNameOf_(actor || '') },
    timestamp: new Date().toISOString() };
  if (e.url) embed.url = String(e.url);
  csDiscord_('schedule', { embeds: [embed] });
}
// Tutoring slots added, edited or removed on the calendar. One message per save.
function csNotifySlots_(lines, tutorEmail, actor) {
  if (!lines.length) return;
  var who = tutorEmail;
  csPeople_().forEach(function (x) { if (normEmail_(x.email) === normEmail_(tutorEmail)) who = x.name || x.email; });
  // Discord rejects an embed description over 4096 characters: keep whole lines up to ~3800 and say how many were left out.
  var shown = [], used = 0;
  for (var i = 0; i < lines.length && i < 20; i++) { if (used + lines[i].length + 1 > 3800 && shown.length) break; shown.push(lines[i]); used += lines[i].length + 1; }
  var desc = shown.join('\n') + (lines.length > shown.length ? '\n…and ' + (lines.length - shown.length) + ' more' : '');
  csDiscord_('schedule', { embeds: [{ title: 'Tutoring slots · ' + who, color: CS_DISCORD_COLORS.schedule, description: desc,
    footer: { text: 'Changed by ' + csNameOf_(actor || tutorEmail) + ' · ' + lines.length + ' change' + (lines.length === 1 ? '' : 's') }, timestamp: new Date().toISOString() }] });
}

// ---------- weekend reminder (hourly trigger, acts at the reminder hour on Saturday and Sunday) ----------
function csWeekendReminder() {
  resetRequest_();
  var p = csPolicies_();
  var now = new Date();
  if (Number(Utilities.formatDate(now, scriptTz_(), 'H')) !== Number(p.reminderHour)) return 'not_now';
  var dow = new Date(csLocalDate_(now.toISOString()) + 'T00:00:00Z').getUTCDay();
  if (dow !== 6 && dow !== 0) return 'weekday';
  var win = csWindow_();
  var counts = {};
  csPeople_().forEach(function (x) { if (x.role !== 'viewer') counts[normEmail_(x.email)] = { name: x.name || x.email, n: 0, booked: 0 }; });
  var booked = {};
  csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).forEach(function (b) { if (b.status === 'booked') booked[b.slot_id] = true; });
  var total = 0, totalBooked = 0;
  csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).forEach(function (s) {
    var d = csLocalDate_(s.start);
    if (s.status === 'cancelled' || d < win.from || d >= win.to) return;
    total++;
    if (booked[s.id]) totalBooked++;
    csTutorsOf_(s).forEach(function (t) { if (counts[t]) { counts[t].n++; if (booked[s.id]) counts[t].booked++; } });
  });
  if (dow === 0 && total > 0) return 'already_filled';
  var keys = Object.keys(counts);
  var list = keys.map(function (k) { var c = counts[k];
    return '**' + c.name + '**: ' + c.n + ' session' + (c.n === 1 ? '' : 's') + (c.n ? ' (' + c.booked + ' booked)' : ' (please add one if you can)'); });
  var zero = keys.filter(function (k) { return counts[k].n === 0; });
  var embeds = [{ title: 'Sessions for the week of ' + win.from, color: CS_DISCORD_COLORS.reminder,
    description: (list.join('\n') || 'No tutors yet.') + '\n\nTotal: ' + total + ' session' + (total === 1 ? '' : 's') + ', ' + totalBooked + ' booked.' }];
  var payload = csWithPings_({ embeds: embeds }, csMentions_(null));
  var zeroIds = csMentions_(zero);
  payload.content = (payload.content ? payload.content + '\n' : '') + 'Weekly tutoring summary for the week of ' + win.from + '.'
    + (zero.length ? '\n' + (zeroIds.length ? zeroIds.map(function (id) { return '<@' + id + '>'; }).join(' ') + ' ' : '')
      + 'You have no sessions yet this week: please add one if possible.' : '');
  csDiscord_('reminders', payload);
  return 'sent';
}

// ---------- at-risk students ----------
// A student is at risk with >= atRiskCount at-risk scores (below 70% or below the test's pass mark) in their last atRiskWindow submissions.
function csAtRiskAll_() {
  var p = csPolicies_();
  var r = sheetRows_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  var pass = {};
  var passOf = function (code) {
    if (!(code in pass)) { var t = readTest_(code); pass[code] = t && typeof t.passingPercent === 'number' ? t.passingPercent : null; }
    return pass[code];
  };
  var by = {};
  r.values.forEach(function (v) {
    var email = normEmail_(v[3]);
    var status = String(v[COL.STATUS - 1] || '');
    if (!email || status === STATUS_EXTRA || status === STATUS_CLOSED || status === STATUS_NOT_ROSTER) return;
    var fin = v[COL.FINAL_PCT - 1];
    var pct = fin === '' || fin === null ? num_(v[8], NaN) : num_(fin, NaN);
    if (!isFinite(pct)) return;
    (by[email] = by[email] || { name: String(v[2] || ''), list: [] }).list.push({ id: String(v[1]), at: iso_(v[0]), code: normalizeCode_(v[4]), title: String(v[5] || ''), pct: pct });
  });
  var out = [];
  Object.keys(by).forEach(function (email) {
    var recent = by[email].list.sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, p.atRiskWindow);
    var bad = recent.filter(function (s) { var pm = passOf(s.code); return s.pct < 70 || (pm !== null && s.pct < pm); });
    if (bad.length >= p.atRiskCount) out.push({ email: email, name: by[email].name, count: bad.length, latestId: bad[0].id, failed: bad.map(function (s) { return { code: s.code, title: s.title, pct: Math.round(s.pct * 10) / 10 }; }) });
  });
  return out;
}
function csAtRiskList_() {
  var list = csAtRiskAll_();
  var win = csWindow_();
  var slots = {};
  csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).forEach(function (s) { slots[s.id] = s; });
  var booked = {};
  csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).forEach(function (b) {
    var s = slots[b.slot_id];
    if (b.status === 'booked' && s && new Date(s.end) > new Date()) booked[normEmail_(b.student_email)] = s.start;
  });
  list.forEach(function (x) { x.bookedFor = booked[x.email] || ''; });
  return { result: 'success', students: list, window: win };
}
// Student side: { atRisk, latestId }. Posts a one-time Discord alert when the policy asks for it.
function csMyAtRisk_(who) {
  var me = csAtRiskAll_().filter(function (x) { return x.email === who.email; })[0];
  if (!me) return { result: 'success', atRisk: false };
  if (csPolicies_().atRiskDiscord) {
    var props = PropertiesService.getScriptProperties();
    var sent = parseJson_(props.getProperty('CS_ATRISK_SENT'), {}) || {};
    if (sent[who.email] !== me.latestId) {
      sent[who.email] = me.latestId;
      props.setProperty('CS_ATRISK_SENT', JSON.stringify(sent));
      csDiscord_('bookings', { embeds: [{ title: '🟠 At-risk student · ' + (me.name || me.email), color: CS_DISCORD_COLORS.atrisk,
        fields: [{ name: 'Recent low scores', value: me.failed.map(function (f) { return f.code + ' ' + f.pct + '%'; }).join(', ').slice(0, 1000) },
          { name: 'Links', value: '[Open in admin](' + csAdminLink_() + ')' }] }] });
    }
  }
  return { result: 'success', atRisk: true, latestId: me.latestId, count: me.count };
}

// Run once from the editor: creates the Chem Scheduler sheets (and fills Schedulers from Admins) and installs the reminder trigger.
// setup() does the same as part of the full setup; this one runs on its own if setup() stops early.
function setupChemScheduler() {
  resetRequest_();
  var made = [];
  [[CS_SCHEDULERS_SHEET, CS_SCHEDULER_HEADERS], [CS_ASSIGN_SHEET, CS_ASSIGN_HEADERS], [CS_SLOTS_SHEET, CS_SLOT_HEADERS],
    [CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS], [CS_EVENTS_SHEET, CS_EVENT_HEADERS]].forEach(function (s) { getSheet_(s[0], s[1]); made.push(s[0]); });
  if (typeof cspEnsureSheets_ === 'function') cspEnsureSheets_();
  var people = csPeople_();
  var hasTrigger = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'csWeekendReminder'; });
  if (!hasTrigger) ScriptApp.newTrigger('csWeekendReminder').timeBased().everyHours(1).create();
  var hasSession = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'cspSendReminders'; });
  if (!hasSession) ScriptApp.newTrigger('cspSendReminders').timeBased().everyHours(1).create();
  Logger.log('Chem Scheduler sheets ready: ' + made.join(', ') + '. Schedulers has ' + people.length + ' people. Reminder trigger ' + (hasTrigger ? 'already installed.' : 'installed.'));
  return made;
}

// ===================================================================================================================
// Chem Scheduler tutor program and workspace (#76, #93)
// ===================================================================================================================

// Chem Scheduler tutor program (#76) and tutor workspace (#93). Loaded with Code.gs; Code.gs routes cs* actions here
// (csHandleInner_ -> cspStudent_ / cspStaff_), the hourly trigger is cspSendReminders (see triggerList_), and the one-click
// cancel link is doGet?action=csCancelLink. Everything is prefixed csp / CSP_ to avoid clashes.
//
// Sheets (created on first use):
//   Waitlist       id, slot_id, student_email, student_name, topic, note, created_at, status (waiting | promoted | removed)
//   SessionLogs    slot_id, topics, teacher_note, logged_by, logged_at      (one row per session)
//   TutorProfiles  email, topics, onboarding, updated_at                    (strong topics, checklist state)
//   TutorResources id, topic, title, kind, url, note, created_by, created_at
// Bookings gained: topic, attendance (attended | late | no_show), feedback (yes | no), feedback_comment, reminded (d1,h1)
// Slots gained: series_id.

var CSP_WAIT_SHEET = 'Waitlist';
var CSP_WAIT_HEADERS = ['id', 'slot_id', 'student_email', 'student_name', 'topic', 'note', 'created_at', 'status'];
var CSP_LOG_SHEET = 'SessionLogs';
var CSP_LOG_HEADERS = ['slot_id', 'topics', 'teacher_note', 'logged_by', 'logged_at'];
var CSP_PROFILE_SHEET = 'TutorProfiles';
var CSP_PROFILE_HEADERS = ['email', 'topics', 'onboarding', 'updated_at'];
var CSP_RES_SHEET = 'TutorResources';
var CSP_RES_HEADERS = ['id', 'topic', 'title', 'kind', 'url', 'note', 'created_by', 'created_at'];
var CSP_ATTENDANCE = ['attended', 'late', 'no_show'];
var CSP_MAX_TOPICS = 40;
var CSP_MAX_TOPIC_LEN = 60;
var CSP_MIN_MAIL_QUOTA = 10;       // stop sending reminders below this many remaining MailApp sends
var CSP_D1_MIN_H = 23, CSP_D1_MAX_H = 25;   // "day before" reminder window (hours before the start); hourly trigger plus margin
var CSP_H1_MIN_H = 0.5, CSP_H1_MAX_H = 1.5; // "1 hour before" window
var CSP_STUDENT_ACTIONS_ = { csJoinWaitlist: 1, csLeaveWaitlist: 1, csFeedback: 1 };

// ---------- small helpers ----------
function cspTopicList_(v) {
  var raw = Array.isArray(v) ? v : String(v == null ? '' : v).split(/[,;\n]/);
  var out = [], seen = {};
  raw.forEach(function (t) {
    var s = text_(String(t == null ? '' : t).trim().replace(/\s+/g, ' ').slice(0, CSP_MAX_TOPIC_LEN));
    var k = s.toLowerCase();
    if (!s || seen[k] || out.length >= CSP_MAX_TOPICS) return;
    seen[k] = true; out.push(s);
  });
  return out;
}
function cspSameTopic_(a, b) { return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase() && String(a || '').trim() !== ''; }
function cspOnSlot_(auth, slot) { return auth.role === 'owner' || csTutorsOf_(slot).indexOf(auth.email) >= 0; }
function cspSlotsById_() { var m = {}; csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).forEach(function (s) { m[s.id] = s; }); return m; }
function cspNameOf_(email) { var n = ''; csPeople_().forEach(function (p) { if (normEmail_(p.email) === normEmail_(email)) n = p.name || ''; }); return n || String(email || '').split('@')[0]; }
function cspMinutes_(s) { return Math.round((new Date(s.end).getTime() - new Date(s.start).getTime()) / 60000); }
function cspIsAttended_(b) { return b.attendance === 'attended' || b.attendance === 'late'; }

// ---------- semester and no-show limit ----------
// The semester starts on the owner's `semester_start` date (when it is set and not in the future); otherwise on August 1 (months
// August to December) or January 1 (January to July) of the current year. -> 'yyyy-MM-dd'
function cspSemesterStart_(pol, todayYmd) {
  var today = todayYmd || csLocalDate_(new Date().toISOString());
  var set = pol && pol.semester_start ? String(pol.semester_start) : '';
  if (DATE_RE_.test(set) && set <= today) return set;
  var y = today.slice(0, 4), m = Number(today.slice(5, 7));
  return m >= 8 ? y + '-08-01' : y + '-01-01';
}
// No-shows for one student since the semester began. bookings and slotsById come from the sheets.
function cspNoShows_(email, bookings, slotsById, since) {
  var n = 0;
  bookings.forEach(function (b) {
    if (normEmail_(b.student_email) !== email || b.attendance !== 'no_show') return;
    var s = slotsById[b.slot_id];
    if (s && csLocalDate_(s.start) >= since) n++;
  });
  return n;
}
function cspNoShowState_(email, bookings, slotsById, pol) {
  var limit = Math.floor(num_(pol.no_show_limit, 3));
  var count = cspNoShows_(email, bookings, slotsById, cspSemesterStart_(pol));
  return { count: count, limit: limit, blocked: limit > 0 && count >= limit };
}

// ---------- mail ----------
// Sends one email through MailApp. Skips (with a line in the Errors sheet) when the daily quota is low. -> true when sent.
function cspMail_(to, subject, body) {
  if (!to || typeof MailApp === 'undefined') return false;
  try {
    var left = MailApp.getRemainingDailyQuota ? MailApp.getRemainingDailyQuota() : 100;
    if (left < CSP_MIN_MAIL_QUOTA) {
      getSheet_(ERRORS_SHEET, ERROR_HEADERS).appendRow([new Date(), 'backend:csp:mail', text_('Skipped: ' + left + ' emails left today (below ' + CSP_MIN_MAIL_QUOTA + ')'), '', 'apps-script']);
      return false;
    }
    MailApp.sendEmail({ to: to, subject: subject, body: body, name: 'Chem Scheduler' });
    return true;
  } catch (e) {
    try { getSheet_(ERRORS_SHEET, ERROR_HEADERS).appendRow([new Date(), 'backend:csp:mail', text_(('Error: ' + e).slice(0, 400)), '', 'apps-script']); } catch (e2) { /* never throws */ }
    return false;
  }
}

// ---------- signed cancel token ----------
function cspSecret_() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('CSP_SECRET');
  if (!s) {
    s = '';
    for (var i = 0; i < 48; i++) s += Math.floor(Math.random() * 36).toString(36);
    props.setProperty('CSP_SECRET', s);
  }
  return s;
}
function cspHex_(bytes) { return bytes.map(function (b) { return ((b < 0 ? b + 256 : b) + 256).toString(16).slice(1); }).join(''); }
function cspSig_(msg) { return cspHex_(Utilities.computeHmacSha256Signature(msg, cspSecret_())).slice(0, 32); }
// Token = <bookingId>.<expires seconds>.<signature>. It stops working at `expSec` (the session start).
function cspSign_(bookingId, expSec) {
  var base = String(bookingId) + '.' + Math.floor(expSec);
  return base + '.' + cspSig_(base);
}
// -> { ok: true, bookingId } | { ok: false, error: 'invalid' | 'expired' }
function cspVerify_(token, nowMs) {
  var parts = String(token || '').split('.');
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]{1,80}$/.test(parts[0]) || !/^\d{6,12}$/.test(parts[1])) return { ok: false, error: 'invalid' };
  var want = cspSig_(parts[0] + '.' + parts[1]);
  if (want.length !== parts[2].length) return { ok: false, error: 'invalid' };
  var diff = 0;
  for (var i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ parts[2].charCodeAt(i);
  if (diff !== 0) return { ok: false, error: 'invalid' };
  if ((nowMs === undefined ? new Date().getTime() : nowMs) >= Number(parts[1]) * 1000) return { ok: false, error: 'expired' };
  return { ok: true, bookingId: parts[0] };
}
function cspWebAppUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}
function cspCancelUrl_(b, s) {
  var base = cspWebAppUrl_();
  if (!base) return '';
  return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'action=csCancelLink&t=' + encodeURIComponent(cspSign_(b.id, new Date(s.start).getTime() / 1000));
}
function cspEsc_(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
// doGet?action=csCancelLink&t=<token>: shows a confirm page; the button (a GET form with confirm=1) cancels the booking.
// A plain link visit never cancels, so mail scanners that prefetch links can't cancel a booking.
function csCancelLink_(p) {
  var page = function (title, msg, extra) {
    var html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + cspEsc_(title) + '</title></head>'
      + '<body style="font-family:sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem"><h1 style="font-size:1.4rem">' + cspEsc_(title) + '</h1><p>' + cspEsc_(msg) + '</p>' + (extra || '') + '</body></html>';
    return typeof HtmlService !== 'undefined' ? HtmlService.createHtmlOutput(html).setTitle(title) : ContentService.createTextOutput(title + ': ' + msg);
  };
  var v = cspVerify_(p && p.t);
  if (!v.ok) return page(v.error === 'expired' ? 'This link has expired' : 'This link is not valid', v.error === 'expired' ? 'The session has already started, so it can no longer be cancelled here.' : 'Open Chem Scheduler and cancel from My sessions instead.');
  return withLock_(function () {
    var b = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).filter(function (x) { return x.id === v.bookingId; })[0];
    if (!b) return page('Booking not found', 'It may already have been removed.');
    if (b.status !== 'booked') return page('Already cancelled', 'This session is already cancelled. Nothing else to do.');
    if (!csPolicies_().studentCancel) return page('Cancelling is turned off', 'Talk to your tutor to cancel this session.');
    var slot = cspSlotsById_()[b.slot_id];
    if (String(p.confirm || '') !== '1') {
      var base = cspWebAppUrl_() || '';
      var form = '<form method="get" action="' + cspEsc_(base) + '" target="_top">'
        + '<input type="hidden" name="action" value="csCancelLink"><input type="hidden" name="t" value="' + cspEsc_(p.t) + '">'
        + '<input type="hidden" name="confirm" value="1"><button type="submit" style="font:inherit;padding:.6rem 1rem">Cancel this session</button></form>';
      return page('Cancel your tutoring session?', 'Your session' + (slot ? ' on ' + csFmtWhen_(slot.start) : '') + ' will be cancelled and the spot offered to the next student.', form);
    }
    var late = slot && new Date(slot.start).getTime() - new Date().getTime() < csPolicies_().cancelCutoffHours * 3600000;
    var res = csCancelBooking_({ bookingId: b.id, reason: late ? 'Cancelled by student from the reminder link (late)' : 'Cancelled by student from the reminder link' }, normEmail_(b.student_email));
    if (res.result === 'success' && typeof sisBump_ === 'function') sisBump_();
    return res.result === 'success' ? page('Session cancelled', 'Your tutoring session' + (slot ? ' on ' + csFmtWhen_(slot.start) : '') + ' is cancelled. Book another time in Chem Scheduler any time.')
      : page('Could not cancel', 'Open Chem Scheduler and cancel from My sessions instead.');
  });
}

// ---------- reminders ----------
// Which reminders are due for a booking? flags = comma list already sent ('d1,h1'). -> array of 'd1' | 'h1'.
// "d1" goes out about a day ahead (23 to 25 hours), "h1" about an hour ahead (30 to 90 minutes). A booking made less than
// 30 minutes ago gets none (it was just confirmed).
function cspReminderDue_(startMs, createdMs, nowMs, flags) {
  var have = String(flags || '').split(',');
  var hours = (startMs - nowMs) / 3600000;
  var out = [];
  if (createdMs && nowMs - createdMs < 30 * 60000) return out;
  if (hours >= CSP_D1_MIN_H && hours <= CSP_D1_MAX_H && have.indexOf('d1') < 0) out.push('d1');
  if (hours >= CSP_H1_MIN_H && hours <= CSP_H1_MAX_H && have.indexOf('h1') < 0) out.push('h1');
  return out;
}
// Hourly trigger. Emails students (when policy session_reminders is on) and posts the next hour's sessions to Discord.
function cspSendReminders() {
  resetRequest_();
  var pol = csPolicies_();
  if (pol.session_reminders === false) return { sent: 0, skipped: 'off' };
  var now = new Date().getTime();
  var slots = cspSlotsById_();
  var sent = 0, skippedQuota = 0;
  var soon = {};
  withLock_(function () {
    csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).forEach(function (b) {
      if (b.status !== 'booked') return;
      var s = slots[b.slot_id];
      if (!s || s.status === 'cancelled') return;
      var start = new Date(s.start).getTime();
      if (!(start > now) || start - now > 26 * 3600000) return;
      var due = cspReminderDue_(start, new Date(b.created_at).getTime(), now, b.reminded);
      if (!due.length) return;
      var kind = due[due.length - 1];
      var cancel = pol.studentCancel ? cspCancelUrl_(b, s) : '';
      var when = csFmtWhen_(s.start);
      var lines = ['Hi ' + String(b.student_name || '').split(' ')[0] + ',', '',
        kind === 'd1' ? 'A reminder that you have tutoring tomorrow.' : 'Your tutoring session starts in about an hour.', '',
        'When: ' + when, 'Where: ' + (s.location || 'to be confirmed'), cspMinutes_(s) + ' minutes'];
      if (b.topic || b.note) lines.push('Topic: ' + String(b.topic || b.note).slice(0, 200));
      if (cancel) lines.push('', 'Cannot make it? Cancel in one click until the session starts:', cancel);
      var ok = cspMail_(b.student_email, 'Tutoring ' + (kind === 'd1' ? 'tomorrow' : 'in about an hour') + ': ' + when, lines.join('\n'));
      if (ok) {
        sent++;
        b.reminded = String(b.reminded || '').split(',').filter(Boolean).concat(due).join(',');
        csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, b);
      } else skippedQuota++;
      if (kind === 'h1') soon[s.id] = (soon[s.id] || []).concat([String(b.student_name || b.student_email) + (b.topic ? ' (' + b.topic + ')' : '')]);
    });
  });
  var ids = Object.keys(soon);
  if (ids.length) {
    var fields = ids.map(function (id) {
      var s = slots[id];
      return { name: csFmtWhen_(s.start) + (s.location ? ' · ' + s.location : ''), value: soon[id].join(', ').slice(0, 900) + '\nTutors: ' + csJoinNames_(csTutorsOf_(s).map(cspNameOf_)) };
    }).slice(0, 20);
    var tutors = [];
    ids.forEach(function (id) { tutors = tutors.concat(csTutorsOf_(slots[id])); });
    csDiscord_('reminders', csWithPings_({ embeds: [{ title: 'Tutoring in about an hour', color: CS_DISCORD_COLORS.reminder, fields: fields }] }, csMentions_(tutors)));
  }
  return { sent: sent, skipped: skippedQuota };
}

// email -> strong topics (from TutorProfiles).
function cspStrongTopics_() {
  var m = {};
  csRows_(CSP_PROFILE_SHEET, CSP_PROFILE_HEADERS).forEach(function (r) { m[normEmail_(r.email)] = cspTopicList_(r.topics); });
  return m;
}

// ---------- waitlist ----------
function cspWaitRows_() { return csRows_(CSP_WAIT_SHEET, CSP_WAIT_HEADERS); }
// This week's window containing a date (Saturday to Friday), like csWindow_ but for any local date.
function cspWindowOf_(ymd) {
  var dow = new Date(ymd + 'T00:00:00Z').getUTCDay();
  var from = csAddDays_(ymd, -((dow + 1) % 7));
  return { from: from, to: csAddDays_(from, 7) };
}
// Fills free places on `slot` from its waitlist, first come first served. Runs under the lock (called from cancel and slot save).
// A waiting student who can no longer take the place (already booked then, at the weekly limit, over the no-show limit) is skipped
// and dropped from the list. -> array of promoted booking rows.
function cspPromote_(slot) {
  var waiting = cspWaitRows_().filter(function (w) { return w.slot_id === slot.id && w.status === 'waiting'; })
    .sort(function (a, b) { return String(a.created_at) < String(b.created_at) ? -1 : 1; });
  if (!waiting.length || !csLive_(slot) || new Date(slot.start).getTime() <= new Date().getTime()) return [];
  if (csBlocked_(slot, csEvents_())) return [];
  var pol = csPolicies_();
  var slotsById = cspSlotsById_();
  var all = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
  var cap = Number(slot.capacity) || 0;
  var count = csCounts_(all)[slot.id] || 0;
  var win = cspWindowOf_(csLocalDate_(slot.start));
  var promoted = [];
  for (var i = 0; i < waiting.length; i++) {
    if (cap > 0 && count >= cap) break;
    var w = waiting[i];
    var email = normEmail_(w.student_email);
    var mine = all.filter(function (b) { return normEmail_(b.student_email) === email && b.status === 'booked' && slotsById[b.slot_id]; });
    var dup = mine.some(function (b) { var s = slotsById[b.slot_id]; return b.slot_id === slot.id || (s.start === slot.start && s.end === slot.end); });
    var inWin = mine.filter(function (b) { var d = csLocalDate_(slotsById[b.slot_id].start); return d >= win.from && d < win.to; }).length;
    var ns = cspNoShowState_(email, all, slotsById, pol);
    w.status = dup || inWin >= pol.maxPerWindow || ns.blocked ? 'removed' : 'promoted';
    csWrite_(CSP_WAIT_SHEET, CSP_WAIT_HEADERS, w);
    if (w.status !== 'promoted') continue;
    var cls = csClassOf_(email);
    var b = { id: newId_('bk'), slot_id: slot.id, student_email: email, student_name: w.student_name, class_id: cls ? cls.id : '', test_id: '', note: w.note,
      status: 'booked', created_at: new Date().toISOString(), cancelled_by: '', cancel_reason: '', topic: w.topic };
    csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, b);
    all.push(b); count++;
    promoted.push(b);
    csNotifyBooking_('booked', b, slot, 'Moved up from the waitlist');
    cspMail_(email, 'You got a spot: tutoring on ' + csFmtWhen_(slot.start), 'Hi ' + String(w.student_name || '').split(' ')[0] + ',\n\nA place opened up and you are now booked for tutoring on '
      + csFmtWhen_(slot.start) + (slot.location ? ' at ' + slot.location : '') + '. You can see or cancel it under My sessions in Chem Scheduler.');
  }
  return promoted;
}
function cspJoinWaitlist_(body, who) {
  var start = String(body.start || ''), end = String(body.end || '');
  if (!start || !end || isNaN(new Date(start)) || isNaN(new Date(end))) return { result: 'error', error: 'invalid_time' };
  var topic = text_(String(body.topic || '').trim().slice(0, 80));
  var note = text_(String(body.note || '').slice(0, 500));
  return withLock_(function () {
    var win = csWindow_(), events = csEvents_();
    var slots = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
    var all = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
    var counts = csCounts_(all);
    var slotsById = {};
    slots.forEach(function (s) { slotsById[s.id] = s; });
    var pol = csPolicies_();
    var ns = cspNoShowState_(who.email, all, slotsById, pol);
    if (ns.blocked) return { result: 'error', error: 'no_show_limit', limit: ns.limit, count: ns.count };
    var atTime = slots.filter(function (s) {
      return s.start === start && s.end === end && csLive_(s) && new Date(s.start).getTime() > new Date().getTime()
        && csLocalDate_(s.start) >= win.from && csLocalDate_(s.start) < win.to && !csBlocked_(s, events);
    });
    if (!atTime.length) return { result: 'error', error: 'slot_taken' };
    var full = atTime.filter(function (s) { var cap = Number(s.capacity) || 0; return cap > 0 && (counts[s.id] || 0) >= cap; });
    if (full.length < atTime.length) return { result: 'error', error: 'slot_open' };
    var waiting = cspWaitRows_().filter(function (w) { return w.status === 'waiting'; });
    if (waiting.some(function (w) { return normEmail_(w.student_email) === who.email && slotsById[w.slot_id] && slotsById[w.slot_id].start === start && slotsById[w.slot_id].end === end; })) {
      return { result: 'error', error: 'already_waitlisted' };
    }
    if (all.some(function (b) { return normEmail_(b.student_email) === who.email && b.status === 'booked' && slotsById[b.slot_id] && slotsById[b.slot_id].start === start && slotsById[b.slot_id].end === end; })) {
      return { result: 'error', error: 'already_booked' };
    }
    var cls = csClassOf_(who.email);
    var own = csTutorFor_(cls ? cls.id : '');
    var pick = full.filter(function (s) { return own && csTutorsOf_(s).indexOf(own) >= 0; })[0]
      || full.slice().sort(function (x, y) {
        var wx = waiting.filter(function (w) { return w.slot_id === x.id; }).length, wy = waiting.filter(function (w) { return w.slot_id === y.id; }).length;
        return wx - wy;
      })[0];
    var row = { id: newId_('wl'), slot_id: pick.id, student_email: who.email, student_name: text_(who.name || ''), topic: topic, note: note,
      created_at: new Date().toISOString(), status: 'waiting' };
    csWrite_(CSP_WAIT_SHEET, CSP_WAIT_HEADERS, row);
    return { result: 'success', waitlist: { id: row.id, start: pick.start, end: pick.end } };
  });
}
function cspLeaveWaitlist_(body, who) {
  return withLock_(function () {
    var w = cspWaitRows_().filter(function (x) { return x.id === String(body.id || ''); })[0];
    if (!w || normEmail_(w.student_email) !== who.email) return { result: 'error', error: 'not_found' };
    if (w.status === 'waiting') { w.status = 'removed'; csWrite_(CSP_WAIT_SHEET, CSP_WAIT_HEADERS, w); }
    return { result: 'success' };
  });
}
// A student's waiting entries (for csGetWeek): [{ id, start, end }].
function cspWaitlistFor_(email, slotsById) {
  return cspWaitRows_().filter(function (w) { return w.status === 'waiting' && normEmail_(w.student_email) === email && slotsById[w.slot_id]; })
    .map(function (w) { var s = slotsById[w.slot_id]; return { id: w.id, start: s.start, end: s.end }; });
}
// Slot deleted: drop its waiting entries.
function cspDropWaiting_(slotIds) {
  var set = {};
  slotIds.forEach(function (id) { set[id] = 1; });
  cspWaitRows_().forEach(function (w) { if (w.status === 'waiting' && set[w.slot_id]) { w.status = 'removed'; csWrite_(CSP_WAIT_SHEET, CSP_WAIT_HEADERS, w); } });
}

// ---------- student feedback ----------
function cspFeedback_(body, who) {
  var helpful = body.helpful === true || body.helpful === 'yes' ? 'yes' : (body.helpful === false || body.helpful === 'no' ? 'no' : '');
  if (!helpful) return { result: 'error', error: 'invalid_feedback' };
  var comment = text_(String(body.comment || '').trim().slice(0, 500));
  return withLock_(function () {
    var b = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).filter(function (x) { return x.id === String(body.bookingId || ''); })[0];
    if (!b || normEmail_(b.student_email) !== who.email) return { result: 'error', error: 'not_found' };
    if (!cspIsAttended_(b)) return { result: 'error', error: 'not_attended' };
    b.feedback = helpful; b.feedback_comment = comment;
    csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, b);
    return { result: 'success' };
  });
}
function cspStudent_(a, body, who) {
  if (a === 'csJoinWaitlist') return cspJoinWaitlist_(body, who);
  if (a === 'csLeaveWaitlist') return cspLeaveWaitlist_(body, who);
  return cspFeedback_(body, who);
}

// ---------- session notes ----------
function cspLogOf_(slotId) { return csRows_(CSP_LOG_SHEET, CSP_LOG_HEADERS).filter(function (r) { return r.slot_id === slotId; })[0] || null; }
function cspLogSession_(body, auth) {
  var slotId = String(body.slotId || '');
  var topics = cspTopicList_(body.topics).slice(0, 10);
  var note = text_(String(body.teacherNote || '').trim().slice(0, 1000));
  var att = body.attendance && typeof body.attendance === 'object' ? body.attendance : {};
  return withLock_(function () {
    var slot = cspSlotsById_()[slotId];
    if (!slot) return { result: 'error', error: 'not_found' };
    if (!cspOnSlot_(auth, slot)) return csDenied_();
    if (new Date(slot.start).getTime() > new Date().getTime()) return { result: 'error', error: 'too_early' };
    var bookings = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).filter(function (b) { return b.slot_id === slotId && b.status === 'booked'; });
    var byId = {};
    bookings.forEach(function (b) { byId[b.id] = b; });
    for (var id in att) {
      if (!byId[id]) return { result: 'error', error: 'not_found', bookingId: id };
      if (att[id] !== '' && CSP_ATTENDANCE.indexOf(att[id]) < 0) return { result: 'error', error: 'invalid_attendance', bookingId: id };
    }
    for (var k in att) {
      if (String(byId[k].attendance || '') !== att[k]) { byId[k].attendance_by = auth.email; byId[k].attendance_at = new Date().toISOString(); }
      byId[k].attendance = att[k];
      csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, byId[k]);
    }
    var cur = cspLogOf_(slotId);
    var o = cur || { slot_id: slotId };
    o.topics = topics.join(', '); o.teacher_note = note; o.logged_by = auth.email; o.logged_at = new Date().toISOString();
    csWrite_(CSP_LOG_SHEET, CSP_LOG_HEADERS, o);
    return { result: 'success', log: csPublic_(o), bookings: bookings.map(function (b) { return { id: b.id, attendance: b.attendance }; }) };
  });
}

// Attendance from the Chem Scheduler inspector (9.0 ChemSIS). Any owner or tutor may mark any session (not only the session's tutors),
// only for booked (not cancelled) students and only once the session has started. '' clears. Body: {bookingId, attendance} or {slotId, marks:[{bookingId, attendance}]}.
function cspMarkAttendance_(body, auth) {
  var marks;
  if (Array.isArray(body.marks)) marks = body.marks;
  else if (body.bookingId) marks = [{ bookingId: body.bookingId, attendance: body.attendance }];
  else return { result: 'error', error: 'invalid_request' };
  if (!marks.length || marks.length > 500) return { result: 'error', error: 'invalid_request' };
  var vals = [];
  for (var i = 0; i < marks.length; i++) {
    var m = marks[i] || {};
    var v = m.attendance === undefined || m.attendance === null ? '' : String(m.attendance);
    if (v !== '' && CSP_ATTENDANCE.indexOf(v) < 0) return { result: 'error', error: 'invalid_attendance', bookingId: String(m.bookingId || '') };
    vals.push(v);
  }
  return withLock_(function () {
    var all = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
    var byId = {};
    all.forEach(function (b) { byId[b.id] = b; });
    var slots = cspSlotsById_();
    var now = new Date().getTime();
    var wantSlot = body.slotId ? String(body.slotId) : '';
    var rows = [];
    for (var j = 0; j < marks.length; j++) {
      var id = String((marks[j] || {}).bookingId || '');
      var b = byId[id];
      if (!b || (wantSlot && b.slot_id !== wantSlot)) return { result: 'error', error: 'not_found', bookingId: id };
      if (b.status !== 'booked') return { result: 'error', error: 'booking_cancelled', bookingId: id };
      var slot = slots[b.slot_id];
      if (!slot) return { result: 'error', error: 'not_found', bookingId: id };
      if (new Date(slot.start).getTime() > now) return { result: 'error', error: 'too_early', bookingId: id };
      rows.push(b);
    }
    var at = new Date().toISOString();
    var out = [];
    rows.forEach(function (b, n) {
      if (String(b.attendance || '') !== vals[n]) { b.attendance = vals[n]; b.attendance_by = auth.email; b.attendance_at = at; csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, b); }
      out.push({ id: b.id, attendance: b.attendance, attendance_by: b.attendance_by || '', attendance_at: b.attendance_at || '' });
    });
    return { result: 'success', bookings: out };
  });
}

// ---------- tutor workspace ----------
// Per-student prep: recent scores on the topic and up to 5 missed questions. Only when the owner turned on share_scores_with_tutors.
function cspTopicTagIds_(topic) {
  var map = tagMap_(readTagRows_());
  var ids = {};
  Object.keys(map).forEach(function (id) {
    var t = map[id], hops = 0;
    while (t && t.mergedInto && map[t.mergedInto] && hops++ < 5) t = map[t.mergedInto];
    if (t && !t.deletedAt && cspSameTopic_(t.name, topic)) ids[id] = 1;
  });
  return ids;
}
function cspPrep_(email, topic, cache) {
  var out = { topic: topic, recent: [], missed: [] };
  if (!topic) return out;
  var key = 'tags:' + String(topic).toLowerCase();
  var tagIds = cache[key] || (cache[key] = cspTopicTagIds_(topic));
  if (!Object.keys(tagIds).length) return out;
  var r = sheetRows_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  var mine = r.values.filter(function (v) {
    var st = String(v[COL.STATUS - 1] || '');
    return normEmail_(v[3]) === email && st !== STATUS_EXTRA && st !== STATUS_CLOSED && st !== STATUS_NOT_ROSTER;
  }).sort(function (a, b) { return iso_(a[0]) < iso_(b[0]) ? 1 : -1; }).slice(0, 12);
  mine.forEach(function (v) {
    var code = normalizeCode_(v[4]);
    var qmap = cache['test:' + code];
    if (!qmap) {
      qmap = {};
      var t = readTest_(code);
      (t && Array.isArray(t.questions) ? t.questions : []).forEach(function (q) {
        if (q && q.id !== undefined && Array.isArray(q.tags) && q.tags.some(function (x) { return tagIds[String(x)]; })) qmap[String(q.id)] = String(q.text || q.prompt || q.id).slice(0, 160);
      });
      cache['test:' + code] = qmap;
    }
    if (!Object.keys(qmap).length) return;
    var responses = parseJson_(v[COL.RESPONSES - 1], []) || [];
    var grades = parseJson_(v[COL.GRADES - 1], {}) || {};
    var e = 0, p = 0;
    responses.forEach(function (resp) {
      if (!resp || resp.questionId === undefined || qmap[String(resp.questionId)] === undefined) return;
      var graded = Object.prototype.hasOwnProperty.call(grades, resp.questionId);
      if (resp.needsGrading && !graded) return;
      var poss = Math.max(0, num_(resp.pointsPossible));
      if (!poss) return;
      var earned = Math.min(poss, Math.max(0, graded ? num_(grades[resp.questionId]) : num_(resp.pointsEarned)));
      e += earned; p += poss;
      if (earned < poss && out.missed.length < 5) out.missed.push({ test: String(v[5] || code), question: qmap[String(resp.questionId)], earned: earned, possible: poss });
    });
    if (p > 0 && out.recent.length < 5) out.recent.push({ test: String(v[5] || code), at: iso_(v[0]), pct: Math.round((e / p) * 1000) / 10 });
  });
  return out;
}
// Sessions a tutor leads or joins (owner: all) from 7 days ago to 14 days ahead, with their students, logs and (if allowed) prep.
function cspWorkspace_(body, auth) {
  var pol = csPolicies_();
  var now = new Date().getTime();
  var from = now - 7 * 86400000, to = now + 14 * 86400000;
  var slots = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).filter(function (s) {
    var t = new Date(s.start).getTime();
    return csLive_(s) && t >= from && t <= to && (body.slotId ? s.id === String(body.slotId) : true) && cspOnSlot_(auth, s);
  }).sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  var bookings = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
  var logs = {};
  csRows_(CSP_LOG_SHEET, CSP_LOG_HEADERS).forEach(function (l) { logs[l.slot_id] = csPublic_(l); });
  var share = pol.share_scores_with_tutors === true;
  var cache = {};
  var sessions = slots.map(function (s) {
    var o = csSlotOut_(s);
    var studs = bookings.filter(function (b) { return b.slot_id === s.id && b.status === 'booked'; }).map(function (b) {
      var st = { bookingId: b.id, email: normEmail_(b.student_email), name: b.student_name || b.student_email, topic: String(b.topic || ''), note: String(b.note || ''),
        attendance: String(b.attendance || ''), feedback: String(b.feedback || '') };
      if (share) st.prep = cspPrep_(st.email, st.topic, cache);
      return st;
    });
    return { slot: o, students: studs, log: logs[s.id] || null };
  });
  return { result: 'success', sessions: sessions, sharesScores: share, topics: pol.topics };
}
// Repeat students and their history, for the tutor's own sessions (owner: every session).
function cspMyStudents_(auth) {
  var slotsById = cspSlotsById_();
  var logs = {};
  csRows_(CSP_LOG_SHEET, CSP_LOG_HEADERS).forEach(function (l) { logs[l.slot_id] = l; });
  var by = {};
  csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).forEach(function (b) {
    var s = slotsById[b.slot_id];
    if (!s || b.status !== 'booked' || !cspOnSlot_(auth, s)) return;
    var email = normEmail_(b.student_email);
    var st = by[email] = by[email] || { email: email, name: b.student_name || email, sessions: [] };
    var log = logs[s.id];
    st.sessions.push({ bookingId: b.id, start: s.start, end: s.end, location: s.location || '', topic: String(b.topic || ''), note: String(b.note || ''), attendance: String(b.attendance || ''),
      feedback: String(b.feedback || ''), logTopics: log ? String(log.topics || '') : '', teacherNote: log ? String(log.teacher_note || '') : '', tutors: csTutorsOf_(s).map(cspNameOf_) });
  });
  var now = new Date().getTime();
  var list = Object.keys(by).map(function (k) {
    var st = by[k];
    st.sessions.sort(function (a, b) { return a.start < b.start ? 1 : -1; });
    var past = st.sessions.filter(function (x) { return new Date(x.end).getTime() <= now; });
    st.total = st.sessions.length;
    st.attended = st.sessions.filter(function (x) { return x.attendance === 'attended' || x.attendance === 'late'; }).length;
    st.noShows = st.sessions.filter(function (x) { return x.attendance === 'no_show'; }).length;
    st.repeat = past.length >= 2 || st.total >= 2;
    st.last = st.sessions[0].start;
    return st;
  }).sort(function (a, b) { return (b.repeat ? 1 : 0) - (a.repeat ? 1 : 0) || (a.last < b.last ? 1 : -1); });
  return { result: 'success', students: list };
}

// ---------- volunteer hours ----------
// Sessions with at least one attended or late student count toward each tutor on the session (lead and co-tutors).
// -> { semesterStart, tutors: [{ email, name, sessions, minutes, semester: { sessions, minutes }, months: [{ month, sessions, minutes }], rows: [...] }] }
function cspHours_(slots, bookings, people, pol, nowMs) {
  var since = cspSemesterStart_(pol, csLocalDate_(new Date(nowMs).toISOString()));
  var attendedSlot = {};
  bookings.forEach(function (b) { if (b.status === 'booked' && cspIsAttended_(b)) attendedSlot[b.slot_id] = (attendedSlot[b.slot_id] || 0) + 1; });
  var names = {};
  people.forEach(function (p) { names[normEmail_(p.email)] = p.name || String(p.email).split('@')[0]; });
  var by = {};
  slots.forEach(function (s) {
    if (!csLive_(s) || !attendedSlot[s.id] || new Date(s.start).getTime() > nowMs) return;
    var day = csLocalDate_(s.start), mins = cspMinutes_(s);
    csTutorsOf_(s).forEach(function (t) {
      var o = by[t] = by[t] || { email: t, name: names[t] || t.split('@')[0], sessions: 0, minutes: 0, semester: { sessions: 0, minutes: 0 }, monthMap: {}, rows: [] };
      var m = o.monthMap[day.slice(0, 7)] = o.monthMap[day.slice(0, 7)] || { month: day.slice(0, 7), sessions: 0, minutes: 0 };
      o.sessions++; o.minutes += mins; m.sessions++; m.minutes += mins;
      if (day >= since) { o.semester.sessions++; o.semester.minutes += mins; }
      o.rows.push({ date: day, start: s.start, end: s.end, minutes: mins, location: s.location || '', students: attendedSlot[s.id] });
    });
  });
  var tutors = Object.keys(by).map(function (k) {
    var o = by[k];
    o.months = Object.keys(o.monthMap).sort().map(function (mk) { return o.monthMap[mk]; });
    delete o.monthMap;
    o.rows.sort(function (a, b) { return a.start < b.start ? -1 : 1; });
    return o;
  }).sort(function (a, b) { return a.name < b.name ? -1 : 1; });
  return { semesterStart: since, tutors: tutors };
}
function cspHoursAction_(auth) {
  var h = cspHours_(csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS), csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS), csPeople_(), csPolicies_(), new Date().getTime());
  if (auth.role !== 'owner') h.tutors = h.tutors.filter(function (t) { return t.email === auth.email; });
  return { result: 'success', semesterStart: h.semesterStart, tutors: h.tutors, me: auth.email };
}

// ---------- profile, onboarding ----------
function cspProfile_(email) {
  var r = csRows_(CSP_PROFILE_SHEET, CSP_PROFILE_HEADERS).filter(function (x) { return normEmail_(x.email) === email; })[0];
  var ob = r ? parseJson_(r.onboarding, {}) || {} : {};
  return { topics: r ? cspTopicList_(r.topics) : [], onboarding: { dismissed: ob.dismissed === true, done: Array.isArray(ob.done) ? ob.done.filter(function (x) { return /^[a-z_]{1,30}$/.test(String(x)); }).slice(0, 12) : [] } };
}
function cspSaveProfile_(body, auth) {
  return withLock_(function () {
    var cur = csRows_(CSP_PROFILE_SHEET, CSP_PROFILE_HEADERS).filter(function (x) { return normEmail_(x.email) === auth.email; })[0];
    var o = cur || { email: auth.email };
    var was = cspProfile_(auth.email);
    if (body.topics !== undefined) o.topics = cspTopicList_(body.topics).join(', ');
    if (body.onboarding && typeof body.onboarding === 'object') {
      var done = Array.isArray(body.onboarding.done) ? body.onboarding.done.map(String).filter(function (x) { return /^[a-z_]{1,30}$/.test(x); }).slice(0, 12) : was.onboarding.done;
      o.onboarding = JSON.stringify({ dismissed: body.onboarding.dismissed === undefined ? was.onboarding.dismissed : body.onboarding.dismissed === true, done: done });
    }
    o.updated_at = new Date().toISOString();
    csWrite_(CSP_PROFILE_SHEET, CSP_PROFILE_HEADERS, o);
    return { result: 'success', profile: cspProfile_(auth.email) };
  });
}

// ---------- resource library ----------
function cspListResources_() {
  return { result: 'success', resources: csRows_(CSP_RES_SHEET, CSP_RES_HEADERS).map(csPublic_).sort(function (a, b) { return String(a.topic).toLowerCase() < String(b.topic).toLowerCase() ? -1 : 1; }) };
}
function cspSaveResource_(body, auth) {
  var r = body.resource || {};
  var title = text_(String(r.title || '').trim().slice(0, 120));
  if (!title) return { result: 'error', error: 'missing_title' };
  var kind = ['link', 'note', 'practice'].indexOf(String(r.kind)) >= 0 ? String(r.kind) : 'link';
  var url = String(r.url || '').trim();
  if (url && !/^https:\/\/[^\s"'<>]{1,500}$/i.test(url)) return { result: 'error', error: 'invalid_url' };
  if (kind === 'link' && !url) return { result: 'error', error: 'invalid_url' };
  return withLock_(function () {
    var cur = r.id ? csRows_(CSP_RES_SHEET, CSP_RES_HEADERS).filter(function (x) { return x.id === String(r.id); })[0] : null;
    if (r.id && !cur) return { result: 'error', error: 'not_found' };
    var o = cur || { id: newId_('rs'), created_by: auth.email, created_at: new Date().toISOString() };
    o.topic = cspTopicList_([r.topic])[0] || ''; o.title = title; o.kind = kind; o.url = url; o.note = text_(String(r.note || '').trim().slice(0, 1000));
    csWrite_(CSP_RES_SHEET, CSP_RES_HEADERS, o);
    return { result: 'success', resource: csPublic_(o) };
  });
}
function cspDeleteResource_(body) {
  return withLock_(function () {
    var r = csRows_(CSP_RES_SHEET, CSP_RES_HEADERS).filter(function (x) { return x.id === String(body.id || ''); })[0];
    if (!r) return { result: 'error', error: 'not_found' };
    csDelete_(CSP_RES_SHEET, CSP_RES_HEADERS, r._row);
    return { result: 'success' };
  });
}

// ---------- analytics (owner) ----------
// Monday-based week label for a local date.
function cspWeekOf_(ymd) {
  var dow = new Date(ymd + 'T00:00:00Z').getUTCDay();
  return csAddDays_(ymd, -((dow + 6) % 7));
}
// pct changes: attended vs not, per class, around the first attended session. subs: { email: [{ at: ms, pct }] }.
// firstAttended: { email: ms }. classOf: { email: classId }. -> { attended: { n, avgChange }, notAttended: { n, avgChange } }
function cspScoreChange_(subs, firstAttended, classOf) {
  var avg = function (xs) { return xs.length ? xs.reduce(function (a, b) { return a + b; }, 0) / xs.length : null; };
  var cutoffByClass = {};
  Object.keys(firstAttended).forEach(function (e) {
    var c = classOf[e] || '';
    if (cutoffByClass[c] === undefined || firstAttended[e] < cutoffByClass[c]) cutoffByClass[c] = firstAttended[e];
  });
  var res = { attended: [], notAttended: [] };
  Object.keys(subs).forEach(function (e) {
    var att = firstAttended[e] !== undefined;
    var cutoff = att ? firstAttended[e] : cutoffByClass[classOf[e] || ''];
    if (cutoff === undefined) return;
    var list = subs[e].slice().sort(function (a, b) { return a.at - b.at; });
    var before = list.filter(function (x) { return x.at < cutoff; }).slice(-3).map(function (x) { return x.pct; });
    var after = list.filter(function (x) { return x.at >= cutoff; }).slice(0, 3).map(function (x) { return x.pct; });
    if (!before.length || !after.length) return;
    (att ? res.attended : res.notAttended).push(avg(after) - avg(before));
  });
  var fin = function (xs) { var m = avg(xs); return { n: xs.length, avgChange: m === null ? null : Math.round(m * 10) / 10 }; };
  return { attended: fin(res.attended), notAttended: fin(res.notAttended) };
}
function cspAnalytics_() {
  var slotsById = cspSlotsById_();
  var bookings = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
  var now = new Date().getTime();
  var weeks = {}, topics = {}, att = 0, nos = 0, firstAttended = {}, classOf = {};
  bookings.forEach(function (b) {
    var s = slotsById[b.slot_id];
    if (!s || b.status !== 'booked') return;
    var email = normEmail_(b.student_email);
    if (b.class_id) classOf[email] = b.class_id;
    var t = new Date(s.start).getTime();
    if (t > now) return;
    var wk = cspWeekOf_(csLocalDate_(s.start));
    weeks[wk] = (weeks[wk] || 0) + 1;
    var topic = String(b.topic || '').trim();
    if (topic) { var k = topic.toLowerCase(); topics[k] = topics[k] || { topic: topic, count: 0 }; topics[k].count++; }
    if (b.attendance === 'no_show') nos++;
    if (cspIsAttended_(b)) { att++; if (firstAttended[email] === undefined || t < firstAttended[email]) firstAttended[email] = t; }
  });
  var subs = {};
  sheetRows_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS).values.forEach(function (v) {
    var email = normEmail_(v[3]);
    var st = String(v[COL.STATUS - 1] || '');
    if (!email || st === STATUS_EXTRA || st === STATUS_CLOSED || st === STATUS_NOT_ROSTER) return;
    var fin = v[COL.FINAL_PCT - 1];
    var pct = fin === '' || fin === null ? num_(v[8], NaN) : num_(fin, NaN);
    var at = new Date(iso_(v[0])).getTime();
    if (!isFinite(pct) || !isFinite(at)) return;
    (subs[email] = subs[email] || []).push({ at: at, pct: pct });
    if (!classOf[email]) { var c = csClassOf_(email); if (c) classOf[email] = c.id; }
  });
  var weekList = Object.keys(weeks).sort().slice(-12).map(function (w) { return { week: w, sessions: weeks[w] }; });
  var topicList = Object.keys(topics).map(function (k) { return topics[k]; }).sort(function (a, b) { return b.count - a.count || (a.topic < b.topic ? -1 : 1); }).slice(0, 10);
  var logged = att + nos;
  return { result: 'success', weeks: weekList, topics: topicList, logged: logged, attended: att, noShows: nos, noShowRate: logged ? Math.round((nos / logged) * 1000) / 10 : null,
    scoreChange: cspScoreChange_(subs, firstAttended, classOf),
    note: 'Students who came to tutoring and students who did not are not matched on anything else, so this is a correlation and does not show that tutoring caused the change.' };
}

// ---------- student view of the teacher's log (CSV-friendly, owner) ----------
function cspStudentSessions_(body) {
  var email = normEmail_(body.email);
  var res = cspMyStudents_({ role: 'owner', email: '' });
  var st = res.students.filter(function (x) { return x.email === email; })[0];
  return { result: 'success', student: st || { email: email, sessions: [], total: 0, attended: 0, noShows: 0 } };
}
// Teacher panel (ChemistryWorks admin sign-in): sessions and tutor notes for one student.
function apiAdmin_studentTutoring(body, auth) { return cspStudentSessions_(body); }

// ---------- staff router ----------
// Called from csHandleInner_ for actions it does not handle itself. `write` = owner or tutor, `owner` = owner.
function cspStaff_(a, body, auth, write, owner) {
  switch (a) {
    case 'csMarkAttendance': return write ? cspMarkAttendance_(body, auth) : csDenied_();
    case 'csLogSession': return write ? cspLogSession_(body, auth) : csDenied_();
    case 'csGetWorkspace': return write ? cspWorkspace_(body, auth) : csDenied_();
    case 'csMyStudents': return write ? cspMyStudents_(auth) : csDenied_();
    case 'csHours': return write ? cspHoursAction_(auth) : csDenied_();
    case 'csSaveProfile': return write ? cspSaveProfile_(body, auth) : csDenied_();
    case 'csListResources': return cspListResources_();
    case 'csSaveResource': return owner ? cspSaveResource_(body, auth) : csDenied_();
    case 'csDeleteResource': return owner ? cspDeleteResource_(body) : csDenied_();
    case 'csAnalytics': return owner ? cspAnalytics_() : csDenied_();
    default: return { result: 'error', error: 'unknown_action' };
  }
}
// Sheets the setup creates.
function cspEnsureSheets_() {
  [[CSP_WAIT_SHEET, CSP_WAIT_HEADERS], [CSP_LOG_SHEET, CSP_LOG_HEADERS], [CSP_PROFILE_SHEET, CSP_PROFILE_HEADERS], [CSP_RES_SHEET, CSP_RES_HEADERS]]
    .forEach(function (s) { getSheet_(s[0], s[1]); });
}

// ===================================================================================================================
// Gradebook (#89)
// ===================================================================================================================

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

// ===================================================================================================================
// Portfolio: corrections and reflections (#80)
// ===================================================================================================================

/**
 * ChemistryWorks portfolio backend: test corrections and reflection notes.
 * Loaded beside Code.gs (one shared global scope); Code.gs dispatches to the apiPublic_* / apiAdmin_* functions below.
 *
 *   apiPublic_submitCorrection   student: explain missed questions of a released test (test setting `corrections.enabled`)
 *   apiPublic_saveReflection     student: "What will you do differently?" note for a test (one per student and test)
 *   apiPublic_portfolioData      student: my corrections and reflections
 *   apiAdmin_listCorrections     teacher: corrections, filter by email, testCode, submissionId, status
 *   apiAdmin_reviewCorrection    teacher: approve (with credit points) or reject a correction
 *   apiAdmin_listReflections     teacher: reflections, filter by email, testCode
 *
 * Sheets: Corrections, Reflections (created on first use). Credit is recorded on the Corrections row for the gradebook;
 * the submission itself is not changed.
 */

var PF_CORRECTIONS_SHEET = 'Corrections';
var PF_CORRECTION_HEADERS = ['ID', 'Submission ID', 'Student Email', 'Student Name', 'Test Code', 'Question ID', 'Question Text', 'Explanation', 'Status',
  'Points Possible', 'Points Earned', 'Credit Points', 'Teacher Note', 'Submitted At', 'Reviewed At', 'Reviewed By'];
var PF_REFLECTIONS_SHEET = 'Reflections';
var PF_REFLECTION_HEADERS = ['Student Email', 'Student Name', 'Test Code', 'Text', 'Updated At'];
var PF_MAX_ITEMS = 60;
var PF_MIN_EXPLANATION = 10;
var PF_MAX_EXPLANATION = 1000;
var PF_MAX_REFLECTION = 1000;
var PF_MAX_NOTE = 500;
var PF_LIST_MAX = 1000;

function pfRound_(n) { return Math.round(n * 100) / 100; }

function pfCorrectionSettings_(test) {
  var c = test && test.corrections && typeof test.corrections === 'object' ? test.corrections : {};
  var pct = num_(c.maxCreditBack, 50);
  return { enabled: c.enabled === true, maxCreditBack: Math.min(100, Math.max(0, Math.round(pct))) };
}

function pfAllRows_(name, headers) {
  var sheet = getSheet_(name, headers);
  var last = sheet.getLastRow();
  return { sheet: sheet, values: last < 2 ? [] : sheet.getRange(2, 1, last - 1, headers.length).getValues() };
}

function pfCorrection_(v) {
  return {
    id: String(v[0]), submissionId: String(v[1]), email: String(v[2]), name: String(v[3]), testCode: String(v[4]), questionId: String(v[5]),
    questionText: String(v[6]), explanation: String(v[7]), status: String(v[8] || 'pending'), pointsPossible: num_(v[9]), pointsEarned: num_(v[10]),
    creditPoints: num_(v[11]), teacherNote: String(v[12] || ''), submittedAt: iso_(v[13]), reviewedAt: iso_(v[14]), reviewedBy: String(v[15] || '')
  };
}

function pfReflection_(v) {
  return { email: String(v[0]), name: String(v[1]), testCode: String(v[2]), text: String(v[3]), updatedAt: iso_(v[4]) };
}

// Missed questions of one submission row: { [questionId]: { possible, earned, text } }. A teacher-graded answer with no grade yet is skipped.
function pfMissed_(rowValues) {
  var responses = parseJson_(rowValues[COL.RESPONSES - 1], []);
  var grades = parseJson_(rowValues[COL.GRADES - 1], {}) || {};
  var out = {};
  (Array.isArray(responses) ? responses : []).forEach(function (r) {
    if (!r || r.questionId === undefined || r.questionId === null) return;
    var id = String(r.questionId);
    var graded = Object.prototype.hasOwnProperty.call(grades, id) && grades[id] !== '' && grades[id] !== null && isFinite(parseFloat(grades[id]));
    if (r.needsGrading && !graded) return;
    var possible = num_(r.pointsPossible);
    var earned = graded ? num_(grades[id]) : num_(r.pointsEarned);
    if (possible > 0 && earned < possible) out[id] = { possible: possible, earned: earned, text: String(r.questionText || '') };
  });
  return out;
}

// body: { idToken, submissionId, items: [{ questionId, explanation }] }
function apiPublic_submitCorrection(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var id = body && body.submissionId ? String(body.submissionId) : '';
  if (!id) return { result: 'error', error: 'missing_submission_id' };
  var items = body && Array.isArray(body.items) ? body.items : [];
  if (!items.length || items.length > PF_MAX_ITEMS) return { result: 'error', error: 'invalid_items' };
  var subs = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  var row = findRow_(subs, 2, id);
  if (!row) return { result: 'error', error: 'not_found' };
  var v = subs.getRange(row, 1, 1, SUBMISSION_HEADERS.length).getValues()[0];
  if (String(v[COL.EMAIL - 1]).trim().toLowerCase() !== who.email) return { result: 'error', error: 'not_authorized' };
  var code = normalizeCode_(v[4]);
  var settings = pfCorrectionSettings_(publishedTest_(code));
  if (!settings.enabled) return { result: 'error', error: 'corrections_off' };
  if (!iso_(v[COL.RELEASED_AT - 1])) return { result: 'error', error: 'not_released' };
  var missed = pfMissed_(v);
  var clean = [];
  var seen = {};
  for (var i = 0; i < items.length; i++) {
    var it = items[i] && typeof items[i] === 'object' ? items[i] : {};
    var qid = String(it.questionId === undefined || it.questionId === null ? '' : it.questionId);
    if (!qid || !missed[qid]) return { result: 'error', error: 'not_a_missed_question' };
    if (seen[qid]) continue;
    seen[qid] = true;
    var expl = String(it.explanation === undefined || it.explanation === null ? '' : it.explanation).trim();
    if (expl.length < PF_MIN_EXPLANATION) return { result: 'error', error: 'explanation_required' };
    clean.push({ qid: qid, explanation: expl.slice(0, PF_MAX_EXPLANATION), m: missed[qid] });
  }
  return withLock_(function () {
    var all = pfAllRows_(PF_CORRECTIONS_SHEET, PF_CORRECTION_HEADERS);
    var existing = {};
    all.values.forEach(function (r, k) { if (String(r[1]) === id) existing[String(r[5])] = { index: k + 2, status: String(r[8] || 'pending'), id: String(r[0]) }; });
    for (var j = 0; j < clean.length; j++) {
      var e = existing[clean[j].qid];
      if (e && e.status !== 'pending') return { result: 'error', error: 'already_reviewed' };
    }
    var now = new Date();
    var saved = [];
    clean.forEach(function (c) {
      var e = existing[c.qid];
      var rec;
      if (e) {
        all.sheet.getRange(e.index, 8).setValue(text_(c.explanation));
        all.sheet.getRange(e.index, 14).setValue(now);
        rec = all.sheet.getRange(e.index, 1, 1, PF_CORRECTION_HEADERS.length).getValues()[0];
      } else {
        rec = [newId_('cor'), id, who.email, text_(who.name), code, text_(c.qid), text_(String(c.m.text).slice(0, 600)), text_(c.explanation), 'pending',
          c.m.possible, c.m.earned, 0, '', now, '', ''];
        all.sheet.appendRow(rec);
      }
      saved.push(pfCorrection_(rec));
    });
    return { result: 'success', saved: saved.length, corrections: saved };
  });
}

// body: { idToken, testCode, text }
function apiPublic_saveReflection(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var code = normalizeCode_(body && body.testCode);
  if (!/^[A-Z0-9_-]{2,32}$/.test(code)) return { result: 'error', error: 'invalid_test_code' };
  var txt = String(body && body.text !== undefined && body.text !== null ? body.text : '').trim();
  if (!txt) return { result: 'error', error: 'empty_text' };
  txt = txt.slice(0, PF_MAX_REFLECTION);
  var subs = getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS);
  if (!findRowsByEmailCode_(subs, who.email, code).length) return { result: 'error', error: 'no_submission' };
  return withLock_(function () {
    var all = pfAllRows_(PF_REFLECTIONS_SHEET, PF_REFLECTION_HEADERS);
    var at = -1;
    all.values.forEach(function (r, k) { if (String(r[0]).trim().toLowerCase() === who.email && normalizeCode_(r[2]) === code) at = k + 2; });
    var rec = [who.email, text_(who.name), code, text_(txt), new Date()];
    if (at > 0) all.sheet.getRange(at, 1, 1, PF_REFLECTION_HEADERS.length).setValues([rec]);
    else all.sheet.appendRow(rec);
    return { result: 'success', reflection: pfReflection_(rec) };
  });
}

// body: { idToken } -> { corrections, reflections, settings: { [testCode]: { enabled, maxCreditBack } } } for this student
function apiPublic_portfolioData(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var corrections = pfAllRows_(PF_CORRECTIONS_SHEET, PF_CORRECTION_HEADERS).values.filter(function (r) { return String(r[2]).trim().toLowerCase() === who.email; }).map(pfCorrection_);
  var reflections = pfAllRows_(PF_REFLECTIONS_SHEET, PF_REFLECTION_HEADERS).values.filter(function (r) { return String(r[0]).trim().toLowerCase() === who.email; }).map(pfReflection_);
  var settings = {};
  corrections.forEach(function (c) { if (!settings[c.testCode]) settings[c.testCode] = pfCorrectionSettings_(publishedTest_(c.testCode)); });
  return { result: 'success', corrections: corrections, reflections: reflections, settings: settings };
}

// body: { email?, testCode?, submissionId?, status? }. Newest first, at most 1000.
function apiAdmin_listCorrections(body, auth) {
  var email = normEmail_(body && body.email);
  var code = body && body.testCode ? normalizeCode_(body.testCode) : '';
  var sid = body && body.submissionId ? String(body.submissionId) : '';
  var status = body && body.status ? String(body.status) : '';
  var list = pfAllRows_(PF_CORRECTIONS_SHEET, PF_CORRECTION_HEADERS).values.filter(function (r) {
    return (!email || String(r[2]).trim().toLowerCase() === email) && (!code || normalizeCode_(r[4]) === code) && (!sid || String(r[1]) === sid) && (!status || String(r[8] || 'pending') === status);
  }).map(pfCorrection_);
  list.sort(function (a, b) { return a.submittedAt < b.submittedAt ? 1 : a.submittedAt > b.submittedAt ? -1 : 0; });
  var settings = {};
  list.forEach(function (c) { if (!settings[c.testCode]) settings[c.testCode] = pfCorrectionSettings_(publishedTest_(c.testCode)); });
  return { result: 'success', corrections: list.slice(0, PF_LIST_MAX), settings: settings };
}

// body: { id, status: 'approved' | 'rejected' | 'pending', creditPoints?, note? }
// Approved with no creditPoints gives the most the test allows: missed points x maxCreditBack %. More than that is refused.
function apiAdmin_reviewCorrection(body, auth) {
  var id = body && body.id ? String(body.id) : '';
  var status = body && body.status ? String(body.status) : '';
  if (!id) return { result: 'error', error: 'missing_id' };
  if (status !== 'approved' && status !== 'rejected' && status !== 'pending') return { result: 'error', error: 'invalid_status' };
  var note = String(body && body.note !== undefined && body.note !== null ? body.note : '').trim().slice(0, PF_MAX_NOTE);
  return withLock_(function () {
    var all = pfAllRows_(PF_CORRECTIONS_SHEET, PF_CORRECTION_HEADERS);
    var at = -1;
    all.values.forEach(function (r, k) { if (String(r[0]) === id) at = k; });
    if (at < 0) return { result: 'error', error: 'not_found' };
    var r = all.values[at];
    var max = pfRound_(Math.max(0, num_(r[9]) - num_(r[10])) * pfCorrectionSettings_(publishedTest_(normalizeCode_(r[4]))).maxCreditBack / 100);
    var credit = 0;
    if (status === 'approved') {
      credit = body.creditPoints === undefined || body.creditPoints === null || body.creditPoints === '' ? max : num_(body.creditPoints, NaN);
      if (!isFinite(credit) || credit < 0) return { result: 'error', error: 'invalid_credit' };
      if (credit > max + 0.0001) return { result: 'error', error: 'credit_too_high', max: max };
      credit = pfRound_(credit);
    }
    var who = auth && auth.via === 'google' ? auth.email : 'ADMIN_KEY';
    var rec = r.slice();
    rec[8] = status; rec[11] = credit; rec[12] = text_(note);
    rec[14] = status === 'pending' ? '' : new Date();
    rec[15] = status === 'pending' ? '' : text_(who);
    all.sheet.getRange(at + 2, 1, 1, PF_CORRECTION_HEADERS.length).setValues([rec]);
    appendLog_(auth, 'reviewCorrection', id, status + ' ' + credit);
    return { result: 'success', correction: pfCorrection_(rec), max: max };
  });
}

// body: { email?, testCode? }
function apiAdmin_listReflections(body, auth) {
  var email = normEmail_(body && body.email);
  var code = body && body.testCode ? normalizeCode_(body.testCode) : '';
  var list = pfAllRows_(PF_REFLECTIONS_SHEET, PF_REFLECTION_HEADERS).values.filter(function (r) {
    return (!email || String(r[0]).trim().toLowerCase() === email) && (!code || normalizeCode_(r[2]) === code);
  }).map(pfReflection_);
  list.sort(function (a, b) { return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0; });
  return { result: 'success', reflections: list.slice(0, PF_LIST_MAX) };
}

// ===================================================================================================================
// Unit planner, folders and archive (#90)
// ===================================================================================================================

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

// ===================================================================================================================
// Comfort accommodations (#94)
// ===================================================================================================================

// ===========================================================================
// Comfort accommodations (#94): per-student switches for the test-page comfort tools (focus mode, reading options, answer
// eliminator, highlighter, read aloud, breaks) and the break limits. Kept in their own sheet so the standard Accommodations sheet
// (Code.gs) does not change. Dispatched through Code.gs's extension hook: apiAdmin_<action>(body, auth), apiPublic_<action>(body).
//
// Sheet "ComfortAccommodations": email, testCode ('*' = every test), comfortJson, updatedBy, updatedAt.
// comfortJson: { focus, reading, eliminator, highlighter, tts, breaks (booleans), breakLimit, breakMinutes }.
// Mirror of cleanComfortAcc() in js/lib/comfort-api.js: keep the two in step.
// ===========================================================================

var CF_SHEET = 'ComfortAccommodations';
var CF_HEADERS = ['email', 'testCode', 'comfortJson', 'updatedBy', 'updatedAt'];
var CF_TOOLS = ['focus', 'reading', 'eliminator', 'highlighter', 'tts', 'breaks'];

function cfClean_(raw) {
  var r = raw && typeof raw === 'object' ? raw : {};
  var out = {};
  CF_TOOLS.forEach(function (k) { if (r[k] === true) out[k] = true; });
  var lim = Math.floor(num_(r.breakLimit, 0));
  var min = Math.floor(num_(r.breakMinutes, 0));
  if (out.breaks && lim >= 1) out.breakLimit = Math.min(20, lim);
  if (out.breaks && min >= 1) out.breakMinutes = Math.min(60, min);
  return out;
}

function cfRows_() {
  var sheet = getSheet_(CF_SHEET, CF_HEADERS);
  var last = sheet.getLastRow();
  var vals = last < 2 ? [] : sheet.getRange(2, 1, last - 1, CF_HEADERS.length).getValues();
  return { sheet: sheet, vals: vals };
}

function cfRow_(v) {
  return { email: normEmail_(v[0]), testCode: normalizeCode_(v[1]) || '*', comfort: cfClean_(parseJson_(v[2], {})), updated_by: String(v[3] || ''), updated_at: iso_(v[4]) };
}

// Student: { testCode } -> { comfort } merged from the '*' row and the test's own row (the test row wins per switch).
function apiPublic_getComfortAccommodation(body) {
  var who = studentFromToken_(body);
  if (who.error) return { result: 'error', error: who.error };
  var code = normalizeCode_(body && body.testCode);
  if (!code) return { result: 'error', error: 'invalid_request' };
  var rows = cfRows_().vals.map(cfRow_).filter(function (a) { return a.email === who.email && (a.testCode === '*' || a.testCode === code); });
  rows.sort(function (a, b) { return a.testCode === '*' ? -1 : b.testCode === '*' ? 1 : 0; });
  var out = {};
  rows.forEach(function (a) { Object.keys(a.comfort).forEach(function (k) { out[k] = a.comfort[k]; }); });
  return { result: 'success', comfort: out };
}

function apiAdmin_getComfortAccommodations(body, auth) {
  var list = cfRows_().vals.filter(function (v) { return String(v[0]); }).map(cfRow_);
  return { result: 'success', list: list };
}

// { email, testCode?, comfort } -> { accommodation }. An empty comfort object removes the row.
function apiAdmin_saveComfortAccommodation(body, auth) {
  var email = normEmail_(body && body.email);
  if (!EMAIL_RE.test(email)) return { result: 'error', error: 'invalid_email' };
  var code = body.testCode ? normalizeCode_(body.testCode) : '*';
  var comfort = cfClean_(body.comfort);
  return withLock_(function () {
    var r = cfRows_();
    var row = 0;
    for (var i = 0; i < r.vals.length; i++) if (normEmail_(r.vals[i][0]) === email && (normalizeCode_(r.vals[i][1]) || '*') === code) { row = i + 2; break; }
    if (!Object.keys(comfort).length) {
      if (row) r.sheet.deleteRow(row);
      return { result: 'success', accommodation: { email: email, testCode: code, comfort: {} } };
    }
    var rowVals = [email, text_(code), JSON.stringify(comfort), text_(actorOf_(auth)), new Date()];
    if (row) r.sheet.getRange(row, 1, 1, rowVals.length).setValues([rowVals]); else r.sheet.appendRow(rowVals);
    return { result: 'success', accommodation: cfRow_(rowVals) };
  });
}

function apiAdmin_deleteComfortAccommodation(body, auth) {
  var email = normEmail_(body && body.email);
  var code = body && body.testCode ? normalizeCode_(body.testCode) : '*';
  return withLock_(function () {
    var r = cfRows_();
    for (var i = 0; i < r.vals.length; i++) {
      if (normEmail_(r.vals[i][0]) === email && (normalizeCode_(r.vals[i][1]) || '*') === code) { r.sheet.deleteRow(i + 2); return { result: 'success' }; }
    }
    return { result: 'error', error: 'not_found' };
  });
}

// ===================================================================================================================
// Live class sessions (#75)
// ===================================================================================================================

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

// ===================================================================================================================
// Lab notebooks (#74)
// ===================================================================================================================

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

// ===================================================================================================================
// Guardian progress updates (#77)
// ===================================================================================================================

// ===========================================================================
// Guardian progress updates (#77): guardian emails per student, a weekly or bi-weekly digest sent with MailApp, and a read-only
// guardian page behind a signed, expiring link. Lives in its own file; Code.gs dispatches to the apiAdmin_* / apiPublic_* globals.
//
// Setup: run setupGuardianTrigger() once from the Apps Script editor (the orchestrator wires it into setup()). It adds a daily
// time-driven trigger for guardianDigestRun(). Needs the script.send_mail scope (already in appsscript.json). Importing guardians
// from Google Classroom also needs the classroom.guardianlinks.students.readonly scope (in appsscript.json since 8.1.0; run setup()
// once to grant it). Without it, or when the school's Classroom hides guardians, that import answers classroom_not_teacher and the
// teacher imports a CSV instead.
//
// The digest text is built by gdModel_() / gdText_(), a mirror of digestModel() / digestText() in js/lib/guardian-digest.js
// (test/unit/backend-guardians.test.mjs checks they agree). Keep the two in step.
// ===========================================================================

var GD_SHEET = 'Guardians';
var GD_HEADERS = ['classId', 'studentEmail', 'guardianEmail', 'name', 'language', 'active', 'unsubscribed', 'addedAt', 'lastCycle'];
var GD_SETTINGS_SHEET = 'GuardianSettings';
var GD_SETTINGS_HEADERS = ['classId', 'enabled', 'frequency', 'weekday', 'sections', 'previewed', 'lastCycleAt', 'activeCycle', 'appUrl', 'updatedBy', 'updatedAt'];
var GD_LOG_SHEET = 'GuardianLog';
var GD_LOG_HEADERS = ['time', 'classId', 'studentEmail', 'guardianEmail', 'status', 'detail'];
var GD_SECTION_IDS = ['grades', 'missing', 'upcoming', 'tutoring', 'skills'];
var GD_TOKEN_DAYS = 30;
var GD_BATCH = 40;          // emails per run
var GD_MIN_QUOTA = 10;      // stop below this many remaining MailApp sends (keeps release emails working)
var GD_MAX_IMPORT = 1000;
var GD_LIST_MAX = 8;        // items per digest section
var GD_UPCOMING_DAYS = 14;
var GD_SINCE_DEFAULT_DAYS = 14;

// ---------- strings (mirror of STR in js/lib/guardian-digest.js) ----------
var GD_MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
};
var GD_STR = {
  en: {
    title: function (n) { return 'Progress update for ' + n; },
    intro: function (n, c) { return 'Here is a short look at how ' + n + ' is doing in ' + c + '.'; },
    subject: function (n, c) { return 'Progress update for ' + n + ': ' + c; },
    heads: { grades: 'New grades', missing: 'Work to hand in', upcoming: 'Coming up in the next two weeks', tutoring: 'Tutoring sessions attended', skills: 'Skills' },
    empty: {
      grades: 'No new grades this time.', missing: 'Nothing is missing.', upcoming: 'Nothing is due in the next two weeks.',
      tutoring: 'No tutoring sessions this time.', skills: 'There is not enough graded work yet to show skills.'
    },
    grade: function (t, p, d) { return t + ': ' + p + '% (released ' + d + ')'; },
    missing: function (t, d) { return d ? t + ' (was due ' + d + ')' : t; },
    upcoming: function (t, d) { return t + ' (due ' + d + ')'; },
    session: function (d) { return 'Session on ' + d; },
    improving: 'Getting stronger', needsWork: 'Needs more practice',
    view: 'See the full summary', unsubscribe: 'Stop these emails'
  },
  es: {
    title: function (n) { return 'Informe de progreso de ' + n; },
    intro: function (n, c) { return 'Un resumen breve de cómo le va a ' + n + ' en ' + c + '.'; },
    subject: function (n, c) { return 'Informe de progreso de ' + n + ': ' + c; },
    heads: { grades: 'Calificaciones nuevas', missing: 'Trabajo pendiente', upcoming: 'Próximas entregas (dos semanas)', tutoring: 'Sesiones de tutoría a las que asistió', skills: 'Habilidades' },
    empty: {
      grades: 'No hay calificaciones nuevas esta vez.', missing: 'No falta ninguna entrega.', upcoming: 'No hay entregas en las próximas dos semanas.',
      tutoring: 'No hubo sesiones de tutoría esta vez.', skills: 'Todavía no hay suficiente trabajo calificado para mostrar habilidades.'
    },
    grade: function (t, p, d) { return t + ': ' + p + '% (publicada el ' + d + ')'; },
    missing: function (t, d) { return d ? t + ' (vencía el ' + d + ')' : t; },
    upcoming: function (t, d) { return t + ' (vence el ' + d + ')'; },
    session: function (d) { return 'Sesión del ' + d; },
    improving: 'Mejorando', needsWork: 'Necesita más práctica',
    view: 'Ver el resumen completo', unsubscribe: 'Dejar de recibir estos correos'
  }
};
function gdLang_(l) { return l === 'es' ? 'es' : 'en'; }
function gdClean_(v, max) { return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 200); }
function gdFormatDay_(day, language) {
  var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(day || ''));
  if (!m) return gdClean_(day, 20);
  var l = gdLang_(language);
  var mon = GD_MONTHS[l][+m[2] - 1];
  if (!mon) return gdClean_(day, 20);
  return l === 'es' ? (+m[3]) + ' ' + mon : mon + ' ' + (+m[3]);
}
function gdFirstName_(name) {
  var w = gdClean_(name, 80).split(/\s+/)[0];
  return w || 'your student';
}
function gdSubject_(summary) {
  var s = GD_STR[gdLang_(summary && summary.language)];
  return s.subject(gdFirstName_(summary && summary.studentName), gdClean_(summary && summary.className, 80) || 'class');
}
function gdModel_(summary) {
  var sm = summary || {};
  var language = gdLang_(sm.language);
  var s = GD_STR[language];
  var on = sm.sections || {};
  var name = gdFirstName_(sm.studentName);
  var sections = [];
  GD_SECTION_IDS.forEach(function (id) {
    if (on[id] === false) return;
    var items = [];
    if (id === 'grades') items = (sm.grades || []).map(function (g) { return s.grade(gdClean_(g.title), Math.round(Number(g.percent) || 0), gdFormatDay_(g.day, language)); });
    if (id === 'missing') items = (sm.missing || []).map(function (g) { return s.missing(gdClean_(g.title), g.day ? gdFormatDay_(g.day, language) : ''); });
    if (id === 'upcoming') items = (sm.upcoming || []).map(function (g) { return s.upcoming(gdClean_(g.title), gdFormatDay_(g.day, language)); });
    if (id === 'tutoring') items = (sm.sessions || []).map(function (g) { return s.session(gdFormatDay_(g.day, language)); });
    if (id === 'skills') {
      var k = sm.skills || {};
      var up = (k.improving || []).map(function (x) { return gdClean_(x, 80); }).filter(Boolean);
      var down = (k.needsWork || []).map(function (x) { return gdClean_(x, 80); }).filter(Boolean);
      if (up.length) items.push(s.improving + ': ' + up.join(', '));
      if (down.length) items.push(s.needsWork + ': ' + down.join(', '));
    }
    sections.push({ id: id, heading: s.heads[id], items: items, empty: s.empty[id] });
  });
  return {
    language: language, title: s.title(name), intro: s.intro(name, gdClean_(sm.className, 80) || 'class'), sections: sections,
    links: sm.links ? { view: String(sm.links.view || ''), unsubscribe: String(sm.links.unsubscribe || ''), viewLabel: s.view, unsubscribeLabel: s.unsubscribe } : null
  };
}
function gdText_(summary) {
  var m = gdModel_(summary);
  var out = [m.title, m.intro, ''];
  m.sections.forEach(function (sec) {
    out.push(sec.heading);
    if (sec.items.length) sec.items.forEach(function (i) { out.push('- ' + i); });
    else out.push(sec.empty);
    out.push('');
  });
  if (m.links) {
    if (m.links.view) out.push(m.links.viewLabel + ': ' + m.links.view);
    if (m.links.unsubscribe) out.push(m.links.unsubscribeLabel + ': ' + m.links.unsubscribe);
  }
  return out.join('\n').replace(/\n+$/, '\n');
}
function gdEsc_(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function gdHtml_(summary) {
  var m = gdModel_(summary);
  var h = ['<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1f2933;line-height:1.5">',
    '<h1 style="font-size:20px;margin:0 0 8px">' + gdEsc_(m.title) + '</h1>', '<p style="margin:0 0 16px">' + gdEsc_(m.intro) + '</p>'];
  m.sections.forEach(function (sec) {
    h.push('<h2 style="font-size:16px;margin:16px 0 4px">' + gdEsc_(sec.heading) + '</h2>');
    if (sec.items.length) h.push('<ul style="margin:0;padding-left:20px">' + sec.items.map(function (i) { return '<li>' + gdEsc_(i) + '</li>'; }).join('') + '</ul>');
    else h.push('<p style="margin:0;color:#52606d">' + gdEsc_(sec.empty) + '</p>');
  });
  if (m.links) {
    var safe = function (u) { return /^https?:\/\//i.test(u) ? gdEsc_(u) : ''; };
    var foot = [];
    if (safe(m.links.view)) foot.push('<a href="' + safe(m.links.view) + '">' + gdEsc_(m.links.viewLabel) + '</a>');
    if (safe(m.links.unsubscribe)) foot.push('<a href="' + safe(m.links.unsubscribe) + '">' + gdEsc_(m.links.unsubscribeLabel) + '</a>');
    if (foot.length) h.push('<p style="margin:24px 0 0;font-size:13px;color:#52606d">' + foot.join(' &middot; ') + '</p>');
  }
  h.push('</div>');
  return h.join('');
}

// ---------- roster CSV (mirror of parseGuardianCsv) ----------
function gdIsEmail_(v) { return EMAIL_RE.test(String(v || '').trim()); }
function gdSplitCsvLine_(line, delim) {
  var out = [];
  var cur = '';
  var q = false;
  for (var i = 0; i < line.length; i++) {
    var c = line.charAt(i);
    if (q) {
      if (c === '"' && line.charAt(i + 1) === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map(function (x) { return x.trim(); });
}
function gdParseCsv_(text) {
  var lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
  var rows = [];
  var errors = [];
  var col = { studentEmail: 0, guardianEmail: 1, name: 2, language: 3 };
  var first = true;
  lines.forEach(function (raw, i) {
    if (!raw.trim()) return;
    var delim = raw.indexOf('\t') >= 0 && raw.indexOf(',') < 0 ? '\t' : (raw.indexOf(';') >= 0 && raw.indexOf(',') < 0 ? ';' : ',');
    var cells = gdSplitCsvLine_(raw, delim);
    if (first) {
      first = false;
      var head = cells.map(function (c) { return c.toLowerCase().replace(/[^a-z]/g, ''); });
      if (head.indexOf('studentemail') >= 0 || head.indexOf('guardianemail') >= 0) {
        col = { studentEmail: head.indexOf('studentemail'), guardianEmail: head.indexOf('guardianemail'), name: head.indexOf('name'), language: head.indexOf('language') };
        return;
      }
    }
    if (col.studentEmail < 0 || col.guardianEmail < 0 || cells.length < 2) { errors.push({ line: i + 1, error: 'missing_columns' }); return; }
    var studentEmail = (cells[col.studentEmail] || '').toLowerCase();
    var guardianEmail = (cells[col.guardianEmail] || '').toLowerCase();
    if (!gdIsEmail_(studentEmail)) { errors.push({ line: i + 1, error: 'bad_student_email' }); return; }
    if (!gdIsEmail_(guardianEmail)) { errors.push({ line: i + 1, error: 'bad_guardian_email' }); return; }
    var langCell = col.language >= 0 ? (cells[col.language] || '').toLowerCase() : '';
    rows.push({ studentEmail: studentEmail, guardianEmail: guardianEmail, name: gdClean_(col.name >= 0 ? cells[col.name] : '', 120), language: langCell === 'es' ? 'es' : 'en' });
  });
  return { rows: rows, errors: errors };
}

// ---------- sheet access ----------
function gdGuardians_() { return csRows_(GD_SHEET, GD_HEADERS); }
function gdGuardianPublic_(g) {
  return { classId: String(g.classId), studentEmail: String(g.studentEmail), guardianEmail: String(g.guardianEmail), name: String(g.name || ''),
    language: gdLang_(g.language), active: g.active === '' ? true : boolCell_(g.active), unsubscribed: boolCell_(g.unsubscribed), addedAt: iso_(g.addedAt) };
}
function gdDefaultSections_() { return { grades: true, missing: true, upcoming: true, tutoring: true, skills: true }; }
function gdCleanSections_(v) {
  var out = gdDefaultSections_();
  if (v && typeof v === 'object') GD_SECTION_IDS.forEach(function (id) { if (v[id] === false || v[id] === 'false') out[id] = false; });
  return out;
}
function gdSettingsRow_(classId) {
  var hit = csRows_(GD_SETTINGS_SHEET, GD_SETTINGS_HEADERS).filter(function (r) { return String(r.classId) === classId; })[0];
  return hit || null;
}
function gdSettingsOf_(row, classId) {
  var r = row || {};
  var days = r.weekday === '' || r.weekday === undefined ? 1 : Math.floor(num_(r.weekday, 1));
  return {
    classId: classId, enabled: boolCell_(r.enabled), frequency: r.frequency === 'biweekly' ? 'biweekly' : 'weekly', weekday: days >= 0 && days <= 6 ? days : 1,
    sections: gdCleanSections_(parseJson_(r.sections, null)), previewed: boolCell_(r.previewed), lastCycleAt: iso_(r.lastCycleAt),
    activeCycle: String(r.activeCycle || ''), appUrl: String(r.appUrl || '')
  };
}
function gdWriteSettings_(classId, s, actor) {
  var existing = gdSettingsRow_(classId);
  var o = { classId: classId, enabled: !!s.enabled, frequency: s.frequency, weekday: s.weekday, sections: JSON.stringify(s.sections), previewed: !!s.previewed,
    lastCycleAt: s.lastCycleAt || '', activeCycle: s.activeCycle || '', appUrl: s.appUrl || '', updatedBy: actor || '', updatedAt: new Date().toISOString() };
  if (existing) o._row = existing._row;
  csWrite_(GD_SETTINGS_SHEET, GD_SETTINGS_HEADERS, o);
}
function gdLog_(classId, student, guardian, status, detail) {
  try {
    getSheet_(GD_LOG_SHEET, GD_LOG_HEADERS).appendRow([new Date().toISOString(), classId, student, guardian, status, String(detail || '').slice(0, 300)]);
  } catch (e) { /* logging never blocks sending */ }
}
function gdAppBase_(settings) {
  var url = String((settings && settings.appUrl) || PropertiesService.getScriptProperties().getProperty('SITE_URL') || '').trim();
  return /^https?:\/\//i.test(url) ? url : '';
}
function gdLink_(base, query) {
  if (!base) return '';
  return base.replace(/#.*$/, '') + (base.indexOf('?') >= 0 ? '&' : '?') + query;
}

// ---------- signed guardian tokens ----------
function gdSecret_() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('GUARDIAN_SECRET');
  if (s) return s;
  return withLock_(function () {
    var again = props.getProperty('GUARDIAN_SECRET');
    if (again) return again;
    var made = '';
    try { made = Utilities.getUuid() + Utilities.getUuid(); } catch (e) { made = ''; }
    if (!made) for (var i = 0; i < 8; i++) made += Math.random().toString(36).slice(2) + new Date().getTime().toString(36);
    props.setProperty('GUARDIAN_SECRET', made);
    return made;
  });
}
function gdB64_(x) { return Utilities.base64EncodeWebSafe(x, Utilities.Charset.UTF_8).replace(/=+$/, ''); }
function gdSign_(data) { return gdB64_(Utilities.computeHmacSha256Signature(data, gdSecret_())); }
function gdSameText_(a, b) {
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// token = base64url(payload JSON) + '.' + signature. Payload: { s: student, g: guardian, c: class, exp: ms }.
function gdMakeToken_(student, guardian, classId, nowMs) {
  var payload = gdB64_(JSON.stringify({ s: student, g: guardian, c: classId, exp: (nowMs || new Date().getTime()) + GD_TOKEN_DAYS * 86400000 }));
  return payload + '.' + gdSign_(payload);
}
// -> { ok: true, s, g, c, exp } | { ok: false, error: 'invalid_token' | 'expired_token' }. `ignoreExpiry` is for unsubscribing only.
function gdVerifyToken_(token, ignoreExpiry) {
  var t = String(token || '');
  var parts = t.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1] || t.length > 1000) return { ok: false, error: 'invalid_token' };
  var sig;
  try { sig = gdSign_(parts[0]); } catch (e) { return { ok: false, error: 'invalid_token' }; }
  if (!gdSameText_(sig, parts[1])) return { ok: false, error: 'invalid_token' };
  var p = null;
  try {
    var pad = parts[0];
    while (pad.length % 4) pad += '=';
    p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(pad)).getDataAsString());
  } catch (e2) { return { ok: false, error: 'invalid_token' }; }
  if (!p || !gdIsEmail_(p.s) || !gdIsEmail_(p.g)) return { ok: false, error: 'invalid_token' };
  if (!ignoreExpiry && !(num_(p.exp, 0) > new Date().getTime())) return { ok: false, error: 'expired_token' };
  return { ok: true, s: String(p.s), g: String(p.g), c: String(p.c || ''), exp: num_(p.exp, 0) };
}

// ---------- the summary for one student ----------
// Reads the shared sheets once per run (lazily) and indexes what the digest needs.
function gdContext_(nowMs) {
  return { now: nowMs, tz: scriptTz_(), subs: null, tests: {}, tags: null, assignments: null, slots: null, bookings: null };
}
function gdDay_(ms, tz) { return Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd'); }
function gdSubs_(ctx) {
  if (ctx.subs) return ctx.subs;
  var by = {};
  var rows = readCols_(getSheet_('Submissions', SUBMISSION_HEADERS), ['Timestamp', 'Student Name', 'Student Email', 'Test Code', 'Test Title', 'Status', 'Final Percentage (%)',
    'Percentage (%)', 'Released At', 'Class', 'Detailed Responses (JSON)', 'Grades (JSON)']);
  rows.forEach(function (r) {
    var e = normEmail_(r['Student Email']);
    if (!e) return;
    (by[e] = by[e] || []).push(r);
  });
  ctx.subs = by;
  return by;
}
function gdTagNames_(ctx) {
  if (ctx.tags) return ctx.tags;
  var map = tagMap_(readTagRows_());
  var names = {};
  Object.keys(map).forEach(function (id) {
    var t = map[id];
    var hops = 0;
    while (t && t.mergedInto && map[t.mergedInto] && hops++ < 5) t = map[t.mergedInto];
    if (t && !t.deletedAt && t.name) names[id] = t.name;
  });
  ctx.tags = names;
  return names;
}
function gdTestTags_(ctx, code) {
  code = normalizeCode_(code);
  if (ctx.tests[code]) return ctx.tests[code];
  var out = {};
  var sheet = getSheet_(TESTS_SHEET, TEST_HEADERS);
  var row = findRow_(sheet, 1, code);
  if (row) {
    var t = parseJson_(sheet.getRange(row, 4).getValue(), null);
    (t && Array.isArray(t.questions) ? t.questions : []).forEach(function (q) {
      if (q && q.id !== undefined && Array.isArray(q.tags) && q.tags.length) out[String(q.id)] = q.tags.map(String);
    });
  }
  ctx.tests[code] = out;
  return out;
}
function gdIsReleased_(r) { return String(r['Released At'] || '') !== ''; }
function gdSkills_(ctx, mine) {
  var names = gdTagNames_(ctx);
  var per = {};
  mine.filter(gdIsReleased_).sort(function (a, b) { return (parseWhen_(a.Timestamp, ctx.tz) || 0) - (parseWhen_(b.Timestamp, ctx.tz) || 0); }).forEach(function (r, idx) {
    var map = gdTestTags_(ctx, r['Test Code']);
    if (!Object.keys(map).length) return;
    var responses = parseJson_(r['Detailed Responses (JSON)'], []) || [];
    var grades = parseJson_(r['Grades (JSON)'], {}) || {};
    var local = {};
    responses.forEach(function (resp) {
      if (!resp || resp.questionId === undefined) return;
      var ids = map[String(resp.questionId)];
      if (!ids) return;
      var graded = Object.prototype.hasOwnProperty.call(grades, resp.questionId);
      if (resp.needsGrading && !graded) return;
      var possible = Math.max(0, num_(resp.pointsPossible));
      if (!possible) return;
      var earned = Math.min(possible, Math.max(0, graded ? num_(grades[resp.questionId]) : num_(resp.pointsEarned)));
      ids.forEach(function (id) {
        if (!names[id]) return;
        var l = local[id] = local[id] || { e: 0, p: 0 };
        l.e += earned; l.p += possible;
      });
    });
    Object.keys(local).forEach(function (id) { (per[id] = per[id] || []).push({ e: local[id].e, p: local[id].p }); });
  });
  var improving = [];
  var needs = [];
  Object.keys(per).forEach(function (id) {
    var list = per[id];
    var e = 0, p = 0;
    list.forEach(function (x) { e += x.e; p += x.p; });
    if (p < 2) return;
    var overall = e / p;
    var up = false;
    if (list.length >= 2) {
      var last = list[list.length - 1];
      var pe = e - last.e, pp = p - last.p;
      if (pp > 0 && last.p > 0 && last.e / last.p - pe / pp >= 0.1) { up = true; improving.push({ name: names[id], key: last.e / last.p - pe / pp }); }
    }
    if (!up && overall < 0.7) needs.push({ name: names[id], key: overall });
  });
  improving.sort(function (a, b) { return b.key - a.key; });
  needs.sort(function (a, b) { return a.key - b.key; });
  return { improving: improving.slice(0, 3).map(function (x) { return x.name; }), needsWork: needs.slice(0, 3).map(function (x) { return x.name; }) };
}
function gdTutoring_(ctx, email, sinceMs) {
  if (!ctx.bookings) {
    ctx.slots = {};
    csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).forEach(function (s) { ctx.slots[String(s.id)] = s; });
    ctx.bookings = csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS);
  }
  var out = [];
  ctx.bookings.forEach(function (b) {
    if (normEmail_(b.student_email) !== email) return;
    var s = ctx.slots[String(b.slot_id)];
    if (!s) return;
    var end = Date.parse(s.end || s.start);
    var start = Date.parse(s.start);
    if (isNaN(start) || end > ctx.now || start < sinceMs) return;
    // Attendance when the scheduler records it; otherwise a past booking that was not cancelled counts.
    var att = b.attendance === undefined ? '' : String(b.attendance);
    var counted = att ? (att === 'attended' || att === 'late') : String(b.status) === 'booked';
    if (counted) out.push({ day: gdDay_(start, ctx.tz), _t: start });
  });
  out.sort(function (a, b) { return a._t - b._t; });
  return out.slice(-GD_LIST_MAX).map(function (x) { return { day: x.day }; });
}
function gdAssignments_(ctx, classId) {
  if (!ctx.assignments) ctx.assignments = assignmentsCached_();
  return ctx.assignments.filter(function (a) { return a.classId === classId; });
}
function gdStudentName_(email, mine) {
  var row = null;
  try { row = studentRow_(email); } catch (e) { row = null; }
  if (row && row.name) return String(row.name);
  for (var i = mine.length - 1; i >= 0; i--) if (mine[i]['Student Name']) return String(mine[i]['Student Name']);
  return '';
}
// The digest data for one student in one class. `sinceMs`: grades released after this moment count as new.
function gdSummary_(ctx, cls, settings, studentEmail, language, sinceMs) {
  var email = normEmail_(studentEmail);
  var tz = ctx.tz;
  var now = ctx.now;
  var on = settings.sections;
  var mine = gdSubs_(ctx)[email] || [];
  var sum = { studentName: gdStudentName_(email, mine), className: cls.name, language: gdLang_(language), sections: on,
    grades: [], missing: [], upcoming: [], sessions: [], skills: { improving: [], needsWork: [] } };
  if (on.grades) {
    mine.filter(function (r) { return gdIsReleased_(r) && (!String(r.Class || '') || String(r.Class) === cls.id); }).forEach(function (r) {
      var at = parseWhen_(r['Released At'], tz);
      if (at === null || at <= sinceMs || at > now) return;
      var pct = String(r['Final Percentage (%)']) !== '' ? r['Final Percentage (%)'] : r['Percentage (%)'];
      sum.grades.push({ title: String(r['Test Title'] || r['Test Code']), percent: Math.round(num_(pct, 0)), day: gdDay_(at, tz), _t: at });
    });
    sum.grades.sort(function (a, b) { return b._t - a._t; });
    sum.grades = sum.grades.slice(0, GD_LIST_MAX).map(function (g) { return { title: g.title, percent: g.percent, day: g.day }; });
  }
  if (on.missing || on.upcoming) {
    var handedIn = {};
    mine.forEach(function (r) {
      var st = String(r.Status);
      if (st === STATUS_CLOSED || st === STATUS_NOT_ROSTER || st === STATUS_EXTRA) return;
      handedIn[normalizeCode_(r['Test Code'])] = true;
    });
    var miss = [];
    var up = [];
    gdAssignments_(ctx, cls.id).forEach(function (a) {
      var pub = parseWhen_(a.publishAt, tz);
      var opens = parseWhen_(a.opensAt, tz);
      if ((pub !== null && pub > now) || (opens !== null && opens > now) || handedIn[a.testCode]) return;
      var due = effectiveDue_(a, accommodationFor_(email, a.testCode), tz);
      if (due === null) return;
      var item = { title: a.title || a.testCode, day: gdDay_(due, tz), _t: due };
      if (due <= now) miss.push(item);
      else if (due <= now + GD_UPCOMING_DAYS * 86400000) up.push(item);
    });
    miss.sort(function (a, b) { return b._t - a._t; });
    up.sort(function (a, b) { return a._t - b._t; });
    if (on.missing) sum.missing = miss.slice(0, GD_LIST_MAX).map(function (x) { return { title: x.title, day: x.day }; });
    if (on.upcoming) sum.upcoming = up.slice(0, GD_LIST_MAX).map(function (x) { return { title: x.title, day: x.day }; });
  }
  if (on.tutoring) sum.sessions = gdTutoring_(ctx, email, sinceMs);
  if (on.skills) sum.skills = gdSkills_(ctx, mine);
  return sum;
}
function gdSince_(settings, nowMs) {
  var last = settings.lastCycleAt ? Date.parse(settings.lastCycleAt) : NaN;
  return isNaN(last) ? nowMs - GD_SINCE_DEFAULT_DAYS * 86400000 : last;
}
function gdRosterHas_(cls, email) { return (cls.emails || []).indexOf(email) >= 0; }

// ---------- admin actions ----------
function gdClass_(body) {
  var id = String(body.classId || '');
  if (!ID_SAFE_RE.test(id)) return null;
  return classOfId_(id);
}

function apiAdmin_guardianList(body, auth) {
  var cls = gdClass_(body);
  if (!cls) return { result: 'error', error: 'unknown_class' };
  var list = gdGuardians_().filter(function (g) { return String(g.classId) === cls.id; }).map(gdGuardianPublic_);
  var log = getSheet_(GD_LOG_SHEET, GD_LOG_HEADERS);
  var last = log.getLastRow();
  var recent = [];
  if (last >= 2) {
    log.getRange(Math.max(2, last - 29), 1, last - Math.max(2, last - 29) + 1, GD_LOG_HEADERS.length).getValues().forEach(function (v) {
      if (String(v[1]) === cls.id) recent.push({ time: iso_(v[0]), studentEmail: String(v[2]), guardianEmail: String(v[3]), status: String(v[4]), detail: String(v[5]) });
    });
  }
  return { result: 'success', guardians: list, settings: gdSettingsOf_(gdSettingsRow_(cls.id), cls.id), log: recent.reverse().slice(0, 15) };
}

// Add or update one guardian. Opting out (unsubscribed) is sticky: only the guardian can undo it, never a teacher edit.
function gdUpsert_(cls, rec, actor) {
  var student = normEmail_(rec.studentEmail);
  var guardian = normEmail_(rec.guardianEmail);
  if (!gdIsEmail_(student)) return { error: 'bad_student_email' };
  if (!gdIsEmail_(guardian)) return { error: 'bad_guardian_email' };
  if (!gdRosterHas_(cls, student)) return { error: 'student_not_on_roster' };
  var existing = gdGuardians_().filter(function (g) { return String(g.classId) === cls.id && normEmail_(g.studentEmail) === student && normEmail_(g.guardianEmail) === guardian; })[0];
  var o = existing || { classId: cls.id, studentEmail: student, guardianEmail: guardian, unsubscribed: false, addedAt: new Date().toISOString(), lastCycle: '' };
  if (rec.name !== undefined || !existing) o.name = text_(gdClean_(rec.name, 120));
  if (rec.language !== undefined || !existing) o.language = gdLang_(rec.language);
  if (rec.active !== undefined || !existing) o.active = rec.active === undefined ? true : (rec.active === true || rec.active === 'true');
  csWrite_(GD_SHEET, GD_HEADERS, o);
  return { added: !existing };
}

function apiAdmin_guardianSave(body, auth) {
  var cls = gdClass_(body);
  if (!cls) return { result: 'error', error: 'unknown_class' };
  var g = body.guardian && typeof body.guardian === 'object' ? body.guardian : body;
  return withLock_(function () {
    var r = gdUpsert_(cls, g, actorOf_(auth));
    if (r.error) return { result: 'error', error: r.error };
    return { result: 'success', added: r.added };
  });
}

function apiAdmin_guardianRemove(body, auth) {
  var cls = gdClass_(body);
  if (!cls) return { result: 'error', error: 'unknown_class' };
  var student = normEmail_(body.studentEmail);
  var guardian = normEmail_(body.guardianEmail);
  return withLock_(function () {
    var hit = gdGuardians_().filter(function (g) { return String(g.classId) === cls.id && normEmail_(g.studentEmail) === student && normEmail_(g.guardianEmail) === guardian; })[0];
    if (!hit) return { result: 'error', error: 'not_found' };
    csDelete_(GD_SHEET, GD_HEADERS, hit._row);
    return { result: 'success' };
  });
}

// CSV text (studentEmail, guardianEmail, name[, language]) or an already parsed `rows` array. Bad lines are reported, good lines saved.
function apiAdmin_guardianImport(body, auth) {
  var cls = gdClass_(body);
  if (!cls) return { result: 'error', error: 'unknown_class' };
  var parsed;
  if (typeof body.csv === 'string') parsed = gdParseCsv_(body.csv);
  else if (Array.isArray(body.rows)) parsed = { rows: body.rows.map(function (r) { return r || {}; }), errors: [] };
  else return { result: 'error', error: 'empty_csv' };
  if (!parsed.rows.length && !parsed.errors.length) return { result: 'error', error: 'empty_csv' };
  if (parsed.rows.length + parsed.errors.length > GD_MAX_IMPORT) return { result: 'error', error: 'too_many_rows' };
  return withLock_(function () {
    var added = 0, updated = 0;
    var errors = parsed.errors.slice();
    parsed.rows.forEach(function (r, i) {
      var res = gdUpsert_(cls, r, actorOf_(auth));
      if (res.error) errors.push({ line: typeof body.csv === 'string' ? undefined : i + 1, student: normEmail_(r.studentEmail), error: res.error });
      else if (res.added) added++; else updated++;
    });
    return { result: 'success', added: added, updated: updated, skipped: errors.length, errors: errors.slice(0, 50) };
  });
}

// Classroom guardians API: Classroom.UserProfiles.Guardians.list(studentId). Needs the guardianlinks scope and a teacher who may see
// guardians; both problems come back as classroom_not_teacher / classroom_error with a detail the teacher can read.
function apiAdmin_guardianImportClassroom(body, auth) {
  var cls = gdClass_(body);
  if (!cls) return { result: 'error', error: 'unknown_class' };
  if (!cls.classroomCourseId) return { result: 'error', error: 'classroom_not_linked' };
  if (!classroomOn_()) return classroomUnavailable_();
  var students = classroomGuard_(function () { return classroomStudents_(cls.classroomCourseId); });
  if (!students.ok) return classroomFail_(students.err);
  var found = [];
  for (var i = 0; i < students.value.length; i++) {
    var s = students.value[i] || {};
    var email = normEmail_(s.profile && s.profile.emailAddress);
    if (!s.userId || !email || !gdRosterHas_(cls, email)) continue;
    var g = classroomGuard_(function () {
      return classroomPages_(function (opt) { return Classroom.UserProfiles.Guardians.list(s.userId, opt); }, 'guardians');
    });
    if (!g.ok) return classroomFail_(g.err);
    g.value.forEach(function (x) {
      var p = (x && x.guardianProfile) || {};
      found.push({ studentEmail: email, guardianEmail: normEmail_(p.emailAddress || x.invitedEmailAddress), name: p.name && p.name.fullName || '', language: 'en' });
    });
  }
  return withLock_(function () {
    var added = 0, updated = 0, skipped = 0;
    found.forEach(function (r) {
      var res = gdUpsert_(cls, r, actorOf_(auth));
      if (res.error) skipped++; else if (res.added) added++; else updated++;
    });
    return { result: 'success', added: added, updated: updated, skipped: skipped };
  });
}

function apiAdmin_guardianSaveSettings(body, auth) {
  var cls = gdClass_(body);
  if (!cls) return { result: 'error', error: 'unknown_class' };
  var inc = body.settings && typeof body.settings === 'object' ? body.settings : {};
  return withLock_(function () {
    var cur = gdSettingsOf_(gdSettingsRow_(cls.id), cls.id);
    var next = {
      classId: cls.id, enabled: inc.enabled === undefined ? cur.enabled : (inc.enabled === true || inc.enabled === 'true'),
      frequency: inc.frequency === undefined ? cur.frequency : (inc.frequency === 'biweekly' ? 'biweekly' : 'weekly'),
      weekday: inc.weekday === undefined ? cur.weekday : Math.floor(num_(inc.weekday, cur.weekday)),
      sections: inc.sections === undefined ? cur.sections : gdCleanSections_(inc.sections), previewed: cur.previewed,
      lastCycleAt: cur.lastCycleAt, activeCycle: cur.activeCycle, appUrl: cur.appUrl
    };
    if (next.weekday < 0 || next.weekday > 6) return { result: 'error', error: 'invalid_weekday' };
    if (inc.appUrl !== undefined) {
      var u = String(inc.appUrl || '').trim().slice(0, 300);
      if (u && !/^https?:\/\/[^\s"'<>]+$/i.test(u)) return { result: 'error', error: 'invalid_url' };
      next.appUrl = u;
    }
    if (next.enabled && !cur.previewed) return { result: 'error', error: 'preview_required' };
    if (!next.enabled) next.activeCycle = ''; // turning it off cancels a send that is half done
    gdWriteSettings_(cls.id, next, actorOf_(auth));
    return { result: 'success', settings: gdSettingsOf_(gdSettingsRow_(cls.id), cls.id) };
  });
}

// The exact email for one student, with placeholder links (a preview never mints a working link). Opening it sets the
// "previewed" flag that unlocks the first real send.
function apiAdmin_guardianPreview(body, auth) {
  var cls = gdClass_(body);
  if (!cls) return { result: 'error', error: 'unknown_class' };
  var student = normEmail_(body.studentEmail);
  if (!gdRosterHas_(cls, student)) return { result: 'error', error: 'student_not_on_roster' };
  var settings = gdSettingsOf_(gdSettingsRow_(cls.id), cls.id);
  var g = gdGuardians_().filter(function (x) { return String(x.classId) === cls.id && normEmail_(x.studentEmail) === student; })[0];
  var language = body.language ? gdLang_(body.language) : (g ? gdLang_(g.language) : 'en');
  var now = new Date().getTime();
  var summary = gdSummary_(gdContext_(now), cls, settings, student, language, gdSince_(settings, now));
  var base = gdAppBase_(settings);
  summary.links = { view: gdLink_(base, 'view=guardian&t=example'), unsubscribe: gdLink_(base, 'view=guardian&t=example&unsubscribe=1') };
  withLock_(function () {
    var fresh = gdSettingsOf_(gdSettingsRow_(cls.id), cls.id);
    if (!fresh.previewed) { fresh.previewed = true; gdWriteSettings_(cls.id, fresh, actorOf_(auth)); }
  });
  return { result: 'success', summary: summary, subject: gdSubject_(summary), text: gdText_(summary), html: gdHtml_(summary), noAppUrl: !base };
}

function gdQuotaOk_() {
  try { return typeof MailApp === 'undefined' || !MailApp.getRemainingDailyQuota || MailApp.getRemainingDailyQuota() >= GD_MIN_QUOTA; } catch (e) { return true; }
}
function gdSend_(to, summary) {
  MailApp.sendEmail({ to: to, subject: gdSubject_(summary), htmlBody: gdHtml_(summary), body: gdText_(summary), name: 'ChemistryWorks' });
}

function apiAdmin_guardianSendTest(body, auth) {
  var cls = gdClass_(body);
  if (!cls) return { result: 'error', error: 'unknown_class' };
  var to = normEmail_(auth && auth.via === 'google' ? auth.email : '');
  if (!gdIsEmail_(to)) return { result: 'error', error: 'no_email' };
  var student = normEmail_(body.studentEmail);
  if (!gdRosterHas_(cls, student)) return { result: 'error', error: 'student_not_on_roster' };
  if (!gdQuotaOk_()) return { result: 'error', error: 'quota_low' };
  var settings = gdSettingsOf_(gdSettingsRow_(cls.id), cls.id);
  var g = gdGuardians_().filter(function (x) { return String(x.classId) === cls.id && normEmail_(x.studentEmail) === student; })[0];
  var now = new Date().getTime();
  var summary = gdSummary_(gdContext_(now), cls, settings, student, g ? g.language : 'en', gdSince_(settings, now));
  var base = gdAppBase_(settings);
  summary.links = { view: gdLink_(base, 'view=guardian&t=example'), unsubscribe: gdLink_(base, 'view=guardian&t=example&unsubscribe=1') };
  try { gdSend_(to, summary); } catch (e) { return { result: 'error', error: 'send_failed' }; }
  return { result: 'success', to: to };
}

// ---------- the daily trigger ----------
function setupGuardianTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'guardianDigestRun') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('guardianDigestRun').timeBased().everyDays(1).atHour(7).create();
  return ['guardianDigestRun'];
}

function gdDaysBetween_(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

// Checks every class that has updates on. A class whose weekday has come starts a "cycle"; guardians are emailed until the daily
// quota or the batch limit runs out, and the next run carries on where this one stopped. -> { sent, stopped: '' | 'quota' | 'batch' }.
function guardianDigestRun() {
  var now = new Date().getTime();
  var tz = scriptTz_();
  var today = gdDay_(now, tz);
  var weekday = new Date(today + 'T00:00:00Z').getUTCDay();
  var ctx = gdContext_(now);
  var sent = 0;
  var stopped = '';
  var settingsRows = csRows_(GD_SETTINGS_SHEET, GD_SETTINGS_HEADERS);
  for (var i = 0; i < settingsRows.length && !stopped; i++) {
    var classId = String(settingsRows[i].classId);
    var settings = gdSettingsOf_(settingsRows[i], classId);
    var cls = classOfId_(classId);
    if (!cls || !settings.enabled || !settings.previewed) continue;
    if (!settings.activeCycle) {
      var lastDay = settings.lastCycleAt ? gdDay_(Date.parse(settings.lastCycleAt), tz) : '';
      var gap = settings.frequency === 'biweekly' ? 14 : 7;
      if (weekday !== settings.weekday || (lastDay && gdDaysBetween_(lastDay, today) < gap)) continue;
      settings.activeCycle = today;
      gdWriteSettings_(classId, settings, 'trigger');
    }
    var since = gdSince_(settings, now);
    var base = gdAppBase_(settings);
    var todo = gdGuardians_().filter(function (g) {
      return String(g.classId) === classId && (g.active === '' || boolCell_(g.active)) && !boolCell_(g.unsubscribed) && String(g.lastCycle) !== settings.activeCycle
        && gdRosterHas_(cls, normEmail_(g.studentEmail));
    });
    for (var j = 0; j < todo.length; j++) {
      var g = todo[j];
      if (sent >= GD_BATCH) { stopped = 'batch'; break; }
      if (!gdQuotaOk_()) { stopped = 'quota'; gdLog_(classId, '', '', 'quota_low', 'Stopped: the daily email quota is nearly used. The rest go out on the next run.'); break; }
      var student = normEmail_(g.studentEmail);
      var guardian = normEmail_(g.guardianEmail);
      try {
        var summary = gdSummary_(ctx, cls, settings, student, g.language, since);
        var token = gdMakeToken_(student, guardian, classId, now);
        summary.links = { view: gdLink_(base, 'view=guardian&t=' + token), unsubscribe: gdLink_(base, 'view=guardian&t=' + token + '&unsubscribe=1') };
        gdSend_(guardian, summary);
        g.lastCycle = settings.activeCycle;
        csWrite_(GD_SHEET, GD_HEADERS, g);
        gdLog_(classId, student, guardian, 'sent', settings.activeCycle);
        sent++;
      } catch (e) {
        g.lastCycle = settings.activeCycle; // do not retry a failing address all day
        csWrite_(GD_SHEET, GD_HEADERS, g);
        gdLog_(classId, student, guardian, 'error', String((e && e.message) || e));
      }
    }
    if (!stopped) {
      settings.lastCycleAt = new Date(now).toISOString();
      settings.activeCycle = '';
      gdWriteSettings_(classId, settings, 'trigger');
    }
  }
  return { sent: sent, stopped: stopped };
}

// ---------- public actions (no sign-in; the signed token is the credential) ----------
function gdFindGuardian_(t) {
  return gdGuardians_().filter(function (g) {
    return normEmail_(g.studentEmail) === t.s && normEmail_(g.guardianEmail) === t.g && (!t.c || String(g.classId) === t.c);
  });
}

// The read-only summary for the guardian page: last two weeks of the student named in the token, nothing about anyone else.
function apiPublic_guardianSummary(body) {
  var t = gdVerifyToken_(body && body.t, false);
  if (!t.ok) return { result: 'error', error: t.error };
  var rows = gdFindGuardian_(t).filter(function (g) { return g.active === '' || boolCell_(g.active); });
  if (!rows.length) return { result: 'error', error: 'invalid_token' };
  var cls = classOfId_(String(rows[0].classId));
  if (!cls) return { result: 'error', error: 'invalid_token' };
  var settings = gdSettingsOf_(gdSettingsRow_(cls.id), cls.id);
  var now = new Date().getTime();
  var summary = gdSummary_(gdContext_(now), cls, settings, t.s, rows[0].language, now - GD_SINCE_DEFAULT_DAYS * 86400000);
  return { result: 'success', summary: summary, expiresAt: new Date(t.exp).toISOString() };
}

// Stops every email to this guardian for this student, in every class. An old link still works: opting out should never expire.
function apiPublic_guardianUnsubscribe(body) {
  var t = gdVerifyToken_(body && body.t, true);
  if (!t.ok) return { result: 'error', error: t.error };
  return withLock_(function () {
    var rows = gdGuardians_().filter(function (g) { return normEmail_(g.studentEmail) === t.s && normEmail_(g.guardianEmail) === t.g; });
    if (!rows.length) return { result: 'error', error: 'invalid_token' };
    rows.forEach(function (g) { g.unsubscribed = true; csWrite_(GD_SHEET, GD_HEADERS, g); gdLog_(String(g.classId), t.s, t.g, 'unsubscribed', ''); });
    return { result: 'success' };
  });
}

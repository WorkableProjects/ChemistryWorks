// ChemSIS backend (Phase 3). Contract: docs/ARCHITECTURE.md "ChemSIS (9.0.0 data contract)". Plan: docs/v9-sis-plan.md.
//
// ChemSIS READS ChemistryWorks and Chem Scheduler sheets (never writes them) and owns five sheets: SisGradebooks, SisItems, SisScores,
// SisNotes, SisAudit (created by getSheet_ on first use). All of this file lives in the one shared Apps Script global scope, so every name
// starts with sis / Sis / SIS_. The grade engine mirror is SisGrade.gs. Actions are plugged in through Code.gs' extension mechanism
// (a global apiPublic_<action>(body) is called by doPost); each one does its own role check:
//   staff   = verifyAdmin (Admins sheet via requireAdmin_, or the admin key) OR an active Chem Scheduler owner / tutor (requireScheduler_)
//   student = studentFromToken_ (verified token); the email in the reply comes ONLY from the token.
//
// Version stamp: Script Property sis:ver (v<number>). sisBump_() runs on every sis* write and, via the hooks listed in the
// hand-off notes (sisBumpFor_ / sisBumpForCs_ / sisBump_ from Code.gs), on every ChemistryWorks / Chem Scheduler write ChemSIS reads.

var SIS_GRADEBOOK_SHEET = 'SisGradebooks';
var SIS_GRADEBOOK_HEADERS = ['id', 'categoriesJson', 'termsJson', 'term', 'missingZero', 'updatedBy', 'updatedAt', 'ecJson'];
var SIS_ITEMS_SHEET = 'SisItems';
var SIS_ITEMS_HEADERS = ['id', 'title', 'categoryId', 'pointsPossible', 'assignedAt', 'dueAt', 'source', 'cwKey', 'released', 'createdBy', 'createdAt', 'ecSkip', 'classIds'];
var SIS_SCORES_SHEET = 'SisScores';
var SIS_SCORES_HEADERS = ['itemId', 'email', 'points', 'code', 'comment', 'isOverride', 'reason', 'updatedBy', 'updatedAt'];
var SIS_NOTES_SHEET = 'SisNotes';
var SIS_NOTES_HEADERS = ['id', 'email', 'note', 'by', 'at'];
var SIS_EC_SHEET = 'SisEc';
var SIS_EC_HEADERS = ['email', 'excluded', 'override', 'reason', 'updatedBy', 'updatedAt', 'adjust'];
var SIS_AUDIT_SHEET = 'SisAudit';
var SIS_AUDIT_HEADERS = ['time', 'by', 'action', 'target', 'old', 'new', 'reason'];

var SIS_VER_PROP = 'sis:ver';
var SIS_TTL = 120;                 // seconds, like the other cached lists
var SIS_CACHE_GUARD = 90000;       // CacheService caps a value near 100 KB
var SIS_CHUNK_TARGET = 80000;
var SIS_MAX_CHANGES = 200;
var SIS_MAX_NOTE = 2000;
var SIS_MAX_COMMENT = 500;
var SIS_MAX_TOPICS = 10;
var SIS_BATCH_MAX = 50;
var SIS_STUDENT_ACTIONS_ = { sisMyRecord: 1, sisMyTopicReport: 1 };
var SIS_WRITE_ACTIONS_ = { sisSaveGradebook: 1, sisSaveItem: 1, sisDeleteItem: 1, sisSaveScores: 1, sisRevertScore: 1, sisSaveNote: 1, sisSaveEc: 1, sisSaveEcStudent: 1, sisImportTests: 1 };
var SIS_ATT_MAP_ = { attended: 'present', present: 'present', late: 'late', no_show: 'absent', absent: 'absent' };
var SIS_DEFAULT_SETTINGS_ = {
  categories: [
    { id: 'cat_tests', group: 'Assessments', name: 'Unit Tests', weight: 35, order: 1 },
    { id: 'cat_quizzes', group: 'Assessments', name: 'Quizzes', weight: 20, order: 2 },
    { id: 'cat_cers', group: 'Labs', name: 'CERs/Projects', weight: 20, order: 3 },
    { id: 'cat_labs', group: 'Labs', name: 'Labs/Activities', weight: 10, order: 4 },
    { id: 'cat_notebook', group: '', name: 'Notebook/Engagement/Practice', weight: 15, order: 5 }
  ],
  missingZero: true
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function sisErr_(code, extra) { var o = { result: 'error', error: code }; if (extra) for (var k in extra) o[k] = extra[k]; return o; }
function sisNum_(v) {
  if (v === '' || v === null || v === undefined || typeof v === 'boolean') return null;
  var n = typeof v === 'number' ? v : parseFloat(v);
  return isFinite(n) ? n : null;
}
function sisBool_(v, dflt) {
  if (v === true || v === 'true' || v === 'TRUE') return true;
  if (v === false || v === 'false' || v === 'FALSE') return false;
  return dflt;
}
function sisTime_(v) { return v === undefined || v === null || v === '' ? '' : (v instanceof Date ? (isNaN(v.getTime()) ? '' : v.toISOString()) : String(v)); }
function sisMs_(v) { var ms = parseWhen_(v, scriptTz_()); return ms === null ? null : ms; }
function sisSameTime_(a, b) {
  a = sisTime_(a); b = sisTime_(b);
  if (a === b) return true;
  if (!a || !b) return false;
  var x = sisMs_(a), y = sisMs_(b);
  return x !== null && y !== null && x === y;
}
// 'YYYY-MM-DD' calendar day in the script time zone of a millisecond instant.
function sisDayOfMs_(ms) { return Utilities.formatDate(new Date(ms), scriptTz_(), 'yyyy-MM-dd'); }
function sisToday_() { return sisDayOfMs_(Date.now()); }
// The calendar day an item or session belongs to: the literal date part of text, or the script-time-zone day of a Date.
function sisDay_(v) { return sisYmd_(v) || ''; }
function sisBy_(auth) { return auth && auth.via === 'google' ? auth.email : 'ADMIN_KEY'; }
function sisEmailOk_(e) { return EMAIL_RE.test(e); }

function sisRead_(name, headers) {
  var r = sheetRows_(name, headers), out = [];
  for (var i = 0; i < r.values.length; i++) {
    var o = { _row: i + 2 };
    for (var j = 0; j < headers.length; j++) o[headers[j]] = r.values[i][j];
    out.push(o);
  }
  return out;
}
function sisWrite_(name, headers, o) {
  var sheet = getSheet_(name, headers);
  var vals = headers.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; });
  if (o._row) sheet.getRange(o._row, 1, 1, headers.length).setValues([vals]);
  else { sheet.appendRow(vals); o._row = sheet.getLastRow(); }
}
function sisAudit_(auth, action, target, oldV, newV, reason) {
  getSheet_(SIS_AUDIT_SHEET, SIS_AUDIT_HEADERS).appendRow([new Date(), text_(sisBy_(auth)), text_(action), text_(target), text_(String(oldV == null ? '' : oldV).slice(0, 500)),
    text_(String(newV == null ? '' : newV).slice(0, 500)), text_(String(reason == null ? '' : reason).slice(0, 500))]);
}

// ---------------------------------------------------------------------------
// Version stamp and cache (120 s TTL, version in every key, chunked past the size guard)
// ---------------------------------------------------------------------------

function sisVersionNumber_() { return parseInt(PropertiesService.getScriptProperties().getProperty(SIS_VER_PROP), 10) || 0; }
function sisVersion_() { return 'v' + sisVersionNumber_(); }
function sisSetVer_() {
  var p = PropertiesService.getScriptProperties();
  var n = (parseInt(p.getProperty(SIS_VER_PROP), 10) || 0) + 1;
  p.setProperty(SIS_VER_PROP, String(n));
  return 'v' + n;
}
// Increments the stamp under the script lock. The student submit path takes no lock, so after 3 s it bumps unlocked rather than wait.
function sisBump_() {
  var res = tryLockRun_(3000, sisSetVer_);
  return res && res.busy ? sisSetVer_() : res;
}
// Hook for Code.gs bustFor_(body): admin writes that change what ChemSIS reads.
var SIS_SOURCE_WRITES_ = { saveGrade: 1, releaseAll: 1, allowRetake: 1, applyRegrade: 1, saveAssignment: 1, deleteAssignment: 1, saveClass: 1, deleteClass: 1,
  publishTest: 1, deleteTest: 1, saveTag: 1, deleteTag: 1, mergeTags: 1, saveAccommodation: 1, deleteAccommodation: 1, extendWindow: 1,
  linkClassroomCourse: 1, importClassroomRoster: 1 };
function sisBumpFor_(body) {
  var a = body && body.action ? String(body.action) : '';
  if (SIS_SOURCE_WRITES_[a]) sisSetVer_(); // lock-free: any change of stamp invalidates the cache
}
// Hook for csHandle_ (Chem Scheduler): every successful action except the read-only ones changes bookings, slots or attendance.
function sisBumpForCs_(body) {
  var a = body && body.action ? String(body.action) : '';
  if (!/^cs(Get|List|My|Whoami|Feed|RotateFeed|AtRisk|Ical)/.test(a)) sisBump_();
}

function sisCache_() { try { return CacheService.getScriptCache(); } catch (e) { return null; } }

var SIS_ARRAY_KEYS_ = ['students', 'scores', 'bookings'];
var SIS_MAP_KEYS_ = ['attendanceTotals', 'results'];

// A per-student bundle: everything in the payload that belongs to one email.
function sisBundles_(payload, spec) {
  var idx = {};
  spec.arrays.forEach(function (k) {
    idx[k] = {};
    (payload[k] || []).forEach(function (r) { (idx[k][r.email] = idx[k][r.email] || []).push(r); });
  });
  return (payload.students || []).map(function (s) {
    var b = { email: s.email, arrays: {}, maps: {} };
    spec.arrays.forEach(function (k) { b.arrays[k] = idx[k][s.email] || []; });
    spec.maps.forEach(function (k) { if (payload[k] && Object.prototype.hasOwnProperty.call(payload[k], s.email)) b.maps[k] = payload[k][s.email]; });
    return b;
  });
}
function sisCachePut_(key, payload, spec) {
  var cache = sisCache_();
  if (!cache) return;
  try {
    var raw = JSON.stringify(payload);
    if (raw.length < SIS_CACHE_GUARD) { cache.put(key, raw, SIS_TTL); return; }
    var shared = {};
    for (var k in payload) if (spec.arrays.indexOf(k) < 0 && spec.maps.indexOf(k) < 0) shared[k] = payload[k];
    var bundles = sisBundles_(payload, spec);
    var chunks = [], cur = null, size = 0;
    var sharedLen = JSON.stringify(shared).length;
    bundles.forEach(function (b) {
      var len = JSON.stringify(b).length;
      if (!cur || size + len > SIS_CHUNK_TARGET) { cur = []; chunks.push(cur); size = chunks.length === 1 ? sharedLen : 0; }
      cur.push(b); size += len;
    });
    if (!chunks.length) chunks.push([]);
    chunks.forEach(function (list, i) {
      var part = { arrays: {}, maps: {} };
      spec.arrays.forEach(function (k) { part.arrays[k] = []; });
      spec.maps.forEach(function (k) { part.maps[k] = {}; });
      list.forEach(function (b) {
        spec.arrays.forEach(function (k) { part.arrays[k] = part.arrays[k].concat(b.arrays[k]); });
        spec.maps.forEach(function (k) { if (b.maps[k] !== undefined) part.maps[k][b.email] = b.maps[k]; });
      });
      var chunk = i === 0 ? { shared: shared, part: part } : { part: part };
      cache.put(key + ':' + i, JSON.stringify(chunk), SIS_TTL);
    });
    cache.put(key + ':n', String(chunks.length), SIS_TTL);
  } catch (e) { /* too big or quota: skip, the next read rebuilds */ }
}
function sisCacheGet_(key, spec) {
  var cache = sisCache_();
  if (!cache) return null;
  try {
    var hit = cache.get(key);
    if (hit) return JSON.parse(hit);
    var n = parseInt(cache.get(key + ':n'), 10);
    if (!n) return null;
    var out = null;
    for (var i = 0; i < n; i++) {
      var raw = cache.get(key + ':' + i);
      if (!raw) return null; // a missing chunk is a miss
      var c = JSON.parse(raw);
      if (i === 0) {
        out = c.shared;
        spec.arrays.forEach(function (k) { out[k] = []; });
        spec.maps.forEach(function (k) { out[k] = {}; });
      }
      spec.arrays.forEach(function (k) { out[k] = out[k].concat(c.part.arrays[k] || []); });
      spec.maps.forEach(function (k) { var m = c.part.maps[k] || {}; for (var e in m) out[k][e] = m[e]; });
    }
    return out;
  } catch (e) { return null; }
}
var SIS_CLASS_SPEC_ = { arrays: ['students', 'scores', 'bookings'], maps: ['attendanceTotals', 'results'] };
var SIS_TOPIC_SPEC_ = { arrays: ['students'], maps: [] };
var SIS_PLAIN_SPEC_ = { arrays: [], maps: [] };

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

function sisStaffAuth_(body) {
  var a = requireAdmin_(body);
  if (a.ok) return { ok: true, email: a.email, via: a.via, role: a.role };
  var token = body && body.idToken ? String(body.idToken) : '';
  if (!token || a.error !== 'not_admin') return { ok: false, error: a.error };
  var s = requireScheduler_(body);
  if (s.ok && (s.role === 'owner' || s.role === 'tutor')) return { ok: true, email: s.email, via: 'google', role: s.role };
  return { ok: false, error: s.ok || s.error === 'not_scheduler' ? 'forbidden' : s.error };
}
function sisStaff_(body, fn) {
  var auth = sisStaffAuth_(body);
  if (!auth.ok) return sisErr_(auth.error);
  return fn(auth);
}
function sisStudent_(body, fn) {
  var who = studentFromToken_(body);
  if (who.error) return sisErr_(who.error);
  return fn(who);
}

// ---------------------------------------------------------------------------
// Settings, items, scores, notes (the ChemSIS sheets)
// ---------------------------------------------------------------------------

function sisCleanCategories_(list) {
  var out = (Array.isArray(list) ? list : []).map(function (c, i) {
    return { id: String(c.id), group: String(c.group || ''), name: String(c.name || ''), weight: num_(c.weight, 0), order: Math.floor(num_(c.order, i + 1)) };
  });
  out.sort(function (a, b) { return a.order - b.order; });
  return out;
}
function sisDefaultTerms_() { return JSON.parse(JSON.stringify(SIS_TERMS_)); } // BUSD semesters, from SisGrade.gs
function sisSettings_() {
  var rows = sisRead_(SIS_GRADEBOOK_SHEET, SIS_GRADEBOOK_HEADERS).filter(function (r) { return String(r.id) === 'main'; });
  var r = rows[0];
  var d = SIS_DEFAULT_SETTINGS_;
  if (!r) return { categories: JSON.parse(JSON.stringify(d.categories)), terms: sisDefaultTerms_(), term: '', missingZero: true, updatedBy: '', updatedAt: '', ec: sisNormalizeEc_(null) };
  var cats = sisCleanCategories_(parseJson_(r.categoriesJson, null));
  var ts = parseJson_(r.termsJson, null);
  var term = String(r.term || '').toLowerCase();
  return {
    categories: cats.length ? cats : JSON.parse(JSON.stringify(d.categories)),
    terms: Array.isArray(ts) && ts.length ? ts.map(function (t) { return { id: String(t.id), label: String(t.label || ''), start: String(t.start), end: String(t.end) }; }) : sisDefaultTerms_(),
    term: term === 's1' || term === 's2' ? term : '',
    missingZero: sisBool_(r.missingZero, true), updatedBy: String(r.updatedBy || ''), updatedAt: sisTime_(r.updatedAt),
    ec: sisNormalizeEc_(parseJson_(r.ecJson, null))
  };
}
// The grading period this sheet shows: { id, label, start, end, status: 'upcoming'|'current'|'ended', daysLeft }.
function sisTermOut_(settings) {
  var a = sisActiveTerm_({ settingTerm: settings.term, terms: settings.terms, today: sisToday_() });
  var t = a.term || { id: '', label: '', start: '', end: '' };
  return { id: t.id, label: t.label, start: t.start, end: t.end, status: a.status, daysLeft: a.daysLeft };
}
// Work belongs to the active term by due date; undated work counts.
function sisInActiveTerm_(settings, dueAt) {
  var d = sisDay_(dueAt), t = sisTermOut_(settings);
  return !d || (d >= t.start && d <= t.end);
}

function sisItemFromRow_(o) {
  return { _row: o._row, id: String(o.id), title: String(o.title || ''), categoryId: String(o.categoryId || ''), pointsPossible: num_(o.pointsPossible, 0),
    assignedAt: sisTime_(o.assignedAt), dueAt: sisTime_(o.dueAt), source: String(o.source) === 'cw' ? 'cw' : 'manual', cwKey: normalizeCode_(o.cwKey),
    released: sisBool_(o.released, true), createdBy: String(o.createdBy || ''), createdAt: sisTime_(o.createdAt), ecSkip: sisBool_(o.ecSkip, false),
    classIds: (parseJson_(o.classIds, []) || []).map(String).filter(Boolean) };
}
function sisItemsAll_() {
  return sisRead_(SIS_ITEMS_SHEET, SIS_ITEMS_HEADERS).filter(function (r) { return String(r.id) !== ''; }).map(sisItemFromRow_);
}
function sisWriteItem_(it) {
  sisWrite_(SIS_ITEMS_SHEET, SIS_ITEMS_HEADERS, { _row: it._row, id: text_(it.id), title: text_(it.title), categoryId: text_(it.categoryId), pointsPossible: it.pointsPossible,
    assignedAt: it.assignedAt, dueAt: it.dueAt, source: it.source, cwKey: text_(it.cwKey), released: it.released !== false, createdBy: text_(it.createdBy), createdAt: it.createdAt, ecSkip: it.ecSkip === true ? true : '',
    classIds: it.classIds && it.classIds.length ? JSON.stringify(it.classIds) : '' });
}
// Contract item shape.
function sisItemOut_(it) {
  return { id: it.id, title: it.title, categoryId: it.categoryId, pointsPossible: it.pointsPossible, assignedAt: it.assignedAt, dueAt: it.dueAt, source: it.source,
    cwKey: it.cwKey, released: it.released, createdBy: it.createdBy, createdAt: it.createdAt, ecSkip: it.ecSkip === true, classIds: (it.classIds || []).slice() };
}

// A ChemWorks test brought into ChemSIS without a class assignment (sisImportTests) stands in for one: the item's classIds say which
// classes see it, and its own assignedAt / dueAt are the dates. A real Assignments row for the class wins.
function sisImportedAssignment_(it, classId) {
  if (it.source !== 'cw' || !it.classIds || it.classIds.indexOf(classId) < 0) return null;
  return { id: 'imp_' + it.id, classId: classId, testCode: it.cwKey, title: it.title, opensAt: it.assignedAt || '', dueAt: it.dueAt || '', lateAllowed: true, publishAt: '', createdAt: it.createdAt, imported: true };
}

// Points a ChemistryWorks test is worth: the questions' points, a pooled section counting the questions drawn (draw x points).
function sisTestPoints_(test) {
  if (!test || typeof test !== 'object') return null;
  var qs = Array.isArray(test.questions) ? test.questions : [], pools = {}, bySec = {}, total = 0;
  (Array.isArray(test.sections) ? test.sections : []).forEach(function (s) {
    var n = Number(s && s.pool && s.pool.draw);
    if (s && n >= 1 && n === Math.floor(n)) pools[s.id] = n;
  });
  qs.forEach(function (q) {
    if (!q) return;
    if (pools[q.section] !== undefined) (bySec[q.section] = bySec[q.section] || []).push(q);
    else total += num_(q.points, 1);
  });
  for (var sec in bySec) {
    var list = bySec[sec], sum = 0;
    list.forEach(function (q) { sum += num_(q.points, 1); });
    total += Math.min(pools[sec], list.length) * (sum / list.length);
  }
  return Math.round(total * 100) / 100;
}
// Does a question belong to a pooled (draw-a-subset) section?
function sisPooledSections_(test) {
  var pools = {};
  (Array.isArray(test && test.sections) ? test.sections : []).forEach(function (s) {
    var n = Number(s && s.pool && s.pool.draw);
    if (s && n >= 1 && n === Math.floor(n)) pools[s.id] = true;
  });
  return pools;
}

// cwAdapter, part 1: a SisItems row (source cw, blank category) for every test a ChemistryWorks assignment uses, created the first time
// it is seen. One row covers that test in every class. Idempotent, and skipped while the version stamp has not moved since the last sync.
function sisSyncItems_() {
  var cache = sisCache_();
  var flag = 'sis:synced:' + sisVersion_();
  try { if (cache && cache.get(flag)) return false; } catch (e) { /* no cache */ }
  var created = withLock_(function () {
    var have = {};
    sisItemsAll_().forEach(function (it) { if (it.source === 'cw') have[it.cwKey] = true; });
    var now = new Date(), n = 0;
    assignmentsCached_().forEach(function (a) {
      var code = normalizeCode_(a.testCode);
      if (!code || have[code]) return;
      have[code] = true;
      var test = readTest_(code);
      var pts = sisTestPoints_(test);
      sisWriteItem_({ id: newId_('it'), title: String(a.title || (test && test.title) || code), categoryId: '', pointsPossible: pts === null ? 0 : pts,
        assignedAt: a.opensAt || a.publishAt || a.createdAt || '', dueAt: a.dueAt || '', source: 'cw', cwKey: code, released: true, createdBy: 'system', createdAt: now });
      n++;
    });
    return n;
  });
  if (created) sisBump_();
  try { if (cache) cache.put('sis:synced:' + sisVersion_(), '1', SIS_TTL); } catch (e2) { /* ignore */ }
  return created > 0;
}

function sisScoresMap_() {
  var map = {};
  sisRead_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS).forEach(function (r) {
    if (String(r.itemId) === '' || String(r.email) === '') return;
    map[String(r.itemId) + '|' + normEmail_(r.email)] = r;
  });
  return map;
}
function sisNotesAll_() {
  return sisRead_(SIS_NOTES_SHEET, SIS_NOTES_HEADERS).filter(function (r) { return String(r.id) !== ''; });
}
function sisNoteOut_(r) { return { id: String(r.id), note: String(r.note || ''), by: String(r.by || ''), at: sisTime_(r.at) }; }

// ---------------------------------------------------------------------------
// Adapters (read only)
// ---------------------------------------------------------------------------

// rosterAdapter: email -> { name, picture } from the Students sheet.
function sisStudentInfo_() {
  var out = {};
  readCols_(getSheet_(STUDENTS_SHEET, STUDENT_HEADERS), ['email', 'name', 'picture']).forEach(function (r) {
    var e = normEmail_(r.email);
    if (e) out[e] = { name: String(r.name || ''), picture: String(r.picture || '') };
  });
  return out;
}
function sisAccommodationOut_(a) {
  return { testCode: a.testCode, extraTime: a.extraTime > 1 ? a.extraTime : 0, extraAttempts: a.extraAttempts, reducedChoices: a.reducedChoices, readAloud: a.readAloud,
    extensionUntil: a.extensionUntil, notes: a.notes, updatedBy: a.updated_by, updatedAt: a.updated_at };
}

// cwAdapter, part 2: the latest counted submission per email|code. `cols` adds the heavy columns for topic reports.
// -> { 'email|CODE': { at, ms, status, released, points, late, drawn, grades, responses, note, name } }
function sisSubmissions_(codes, emails, heavy) {
  var cols = ['Timestamp', 'Student Name', 'Student Email', 'Test Code', 'Status', 'Score Achieved', 'Final Score', 'Released At', 'Late'];
  if (heavy) cols = cols.concat(['Drawn Questions', 'Grades (JSON)', 'Detailed Responses (JSON)', 'Teacher Note']);
  var want = codes ? codes.reduce(function (m, c) { m[c] = true; return m; }, {}) : null;
  var who = emails ? emails.reduce(function (m, e) { m[e] = true; return m; }, {}) : null;
  var out = {};
  readCols_(getSheet_(SUBMISSIONS_SHEET, SUBMISSION_HEADERS), cols).forEach(function (r) {
    var e = normEmail_(r['Student Email']), c = normalizeCode_(r['Test Code']);
    if ((want && !want[c]) || (who && !who[e])) return;
    var st = String(r.Status || '');
    if (st === STATUS_EXTRA || st === STATUS_CLOSED || st === STATUS_NOT_ROSTER) return;
    var at = sisTime_(r.Timestamp), ms = sisMs_(at) || 0, key = e + '|' + c;
    if (out[key] && out[key].ms > ms) return;
    var fin = sisNum_(r['Final Score']), auto = sisNum_(r['Score Achieved']);
    var o = { at: at, ms: ms, status: st, released: String(r['Released At'] === undefined || r['Released At'] === null ? '' : r['Released At']) !== '', points: fin !== null ? fin : auto,
      late: sisBool_(r.Late, false), name: String(r['Student Name'] || ''), releasedAt: sisTime_(r['Released At']) };
    if (heavy) {
      o.drawn = parseJson_(r['Drawn Questions'], []) || [];
      o.grades = parseJson_(r['Grades (JSON)'], {}) || {};
      o.responses = parseJson_(r['Detailed Responses (JSON)'], []) || [];
      o.note = String(r['Teacher Note'] || '');
    }
    out[key] = o;
  });
  return out;
}

// csAdapter: bookings (attendance normalised) and the slots they use, for a roster.
function sisBookingList_(classId, rosterSet, order) {
  var slots = {};
  csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).forEach(function (s) { slots[String(s.id)] = s; });
  var list = [];
  csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).forEach(function (b) {
    var e = normEmail_(b.student_email);
    if (!rosterSet[e]) return;
    var cid = String(b.class_id || '');
    if (cid && cid !== classId) return;
    var s = slots[String(b.slot_id)];
    if (!s) return;
    list.push({ id: String(b.id), slotId: String(b.slot_id), email: e, name: String(b.student_name || ''), classId: cid || classId, status: String(b.status) === 'cancelled' ? 'cancelled' : 'booked',
      attendance: SIS_ATT_MAP_[String(b.attendance || '')] || '', topic: String(b.topic || ''), _start: String(s.start || ''), _day: sisDay_(s.start) });
  });
  return { list: list, slots: slots };
}

// The effective score row of one student on one item (contract "Score row and status").
// c = { today, nowMs, subs, atts, scoreMap }; assignment is the class's assignment for a linked item.
function sisScoreRow_(item, assignment, email, c) {
  var srow = c.scoreMap[item.id + '|' + email] || null;
  var cw = item.source === 'cw';
  var r = { itemId: item.id, email: email, status: 'notTurnedIn', points: null, code: '', comment: '', cwStatus: '', cwPoints: null, released: true, isOverride: false,
    reason: '', submittedAt: '', late: false, updatedBy: '', updatedAt: '', pending: false, questionCount: null, answered: null };
  var dueDay = sisDay_(item.dueAt);
  if (cw && assignment) {
    var key = email + '|' + assignment.testCode;
    var sub = c.subs[key] || null;
    var acc = accommodationFor_(email, assignment.testCode);
    var st = assignmentStatus_(assignment, sub ? { submittedAt: sub.at, status: sub.status, released: sub.released } : null, c.atts[key] || null, acc, c.nowMs);
    r.cwStatus = st.status;
    if (acc && acc.extensionUntil && st.dueAt !== null && st.dueAt !== undefined) {
      var extDay = sisDayOfMs_(st.dueAt);
      if (extDay > dueDay) dueDay = extDay; // an extension moves the day a blank row becomes missing
    }
    if (sub) { r.cwPoints = sub.points; r.released = sub.released; r.submittedAt = sub.at; r.late = !!(st.late || sub.late); r.updatedAt = sub.at; r.pending = sub.status === STATUS_NEEDS_GRADING; }
    var ecSub = c.ecSubs ? c.ecSubs[key] : null;
    if (ecSub) { var cnt = sisEcCounts_(ecSub); r.questionCount = cnt.questionCount; r.answered = cnt.answered; }
  } else if (!cw) r.released = item.released !== false;
  var code = srow ? String(srow.code || '') : '';
  if (code !== 'excused' && code !== 'missing') code = '';
  r.code = code;
  r.comment = srow ? String(srow.comment || '') : '';
  var points = null;
  if (cw) {
    var ov = !!srow && sisBool_(srow.isOverride, false) && sisNum_(srow.points) !== null;
    points = ov ? sisNum_(srow.points) : r.cwPoints;
    r.isOverride = ov; r.reason = ov ? String(srow.reason || '') : '';
    if (ov) r.pending = false; // a teacher override is a grade
  } else if (srow) points = sisNum_(srow.points);
  if (srow) {
    r.updatedBy = String(srow.updatedBy || '');
    var ut = sisTime_(srow.updatedAt);
    if (ut) r.updatedAt = ut;
  }
  var past = !!dueDay && dueDay < c.today;
  var blank = !r.released || item.pointsPossible <= 0 ? 'notTurnedIn' : (past ? 'missing' : 'notTurnedIn');
  if (code === 'excused') r.status = 'excused';
  else if (code === 'missing') r.status = r.released && item.pointsPossible > 0 ? 'missing' : 'notTurnedIn'; // an explicit staff code counts at once, even before the due date
  else if (points !== null) { r.status = r.released ? 'scored' : 'notReleased'; r.points = points; }
  else r.status = blank;
  r._day = dueDay;
  return r;
}
function sisScoreOut_(r) {
  return { itemId: r.itemId, email: r.email, status: r.status, points: r.points, code: r.code, comment: r.comment, cwStatus: r.cwStatus, cwPoints: r.cwPoints,
    released: r.released, isOverride: r.isOverride, reason: r.reason, submittedAt: r.submittedAt, late: r.late, updatedBy: r.updatedBy, updatedAt: r.updatedAt,
    pending: r.pending, questionCount: r.questionCount, answered: r.answered };
}

// Extra credit: questions on the student's test (Tᵢ) and how many they answered (Aᵢ), from Detailed Responses (JSON).
// A response with no `answered` flag (older rows) counts as answered when it has an answer or earned points.
function sisEcCounts_(sub) {
  var list = Array.isArray(sub.responses) ? sub.responses.filter(function (r) { return r && r.questionId !== undefined && r.questionId !== null; }) : [];
  var answered = 0;
  list.forEach(function (r) {
    var a = r.answered === true || (r.answered === undefined && ((r.givenAnswer !== undefined && r.givenAnswer !== null && r.givenAnswer !== '') || (sisNum_(r.pointsEarned) || 0) > 0));
    if (a) answered++;
  });
  return { questionCount: list.length, answered: answered };
}
// Per-student EC flags (SisEc sheet): email -> { excluded, override, reason, updatedBy, updatedAt, _row }.
function sisEcStudents_() {
  var out = {};
  sisRead_(SIS_EC_SHEET, SIS_EC_HEADERS).forEach(function (r) {
    var e = normEmail_(r.email);
    if (!e) return;
    out[e] = { _row: r._row, excluded: sisBool_(r.excluded, false), override: sisNum_(r.override), adjust: sisNum_(r.adjust) || 0, reason: String(r.reason || ''), updatedBy: String(r.updatedBy || ''), updatedAt: sisTime_(r.updatedAt) };
  });
  return out;
}
function sisEcStudentOut_(o) {
  o = o || {};
  return { excluded: !!o.excluded, override: o.override === undefined ? null : o.override, adjust: Number(o.adjust) || 0, reason: o.reason || '', updatedBy: o.updatedBy || '', updatedAt: o.updatedAt || '' };
}

// Grade engine input for one student from their score rows (see SisGrade.gs). A held-back score removes its item for that student only.
function sisEngineInput_(items, rows, settings, today) {
  var eItems = [], scores = {};
  rows.forEach(function (r, i) {
    var it = items[i];
    eItems.push({ id: it.id, title: it.title, categoryId: it.categoryId, pointsPossible: it.pointsPossible,
      dueAt: r.status === 'missing' ? r._day : '', // blank rows only count as missing when ChemSIS says so
      released: it.released !== false && r.status !== 'notReleased' });
    if (r.status === 'scored') scores[it.id] = { points: r.points, code: '', isOverride: r.isOverride };
    else if (r.status === 'excused') scores[it.id] = { code: 'excused' };
    else if (r.status === 'missing' && settings.missingZero === false) scores[it.id] = { code: 'na' };
    else if (r.status === 'missing') scores[it.id] = { code: 'missing' };
  });
  return { categories: settings.categories, items: eItems, scores: scores, today: today };
}
function sisResultOf_(g, rows, categories) {
  var known = {};
  categories.forEach(function (c) { known[c.id] = true; });
  var missing = 0;
  g.items.forEach(function (r) { if (r.status === 'missing' && r.counts) missing++; });
  return { overall: { percent: g.percent, letter: g.letter, display: g.display },
    categories: g.categories.map(function (c) { return { id: c.id, counted: c.counted, earned: c.earned, possible: c.possible, active: c.active, percent: c.percent, display: c.display, letter: c.letter }; }),
    missing: missing };
}

// ---------------------------------------------------------------------------
// Merged record, staff (sisGetClass payload)
// ---------------------------------------------------------------------------

function sisClassById_(classId) {
  var list = classesCached_();
  for (var i = 0; i < list.length; i++) if (list[i].id === classId) return list[i];
  return null;
}
function sisClassItems_(cls, settings, itemsAll, today) {
  var nowMs = Date.now();
  var asg = {};
  var byCode = {};
  assignmentsCached_().forEach(function (a) {
    if (a.classId !== cls.id || !assignmentVisible_(a, nowMs)) return;
    var code = normalizeCode_(a.testCode);
    if (!byCode[code]) byCode[code] = a;
  });
  var tests = {};
  var items = [], assignments = [];
  itemsAll.forEach(function (it) {
    var o = sisItemOut_(it);
    if (it.source === 'cw') {
      var a = byCode[it.cwKey] || sisImportedAssignment_(it, cls.id);
      if (!a) return;
      if (!(it.cwKey in tests)) tests[it.cwKey] = readTest_(it.cwKey);
      var pts = sisTestPoints_(tests[it.cwKey]);
      if (pts !== null) o.pointsPossible = pts;
      o.assignedAt = a.opensAt || a.publishAt || a.createdAt || it.assignedAt;
      o.dueAt = a.dueAt || '';
      o.released = true;
      asg[o.id] = a;
      assignments.push({ id: a.id, classId: a.classId, itemId: o.id, testCode: normalizeCode_(a.testCode), opensAt: a.opensAt || a.publishAt || '', dueAt: a.dueAt || '' });
    }
    items.push(o);
  });
  return { items: items, assignments: assignments, byItem: asg };
}

function sisBuildClass_(classId) {
  var settings = sisSettings_();
  var q = sisTermOut_(settings);
  var cls = sisClassById_(classId);
  var ver = sisVersion_();
  var today = sisToday_(), nowMs = Date.now();
  var roster = [], seen = {};
  (cls.emails || []).forEach(function (e) { e = normEmail_(e); if (e && !seen[e]) { seen[e] = true; roster.push(e); } });
  var info = sisStudentInfo_();
  var accs = accommodationsAll_();
  var noteRows = sisNotesAll_();
  var ci = sisClassItems_(cls, settings, sisItemsAll_(), today);
  var items = ci.items;
  items = items.filter(function (i) { return sisInActiveTerm_(settings, i.dueAt); });
  var codes = ci.assignments.map(function (a) { return a.testCode; });
  var subs = codes.length ? sisSubmissions_(codes, roster, false) : {};
  var ec = settings.ec || sisNormalizeEc_(null);
  var ecCodes = [];
  if (ec.enabled) items.forEach(function (it) { if (it.source === 'cw' && sisEcEligible_(it) && ecCodes.indexOf(it.cwKey) < 0) ecCodes.push(it.cwKey); });
  var c = { today: today, nowMs: nowMs, subs: subs, atts: codes.length ? attemptMap_('', '') : {}, scoreMap: sisScoresMap_(),
    ecSubs: ecCodes.length ? sisSubmissions_(ecCodes, roster, true) : null };
  var ecStudents = ec.enabled ? sisEcStudents_() : {};
  var bk = sisBookingList_(cls.id, seen, roster);

  var students = [], scores = [], results = {}, bookings = [], totals = {}, usedSlots = {};
  var bookingsBy = {};
  var tutoringOffered = false; // EC factor A1 applies when the class has any tutoring booking this term
  bk.list.forEach(function (b) {
    if (!(b._day >= q.start && b._day <= q.end)) return;
    tutoringOffered = true;
    (bookingsBy[b.email] = bookingsBy[b.email] || []).push(b);
  });
  roster.forEach(function (email) {
    var sinfo = info[email] || {};
    var b0 = (bookingsBy[email] || [])[0];
    students.push({ email: email, name: sinfo.name || (b0 && b0.name) || email.split('@')[0], picture: sinfo.picture || '',
      accommodations: accs.filter(function (a) { return a.email === email; }).map(sisAccommodationOut_),
      notes: noteRows.filter(function (n) { return normEmail_(n.email) === email; }).map(sisNoteOut_), ec: sisEcStudentOut_(ecStudents[email]) });
    var rows = items.map(function (it) { return sisScoreRow_(it, ci.byItem[it.id] || null, email, c); });
    rows.forEach(function (r) { scores.push(sisScoreOut_(r)); });
    var g = sisComputeGrade_(sisEngineInput_(items, rows, settings, today));
    results[email] = sisResultOf_(g, rows, settings.categories);
    var t = { present: 0, late: 0, absent: 0, cancelled: 0 };
    (bookingsBy[email] || []).slice().sort(function (x, y) { return x._start < y._start ? -1 : x._start > y._start ? 1 : 0; }).forEach(function (b) {
      if (b.status === 'cancelled') t.cancelled++; else if (b.attendance) t[b.attendance]++;
      usedSlots[b.slotId] = true;
      bookings.push({ id: b.id, slotId: b.slotId, email: b.email, name: b.name, classId: b.classId, status: b.status, attendance: b.attendance, topic: b.topic });
    });
    totals[email] = t;
    if (ec.enabled) {
      var rowBy = {};
      rows.forEach(function (r) { rowBy[r.itemId] = r; });
      var signals = { tutoring: { present: t.present, late: t.late, absent: t.absent }, tutoringOffered: tutoringOffered };
      var er = sisEcResult_(ec, items, function (id) { return rowBy[id]; }, ecStudents[email] || {}, signals, today);
      results[email].ec = er;
      results[email].final = sisFinalWithEc_(g.exact, er);
      results[email].overall.exact = g.exact;
    }
  });
  var slots = [];
  for (var sid in bk.slots) if (usedSlots[sid]) {
    var s = bk.slots[sid];
    slots.push({ id: String(s.id), tutorEmail: normEmail_(s.tutor_email), start: String(s.start || ''), end: String(s.end || ''), location: String(s.location || ''), title: String(s.title || '') });
  }
  slots.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; });
  return { result: 'success', version: ver, generatedAt: new Date().toISOString(), term: q, class: { id: cls.id, name: cls.name, period: cls.period },
    settings: settings, items: items, assignments: ci.assignments, students: students, scores: scores, slots: slots, bookings: bookings, attendanceTotals: totals, results: results, today: today, tutoringOffered: tutoringOffered };
}

// The cached staff payload of one class and the active term under the current version stamp.
function sisClassPayload_(classId) {
  var t = sisTermOut_(sisSettings_());
  var key = 'sis:class:' + classId + ':' + t.id + ':' + sisVersion_();
  var hit = sisCacheGet_(key, SIS_CLASS_SPEC_);
  if (hit) { hit.term = t; return hit; } // status and daysLeft move with the date, not with the version stamp
  var p = sisBuildClass_(classId);
  sisCachePut_(key, p, SIS_CLASS_SPEC_);
  return p;
}

// ---------------------------------------------------------------------------
// Student projection (STRICT allow-list: nothing is copied by default)
// ---------------------------------------------------------------------------

function sisTutorNames_(slotIds) {
  var out = {};
  if (!slotIds.length) return out;
  var slots = {};
  csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).forEach(function (s) { slots[String(s.id)] = s; });
  var people = {};
  csPeople_().forEach(function (p) { people[normEmail_(p.email)] = p.name || String(p.email).split('@')[0]; });
  var pol = csPolicies_(), now = Date.now(), win = csWindow_(), thisWeek = {};
  for (var id in slots) {
    var d = csLocalDate_(slots[id].start);
    if (d >= win.from && d < win.to && csLive_(slots[id])) csTutorsOf_(slots[id]).forEach(function (t) { thisWeek[t] = 1; });
  }
  var sole = Object.keys(thisWeek).length === 1;
  slotIds.forEach(function (sid) {
    var s = slots[sid];
    if (!s) { out[sid] = null; return; }
    var start = new Date(s.start).getTime();
    var reveal = sole || now >= start - pol.revealHours * 3600000; // Chem Scheduler's tutor-reveal rule
    out[sid] = reveal ? csJoinNames_(csTutorsOf_(s).map(function (t) { return people[t] || t.split('@')[0]; })) : null;
  });
  return out;
}
function sisPick_(o, keys) { var out = {}; keys.forEach(function (k) { out[k] = o[k]; }); return out; }

// One class for one student: { cls, result }. `payload` is the staff payload; only the student's own rows are read.
function sisProjectStudent_(payload, email) {
  var nowMs = Date.now();
  var itemById = {};
  payload.items.forEach(function (i) { itemById[i.id] = i; });
  var mine = payload.scores.filter(function (r) { return r.email === email && r.status !== 'notReleased' && itemById[r.itemId] && itemById[r.itemId].released !== false; });
  var visible = {};
  mine.forEach(function (r) { visible[r.itemId] = true; });
  var myBookings = payload.bookings.filter(function (b) { return b.email === email; });
  var usedSlots = {};
  myBookings.forEach(function (b) { usedSlots[b.slotId] = true; });
  var live = myBookings.filter(function (b) { return b.status === 'booked'; }).map(function (b) { return b.slotId; });
  var names = sisTutorNames_(live.filter(function (v, i) { return live.indexOf(v) === i; }));
  var student = payload.students.filter(function (s) { return s.email === email; })[0] || { accommodations: [] };
  var slots = payload.slots.filter(function (s) { return usedSlots[s.id]; }).map(function (s) {
    var booked = live.indexOf(s.id) >= 0;
    return { id: s.id, start: s.start, end: s.end, location: s.location, title: s.title, tutorName: booked && names[s.id] ? names[s.id] : null };
  });
  var next = null;
  slots.filter(function (s) { return live.indexOf(s.id) >= 0 && new Date(s.start).getTime() > nowMs; })
    .sort(function (a, b) { return new Date(a.start).getTime() - new Date(b.start).getTime(); })
    .slice(0, 1).forEach(function (s) { next = { slotId: s.id, start: s.start, end: s.end, location: s.location, title: s.title, tutorName: s.tutorName }; });
  var cls = {
    class: sisPick_(payload.class, ['id', 'name', 'period']),
    settings: { categories: payload.settings.categories.map(function (c) { return sisPick_(c, ['id', 'group', 'name', 'weight', 'order']); }),
      terms: payload.settings.terms.map(function (t) { return sisPick_(t, ['id', 'label', 'start', 'end']); }), term: payload.settings.term, missingZero: payload.settings.missingZero,
      ec: sisPick_(sisNormalizeEc_(payload.settings.ec), ['enabled', 'version', 'max', 'weights', 'rampStart', 'rampFull', 'lateFactor', 'step', 'roundUpFrom', 'onReports']) },
    items: payload.items.filter(function (i) { return visible[i.id]; }).map(function (i) { return sisPick_(i, ['id', 'title', 'categoryId', 'pointsPossible', 'assignedAt', 'dueAt', 'source']); }),
    scores: mine.map(function (r) { return sisPick_(r, ['itemId', 'status', 'points', 'code', 'comment', 'submittedAt', 'late', 'updatedAt']); }),
    accommodations: (student.accommodations || []).map(function (a) { return sisPick_(a, ['testCode', 'extraTime', 'extraAttempts', 'reducedChoices', 'readAloud', 'extensionUntil']); }),
    slots: slots,
    bookings: myBookings.map(function (b) { return sisPick_(b, ['id', 'slotId', 'status', 'attendance', 'topic']); }),
    attendanceTotals: sisPick_(payload.attendanceTotals[email] || { present: 0, late: 0, absent: 0, cancelled: 0 }, ['present', 'late', 'absent', 'cancelled']),
    nextSession: next,
    term: payload.term
  };
  var res = payload.results[email] || null;
  var ecRes = res && res.ec ? sisEcStudentView_(res.ec, visible) : null;
  if (res) res = { overall: sisPick_(res.overall, ['percent', 'letter', 'display']), categories: res.categories.map(function (c) { return sisPick_(c, ['id', 'counted', 'earned', 'possible', 'active', 'percent', 'display', 'letter']); }), missing: res.missing };
  if (res && ecRes) { res.ec = ecRes; res.final = payload.results[email].final ? sisPick_(payload.results[email].final, ['percent', 'letter', 'display']) : null; }
  cls.ec = ecRes || { enabled: false };
  return { cls: cls, result: res, student: student };
}

// The student's copy of their EC result: numbers as computed for staff, assignments limited to ones the student can see.
function sisEcStudentView_(ec, visible) {
  if (!ec || !ec.enabled) return { enabled: false };
  var out = sisPick_(ec, ['enabled', 'version', 'required', 'threshold', 'max', 'step', 'roundUpFrom', 'qualifying', 'stillNeeded', 'dueCount', 'parts', 'weights', 'pillars', 'factors', 'gated', 'score', 'excluded', 'manual', 'adjust', 'earned', 'earnedDisplay', 'unrounded', 'unroundedDisplay', 'ec', 'display', 'exact']);
  out.items = (ec.items || []).filter(function (i) { return visible[i.itemId]; }).map(function (i) { return sisPick_(i, ['itemId', 'title', 'graded', 'status', 'completion', 'correct', 'late', 'q', 'qualifies']); });
  return out;
}

// ---------------------------------------------------------------------------
// Read actions
// ---------------------------------------------------------------------------

function sisPrepare_() { sisSyncItems_(); }

function sisGetSettings_() {
  sisPrepare_();
  var needs = sisItemsAll_().filter(function (i) { return !i.categoryId; }).length;
  var st = sisSettings_();
  return { result: 'success', settings: st, term: sisTermOut_(st), needsCategoryCount: needs, version: sisVersion_() };
}

function sisGetItems_() {
  var v0 = sisVersion_();
  sisPrepare_();
  var key = 'sis:items:' + sisVersion_();
  var hit = sisCacheGet_(key, SIS_PLAIN_SPEC_);
  if (hit) return hit;
  var settings = sisSettings_(), classes = classesCached_(), nowMs = Date.now();
  var perCode = {};
  assignmentsCached_().forEach(function (a) {
    if (!assignmentVisible_(a, nowMs)) return;
    var code = normalizeCode_(a.testCode);
    (perCode[code] = perCode[code] || {})[a.classId] = a;
  });
  var tests = {};
  var list = sisItemsAll_().map(function (it) {
    var o = sisItemOut_(it);
    if (it.source === 'cw') {
      var cs = perCode[it.cwKey] || {}, ids = Object.keys(cs);
      var extra = (it.classIds || []).filter(function (c) { return !cs[c]; });
      if (!(it.cwKey in tests)) tests[it.cwKey] = readTest_(it.cwKey);
      var pts = sisTestPoints_(tests[it.cwKey]);
      if (pts !== null) o.pointsPossible = pts;
      if (ids.length) { var a = cs[ids[0]]; o.assignedAt = a.opensAt || a.publishAt || a.createdAt || o.assignedAt; o.dueAt = a.dueAt || o.dueAt; }
      o.released = true;
      o.classCount = ids.length + extra.length;
      o.imported = extra.length > 0;
    } else o.classCount = classes.length;
    o.needsCategory = !o.categoryId;
    return o;
  });
  var out = { result: 'success', version: sisVersion_(), items: list };
  sisCachePut_(key, out, SIS_PLAIN_SPEC_);
  return out;
}

function sisGetClass_(body) {
  var classId = String(body.classId || '').trim();
  if (!classId) return sisErr_('bad_request');
  var settings = sisSettings_();
  if (!sisClassById_(classId)) return sisErr_('not_found');
  if (body.sinceVersion && String(body.sinceVersion) === sisVersion_()) return { result: 'success', unchanged: true, version: sisVersion_() };
  sisPrepare_();
  var p = sisClassPayload_(classId), out = {};
  for (var k in p) out[k] = p[k];
  out.audit = sisClassAudit_(p); // staff only: score history for the inspector, never cached or sent to students
  return out;
}

// Score history rows (sisSaveScores / sisRevertScore) for the students and items of one class payload, newest first, at most 500.
function sisClassAudit_(p) {
  var emails = {}, items = {};
  (p.students || []).forEach(function (st) { emails[st.email] = true; });
  (p.items || []).forEach(function (it) { items[it.id] = true; });
  var rows = sisRead_(SIS_AUDIT_SHEET, SIS_AUDIT_HEADERS).filter(function (r) {
    if (r.action !== 'sisSaveScores' && r.action !== 'sisRevertScore') return false;
    var t = String(r.target || '').split('|');
    return items[t[0]] && emails[t[1]];
  });
  rows.reverse();
  return rows.slice(0, 500).map(function (r) {
    var t = r.time instanceof Date ? r.time.toISOString() : String(r.time || '');
    return { target: String(r.target), time: t, by: String(r.by || ''), action: String(r.action), old: String(r.old || ''), new: String(r['new'] || ''), reason: String(r.reason || '') };
  });
}

function sisGetStudent_(body) {
  var email = normEmail_(body.email);
  if (!email) return sisErr_('bad_request');
  sisPrepare_();
  var classId = String(body.classId || '').trim();
  var list = classesCached_().filter(function (c) { return c.emails.indexOf(email) >= 0 && (!classId || c.id === classId); });
  if (!list.length) return sisErr_('not_found');
  var out = { result: 'success', version: sisVersion_(), term: sisTermOut_(sisSettings_()), student: null, classes: [] };
  list.forEach(function (c) {
    var p = sisClassPayload_(c.id);
    var s = p.students.filter(function (x) { return x.email === email; })[0];
    if (!out.student) out.student = { email: s.email, name: s.name, picture: s.picture };
    var mine = p.bookings.filter(function (b) { return b.email === email; });
    var used = {};
    mine.forEach(function (b) { used[b.slotId] = true; });
    var res = {};
    res[email] = p.results[email];
    var tot = {};
    tot[email] = p.attendanceTotals[email];
    out.classes.push({ result: 'success', version: p.version, generatedAt: p.generatedAt, term: p.term, class: p.class, settings: p.settings, items: p.items, assignments: p.assignments,
      students: [s], scores: p.scores.filter(function (r) { return r.email === email; }), slots: p.slots.filter(function (x) { return used[x.id]; }), bookings: mine,
      attendanceTotals: tot, results: res, today: p.today, tutoringOffered: p.tutoringOffered });
  });
  return out;
}

function sisHome_(body) {
  var q = sisTermOut_(sisSettings_());
  sisPrepare_();
  var key = 'sis:home:' + q.id + ':' + sisVersion_();
  var hit = sisCacheGet_(key, SIS_PLAIN_SPEC_);
  if (hit) { hit.term = q; return hit; }
  var win = csWindow_();
  var classes = [], attention = [];
  classesCached_().forEach(function (c) {
    var p = sisClassPayload_(c.id);
    var sum = 0, n = 0, missing = 0, week = 0;
    var slotDay = {};
    p.slots.forEach(function (s) { slotDay[s.id] = sisDay_(s.start); });
    p.students.forEach(function (s) {
      var r = p.results[s.email];
      if (r.overall.percent !== null) { sum += r.overall.percent; n++; }
      missing += r.missing;
      var tot = p.attendanceTotals[s.email] || {};
      var reasons = [];
      if (r.missing >= 3) reasons.push('missing_work');
      if (r.overall.percent !== null && r.overall.percent < 70) reasons.push('low_grade');
      if ((tot.absent || 0) >= 2) reasons.push('no_shows');
      if (reasons.length) attention.push({ email: s.email, classId: c.id, reasons: reasons });
      var booked = p.bookings.some(function (b) { return b.email === s.email && b.status === 'booked' && slotDay[b.slotId] >= win.from && slotDay[b.slotId] < win.to; });
      if (booked) week++;
    });
    var avg = n ? Math.floor(sum / n * 100) / 100 : null;
    classes.push({ id: c.id, name: c.name, period: c.period, students: p.students.length, average: { percent: avg, letter: avg === null ? null : sisLetterFor_(avg) }, missing: missing, tutoringThisWeek: week });
  });
  var out = { result: 'success', version: sisVersion_(), term: q, classes: classes, needsCategoryCount: sisItemsAll_().filter(function (i) { return !i.categoryId; }).length, attention: attention.slice(0, 200) };
  sisCachePut_(key, out, SIS_PLAIN_SPEC_);
  return out;
}

function sisMyRecord_(body, who) {
  var q = sisTermOut_(sisSettings_());
  sisPrepare_();
  var email = who.email;
  var out = { result: 'success', version: sisVersion_(), generatedAt: new Date().toISOString(), term: q, student: { email: email, name: who.name || '', picture: '' }, classes: [], results: {} };
  classesOfEmail_(email).forEach(function (c) {
    var p = sisClassPayload_(c.id);
    var pr = sisProjectStudent_(p, email);
    out.classes.push(pr.cls);
    if (pr.result) out.results[c.id] = pr.result;
    if (pr.student && pr.student.email) out.student = { email: email, name: pr.student.name || who.name || '', picture: pr.student.picture || '' };
  });
  return out;
}

// ---------------------------------------------------------------------------
// Topic reports (sisTopicReport / sisMyTopicReport)
// ---------------------------------------------------------------------------

function sisCleanTagIds_(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > SIS_MAX_TOPICS) return null;
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var id = String(raw[i]);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
    if (out.indexOf(id) < 0) out.push(id);
  }
  return out;
}
function sisTrunc2_(x) { return Math.floor(x * 100 + 1e-9) / 100; }

function sisBuildTopic_(classId, tagIds) {
  var cp = sisClassPayload_(classId);
  var tagMap = tagMap_(readTagRows_());
  var topics = [], topicIds = [];
  tagIds.forEach(function (id) {
    var t = resolveTag_(tagMap, id);
    if (!t || topicIds.indexOf(t.id) >= 0) return;
    topicIds.push(t.id);
    topics.push({ tagId: t.id, name: t.name, color: t.color, description: t.description });
  });
  var itemOf = {}, asgOf = {};
  cp.items.forEach(function (i) { itemOf[i.id] = i; });
  cp.assignments.forEach(function (a) { asgOf[a.itemId] = a; });
  // linked items in this class and term, with the test questions each topic picks
  var plan = [], codes = [];
  cp.items.forEach(function (it) {
    if (it.source !== 'cw' || !asgOf[it.id]) return;
    var test = readTest_(it.cwKey);
    if (!test || !Array.isArray(test.questions)) return;
    var pooled = sisPooledSections_(test);
    var perTopic = {};
    topicIds.forEach(function (tid) {
      var qs = test.questions.filter(function (qq) {
        return qq && (Array.isArray(qq.tags) ? qq.tags : []).some(function (x) { var t = resolveTag_(tagMap, String(x)); return t && t.id === tid; });
      });
      if (qs.length) perTopic[tid] = qs;
    });
    if (Object.keys(perTopic).length) { plan.push({ item: it, pooled: pooled, perTopic: perTopic }); if (codes.indexOf(it.cwKey) < 0) codes.push(it.cwKey); }
  });
  var roster = cp.students.map(function (s) { return s.email; });
  var subs = codes.length ? sisSubmissions_(codes, roster, true) : {};
  var scoreBy = {};
  cp.scores.forEach(function (r) { scoreBy[r.itemId + '|' + r.email] = r; });
  var catOf = {};
  cp.settings.categories.forEach(function (c) { catOf[c.id] = true; });
  var students = cp.students.map(function (s) {
    var rows = [], totals = {};
    topicIds.forEach(function (tid) {
      var used = [];
      plan.forEach(function (pl) {
        var qs = pl.perTopic[tid];
        if (!qs) return;
        var it = pl.item, sc = scoreBy[it.id + '|' + s.email];
        if (!sc) return;
        var sub = subs[s.email + '|' + it.cwKey] || null;
        var row = { tagId: tid, itemId: it.id, title: it.title, categoryId: it.categoryId, assignedAt: it.assignedAt, dueAt: it.dueAt, submittedAt: sc.submittedAt, status: sc.status,
          correct: null, of: null, points: null, max: null, percent: null, counts: false, countsReason: '', comment: '', studentComment: '', partlyGraded: false, released: sc.released !== false && sc.status !== 'notReleased' };
        var pooledTopic = qs.some(function (qq) { return pl.pooled[qq.section]; });
        if (sub && sc.status !== 'excused') {
          var drawn = Array.isArray(sub.drawn) && sub.drawn.length ? sub.drawn.map(String) : null;
          var resp = {};
          (Array.isArray(sub.responses) ? sub.responses : []).forEach(function (r) { if (r && r.questionId !== undefined && r.questionId !== null) resp[String(r.questionId)] = r; });
          var correct = 0, of = 0, earnedSum = 0, maxSum = 0, partly = false;
          qs.forEach(function (qq) {
            var qid = String(qq.id);
            if (drawn && drawn.indexOf(qid) < 0) return;
            var r = resp[qid];
            if (!r) return;
            var g = sub.grades && Object.prototype.hasOwnProperty.call(sub.grades, qid) ? sisNum_(sub.grades[qid]) : null;
            if (r.needsGrading && g === null) { partly = true; return; } // still waiting for the teacher: left out
            var possible = sisNum_(r.pointsPossible);
            if (possible === null) possible = sisNum_(qq.points);
            if (!possible || possible <= 0) return;
            var earned = Math.min(possible, Math.max(0, g !== null ? g : (sisNum_(r.pointsEarned) || 0)));
            of++; earnedSum += earned; maxSum += possible;
            if (earned >= possible) correct++;
          });
          row.correct = correct; row.of = of; row.points = Math.round(earnedSum * 100) / 100; row.max = Math.round(maxSum * 100) / 100; row.partlyGraded = partly;
          row.percent = row.max > 0 ? sisTrunc2_(row.points / row.max * 100) : null;
        } else if (sc.status === 'missing') {
          // Past due, nothing turned in: 0 of the whole test's questions on this topic. A pooled test's draw is unknown, so Max is left out.
          row.correct = 0; row.points = 0;
          if (!pooledTopic) {
            row.of = qs.length;
            var mx = 0;
            qs.forEach(function (qq) { mx += num_(qq.points, 1); });
            row.max = Math.round(mx * 100) / 100; row.percent = row.max > 0 ? 0 : null;
          }
        }
        // counts: does the ITEM count toward the ChemSIS grade
        if (!it.categoryId || !catOf[it.categoryId]) { row.counts = false; row.countsReason = 'Needs category'; }
        else if (sc.status === 'notReleased') { row.counts = false; row.countsReason = 'Not released'; }
        else if (sc.status === 'excused') { row.counts = false; row.countsReason = 'Excused'; }
        else if (sc.status === 'notTurnedIn') { row.counts = false; row.countsReason = 'Not yet due'; }
        else row.counts = true;
        var note = sc.comment || (sub && sub.released ? sub.note : '');
        row.studentComment = note || '';
        row.comment = sc.isOverride ? 'Override on whole assignment: ' + sc.points + ' / ' + it.pointsPossible + (sc.reason ? ' (' + sc.reason + ')' : '') : (note || '');
        rows.push(row);
        used.push(row);
      });
      // totals: the same engine, over this topic's counted rows only (a topic total, not the class grade)
      var eItems = [], eScores = {};
      used.forEach(function (r) {
        if (!r.counts || r.max === null || r.points === null) return;
        eItems.push({ id: r.itemId, title: r.title, categoryId: r.categoryId, pointsPossible: r.max, dueAt: '', released: true });
        eScores[r.itemId] = { points: r.points };
      });
      var g = sisComputeGrade_({ categories: cp.settings.categories, items: eItems, scores: eScores, today: sisToday_() });
      totals[tid] = { overall: { percent: g.percent, letter: g.letter, display: g.display },
        categories: g.categories.map(function (c) { return { id: c.id, counted: c.counted, earned: c.earned, possible: c.possible, active: c.active, percent: c.percent, display: c.display, letter: c.letter }; }),
        missing: used.filter(function (r) { return r.status === 'missing' && r.counts && r.max !== null; }).length };
    });
    var res = cp.results[s.email] || {};
    var st = { email: s.email, name: s.name, rows: rows, totals: totals };
    if (res.ec) { st.ec = res.ec; st.final = res.final ? sisPick_(res.final, ['percent', 'letter', 'display']) : null; }
    return st;
  });
  var ecCfg = cp.settings.ec || sisNormalizeEc_(null);
  return { result: 'success', version: sisVersion_(), generatedAt: new Date().toISOString(), class: cp.class, term: cp.term, topics: topics, students: students,
    ec: { enabled: ecCfg.enabled, onReports: ecCfg.onReports } };
}

function sisTopicPayload_(classId, tagIds) {
  var t = sisTermOut_(sisSettings_());
  var key = 'sis:topic:' + classId + ':' + t.id + ':' + tagIds.slice().sort().join(',') + ':' + sisVersion_();
  var hit = sisCacheGet_(key, SIS_TOPIC_SPEC_);
  if (hit) { hit.term = t; return hit; }
  var p = sisBuildTopic_(classId, tagIds);
  sisCachePut_(key, p, SIS_TOPIC_SPEC_);
  return p;
}

function sisTopicReport_(body) {
  var classId = String(body.classId || '').trim();
  var tagIds = sisCleanTagIds_(body.tagIds);
  if (!classId || !tagIds) return sisErr_('bad_request');
  if (!sisClassById_(classId)) return sisErr_('not_found');
  sisPrepare_();
  var p = sisTopicPayload_(classId, tagIds);
  var email = normEmail_(body.email);
  if (!email) return p;
  var mine = p.students.filter(function (s) { return s.email === email; });
  if (!mine.length) return sisErr_('not_in_class');
  var out = {};
  for (var k in p) out[k] = p[k];
  out.students = mine;
  return out;
}

// Topics a class's ChemWorks-linked tests actually use (for the report picker). Merged tags resolve to their live target.
var SIS_TOPIC_OPTIONS_SPEC_ = { arrays: ['topics'], maps: [] };
function sisTopicOptions_(body) {
  var classId = String(body.classId || '').trim();
  if (!classId) return sisErr_('bad_request');
  if (!sisClassById_(classId)) return sisErr_('not_found');
  sisPrepare_();
  var t = sisTermOut_(sisSettings_());
  var key = 'sis:topicopts:' + classId + ':' + t.id + ':' + sisVersion_();
  var hit = sisCacheGet_(key, SIS_TOPIC_OPTIONS_SPEC_);
  if (hit) return hit;
  var cp = sisClassPayload_(classId);
  var tagMap = tagMap_(readTagRows_());
  var asgOf = {};
  cp.assignments.forEach(function (a) { asgOf[a.itemId] = a; });
  var seen = {}, topics = [], withTopic = 0;
  cp.items.forEach(function (it) {
    if (it.source !== 'cw' || !asgOf[it.id]) return;
    var test = readTest_(it.cwKey);
    if (!test || !Array.isArray(test.questions)) return;
    var any = false;
    test.questions.forEach(function (qq) {
      if (!qq) return;
      (Array.isArray(qq.tags) ? qq.tags : []).forEach(function (x) {
        var tg = resolveTag_(tagMap, String(x));
        if (!tg) return;
        any = true;
        if (seen[tg.id]) return;
        seen[tg.id] = true;
        topics.push({ tagId: tg.id, name: tg.name, color: tg.color, description: tg.description });
      });
    });
    if (any) withTopic++;
  });
  topics.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  var out = { result: 'success', topics: topics, itemsTotal: cp.items.length, itemsWithTopic: withTopic };
  sisCachePut_(key, out, SIS_TOPIC_OPTIONS_SPEC_);
  return out;
}

function sisMyTopicReport_(body, who) {
  var noTags = body.tagIds === undefined || (Array.isArray(body.tagIds) && !body.tagIds.length);
  var tagIds = noTags ? [] : sisCleanTagIds_(body.tagIds);
  if (!tagIds) return sisErr_('bad_request');
  sisPrepare_();
  var email = who.email;
  var mine = classesOfEmail_(email);
  if (!mine.length) return sisErr_('not_found');
  var want = String(body.classId || '');
  var cls = mine.filter(function (c) { return c.id === want; })[0] || mine[0];
  if (noTags) { // no topics given: every topic the class's tests use (first SIS_MAX_TOPICS by name)
    var opts = sisTopicOptions_({ classId: cls.id });
    tagIds = (opts.topics || []).slice(0, SIS_MAX_TOPICS).map(function (t) { return t.tagId; });
    if (!tagIds.length) return sisErr_('no_topics');
  }
  var p = sisTopicPayload_(cls.id, tagIds);
  var s = p.students.filter(function (x) { return x.email === email; })[0];
  if (!s) return sisErr_('not_found');
  var rows = s.rows.filter(function (r) { return r.released && r.status !== 'notReleased'; }).map(function (r) {
    var o = sisPick_(r, ['tagId', 'itemId', 'title', 'categoryId', 'assignedAt', 'dueAt', 'submittedAt', 'status', 'correct', 'of', 'points', 'max', 'percent', 'counts', 'countsReason', 'partlyGraded']);
    o.comment = r.studentComment;
    return o;
  });
  var totals = {};
  for (var tid in s.totals) {
    var t = s.totals[tid];
    totals[tid] = { overall: sisPick_(t.overall, ['percent', 'letter', 'display']), categories: t.categories.map(function (c) { return sisPick_(c, ['id', 'counted', 'earned', 'possible', 'active', 'percent', 'display', 'letter']); }), missing: t.missing };
  }
  var me = { email: email, name: s.name, rows: rows, totals: totals };
  var ecCfg = p.ec || { enabled: false, onReports: true };
  if (ecCfg.enabled) {
    var pr = sisProjectStudent_(sisClassPayload_(cls.id), email).result;
    if (pr && pr.ec) { me.ec = pr.ec; me.final = pr.final || null; }
  }
  return { result: 'success', version: p.version, generatedAt: p.generatedAt, class: sisPick_(p.class, ['id', 'name', 'period']), term: p.term,
    topics: p.topics.map(function (t) { return sisPick_(t, ['tagId', 'name', 'color', 'description']); }), students: [me], ec: { enabled: !!ecCfg.enabled, onReports: ecCfg.onReports !== false } };
}

// ---------------------------------------------------------------------------
// Write actions (each takes the script lock, appends to SisAudit and Log, bumps the stamp)
// ---------------------------------------------------------------------------

function sisValidDate_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function sisSaveGradebook_(body, auth) {
  var cats = body.categories;
  if (!Array.isArray(cats)) return sisErr_('bad_request');
  if (cats.length > 30) return sisErr_('bad_request');
  var seen = {}, total = 0, outCats = [];
  for (var i = 0; i < cats.length; i++) {
    var c = cats[i] || {};
    var id = String(c.id == null ? '' : c.id), name = String(c.name == null ? '' : c.name).trim();
    var w = sisNum_(c.weight);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !name || name.length > 80 || seen[id] || w === null || w < 0 || w > 100) return sisErr_('bad_request');
    seen[id] = true;
    total += Math.round(w * 100);
    outCats.push({ id: id, group: String(c.group || '').trim().slice(0, 60), name: name, weight: w, order: Math.floor(num_(c.order, i + 1)) });
  }
  if (total !== 10000) return sisErr_('weights_not_100');
  var termSel = null, outTs = null;
  if (body.term !== undefined && body.term !== null) {
    termSel = String(body.term).toLowerCase();
    if (termSel !== '' && termSel !== 's1' && termSel !== 's2') return sisErr_('bad_request');
  }
  if (body.terms !== undefined && body.terms !== null) {
    var ts = body.terms;
    if (!Array.isArray(ts) || !ts.length || ts.length > 4) return sisErr_('terms_invalid');
    var tSeen = {};
    outTs = [];
    for (var j = 0; j < ts.length; j++) {
      var t = ts[j] || {};
      var tid = String(t.id == null ? '' : t.id).toLowerCase(), ts0 = String(t.start == null ? '' : t.start), te = String(t.end == null ? '' : t.end);
      if (!/^[a-z0-9_-]{1,20}$/.test(tid) || tSeen[tid] || !sisValidDate_(ts0) || !sisValidDate_(te) || te <= ts0) return sisErr_('terms_invalid');
      tSeen[tid] = true;
      outTs.push({ id: tid, label: String(t.label || t.name || tid).trim().slice(0, 40), start: ts0, end: te });
    }
    var sorted = outTs.slice().sort(function (a, b) { return a.start < b.start ? -1 : 1; });
    for (var k = 1; k < sorted.length; k++) if (sorted[k].start <= sorted[k - 1].end) return sisErr_('terms_invalid');
  }
  outCats.sort(function (a, b) { return a.order - b.order; });
  var missingZero = body.missingZero !== false;
  return withLock_(function () {
    var rows = sisRead_(SIS_GRADEBOOK_SHEET, SIS_GRADEBOOK_HEADERS).filter(function (r) { return String(r.id) === 'main'; });
    var old = sisSettings_();
    var row = rows[0] || { id: 'main' };
    row.categoriesJson = JSON.stringify(outCats); row.termsJson = JSON.stringify(outTs || old.terms); row.term = termSel === null ? old.term : termSel; row.missingZero = missingZero;
    row.updatedBy = text_(sisBy_(auth)); row.updatedAt = new Date();
    sisWrite_(SIS_GRADEBOOK_SHEET, SIS_GRADEBOOK_HEADERS, row);
    sisAudit_(auth, 'sisSaveGradebook', 'gradebook', old.categories.length + ' categories, term ' + (old.term || 'by date'), outCats.length + ' categories, term ' + (termSel === null ? old.term : termSel || 'by date'), '');
    appendLog_(auth, 'sisSaveGradebook', 'gradebook', outCats.length + ' categories');
    var ver = sisBump_();
    return { result: 'success', settings: sisSettings_(), version: ver };
  });
}

function sisSaveItem_(body, auth) {
  var settings = sisSettings_();
  var known = {};
  settings.categories.forEach(function (c) { known[c.id] = true; });
  sisSyncItems_();
  if (Array.isArray(body.ids)) {
    var cat = String(body.categoryId == null ? '' : body.categoryId);
    if (cat && !known[cat]) return sisErr_('bad_category');
    if (!body.ids.length || body.ids.length > SIS_MAX_CHANGES) return sisErr_(body.ids.length ? 'too_many_changes' : 'bad_request');
    return withLock_(function () {
      var all = sisItemsAll_(), by = {};
      all.forEach(function (i) { by[i.id] = i; });
      var out = [];
      for (var i = 0; i < body.ids.length; i++) if (!by[String(body.ids[i])]) return sisErr_('not_found');
      body.ids.forEach(function (id) {
        var it = by[String(id)], was = it.categoryId;
        if (was === cat) { out.push(sisItemOut_(it)); return; }
        it.categoryId = cat;
        sisWriteItem_(it);
        sisAudit_(auth, 'sisSaveItem', it.id, JSON.stringify({ categoryId: was }), JSON.stringify({ categoryId: cat }), '');
        out.push(sisItemOut_(it));
      });
      appendLog_(auth, 'sisSaveItem', 'bulk', body.ids.length + ' items -> ' + cat);
      return { result: 'success', items: out, version: sisBump_() };
    });
  }
  var inp = body.item && typeof body.item === 'object' ? body.item : null;
  if (!inp) return sisErr_('bad_request');
  var cat1 = inp.categoryId === undefined ? undefined : String(inp.categoryId == null ? '' : inp.categoryId);
  if (cat1 && !known[cat1]) return sisErr_('bad_category');
  return withLock_(function () {
    var existing = null;
    if (inp.id) {
      existing = sisItemsAll_().filter(function (i) { return i.id === String(inp.id); })[0] || null;
      if (!existing) return sisErr_('not_found');
    }
    if (existing && existing.source === 'cw') {
      var changed = false;
      if (inp.title !== undefined && String(inp.title) !== existing.title) changed = true;
      if (inp.pointsPossible !== undefined && sisNum_(inp.pointsPossible) !== existing.pointsPossible) changed = true;
      var imported = existing.classIds && existing.classIds.length; // an imported test's dates are ChemSIS's own
      if (!imported && inp.assignedAt !== undefined && String(inp.assignedAt || '') !== existing.assignedAt) changed = true;
      if (!imported && inp.dueAt !== undefined && String(inp.dueAt || '') !== existing.dueAt) changed = true;
      if (inp.released !== undefined && sisBool_(inp.released, true) !== existing.released) changed = true;
      if (changed) return sisErr_('linked_item');
    }
    var it = existing || { id: newId_('it'), source: 'manual', cwKey: '', createdBy: sisBy_(auth), createdAt: new Date(), released: true, categoryId: '', pointsPossible: 0, assignedAt: '', dueAt: '', title: '' };
    var before = { categoryId: it.categoryId, title: it.title, pointsPossible: it.pointsPossible, dueAt: it.dueAt, released: it.released, ecSkip: it.ecSkip === true };
    if (cat1 !== undefined) it.categoryId = cat1;
    if (inp.ecSkip !== undefined) it.ecSkip = sisBool_(inp.ecSkip, false); // "Counts toward extra credit" unchecked; allowed on linked items too
    if (existing && existing.source === 'cw' && existing.classIds && existing.classIds.length) {
      if (inp.assignedAt !== undefined) { var ia = cleanWhen_(inp.assignedAt); if (!ia.ok) return sisErr_('bad_request'); it.assignedAt = ia.value; }
      if (inp.dueAt !== undefined) { var idue = cleanWhen_(inp.dueAt); if (!idue.ok) return sisErr_('bad_request'); it.dueAt = idue.value; }
      if (Array.isArray(inp.classIds)) {
        var okIds = {};
        classesCached_().forEach(function (c) { okIds[c.id] = true; });
        var ids = inp.classIds.map(String).filter(function (c, i, a) { return okIds[c] && a.indexOf(c) === i; });
        if (!ids.length) return sisErr_('bad_request');
        it.classIds = ids;
      }
    }
    if (!existing || existing.source !== 'cw') {
      if (inp.title !== undefined || !existing) {
        var title = String(inp.title == null ? '' : inp.title).trim().slice(0, 160);
        if (!title) return sisErr_('bad_request');
        it.title = title;
      }
      if (inp.pointsPossible !== undefined || !existing) {
        var pp = sisNum_(inp.pointsPossible);
        if (pp === null || pp < 0 || pp > 100000) return sisErr_('bad_request');
        it.pointsPossible = pp;
      }
      if (inp.assignedAt !== undefined) { var a1 = cleanWhen_(inp.assignedAt); if (!a1.ok) return sisErr_('bad_request'); it.assignedAt = a1.value; }
      if (inp.dueAt !== undefined) { var d1 = cleanWhen_(inp.dueAt); if (!d1.ok) return sisErr_('bad_request'); it.dueAt = d1.value; }
      if (inp.released !== undefined) it.released = sisBool_(inp.released, true);
    }
    sisWriteItem_(it);
    sisAudit_(auth, 'sisSaveItem', it.id, existing ? JSON.stringify(before) : '', JSON.stringify({ categoryId: it.categoryId, title: it.title, pointsPossible: it.pointsPossible, dueAt: it.dueAt, released: it.released, ecSkip: it.ecSkip === true }), existing ? '' : 'created');
    appendLog_(auth, 'sisSaveItem', it.id, it.title);
    return { result: 'success', item: sisItemOut_(it), version: sisBump_() };
  });
}

// Link a hand-made item to a ChemistryWorks test: every test already has its own linked item, so the hand-made one folds into it.
// Hand-entered scores are kept as overrides (reason "Kept from hand entry") unless the linked item already has a staff entry for that
// student, or the score equals the ChemistryWorks score. The hand-made item and its rows are then removed.
// { id, cwKey } -> { result, item, moved, skipped, version } | errors not_found, linked_item, bad_link
function sisLinkItem_(body, auth) {
  var id = String(body.id || '').trim(), cwKey = String(body.cwKey || '').trim();
  if (!id || !cwKey) return sisErr_('bad_request');
  sisSyncItems_();
  return withLock_(function () {
    var st = sisWriteState_();
    var it = st.items[id];
    if (!it) return sisErr_('not_found');
    if (it.source === 'cw') return sisErr_('linked_item');
    var target = null;
    for (var k in st.items) if (st.items[k].source === 'cw' && st.items[k].cwKey === cwKey) target = st.items[k];
    if (!target) return sisErr_('bad_link');
    var by = sisBy_(auth), now = new Date(), moved = 0, skipped = 0;
    var rows = sisRead_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS);
    rows.filter(function (r) { return String(r.itemId) === id; }).forEach(function (r) {
      var email = normEmail_(r.email), ex = st.scoreMap[target.id + '|' + email] || null;
      if (ex && (sisBool_(ex.isOverride, false) || String(ex.code || ''))) { skipped++; return; }
      var cur = sisCurrentRow_(st, target, email);
      var pts = sisNum_(r.points), same = pts !== null && !cur.error && pts === cur.row.cwPoints;
      var row = ex || { itemId: target.id, email: email, comment: '' };
      row.points = pts === null || same ? '' : pts; row.code = String(r.code || ''); row.isOverride = pts !== null && !same;
      row.reason = row.isOverride ? 'Kept from hand entry' : ''; if (String(r.comment || '')) row.comment = text_(String(r.comment));
      row.updatedBy = text_(by); row.updatedAt = now;
      if (row.points === '' && !row.code && !row.comment && !row.isOverride) { skipped++; return; }
      sisWrite_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS, row);
      st.scoreMap[target.id + '|' + email] = row;
      moved++;
    });
    var sheet = getSheet_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS), fresh = sisRead_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS);
    for (var i = fresh.length - 1; i >= 0; i--) if (String(fresh[i].itemId) === id) sheet.deleteRow(fresh[i]._row);
    var items = sisItemsAll_(), gone = items.filter(function (x) { return x.id === id; })[0], linked = items.filter(function (x) { return x.id === target.id; })[0];
    if (linked && !linked.categoryId && it.categoryId) { linked.categoryId = it.categoryId; sisWriteItem_(linked); }
    getSheet_(SIS_ITEMS_SHEET, SIS_ITEMS_HEADERS).deleteRow(gone._row);
    sisAudit_(auth, 'sisLinkItem', id, it.title, target.id + ' (' + cwKey + ')', moved + ' scores kept, ' + skipped + ' skipped');
    appendLog_(auth, 'sisLinkItem', id, cwKey);
    var out = sisItemsAll_().filter(function (x) { return x.id === target.id; })[0];
    return { result: 'success', item: sisItemOut_(out), moved: moved, skipped: skipped, version: sisBump_() };
  });
}

function sisDeleteItem_(body, auth) {
  var id = String(body.id || '').trim();
  if (!id) return sisErr_('bad_request');
  return withLock_(function () {
    var it = sisItemsAll_().filter(function (i) { return i.id === id; })[0];
    if (!it) return sisErr_('not_found');
    if (it.source === 'cw') return sisErr_('linked_item');
    var removed = 0;
    var sheet = getSheet_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS);
    var rows = sisRead_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS);
    for (var i = rows.length - 1; i >= 0; i--) if (String(rows[i].itemId) === id) { sheet.deleteRow(rows[i]._row); removed++; }
    getSheet_(SIS_ITEMS_SHEET, SIS_ITEMS_HEADERS).deleteRow(it._row);
    sisAudit_(auth, 'sisDeleteItem', id, it.title, '', removed + ' scores removed');
    appendLog_(auth, 'sisDeleteItem', id, it.title);
    return { result: 'success', deleted: true, scoresRemoved: removed, version: sisBump_() };
  });
}

// Everything needed to compute one student's effective score row at write time (the live sheets, never the cache).
function sisWriteState_() {
  var st = { settings: sisSettings_(), today: sisToday_(), nowMs: Date.now(), scoreMap: sisScoresMap_(), subs: null, atts: null, classes: classesCached_(), assignments: assignmentsCached_(), tests: {}, items: {} };
  sisItemsAll_().forEach(function (i) { st.items[i.id] = i; });
  return st;
}
// -> { row, error } for item+email. Linked items resolve through a class the student is rostered in that has the assignment.
function sisCurrentRow_(st, item, email) {
  var found = st.classes.filter(function (c) { return c.emails.indexOf(email) >= 0; });
  if (!found.length) return { error: 'not_in_class' };
  var out = sisItemOut_(item), a = null;
  if (item.source === 'cw') {
    for (var i = 0; i < found.length && !a; i++) {
      for (var j = 0; j < st.assignments.length; j++) {
        var x = st.assignments[j];
        if (x.classId === found[i].id && normalizeCode_(x.testCode) === item.cwKey) { a = x; break; }
      }
    }
    if (!a) return { error: 'not_in_class' };
    if (!(item.cwKey in st.tests)) st.tests[item.cwKey] = readTest_(item.cwKey);
    var pts = sisTestPoints_(st.tests[item.cwKey]);
    if (pts !== null) out.pointsPossible = pts;
    out.assignedAt = a.opensAt || a.publishAt || out.assignedAt; out.dueAt = a.dueAt || ''; out.released = true;
    if (!st.subs) { st.subs = sisSubmissions_(null, null, false); st.atts = attemptMap_('', ''); }
  }
  var c = { today: st.today, nowMs: st.nowMs, subs: st.subs || {}, atts: st.atts || {}, scoreMap: st.scoreMap };
  return { row: sisScoreRow_(out, a, email, c), item: out };
}
function sisCellDesc_(r) { return (r.points !== null && r.points !== undefined ? String(r.points) : '') + (r.code ? ' [' + r.code + ']' : ''); }

function sisSaveScores_(body, auth) {
  var changes = body.changes;
  if (!Array.isArray(changes) || !changes.length) return sisErr_('bad_request');
  if (changes.length > SIS_MAX_CHANGES) return sisErr_('too_many_changes');
  sisSyncItems_();
  return withLock_(function () {
    var st = sisWriteState_();
    var plan = [];
    // Validate everything first: one bad change rejects the request and nothing is saved.
    for (var i = 0; i < changes.length; i++) {
      var ch = changes[i] || {};
      var item = st.items[String(ch.itemId)], email = normEmail_(ch.email);
      if (!item) return sisErr_('not_found');
      if (!sisEmailOk_(email)) return sisErr_('bad_request');
      var pts = ch.points === undefined ? undefined : (ch.points === null || ch.points === '' ? null : sisNum_(ch.points));
      if (pts !== undefined && pts !== null && (pts < 0 || pts > 100000)) return sisErr_('bad_request');
      if (ch.points !== undefined && ch.points !== null && ch.points !== '' && pts === null) return sisErr_('bad_request');
      var code = ch.code === undefined ? undefined : String(ch.code == null ? '' : ch.code);
      if (code !== undefined && code !== '' && code !== 'excused' && code !== 'missing') return sisErr_('bad_request');
      var comment = ch.comment === undefined ? undefined : String(ch.comment == null ? '' : ch.comment).slice(0, SIS_MAX_COMMENT);
      var cur = sisCurrentRow_(st, item, email);
      if (cur.error) return sisErr_(cur.error);
      var reason = String(ch.reason == null ? '' : ch.reason).trim().slice(0, 300);
      if (item.source === 'cw' && pts !== undefined && pts !== null && pts !== cur.row.cwPoints && !reason) return sisErr_('reason_required');
      plan.push({ ch: ch, item: item, email: email, pts: pts, code: code, comment: comment, reason: reason });
    }
    var saved = 0, conflicts = [], by = sisBy_(auth), now = new Date();
    plan.forEach(function (p) {
      var cur = sisCurrentRow_(st, p.item, p.email).row;
      if (p.ch.expectedUpdatedAt !== undefined && p.ch.expectedUpdatedAt !== null && !sisSameTime_(p.ch.expectedUpdatedAt, cur.updatedAt)) {
        conflicts.push({ itemId: p.item.id, email: p.email, current: sisScoreOut_(cur) });
        return;
      }
      var key = p.item.id + '|' + p.email, ex = st.scoreMap[key] || null;
      var next = { itemId: p.item.id, email: p.email, points: ex ? ex.points : '', code: ex ? String(ex.code || '') : '', comment: ex ? String(ex.comment || '') : '',
        isOverride: ex ? sisBool_(ex.isOverride, false) : false, reason: ex ? String(ex.reason || '') : '' };
      if (p.pts !== undefined) {
        if (p.pts === null) { next.points = ''; next.isOverride = false; next.reason = ''; }
        else if (p.item.source === 'cw') {
          if (p.pts === cur.cwPoints) { next.points = ''; next.isOverride = false; next.reason = ''; } // same as ChemistryWorks: no override
          else { next.points = p.pts; next.isOverride = true; next.reason = p.reason; }
        } else { next.points = p.pts; next.isOverride = false; next.reason = ''; }
      } else if (next.isOverride && p.reason) next.reason = p.reason;
      if (p.code !== undefined) next.code = p.code;
      if (p.comment !== undefined) next.comment = p.comment;
      var empty = next.points === '' && !next.code && !next.comment && !next.isOverride;
      var same = ex ? (sisNum_(ex.points) === sisNum_(next.points) && String(ex.code || '') === next.code && String(ex.comment || '') === next.comment && sisBool_(ex.isOverride, false) === next.isOverride && String(ex.reason || '') === next.reason) : empty;
      if (same) return;
      var oldDesc = sisCellDesc_(cur);
      if (empty) { getSheet_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS).deleteRow(ex._row); delete st.scoreMap[key]; sisShiftRows_(st.scoreMap, ex._row); }
      else {
        var row = ex || {};
        row.itemId = text_(p.item.id); row.email = p.email; row.points = next.points; row.code = next.code; row.comment = text_(next.comment);
        row.isOverride = next.isOverride; row.reason = text_(next.reason); row.updatedBy = text_(by); row.updatedAt = now;
        sisWrite_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS, row);
        st.scoreMap[key] = row;
      }
      var after = sisCurrentRow_(st, p.item, p.email).row;
      var newDesc = sisCellDesc_(after);
      if (oldDesc === newDesc && cur.comment !== after.comment) { oldDesc = 'comment: ' + cur.comment.slice(0, 60); newDesc = 'comment: ' + after.comment.slice(0, 60); }
      sisAudit_(auth, 'sisSaveScores', p.item.id + '|' + p.email, oldDesc, newDesc, p.reason);
      saved++;
    });
    if (saved) appendLog_(auth, 'sisSaveScores', changes.length === 1 ? String(changes[0].itemId) : 'batch', saved + ' changed');
    return { result: 'success', saved: saved, conflicts: conflicts, version: saved ? sisBump_() : sisVersion_() };
  });
}
// After a sheet row is deleted, later rows move up by one: keep the cached row numbers right.
function sisShiftRows_(map, deletedRow) {
  for (var k in map) if (map[k]._row > deletedRow) map[k]._row--;
}

function sisRevertScore_(body, auth) {
  var itemId = String(body.itemId || ''), email = normEmail_(body.email);
  if (!itemId || !sisEmailOk_(email)) return sisErr_('bad_request');
  sisSyncItems_();
  return withLock_(function () {
    var st = sisWriteState_();
    var item = st.items[itemId];
    if (!item) return sisErr_('not_found');
    if (item.source !== 'cw') return sisErr_('bad_request');
    var ex = st.scoreMap[itemId + '|' + email];
    if (!ex || !sisBool_(ex.isOverride, false)) return sisErr_('not_found');
    var cur = sisCurrentRow_(st, item, email);
    if (cur.error) return sisErr_(cur.error);
    getSheet_(SIS_SCORES_SHEET, SIS_SCORES_HEADERS).deleteRow(ex._row);
    delete st.scoreMap[itemId + '|' + email];
    var after = sisCurrentRow_(st, item, email).row;
    sisAudit_(auth, 'sisRevertScore', itemId + '|' + email, sisCellDesc_(cur.row), sisCellDesc_(after), 'reverted to ChemistryWorks score');
    appendLog_(auth, 'sisRevertScore', itemId + '|' + email, '');
    return { result: 'success', score: sisScoreOut_(after), version: sisBump_() };
  });
}

function sisSaveNote_(body, auth) {
  var id = body.id ? String(body.id) : '';
  return withLock_(function () {
    var notes = sisNotesAll_();
    var by = sisBy_(auth);
    if (body['delete'] === true) {
      var gone = notes.filter(function (n) { return String(n.id) === id; })[0];
      if (!id || !gone) return sisErr_('not_found');
      getSheet_(SIS_NOTES_SHEET, SIS_NOTES_HEADERS).deleteRow(gone._row);
      sisAudit_(auth, 'sisSaveNote', normEmail_(gone.email), 'note', '', '');
      appendLog_(auth, 'sisSaveNote', normEmail_(gone.email), 'deleted');
      var ver = sisBump_();
      return { result: 'success', notes: sisNotesAll_().filter(function (n) { return normEmail_(n.email) === normEmail_(gone.email); }).map(sisNoteOut_), version: ver };
    }
    var email = normEmail_(body.email);
    var text = String(body.note == null ? '' : body.note).trim();
    if (!sisEmailOk_(email) || !text) return sisErr_('bad_request');
    if (text.length > SIS_MAX_NOTE) return sisErr_('bad_request');
    if (!classesCached_().some(function (c) { return c.emails.indexOf(email) >= 0; })) return sisErr_('not_in_class');
    var row;
    if (id) {
      row = notes.filter(function (n) { return String(n.id) === id; })[0];
      if (!row || normEmail_(row.email) !== email) return sisErr_('not_found');
      row.note = text_(text);
    } else row = { id: newId_('nt'), email: email, note: text_(text), by: text_(by), at: new Date() };
    sisWrite_(SIS_NOTES_SHEET, SIS_NOTES_HEADERS, row);
    sisAudit_(auth, 'sisSaveNote', email, id ? 'note' : '', 'note', '');
    appendLog_(auth, 'sisSaveNote', email, id ? 'edited' : 'added');
    var v2 = sisBump_();
    return { result: 'success', notes: sisNotesAll_().filter(function (n) { return normEmail_(n.email) === email; }).map(sisNoteOut_), version: v2 };
  });
}

// { requests: [{ action: 'sisSaveScores', ... }] }: the sis* writes in one round trip (the generic batch is admin-only, tutors need this).
function sisBatch_(body, auth) {
  var reqs = body.requests || body.ops;
  if (!Array.isArray(reqs)) return sisErr_('invalid_request');
  if (reqs.length > SIS_BATCH_MAX) return sisErr_('too_large');
  var results = reqs.map(function (r) {
    try {
      if (!r || typeof r !== 'object' || !SIS_WRITE_ACTIONS_[r.action]) return sisErr_('unknown_action');
      var sub = {};
      for (var k in r) if (Object.prototype.hasOwnProperty.call(r, k)) sub[k] = r[k];
      return sisWriteDispatch_(sub, auth);
    } catch (err) { return sisErr_(String(err)); }
  });
  return { result: 'success', results: results };
}
// Extra credit settings: { ec: { enabled, required, threshold, max, onReports } }. One config for every class (like the categories);
// stored as ecJson on the SisGradebooks main row. Which assignments count is per item (SisItems.ecSkip, set when editing an assignment).
function sisSaveEc_(body, auth) {
  var e = body.ec;
  if (!e || typeof e !== 'object') return sisErr_('bad_request');
  // v2 config (docs/ec-formula-v2.md). Every number is checked; anything out of range is refused, not silently fixed.
  var inR = function (v, lo, hi) { var n = sisNum_(v); return n !== null && n >= lo && n <= hi; };
  var w = e.weights || {};
  if (!inR(e.max, 0.01, 10) || !inR(w.quality, 0, 1) || !inR(w.participation, 0, 1) || !inR(w.effort, 0, 1)) return sisErr_('bad_ec');
  if (Math.abs(sisNum_(w.quality) + sisNum_(w.participation) + sisNum_(w.effort) - 1) > 0.001) return sisErr_('bad_ec');
  if (!inR(e.rampStart, 0, 0.99) || !inR(e.rampFull, 0.01, 1) || sisNum_(e.rampFull) <= sisNum_(e.rampStart)) return sisErr_('bad_ec');
  if (!inR(e.completionWeight, 0, 1) || !inR(e.lateFactor, 0, 1) || !inR(e.tutoringTarget, 1, 100) || !inR(e.minParticipation, 0, 1) || !inR(e.roundUpFrom, 0.01, 1)) return sisErr_('bad_ec');
  var stp = sisNum_(e.step);
  if (stp === null || (stp !== 0 && (stp < 0.01 || stp > 10))) return sisErr_('bad_ec');
  var cfg = sisNormalizeEc_({ version: 2, enabled: e.enabled === true, max: e.max, weights: w, pillars: e.pillars, factors: e.factors, completionWeight: e.completionWeight,
    rampStart: e.rampStart, rampFull: e.rampFull, lateFactor: e.lateFactor, taperFrom: e.taperFrom, taperRate: e.taperRate, taperFloor: e.taperFloor,
    tutoringTarget: e.tutoringTarget, minParticipation: e.minParticipation, step: stp, roundUpFrom: e.roundUpFrom, onReports: e.onReports });
  return withLock_(function () {
    var old = sisSettings_();
    var rows = sisRead_(SIS_GRADEBOOK_SHEET, SIS_GRADEBOOK_HEADERS).filter(function (r) { return String(r.id) === 'main'; });
    var row = rows[0] || { id: 'main', categoriesJson: JSON.stringify(old.categories), termsJson: JSON.stringify(old.terms), term: old.term, missingZero: old.missingZero };
    row.ecJson = JSON.stringify(cfg);
    row.updatedBy = text_(sisBy_(auth)); row.updatedAt = new Date();
    sisWrite_(SIS_GRADEBOOK_SHEET, SIS_GRADEBOOK_HEADERS, row);
    var desc = function (c) { var n = sisNormalizeEc_(c); return (n.enabled ? 'on' : 'off') + ', v2, Q ' + n.weights.quality + ' P ' + n.weights.participation + ' E ' + n.weights.effort + ', max ' + n.max + ', step ' + n.step + ' up from ' + n.roundUpFrom; };
    sisAudit_(auth, 'sisSaveEc', 'extra credit', desc(old.ec), desc(cfg), '');
    appendLog_(auth, 'sisSaveEc', 'extra credit', desc(cfg));
    var ver = sisBump_();
    return { result: 'success', settings: sisSettings_(), version: ver };
  });
}

// One student's EC flags: { email, excluded, override (number, or null to clear), reason }. A manual override needs a reason.
function sisSaveEcStudent_(body, auth) {
  var email = normEmail_(body.email);
  if (!email || !sisEmailOk_(email)) return sisErr_('bad_request');
  var excluded = body.excluded === true;
  var ov = body.override === null || body.override === undefined || body.override === '' ? null : sisNum_(body.override);
  if (body.override !== null && body.override !== undefined && body.override !== '' && (ov === null || ov < 0 || ov > 10)) return sisErr_('bad_ec');
  var adjRaw = body.adjust;
  var adj = adjRaw === null || adjRaw === undefined || adjRaw === '' ? 0 : sisNum_(adjRaw);
  if (adj === null || adj < -10 || adj > 10) return sisErr_('bad_ec');
  var reason = String(body.reason || '').trim().slice(0, SIS_MAX_COMMENT);
  if ((ov !== null || adj !== 0) && !reason) return sisErr_('reason_required');
  var keepReason = ov !== null || adj !== 0;
  if (!classesOfEmail_(email).length) return sisErr_('not_in_class');
  return withLock_(function () {
    var all = sisEcStudents_();
    var cur = all[email] || null;
    var row = { _row: cur ? cur._row : undefined, email: email, excluded: excluded, override: ov === null ? '' : ov, adjust: adj === 0 ? '' : adj, reason: keepReason ? reason : '',
      updatedBy: text_(sisBy_(auth)), updatedAt: new Date() };
    sisWrite_(SIS_EC_SHEET, SIS_EC_HEADERS, row);
    var d = function (o) { return o ? (o.excluded ? 'excluded' : 'included') + (o.override !== null && o.override !== undefined && o.override !== '' ? ', manual ' + o.override : '') + (o.adjust ? ', adjust ' + (o.adjust > 0 ? '+' : '') + o.adjust : '') : 'included'; };
    var now = { excluded: excluded, override: ov, adjust: adj };
    sisAudit_(auth, 'sisSaveEcStudent', email, d(cur), d(now), keepReason ? reason : '');
    appendLog_(auth, 'sisSaveEcStudent', email, d(now));
    var ver = sisBump_();
    return { result: 'success', ec: sisEcStudentOut_({ excluded: excluded, override: ov, adjust: adj, reason: keepReason ? reason : '', updatedBy: row.updatedBy, updatedAt: sisTime_(row.updatedAt) }), version: ver };
  });
}

// Every published ChemWorks test, for the Assignments page's "Import from ChemWorks": { tests: [{ code, title, points, questions,
// updatedAt, itemId, classIds (classes that see it in ChemSIS), assignedClassIds (classes with a ChemWorks assignment) }] }.
function sisCwTests_() {
  sisPrepare_();
  var byCode = {};
  sisItemsAll_().forEach(function (it) { if (it.source === 'cw') byCode[it.cwKey] = it; });
  var asg = {};
  assignmentsCached_().forEach(function (a) { var c = normalizeCode_(a.testCode); (asg[c] = asg[c] || {})[a.classId] = true; });
  var out = [];
  readCols_(getSheet_(TESTS_SHEET, TEST_HEADERS), ['Code', 'Title', 'Updated At', 'Test JSON']).forEach(function (r) {
    var code = normalizeCode_(r.Code);
    if (!code) return;
    var test = parseJson_(r['Test JSON'], null);
    var it = byCode[code] || null;
    var assigned = Object.keys(asg[code] || {});
    var ids = assigned.concat(((it && it.classIds) || []).filter(function (c) { return assigned.indexOf(c) < 0; }));
    out.push({ code: code, title: String(r.Title || (test && test.title) || code), points: sisTestPoints_(test), questions: test && Array.isArray(test.questions) ? test.questions.length : 0,
      updatedAt: sisTime_(r['Updated At']), itemId: it ? it.id : '', classIds: ids, assignedClassIds: assigned });
  });
  out.sort(function (a, b) { return a.title.localeCompare(b.title); });
  return { result: 'success', tests: out, version: sisVersion_() };
}

// Bring ChemWorks tests into ChemSIS for some classes, assigned in ChemWorks or not: { codes: [code], classIds: [classId],
// categoryId?, assignedAt?, dueAt? }. A test already in ChemSIS gains the classes (its scores are never copied: they stay live).
function sisImportTests_(body, auth) {
  var codes = (Array.isArray(body.codes) ? body.codes : []).map(normalizeCode_).filter(function (c, i, a) { return c && a.indexOf(c) === i; });
  if (!codes.length || codes.length > 100) return sisErr_('bad_request');
  var okIds = {};
  classesCached_().forEach(function (c) { okIds[c.id] = true; });
  var classIds = (Array.isArray(body.classIds) ? body.classIds : []).map(String).filter(function (c, i, a) { return okIds[c] && a.indexOf(c) === i; });
  if (!classIds.length) return sisErr_('bad_request');
  var cat = body.categoryId === undefined || body.categoryId === null ? '' : String(body.categoryId);
  if (cat && !sisSettings_().categories.some(function (c) { return c.id === cat; })) return sisErr_('bad_category');
  var aAt = cleanWhen_(body.assignedAt || ''), dAt = cleanWhen_(body.dueAt || '');
  if (!aAt.ok || !dAt.ok) return sisErr_('bad_request');
  sisSyncItems_();
  return withLock_(function () {
    var byCode = {};
    sisItemsAll_().forEach(function (it) { if (it.source === 'cw') byCode[it.cwKey] = it; });
    var out = [], now = new Date();
    for (var i = 0; i < codes.length; i++) {
      var code = codes[i], test = readTest_(code);
      if (!test) return sisErr_('not_found', { code: code });
      var it = byCode[code];
      if (it) {
        var before = (it.classIds || []).slice();
        it.classIds = before.concat(classIds.filter(function (c) { return before.indexOf(c) < 0; }));
        if (cat && !it.categoryId) it.categoryId = cat;
        if (dAt.value && !it.dueAt) it.dueAt = dAt.value;
        if (aAt.value && !it.assignedAt) it.assignedAt = aAt.value;
        sisWriteItem_(it);
        sisAudit_(auth, 'sisImportTests', it.id, JSON.stringify(before), JSON.stringify(it.classIds), '');
      } else {
        var pts = sisTestPoints_(test);
        it = { id: newId_('it'), title: String(test.title || code).slice(0, 160), categoryId: cat, pointsPossible: pts === null ? 0 : pts, assignedAt: aAt.value, dueAt: dAt.value,
          source: 'cw', cwKey: code, released: true, createdBy: sisBy_(auth), createdAt: now, ecSkip: false, classIds: classIds.slice() };
        sisWriteItem_(it);
        sisAudit_(auth, 'sisImportTests', it.id, '', JSON.stringify(it.classIds), 'created');
      }
      out.push(sisItemOut_(it));
    }
    appendLog_(auth, 'sisImportTests', 'items', codes.length + ' tests -> ' + classIds.length + ' classes');
    return { result: 'success', items: out, version: sisBump_() };
  });
}

function sisWriteDispatch_(body, auth) {
  switch (body.action) {
    case 'sisSaveGradebook': return sisSaveGradebook_(body, auth);
    case 'sisSaveItem': return sisSaveItem_(body, auth);
    case 'sisDeleteItem': return sisDeleteItem_(body, auth);
    case 'sisSaveScores': return sisSaveScores_(body, auth);
    case 'sisRevertScore': return sisRevertScore_(body, auth);
    case 'sisSaveNote': return sisSaveNote_(body, auth);
    case 'sisSaveEc': return sisSaveEc_(body, auth);
    case 'sisSaveEcStudent': return sisSaveEcStudent_(body, auth);
    case 'sisImportTests': return sisImportTests_(body, auth);
  }
  return sisErr_('unknown_action');
}

// ---------------------------------------------------------------------------
// Entry points (Code.gs doPost calls a global apiPublic_<action>(body); each checks its own role)
// ---------------------------------------------------------------------------

function apiPublic_sisVersion(body) { return sisStaff_(body, function () { return { result: 'success', version: sisVersion_() }; }); }
function apiPublic_sisGetSettings(body) { return sisStaff_(body, function () { return sisGetSettings_(); }); }
function apiPublic_sisHome(body) { return sisStaff_(body, function () { return sisHome_(body); }); }
function apiPublic_sisGetItems(body) { return sisStaff_(body, function () { return sisGetItems_(); }); }
function apiPublic_sisGetClass(body) { return sisStaff_(body, function () { return sisGetClass_(body); }); }
function apiPublic_sisGetStudent(body) { return sisStaff_(body, function () { return sisGetStudent_(body); }); }
function apiPublic_sisTopicReport(body) { return sisStaff_(body, function () { return sisTopicReport_(body); }); }
function apiPublic_sisTopicOptions(body) { return sisStaff_(body, function () { return sisTopicOptions_(body); }); }
function apiPublic_sisMyRecord(body) { return sisStudent_(body, function (who) { return sisMyRecord_(body, who); }); }
function apiPublic_sisMyTopicReport(body) { return sisStudent_(body, function (who) { return sisMyTopicReport_(body, who); }); }
function apiPublic_sisSaveGradebook(body) { return sisStaff_(body, function (a) { return sisSaveGradebook_(body, a); }); }
function apiPublic_sisSaveItem(body) { return sisStaff_(body, function (a) { return sisSaveItem_(body, a); }); }
function apiPublic_sisLinkItem(body) { return sisStaff_(body, function (a) { return sisLinkItem_(body, a); }); }
function apiPublic_sisDeleteItem(body) { return sisStaff_(body, function (a) { return sisDeleteItem_(body, a); }); }
function apiPublic_sisSaveScores(body) { return sisStaff_(body, function (a) { return sisSaveScores_(body, a); }); }
function apiPublic_sisRevertScore(body) { return sisStaff_(body, function (a) { return sisRevertScore_(body, a); }); }
function apiPublic_sisSaveNote(body) { return sisStaff_(body, function (a) { return sisSaveNote_(body, a); }); }
function apiPublic_sisSaveEc(body) { return sisStaff_(body, function (a) { return sisSaveEc_(body, a); }); }
function apiPublic_sisSaveEcStudent(body) { return sisStaff_(body, function (a) { return sisSaveEcStudent_(body, a); }); }
function apiPublic_sisCwTests(body) { return sisStaff_(body, function () { return sisCwTests_(); }); }
function apiPublic_sisImportTests(body) { return sisStaff_(body, function (a) { return sisImportTests_(body, a); }); }
function apiPublic_sisBatch(body) { return sisStaff_(body, function (a) { return sisBatch_(body, a); }); }

// ---------------------------------------------------------------------------
// Phase 10: derived in-app notifications (sisMyNotifications). Nothing is stored: every item is computed on request from the same
// student projection the student pages read, so an unreleased score, a held-back row or a hidden item can never produce one.
// ---------------------------------------------------------------------------

var SIS_NOTIFY_DAYS_ = 14;
var SIS_NOTIFY_MAX_ = 50;

// body.since: ISO time; only newer items are returned (default: the last 14 days). Student only.
// -> { result, version, now, notifications: [{ id, kind: 'score'|'missing'|'attendance', at, classId, className, itemId?, itemTitle?, attendance?, sessionDate? }] }, newest first.
function sisMyNotifications_(body, who) {
  var email = who.email, nowMs = Date.now();
  var sinceMs = body && body.since ? sisMs_(body.since) : null;
  if (sinceMs === null) sinceMs = nowMs - SIS_NOTIFY_DAYS_ * 86400000;
  sisPrepare_();
  var out = [];
  var push = function (id, kind, atMs, extra) {
    if (atMs === null || atMs === undefined || atMs <= sinceMs || atMs > nowMs + 60000) return;
    var o = { id: id + ':' + atMs, kind: kind, at: new Date(atMs).toISOString() };
    for (var k in extra) o[k] = extra[k];
    out.push(o);
  };
  classesOfEmail_(email).forEach(function (c) {
    var p = sisClassPayload_(c.id);
    var itemById = {}, codes = [];
    p.items.forEach(function (i) { itemById[i.id] = i; if (i.source === 'cw' && i.cwKey) codes.push(normalizeCode_(i.cwKey)); });
    var subs = codes.length ? sisSubmissions_(codes, [email], false) : {};
    p.scores.forEach(function (r) {
      if (r.email !== email) return;
      var it = itemById[r.itemId];
      if (!it || it.released === false || r.status === 'notReleased') return; // released scores only
      var base = { classId: c.id, className: String(p.class.name || ''), itemId: it.id, itemTitle: it.title };
      if (r.status === 'scored') {
        var t = sisMs_(r.updatedAt);
        var sub = it.source === 'cw' ? subs[email + '|' + normalizeCode_(it.cwKey)] : null;
        var rel = sub && sub.releasedAt ? sisMs_(sub.releasedAt) : null;
        if (rel !== null && (t === null || rel > t)) t = rel;
        if (t === null) t = sisMs_(it.dueAt);
        push('sis:score:' + c.id + ':' + it.id, 'score', t, base);
      } else if (r.status === 'missing') {
        push('sis:missing:' + c.id + ':' + it.id, 'missing', sisMs_(it.dueAt), base);
      }
    });
  });
  var slots = {};
  csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS).forEach(function (s) { slots[String(s.id)] = s; });
  csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS).forEach(function (b) {
    if (normEmail_(b.student_email) !== email || String(b.status) === 'cancelled') return;
    var att = SIS_ATT_MAP_[String(b.attendance || '')] || '';
    var s = slots[String(b.slot_id)];
    if (!att || !s) return;
    var at = sisMs_(b.attendance_at);
    if (at === null) at = sisMs_(s.start);
    push('sis:attendance:' + String(b.id), 'attendance', at, { attendance: att, sessionDate: sisDay_(s.start), classId: String(b.class_id || ''), className: '' });
  });
  out.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  return { result: 'success', version: sisVersion_(), now: new Date(nowMs).toISOString(), notifications: out.slice(0, SIS_NOTIFY_MAX_) };
}
function apiPublic_sisMyNotifications(body) { return sisStudent_(body, function (who) { return sisMyNotifications_(body, who); }); }

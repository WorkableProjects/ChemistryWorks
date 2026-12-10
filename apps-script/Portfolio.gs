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

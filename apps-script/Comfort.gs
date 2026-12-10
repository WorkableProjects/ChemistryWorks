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

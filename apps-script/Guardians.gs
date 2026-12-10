// ===========================================================================
// Guardian progress updates (#77): guardian emails per student, a weekly or bi-weekly digest sent with MailApp, and a read-only
// guardian page behind a signed, expiring link. Lives in its own file; Code.gs dispatches to the apiAdmin_* / apiPublic_* globals.
//
// Setup: run setupGuardianTrigger() once from the Apps Script editor (the orchestrator wires it into setup()). It adds a daily
// time-driven trigger for guardianDigestRun(). Needs the script.send_mail scope (already in appsscript.json). Importing guardians
// from Google Classroom also needs the classroom.guardianlinks.students.readonly scope, which is NOT in appsscript.json yet:
// until a deployer adds it and re-authorizes, that import answers classroom_not_teacher and the teacher imports a CSV instead.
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

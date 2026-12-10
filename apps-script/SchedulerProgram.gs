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
    for (var k in att) { byId[k].attendance = att[k]; csWrite_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS, byId[k]); }
    var cur = cspLogOf_(slotId);
    var o = cur || { slot_id: slotId };
    o.topics = topics.join(', '); o.teacher_note = note; o.logged_by = auth.email; o.logged_at = new Date().toISOString();
    csWrite_(CSP_LOG_SHEET, CSP_LOG_HEADERS, o);
    return { result: 'success', log: csPublic_(o), bookings: bookings.map(function (b) { return { id: b.id, attendance: b.attendance }; }) };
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

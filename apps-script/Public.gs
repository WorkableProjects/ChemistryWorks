// Public site data (issue #110, v10.3.0): homepage announcements and public tutoring availability.
//
// Policy (decision log, docs/v10.1-plan.md):
//  - Announcements: only ChemistryWorks admins (teachers) write them. Each has an end date; it is hidden after 11:59 pm
//    America/Los_Angeles on that date. Drafts (published = false) and hidden ones never reach the public action.
//    No student data is stored or returned.
//  - Public tutoring: aggregate only. Day, start, end and a count of open spots per time. Never tutor names, emails,
//    rooms or any booking/student information.
//
// Public reads are cached in CacheService for PUBLIC_CACHE_TTL seconds; every admin save clears that cache, so an
// approved edit shows on the next page load.

var ANNOUNCE_SHEET = 'Announcements';
var ANNOUNCE_HEADERS = ['id', 'title', 'body', 'link', 'start_date', 'end_date', 'published', 'created_by', 'updated_at'];
var ANNOUNCE_TZ = 'America/Los_Angeles';
var ANNOUNCE_MAX = 20;          // stored rows
var ANNOUNCE_PUBLIC_MAX = 3;    // shown on the homepage
var ANNOUNCE_TITLE_MAX = 120;
var ANNOUNCE_BODY_MAX = 600;
var PUBLIC_CACHE_TTL = 120;
var PUBLIC_CACHE_KEYS_ = ['pub:announce', 'pub:tutoring'];
var DATE_RE_ = /^\d{4}-\d{2}-\d{2}$/;

function publicCacheGet_(key) {
  try { var hit = CacheService.getScriptCache().get(key); return hit ? JSON.parse(hit) : null; } catch (e) { return null; }
}
function publicCachePut_(key, obj) {
  try { var raw = JSON.stringify(obj); if (raw.length < 90000) CacheService.getScriptCache().put(key, raw, PUBLIC_CACHE_TTL); } catch (e) { /* cache optional */ }
}
function publicCacheClear_() {
  try { CacheService.getScriptCache().removeAll(PUBLIC_CACHE_KEYS_); } catch (e) { /* cache optional */ }
}

// 'YYYY-MM-DD' for now in the announcement timezone.
function announceToday_(now) {
  return Utilities.formatDate(now || new Date(), ANNOUNCE_TZ, 'yyyy-MM-dd');
}
function dateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, ANNOUNCE_TZ, 'yyyy-MM-dd');
  var s = String(v == null ? '' : v).trim().slice(0, 10);
  return DATE_RE_.test(s) ? s : '';
}
function announceRow_(r) {
  return {
    id: String(r[0] || ''), title: String(r[1] || ''), body: String(r[2] || ''), link: String(r[3] || ''),
    startDate: dateStr_(r[4]), endDate: dateStr_(r[5]), published: r[6] === true || String(r[6]).toLowerCase() === 'true',
    updatedAt: r[8] instanceof Date ? r[8].toISOString() : String(r[8] || ''),
  };
}
// Visible to the public on `today` (YYYY-MM-DD, Pacific): published, started, not past its end date.
function announceVisible_(a, today) {
  if (!a || !a.published || !a.id || !a.title) return false;
  if (!a.endDate) return false; // an end date is required; a malformed row stays private
  if (a.startDate && a.startDate > today) return false;
  return a.endDate >= today;
}
function safeLink_(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) return '';
  return /^https:\/\/[^\s"'<>]+$/i.test(s) && s.length <= 500 ? s : null;
}

// Admin: every announcement, newest end date first.
function apiAdmin_listAnnouncements(body, auth) {
  var rows = sheetRows_(ANNOUNCE_SHEET, ANNOUNCE_HEADERS).values.map(announceRow_).filter(function (a) { return a.id; });
  rows.sort(function (a, b) { return a.endDate < b.endDate ? 1 : a.endDate > b.endDate ? -1 : 0; });
  return { result: 'success', list: rows, today: announceToday_() };
}

// Admin: { announcement: { id?, title, body, link?, startDate?, endDate, published } } -> { announcement }
function apiAdmin_saveAnnouncement(body, auth) {
  var a = body && body.announcement;
  if (!a || typeof a !== 'object') return { result: 'error', error: 'invalid_request' };
  var title = String(a.title == null ? '' : a.title).trim();
  var text = String(a.body == null ? '' : a.body).trim();
  var start = dateStr_(a.startDate);
  var end = dateStr_(a.endDate);
  var link = safeLink_(a.link);
  if (!title || title.length > ANNOUNCE_TITLE_MAX) return { result: 'error', error: 'invalid_title' };
  if (text.length > ANNOUNCE_BODY_MAX) return { result: 'error', error: 'invalid_body' };
  if (!end) return { result: 'error', error: 'invalid_end_date' };
  if (a.startDate && !start) return { result: 'error', error: 'invalid_start_date' };
  if (start && start > end) return { result: 'error', error: 'invalid_dates' };
  if (link === null) return { result: 'error', error: 'invalid_link' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var r = sheetRows_(ANNOUNCE_SHEET, ANNOUNCE_HEADERS);
    var id = String(a.id || '');
    var rowIdx = -1;
    if (id) {
      for (var i = 0; i < r.values.length; i++) if (String(r.values[i][0]) === id) { rowIdx = i; break; }
      if (rowIdx < 0) return { result: 'error', error: 'not_found' };
    } else {
      if (r.values.filter(function (v) { return v[0]; }).length >= ANNOUNCE_MAX) return { result: 'error', error: 'too_many' };
      id = newId_('ann');
    }
    var row = [id, text_(title), text_(text), text_(link || ''), start, end, a.published === true, text_(actorOf_(auth)), new Date().toISOString()];
    if (rowIdx >= 0) r.sheet.getRange(rowIdx + 2, 1, 1, ANNOUNCE_HEADERS.length).setValues([row]);
    else r.sheet.appendRow(row);
    publicCacheClear_();
    return { result: 'success', announcement: announceRow_(row) };
  } finally {
    lock.releaseLock();
  }
}

function apiAdmin_deleteAnnouncement(body, auth) {
  var id = String(body && body.id || '');
  if (!id) return { result: 'error', error: 'invalid_request' };
  var r = sheetRows_(ANNOUNCE_SHEET, ANNOUNCE_HEADERS);
  for (var i = 0; i < r.values.length; i++) {
    if (String(r.values[i][0]) === id) {
      r.sheet.deleteRow(i + 2);
      publicCacheClear_();
      return { result: 'success' };
    }
  }
  return { result: 'error', error: 'not_found' };
}

// Public (no sign-in): the visible announcements, only the public fields.
function apiPublic_publicAnnouncements(body) {
  var today = announceToday_();
  var cached = publicCacheGet_('pub:announce');
  if (cached && cached.today === today) return cached;
  var list = sheetRows_(ANNOUNCE_SHEET, ANNOUNCE_HEADERS).values.map(announceRow_)
    .filter(function (a) { return announceVisible_(a, today); })
    .sort(function (a, b) { return a.endDate < b.endDate ? -1 : a.endDate > b.endDate ? 1 : 0; })
    .slice(0, ANNOUNCE_PUBLIC_MAX)
    .map(function (a) { return { id: a.id, title: a.title, body: a.body, link: a.link, endDate: a.endDate }; });
  var out = { result: 'success', list: list, today: today };
  publicCachePut_('pub:announce', out);
  return out;
}

// Public (no sign-in): this week's bookable tutoring times, merged by start/end. { list: [{ start, end, spots }] }
// spots: open seats summed over the sessions at that time, or null when any session there has no limit.
function apiPublic_publicTutoring(body) {
  var cached = publicCacheGet_('pub:tutoring');
  if (cached) return cached;
  var slots = csRows_(CS_SLOTS_SHEET, CS_SLOT_HEADERS);
  var counts = csCounts_(csRows_(CS_BOOKINGS_SHEET, CS_BOOKING_HEADERS));
  var merged = {};
  csBookable_(slots, csEvents_(), csWindow_(), counts).forEach(function (s) {
    var k = s.start + '|' + s.end;
    if (!merged[k]) merged[k] = { start: String(s.start), end: String(s.end), spots: 0 };
    var cap = Number(s.capacity) || 0;
    if (cap <= 0 || merged[k].spots === null) merged[k].spots = null;
    else merged[k].spots += Math.max(0, cap - (counts[s.id] || 0));
  });
  var list = Object.keys(merged).map(function (k) { return merged[k]; })
    .sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; })
    .slice(0, 60);
  var out = { result: 'success', list: list };
  publicCachePut_('pub:tutoring', out);
  return out;
}

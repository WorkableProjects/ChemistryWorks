// ---------------------------------------------------------------------------
// Workable Launcher sign-in (issue #129, v10.2.0)
// ---------------------------------------------------------------------------
// Google sign-in does not work inside the Workable Launcher (macOS app), so a signed-in user makes a one-time code
// in Settings on the website and types it into the Launcher. The Launcher trades the code for a device token
// ("cwl_..."). From then on the device token is sent as `idToken`, and verifyIdToken_ accepts it in place of a
// Google ID token (students and admins alike), until it is signed out or unused for LAUNCHER_IDLE_DAYS.
//
// Actions (public; each checks its own token):
//   launcherCode    { idToken: Google token }                  -> { code: 'ABCD-EFGH', expiresAt }
//   launcherRedeem  { code, device? }                           -> { token, user: { email, name, picture }, expiresIn }
//   launcherDevices { idToken }                                 -> { devices: [{ id, device, createdAt, lastUsedAt, current }] }
//   launcherSignOut { idToken, id? | all? }                     -> { revoked }  (no id: the device token itself)
// The sheet stores a hash of each token, never the token. Codes live 10 minutes in the script cache and work once.

var LAUNCHER_SHEET = 'LauncherDevices';
var LAUNCHER_HEADERS = ['id', 'tokenHash', 'email', 'name', 'picture', 'device', 'createdAt', 'lastUsedAt', 'revokedAt'];
var LAUNCHER_TOKEN_PREFIX = 'cwl_';
var LAUNCHER_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
var LAUNCHER_CODE_TTL_S = 600;
var LAUNCHER_IDLE_DAYS = 90;
var LAUNCHER_CODES_PER_HOUR = 20;      // per user
var LAUNCHER_REDEEM_FAILS_PER_HOUR = 60; // whole deployment: guessing a code is hopeless
var LAUNCHER_MAX_DEVICES = 10;         // per user; the oldest is signed out first

function launcherRandom_(n, alphabet) {
  var src = '';
  try { src = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid(); } catch (e) { src = ''; }
  var out = '';
  var hexes = src.replace(/[^0-9a-f]/gi, '');
  for (var i = 0; i < n; i++) {
    var r = hexes.length >= (i + 1) * 2 ? parseInt(hexes.substr(i * 2, 2), 16) : Math.floor(Math.random() * 256);
    // Mix in Math.random so the harness (no getUuid) still varies; getUuid is the real source in Apps Script.
    r = (r + Math.floor(Math.random() * 256)) % 256;
    out += alphabet.charAt(r % alphabet.length);
  }
  return out;
}

function launcherHash_(token) {
  return hex_(Utilities.computeHmacSha256Signature(String(token), 'chemworks-launcher'));
}

function launcherNormCode_(code) {
  return String(code == null ? '' : code).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function launcherSheet_() { return getSheet_(LAUNCHER_SHEET, LAUNCHER_HEADERS); }

function launcherRows_() {
  var sheet = launcherSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var vals = sheet.getRange(2, 1, last - 1, LAUNCHER_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var v = vals[i];
    out.push({ row: i + 2, id: String(v[0]), hash: String(v[1]), email: String(v[2]), name: String(v[3]), picture: String(v[4]),
      device: String(v[5]), createdAt: iso_(v[6]), lastUsedAt: iso_(v[7]), revokedAt: iso_(v[8]) });
  }
  return out;
}

function launcherActive_(r, nowMs) {
  if (!r || r.revokedAt) return false;
  var last = Date.parse(r.lastUsedAt || r.createdAt);
  return !(last > 0) || nowMs - last < LAUNCHER_IDLE_DAYS * 86400000;
}

function launcherForget_(hash) {
  try { CacheService.getScriptCache().remove('ltok:' + hash); } catch (e) { /* no cache */ }
}

function launcherRevokeRow_(r) {
  launcherSheet_().getRange(r.row, 9).setValue(new Date().toISOString());
  launcherForget_(r.hash);
}

// Called by verifyIdToken_ for "cwl_" tokens. -> { email, name, picture, launcherId } | { error: 'unauthorized' }
function launcherWho_(token) {
  if (!/^cwl_[A-Za-z0-9]{32,64}$/.test(String(token))) return { error: 'unauthorized' };
  var hash = launcherHash_(token);
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
    var hit = cache.get('ltok:' + hash);
    if (hit) return JSON.parse(hit);
  } catch (e) { cache = null; }
  var now = new Date();
  var rows = launcherRows_();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r.hash !== hash) continue;
    if (!launcherActive_(r, now.getTime())) return { error: 'unauthorized' };
    if (!domainAllowed_(r.email, '')) return { error: 'unauthorized' };
    // lastUsedAt is written at most once a day (the cache entry below covers the rest).
    if (now.getTime() - (Date.parse(r.lastUsedAt) || 0) > 86400000) launcherSheet_().getRange(r.row, 8).setValue(now.toISOString());
    var who = { email: r.email, name: r.name, picture: r.picture, launcherId: r.id };
    try { if (cache) cache.put('ltok:' + hash, JSON.stringify(who), 600); } catch (e) { /* quota */ }
    return who;
  }
  return { error: 'unauthorized' };
}

function launcherIsToken_(t) { return String(t || '').indexOf(LAUNCHER_TOKEN_PREFIX) === 0; }

// The signed-in user from body.idToken (Google or device token). googleOnly refuses device tokens.
function launcherCaller_(body, googleOnly) {
  var token = body && body.idToken ? String(body.idToken) : '';
  if (!token) return { error: 'unauthorized' };
  if (googleOnly && launcherIsToken_(token)) return { error: 'google_required' };
  var clientId = PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID');
  if (!clientId) return { error: 'identity_not_configured' };
  var who = verifyIdToken_(token, clientId);
  if (who.error || !who.email) return { error: who.error || 'unauthorized' };
  return { email: String(who.email).trim().toLowerCase(), name: who.name || '', picture: who.picture || '', launcherId: who.launcherId || '' };
}

function apiPublic_launcherCode(body) {
  var who = launcherCaller_(body, true);
  if (who.error) return { result: 'error', error: who.error };
  var cache;
  try { cache = CacheService.getScriptCache(); } catch (e) { return { result: 'error', error: 'unavailable' }; }
  var rateKey = 'lcode:n:' + launcherHash_(who.email) + ':' + Math.floor(Date.now() / 3600000);
  var n = cacheCount_(rateKey);
  if (n >= LAUNCHER_CODES_PER_HOUR) return { result: 'error', error: 'rate_limited' };
  cacheBump_(rateKey, n);
  var code = launcherRandom_(8, LAUNCHER_CODE_ALPHABET);
  cache.put('lcode:' + code, JSON.stringify({ email: who.email, name: who.name, picture: who.picture }), LAUNCHER_CODE_TTL_S);
  return { result: 'success', code: code.slice(0, 4) + '-' + code.slice(4), expiresAt: new Date(Date.now() + LAUNCHER_CODE_TTL_S * 1000).toISOString(), expiresIn: LAUNCHER_CODE_TTL_S };
}

function apiPublic_launcherRedeem(body) {
  var code = launcherNormCode_(body && body.code);
  var failKey = 'lcode:fail:' + Math.floor(Date.now() / 3600000);
  var fails = cacheCount_(failKey);
  if (fails >= LAUNCHER_REDEEM_FAILS_PER_HOUR) return { result: 'error', error: 'locked' };
  if (code.length !== 8) { cacheBump_(failKey, fails); return { result: 'error', error: 'invalid_code' }; }
  return withLock_(function () {
    var cache;
    try { cache = CacheService.getScriptCache(); } catch (e) { return { result: 'error', error: 'unavailable' }; }
    var raw = cache.get('lcode:' + code);
    if (!raw) { cacheBump_(failKey, fails); return { result: 'error', error: 'invalid_code' }; }
    cache.remove('lcode:' + code); // one use
    var who = JSON.parse(raw);
    var token = LAUNCHER_TOKEN_PREFIX + launcherRandom_(40, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789');
    var now = new Date();
    var device = String((body && body.device) || 'Workable Launcher').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) || 'Workable Launcher';
    var id = 'ld_' + launcherRandom_(10, 'abcdefghijkmnpqrstuvwxyz23456789');
    // Keep at most LAUNCHER_MAX_DEVICES signed in per user: sign out the oldest first.
    var mine = launcherRows_().filter(function (r) { return r.email === who.email && launcherActive_(r, now.getTime()); });
    mine.sort(function (a, b) { return (Date.parse(a.lastUsedAt || a.createdAt) || 0) - (Date.parse(b.lastUsedAt || b.createdAt) || 0); });
    while (mine.length >= LAUNCHER_MAX_DEVICES) launcherRevokeRow_(mine.shift());
    launcherSheet_().appendRow([id, launcherHash_(token), who.email, text_(who.name || ''), who.picture || '', text_(device), now.toISOString(), now.toISOString(), '']);
    return { result: 'success', token: token, id: id, user: { email: who.email, name: who.name || '', picture: who.picture || '' }, expiresIn: LAUNCHER_IDLE_DAYS * 86400 };
  });
}

function apiPublic_launcherDevices(body) {
  var who = launcherCaller_(body, false);
  if (who.error) return { result: 'error', error: who.error };
  var nowMs = Date.now();
  var devices = launcherRows_().filter(function (r) { return r.email === who.email && launcherActive_(r, nowMs); })
    .map(function (r) { return { id: r.id, device: r.device, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, current: r.id === who.launcherId }; });
  return { result: 'success', devices: devices };
}

function apiPublic_launcherSignOut(body) {
  var who = launcherCaller_(body, false);
  if (who.error) return { result: 'error', error: who.error };
  var target = body && body.id ? String(body.id) : (body && body.all ? '' : who.launcherId);
  if (!target && !(body && body.all)) return { result: 'error', error: 'missing_id' };
  return withLock_(function () {
    var nowMs = Date.now();
    var n = 0;
    launcherRows_().forEach(function (r) {
      if (r.email !== who.email || !launcherActive_(r, nowMs)) return;
      if (target && r.id !== target) return;
      launcherRevokeRow_(r);
      n++;
    });
    return { result: 'success', revoked: n };
  });
}

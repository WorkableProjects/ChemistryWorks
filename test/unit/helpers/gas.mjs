// Shared vm harness for apps-script/Code.gs: in-memory SpreadsheetApp, CacheService, LockService, UrlFetchApp (token lookup),
// a controllable clock and a time-zone-aware Utilities.formatDate.
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const gasDir = path.join(here, '../../../apps-script');
// Code.gs first, then every other .gs file (feature modules), as Apps Script loads one shared global scope.
export const source = ['Code.gs', ...fs.readdirSync(gasDir).filter((f) => f.endsWith('.gs') && f !== 'Code.gs').sort()]
  .map((f) => fs.readFileSync(path.join(gasDir, f), 'utf8')).join('\n');

export const plain = (v) => JSON.parse(JSON.stringify(v)); // vm-realm values -> this realm

export function makeSheet(name) {
  const rows = [];
  const sheet = {
    name, rows, getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => Math.max(0, ...rows.map((r) => r.length)),
    appendRow(arr) { rows.push(arr.slice()); return sheet; },
    setFrozenRows() {},
    deleteRow(n) { rows.splice(n - 1, 1); },
    deleteRows(n, count) { rows.splice(n - 1, count); },
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
  };
  function makeRange(r, c, nr, nc) {
    const range = {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (rows[r - 1 + i] || [])[c - 1 + j] ?? '')),
      getValue: () => (rows[r - 1] || [])[c - 1] ?? '',
      setValue(v) { rows[r - 1] = rows[r - 1] || []; rows[r - 1][c - 1] = v; return range; },
      setValues(vals) {
        vals.forEach((rv, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; rv.forEach((v, j) => { rows[r - 1 + i][c - 1 + j] = v; }); });
        return range;
      },
      setFontWeight: () => range, setBackground: () => range, getRow: () => r,
      createTextFinder(text) {
        let entire = false;
        const f = {
          matchEntireCell(b) { entire = b; return f; },
          findNext() {
            for (let i = 0; i < nr; i++) {
              const v = (rows[r - 1 + i] || [])[c - 1];
              if (v !== undefined && (entire ? String(v) === text : String(v).includes(text))) return makeRange(r + i, c, 1, 1);
            }
            return null;
          },
        };
        return f;
      },
    };
    return range;
  }
  return sheet;
}

// UTC offset in ms of a zone at an instant (Intl based).
function zoneOffsetMs(ms, tz) {
  if (!tz || tz === 'UTC') return 0;
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName').value;
  const m = /GMT([+-])(\d\d):(\d\d)/.exec(part);
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 60000 : 0;
}

export function makeGas(initialProps = {}, { clock: startClock = Date.UTC(2026, 10, 18, 9, 30), tz = 'UTC' } = {}) {
  const g = { sheets: new Map(), triggers: [], tokens: {}, cacheStore: new Map(), clock: startClock, tz, discord: [], discordFail: 0, mail: [], mailQuota: 100 };
  g.props = { ADMIN_KEY: 'secret', GOOGLE_CLIENT_ID: 'client-1', ...initialProps };
  const spreadsheet = { getSheets: () => [...g.sheets.values()], getSheetByName: (n) => g.sheets.get(n) || null, insertSheet(n) { const s = makeSheet(n); g.sheets.set(n, s); return s; } };
  class FakeDate extends Date {
    constructor(...a) { super(...(a.length ? a : [g.clock])); }
    static now() { return g.clock; }
  }
  g.ctx = vm.createContext({
    Date: FakeDate,
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, openById: () => spreadsheet },
    ContentService: { MimeType: { JSON: 'JSON', ICAL: 'ICAL', TEXT: 'TEXT' }, createTextOutput: (t) => ({ t, setMimeType(m) { this.mime = m; return this; }, getContent() { return this.t; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in g.props && g.props[k] !== undefined ? g.props[k] : null), setProperty: (k, v) => { g.props[k] = v; } }) },
    ScriptApp: {
      getService: () => ({ getUrl: () => 'https://script.test/macros/s/x/exec' }),
      getProjectTriggers: () => g.triggers.slice(),
      deleteTrigger: (t) => { g.triggers = g.triggers.filter((x) => x !== t); },
      newTrigger: (h) => { const t = { getHandlerFunction: () => h, spec: {} }; const b = { timeBased: () => b, everyDays: (n) => { t.spec.everyDays = n; return b; }, everyHours: (n) => { t.spec.everyHours = n; return b; }, atHour: (n) => { t.spec.atHour = n; return b; }, create: () => { g.triggers.push(t); return t; } }; return b; },
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    MailApp: { sendEmail: (m) => { g.mail.push(m); }, getRemainingDailyQuota: () => g.mailQuota },
    HtmlService: { createHtmlOutput: (t) => ({ t, setTitle() { return this; }, getContent() { return this.t; } }) },
    Utilities: { sleep() {},
      DigestAlgorithm: { SHA_256: 1 },
      computeHmacSha256Signature: (msg, key) => Array.from(createHmac('sha256', String(key)).update(String(msg)).digest()).map((b) => (b > 127 ? b - 256 : b)),
      computeDigest: (_a, s) => Array.from(Buffer.from(String(s))).slice(0, 16),
      formatDate(d, zone, fmt) {
        const z = zone || g.tz;
        if (fmt === 'Z') {
          const off = zoneOffsetMs(d.getTime(), z);
          const a = Math.abs(off) / 60000;
          return (off < 0 ? '-' : '+') + String(Math.floor(a / 60)).padStart(2, '0') + String(a % 60).padStart(2, '0');
        }
        const local = new Date(d.getTime() + zoneOffsetMs(d.getTime(), z));
        if (fmt === 'H') return String(local.getUTCHours());
        if (fmt && fmt !== 'yyyy-MM-dd') return local.toISOString().slice(0, 16).replace('T', ' ');
        return local.toISOString().slice(0, 10);
      },
    },
    Session: { getScriptTimeZone: () => g.tz },
    CacheService: { getScriptCache: () => ({
      get: (k) => (g.cacheStore.has(k) ? g.cacheStore.get(k) : null),
      put: (k, v) => { g.cacheStore.set(k, String(v)); },
      removeAll: (ks) => ks.forEach((k) => g.cacheStore.delete(k)),
      remove: (k) => { g.cacheStore.delete(k); },
    }) },
    UrlFetchApp: { fetch(url, opts) {
      if (String(url).startsWith('https://discord.test/')) {
        g.discord.push({ url, body: JSON.parse(opts.payload) });
        const code = g.discordFail > 0 ? (g.discordFail--, g.discordFailCode || 500) : 204;
        const text = code === 429 ? JSON.stringify({ retry_after: 0.7 }) : '';
        return { getResponseCode: () => code, getContentText: () => text, getHeaders: () => ({}) };
      }
      const info = g.tokens[decodeURIComponent(url.split('id_token=')[1])];
      return { getResponseCode: () => (info ? 200 : 400), getContentText: () => JSON.stringify(info || {}) };
    } },
    Logger: { log() {} }, console,
  });
  vm.runInContext(source, g.ctx, { filename: 'Code.gs' });

  g.post = (body) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  g.A = (body) => g.post({ adminKey: 'secret', ...body });
  g.login = (email, extra = {}) => {
    g.tokens[`t-${email}`] = { aud: 'client-1', iss: 'accounts.google.com', email, email_verified: 'true', exp: Math.floor(g.clock / 1000) + 36000, ...extra };
    return `t-${email}`;
  };
  g.rows = (name) => plain((g.sheets.get(name)?.rows || []).slice(1));
  g.setClock = (ms) => { g.clock = ms; };
  g.tick = (ms) => { g.clock += ms; };
  g.setTz = (z) => { g.tz = z; };
  g.run = (code) => vm.runInContext(code, g.ctx);
  // Appends a Submissions row from { 'Header name': value }.
  g.addSubmission = (vals) => {
    const heads = plain(g.run('SUBMISSION_HEADERS'));
    g.ctx.getSheet_('Submissions', g.run('SUBMISSION_HEADERS')).appendRow(heads.map((h) => (h in vals ? vals[h] : '')));
  };
  return g;
}

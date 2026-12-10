// Guardian progress updates backend (apps-script/Guardians.gs): guardian CRUD, CSV import, digest building, the daily run with quota
// stops, signed tokens and unsubscribe. The Apps Script services the harness lacks (MailApp, HMAC, Blob) are faked here.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeGas, plain } from './helpers/gas.mjs';
import { digestModel, digestText, parseGuardianCsv } from '../../js/lib/guardian-digest.js';

const DAY = 86400000;
let g, mail;
const iso = (ms) => new Date(ms).toISOString();
const A = (body) => g.A(body);

const signed = (buf) => Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
const bytesOf = (x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(Array.from(x).map((b) => b & 255)));

function fakeServices(gas) {
  const U = gas.ctx.Utilities;
  U.Charset = { UTF_8: 'UTF_8' };
  const pad = (s) => s + '='.repeat((4 - (s.length % 4)) % 4);
  U.base64EncodeWebSafe = (x) => pad(bytesOf(x).toString('base64url'));
  U.base64DecodeWebSafe = (s) => signed(Buffer.from(String(s), 'base64url'));
  U.newBlob = (bytes) => ({ getDataAsString: () => bytesOf(bytes).toString('utf8') });
  U.computeHmacSha256Signature = (value, key) => signed(crypto.createHmac('sha256', String(key)).update(bytesOf(value)).digest());
  const m = { sent: [], quota: 100 };
  gas.ctx.MailApp = {
    sendEmail(o) { if (m.fail) throw new Error('mail failed'); m.sent.push(o); m.quota -= 1; },
    getRemainingDailyQuota: () => m.quota,
  };
  return m;
}

beforeEach(() => {
  g = makeGas({ SITE_URL: 'https://cw.test/app/' }); // clock: Wed Nov 18 2026 09:30 UTC
  mail = fakeServices(g);
  g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']).appendRow(['own@x.org', 'owner', '', '']);
  const c = A({ action: 'saveClass', cls: { name: 'Period 1', period: '1', emails: ['s1@x.org', 's2@x.org', 's3@x.org'] } });
  g.classId = c.cls ? c.cls.id : c.id;
});

const guardian = (over = {}) => ({ studentEmail: 's1@x.org', guardianEmail: 'mom@x.org', name: 'Pat Parent', language: 'en', ...over });
const save = (over) => A({ action: 'guardianSave', classId: g.classId, guardian: guardian(over) });
const list = () => A({ action: 'guardianList', classId: g.classId });
const settings = (s) => A({ action: 'guardianSaveSettings', classId: g.classId, settings: s });
const preview = (studentEmail = 's1@x.org') => A({ action: 'guardianPreview', classId: g.classId, studentEmail });
const enable = (s = {}) => { preview(); const r = settings({ enabled: true, weekday: 3, ...s }); assert.equal(r.result, 'success', JSON.stringify(r)); };

/* ------------------------------------------------------------------ guardians: CRUD and validation */

test('add, update and remove a guardian for a student on the roster', () => {
  assert.equal(save().result, 'success');
  assert.equal(list().guardians.length, 1);
  assert.deepEqual(list().guardians[0], { classId: g.classId, studentEmail: 's1@x.org', guardianEmail: 'mom@x.org', name: 'Pat Parent', language: 'en', active: true, unsubscribed: false, addedAt: list().guardians[0].addedAt });
  assert.equal(save({ name: 'Patricia Parent', language: 'es' }).added, false);
  const one = list().guardians;
  assert.equal(one.length, 1);
  assert.equal(one[0].name, 'Patricia Parent');
  assert.equal(one[0].language, 'es');
  assert.equal(save({ active: false }).result, 'success');
  assert.equal(list().guardians[0].active, false);
  assert.equal(A({ action: 'guardianRemove', classId: g.classId, studentEmail: 's1@x.org', guardianEmail: 'mom@x.org' }).result, 'success');
  assert.equal(list().guardians.length, 0);
  assert.equal(A({ action: 'guardianRemove', classId: g.classId, studentEmail: 's1@x.org', guardianEmail: 'mom@x.org' }).error, 'not_found');
});

test('validation: emails, roster and class', () => {
  assert.equal(save({ guardianEmail: 'nope' }).error, 'bad_guardian_email');
  assert.equal(save({ studentEmail: 'nope' }).error, 'bad_student_email');
  assert.equal(save({ studentEmail: 'other@x.org' }).error, 'student_not_on_roster');
  assert.equal(A({ action: 'guardianSave', classId: 'nope', guardian: guardian() }).error, 'unknown_class');
  assert.equal(A({ action: 'guardianList', classId: 'nope' }).error, 'unknown_class');
});

test('guardian actions are admin only', () => {
  assert.equal(g.post({ action: 'guardianList', classId: g.classId }).error, 'unauthorized');
  assert.equal(g.post({ adminKey: 'wrong', action: 'guardianImport', classId: g.classId, csv: 'a' }).error, 'unauthorized');
});

/* ------------------------------------------------------------------ CSV import */

test('CSV import validates every line, saves the good ones and reports the rest', () => {
  const csv = [
    'studentEmail,guardianEmail,name',
    's1@x.org,mom@x.org,Pat Parent',
    's2@x.org,dad@x.org,"Parent, Dan"',
    's2@x.org,bad-email,Nobody',
    'not-an-email,x@x.org,Nobody',
    'stranger@x.org,x@x.org,Not on roster',
    's3@x.org',
    '',
  ].join('\n');
  const r = A({ action: 'guardianImport', classId: g.classId, csv });
  assert.equal(r.result, 'success');
  assert.deepEqual([r.added, r.updated, r.skipped], [2, 0, 4]);
  assert.deepEqual(r.errors.map((e) => [e.line, e.error]), [[4, 'bad_guardian_email'], [5, 'bad_student_email'], [7, 'missing_columns'], [undefined, 'student_not_on_roster']]);
  assert.equal(list().guardians.find((x) => x.guardianEmail === 'dad@x.org').name, 'Parent, Dan');
  // importing again updates instead of duplicating
  const again = A({ action: 'guardianImport', classId: g.classId, csv: 's1@x.org,mom@x.org,Patricia\n' });
  assert.deepEqual([again.added, again.updated], [0, 1]);
  assert.equal(list().guardians.length, 2);
  assert.equal(A({ action: 'guardianImport', classId: g.classId, csv: '  \n' }).error, 'empty_csv');
  assert.equal(A({ action: 'guardianImport', classId: g.classId }).error, 'empty_csv');
});

test('the backend CSV parser agrees with the browser one', () => {
  const samples = [
    'studentEmail,guardianEmail,name\ns1@x.org,a@x.org,Ann\nbad,b@x.org,Bob',
    's1@x.org;a@x.org;Ann;es\n',
    'guardianEmail,studentEmail,language,name\na@x.org,s1@x.org,ES,"Lopez, Ana"',
    '﻿student email,Guardian Email\ns1@x.org,a@x.org',
    's1@x.org\ts2@x.org\tTab\n',
  ];
  for (const s of samples) assert.deepEqual(plain(g.ctx.gdParseCsv_(s)), parseGuardianCsv(s), s);
});

test('Classroom guardians import: a clear error when Classroom is not set up, guardians when it is', () => {
  assert.equal(A({ action: 'guardianImportClassroom', classId: g.classId }).error, 'classroom_not_linked');
  g.run(`setClassCols_(${JSON.stringify(g.classId)}, { classroomCourseId: 'course1' })`);
  g.ctx.cacheStore?.clear?.();
  g.cacheStore.clear();
  assert.equal(A({ action: 'guardianImportClassroom', classId: g.classId }).error, 'classroom_error'); // no Classroom service in the harness
  g.ctx.Classroom = {
    Courses: { Students: { list: () => ({ students: [{ userId: 'u1', profile: { emailAddress: 'S1@x.org' } }, { userId: 'u9', profile: { emailAddress: 'out@x.org' } }] }) } },
    UserProfiles: { Guardians: { list: () => ({ guardians: [{ guardianProfile: { emailAddress: 'Mom@x.org', name: { fullName: 'Pat Parent' } } }] }) } },
  };
  const r = A({ action: 'guardianImportClassroom', classId: g.classId });
  assert.deepEqual([r.result, r.added], ['success', 1]);
  assert.equal(list().guardians[0].guardianEmail, 'mom@x.org');
  g.ctx.Classroom = { Courses: { Students: { list: () => ({ students: [{ userId: 'u1', profile: { emailAddress: 's1@x.org' } }] }) } },
    UserProfiles: { Guardians: { list: () => { throw new Error('403 PERMISSION_DENIED: not allowed to view guardians'); } } } };
  assert.equal(A({ action: 'guardianImportClassroom', classId: g.classId }).error, 'classroom_not_teacher');
});

/* ------------------------------------------------------------------ digest */

function seedStudentWork() {
  const T = g.ctx.getSheet_('Tests', g.run('TEST_HEADERS'));
  const quiz = { title: 'Ionic quiz', questions: [{ id: 'q1', tags: ['tg_a'] }, { id: 'q2', tags: ['tg_a'] }, { id: 'q3', tags: ['tg_b'] }, { id: 'q4', tags: ['tg_b'] }] };
  T.appendRow(['T1', 'Ionic quiz', '', JSON.stringify(quiz), 'own@x.org']);
  const tags = g.ctx.getSheet_('Tags', g.run('TAG_HEADERS'));
  tags.appendRow(['tg_a', '', 'Ionic formulas', 'teal', '', '', '', '', '', '']);
  tags.appendRow(['tg_b', '', 'Naming', 'blue', '', '', '', '', '', '']);
  const resp = (pts) => JSON.stringify(pts.map((p, i) => ({ questionId: `q${i + 1}`, pointsEarned: p, pointsPossible: 1 })));
  const base = { 'Student Name': 'Sam Student', 'Student Email': 's1@x.org', 'Test Code': 'T1', 'Test Title': 'Ionic quiz', Status: 'Graded' };
  g.addSubmission({ ...base, Timestamp: iso(g.clock - 13 * DAY), 'Final Percentage (%)': 25, 'Released At': iso(g.clock - 12 * DAY), 'Detailed Responses (JSON)': resp([0, 0, 0, 1]) });
  g.addSubmission({ ...base, Timestamp: iso(g.clock - 6 * DAY), 'Final Percentage (%)': 50, 'Released At': iso(g.clock - 5 * DAY), 'Detailed Responses (JSON)': resp([1, 1, 0, 0]) });
  // another student's released grade must never show up for Sam
  g.addSubmission({ ...base, 'Student Name': 'Other Kid', 'Student Email': 's2@x.org', Timestamp: iso(g.clock - 2 * DAY), 'Final Percentage (%)': 99, 'Released At': iso(g.clock - DAY), 'Test Title': 'Secret test' });
  // a grade that is not released yet stays out
  g.addSubmission({ ...base, 'Test Code': 'T9', 'Test Title': 'Unreleased', Timestamp: iso(g.clock - DAY), 'Final Percentage (%)': 70 });
  const asg = (testCode, title, due) => assert.equal(A({ action: 'saveAssignment', assignment: { classId: g.classId, testCode, title, dueAt: due } }).result, 'success');
  asg('T1', 'Ionic quiz', iso(g.clock - 8 * DAY)); // handed in
  asg('T2', 'Mole lab report', iso(g.clock - 2 * DAY)); // missing
  asg('T3', 'Gas laws test', iso(g.clock + 3 * DAY)); // upcoming
  asg('T4', 'Far away project', iso(g.clock + 30 * DAY)); // too far
  const slotH = g.run('CS_SLOT_HEADERS');
  const bookH = g.run('CS_BOOKING_HEADERS');
  g.ctx.csWrite_('Slots', slotH, { id: 'sl1', tutor_email: 't@x.org', start: iso(g.clock - 2 * DAY), end: iso(g.clock - 2 * DAY + 3600000), status: 'open' });
  g.ctx.csWrite_('Slots', slotH, { id: 'sl2', tutor_email: 't@x.org', start: iso(g.clock + 2 * DAY), end: iso(g.clock + 2 * DAY + 3600000), status: 'open' });
  g.ctx.csWrite_('Bookings', bookH, { id: 'b1', slot_id: 'sl1', student_email: 's1@x.org', status: 'booked' });
  g.ctx.csWrite_('Bookings', bookH, { id: 'b2', slot_id: 'sl2', student_email: 's1@x.org', status: 'booked' });
  g.ctx.csWrite_('Bookings', bookH, { id: 'b3', slot_id: 'sl1', student_email: 's1@x.org', status: 'cancelled' });
}

test('digest: new grades, missing work, due dates, tutoring and skills for one student only', () => {
  seedStudentWork();
  const r = preview();
  assert.equal(r.result, 'success');
  const s = r.summary;
  assert.equal(s.studentName, 'Sam Student');
  assert.deepEqual(s.grades.map((x) => [x.title, x.percent]), [['Ionic quiz', 50], ['Ionic quiz', 25]]);
  assert.deepEqual(s.missing, [{ title: 'Mole lab report', day: '2026-11-16' }]);
  assert.deepEqual(s.upcoming, [{ title: 'Gas laws test', day: '2026-11-21' }]);
  assert.deepEqual(s.sessions, [{ day: '2026-11-16' }]);
  assert.deepEqual(s.skills, { improving: ['Ionic formulas'], needsWork: ['Naming'] });
  assert.doesNotMatch(JSON.stringify(r), /Secret test|Unreleased|s2@x\.org|99/);
  assert.match(r.subject, /^Progress update for Sam: Period 1$/);
  assert.match(r.text, /Mole lab report \(was due Nov 16\)/);
  assert.match(r.html, /<li>Gas laws test \(due Nov 21\)<\/li>/);
});

test('digest: only grades released since the last digest, sections the teacher turned off are left out', () => {
  seedStudentWork();
  settings({ sections: { tutoring: false, skills: false } });
  g.run(`gdWriteSettings_(${JSON.stringify(g.classId)}, Object.assign(gdSettingsOf_(gdSettingsRow_(${JSON.stringify(g.classId)}), ${JSON.stringify(g.classId)}), { lastCycleAt: ${JSON.stringify(iso(g.clock - 7 * DAY))} }), 't')`);
  const r = preview();
  assert.deepEqual(r.summary.grades.map((x) => x.percent), [50]);
  assert.deepEqual(r.summary.sections, { grades: true, missing: true, upcoming: true, tutoring: false, skills: false });
  assert.doesNotMatch(r.text, /Tutoring|Skills/);
  assert.match(r.text, /New grades/);
});

test('an empty week still reads well and plain-language headings avoid jargon', () => {
  const r = preview('s3@x.org');
  assert.match(r.text, /No new grades this time\./);
  assert.match(r.text, /Nothing is missing\./);
  assert.doesNotMatch(r.text, /!/);
});

test('the backend digest text matches the browser digest model, in English and Spanish', () => {
  seedStudentWork();
  for (const language of ['en', 'es']) {
    const r = A({ action: 'guardianPreview', classId: g.classId, studentEmail: 's1@x.org', language });
    assert.equal(r.summary.language, language);
    assert.deepEqual(plain(g.ctx.gdModel_(r.summary)), digestModel(r.summary));
    assert.equal(g.ctx.gdText_(r.summary), digestText(r.summary));
    assert.equal(r.text, digestText(r.summary));
  }
  const es = A({ action: 'guardianPreview', classId: g.classId, studentEmail: 's1@x.org', language: 'es' });
  assert.match(es.text, /Calificaciones nuevas/);
  assert.match(es.text, /Ionic quiz: 50% \(publicada el 13 nov\)/, 'dynamic parts stay as written');
  assert.match(es.subject, /^Informe de progreso de Sam/);
});

test('titles with markup are escaped in the HTML email', () => {
  const html = g.ctx.gdHtml_({ studentName: 'A', className: 'C', language: 'en', sections: { grades: true }, grades: [{ title: '<b>x</b> & "y"', percent: 80, day: '2026-11-13' }] });
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt; &amp; &quot;y&quot;/);
  assert.doesNotMatch(html, /<b>x/);
});

/* ------------------------------------------------------------------ settings, preview flag, test send */

test('the first real send needs a preview: turning updates on is refused until one was opened', () => {
  assert.equal(settings({ enabled: true }).error, 'preview_required');
  assert.equal(list().settings.previewed, false);
  assert.equal(preview().result, 'success');
  assert.equal(list().settings.previewed, true);
  const r = settings({ enabled: true, frequency: 'biweekly', weekday: 5, sections: { skills: false } });
  assert.equal(r.result, 'success');
  assert.deepEqual([r.settings.enabled, r.settings.frequency, r.settings.weekday, r.settings.sections.skills, r.settings.sections.grades], [true, 'biweekly', 5, false, true]);
  assert.equal(settings({ weekday: 9 }).error, 'invalid_weekday');
  assert.equal(settings({ appUrl: 'javascript:alert(1)' }).error, 'invalid_url');
  assert.equal(settings({ appUrl: 'https://cw.test/' }).settings.appUrl, 'https://cw.test/');
});

test('send test goes to the signed-in teacher only', () => {
  assert.equal(A({ action: 'guardianSendTest', classId: g.classId, studentEmail: 's1@x.org' }).error, 'no_email'); // admin key has no address
  const tok = g.login('own@x.org');
  const r = g.post({ idToken: tok, action: 'guardianSendTest', classId: g.classId, studentEmail: 's1@x.org' });
  assert.deepEqual([r.result, r.to], ['success', 'own@x.org']);
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].to, 'own@x.org');
  assert.doesNotMatch(mail.sent[0].body, /t=[A-Za-z0-9_-]{20,}/, 'a test never carries a working link');
  mail.quota = 3;
  assert.equal(g.post({ idToken: tok, action: 'guardianSendTest', classId: g.classId, studentEmail: 's1@x.org' }).error, 'quota_low');
});

/* ------------------------------------------------------------------ the daily run */

const run = () => plain(g.ctx.guardianDigestRun());
const setup = () => { seedStudentWork(); save(); save({ studentEmail: 's2@x.org', guardianEmail: 'dad@x.org', name: 'Dan', language: 'es' }); enable(); };

test('the daily run sends on the chosen weekday, once per cycle, with a working link and unsubscribe link', () => {
  setup();
  assert.deepEqual(run(), { sent: 2, stopped: '' });
  assert.deepEqual(mail.sent.map((m) => m.to).sort(), ['dad@x.org', 'mom@x.org']);
  const mom = mail.sent.find((m) => m.to === 'mom@x.org');
  assert.match(mom.subject, /Progress update for Sam/);
  assert.match(mom.htmlBody, /Gas laws test/);
  assert.ok(mom.body && mom.htmlBody && mom.name);
  const dad = mail.sent.find((m) => m.to === 'dad@x.org');
  assert.match(dad.subject, /^Informe de progreso de Other/);
  assert.doesNotMatch(mom.body, /Other Kid|Secret test/);
  const link = /https:\/\/cw\.test\/app\/\?view=guardian&t=([A-Za-z0-9_.-]+)/.exec(mom.body);
  assert.ok(link, mom.body);
  assert.match(mom.body, /view=guardian&t=[A-Za-z0-9_.-]+&unsubscribe=1/);
  // the same day: nothing more is sent
  assert.deepEqual(run(), { sent: 0, stopped: '' });
  assert.equal(mail.sent.length, 2);
  assert.equal(g.rows('GuardianLog').filter((r) => r[4] === 'sent').length, 2);
  // a week later it goes out again, and the new grades window starts at the last send
  g.tick(7 * DAY);
  assert.equal(run().sent, 2);
  const settingsRow = list().settings;
  assert.equal(settingsRow.activeCycle, '');
  assert.ok(settingsRow.lastCycleAt);
});

test('the daily run waits for the weekday, honours bi-weekly and skips unsubscribed, inactive and off classes', () => {
  setup();
  g.tick(DAY); // Thursday: not the chosen weekday
  assert.deepEqual(run(), { sent: 0, stopped: '' });
  g.tick(6 * DAY); // next Wednesday
  settings({ frequency: 'biweekly' });
  assert.equal(run().sent, 2);
  g.tick(7 * DAY);
  assert.equal(run().sent, 0, 'bi-weekly: one week later is too soon');
  g.tick(7 * DAY);
  save({ studentEmail: 's2@x.org', guardianEmail: 'dad@x.org', active: false });
  assert.equal(run().sent, 1);
  assert.equal(mail.sent[mail.sent.length - 1].to, 'mom@x.org');
  g.tick(14 * DAY);
  settings({ enabled: false });
  assert.equal(run().sent, 0);
});

test('quota stop: the run stops and logs when the daily quota is low, then resumes the next day', () => {
  setup();
  mail.quota = 10; // GD_MIN_QUOTA is 10: the first send is fine, the second would dip into the reserve
  assert.deepEqual(run(), { sent: 1, stopped: 'quota' });
  mail.quota = 5;
  g.tick(DAY); // next day, quota still low
  assert.deepEqual(run(), { sent: 0, stopped: 'quota' });
  assert.ok(g.rows('GuardianLog').some((r) => r[4] === 'quota_low'));
  assert.equal(mail.sent.length, 1);
  assert.equal(list().settings.activeCycle !== '', true, 'the cycle stays open');
  mail.quota = 100;
  g.tick(DAY);
  assert.deepEqual(run(), { sent: 1, stopped: '' }, 'only the guardian who has not been emailed yet');
  assert.deepEqual(mail.sent.map((m) => m.to).sort(), ['dad@x.org', 'mom@x.org']);
  assert.equal(list().settings.activeCycle, '');
});

test('batch limit per run, and a failing address is logged without stopping the run', () => {
  setup();
  g.run('GD_BATCH = 1');
  assert.deepEqual(run(), { sent: 1, stopped: 'batch' });
  g.run('GD_BATCH = 40');
  g.tick(DAY);
  mail.fail = true;
  assert.deepEqual(run(), { sent: 0, stopped: '' });
  assert.ok(g.rows('GuardianLog').some((r) => r[4] === 'error' && /mail failed/.test(r[5])));
  assert.equal(list().settings.activeCycle, '', 'the cycle closes; the failed address is not retried all day');
});

test('a class that was never previewed does not send even if the sheet says enabled', () => {
  seedStudentWork(); save();
  g.run(`gdWriteSettings_(${JSON.stringify(g.classId)}, { enabled: true, frequency: 'weekly', weekday: 3, sections: gdDefaultSections_(), previewed: false }, 't')`);
  assert.deepEqual(run(), { sent: 0, stopped: '' });
});

test('setupGuardianTrigger installs one daily trigger and replaces it on a second call', () => {
  assert.deepEqual(plain(g.ctx.setupGuardianTrigger()), ['guardianDigestRun']);
  g.ctx.setupGuardianTrigger();
  const mine = g.triggers.filter((t) => t.getHandlerFunction() === 'guardianDigestRun');
  assert.equal(mine.length, 1);
  assert.deepEqual(mine[0].spec, { everyDays: 1, atHour: 7 });
});

/* ------------------------------------------------------------------ tokens, guardian page, unsubscribe */

const tokenFor = (student = 's1@x.org', guardianEmail = 'mom@x.org') => g.ctx.gdMakeToken_(student, guardianEmail, g.classId, g.clock);
const summaryOf = (t) => g.post({ action: 'guardianSummary', t });

test('token: sign, verify, expiry and tamper', () => {
  const t = tokenFor();
  const v = plain(g.ctx.gdVerifyToken_(t, false));
  assert.deepEqual([v.ok, v.s, v.g, v.c], [true, 's1@x.org', 'mom@x.org', g.classId]);
  assert.equal(v.exp, g.clock + 30 * DAY);
  assert.match(t, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const [p, sig] = t.split('.');
  // tamper with the payload: change the student
  const forged = Buffer.from(JSON.stringify({ s: 's2@x.org', g: 'mom@x.org', c: g.classId, exp: g.clock + DAY })).toString('base64url');
  assert.equal(plain(g.ctx.gdVerifyToken_(`${forged}.${sig}`, false)).error, 'invalid_token');
  // tamper with the signature
  assert.equal(plain(g.ctx.gdVerifyToken_(`${p}.${sig.slice(0, -2)}AA`, false)).error, 'invalid_token');
  for (const bad of ['', 'abc', 'a.b.c', '.', `${p}.`, null, undefined]) assert.equal(plain(g.ctx.gdVerifyToken_(bad, false)).ok, false);
  // another secret does not verify
  const other = makeGas({}); fakeServices(other); other.props.GUARDIAN_SECRET = 'different';
  assert.equal(plain(other.ctx.gdVerifyToken_(t, false)).ok, false);
  // expiry: valid at 29 days, expired after 30
  g.tick(29 * DAY);
  assert.equal(plain(g.ctx.gdVerifyToken_(t, false)).ok, true);
  g.tick(2 * DAY);
  assert.equal(plain(g.ctx.gdVerifyToken_(t, false)).error, 'expired_token');
  assert.equal(plain(g.ctx.gdVerifyToken_(t, true)).ok, true, 'expiry is ignored for unsubscribing');
  assert.ok(g.props.GUARDIAN_SECRET && g.props.GUARDIAN_SECRET.length > 20, 'the secret is created on first use');
});

test('guardian page: the summary for exactly the student in the token', () => {
  seedStudentWork(); save(); save({ studentEmail: 's2@x.org', guardianEmail: 'dad@x.org' });
  const r = summaryOf(tokenFor());
  assert.equal(r.result, 'success');
  assert.equal(r.summary.studentName, 'Sam Student');
  assert.deepEqual(r.summary.missing.map((x) => x.title), ['Mole lab report']);
  assert.equal(r.expiresAt, iso(g.clock + 30 * DAY));
  assert.doesNotMatch(JSON.stringify(r), /s2@x\.org|Secret test|dad@x|mom@x|Other Kid/, 'minimal fields, nobody else');
  assert.equal(r.summary.links, undefined);
  // a valid token for a pair that is not on the sheet, or a removed guardian, shows nothing
  assert.equal(summaryOf(tokenFor('s1@x.org', 'stranger@x.org')).error, 'invalid_token');
  assert.equal(summaryOf('garbage').error, 'invalid_token');
  assert.equal(summaryOf('').error, 'invalid_token');
  A({ action: 'guardianRemove', classId: g.classId, studentEmail: 's1@x.org', guardianEmail: 'mom@x.org' });
  assert.equal(summaryOf(tokenFor()).error, 'invalid_token');
});

test('guardian page: an expired link says so', () => {
  save();
  const t = tokenFor();
  g.tick(31 * DAY);
  assert.equal(summaryOf(t).error, 'expired_token');
});

test('unsubscribe stops emails, even with an old link, and a teacher edit does not undo it', () => {
  setup();
  const t = tokenFor();
  g.tick(40 * DAY); // the link is long expired
  g.tick(DAY * ((3 - new Date(g.clock).getUTCDay() + 7) % 7)); // back to the chosen weekday
  assert.equal(g.post({ action: 'guardianUnsubscribe', t }).result, 'success');
  assert.equal(list().guardians.find((x) => x.guardianEmail === 'mom@x.org').unsubscribed, true);
  assert.equal(save({ name: 'Edited' }).result, 'success');
  assert.equal(list().guardians.find((x) => x.guardianEmail === 'mom@x.org').unsubscribed, true);
  assert.deepEqual(run(), { sent: 1, stopped: '' });
  assert.deepEqual(mail.sent.map((m) => m.to), ['dad@x.org']);
  assert.ok(g.rows('GuardianLog').some((r) => r[4] === 'unsubscribed'));
  assert.equal(g.post({ action: 'guardianUnsubscribe', t: 'x.y' }).error, 'invalid_token');
  assert.equal(g.post({ action: 'guardianUnsubscribe', t: tokenFor('s1@x.org', 'stranger@x.org') }).error, 'invalid_token');
});

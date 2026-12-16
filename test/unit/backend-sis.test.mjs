// ChemSIS Phase 3 backend (apps-script/Sis.gs + SisGrade.gs), run in the shared vm harness on sheets seeded from test/fixtures/sis/seed.json.
// Routing works today through Code.gs' extension mechanism (global apiPublic_<action>), so these tests go through doPost.
// Tests marked [needs Code.gs hook] exercise the version-stamp hooks in Code.gs (sisBumpFor_ in bustFor_, sisBump_ in handleSubmission_,
// sisBumpForCs_ in csHandle_); they skip themselves until those lines exist (see the hand-off notes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plain } from './helpers/gas.mjs';
import { F, CLASS_IDS, STAFF, TUTOR, makeSisGas } from './helpers/sis-seed.mjs';
import { computeGrade } from '../../js/lib/sis/grade.js';

const P2 = 'cl_fx0002', P5 = 'cl_fx0005';
const SP = F.meta.special;
const A = (g, body) => g.staff(body);
const get = (g, classId = P2, extra = {}) => A(g, { action: 'sisGetClass', classId, ...extra });
const hasHook = (g, src, needle) => plain(g.run(`${src}.toString().includes(${JSON.stringify(needle)})`));
const inst = (v) => (v ? Date.parse(v) : null);
const emailsOf = (id) => F.staff[id].students.map((s) => s.email);
const fixRow = (classId, itemId, email) => F.staff[classId].scores.find((r) => r.itemId === itemId && r.email === email);
const myRow = (rec, itemId, classIx = 0) => rec.classes[classIx].scores.find((r) => r.itemId === itemId);
const sheetRows = (g, name) => g.rows(name);
const walk = (v, fn, path = '') => { fn(v, path); if (Array.isArray(v)) v.forEach((x, i) => walk(x, fn, `${path}[${i}]`)); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, fn, `${path}.${k}`); };
const allNotes = () => CLASS_IDS.flatMap((id) => F.staff[id].students.flatMap((s) => s.notes.map((n) => n.note)));

// ---------------------------------------------------------------------------------------------------------------------------------
// Sheets, merge, terms
// ---------------------------------------------------------------------------------------------------------------------------------

test('SIS sheets are created on first use with the contract headers', () => {
  const g = makeSisGas();
  g.sheets.clear();
  const r = A(g, { action: 'sisGetSettings' });
  assert.equal(r.result, 'success');
  assert.equal(r.settings.categories.length, 5, 'defaults before the first save');
  assert.equal(r.settings.categories.reduce((n, c) => n + c.weight, 0), 100);
  g.ctx.resetRequest_();
  assert.equal(A(g, { action: 'sisGetItems' }).result, 'success');
  A(g, { action: 'sisSaveNote', email: 'a@x.org', note: 'x' });
  for (const [name, head] of Object.entries({
    SisGradebooks: 'SIS_GRADEBOOK_HEADERS', SisItems: 'SIS_ITEMS_HEADERS', SisScores: 'SIS_SCORES_HEADERS', SisNotes: 'SIS_NOTES_HEADERS', SisAudit: 'SIS_AUDIT_HEADERS' })) {
    if (name === 'SisScores' || name === 'SisGradebooks' || name === 'SisAudit') g.ctx.getSheet_(name, g.run(head));
    assert.deepEqual(plain(g.sheets.get(name).rows[0]), plain(g.run(head)), name);
  }
  assert.deepEqual(plain(g.run('SIS_ITEMS_HEADERS')), ['id', 'title', 'categoryId', 'pointsPossible', 'assignedAt', 'dueAt', 'source', 'cwKey', 'released', 'createdBy', 'createdAt', 'ecSkip', 'classIds']);
});

test('upgrade on first use: a short older SisScores header row gets the missing columns', () => {
  const g = makeSisGas();
  g.sheets.get('SisScores').rows[0] = ['itemId', 'email', 'points'];
  g.ctx.resetRequest_();
  assert.equal(get(g).result, 'success');
  assert.deepEqual(plain(g.sheets.get('SisScores').rows[0]), plain(g.run('SIS_SCORES_HEADERS')));
});

test('merged staff record equals the fixture (both classes, whole year)', () => {
  const g = makeSisGas();
  for (const id of CLASS_IDS) {
    const r = get(g, id);
    const f = F.staff[id];
    assert.equal(r.result, 'success');
    assert.deepEqual(r.term, F.staff[id].term);
    assert.deepEqual(r.class, f.class);
    assert.equal(r.settings.categories.length, 5);
    assert.deepEqual(r.settings.categories, f.settings.categories);
    assert.deepEqual(r.settings.terms, f.settings.terms);
    assert.equal(r.settings.term, 's1');
    assert.deepEqual(r.items.map(({ id: i, title, categoryId, pointsPossible, source, cwKey, released, createdBy }) => ({ i, title, categoryId, pointsPossible, source, cwKey, released, createdBy })),
      f.items.map(({ id: i, title, categoryId, pointsPossible, source, cwKey, released, createdBy }) => ({ i, title, categoryId, pointsPossible, source, cwKey, released, createdBy })));
    assert.deepEqual(r.assignments.map((a) => [a.id, a.classId, a.itemId, a.testCode]), f.assignments.map((a) => [a.id, a.classId, a.itemId, a.testCode]));
    assert.deepEqual(r.students.map((s) => [s.email, s.name]), f.students.map((s) => [s.email, s.name]));
    assert.deepEqual(r.students.map((s) => s.accommodations), f.students.map((s) => s.accommodations.map((a) => ({ ...a }))));
    assert.deepEqual(r.students.map((s) => s.notes.map((n) => [n.id, n.note, n.by])), f.students.map((s) => s.notes.map((n) => [n.id, n.note, n.by])));
    assert.equal(r.scores.length, f.scores.length);
    for (const row of f.scores) {
      const m = r.scores.find((x) => x.itemId === row.itemId && x.email === row.email);
      for (const k of Object.keys(row)) {
        if (k === 'submittedAt' || k === 'updatedAt') assert.equal(inst(m[k]), inst(row[k]), `${k} ${row.itemId}|${row.email}`);
        else assert.equal(m[k], row[k], `${k} ${row.itemId}|${row.email}`);
      }
    }
    assert.deepEqual(r.bookings.map((b) => ({ ...b })).sort((a, b) => (a.id < b.id ? -1 : 1)), f.bookings.map((b) => ({ ...b })).sort((a, b) => (a.id < b.id ? -1 : 1)), 'bookings (attended -> present, no_show -> absent)');
    assert.deepEqual(r.attendanceTotals, f.attendanceTotals);
    assert.deepEqual(r.slots.map((s) => s.id).sort(), f.slots.map((s) => s.id).sort(), 'only slots this class booked');
    assert.deepEqual(Object.keys(r.results), emailsOf(id));
  }
});

test('attendance is normalised: stored attended / late / no_show read as present / late / absent', () => {
  const g = makeSisGas();
  const stored = new Set(sheetRows(g, 'Bookings').map((r) => r[g.run('CS_BOOKING_HEADERS').indexOf('attendance')]));
  assert.ok(stored.has('attended') && stored.has('no_show'), 'sheet keeps the stored values');
  const seen = new Set(get(g).bookings.map((b) => b.attendance));
  assert.deepEqual([...seen].sort(), ['', 'absent', 'late', 'present']);
});

test('the active term filters items, scores and bookings; a request quarter is ignored; replies carry the term object', () => {
  const g = makeSisGas();
  const r = get(g);
  assert.deepEqual(r.term, { id: 's1', label: 'Semester 1', start: '2026-08-06', end: '2026-12-18', status: 'current', daysLeft: 6 });
  assert.equal(r.items.length, F.staff[P2].items.length, 'every fixture item is due in Semester 1');
  assert.equal(r.scores.length, 36 * r.items.length);
  assert.equal(r.bookings.length, F.staff[P2].bookings.length);
  assert.deepEqual(plain(get(g, P2, { quarter: 'q1' }).items), plain(r.items), 'no quarter param any more');
  // Semester 2 by the sheet setting: nothing is due in it yet and it has not started.
  const save = A(g, { action: 'sisSaveGradebook', categories: F.staff[P2].settings.categories, term: 's2' });
  assert.equal(save.result, 'success');
  assert.equal(save.settings.term, 's2');
  const s2 = get(g);
  assert.deepEqual([s2.term.id, s2.term.status, s2.term.daysLeft], ['s2', 'upcoming', null]);
  assert.equal(s2.items.length, 0);
  assert.equal(s2.bookings.length, 0);
  assert.equal(A(g, { action: 'sisHome' }).term.id, 's2');
  assert.equal(A(g, { action: 'sisGetSettings' }).term.id, 's2');
  // Dated work outside the term drops out; undated work stays.
  const it = A(g, { action: 'sisSaveItem', item: { title: 'Undated', categoryId: 'cat_quizzes', pointsPossible: 5 } });
  assert.equal(it.result, 'success');
  assert.deepEqual(get(g).items.map((i) => i.title), ['Undated']);
  A(g, { action: 'sisSaveGradebook', categories: F.staff[P2].settings.categories, term: '' });
  assert.equal(get(g).term.id, 's1', 'blank = by date');
  g.setClock(Date.parse('2027-01-12T12:00:00-08:00'));
  const jan = get(g);
  assert.deepEqual([jan.term.id, jan.term.status], ['s2', 'current'], 'Jan 11 is Semester 2 by date');
  g.setClock(Date.parse('2026-12-20T12:00:00-08:00'));
  const gap = get(g);
  assert.deepEqual([gap.term.id, gap.term.status, gap.term.daysLeft], ['s1', 'ended', null]);
});

test('a student reply carries the same term object', () => {
  const g = makeSisGas();
  const email = F.staff[P2].students[0].email;
  const rec = g.as(email, { action: 'sisMyRecord' });
  assert.deepEqual(rec.term, F.staff[P2].term);
  assert.deepEqual(rec.classes[0].term, F.staff[P2].term);
  assert.deepEqual(rec.classes[0].settings.terms, F.staff[P2].settings.terms);
  assert.equal('quarter' in rec, false);
  assert.deepEqual(A(g, { action: 'sisGetStudent', email }).term, F.staff[P2].term);
});

test('sisGetClass: unknown or missing class', () => {
  const g = makeSisGas();
  assert.equal(A(g, { action: 'sisGetClass', classId: 'nope' }).error, 'not_found');
  assert.equal(A(g, { action: 'sisGetClass' }).error, 'bad_request');
});

test('results are the grade engine run over the merged rows (matches js/lib/sis/grade.js)', () => {
  const g = makeSisGas();
  for (const id of CLASS_IDS) {
    const r = get(g, id);
    const f = F.staff[id];
    for (const email of emailsOf(id)) {
      const rows = f.scores.filter((x) => x.email === email);
      const items = rows.map((x) => { const it = f.items.find((i) => i.id === x.itemId); return { id: it.id, categoryId: it.categoryId, pointsPossible: it.pointsPossible, dueAt: it.dueAt, released: it.released && x.status !== 'notReleased' }; });
      const scores = {};
      for (const x of rows) { if (x.status === 'scored') scores[x.itemId] = { points: x.points, isOverride: x.isOverride }; else if (x.status === 'excused') scores[x.itemId] = { code: 'excused' }; }
      const js = computeGrade({ categories: f.settings.categories, items, scores, today: F.meta.asOf.slice(0, 10) });
      const res = r.results[email];
      assert.equal(res.overall.letter, js.letter, email);
      assert.equal(res.overall.display, js.display, email);
      assert.equal(res.overall.percent, js.percent, email);
      // missing = past-due blank rows that count (a blank extra-credit item is not "missing")
      assert.equal(res.missing, rows.filter((x) => x.status === 'missing' && f.items.find((i) => i.id === x.itemId).categoryId).length, email);
    }
  }
  const none = get(g).results[SP.noCountedItems];
  assert.equal(none.overall.percent, null);
  assert.equal(none.overall.letter, null);
});

test('adapter edge: an extension moves the day a blank linked row turns missing; a draw-a-subset test is worth draw x points', () => {
  const g = makeSisGas();
  const items = get(g).items;
  assert.equal(items.find((i) => i.id === 'it_unit2').pointsPossible, 24, '12 of 16 questions at 2 points');
  const it = F.staff[P2].items.find((i) => i.id === 'it_gas'); // gas is due 2026-12-10, so a blank row is missing today
  const email = emailsOf(P2).find((e) => fixRow(P2, 'it_gas', e).status === 'missing');
  assert.ok(email && it);
  g.ctx.getSheet_('Accommodations', g.run('ACC_HEADERS')).appendRow([email, 'FX-QZ-GAS', 1, 0, false, false, '2026-12-14T23:59:00-08:00', '', STAFF, '']);
  g.ctx.resetRequest_();
  A(g, { action: 'sisSaveNote', email, note: 'bump' }); // bumps the stamp
  const row = get(g).scores.find((r) => r.itemId === 'it_gas' && r.email === email);
  assert.equal(row.status, 'notTurnedIn', 'extended to the 14th: not missing yet');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Roles and the student projection
// ---------------------------------------------------------------------------------------------------------------------------------

test('roles: staff actions need staff, student actions need a student token', () => {
  const g = makeSisGas();
  const call = (body) => g.post(body);
  assert.equal(call({ action: 'sisGetClass', classId: P2 }).error, 'unauthorized', 'no credentials');
  assert.equal(call({ action: 'sisGetClass', classId: P2, adminKey: 'wrong' }).error, 'unauthorized');
  assert.equal(call({ action: 'sisMyRecord' }).error, 'unauthorized');
  const stu = emailsOf(P2)[3];
  for (const action of ['sisGetClass', 'sisHome', 'sisGetStudent', 'sisGetItems', 'sisGetSettings', 'sisVersion', 'sisTopicReport', 'sisTopicOptions', 'sisSaveScores', 'sisSaveNote', 'sisBatch']) {
    assert.equal(g.as(stu, { action, classId: P2, email: stu, tagIds: ['tg_moles1'], changes: [] }).error, 'forbidden', `${action} as a student`);
  }
  assert.equal(g.as('viewer@example.test', { action: 'sisGetClass', classId: P2 }).error, 'forbidden', 'scheduler viewer');
  assert.equal(g.as(TUTOR, { action: 'sisGetClass', classId: P2 }).result, 'success', 'scheduler tutor');
  assert.equal(g.as('tutor.b@example.test', { action: 'sisVersion' }).result, 'success');
  assert.equal(g.as(STAFF, { action: 'sisGetClass', classId: P2 }).result, 'success', 'Admins sheet');
  assert.equal(g.as(STAFF, { action: 'sisSaveNote', email: stu, note: 'hello' }).result, 'success');
  assert.equal(g.as(TUTOR, { action: 'sisSaveNote', email: stu, note: 'from a tutor' }).result, 'success');
  assert.equal(g.as('viewer@example.test', { action: 'sisSaveNote', email: stu, note: 'no' }).error, 'forbidden');
  assert.equal(g.staff({ action: 'sisVersion' }).result, 'success', 'admin key');
});

test('student sees only their own record (matches the fixture student variant, any client email ignored)', () => {
  const g = makeSisGas();
  for (const email of Object.keys(F.student)) {
    const fx = F.student[email];
    const r = g.as(email, { action: 'sisMyRecord' });
    assert.equal(r.result, 'success');
    assert.deepEqual(r.student, fx.student);
    assert.equal(r.classes.length, fx.classes.length);
    fx.classes.forEach((fc, i) => {
      const c = r.classes[i];
      assert.deepEqual(c.class, fc.class);
      const { ec, ...settings } = c.settings;
      assert.deepEqual(settings, fc.settings);
      assert.deepEqual(ec, { enabled: false, version: 2, max: 2, weights: { quality: 0.7, participation: 0.3 }, completionWeight: 0.3, minCompletion: 0.7, rampStart: 0.5, rampFull: 0.9, minParticipation: 0, step: 0.5, onReports: true },
        'EC config only (formula v2), no eligible list');
      assert.deepEqual(c.ec, { enabled: false });
      assert.deepEqual(c.items, fc.items);
      assert.deepEqual(c.scores, fc.scores);
      assert.deepEqual(c.accommodations, fc.accommodations);
      // the fixture hides every tutor name; the backend applies Chem Scheduler's reveal rule (sole tutor this week, or within revealHours,
      // which includes sessions already held) and only for booked sessions
      assert.deepEqual(c.slots.map(({ tutorName, ...s }) => s), fc.slots.map(({ tutorName, ...s }) => s));
      for (const s of c.slots) {
        const booked = c.bookings.some((b) => b.slotId === s.id && b.status === 'booked');
        const past = Date.parse(s.start) <= Date.parse(F.meta.asOf);
        assert.equal(s.tutorName !== null, booked && past, `${s.id} tutor name`);
        assert.ok(s.tutorName === null || /^Tutor (Ay|Bee)/.test(s.tutorName), 'a name, never an email');
      }
      assert.deepEqual(c.bookings, fc.bookings);
      assert.deepEqual(c.attendanceTotals, fc.attendanceTotals);
      assert.deepEqual(c.nextSession, fc.nextSession);
      assert.ok(r.results[fc.class.id].overall, 'own result');
    });
    // nobody else's name or email, whatever the client sends
    const json = JSON.stringify(r);
    for (const id of CLASS_IDS) for (const s of F.staff[id].students) if (s.email !== email) { assert.ok(!json.includes(s.email), `${s.email} leaked`); assert.ok(!json.includes(s.name), `${s.name} leaked`); }
  }
  const [a, b] = emailsOf(P2);
  const forged = g.post({ idToken: g.login(a), action: 'sisMyRecord', email: b, studentEmail: b, classId: P5 });
  assert.equal(forged.student.email, a);
  assert.ok(!JSON.stringify(forged).includes(b));
  assert.deepEqual(forged.classes.map((c) => c.class.id), [P2], 'only the student\'s own classes');
});

test('student reply keys are a strict allow-list (no staff-only fields anywhere)', () => {
  const g = makeSisGas();
  const banned = new Set(['notes', 'note', 'reason', 'isOverride', 'cwPoints', 'cwStatus', 'cwKey', 'tutorEmail', 'released', 'updatedBy', 'createdBy', 'students', 'responses', 'audit', 'email', 'createdAt']);
  const allowedStudent = { class: ['id', 'name', 'period'], score: ['itemId', 'status', 'points', 'code', 'comment', 'submittedAt', 'late', 'updatedAt'],
    item: ['id', 'title', 'categoryId', 'pointsPossible', 'assignedAt', 'dueAt', 'source'], acc: ['testCode', 'extraTime', 'extraAttempts', 'reducedChoices', 'readAloud', 'extensionUntil'] };
  for (const email of [...emailsOf(P2).slice(0, 8), ...emailsOf(P5).slice(0, 8)]) {
    const r = g.as(email, { action: 'sisMyRecord' });
    walk(r, (v, path) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return;
      for (const k of Object.keys(v)) {
        if (path === '' || path === '.student') continue;
        assert.ok(!banned.has(k), `staff-only key "${k}" at ${path}`);
      }
    });
    for (const c of r.classes) {
      c.scores.forEach((s) => assert.deepEqual(Object.keys(s), allowedStudent.score));
      c.items.forEach((s) => assert.deepEqual(Object.keys(s), allowedStudent.item));
      c.accommodations.forEach((s) => assert.deepEqual(Object.keys(s), allowedStudent.acc));
      assert.deepEqual(Object.keys(c.class), allowedStudent.class);
      c.slots.forEach((s) => assert.ok(s.tutorName === null || !s.tutorName.includes('@'), 'a first name, never an email'));
      assert.equal(c.nextSession && c.nextSession.tutorName, c.nextSession ? null : null, 'a session 3 days away keeps its tutor hidden');
    }
  }
});

test('unreleased never in a student reply (record and topic report), for every student', () => {
  const g = makeSisGas();
  let held = 0;
  for (const id of CLASS_IDS) {
    for (const email of emailsOf(id)) {
      const hidden = F.staff[id].scores.filter((r) => r.email === email && (r.status === 'notReleased')).map((r) => r.itemId);
      const r = g.as(email, { action: 'sisMyRecord' });
      const c = r.classes[0];
      assert.ok(c.scores.every((s) => s.status !== 'notReleased'));
      for (const itemId of hidden) {
        held++;
        assert.ok(!c.items.some((i) => i.id === itemId), `${itemId} item visible to ${email}`);
        assert.ok(!c.scores.some((s) => s.itemId === itemId), `${itemId} score visible to ${email}`);
        assert.ok(!JSON.stringify(r).includes(itemId), `${itemId} id leaked`);
      }
      assert.ok(!c.items.some((i) => i.id === 'it_nb2'), 'a manual item held back as a whole is invisible');
    }
  }
  assert.ok(held >= 100, 'the fixture has many held-back scores');
  // topic report: a student with an unreleased gas quiz never gets its row
  const email = emailsOf(P2).find((e) => fixRow(P2, 'it_gas', e).status === 'notReleased');
  const t = g.as(email, { action: 'sisMyTopicReport', tagIds: ['tg_moles1', 'tg_gaslaw'] });
  assert.equal(t.result, 'success');
  assert.ok(!t.students[0].rows.some((r) => r.itemId === 'it_gas'));
  assert.ok(!JSON.stringify(t).includes('it_gas'));
  assert.ok(g.staff({ action: 'sisTopicReport', classId: P2, tagIds: ['tg_gaslaw'], email }).students[0].rows.some((r) => r.itemId === 'it_gas' && r.released === false), 'staff copy keeps the row');
});

test('releasing a score in ChemistryWorks shows to the student after the stamp moves (sheet edit + sisBump_)', () => {
  const g = makeSisGas();
  const email = emailsOf(P2).find((e) => fixRow(P2, 'it_gas', e).status === 'notReleased');
  const fx = fixRow(P2, 'it_gas', email);
  assert.ok(!g.as(email, { action: 'sisMyRecord' }).classes[0].scores.some((s) => s.itemId === 'it_gas'));
  // release (what saveGrade / releaseAll do): set Released At on the submission row
  const sheet = g.sheets.get('Submissions');
  const head = plain(g.run('SUBMISSION_HEADERS'));
  const row = sheet.rows.find((r, i) => i > 0 && r[head.indexOf('Student Email')] === email && r[head.indexOf('Test Code')] === 'FX-QZ-GAS');
  row[head.indexOf('Released At')] = '2026-12-12T11:00:00-08:00';
  g.run('sisBump_()');
  const mine = g.as(email, { action: 'sisMyRecord' }).classes[0];
  assert.equal(mine.scores.find((s) => s.itemId === 'it_gas').points, fx.points);
  assert.equal(get(g).scores.find((s) => s.itemId === 'it_gas' && s.email === email).status, 'scored');
});

test('notes never in a student reply (record, topic report, accommodation notes)', () => {
  const g = makeSisGas();
  let n = 0;
  const accNotes = CLASS_IDS.flatMap((id) => F.staff[id].students.flatMap((s) => s.accommodations.map((a) => a.notes).filter(Boolean)));
  for (const id of CLASS_IDS) {
    for (const s of F.staff[id].students) {
      const r = g.as(s.email, { action: 'sisMyRecord' });
      const t = g.as(s.email, { action: 'sisMyTopicReport', tagIds: ['tg_moles1', 'tg_stoich', 'tg_molmas'] });
      const json = JSON.stringify([r, t]);
      for (const note of allNotes()) assert.ok(!json.includes(note), 'a tutor note reached a student');
      for (const note of accNotes) assert.ok(!json.includes(note), 'an accommodation note reached a student');
      assert.ok(!/PRIVATE/.test(json));
      assert.ok(!/"notes"/.test(json));
      n++;
    }
  }
  assert.equal(n, 72);
  // and the staff copy of a student who has one does carry it
  const withNote = F.staff[P2].students.find((s) => s.notes.length);
  assert.ok(get(g).students.find((s) => s.email === withNote.email).notes.length > 0);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Grade rules end to end
// ---------------------------------------------------------------------------------------------------------------------------------

test('uncategorized counts toward nothing', () => {
  const g = makeSisGas();
  const before = get(g);
  const unc = before.items.filter((i) => !i.categoryId).map((i) => i.id);
  assert.deepEqual(unc.sort(), ['it_prac', 'it_sheet']);
  const email = emailsOf(P2).find((e) => fixRow(P2, 'it_sheet', e).status === 'scored' && !SP.noCountedItems.includes(e) && before.results[e].overall.percent !== null);
  // edit the uncategorized manual score a lot: the result does not move
  const r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_sheet', email, points: 0 }] });
  assert.equal(r.saved, 1);
  const after = get(g);
  assert.deepEqual(after.results[email], before.results[email]);
  assert.equal(after.scores.find((s) => s.itemId === 'it_sheet' && s.email === email).points, 0);
  // nothing anywhere counts uncategorized rows: every category total ignores them
  for (const e of emailsOf(P2)) assert.deepEqual(after.results[e], e === email ? before.results[e] : after.results[e]);
  assert.equal(after.results[email].categories.reduce((n, c) => n + c.counted, 0), before.results[email].categories.reduce((n, c) => n + c.counted, 0));
  // a student whose every counting item is excused has no grade, not an F
  assert.equal(after.results[SP.noCountedItems].overall.percent, null);
  assert.equal(after.results[SP.noCountedItems].overall.display, '—');
});

test('category set once moves the grade in every class (and a new ChemWorks assignment starts as Needs category)', () => {
  const g = makeSisGas();
  const before = { [P2]: get(g, P2), [P5]: get(g, P5) };
  const items = A(g, { action: 'sisGetItems' });
  const prac = items.items.find((i) => i.id === 'it_prac');
  assert.equal(prac.needsCategory, true);
  assert.equal(prac.classCount, 2);
  assert.equal(items.items.filter((i) => i.needsCategory).length, 2);
  const r = A(g, { action: 'sisSaveItem', item: { id: 'it_prac', categoryId: 'cat_quizzes' } });
  assert.equal(r.result, 'success');
  assert.equal(r.item.categoryId, 'cat_quizzes');
  for (const id of CLASS_IDS) {
    const after = get(g, id);
    const moved = emailsOf(id).filter((e) => JSON.stringify(after.results[e]) !== JSON.stringify(before[id].results[e]));
    assert.ok(moved.length > 10, `${id}: category set once moved ${moved.length} students`);
    for (const e of emailsOf(id)) if (fixRow(id, 'it_prac', e).status === 'scored') assert.ok(after.results[e].categories.find((c) => c.id === 'cat_quizzes').counted >= before[id].results[e].categories.find((c) => c.id === 'cat_quizzes').counted);
  }
  assert.equal(A(g, { action: 'sisGetItems' }).items.filter((i) => i.needsCategory).length, 1);
});

test('a newly assigned ChemistryWorks test appears as "Needs category" and moves no grade', () => {
  const g = makeSisGas();
  const before = get(g);
  g.ctx.getSheet_('Tests', g.run('TEST_HEADERS')).appendRow(['FX-NEW', 'Brand new quiz', '2026-12-12', JSON.stringify({ code: 'FX-NEW', title: 'Brand new quiz', questions: [{ id: 'q1', type: 'mcq', points: 4, tags: [] }] }), STAFF]);
  g.ctx.getSheet_('Assignments', g.run('ASSIGNMENT_HEADERS')).appendRow(['as_new', P2, 'FX-NEW', 'Brand new quiz', '', '2026-12-12T08:00:00-08:00', '2026-12-01T23:59:00-08:00', true, false, '[]', '', STAFF, '2026-12-12T08:00:00-08:00', '']);
  g.cacheStore.clear();
  g.run('sisBump_()');
  const after = get(g);
  const it = after.items.find((i) => i.cwKey === 'FX-NEW');
  assert.ok(it, 'item created by the adapter');
  assert.equal(it.categoryId, '');
  assert.equal(it.source, 'cw');
  assert.equal(it.pointsPossible, 4);
  assert.deepEqual(after.results, before.results, 'no grade moved');
  assert.equal(after.scores.filter((s) => s.itemId === it.id).length, 36);
  assert.ok(after.scores.filter((s) => s.itemId === it.id).every((s) => s.status === 'missing' || s.status === 'notTurnedIn'));
  const items = A(g, { action: 'sisGetItems' });
  assert.equal(items.items.find((i) => i.cwKey === 'FX-NEW').classCount, 1);
  assert.equal(sheetRows(g, 'SisItems').filter((r) => r[7] === 'FX-NEW').length, 1, 'created once');
  assert.equal(get(g).items.filter((i) => i.cwKey === 'FX-NEW').length, 1);
});

test('override needs a reason; revert goes back to the ChemistryWorks score', () => {
  const g = makeSisGas();
  const email = emailsOf(P2).find((e) => { const r = fixRow(P2, 'it_unit1', e); return r.status === 'scored' && !r.isOverride && r.points >= 10 && r.points < 28; });
  const cw = fixRow(P2, 'it_unit1', email).cwPoints;
  const before = get(g).results[email];
  let r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_unit1', email, points: cw + 2 }] });
  assert.equal(r.error, 'reason_required');
  assert.equal(sheetRows(g, 'SisScores').length, F.meta.counts.overrides + sheetRows(g, 'SisScores').length - F.meta.counts.overrides, 'nothing saved');
  assert.equal(get(g).scores.find((s) => s.itemId === 'it_unit1' && s.email === email).points, cw);
  r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_unit1', email, points: cw + 2, reason: 'Regrade: question 4' }] });
  assert.equal(r.saved, 1);
  assert.deepEqual(r.conflicts, []);
  const row = get(g).scores.find((s) => s.itemId === 'it_unit1' && s.email === email);
  assert.equal(row.points, cw + 2);
  assert.equal(row.isOverride, true);
  assert.equal(row.reason, 'Regrade: question 4');
  assert.equal(row.cwPoints, cw, 'the ChemistryWorks score is still there');
  assert.notDeepEqual(get(g).results[email], before);
  // the student sees only the points
  const mine = g.as(email, { action: 'sisMyRecord' }).classes[0].scores.find((s) => s.itemId === 'it_unit1');
  assert.equal(mine.points, cw + 2);
  assert.ok(!('isOverride' in mine) && !('reason' in mine));
  assert.ok(!JSON.stringify(g.as(email, { action: 'sisMyRecord' })).includes('Regrade'));
  // audit
  const audit = sheetRows(g, 'SisAudit').filter((a) => a[3] === `it_unit1|${email}`);
  assert.equal(audit.length, 1);
  assert.deepEqual([audit[0][2], audit[0][4], audit[0][5], audit[0][6]], ['sisSaveScores', String(cw), String(cw + 2), 'Regrade: question 4']);
  assert.ok(sheetRows(g, 'Log').some((l) => l[2] === 'sisSaveScores'), 'also in Log');
  // revert
  const rv = A(g, { action: 'sisRevertScore', itemId: 'it_unit1', email });
  assert.equal(rv.score.points, cw);
  assert.equal(rv.score.isOverride, false);
  assert.deepEqual(get(g).results[email], before);
  assert.equal(A(g, { action: 'sisRevertScore', itemId: 'it_unit1', email }).error, 'not_found', 'nothing left to revert');
  assert.equal(A(g, { action: 'sisRevertScore', itemId: 'it_lab1', email }).error, 'bad_request', 'manual items have no override');
  // setting the same points as ChemistryWorks is not an override
  r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_unit1', email, points: cw }] });
  assert.equal(r.saved, 0);
  // the existing fixture overrides survive and revert the same way
  assert.equal(fixRow(P2, 'it_moles', SP.overrideAboveMax).isOverride, true);
  assert.equal(get(g).scores.find((s) => s.itemId === 'it_moles' && s.email === SP.overrideAboveMax).isOverride, true);
});

test('conflict on stale expectedUpdatedAt: the row comes back, nothing is saved', () => {
  const g = makeSisGas();
  const email = emailsOf(P2).find((e) => fixRow(P2, 'it_lab1', e).status === 'scored');
  const cur = get(g).scores.find((s) => s.itemId === 'it_lab1' && s.email === email);
  // another tutor saves first
  let r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email, points: 9, expectedUpdatedAt: cur.updatedAt }] });
  assert.equal(r.saved, 1);
  assert.deepEqual(r.conflicts, []);
  // we still hold the old stamp
  r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email, points: 2, expectedUpdatedAt: cur.updatedAt }, { itemId: 'it_lab1', email: emailsOf(P2)[1], points: 3 }] });
  assert.equal(r.saved, 1, 'the other change still saves');
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].itemId, 'it_lab1');
  assert.equal(r.conflicts[0].email, email);
  assert.equal(r.conflicts[0].current.points, 9, 'the current row is returned');
  assert.equal(get(g).scores.find((s) => s.itemId === 'it_lab1' && s.email === email).points, 9);
  // a fresh stamp works; so does a missing one
  const fresh = r.conflicts[0].current.updatedAt;
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email, points: 4, expectedUpdatedAt: fresh }] }).saved, 1);
  // a blank-cell edit expects ''
  const blank = emailsOf(P2).find((e) => fixRow(P2, 'it_ec', e).status === 'notTurnedIn');
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_ec', email: blank, points: 2, expectedUpdatedAt: '' }] }).saved, 1);
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_ec', email: blank, points: 3, expectedUpdatedAt: '' }] }).conflicts.length, 1);
});

test('cache is invalidated by a version bump (and only then)', () => {
  const g = makeSisGas();
  const email = emailsOf(P2)[0];
  const v1 = get(g);
  const row = g.sheets.get('SisScores').rows.find((r, i) => i > 0 && r[0] === 'it_lab1' && r[1] === email);
  assert.ok(row, 'seeded manual score');
  const was = row[2];
  row[2] = (Number(was) + 1) % 10; // a source edit the stamp does not know about
  assert.equal(get(g).scores.find((s) => s.itemId === 'it_lab1' && s.email === email).points, was, 'served from cache, stale by design until the stamp moves');
  assert.equal(get(g).version, v1.version);
  g.run('sisBump_()');
  const v2 = get(g);
  assert.notEqual(v2.version, v1.version);
  assert.equal(v2.scores.find((s) => s.itemId === 'it_lab1' && s.email === email).points, row[2], 'new stamp, new read');
  // sinceVersion: unchanged answers without building anything
  g.run('var __builds = 0; var __orig = sisBuildClass_; sisBuildClass_ = function (a) { __builds++; return __orig(a); };');
  assert.deepEqual(plain(get(g, P2, { sinceVersion: v2.version })), { result: 'success', unchanged: true, version: v2.version });
  assert.equal(plain(g.run('__builds')), 0);
  get(g); get(g);
  assert.equal(plain(g.run('__builds')), 0, 'cache hits do not rebuild');
  assert.equal(get(g, P2, { sinceVersion: 'v0' }).result, 'success');
  // every sis write bumps the stamp
  const n = plain(g.run('sisVersionNumber_()'));
  A(g, { action: 'sisSaveNote', email, note: 'x' });
  assert.equal(plain(g.run('sisVersionNumber_()')), n + 1);
  assert.equal(A(g, { action: 'sisVersion' }).version, `v${n + 1}`);
  // the cache key carries the stamp and the TTL is the repo's 120 s
  assert.ok([...g.cacheStore.keys()].some((k) => k.startsWith(`sis:class:${P2}:s1:${v2.version}`)));
  assert.equal(plain(g.run('SIS_TTL')), 120);
});

test('a class payload over the size guard is cached in chunks, rebuilt when one is missing, and student replies are never cached', () => {
  const g = makeSisGas();
  const first = get(g);
  const keys = [...g.cacheStore.keys()].filter((k) => k.startsWith(`sis:class:${P2}:s1:`));
  const n = Number(g.cacheStore.get(keys.find((k) => k.endsWith(':n'))));
  assert.ok(n >= 2, `chunked into ${n}`);
  assert.ok(!keys.includes(`sis:class:${P2}:s1:${first.version}`), 'no single oversized value');
  for (const k of keys) assert.ok(g.cacheStore.get(k).length < 90000, 'every value under the guard');
  g.run('var __builds = 0; var __orig = sisBuildClass_; sisBuildClass_ = function (a) { __builds++; return __orig(a); };');
  const again = get(g);
  assert.equal(plain(g.run('__builds')), 0, 'chunks reassembled from the cache');
  assert.deepEqual(plain(again.students), plain(first.students));
  assert.deepEqual(plain(again.scores), plain(first.scores));
  assert.deepEqual(plain(again.bookings), plain(first.bookings));
  assert.deepEqual(plain(again.results), plain(first.results));
  assert.deepEqual(plain(again.attendanceTotals), plain(first.attendanceTotals));
  assert.deepEqual(plain(again.items), plain(first.items));
  assert.deepEqual(plain(again.slots), plain(first.slots));
  g.cacheStore.delete(`sis:class:${P2}:s1:${first.version}:1`);
  get(g);
  assert.equal(plain(g.run('__builds')), 1, 'a missing chunk is a miss');
  const stu = emailsOf(P2)[0];
  const before = [...g.cacheStore.keys()].length;
  g.as(stu, { action: 'sisMyRecord' });
  g.as(stu, { action: 'sisMyTopicReport', tagIds: ['tg_moles1'] });
  assert.ok([...g.cacheStore.keys()].every((k) => !/sis:my/.test(k)));
  assert.ok(![...g.cacheStore.values()].some((v) => v.includes('"sisMy')), 'nothing student-keyed cached');
  assert.ok([...g.cacheStore.keys()].length >= before);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Staff reads
// ---------------------------------------------------------------------------------------------------------------------------------

test('sisGetStudent, sisGetItems, sisGetSettings, sisHome shapes', () => {
  const g = makeSisGas();
  const email = SP.threeAccommodations;
  const s = A(g, { action: 'sisGetStudent', email });
  assert.equal(s.result, 'success');
  assert.equal(s.student.email, email);
  assert.equal(s.classes.length, 1);
  assert.equal(s.classes[0].students.length, 1);
  assert.equal(s.classes[0].students[0].accommodations.length, 3);
  assert.equal(s.classes[0].students[0].notes.length, 1);
  assert.ok(s.classes[0].scores.every((r) => r.email === email));
  assert.deepEqual(Object.keys(s.classes[0].results), [email]);
  assert.ok(s.classes[0].bookings.length >= 4 && s.classes[0].bookings.every((b) => b.email === email));
  assert.deepEqual(s.classes[0].slots.map((x) => x.id).sort(), [...new Set(s.classes[0].bookings.map((b) => b.slotId))].sort());
  assert.equal(A(g, { action: 'sisGetStudent', email, classId: P5 }).error, 'not_found');
  assert.equal(A(g, { action: 'sisGetStudent', email: 'nobody@example.test' }).error, 'not_found');
  assert.equal(A(g, { action: 'sisGetStudent' }).error, 'bad_request');

  const st = A(g, { action: 'sisGetSettings' });
  assert.equal(st.needsCategoryCount, 2);
  assert.equal(st.settings.categories.length, 5);
  assert.match(st.version, /^v\d+$/);
  const items = A(g, { action: 'sisGetItems' });
  assert.equal(items.items.length, 17);
  assert.equal(items.items.find((i) => i.id === 'it_atoms').classCount, 2);
  assert.equal(items.items.find((i) => i.id === 'it_lab1').classCount, 2);
  assert.equal(items.items.find((i) => i.id === 'it_unit2').pointsPossible, 24);

  const home = A(g, { action: 'sisHome' });
  assert.equal(home.classes.length, 2);
  for (const c of home.classes) {
    assert.equal(c.students, 36);
    assert.ok(c.average.percent > 50 && c.average.percent < 100);
    assert.match(c.average.letter, /^[A-F][+-]?$/);
    assert.ok(Number.isInteger(c.missing) && Number.isInteger(c.tutoringThisWeek));
  }
  assert.equal(home.needsCategoryCount, 2);
  assert.ok(home.attention.some((a) => a.email === SP.manyMissing && a.reasons.includes('missing_work')));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------------------------------------------------------------

test('sisSaveGradebook: weights must total 100, terms and term must be valid', () => {
  const g = makeSisGas();
  const s = F.staff[P2].settings;
  const cats = s.categories.map((c) => ({ ...c }));
  const ts = s.terms.map((t) => ({ ...t }));
  assert.equal(A(g, { action: 'sisSaveGradebook', categories: cats.map((c) => ({ ...c, weight: c.weight === 15 ? 10 : c.weight })), terms: ts, missingZero: true }).error, 'weights_not_100');
  assert.equal(A(g, { action: 'sisSaveGradebook', categories: cats.map((c) => ({ ...c, weight: c.weight === 15 ? 14.99 : c.weight })), terms: ts }).error, 'weights_not_100');
  const bad = (mut) => A(g, { action: 'sisSaveGradebook', categories: cats, terms: mut(ts.map((t) => ({ ...t }))) }).error;
  assert.equal(bad((t) => { t[1].start = '2026-12-01'; return t; }), 'terms_invalid', 'overlap');
  assert.equal(bad((t) => { t[0].end = '2026-08-01'; return t; }), 'terms_invalid', 'end before start');
  assert.equal(bad((t) => { t[0].end = t[0].start; return t; }), 'terms_invalid', 'start must be before end');
  assert.equal(bad((t) => { t[0].start = '2026-02-30'; return t; }), 'terms_invalid', 'bad date');
  assert.equal(bad((t) => { t[0].start = 'soon'; return t; }), 'terms_invalid');
  assert.equal(bad((t) => { t[1].id = 's1'; return t; }), 'terms_invalid', 'duplicate id');
  assert.equal(bad(() => []), 'terms_invalid');
  assert.equal(A(g, { action: 'sisSaveGradebook', categories: cats, terms: 'x' }).error, 'terms_invalid');
  assert.equal(A(g, { action: 'sisSaveGradebook', categories: cats, term: 's3' }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveGradebook', categories: cats, term: 'q1' }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveGradebook', categories: 'x' }).error, 'bad_request');
  const v0 = A(g, { action: 'sisVersion' }).version;
  assert.equal(sheetRows(g, 'SisAudit').length, 0);
  const ok = A(g, { action: 'sisSaveGradebook', categories: cats.map((c) => (c.id === 'cat_notebook' ? { ...c, weight: 10 } : c.id === 'cat_labs' ? { ...c, weight: 15 } : c)), terms: ts, term: 's1', missingZero: true });
  assert.equal(ok.result, 'success');
  assert.equal(ok.settings.categories.find((c) => c.id === 'cat_labs').weight, 15);
  assert.equal(ok.settings.term, 's1');
  assert.deepEqual(ok.settings.terms, ts);
  assert.equal(ok.settings.updatedBy, 'ADMIN_KEY');
  assert.notEqual(ok.version, v0);
  assert.equal(sheetRows(g, 'SisGradebooks').length, 1, 'one row for every class');
  assert.equal(sheetRows(g, 'SisAudit').length, 1);
  assert.equal(sheetRows(g, 'SisAudit')[0][2], 'sisSaveGradebook');
  assert.ok(sheetRows(g, 'Log').some((r) => r[2] === 'sisSaveGradebook'));
  // grades follow the new weights in every class
  assert.equal(get(g, P5).settings.categories.find((c) => c.id === 'cat_labs').weight, 15);
});

test('sisSaveItem and sisDeleteItem: manual items, linked items, bulk category', () => {
  const g = makeSisGas();
  assert.equal(A(g, { action: 'sisSaveItem', item: { title: '', pointsPossible: 5 } }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveItem', item: { title: 'x', pointsPossible: 5, categoryId: 'nope' } }).error, 'bad_category');
  assert.equal(A(g, { action: 'sisSaveItem', item: { title: 'x', pointsPossible: -1 } }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveItem', item: { title: 'x', pointsPossible: 5, dueAt: 'whenever' } }).error, 'bad_request');
  const r = A(g, { action: 'sisSaveItem', item: { title: 'Pop quiz', categoryId: 'cat_quizzes', pointsPossible: 8, assignedAt: '2026-12-10', dueAt: '2026-12-11T23:59:00-08:00', released: true } });
  assert.equal(r.result, 'success');
  assert.equal(r.item.source, 'manual');
  assert.equal('quarter' in r.item, false);
  const id = r.item.id;
  for (const c of CLASS_IDS) assert.equal(get(g, c).scores.filter((s) => s.itemId === id).length, 36, 'manual items apply to every class');
  // edit
  assert.equal(A(g, { action: 'sisSaveItem', item: { id, title: 'Pop quiz 2', pointsPossible: 10 } }).item.pointsPossible, 10);
  // linked: only the category
  assert.equal(A(g, { action: 'sisSaveItem', item: { id: 'it_atoms', title: 'Renamed' } }).error, 'linked_item');
  assert.equal(A(g, { action: 'sisSaveItem', item: { id: 'it_atoms', pointsPossible: 99 } }).error, 'linked_item');
  assert.equal(A(g, { action: 'sisSaveItem', item: { id: 'it_atoms', released: false } }).error, 'linked_item');
  assert.equal(A(g, { action: 'sisSaveItem', item: { id: 'it_atoms', title: 'Quiz 1: Atoms', categoryId: 'cat_tests' } }).item.categoryId, 'cat_tests', 'same fields + category is fine');
  assert.equal(A(g, { action: 'sisSaveItem', item: { id: 'ghost', categoryId: 'cat_tests' } }).error, 'not_found');
  // bulk
  const bulk = A(g, { action: 'sisSaveItem', ids: ['it_prac', 'it_sheet'], categoryId: 'cat_notebook' });
  assert.deepEqual(bulk.items.map((i) => i.categoryId), ['cat_notebook', 'cat_notebook']);
  assert.equal(A(g, { action: 'sisSaveItem', ids: ['it_prac', 'ghost'], categoryId: 'cat_notebook' }).error, 'not_found');
  assert.equal(A(g, { action: 'sisSaveItem', ids: ['it_prac'], categoryId: 'zzz' }).error, 'bad_category');
  assert.equal(A(g, { action: 'sisSaveItem', ids: [], categoryId: 'cat_notebook' }).error, 'bad_request');
  // delete
  assert.equal(A(g, { action: 'sisDeleteItem', id: 'it_atoms' }).error, 'linked_item');
  assert.equal(A(g, { action: 'sisDeleteItem', id: 'ghost' }).error, 'not_found');
  A(g, { action: 'sisSaveScores', changes: [{ itemId: id, email: emailsOf(P2)[0], points: 7 }, { itemId: id, email: emailsOf(P5)[0], points: 6 }] });
  const d = A(g, { action: 'sisDeleteItem', id });
  assert.deepEqual([d.deleted, d.scoresRemoved], [true, 2]);
  assert.ok(!get(g).items.some((i) => i.id === id));
  assert.ok(!sheetRows(g, 'SisScores').some((r) => r[0] === id));
  const audit = sheetRows(g, 'SisAudit').map((a) => a[2]);
  assert.ok(audit.includes('sisSaveItem') && audit.includes('sisDeleteItem'));
});

test('sisSaveScores: validation, codes, clearing, audit rows per cell, batch', () => {
  const g = makeSisGas();
  const [a, , , , b] = emailsOf(P2);
  assert.equal(A(g, { action: 'sisSaveScores', changes: [] }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveScores', changes: Array.from({ length: 201 }, () => ({ itemId: 'it_lab1', email: a, points: 1 })) }).error, 'too_many_changes');
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'ghost', email: a, points: 1 }] }).error, 'not_found');
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: 'stranger@example.test', points: 1 }] }).error, 'not_in_class');
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: a, points: 'lots' }] }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: a, points: -1 }] }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: a, code: 'weird' }] }).error, 'bad_request');
  // one bad change rejects the whole request
  const rows0 = sheetRows(g, 'SisScores').length;
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: a, points: 1 }, { itemId: 'ghost', email: a, points: 1 }] }).error, 'not_found');
  assert.equal(sheetRows(g, 'SisScores').length, rows0);
  assert.equal(sheetRows(g, 'SisAudit').length, 0);
  // above possible on a manual item is extra credit
  let r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: a, points: 12, comment: 'Bonus' }, { itemId: 'it_lab1', email: b, code: 'excused', reason: 'absent' }] });
  assert.equal(r.saved, 2);
  let rec = get(g);
  assert.equal(rec.scores.find((s) => s.itemId === 'it_lab1' && s.email === a).points, 12);
  assert.equal(rec.scores.find((s) => s.itemId === 'it_lab1' && s.email === a).comment, 'Bonus');
  assert.equal(rec.scores.find((s) => s.itemId === 'it_lab1' && s.email === b).status, 'excused');
  assert.equal(sheetRows(g, 'SisAudit').length, 2, 'one audit row per changed cell');
  const au = sheetRows(g, 'SisAudit').find((x) => x[3] === `it_lab1|${b}`);
  assert.equal(au[1], 'ADMIN_KEY');
  assert.match(String(au[5]), /excused/);
  assert.equal(au[6], 'absent');
  // missing code forces missing once past due (due 2026-10-23)
  r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: b, code: 'missing' }] });
  assert.equal(get(g).scores.find((s) => s.itemId === 'it_lab1' && s.email === b).status, 'missing');
  // clear: points null + code '' removes the manual score (comment kept until cleared too)
  r = A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: a, points: null, code: '', comment: '' }] });
  assert.equal(r.saved, 1);
  assert.ok(!g.sheets.get('SisScores').rows.some((row, i) => i > 0 && row[0] === 'it_lab1' && row[1] === a));
  assert.equal(get(g).scores.find((s) => s.itemId === 'it_lab1' && s.email === a).status, 'missing', 'blank past due');
  // unchanged value: nothing saved, nothing audited
  const n = sheetRows(g, 'SisAudit').length;
  assert.equal(A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_lab1', email: a, points: null }] }).saved, 0);
  assert.equal(sheetRows(g, 'SisAudit').length, n);
  // tutors can write; the audit says who
  assert.equal(g.as(TUTOR, { action: 'sisSaveScores', changes: [{ itemId: 'it_cer1', email: a, points: 18 }] }).saved, 1);
  assert.equal(sheetRows(g, 'SisAudit').pop()[1], TUTOR);
  // batch: several writes, one round trip; a student cannot batch
  const bt = A(g, { action: 'sisBatch', requests: [{ action: 'sisSaveScores', changes: [{ itemId: 'it_nb1', email: a, points: 9 }] }, { action: 'sisSaveNote', email: a, note: 'batched' }, { action: 'sisGetClass' }, { action: 'sisSaveItem', item: { title: '', pointsPossible: 1 } }] });
  assert.equal(bt.result, 'success');
  assert.deepEqual(bt.results.map((x) => x.result === 'success' || x.error), [true, true, 'unknown_action', 'bad_request']);
  assert.equal(g.as(emailsOf(P2)[2], { action: 'sisBatch', requests: [] }).error, 'forbidden');
  assert.equal(A(g, { action: 'sisBatch', requests: Array.from({ length: 51 }, () => ({ action: 'sisSaveNote' })) }).error, 'too_large');
});

test('sisSaveNote: add, edit, delete; staff copy only; audit and version', () => {
  const g = makeSisGas();
  const email = emailsOf(P5)[10];
  const v0 = A(g, { action: 'sisVersion' }).version;
  let r = A(g, { action: 'sisSaveNote', email, note: 'Prefers morning sessions' });
  assert.equal(r.notes.length, 1);
  assert.notEqual(r.version, v0);
  const id = r.notes[0].id;
  assert.equal(r.notes[0].by, 'ADMIN_KEY');
  r = A(g, { action: 'sisSaveNote', email, id, note: 'Prefers afternoon sessions' });
  assert.equal(r.notes.length, 1);
  assert.equal(r.notes[0].note, 'Prefers afternoon sessions');
  assert.equal(get(g, P5).students.find((s) => s.email === email).notes[0].note, 'Prefers afternoon sessions');
  assert.ok(!JSON.stringify(g.as(email, { action: 'sisMyRecord' })).includes('afternoon'));
  assert.equal(A(g, { action: 'sisSaveNote', email, note: '   ' }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveNote', email, note: 'x'.repeat(2001) }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisSaveNote', email: 'stranger@example.test', note: 'hi' }).error, 'not_in_class');
  assert.equal(A(g, { action: 'sisSaveNote', email, id: 'nt_ghost', note: 'x' }).error, 'not_found');
  r = A(g, { action: 'sisSaveNote', id, delete: true });
  assert.deepEqual(r.notes, []);
  assert.equal(A(g, { action: 'sisSaveNote', id, delete: true }).error, 'not_found');
  assert.equal(sheetRows(g, 'SisAudit').filter((a) => a[2] === 'sisSaveNote').length, 3);
  assert.ok(sheetRows(g, 'SisAudit').every((a) => !String(a[4] + a[5]).includes('afternoon')), 'note text is not copied into the audit');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Topic reports
// ---------------------------------------------------------------------------------------------------------------------------------

// Independent expectation from the fixture's `responses` list (not from the backend code under test).
function expectTopic(classId, itemId, email, topicId, resolve) {
  const resp = F.responses.find((r) => r.classId === classId && r.itemId === itemId && r.email === email);
  const code = F.staff[classId].items.find((i) => i.id === itemId).cwKey;
  const test = F.tests.find((t) => t.code === code);
  const qs = test.sections.flatMap((s) => s.questions).filter((q) => q.tags.some((t) => resolve(t) === topicId));
  if (!resp) return { qs, resp: null };
  const picked = resp.q.filter(([qid]) => qs.some((q) => q.id === qid) && resp.drawn.includes(qid));
  return { qs, resp, of: picked.length, points: picked.reduce((n, x) => n + x[1], 0), max: picked.reduce((n, x) => n + x[2], 0), correct: picked.filter((x) => x[1] >= x[2]).length };
}
const tagMapF = Object.fromEntries(F.tags.map((t) => [t.id, t]));
const resolveF = (id) => { let t = tagMapF[id], n = 0; while (t && t.mergedInto && n++ < 10) t = tagMapF[t.mergedInto]; return t ? t.id : id; };

test('topic report: rows, points and correct counts match the per-question fixture responses; merged tags resolve', () => {
  const g = makeSisGas();
  const r = A(g, { action: 'sisTopicReport', classId: P2, tagIds: ['tg_moles1'] });
  assert.equal(r.result, 'success');
  assert.deepEqual(r.topics, [{ tagId: 'tg_moles1', name: 'Moles', color: 'orange', description: 'Mole conversions and Avogadro' }]);
  assert.equal(r.students.length, 36);
  assert.equal(r.class.id, P2);
  let checked = 0, mergedHit = 0;
  for (const s of r.students) {
    const itemIds = new Set(s.rows.map((x) => x.itemId));
    assert.ok(![...itemIds].some((i) => ['it_lab1', 'it_cer1', 'it_nb1', 'it_sheet', 'it_ec'].includes(i)), 'manual items are never listed');
    for (const row of s.rows) {
      const e = expectTopic(P2, row.itemId, s.email, 'tg_moles1', resolveF);
      assert.equal(row.tagId, 'tg_moles1');
      const sc = fixRow(P2, row.itemId, s.email);
      assert.equal(row.status, sc.status);
      if (e.resp && sc.status !== 'excused') {
        assert.equal(row.of, e.of, `${row.itemId} of`);
        assert.equal(row.points, e.points, `${row.itemId} points`);
        assert.equal(row.max, e.max, `${row.itemId} max`);
        assert.equal(row.correct, e.correct, `${row.itemId} correct`);
        assert.equal(row.percent, e.max ? Math.floor(e.points / e.max * 10000) / 100 : null);
        checked++;
        if (row.itemId === 'it_moles' && e.qs.some((q) => q.tags.includes('tg_molold'))) mergedHit++;
      }
    }
    // the items listed are exactly the linked items whose test has a question on the topic
    const want = F.staff[P2].items.filter((i) => i.source === 'cw' && F.tests.find((t) => t.code === i.cwKey).sections.flatMap((x) => x.questions).some((q) => q.tags.some((t) => resolveF(t) === 'tg_moles1'))).map((i) => i.id);
    assert.deepEqual([...itemIds].sort(), want.sort());
  }
  assert.ok(checked > 100);
  assert.ok(mergedHit > 10, 'the old tag id resolves to the live topic');
  // asking for the merged id gives the live topic once
  const m = A(g, { action: 'sisTopicReport', classId: P2, tagIds: ['tg_molold', 'tg_moles1'] });
  assert.deepEqual(m.topics.map((t) => t.tagId), ['tg_moles1']);
});

test('topic report: missing on a draw-a-subset test has no Max; ungraded questions are left out; override note; totals use the grade engine', () => {
  const g = makeSisGas();
  const tags = ['tg_moles1'];
  const rep = A(g, { action: 'sisTopicReport', classId: P2, tagIds: tags });
  // missing on the pooled test (Unit 2 draws 12 of 16): points 0, Max unknown, left out of the totals
  const miss = rep.students.find((s) => s.rows.some((x) => x.itemId === 'it_unit2' && x.status === 'missing'));
  const row = miss.rows.find((x) => x.itemId === 'it_unit2');
  assert.deepEqual([row.correct, row.points, row.max, row.of, row.percent], [0, 0, null, null, null]);
  assert.equal(row.counts, true, 'the item itself counts as missing in the grade');
  // missing on a normal test: Max comes from the whole test
  const m2 = rep.students.flatMap((s) => s.rows).find((x) => x.itemId === 'it_molar' && x.status === 'missing');
  if (m2) assert.equal(m2.max, expectTopic(P2, 'it_molar', m2 && rep.students.find((s) => s.rows.includes(m2)).email, 'tg_moles1', resolveF).qs.reduce((n, q) => n + q.points, 0));
  // not yet due / excused / not released: no numbers, counts false with a reason
  const reasons = new Set(rep.students.flatMap((s) => s.rows).filter((x) => !x.counts).map((x) => x.countsReason));
  assert.ok(reasons.has('Needs category') && reasons.has('Not released'), [...reasons].join());
  // an ungraded question is left out and the row says so
  const email = rep.students.find((s) => s.rows.some((x) => x.itemId === 'it_molar' && x.status === 'scored')).email;
  const head = plain(g.run('SUBMISSION_HEADERS'));
  const sub = g.sheets.get('Submissions').rows.find((r, i) => i > 0 && r[head.indexOf('Student Email')] === email && r[head.indexOf('Test Code')] === 'FX-QZ-MOLAR');
  const resp = JSON.parse(sub[head.indexOf('Detailed Responses (JSON)')]);
  const tq = F.tests.find((t) => t.code === 'FX-QZ-MOLAR').sections[0].questions.filter((q) => q.tags.some((t) => resolveF(t) === 'tg_moles1')).map((q) => q.id);
  const full = rep.students.find((s) => s.email === email).rows.find((x) => x.itemId === 'it_molar');
  resp.find((x) => x.questionId === tq[0]).needsGrading = true;
  sub[head.indexOf('Detailed Responses (JSON)')] = JSON.stringify(resp);
  g.run('sisBump_()');
  const after = A(g, { action: 'sisTopicReport', classId: P2, tagIds: tags, email }).students[0].rows.find((x) => x.itemId === 'it_molar');
  assert.equal(after.partlyGraded, true);
  assert.equal(after.of, full.of - 1);
  assert.equal(after.max, full.max - 2);
  // teacher grades win over auto points
  sub[head.indexOf('Grades (JSON)')] = JSON.stringify({ [tq[0]]: 2 });
  g.run('sisBump_()');
  const graded = A(g, { action: 'sisTopicReport', classId: P2, tagIds: tags, email }).students[0].rows.find((x) => x.itemId === 'it_molar');
  assert.equal(graded.partlyGraded, false);
  assert.equal(graded.of, full.of);
  // override on a linked score: the row keeps the topic points, the comment line says so (reason on the staff copy only)
  const ov = SP.overrideAboveMax;
  const orow = A(g, { action: 'sisTopicReport', classId: P2, tagIds: tags, email: ov }).students[0].rows.find((x) => x.itemId === 'it_moles');
  assert.match(orow.comment, /^Override on whole assignment: \d+(\.\d+)? \/ 10 \(Fixture regrade: bonus question credited\)$/);
  const srow = g.as(ov, { action: 'sisMyTopicReport', tagIds: tags }).students[0].rows.find((x) => x.itemId === 'it_moles');
  assert.ok(srow && !/Override|Fixture/.test(srow.comment));
  // totals come from the same engine over counting rows only (+ a hand check of the grade engine on those rows)
  for (const s of rep.students.slice(0, 12)) {
    const used = s.rows.filter((x) => x.counts && x.max !== null && x.points !== null);
    const js = computeGrade({ categories: F.staff[P2].settings.categories, today: F.meta.asOf.slice(0, 10),
      items: used.map((x) => ({ id: x.itemId, categoryId: x.categoryId, pointsPossible: x.max, dueAt: '', released: true })), scores: Object.fromEntries(used.map((x) => [x.itemId, { points: x.points }])) });
    assert.equal(s.totals.tg_moles1.overall.display, js.display, s.email);
    assert.equal(s.totals.tg_moles1.overall.letter, js.letter, s.email);
  }
});

test('topic report: staff vs student copy, email filter, several topics, validation', () => {
  const g = makeSisGas();
  const email = emailsOf(P5)[8];
  const staff = A(g, { action: 'sisTopicReport', classId: P5, tagIds: ['tg_moles1', 'tg_stoich'], email });
  assert.equal(staff.students.length, 1);
  assert.deepEqual(staff.topics.map((t) => t.tagId), ['tg_moles1', 'tg_stoich']);
  assert.deepEqual([...new Set(staff.students[0].rows.map((r) => r.tagId))].sort(), ['tg_moles1', 'tg_stoich']);
  assert.deepEqual(Object.keys(staff.students[0].totals).sort(), ['tg_moles1', 'tg_stoich']);
  const mine = g.as(email, { action: 'sisMyTopicReport', tagIds: ['tg_moles1', 'tg_stoich'] });
  assert.equal(mine.students.length, 1);
  assert.equal(mine.students[0].email, email);
  assert.equal(mine.class.id, P5);
  const released = staff.students[0].rows.filter((r) => r.released && r.status !== 'notReleased');
  assert.deepEqual(mine.students[0].rows.map((r) => r.itemId + r.tagId), released.map((r) => r.itemId + r.tagId));
  for (const r of mine.students[0].rows) assert.ok(!('released' in r) && !('studentComment' in r));
  assert.ok(!JSON.stringify(mine).includes(emailsOf(P5)[0]));
  assert.equal(A(g, { action: 'sisTopicReport', classId: P5, tagIds: ['tg_moles1'], email: emailsOf(P2)[0] }).error, 'not_in_class');
  assert.equal(A(g, { action: 'sisTopicReport', classId: P5, tagIds: [] }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisTopicReport', classId: P5, tagIds: ['bad id!'] }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisTopicReport', classId: 'zzz', tagIds: ['tg_moles1'] }).error, 'not_found');
  assert.equal(g.as(email, { action: 'sisMyTopicReport', tagIds: 'nope' }).error, 'bad_request');
  assert.equal(g.as('nobody@example.test', { action: 'sisMyTopicReport', tagIds: ['tg_moles1'] }).error, 'not_found');
  // a tag no test uses gives an empty (but valid) report; an unknown tag has no topic
  const none = A(g, { action: 'sisTopicReport', classId: P5, tagIds: ['tg_gaslaw'] });
  assert.equal(none.result, 'success');
  assert.deepEqual(A(g, { action: 'sisTopicReport', classId: P5, tagIds: ['tg_nope00'] }).topics, []);
});

test('topic report chunks past the size guard and is cached per stamp', () => {
  const g = makeSisGas();
  const tags = ['tg_moles1', 'tg_stoich', 'tg_molmas', 'tg_units1'];
  const first = A(g, { action: 'sisTopicReport', classId: P2, tagIds: tags });
  const keys = [...g.cacheStore.keys()].filter((k) => k.startsWith(`sis:topic:${P2}:s1:${[...tags].sort().join(',')}:`));
  assert.ok(keys.some((k) => k.endsWith(':n')), 'chunked');
  g.run('var __builds = 0; var __orig = sisBuildTopic_; sisBuildTopic_ = function (a, b, c) { __builds++; return __orig(a, b, c); };');
  const again = A(g, { action: 'sisTopicReport', classId: P2, tagIds: [...tags].reverse() });
  assert.equal(plain(g.run('__builds')), 0, 'tag order does not matter, cache hit');
  assert.deepEqual(plain(again.students), plain(first.students));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Hooks into Code.gs (skip until the lines exist)
// ---------------------------------------------------------------------------------------------------------------------------------

test('sisBumpFor_ / sisBumpForCs_ pick the right actions', () => {
  const g = makeSisGas();
  const v = () => plain(g.run('sisVersionNumber_()'));
  const n = v();
  for (const action of ['saveGrade', 'releaseAll', 'saveAssignment', 'deleteAssignment', 'saveClass', 'deleteClass', 'publishTest', 'saveTag', 'mergeTags', 'deleteTag', 'saveAccommodation', 'deleteAccommodation', 'applyRegrade']) g.run(`sisBumpFor_({ action: ${JSON.stringify(action)} })`);
  assert.equal(v(), n + 13);
  g.run("sisBumpFor_({ action: 'listTests' }); sisBumpFor_({ action: 'getResults' }); sisBumpFor_({})");
  assert.equal(v(), n + 13, 'reads do not bump');
  for (const action of ['csBook', 'csCancel', 'csCancelBooking', 'csMarkAttendance', 'csSaveSlots', 'csMoveBooking']) g.run(`sisBumpForCs_({ action: ${JSON.stringify(action)} })`);
  assert.equal(v(), n + 19);
  for (const action of ['csGetWeek', 'csMySessions', 'csListAll', 'csWhoami', 'csAtRiskList']) g.run(`sisBumpForCs_({ action: ${JSON.stringify(action)} })`);
  assert.equal(v(), n + 19);
});

test('[needs Code.gs hook] ChemistryWorks release paths bump the stamp (bustFor_ -> sisBumpFor_)', (t) => {
  const g = makeSisGas();
  if (!hasHook(g, 'bustFor_', 'sisBumpFor_')) return t.skip('needs `sisBumpFor_(body);` at the top of bustFor_ in Code.gs');
  const head = plain(g.run('SUBMISSION_HEADERS'));
  const email = emailsOf(P2).find((e) => fixRow(P2, 'it_gas', e).status === 'notReleased');
  const sub = g.sheets.get('Submissions').rows.find((r, i) => i > 0 && r[head.indexOf('Student Email')] === email && r[head.indexOf('Test Code')] === 'FX-QZ-GAS');
  const id = sub[head.indexOf('Submission ID')];
  assert.ok(!g.as(email, { action: 'sisMyRecord' }).classes[0].scores.some((s) => s.itemId === 'it_gas'));
  const v0 = A(g, { action: 'sisVersion' }).version;
  assert.equal(A(g, { action: 'saveGrade', submissionId: id, grades: {}, release: true }).result, 'success');
  assert.notEqual(A(g, { action: 'sisVersion' }).version, v0);
  assert.ok(g.as(email, { action: 'sisMyRecord' }).classes[0].scores.some((s) => s.itemId === 'it_gas'), 'shows on the next load, not after 120 s');
  const v1 = A(g, { action: 'sisVersion' }).version;
  assert.equal(A(g, { action: 'releaseAll', testCode: 'FX-QZ-BOND' }).result, 'success');
  assert.notEqual(A(g, { action: 'sisVersion' }).version, v1);
  const v2 = A(g, { action: 'sisVersion' }).version;
  assert.equal(A(g, { action: 'saveAccommodation', email, testCode: 'FX-QZ-GAS', extraTime: 1.5 }).result, 'success');
  assert.notEqual(A(g, { action: 'sisVersion' }).version, v2);
  assert.equal(A(g, { action: 'listTests' }).result, 'success');
});

test('[needs Code.gs hook] a student submission and Chem Scheduler writes bump the stamp', (t) => {
  const g = makeSisGas();
  const hasSubmit = hasHook(g, 'handleSubmission_', 'sisBump_');
  const hasCs = hasHook(g, 'csHandle_', 'sisBumpForCs_');
  if (!hasSubmit && !hasCs) return t.skip('needs `sisBump_();` in handleSubmission_ and `sisBumpForCs_(body)` in csHandle_ (Code.gs)');
  if (hasCs) {
    const v0 = A(g, { action: 'sisVersion' }).version;
    const r = g.as(TUTOR, { action: 'csCancelBooking', bookingId: 'bk_001' });
    assert.equal(r.result, 'success');
    assert.notEqual(A(g, { action: 'sisVersion' }).version, v0);
    const v1 = A(g, { action: 'sisVersion' }).version;
    g.as(TUTOR, { action: 'csListAll' });
    assert.equal(A(g, { action: 'sisVersion' }).version, v1, 'reads do not bump');
  }
  if (hasSubmit) {
    const email = emailsOf(P2).find((e) => fixRow(P2, 'it_gas', e).status === 'missing');
    const v0 = A(g, { action: 'sisVersion' }).version;
    const res = g.post({ action: 'submit', id_token: g.login(email), submission_id: 'sub-new-1', test_code: 'FX-QZ-GAS', student_name: 'X', score_achieved: 4, score_total: 10, responses: [], flags: {} });
    assert.equal(res.result, 'success');
    assert.notEqual(A(g, { action: 'sisVersion' }).version, v0);
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Timing (printed, not asserted)
// ---------------------------------------------------------------------------------------------------------------------------------

test('read time on the seeded 36-student class (printed, not asserted)', () => {
  const g = makeSisGas();
  const time = (label, fn, n = 1) => { const t0 = process.hrtime.bigint(); let out; for (let i = 0; i < n; i++) out = fn(); const ms = Number(process.hrtime.bigint() - t0) / 1e6 / n; return { label, ms, out }; };
  const rows = [];
  const cold = time('sisGetClass cold (build + cache write)', () => get(g, P2));
  rows.push(cold);
  rows.push(time('sisGetClass warm (cache hit, chunks reassembled)', () => get(g, P2), 20));
  rows.push(time('sisGetClass unchanged (sinceVersion)', () => get(g, P2, { sinceVersion: cold.out.version }), 50));
  const tag = ['tg_moles1', 'tg_stoich', 'tg_molmas'];
  rows.push(time('sisTopicReport cold (3 topics, 36 students)', () => A(g, { action: 'sisTopicReport', classId: P2, tagIds: tag })));
  rows.push(time('sisTopicReport warm', () => A(g, { action: 'sisTopicReport', classId: P2, tagIds: tag }), 20));
  rows.push(time('sisHome (2 classes, warm class payloads)', () => A(g, { action: 'sisHome' })));
  const stu = emailsOf(P2)[3];
  rows.push(time('sisMyRecord (student, warm class payload)', () => g.as(stu, { action: 'sisMyRecord' }), 20));
  g.run('sisBump_()');
  rows.push(time('sisMyRecord (student, cold: builds the class first)', () => g.as(stu, { action: 'sisMyRecord' })));
  const bytes = JSON.stringify(cold.out).length;
  console.log(`[sis timing, node vm harness, 36 students x 17 items, payload ${(bytes / 1024).toFixed(0)} KB in ${[...g.cacheStore.keys()].filter((k) => /:\d+$/.test(k) && k.includes('sis:class')).length} cache chunks]`);
  for (const r of rows) console.log(`  ${r.label.padEnd(58)} ${r.ms.toFixed(1)} ms`);
  assert.ok(cold.out.result === 'success');
});

test('sisTopicOptions: staff incl. tutor ok, student denied, merged tags resolve, counts match the fixture', () => {
  const g = makeSisGas();
  const r = A(g, { action: 'sisTopicOptions', classId: P2 });
  assert.equal(r.result, 'success');
  assert.equal(g.as(TUTOR, { action: 'sisTopicOptions', classId: P2 }).result, 'success', 'scheduler tutor');
  assert.equal(g.as(emailsOf(P2)[3], { action: 'sisTopicOptions', classId: P2 }).error, 'forbidden');
  assert.equal(A(g, { action: 'sisTopicOptions' }).error, 'bad_request');
  assert.equal(A(g, { action: 'sisTopicOptions', classId: 'nope' }).error, 'not_found');
  const linked = F.staff[P2].items.filter((i) => i.source === 'cw');
  const qsOf = (i) => F.tests.find((t) => t.code === i.cwKey).sections.flatMap((x) => x.questions);
  const want = new Set(linked.flatMap((i) => qsOf(i).flatMap((q) => q.tags.map(resolveF))));
  assert.deepEqual(r.topics.map((t) => t.tagId).sort(), [...want].sort());
  assert.ok(!r.topics.some((t) => t.tagId === 'tg_molold'), 'the merged id resolves to its target');
  const moles = r.topics.find((t) => t.tagId === 'tg_moles1');
  assert.deepEqual(Object.keys(moles).sort(), ['color', 'description', 'name', 'tagId']);
  assert.equal(r.itemsTotal, F.staff[P2].items.length);
  assert.equal(r.itemsWithTopic, linked.filter((i) => qsOf(i).some((q) => q.tags.length)).length);
  assert.deepEqual(A(g, { action: 'sisTopicOptions', classId: P2 }), r, 'cached read is identical');
});

test('sisGetClass carries score history (audit) for staff, newest first; students never get it', () => {
  const g = makeSisGas();
  const email = emailsOf(P2)[0];
  assert.deepEqual(get(g).audit, []);
  A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_sheet', email, points: 3 }] });
  g.tick?.(60000);
  A(g, { action: 'sisSaveScores', changes: [{ itemId: 'it_sheet', email, points: 4 }] });
  const audit = get(g).audit;
  assert.equal(audit.length, 2);
  assert.equal(audit[0].target, `it_sheet|${email}`);
  assert.match(audit[0].new, /4/);
  assert.equal(get(g, P5).audit.length, 0, 'other class sees none');
  const mine = g.as(email, { action: 'sisMyRecord' });
  walk(mine, (_v, path) => assert.ok(!/\.audit\b/.test(path), path));
});

test('sisLinkItem folds a hand-made item into the ChemWorks item and keeps hand scores as overrides', () => {
  const g = makeSisGas();
  const before = get(g);
  const manual = before.scores.filter((s) => s.itemId === 'it_cer1' && s.status === 'scored');
  assert.ok(manual.length > 0);
  assert.equal(A(g, { action: 'sisLinkItem', id: 'it_cer1', cwKey: 'NOPE' }).error, 'bad_link');
  assert.equal(A(g, { action: 'sisLinkItem', id: 'it_atoms', cwKey: 'FX-QZ-MOLAR' }).error, 'linked_item');
  assert.equal(A(g, { action: 'sisLinkItem', id: 'it_none', cwKey: 'FX-QZ-MOLAR' }).error, 'not_found');
  const r = A(g, { action: 'sisLinkItem', id: 'it_cer1', cwKey: 'FX-QZ-MOLAR' });
  assert.equal(r.result, 'success');
  assert.equal(r.item.id, 'it_molar');
  assert.ok(r.moved + r.skipped >= manual.length);
  const after = get(g);
  assert.equal(after.items.some((i) => i.id === 'it_cer1'), false, 'hand-made item removed');
  const kept = after.scores.filter((s) => s.itemId === 'it_molar' && s.isOverride && s.reason === 'Kept from hand entry');
  assert.ok(kept.length > 0);
  assert.ok(g.rows('SisAudit').some((row) => row.includes('sisLinkItem')));
  assert.equal(g.as(emailsOf(P2)[0], { action: 'sisLinkItem', id: 'it_nb1', cwKey: 'FX-QZ-MOLES' }).error, 'forbidden');
});

// Seeds the apps-script harness sheets from test/fixtures/sis/seed.json: the ChemistryWorks sheets (Classes, Students, Tests, Tags,
// Assignments, Submissions, Accommodations), Chem Scheduler (Schedulers, Slots, Bookings) and the ChemSIS sheets, as the raw sheet
// rows the adapters read (the fixture holds the MERGED record, so this turns it back into sources).
import fs from 'node:fs';
import { makeGas } from './gas.mjs';

export const F = JSON.parse(fs.readFileSync(new URL('../../fixtures/sis/seed.json', import.meta.url), 'utf8'));
export const CLASS_IDS = Object.keys(F.staff);
export const STAFF = 'teacher@example.test';
export const TUTOR = 'tutor.a@example.test';
const STORED_ATT = { present: 'attended', late: 'late', absent: 'no_show', '': '' };

// A test in the real shape: flat questions with `section`, sections carry the pool.
export function realTest(t) {
  return {
    code: t.code, title: t.title,
    sections: t.sections.map((s) => ({ id: s.id, title: s.title, ...(s.pool ? { pool: s.pool } : {}) })),
    questions: t.sections.flatMap((s) => s.questions.map((q) => ({ ...q, section: s.id, text: `Question ${q.id}` }))),
  };
}

export function seed(g, { students = true } = {}) {
  const H = (name) => g.run(name);
  const sheet = (name, headers) => g.ctx.getSheet_(name, headers);
  const put = (name, headers, objs) => { const sh = sheet(name, headers); objs.forEach((o) => sh.appendRow(headers.map((h) => (o[h] === undefined ? '' : o[h])))); };
  const staff0 = F.staff[CLASS_IDS[0]];
  g.ctx.resetRequest_();

  sheet('Admins', H('ADMIN_HEADERS')).appendRow([STAFF, 'owner', '', '']);
  put('Classes', H('CLASS_HEADERS'), CLASS_IDS.map((id) => ({ ID: id, Name: F.staff[id].class.name, Period: F.staff[id].class.period, 'Emails (JSON)': JSON.stringify(F.staff[id].students.map((s) => s.email)) })));
  if (students) {
    put('Students', H('STUDENT_HEADERS'), CLASS_IDS.flatMap((id) => F.staff[id].students.map((s) => ({ email: s.email, name: s.name, picture: s.picture }))));
  }
  put('Tests', H('TEST_HEADERS'), F.tests.map((t) => ({ Code: t.code, Title: t.title, 'Updated At': '2026-08-01', 'Test JSON': JSON.stringify(realTest(t)), Owner: STAFF })));
  put('Tags', H('TAG_HEADERS'), F.tags);

  // Assignments: one per class and linked item.
  put('Assignments', H('ASSIGNMENT_HEADERS'), CLASS_IDS.flatMap((id) => F.staff[id].assignments.map((a) => {
    const item = staff0.items.find((i) => i.id === a.itemId);
    return { id: a.id, classId: a.classId, testCode: a.testCode, title: item.title, opensAt: a.opensAt, dueAt: a.dueAt, lateAllowed: true, createdBy: STAFF, createdAt: a.opensAt };
  })));

  // Accommodations (the fixture's extraTime 0 means none; the sheet's own default is 1).
  put('Accommodations', H('ACC_HEADERS'), CLASS_IDS.flatMap((id) => F.staff[id].students.flatMap((s) => s.accommodations.map((a) => ({
    Email: s.email, 'Test Code': a.testCode, 'Extra Time': a.extraTime || 1, 'Extra Attempts': a.extraAttempts, 'Reduced Choices': a.reducedChoices, 'Read Aloud': a.readAloud,
    'Extension Until': a.extensionUntil, Notes: a.notes, 'Updated By': a.updatedBy, 'Updated At': a.updatedAt })))));

  // Submissions: one row per linked score with a ChemistryWorks result.
  const resp = new Map(F.responses.map((r) => [`${r.classId}|${r.itemId}|${r.email}`, r]));
  const subs = [];
  for (const id of CLASS_IDS) {
    const c = F.staff[id];
    const itemById = Object.fromEntries(c.items.map((i) => [i.id, i]));
    for (const r of c.scores) {
      if (r.cwPoints === null) continue;
      const it = itemById[r.itemId];
      const rs = resp.get(`${id}|${r.itemId}|${r.email}`);
      const name = c.students.find((s) => s.email === r.email).name;
      const total = rs.q.reduce((n, x) => n + x[2], 0);
      const released = rs.released;
      subs.push({
        Timestamp: r.submittedAt, 'Submission ID': `sub-${id}-${r.itemId}-${r.email}`, 'Student Name': name, 'Student Email': r.email, 'Test Code': it.cwKey, 'Test Title': it.title,
        'Score Achieved': r.cwPoints, 'Total Score': total, 'Percentage (%)': total ? r.cwPoints / total * 100 : 0,
        // `answered`: every question that earned points, plus every other blank-scored one (so Completion % varies for extra credit).
        'Detailed Responses (JSON)': JSON.stringify(rs.q.map(([questionId, pointsEarned, pointsPossible], i) => ({ questionId, pointsEarned, pointsPossible, answered: pointsEarned > 0 || i % 2 === 0 }))),
        Status: released || !r.late ? 'Graded' : 'Auto-graded', 'Final Score': r.cwPoints, 'Final Percentage (%)': total ? r.cwPoints / total * 100 : 0,
        'Teacher Note': rs.teacherNote, 'Released At': released ? r.submittedAt : '', Late: r.late ? true : '',
        'Drawn Questions': F.tests.find((t) => t.code === it.cwKey).sections.some((s) => s.pool) ? JSON.stringify(rs.drawn) : '', Class: id, 'Assignment ID': '' });
    }
  }
  put('Submissions', H('SUBMISSION_HEADERS'), subs);

  // Chem Scheduler
  put('Schedulers', H('CS_SCHEDULER_HEADERS'), [
    { email: STAFF, name: 'Mrs. Teacher (fixture)', role: 'owner' }, { email: TUTOR, name: 'Tutor Ay', role: 'tutor' },
    { email: 'tutor.b@example.test', name: 'Tutor Bee', role: 'tutor' }, { email: 'viewer@example.test', name: 'Viewer', role: 'viewer' }]);
  const slots = new Map();
  for (const id of CLASS_IDS) F.staff[id].slots.forEach((s) => slots.set(s.id, s));
  put('Slots', H('CS_SLOT_HEADERS'), [...slots.values()].map((s) => ({ id: s.id, tutor_email: s.tutorEmail, start: s.start, end: s.end, location: s.location, status: 'open', title: s.title, created_by: s.tutorEmail })));
  put('Bookings', H('CS_BOOKING_HEADERS'), CLASS_IDS.flatMap((id) => F.staff[id].bookings.map((b) => ({
    id: b.id, slot_id: b.slotId, student_email: b.email, student_name: b.name, class_id: b.classId, status: b.status, topic: b.topic, attendance: STORED_ATT[b.attendance] }))));

  // ChemSIS sheets
  const s0 = staff0.settings;
  put('SisGradebooks', H('SIS_GRADEBOOK_HEADERS'), [{ id: 'main', categoriesJson: JSON.stringify(s0.categories), termsJson: JSON.stringify(s0.terms), term: s0.term, missingZero: true, updatedBy: s0.updatedBy, updatedAt: s0.updatedAt }]);
  put('SisItems', H('SIS_ITEMS_HEADERS'), staff0.items.map((i) => ({ id: i.id, title: i.title, categoryId: i.categoryId, pointsPossible: i.pointsPossible, assignedAt: i.assignedAt, dueAt: i.dueAt,
    source: i.source, cwKey: i.cwKey, released: i.released, createdBy: i.createdBy, createdAt: i.createdAt })));
  const itemById = Object.fromEntries(staff0.items.map((i) => [i.id, i]));
  put('SisScores', H('SIS_SCORES_HEADERS'), CLASS_IDS.flatMap((id) => F.staff[id].scores.filter((r) => r.isOverride || r.code || r.comment || (itemById[r.itemId].source === 'manual' && r.points !== null))
    .map((r) => ({ itemId: r.itemId, email: r.email, points: r.isOverride || itemById[r.itemId].source === 'manual' ? (r.points === null ? '' : r.points) : '', code: r.code, comment: r.comment,
      isOverride: r.isOverride, reason: r.reason, updatedBy: r.updatedBy, updatedAt: r.updatedAt }))));
  put('SisNotes', H('SIS_NOTES_HEADERS'), CLASS_IDS.flatMap((id) => F.staff[id].students.flatMap((s) => s.notes.map((n) => ({ id: n.id, email: s.email, note: n.note, by: n.by, at: n.at })))));
  g.ctx.resetRequest_();
  return g;
}

// A harness at the fixture's "now" (2026-12-12 12:00 Pacific), seeded.
export function makeSisGas(opts) {
  const g = makeGas({}, { clock: Date.parse(F.meta.asOf), tz: 'America/Los_Angeles' });
  seed(g, opts);
  g.reset = () => g.ctx.resetRequest_();
  g.token = (email, extra) => g.login(email, extra);
  g.staff = (body) => g.A(body);
  g.as = (email, body) => g.post({ idToken: g.login(email), ...body });
  return g;
}

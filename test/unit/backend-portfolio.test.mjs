// Portfolio backend: corrections (student submit, teacher review) and reflections. See apps-script/Portfolio.gs.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas } from './helpers/gas.mjs';

let g, stu, other;
const long = 'I mixed up moles and grams, so I divided by the wrong number.';
const responses = [
  { questionId: 'q1', questionText: 'Molar mass of water', pointsPossible: 2, pointsEarned: 0 },
  { questionId: 'q2', questionText: 'Name NaCl', pointsPossible: 1, pointsEarned: 1 },
  { questionId: 'q3', questionText: 'Explain bonding', pointsPossible: 4, pointsEarned: 0, needsGrading: true },
];
const addTest = (code, extra = {}) => g.ctx.getSheet_('Tests', g.run('TEST_HEADERS')).appendRow([code, 'Moles', '', JSON.stringify({ code, title: 'Moles', questions: [], ...extra }), 'o@x.org']);
const addSub = (id, over = {}) => g.addSubmission({
  Timestamp: '2026-11-10T10:00:00.000Z', 'Submission ID': id, 'Student Name': 'Sam', 'Student Email': 's1@x.org', 'Test Code': 'MOLES', 'Test Title': 'Moles',
  'Score Achieved': 1, 'Total Score': 7, 'Percentage (%)': 14, 'Detailed Responses (JSON)': JSON.stringify(responses), Status: 'Graded',
  'Released At': '2026-11-11T10:00:00.000Z', ...over,
});
const S = (tok, body) => g.post({ idToken: tok, ...body });

beforeEach(() => {
  g = makeGas();
  g.ctx.getSheet_('Admins', ['Email', 'Role', 'Added by', 'Added at']).appendRow(['own@x.org', 'owner', '', '']);
  stu = g.login('s1@x.org', { name: 'Sam' }); other = g.login('s2@x.org');
  addTest('MOLES', { corrections: { enabled: true, maxCreditBack: 50 } });
  addSub('sub-1');
});

test('submitCorrection needs a signed-in student who owns the submission', () => {
  assert.equal(g.post({ action: 'submitCorrection', submissionId: 'sub-1', items: [{ questionId: 'q1', explanation: long }] }).result, 'error');
  assert.equal(S(other, { action: 'submitCorrection', submissionId: 'sub-1', items: [{ questionId: 'q1', explanation: long }] }).error, 'not_authorized');
  assert.equal(S(stu, { action: 'submitCorrection', submissionId: 'nope', items: [{ questionId: 'q1', explanation: long }] }).error, 'not_found');
});

test('submitCorrection stores one pending row per missed question and sanitises text', () => {
  const r = S(stu, { action: 'submitCorrection', submissionId: 'sub-1', items: [{ questionId: 'q1', explanation: `=HYPERLINK("x") ${long}` }] });
  assert.equal(r.result, 'success');
  assert.equal(r.saved, 1);
  const rows = g.rows('Corrections');
  assert.equal(rows.length, 1);
  assert.equal(rows[0][2], 's1@x.org');
  assert.equal(rows[0][7].startsWith("'="), true);
  assert.equal(rows[0][8], 'pending');
  // sending again before review updates the same row
  S(stu, { action: 'submitCorrection', submissionId: 'sub-1', items: [{ questionId: 'q1', explanation: `${long} Again.` }] });
  assert.equal(g.rows('Corrections').length, 1);
});

test('submitCorrection rejects correct, ungraded, unknown and short answers', () => {
  const go = (items) => S(stu, { action: 'submitCorrection', submissionId: 'sub-1', items });
  assert.equal(go([{ questionId: 'q2', explanation: long }]).error, 'not_a_missed_question');
  assert.equal(go([{ questionId: 'q3', explanation: long }]).error, 'not_a_missed_question');
  assert.equal(go([{ questionId: 'zz', explanation: long }]).error, 'not_a_missed_question');
  assert.equal(go([{ questionId: 'q1', explanation: 'short' }]).error, 'explanation_required');
  assert.equal(go([]).error, 'invalid_items');
  assert.equal(go(Array.from({ length: 61 }, () => ({ questionId: 'q1', explanation: long }))).error, 'invalid_items');
  assert.equal(g.rows('Corrections').length, 0);
});

test('submitCorrection needs the test setting and a released result', () => {
  addTest('OFF'); addSub('sub-2', { 'Test Code': 'OFF' });
  assert.equal(S(stu, { action: 'submitCorrection', submissionId: 'sub-2', items: [{ questionId: 'q1', explanation: long }] }).error, 'corrections_off');
  addSub('sub-3', { 'Released At': '' });
  assert.equal(S(stu, { action: 'submitCorrection', submissionId: 'sub-3', items: [{ questionId: 'q1', explanation: long }] }).error, 'not_released');
});

test('a teacher grade counts: a question graded full marks cannot be corrected', () => {
  addSub('sub-4', { 'Grades (JSON)': JSON.stringify({ q1: 2 }) });
  assert.equal(S(stu, { action: 'submitCorrection', submissionId: 'sub-4', items: [{ questionId: 'q1', explanation: long }] }).error, 'not_a_missed_question');
  addSub('sub-5', { 'Grades (JSON)': JSON.stringify({ q3: 1 }) });
  assert.equal(S(stu, { action: 'submitCorrection', submissionId: 'sub-5', items: [{ questionId: 'q3', explanation: long }] }).result, 'success');
});

test('teacher lists and reviews; credit is capped by the test setting', () => {
  S(stu, { action: 'submitCorrection', submissionId: 'sub-1', items: [{ questionId: 'q1', explanation: long }] });
  assert.equal(g.post({ action: 'listCorrections' }).result, 'error');
  const list = g.A({ action: 'listCorrections', email: 'S1@x.org' });
  assert.equal(list.corrections.length, 1);
  assert.equal(list.settings.MOLES.maxCreditBack, 50);
  const id = list.corrections[0].id;
  assert.equal(g.A({ action: 'reviewCorrection', id, status: 'approved', creditPoints: 1.5 }).error, 'credit_too_high');
  assert.equal(g.A({ action: 'reviewCorrection', id, status: 'maybe' }).error, 'invalid_status');
  const ok = g.A({ action: 'reviewCorrection', id, status: 'approved', note: 'Good fix' });
  assert.equal(ok.result, 'success');
  assert.equal(ok.correction.creditPoints, 1);
  assert.equal(ok.correction.status, 'approved');
  assert.equal(ok.correction.teacherNote, 'Good fix');
  // after review the student cannot change it
  assert.equal(S(stu, { action: 'submitCorrection', submissionId: 'sub-1', items: [{ questionId: 'q1', explanation: long }] }).error, 'already_reviewed');
  assert.equal(g.A({ action: 'listCorrections', status: 'pending' }).corrections.length, 0);
  assert.equal(g.rows('Log').some((r) => r[2] === 'reviewCorrection'), true);
});

test('rejecting records no credit; a student only sees their own', () => {
  S(stu, { action: 'submitCorrection', submissionId: 'sub-1', items: [{ questionId: 'q1', explanation: long }] });
  const id = g.A({ action: 'listCorrections' }).corrections[0].id;
  const r = g.A({ action: 'reviewCorrection', id, status: 'rejected', creditPoints: 2 });
  assert.equal(r.correction.creditPoints, 0);
  assert.equal(S(stu, { action: 'portfolioData' }).corrections.length, 1);
  assert.equal(S(other, { action: 'portfolioData' }).corrections.length, 0);
});

test('reflections: one per student and test, trimmed, sanitised and size limited', () => {
  assert.equal(S(stu, { action: 'saveReflection', testCode: 'MOLES', text: '  ' }).error, 'empty_text');
  assert.equal(S(stu, { action: 'saveReflection', testCode: 'NOPE', text: 'hi' }).error, 'no_submission');
  assert.equal(S(other, { action: 'saveReflection', testCode: 'MOLES', text: 'hi' }).error, 'no_submission');
  assert.equal(S(stu, { action: 'saveReflection', testCode: '??', text: 'hi' }).error, 'invalid_test_code');
  assert.equal(S(stu, { action: 'saveReflection', testCode: 'MOLES', text: '+1 plan' }).result, 'success');
  const r = S(stu, { action: 'saveReflection', testCode: 'moles', text: 'x'.repeat(5000) });
  assert.equal(r.reflection.text.length, 1000);
  assert.equal(g.rows('Reflections').length, 1);
  const mine = S(stu, { action: 'portfolioData' });
  assert.equal(mine.reflections.length, 1);
  assert.equal(g.A({ action: 'listReflections', testCode: 'MOLES' }).reflections.length, 1);
  assert.equal(g.A({ action: 'listReflections', email: 'other@x.org' }).reflections.length, 0);
  assert.equal(g.post({ action: 'listReflections' }).result, 'error');
});

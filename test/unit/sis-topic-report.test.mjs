// Assignments by topic report (docs/old/v9-sis-plan.md Phase 10): the backend rows from sisTopicReport / sisMyTopicReport, run through the
// pure report builder (js/views/sis/report/*), against test/fixtures/sis/seed.json. Expectations come from the fixture's per-question
// `responses`, not from the code under test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plain } from './helpers/gas.mjs';
import { F, makeSisGas } from './helpers/sis-seed.mjs';
import { computeGrade, formatPercent, formatPoints, letterFor } from '../../js/lib/sis/grade.js';
import { buildReport, rowModel, totalsModel, summaryRows, sortSummary, shortDate } from '../../js/views/sis/report/model.js';
import { reportHtml } from '../../js/views/sis/report/markup.js';
import { csvTable, toCsv, csvFilename } from '../../js/views/sis/report/csv.js';
import { REPORT } from '../../js/views/sis/report/copy.js';

const P2 = 'cl_fx0002';
const CATS = F.staff[P2].settings.categories;
const MANUAL = F.staff[P2].items.filter((i) => i.source === 'manual').map((i) => i.id);
const emails = (id) => F.staff[id].students.map((s) => s.email);
const topic = (g, tagIds, extra = {}) => g.staff({ action: 'sisTopicReport', classId: P2, tagIds, ...extra });
const tagMap = Object.fromEntries(F.tags.map((t) => [t.id, t]));
const resolve = (id) => { let t = tagMap[id], n = 0; while (t && t.mergedInto && n++ < 10) t = tagMap[t.mergedInto]; return t ? t.id : id; };
const questionsOn = (code, tagId) => F.tests.find((t) => t.code === code).sections.flatMap((s) => s.questions).filter((q) => q.tags.some((x) => resolve(x) === tagId));
const respOf = (itemId, email) => F.responses.find((r) => r.classId === P2 && r.itemId === itemId && r.email === email);
const codeOf = (itemId) => F.staff[P2].items.find((i) => i.id === itemId).cwKey;
const build = (reply, scope = 'student', audience = 'staff') => buildReport(reply, { scope, categories: CATS, audience });

test('a question with two tags counts in both topics', () => {
  const g = makeSisGas();
  const both = ['tg_moles1', 'tg_molmas'];
  const shared = questionsOn('FX-QZ-MOLAR', 'tg_moles1').filter((q) => questionsOn('FX-QZ-MOLAR', 'tg_molmas').some((x) => x.id === q.id));
  assert.ok(shared.length > 0, 'the fixture has a question on both topics');
  const email = emails(P2).find((e) => respOf('it_molar', e));
  const rep = build(topic(g, both, { email }));
  assert.equal(rep.pages.length, 2, 'one page per topic');
  const pts = {};
  for (const p of rep.pages) {
    const row = p.rows.find((r) => r.itemId === 'it_molar');
    assert.ok(row, `${p.topic.name} lists the quiz`);
    const want = questionsOn('FX-QZ-MOLAR', p.topic.tagId).map((q) => respOf('it_molar', email).q.find((x) => x[0] === q.id)).filter(Boolean);
    assert.equal(row.of, String(want.length));
    assert.equal(row.points, formatPoints(want.reduce((n, x) => n + x[1], 0)));
    pts[p.topic.tagId] = want.filter((x) => shared.some((q) => q.id === x[0])).length;
  }
  assert.ok(pts.tg_moles1 > 0 && pts.tg_molmas > 0, 'the shared question is in both rows');
});

test('a merged tag resolves to the live topic, once', () => {
  const g = makeSisGas();
  const reply = topic(g, ['tg_molold', 'tg_moles1']);
  assert.deepEqual(reply.topics.map((t) => t.tagId), ['tg_moles1']);
  const email = emails(P2)[8];
  const rep = build(topic(g, ['tg_molold'], { email }));
  assert.equal(rep.topics[0].name, 'Moles');
  assert.equal(rep.pages.length, 1);
  const row = rep.pages[0].rows.find((r) => r.itemId === 'it_moles');
  const want = questionsOn('FX-QZ-MOLES', 'tg_moles1');
  assert.ok(want.some((q) => q.tags.includes('tg_molold')), 'a question carries the old tag');
  const r = respOf('it_moles', email);
  assert.equal(row.of, String(want.filter((q) => r.drawn.includes(q.id)).length));
  assert.equal(REPORT.title(rep.pages[0].topic.name), 'Assignments by topic: Moles');
});

test('a question still waiting for the teacher is left out, and the row says partly graded', () => {
  const g = makeSisGas();
  const email = emails(P2).find((e) => { const r = respOf('it_molar', e); return r && F.staff[P2].scores.find((s) => s.itemId === 'it_molar' && s.email === e).status === 'scored'; });
  const full = build(topic(g, ['tg_moles1'], { email })).pages[0].rows.find((r) => r.itemId === 'it_molar');
  const head = plain(g.run('SUBMISSION_HEADERS'));
  const sub = g.sheets.get('Submissions').rows.find((r, i) => i > 0 && r[head.indexOf('Student Email')] === email && r[head.indexOf('Test Code')] === 'FX-QZ-MOLAR');
  const resp = JSON.parse(sub[head.indexOf('Detailed Responses (JSON)')]);
  const qid = questionsOn('FX-QZ-MOLAR', 'tg_moles1')[0].id;
  resp.find((x) => x.questionId === qid).needsGrading = true;
  sub[head.indexOf('Detailed Responses (JSON)')] = JSON.stringify(resp);
  g.run('sisBump_()');
  const page = build(topic(g, ['tg_moles1'], { email })).pages[0];
  const row = page.rows.find((r) => r.itemId === 'it_molar');
  assert.equal(row.partlyGraded, true);
  assert.equal(row.of, String(Number(full.of) - 1));
  assert.ok(row.marks.includes('†'));
  assert.equal(page.notes.partly, true);
  assert.match(reportHtml({ ...build(topic(g, ['tg_moles1'], { email })) }), /Partly graded/);
});

test('an override shows on the comment line of the staff copy only', () => {
  const g = makeSisGas();
  const ov = F.meta.special.overrideAboveMax;
  const staff = build(topic(g, ['tg_moles1'], { email: ov }));
  const row = staff.pages[0].rows.find((r) => r.itemId === 'it_moles');
  assert.match(row.comment, /^Override on whole assignment: \d+(\.\d+)? \/ 10 \(Fixture regrade: bonus question credited\)$/);
  assert.match(reportHtml(staff), /Override on whole assignment/);
  const mine = g.as(ov, { action: 'sisMyTopicReport', tagIds: ['tg_moles1'] });
  const html = reportHtml(buildReport(mine, { scope: 'student', categories: CATS, audience: 'student' }));
  assert.ok(!/Override|regrade/i.test(html), 'the student copy says nothing about an override');
  const r = respOf('it_moles', ov);
  const own = questionsOn('FX-QZ-MOLES', 'tg_moles1').map((q) => r.q.find((x) => x[0] === q.id)).filter((x) => x && r.drawn.includes(x[0]));
  assert.equal(row.points, formatPoints(own.reduce((n, x) => n + x[1], 0)), 'the row keeps the topic points, not the override');
});

test('missing on a draw-a-subset test: Max unknown, starred, left out of the totals', () => {
  const g = makeSisGas();
  const reply = topic(g, ['tg_moles1']);
  const s = reply.students.find((x) => x.rows.some((r) => r.itemId === 'it_unit2' && r.status === 'missing'));
  const rep = build(topic(g, ['tg_moles1'], { email: s.email }));
  const page = rep.pages[0];
  const row = page.rows.find((r) => r.itemId === 'it_unit2');
  assert.deepEqual([row.correct, row.points, row.max, row.of, row.statusWord, row.marks], ['0', '0', '—', '—', 'Missing', '*']);
  assert.equal(row.counts, true, 'the item itself counts as missing in the grade');
  assert.equal(page.notes.subset, true);
  assert.match(reportHtml(rep), /Draw-a-subset test: Max is unknown/);
  // the topic total ignores it: the engine run without that row gives the same answer
  const used = s.rows.filter((r) => r.counts && r.max !== null && r.points !== null && r.itemId !== 'it_unit2');
  const eng = computeGrade({ categories: CATS, today: F.meta.asOf.slice(0, 10), items: used.map((r) => ({ id: r.itemId, categoryId: r.categoryId, pointsPossible: r.max, dueAt: '', released: true })), scores: Object.fromEntries(used.map((r) => [r.itemId, { points: r.points }])) });
  assert.equal(page.totals.total.percent, eng.display);
});

test('manual items are never listed, and an item with no category is labelled for staff', () => {
  const g = makeSisGas();
  const rep = build(topic(g, ['tg_moles1', 'tg_stoich', 'tg_molmas']), 'class');
  const ids = new Set(rep.pages.flatMap((p) => (p.rows || []).filter((r) => r.itemId).map((r) => r.itemId)));
  for (const m of MANUAL) assert.ok(!ids.has(m), m);
  const titles = rep.pages.filter((p) => p.kind === 'student').flatMap((p) => p.rows).filter((r) => r.itemId === 'it_prac');
  assert.ok(titles.length > 0 && titles.every((r) => r.category === 'Needs category' && r.counts === false && r.countsReason === 'Needs category'));
  const stu = build(g.as(emails(P2)[8], { action: 'sisMyTopicReport', tagIds: ['tg_moles1'] }), 'student', 'student').pages[0].rows.find((r) => r.itemId === 'it_prac');
  assert.equal(stu.category, 'Not counted yet', 'a student never sees the staff word');
});

test('an unreleased item is never on a student copy, and never on another student\'s page', () => {
  const g = makeSisGas();
  const hit = F.staff[P2].scores.find((r) => r.itemId === 'it_gas' && r.status === 'notReleased');
  assert.ok(hit, 'the fixture holds back a quiz for someone');
  const staff = build(topic(g, ['tg_gaslaw'], { email: hit.email }));
  const srow = staff.pages[0].rows.find((r) => r.itemId === 'it_gas');
  assert.equal(srow.notReleased, true, 'staff see the Not released chip');
  assert.match(reportHtml(staff), /Not released/);
  const mine = g.as(hit.email, { action: 'sisMyTopicReport', tagIds: ['tg_gaslaw'] });
  const rep = buildReport(mine, { scope: 'student', categories: CATS, audience: 'student' });
  assert.ok(!rep.pages[0].rows.some((r) => r.itemId === 'it_gas'));
  const html = reportHtml(rep);
  assert.ok(!/Not released|Quiz 4/.test(html));
  assert.equal(rep.students.length, 1);
  for (const other of emails(P2).filter((e) => e !== hit.email).slice(0, 5)) assert.ok(!html.includes(other), 'no other student on a student copy');
});

test('topic totals match the grade engine on the same rows, for every student and topic', () => {
  const g = makeSisGas();
  const tags = ['tg_moles1', 'tg_stoich', 'tg_molmas', 'tg_units1'];
  const reply = topic(g, tags);
  const rep = build(reply, 'class');
  let checked = 0;
  for (const p of rep.pages.filter((x) => x.kind === 'student')) {
    const s = reply.students.find((x) => x.email === p.student.email);
    const rows = s.rows.filter((r) => r.tagId === p.topic.tagId && r.counts && r.max !== null && r.points !== null);
    const eng = computeGrade({ categories: CATS, today: F.meta.asOf.slice(0, 10), items: rows.map((r) => ({ id: r.itemId, categoryId: r.categoryId, pointsPossible: r.max, dueAt: '', released: true })), scores: Object.fromEntries(rows.map((r) => [r.itemId, { points: r.points }])) });
    assert.equal(p.totals.total.percent, eng.empty ? '—' : eng.display, `${p.student.email} ${p.topic.tagId}`);
    assert.equal(p.totals.total.letter, eng.letter || '');
    const cats = p.totals.lines.filter((l) => l.type === 'category');
    eng.categories.forEach((c) => {
      const l = cats.find((x) => x.id === c.id);
      assert.equal(l.percent, c.display);
      assert.equal(l.points, c.active ? formatPoints(c.earned) : '—');
      assert.equal(l.max, c.active ? formatPoints(c.possible) : '—');
    });
    checked++;
  }
  assert.ok(checked > 100);
});

test('totals use the grouped layout and "not the class grade"', () => {
  const g = makeSisGas();
  const reply = topic(g, ['tg_moles1'], { email: emails(P2)[8] });
  const t = totalsModel(reply.students[0].totals.tg_moles1, CATS);
  assert.deepEqual(t.lines.map((l) => (l.type === 'heading' ? `H:${l.label} ${l.weight}` : l.type === 'total' ? 'T' : `${l.indent ? '  ' : ''}${l.name}`)),
    ['H:Assessments 55%', '  Unit Tests', '  Quizzes', 'H:Labs 30%', '  CERs/Projects', '  Labs/Activities', 'Notebook/Engagement/Practice', 'T']);
  assert.equal(t.total.label, 'Topic total (not the class grade)');
  const idle = reply.students[0].totals.tg_moles1.categories.find((c) => !c.active);
  assert.ok(idle, 'a category with nothing counted on this topic');
  assert.deepEqual([t.lines.find((l) => l.id === idle.id).percent, t.lines.find((l) => l.id === idle.id).points, t.lines.find((l) => l.id === idle.id).note], ['—', '—', 'Not counted']);
  assert.equal(t.lines.find((l) => l.id === 'cat_quizzes').weight, '20.00%');
});

test('class report: a summary page per topic, then each student and topic, alphabetical', () => {
  const g = makeSisGas();
  const reply = topic(g, ['tg_moles1', 'tg_stoich']);
  const rep = build(reply, 'class');
  assert.deepEqual(rep.pages.slice(0, 2).map((p) => [p.kind, p.topic.tagId]), [['summary', 'tg_moles1'], ['summary', 'tg_stoich']]);
  assert.equal(rep.pages[0].rows.length, 36);
  const names = rep.pages[0].rows.map((r) => r.name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  const per = rep.pages.slice(2).map((p) => `${p.student.name}|${p.topic.tagId}`);
  assert.ok(per.length >= 36 && per.length <= 72);
  const order = rep.pages.slice(2).map((p) => p.student.name);
  assert.deepEqual(order, [...order].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  const row = rep.pages[0].rows.find((r) => r.email === F.meta.special.noCountedItems) || {};
  assert.ok(row.percent === '—' || row.letter, 'a student with nothing counted shows a dash, not 0.00%');
  // missing count and Perc come from the engine's totals
  const s = reply.students.find((x) => x.email === rep.pages[0].rows[0].email);
  assert.equal(rep.pages[0].rows[0].missing, s.totals.tg_moles1.missing);
  // on-screen sorting never changes the printed order
  const lowFirst = sortSummary(rep.pages[0].rows, 'percent', 'asc');
  const withPct = lowFirst.filter((r) => r.percentValue !== null).map((r) => r.percentValue);
  assert.deepEqual(withPct, [...withPct].sort((a, b) => a - b));
  assert.equal(lowFirst[lowFirst.length - 1].percentValue, null, 'no grade yet sorts last');
  assert.ok(!reportHtml(rep).includes('data-sort'), 'print markup has no sort buttons');
  assert.ok(reportHtml(rep, { sortable: true }).includes('data-sort="percent"'));
});

test('student report: one page per topic in the order asked, empty topics say so', () => {
  const g = makeSisGas();
  const rep = build(topic(g, ['tg_gaslaw', 'tg_moles1'], { email: emails(P2)[0] }));
  assert.deepEqual(rep.pages.map((p) => p.topic.tagId), ['tg_gaslaw', 'tg_moles1']);
  const html = reportHtml(rep);
  assert.equal((html.match(/class="sis-report__page"/g) || []).length, 2);
  assert.equal((html.match(/sis-report__foot--print/g) || []).length, 1, 'one fixed footer for every printed page');
  assert.match(html, /ChemSIS tutoring view: not an official grade\./);
  assert.match(html, /Topic total \(not the class grade\)/);
  const empty = buildReport({ class: { name: 'C', period: '1' }, term: { label: 'Semester 1' }, topics: [{ tagId: 't', name: 'T', color: 'gray', description: '' }], students: [{ email: 'a@x.test', name: 'A', rows: [], totals: {} }] }, { categories: CATS });
  assert.equal(empty.pages[0].empty, true);
  assert.match(reportHtml(empty), /No assignments on this topic/);
});

test('rows: status words, percent through the engine formatter, dates keep their calendar day', () => {
  const base = { tagId: 't', itemId: 'i', title: 'Quiz', categoryId: 'cat_quizzes', assignedAt: '2026-10-14T00:30:00-07:00', dueAt: '2026-10-16T23:59:00-07:00', submittedAt: '2026-10-16T09:00:00-07:00', counts: true, countsReason: '', comment: '' };
  const ok = rowModel({ ...base, status: 'scored', correct: 4, of: 5, points: 8, max: 10, percent: 80 }, 1, { categories: CATS });
  assert.deepEqual([ok.percent, ok.letter, ok.percentText, ok.assigned, ok.due, ok.turnedIn, ok.countsText], ['80.00%', 'B-', '80.00% B-', '10/14/26', '10/16/26', '10/16/26', 'Yes']);
  assert.equal(rowModel({ ...base, status: 'scored', correct: 1, of: 3, points: 2, max: 3, percent: 66.66 }, 1, { categories: CATS }).percentText, '66.66% D', 'truncated, never rounded');
  assert.equal(formatPercent(66.66), '66.66%');
  assert.equal(letterFor(66.66), 'D');
  const nt = rowModel({ ...base, status: 'notTurnedIn', counts: false, countsReason: 'Not yet due', correct: null, of: null, points: null, max: null, percent: null, submittedAt: '' }, 2, { categories: CATS });
  assert.deepEqual([nt.statusWord, nt.points, nt.max, nt.turnedIn, nt.countsText, nt.countsReason], ['Not turned in', '—', '—', '', 'No', 'Not yet due']);
  assert.equal(rowModel({ ...base, status: 'excused', counts: false, countsReason: 'Excused', points: null, max: null }, 3, { categories: CATS }).statusWord, 'Excused');
  assert.equal(rowModel({ ...base, status: 'scored', points: 0, max: 0, percent: null, correct: 0, of: 0 }, 4, { categories: CATS }).percentText, '—', 'blank when Max is 0');
  assert.equal(shortDate('2026-12-31T23:59:00-08:00'), '12/31/26');
  assert.equal(shortDate(''), '');
});

test('CSV: the printout columns plus student, email, topic and the reason an item does not count; BOM, quoting, formula guard', () => {
  const g = makeSisGas();
  const reply = topic(g, ['tg_moles1', 'tg_stoich'], { email: emails(P2)[8] });
  const rep = build(reply);
  const table = csvTable(rep, reply);
  assert.deepEqual(table[0], ['Student', 'Email', 'Topic', '#', 'Category', 'Assignment', 'Assigned', 'Correct', 'Of', 'Points', 'Max', 'Percent', 'Turned in', 'Due', 'Counts', 'Counts reason', 'Comment']);
  const rowsN = rep.pages.reduce((n, p) => n + p.rows.length, 0);
  assert.equal(table.length, rowsN + 1);
  for (const r of table.slice(1)) assert.equal(r.length, table[0].length);
  const text = toCsv(table);
  assert.ok(text.startsWith('﻿Student,Email,Topic,'));
  assert.ok(text.includes('\r\n'));
  const scored = table.find((r) => /^\d+\.\d\d$/.test(String(r[11])));
  assert.ok(scored, 'a scored row has a plain truncated percent');
  assert.match(scored[6], /^\d{4}-\d\d-\d\d$/);
  const evil = buildReport({ class: { name: 'C', period: '1' }, term: { label: 'S1' }, topics: [{ tagId: 't', name: 'T, "x"', color: 'gray' }],
    students: [{ email: 'a@x.test', name: '=HYPERLINK("x")', totals: {}, rows: [{ tagId: 't', itemId: 'i', title: '+cmd|calc', categoryId: 'cat_quizzes', status: 'scored', points: 1, max: 2, percent: 50, correct: 0, of: 1, counts: true, comment: 'a, "b"' }] }] }, { categories: CATS });
  const t = csvTable(evil, { students: [{ email: 'a@x.test', rows: [{ tagId: 't', itemId: 'i', points: 1, max: 2, percent: 50, correct: 0, of: 1 }] }] });
  assert.equal(t[1][0], "'=HYPERLINK(\"x\")");
  assert.equal(t[1][5], "'+cmd|calc");
  assert.match(toCsv(t), /"T, ""x"""/);
  assert.equal(csvFilename(build(topic(g, ['tg_moles1'], { email: emails(P2)[0] }))), 'chemsis-chemistry-fixture-p2-alfa-testerson-moles-semester-1.csv');
  assert.ok(!/ChemWorks/.test(csvFilename(rep)) || !/ChemistryWorks/.test(csvFilename(rep)));
});

test('markup escapes everything it prints', () => {
  const html = reportHtml(buildReport({ class: { name: '<b>C</b>', period: '1' }, term: { label: 'S1' }, generatedAt: '2026-12-12T20:00:00Z',
    topics: [{ tagId: 't', name: '<script>alert(1)</script>', color: 'gray', description: '<img src=x onerror=1>' }],
    students: [{ email: 'a@x.test', name: '<i>A</i>', totals: {}, rows: [{ tagId: 't', itemId: 'i"x', title: '<u>Q</u>', categoryId: 'cat_quizzes', status: 'scored', points: 1, max: 2, percent: 50, correct: 0, of: 1, counts: true, comment: '<a href=x>c</a>' }] }] }, { categories: CATS }));
  assert.ok(!/<script|<img src=x|<u>|<i>A|<a href=x|<b>C/.test(html.replace('<img class="sis-report__logo"', '')));
  assert.match(html, /&lt;script&gt;/);
});

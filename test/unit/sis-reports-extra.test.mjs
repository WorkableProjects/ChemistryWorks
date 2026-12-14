// The three class reports (Missing work, Grade distribution, Tutoring vs. grade): model, markup, CSV (js/views/sis/report/extra.js).
// Input is the seeded staff record, the same shape sisGetClass answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSisGas } from './helpers/sis-seed.mjs';
import { buildExtra, extraHtml, extraTable, extraFilename, bands } from '../../js/views/sis/report/extra.js';
import { reportHtml } from '../../js/views/sis/report/markup.js';
import { toCsv } from '../../js/views/sis/report/csv.js';
import { REPORT } from '../../js/views/sis/report/copy.js';

// Real sisGetClass replies (with the grade results), from the vm backend.
const g = makeSisGas();
const get = (id) => g.staff({ action: 'sisGetClass', classId: id });
const P2 = get('cl_fx0002'), P5 = get('cl_fx0005');
assert.equal(P2.result, 'success');
const recs = [P5, P2]; // out of order on purpose

test('letter bands read their ranges off the grade scale', () => {
  assert.deepEqual(bands().map((b) => [b.letter, b.range]), [
    ['A', '90% and up'], ['B', '80% to under 90%'], ['C', '70% to under 80%'], ['D', '60% to under 70%'], ['F', 'Under 60%'],
  ]);
});

test('Missing work: one section per class, rows are the missing scores, sorted by student', () => {
  const r = buildExtra('missing', recs, { allClasses: true });
  assert.deepEqual(r.sections.map((s) => s.classId), ['cl_fx0002', 'cl_fx0005'], 'classes by name, then period');
  for (const s of r.sections) {
    const rec = s.classId === 'cl_fx0002' ? P2 : P5;
    assert.equal(s.rows.length, rec.scores.filter((x) => x.status === 'missing').length);
    const names = s.rows.map((x) => x.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
    assert.ok(s.rows.every((x) => /^\d+$/.test(x.days) && /^\d{2}\/\d{2}\/\d{2}$/.test(x.dueText)));
  }
  const excused = P2.scores.filter((x) => x.status === 'excused').map((x) => x.email + x.itemId);
  assert.ok(excused.length > 0);
  const listed = new Set(r.sections.flatMap((s) => s.rows.map((x) => x.email + x.title)));
  for (const x of P2.scores.filter((y) => y.status === 'excused')) assert.ok(!listed.has(x.email + P2.items.find((i) => i.id === x.itemId).title), 'excused work is left out');
});

test('Grade distribution: counts add up to the roster, the bands follow the letters, "no grade yet" is its own row', () => {
  const r = buildExtra('distribution', [P2]);
  const s = r.sections[0];
  assert.equal(s.bands.reduce((n, b) => n + b.count, 0) + s.none, P2.students.length);
  const want = { A: 0, B: 0, C: 0, D: 0, F: 0, none: 0 };
  for (const st of P2.students) { const o = P2.results[st.email].overall; want[o.percent === null || o.letter === null || o.letter === '' ? 'none' : o.letter[0]]++; }
  assert.deepEqual(Object.fromEntries(s.bands.map((b) => [b.letter, b.count])), { A: want.A, B: want.B, C: want.C, D: want.D, F: want.F });
  assert.equal(s.none, want.none);
  assert.ok(s.none >= 1, 'the student with nothing counted');
  const html = extraHtml(r);
  assert.match(html, /90% and up/);
  assert.match(html, /No grade yet/);
  assert.equal((html.match(/class="sis-hist__bar"/g) || []).length, 6);
  assert.match(html, /<td class="num">\d+<\/td>/, 'counts are text, not only bars');
});

test('Tutoring vs. grade: attendance columns sit beside the grade and are never combined', () => {
  const r = buildExtra('tutoring', [P2]);
  const s = r.sections[0];
  const row = s.rows.find((x) => x.email === 'student03.p2@example.test');
  const t = P2.attendanceTotals[row.email];
  assert.deepEqual([row.present, row.late, row.absent, row.cancelled], [String(t.present), String(t.late), String(t.absent), String(t.cancelled)]);
  assert.ok(row.late === '2' || Number(row.late) >= 1);
  assert.match(row.grade, /^\d+\.\d\d% [A-F]/);
  assert.equal(s.rows.find((x) => x.email === 'student02.p2@example.test').grade, REPORT.dash, 'nothing counted: a dash, not 0%');
  const html = extraHtml(r);
  assert.match(html, /ChemSIS does not combine them/);
  assert.deepEqual([...html.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map((m) => m[1]), ['Student', 'Grade', 'Present', 'Late', 'Absent', 'Cancelled']);
});

test('markup: one page per class, the footer is on screen and in print, class names are escaped', () => {
  const evil = { ...P2, class: { ...P2.class, name: '<script>alert(1)</script>' } };
  const r = buildExtra('missing', [evil, P5], { allClasses: true });
  const html = reportHtml(r);
  assert.equal((html.match(/data-testid="sis-report-page"/g) || []).length, 2);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /sis-report__foot--print/);
  assert.equal((html.match(/ChemSIS tutoring view: not an official grade\./g) || []).length, 3, 'a screen footer per page and the repeating print footer');
  assert.match(html, /Printed Dec 12, 2026/);
  assert.match(html, /Page 2 of 2/);
});

test('CSV: header, a row per item, BOM, formulas neutralised; the file name has no mixed product names', () => {
  const r = buildExtra('missing', [P2]);
  const tbl = extraTable(r);
  assert.deepEqual(tbl[0], ['Class', 'Period', 'Student', 'Email', 'Assignment', 'Category', 'Due', 'Max', 'Days overdue']);
  assert.equal(tbl.length - 1, r.sections[0].rows.length);
  assert.ok(tbl.slice(1).every((row) => row.length === 9 && /^\d{4}-\d{2}-\d{2}$/.test(row[6])));
  const text = toCsv(tbl);
  assert.ok(text.startsWith('﻿Class,Period,Student'));
  const bad = buildExtra('missing', [{ ...P2, students: P2.students.map((s, i) => (i ? s : { ...s, name: '=HYPERLINK("x")' })) }]);
  const bad0 = extraTable(bad).find((row) => row[3] === P2.students[0].email);
  if (bad0) assert.ok(bad0[2].startsWith("'="));
  assert.equal(extraFilename(r), 'chemsis-missing-work-chemistry-fixture-p2-semester-1.csv');
  assert.equal(extraFilename(buildExtra('distribution', recs, { allClasses: true })), 'chemsis-grade-distribution-all-classes-semester-1.csv');
  const d = extraTable(buildExtra('distribution', [P2]));
  assert.equal(d.length, 1 + 6);
  assert.deepEqual(d[1].slice(2), ['A', '90% and up', d[1][4]]);
  const t = extraTable(buildExtra('tutoring', [P2]));
  assert.deepEqual(t[0], ['Class', 'Period', 'Student', 'Email', 'Percent', 'Letter', 'Present', 'Late', 'Absent', 'Cancelled']);
  assert.equal(t.length - 1, P2.students.length);
  assert.ok(t.slice(1).some((row) => row[4] === ''), 'ungraded student: blank percent');
});

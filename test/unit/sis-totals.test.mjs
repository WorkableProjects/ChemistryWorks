// ChemSIS Totals table (js/views/sis/parts/totals.js): rows come from the grade engine, so they can never disagree with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGrade, formatPoints } from '../../js/lib/sis/grade.js';
import { totalsRows } from '../../js/views/sis/parts/totals.js';
import { F } from './helpers/sis-seed.mjs';
import { engineInput } from '../../js/views/sis/profile/model.js';

const P2 = F.staff.cl_fx0002, SP = F.meta.special;
const resultOf = (email) => computeGrade(engineInput(P2, email));

test('layout follows the syllabus: group headings with combined weight, indented categories, ungrouped row, Total last', () => {
  const rows = totalsRows(resultOf('student01.p2@example.test'));
  assert.deepEqual(rows.map((r) => (r.kind === 'group' ? r.text : r.kind === 'category' ? (r.grouped ? '  ' : '') + r.name : 'Total')),
    ['Assessments (55%)', '  Unit Tests', '  Quizzes', 'Labs (30%)', '  CERs/Projects', '  Labs/Activities', 'Notebook/Engagement/Practice', 'Total']);
  assert.equal(rows.find((r) => r.name === 'Unit Tests').weightText, '35.00%');
});

test('every row matches computeGrade for all 36 students (points, max, perc, letter, total)', () => {
  for (const s of P2.students) {
    const g = resultOf(s.email), rows = totalsRows(g);
    const cats = rows.filter((r) => r.kind === 'category');
    assert.equal(cats.length, g.categories.length);
    for (const r of cats) {
      const c = g.categories.find((x) => x.id === r.id);
      assert.equal(r.percentText, c.active ? c.display : '—', s.email);
      assert.equal(r.letter, c.active ? c.letter : null);
      assert.equal(r.pointsText, c.active ? formatPoints(c.earned) : '—');
      assert.equal(r.maxText, c.active ? formatPoints(c.possible) : '—');
    }
    const t = rows[rows.length - 1];
    assert.equal(t.kind, 'total');
    assert.equal(t.percentText, g.empty ? '—' : g.display);
    assert.equal(t.letter, g.empty ? null : g.letter);
  }
});

test('a category with nothing counted shows dashes and the weights-in-use footnote', () => {
  const g = resultOf(SP.noCountedItems);
  const rows = totalsRows(g);
  const idle = rows.filter((r) => r.kind === 'category' && !r.active);
  assert.ok(idle.length > 0 || g.empty, 'fixture student has an uncounted category (or nothing at all)');
  for (const r of idle) assert.deepEqual([r.pointsText, r.maxText, r.percentText, r.letter], ['—', '—', '—', null]);
  const total = rows[rows.length - 1];
  if (!g.empty) assert.match(total.weightsText, /^Weights in use: \d+\.\d\d% of 100%$/);
});

test('exact total: no footnote when every category counts', () => {
  const full = P2.students.map((s) => resultOf(s.email)).find((g) => !g.empty && g.categories.every((c) => c.active));
  assert.ok(full, 'some student has every category counted');
  assert.equal(totalsRows(full).at(-1).weightsText, '');
});

test('categories regrouped in settings need no code change', () => {
  const input = engineInput(P2, 'student01.p2@example.test');
  input.categories = input.categories.map((c) => (c.id === 'cat_notebook' ? { ...c, group: 'Practice' } : c));
  const rows = totalsRows(computeGrade(input));
  assert.ok(rows.some((r) => r.kind === 'group' && r.text === 'Practice (15%)'));
});

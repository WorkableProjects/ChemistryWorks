// ChemSIS Assignments model (js/views/sis/assign/model.js): sorting, filters, release state, the manual item form, category plans.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TITLE_MAX, sortItems, needsCategoryCount, filterItems, releaseState, scoredCounts, emptyForm, formFor, validateForm, itemPayload, categoryPlan, undoGroups, categoryNameOf,
} from '../../js/views/sis/assign/model.js';

const F = JSON.parse(fs.readFileSync(new URL('../fixtures/sis/seed.json', import.meta.url), 'utf8'));
const rec = F.staff[Object.keys(F.staff)[0]];
const item = (id) => rec.items.find((i) => i.id === id);

test('sortItems: by due date, undated last, then title', () => {
  const out = sortItems([{ title: 'b', dueAt: '2026-10-02T23:59:00-07:00' }, { title: 'z' }, { title: 'a', dueAt: '2026-10-02' }, { title: 'c', dueAt: '2026-09-01' }]).map((i) => i.title);
  assert.deepEqual(out, ['c', 'a', 'b', 'z']);
  assert.deepEqual(sortItems(null), []);
});

test('needs-category count and filter match the fixture (2 items need a category)', () => {
  assert.equal(needsCategoryCount(rec.items), 2);
  assert.deepEqual(filterItems(rec.items, { needsOnly: true }).map((i) => i.id).sort(), ['it_prac', 'it_sheet']);
  assert.equal(filterItems(rec.items, {}).length, 17);
});

test('the needs-category filter only applies while something needs a category', () => {
  const done = rec.items.map((i) => ({ ...i, categoryId: i.categoryId || 'cat_quizzes' }));
  assert.equal(filterItems(done, { needsOnly: true }).length, 17);
});

test('source and search filters', () => {
  assert.equal(filterItems(rec.items, { source: 'cw' }).length, 8);
  assert.equal(filterItems(rec.items, { source: 'manual' }).length, 9);
  assert.deepEqual(filterItems(rec.items, { q: '  NOTEBOOK ' }).map((i) => i.id).sort(), ['it_nb1', 'it_nb2']);
  assert.equal(filterItems(rec.items, { q: 'zzz' }).length, 0);
});

test('releaseState: manual by flag; linked by how many scores are held back', () => {
  assert.equal(releaseState({ source: 'manual', released: true }), 'released');
  assert.equal(releaseState({ source: 'manual', released: false }), 'notReleased');
  assert.equal(releaseState({ source: 'cw' }, { unreleased: 0, scored: 5 }), 'released');
  assert.equal(releaseState({ source: 'cw' }, { unreleased: 3, scored: 5, excused: 0 }), 'partly');
  assert.equal(releaseState({ source: 'cw' }, { unreleased: 3, scored: 0, excused: 0 }), 'notReleased');
});

test('scoredCounts agrees with the fixture rows', () => {
  for (const it of rec.items) {
    const rows = rec.scores.filter((r) => r.itemId === it.id);
    const c = scoredCounts(rec, it.id);
    assert.equal(c.total, rows.length);
    assert.equal(c.scored, rows.filter((r) => r.status === 'scored').length, it.id);
  }
});

test('validateForm: title required and capped, points a non-negative number, due not before assigned', () => {
  const ok = { title: 'Lab 3', categoryId: '', points: '10', assignedAt: '', dueAt: '', released: true };
  assert.equal(validateForm(ok).ok, true);
  assert.equal(validateForm({ ...ok, title: '   ' }).errors.title, 'title');
  assert.equal(validateForm({ ...ok, title: 'x'.repeat(TITLE_MAX + 1) }).errors.title, 'titleLong');
  assert.equal(validateForm({ ...ok, title: 'x'.repeat(TITLE_MAX) }).ok, true);
  for (const bad of ['', 'abc', '-1', '1.234', '1e3']) assert.equal(validateForm({ ...ok, points: bad }).errors.points, 'points', bad);
  for (const good of ['0', '7.5', '.5', '100', '0.25']) assert.equal(validateForm({ ...ok, points: good }).ok, true, good);
  assert.equal(validateForm({ ...ok, points: '100001' }).errors.points, 'pointsBig');
  assert.equal(validateForm({ ...ok, assignedAt: '2026-10-05', dueAt: '2026-10-04' }).errors.order, 'order');
  assert.equal(validateForm({ ...ok, assignedAt: '2026-10-05', dueAt: '2026-10-05' }).ok, true);
});

test('formFor and itemPayload round trip; untouched dates keep their stored time', () => {
  const it = item('it_nb1');
  const form = formFor(it);
  assert.equal(form.title, 'Notebook check 1');
  assert.equal(form.dueAt, '2026-10-30');
  assert.equal(form.points, '10');
  const same = itemPayload(form, it);
  assert.equal(same.id, 'it_nb1');
  assert.equal(same.dueAt, it.dueAt, 'unchanged due date keeps its time of day');
  assert.equal(same.pointsPossible, 10);
  const moved = itemPayload({ ...form, dueAt: '2026-11-02', title: '  New  ', points: '0' }, it);
  assert.equal(moved.dueAt, '2026-11-02');
  assert.equal(moved.title, 'New');
  assert.equal(moved.pointsPossible, 0);
  const fresh = itemPayload({ ...emptyForm(), title: 'T', points: '5' });
  assert.ok(!('id' in fresh));
  assert.equal(fresh.released, true);
  assert.equal(fresh.categoryId, '');
});

test('categoryPlan skips items already in that category; undoGroups groups by old category', () => {
  const plan = categoryPlan(rec.items, ['it_prac', 'it_sheet', 'it_nb1', 'it_atoms'], 'cat_quizzes');
  assert.deepEqual(plan.map((p) => p.id).sort(), ['it_nb1', 'it_prac', 'it_sheet']);
  const groups = undoGroups(plan);
  assert.deepEqual(groups.find((g) => g.categoryId === '').ids.sort(), ['it_prac', 'it_sheet']);
  assert.deepEqual(groups.find((g) => g.categoryId === 'cat_notebook').ids, ['it_nb1']);
  assert.deepEqual(categoryPlan(rec.items, ['it_prac'], ''), []);
  assert.equal(categoryNameOf(rec.settings, 'cat_quizzes'), 'Quizzes');
  assert.equal(categoryNameOf(rec.settings, 'nope'), '');
});

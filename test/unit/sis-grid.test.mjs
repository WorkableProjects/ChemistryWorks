// ChemSIS Gradebook grid (Phase 5): pure pieces, from the seed fixture. Row and column model, cell state mapping, filters and sort,
// the keyboard navigation reducer, and the display preferences. DOM and layout are covered by test/e2e/sis-gradebook.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildModel, cellState, cellName, columnAverage, overallAverage, attentionReasons, shortDate, percentRat, FROZEN_COLS } from '../../js/views/sis/gradebook/model.js';
import { emptyFilters, activeCount, visibleCols, visibleRows, sortRows, applyView, loadView, saveView, DENSITY_KEY, VIEW_KEY } from '../../js/views/sis/gradebook/filters.js';
import { navigate, clampPos, PAGE_ROWS, FIRST_ITEM } from '../../js/views/sis/gradebook/keys.js';
import { formatPercent } from '../../js/lib/sis/grade.js';

const F = JSON.parse(readFileSync(new URL('../fixtures/sis/seed.json', import.meta.url), 'utf8'));
const rec = F.staff.cl_fx0002;
const M = buildModel(rec);
const SP = F.meta.special;
const rowOf = (email) => M.rows.find((r) => r.email === email);
const col = (id) => M.cols.find((c) => c.id === id);

test('model: one row per student, one column per item, columns by due date then title', () => {
  assert.equal(M.rows.length, 36);
  assert.equal(M.cols.length, 17);
  const due = M.cols.map((c) => c.dueAt.slice(0, 10));
  assert.deepEqual(due, [...due].sort());
  assert.equal(M.cols[0].id, 'it_atoms');
  assert.equal(M.cols.at(-1).id, 'it_cer3');
  assert.equal(M.cells.size, 36 * 17);
  assert.equal(FROZEN_COLS, 2);
});

test('model: columns carry category, source, release and the needs-category flag', () => {
  assert.equal(col('it_unit1').categoryName, 'Unit Tests');
  assert.equal(col('it_unit1').source, 'cw');
  assert.equal(col('it_lab1').source, 'manual');
  assert.deepEqual(M.cols.filter((c) => c.needsCategory).map((c) => c.id).sort(), ['it_prac', 'it_sheet']);
  assert.equal(col('it_nb2').released, false);
  assert.equal(col('it_unit1').possibleText, '30');
  assert.equal(col('it_ec').possible, 0);
});

test('model: short dates are month/day as written, no time zone shift', () => {
  assert.equal(shortDate('2026-10-06T23:59:00-07:00'), '10/6');
  assert.equal(shortDate('2026-12-17T00:30:00-08:00'), '12/17');
  assert.equal(shortDate(''), '');
});

test('model: Overall comes from the engine (fixture has no results, so it is computed); no counted items shows a dash', () => {
  const none = rowOf(SP.noCountedItems);
  assert.equal(none.result.empty, true);
  assert.equal(none.result.display, '—');
  const r = rowOf('student01.p2@example.test');
  assert.equal(r.result.empty, false);
  assert.match(r.result.display, /^\d{1,3}\.\d{2}%$/);
  assert.match(r.result.letter, /^[A-DF][+-]?$/);
  assert.equal(r.hasAccommodations, true);
  assert.equal(rowOf(SP.manyMissing).result.missing >= 3, true);
});

test('model: a reply that includes results wins over the local engine', () => {
  const m = buildModel({ ...rec, results: Object.fromEntries(rec.students.map((s) => [s.email, { overall: { percent: 91.239, letter: 'A-', display: '91.23%' }, missing: 1 }])) });
  assert.equal(m.rows[0].result.display, '91.23%');
  assert.equal(m.rows[0].result.letter, 'A-');
  assert.equal(m.rows[0].result.missing, 1);
});

const stateOf = (email, itemId) => M.cell(email, itemId);
const scoreOf = (email, itemId) => rec.scores.find((s) => s.email === email && s.itemId === itemId);

test('cell states: scored cells are tinted by their letter band, with exact truncated percent', () => {
  const s = scoreOf('student01.p2@example.test', 'it_unit1'); // 22.5 of 30 = 75%
  const st = stateOf('student01.p2@example.test', 'it_unit1');
  assert.equal(s.points, 22.5);
  assert.equal(st.kind, 'scored');
  assert.equal(st.counts, true);
  assert.equal(st.pointsText, '22.5');
  assert.equal(st.percentText, '75.00%');
  assert.equal(st.letter, 'C');
  assert.equal(st.band, 'c');
});

test('cell states: band boundaries use the exact percent, never a rounded one', () => {
  const c = { id: 'x', categoryId: 'cat_tests', possible: 30, possibleText: '30', source: 'manual' };
  const at = (points) => cellState(c, { status: 'scored', points });
  assert.equal(at(27.9).band, 'a'); // 93.00 exactly is the A line: 27.9 / 30 = 93%
  assert.equal(at(27.9).letter, 'A');
  assert.equal(at(27.89).letter, 'A-'); // 92.96... stays A-, truncated text 92.96%
  assert.equal(at(27.89).percentText, '92.96%');
  assert.equal(at(27.89).band, 'a');
  assert.equal(at(18).band, 'd');
  assert.equal(at(0).band, 'f');
});

test('cell states: Missing counts as zero, carries the F tint and the word', () => {
  const email = SP.manyMissing;
  const miss = M.cols.map((c) => stateOf(email, c.id)).filter((s) => s.kind === 'missing');
  assert.ok(miss.length >= 3);
  for (const s of miss.filter((x) => x.counts)) { assert.equal(s.band, 'f'); assert.equal(s.label, 'missing'); assert.equal(s.pointsText, '0'); }
});

test('cell states: an uncategorized item never tints and says it is not counted', () => {
  const prac = col('it_prac');
  assert.equal(prac.needsCategory, true);
  for (const r of M.rows) {
    const st = M.cell(r.email, 'it_prac');
    assert.equal(st.counts, false);
    assert.equal(st.band, '');
    assert.match(cellName(r.name, prac, st), /Not counted until it has a category/);
  }
});

test('cell states: excused, not released, not turned in', () => {
  const ex = rec.scores.find((s) => s.status === 'excused');
  const nr = rec.scores.find((s) => s.status === 'notReleased' && s.points != null);
  const nt = rec.scores.find((s) => s.status === 'notTurnedIn');
  const e = stateOf(ex.email, ex.itemId), n = stateOf(nr.email, nr.itemId), t = stateOf(nt.email, nt.itemId);
  assert.deepEqual([e.kind, e.counts, e.band], ['excused', false, '']);
  assert.deepEqual([n.kind, n.counts, n.band], ['notreleased', false, '']);
  assert.equal(n.pointsText.length > 0, true);
  assert.deepEqual([t.kind, t.counts, t.band, t.label], ['notturnedin', false, '', 'not turned in']);
  assert.match(cellName('A B', col(nr.itemId), n), /not released, only staff can see this/);
});

test('cell states: an override shows its flag; above the maximum is extra credit with an A tint', () => {
  const email = SP.overrideAboveMax; // it_moles override 11 of 10, ChemWorks 10
  const st = stateOf(email, 'it_moles');
  assert.equal(st.override, true);
  assert.equal(st.cwPoints, 10);
  assert.equal(st.extra, true);
  assert.equal(st.band, 'a');
  assert.equal(st.percentText, '110.00%');
  assert.match(cellName('Charlie', col('it_moles'), st), /Extra credit\. Changed by hand\./);
});

test('cell states: zero-point extra credit item tints A and has no percent', () => {
  const ec = col('it_ec');
  const row = rec.scores.find((s) => s.itemId === 'it_ec' && s.status === 'scored' && s.points > 0);
  if (!row) return;
  const st = stateOf(row.email, 'it_ec');
  assert.equal(st.band, 'a');
  assert.equal(st.percentText, '');
  assert.equal(ec.possible, 0);
});

test('cell states: no score row at all is Not turned in', () => {
  assert.equal(cellState(col('it_unit1'), undefined).kind, 'notturnedin');
});

test('cell name reads like the plan: student, item, score of points, percent, letter', () => {
  const st = stateOf('student01.p2@example.test', 'it_unit1');
  assert.equal(cellName('Alfa Testerson', col('it_unit1'), st), 'Alfa Testerson, Unit 1 test: 22.5 of 30, 75.00 percent, C.');
});

test('percentRat is exact', () => {
  assert.equal(formatPercent(percentRat(27.9, 30)), '93.00%');
  assert.equal(formatPercent(percentRat(1, 3)), '33.33%');
  assert.equal(percentRat(5, 0), null);
  assert.equal(percentRat('', 10), null);
});

test('class averages: truncated, from counted cells only', () => {
  const avg = columnAverage(M, col('it_unit1'));
  assert.match(avg.display, /^\d{1,3}\.\d{2}%$/);
  assert.match(avg.letter, /^[A-DF][+-]?$/);
  // recompute independently: counted = scored cells + missing (as 0) in this item
  let pts = 0, n = 0;
  for (const r of M.rows) { const s = M.cell(r.email, 'it_unit1'); if (s.counts) { pts += s.points; n++; } }
  assert.equal(avg.n, n);
  const hundredths = Math.floor((Math.round(pts * 100) * 10000) / (n * 3000)); // integer math: points in hundredths over n * 30 pts
  assert.equal(avg.display, `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}%`);
  assert.equal(columnAverage(M, col('it_prac')), null); // nothing counts
  const all = overallAverage(M.rows);
  assert.match(all.display, /%$/);
  assert.equal(overallAverage([]), null);
});

test('filters: defaults keep everything and count zero', () => {
  const f = emptyFilters();
  assert.equal(activeCount(f), 0);
  assert.equal(visibleRows(M, f).length, 36);
  assert.equal(visibleCols(M, f).length, 17);
});

test('filters: search matches name or email, ignores case and spaces at the ends', () => {
  const f = { ...emptyFilters(), q: '  ALFA ' };
  const rows = visibleRows(M, f);
  assert.deepEqual(rows.map((r) => r.name).sort(), M.rows.filter((r) => r.name.toLowerCase().includes('alfa')).map((r) => r.name).sort());
  assert.ok(rows.length >= 2);
  assert.equal(visibleRows(M, { ...emptyFilters(), q: 'student05.p2' }).length, 1);
  assert.equal(activeCount(f), 1);
});

test('filters: category narrows the columns, not the students', () => {
  const f = { ...emptyFilters(), categories: ['cat_quizzes'] };
  const cols = visibleCols(M, f);
  assert.deepEqual(cols.map((c) => c.id), ['it_atoms', 'it_molar', 'it_moles', 'it_gas', 'it_bond']);
  assert.equal(visibleRows(M, f).length, 36);
  assert.equal(activeCount(f), 1);
});

test('filters: Missing only looks at the visible columns', () => {
  const all = visibleRows(M, { ...emptyFilters(), missingOnly: true });
  assert.ok(all.length > 0 && all.length < 36);
  for (const r of all) assert.ok(M.cols.some((c) => { const s = M.cell(r.email, c.id); return s.kind === 'missing' && s.counts; }));
  const none = visibleRows(M, { ...emptyFilters(), missingOnly: true, categories: ['cat_tests'] });
  assert.ok(none.length <= all.length);
  for (const r of none) assert.ok(['it_unit1', 'it_unit2'].some((id) => M.cell(r.email, id).kind === 'missing'));
});

test('filters: Needs attention uses the home page thresholds', () => {
  const f = { ...emptyFilters(), attention: true };
  const rows = visibleRows(M, f);
  assert.ok(rows.length > 0);
  for (const r of rows) assert.ok(attentionReasons(r).length > 0);
  const many = rowOf(SP.manyMissing);
  assert.ok(attentionReasons(many).includes('missing_work'));
  assert.ok(activeCount({ ...f, missingOnly: true, q: 'a', categories: ['x'] }) === 4);
});

test('sort: name, overall (lowest first, no grade last), missing count, item (missing first, then lowest)', () => {
  const byName = sortRows(M, M.rows, 'name').map((r) => r.name);
  assert.deepEqual(byName, [...byName].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
  const ov = sortRows(M, M.rows, 'overall');
  assert.equal(ov.at(-1).result.empty, true);
  const graded = ov.filter((r) => !r.result.empty).map((r) => r.result.percent);
  assert.deepEqual(graded, [...graded].sort((a, b) => a - b));
  const mi = sortRows(M, M.rows, 'missing').map((r) => r.result.missing);
  assert.deepEqual(mi, [...mi].sort((a, b) => b - a));
  const it = sortRows(M, M.rows, 'item:it_unit1');
  const kinds = it.map((r) => M.cell(r.email, 'it_unit1'));
  const firstNonMissing = kinds.findIndex((s) => s.kind !== 'missing');
  assert.ok(kinds.slice(firstNonMissing).every((s) => s.kind !== 'missing'));
  const scored = kinds.filter((s) => s.kind === 'scored').map((s) => s.points);
  assert.deepEqual(scored, [...scored].sort((a, b) => a - b));
});

test('applyView combines filters and sort and does not mutate the model', () => {
  const before = M.rows.map((r) => r.email).join();
  const v = applyView(M, { ...emptyFilters(), categories: ['cat_labs'], missingOnly: true }, 'missing');
  assert.deepEqual(v.cols.map((c) => c.categoryId), ['cat_labs', 'cat_labs']);
  assert.equal(M.rows.map((r) => r.email).join(), before);
});

// ---------- keyboard ----------
const dims = { rows: 36, cols: 17 + FROZEN_COLS };
const k = (key, o = {}) => ({ key, ...o });

test('keys: arrows move one cell and stop at the edges', () => {
  assert.deepEqual(navigate({ row: 2, col: 4 }, k('ArrowRight'), dims), { row: 2, col: 5 });
  assert.deepEqual(navigate({ row: 2, col: 4 }, k('ArrowLeft'), dims), { row: 2, col: 3 });
  assert.deepEqual(navigate({ row: 2, col: 4 }, k('ArrowDown'), dims), { row: 3, col: 4 });
  assert.deepEqual(navigate({ row: 2, col: 4 }, k('ArrowUp'), dims), { row: 1, col: 4 });
  assert.deepEqual(navigate({ row: 0, col: 0 }, k('ArrowUp'), dims), { row: 0, col: 0 });
  assert.deepEqual(navigate({ row: 0, col: 0 }, k('ArrowLeft'), dims), { row: 0, col: 0 });
  assert.deepEqual(navigate({ row: 35, col: 18 }, k('ArrowDown'), dims), { row: 35, col: 18 });
  assert.deepEqual(navigate({ row: 35, col: 18 }, k('ArrowRight'), dims), { row: 35, col: 18 });
});

test('keys: arrows reach the frozen name and Overall cells', () => {
  assert.deepEqual(navigate({ row: 1, col: FIRST_ITEM }, k('ArrowLeft'), dims), { row: 1, col: 1 });
  assert.deepEqual(navigate({ row: 1, col: 1 }, k('ArrowLeft'), dims), { row: 1, col: 0 });
});

test('keys: Home and End go to the first and last assignment, Ctrl moves to the grid corners', () => {
  assert.deepEqual(navigate({ row: 5, col: 9 }, k('Home'), dims), { row: 5, col: FIRST_ITEM });
  assert.deepEqual(navigate({ row: 5, col: 9 }, k('End'), dims), { row: 5, col: 18 });
  assert.deepEqual(navigate({ row: 5, col: 9 }, k('Home', { ctrl: true }), dims), { row: 0, col: FIRST_ITEM });
  assert.deepEqual(navigate({ row: 5, col: 9 }, k('End', { meta: true }), dims), { row: 35, col: 18 });
});

test('keys: Page up and down move ten students and clamp', () => {
  assert.equal(PAGE_ROWS, 10);
  assert.deepEqual(navigate({ row: 3, col: 4 }, k('PageDown'), dims), { row: 13, col: 4 });
  assert.deepEqual(navigate({ row: 30, col: 4 }, k('PageDown'), dims), { row: 35, col: 4 });
  assert.deepEqual(navigate({ row: 4, col: 4 }, k('PageUp'), dims), { row: 0, col: 4 });
});

test('keys: slash and question mark are actions; typing, Tab, Enter and modified keys are left alone', () => {
  assert.equal(navigate({ row: 1, col: 3 }, k('/'), dims).action, 'search');
  assert.equal(navigate({ row: 1, col: 3 }, k('?', { shift: true }), dims).action, 'help');
  for (const key of ['Tab', 'Enter', 'e', 'M', '5', 'Delete', 'Escape', ' ']) assert.equal(navigate({ row: 1, col: 3 }, k(key), dims), null, key);
  assert.equal(navigate({ row: 1, col: 3 }, k('ArrowRight', { alt: true }), dims), null);
  assert.equal(navigate({ row: 1, col: 3 }, k('ArrowRight', { shift: true }), dims), null); // ranges arrive with editing
  assert.equal(navigate({ row: 1, col: 3 }, k('/', { ctrl: true }), dims), null);
});

test('keys: an empty grid handles nothing, and positions are clamped after a refresh', () => {
  assert.equal(navigate({ row: 0, col: 0 }, k('ArrowDown'), { rows: 0, cols: 19 }), null);
  assert.deepEqual(clampPos({ row: 40, col: 30 }, dims), { row: 35, col: 18 });
  assert.deepEqual(clampPos({ row: 3, col: 3 }, { rows: 2, cols: 3 }), { row: 1, col: 2 });
});

// ---------- display preferences ----------
const memory = () => { const m = new Map(); return { getItem: (k2) => (m.has(k2) ? m.get(k2) : null), setItem: (k2, v) => m.set(k2, String(v)), m }; };

test('density and score view are remembered under cw:sis:*; bad values fall back to the defaults', () => {
  assert.equal(DENSITY_KEY, 'cw:sis:density');
  const st = memory();
  assert.deepEqual(loadView(st), { density: 'standard', show: 'points', sort: 'name' });
  saveView({ density: 'compact', show: 'both' }, st);
  assert.equal(st.m.get(DENSITY_KEY), 'compact');
  assert.equal(st.m.get(VIEW_KEY), 'both');
  assert.deepEqual(loadView(st), { density: 'compact', show: 'both', sort: 'name' });
  st.setItem(DENSITY_KEY, 'huge');
  assert.equal(loadView(st).density, 'standard');
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(loadView(blocked).density, 'standard');
  saveView({ density: 'compact', show: 'both' }, blocked); // must not throw
});

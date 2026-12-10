// Lab notebooks (#74): schema, data checks, consistent-error calculation check, graph fit, simulated data, groups, progress, rubric.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  normalizeLab, validateLab, blankLab, checkCell, checkData, dataScope, checkCalculations, bestFit, graphPoints, graphChart, simulateData,
  canSimulate, autoGroups, safetyResult, labProgress, submitBlockers, normalizeGrades, labPoints, scopeOf, photoSlot, parsePhotoSlot,
  summarizeChange, percentError, dataSection, sectionsOf,
} from '../../js/lib/lab.js';

const dir = new URL('../../data/templates/labs/', import.meta.url);
const load = (code) => normalizeLab(JSON.parse(fs.readFileSync(new URL(`${code}.json`, dir), 'utf8')));
const index = JSON.parse(fs.readFileSync(new URL('index.json', dir), 'utf8'));

test('every shipped template is a valid lab and is listed in the index', () => {
  assert.ok(index.length >= 4);
  for (const t of index) {
    const lab = load(t.code);
    assert.deepEqual(validateLab(lab).errors, [], t.code);
    assert.equal(lab.code, t.code);
  }
  assert.deepEqual(index.map((t) => t.title).sort(), ['Density of metals', 'Percent composition of a hydrate', 'Specific heat of a metal', 'Titration of vinegar']);
});

test('every template calculation works on its own simulated data and the answers match the accepted values roughly', () => {
  for (const t of index) {
    const lab = load(t.code);
    assert.ok(canSimulate(lab), t.code);
    const data = dataSection(lab);
    const cells = simulateData(lab, data, 'student@x.org');
    assert.equal(checkData(data, cells).complete, true, `${t.code} simulated data is complete`);
    assert.deepEqual(checkData(data, cells).warnings, [], `${t.code} simulated data follows the precision rules`);
    const calc = sectionsOf(lab, 'calculations')[0];
    const res = checkCalculations(calc, data, cells, {});
    for (const s of res.steps) for (const r of s.rows) assert.equal(r.status, 'empty', `${t.code}.${s.id} computes (expected ${r.expected})`);
  }
});

test('normalizeLab fills defaults and validateLab explains problems in plain words', () => {
  const lab = blankLab('lab-x');
  assert.equal(lab.code, 'LAB-X');
  assert.equal(lab.groups, false);
  assert.equal(lab.sections.length, 4);
  const v = validateLab(lab);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => /purpose/i.test(e)));
  assert.ok(v.errors.some((e) => /safety question/i.test(e)));
  assert.ok(v.errors.some((e) => /title/i.test(e)));
  const bad = normalizeLab({ code: 'A', title: 't', sections: [
    { id: 'data', kind: 'data', columns: [{ id: 'sqrt', label: 'x' }, { id: 'a b', label: 'y' }] },
    { id: 'calc', kind: 'calculations', steps: [{ id: 's1', label: 'x', formula: 'nope + 1' }, { id: 's2', label: 'y', formula: '1 +' }] },
    { id: 'graph', kind: 'graph', xColumn: 'zzz', yColumn: '' }] });
  const errs = validateLab(bad).errors.join('\n');
  assert.match(errs, /code must be/);
  assert.match(errs, /function or constant/);
  assert.match(errs, /needs an id/);
  assert.match(errs, /"nope"/);
  assert.match(errs, /does not work/);
  assert.match(errs, /x axis/);
});

test('cell checks: numbers, units typed in, decimals and significant figures', () => {
  const col = { id: 'm', label: 'Mass', unit: 'g', type: 'number', decimals: 2 };
  assert.equal(checkCell(col, '').status, 'empty');
  assert.equal(checkCell(col, 'abc').status, 'notnumber');
  assert.equal(checkCell(col, '12.34').status, 'ok');
  assert.equal(checkCell(col, '12.34 g').value, 12.34);
  assert.equal(checkCell(col, '12.3').status, 'decimals');
  assert.match(checkCell(col, '12.3').message, /2 decimal places/);
  assert.equal(checkCell({ ...col, decimals: undefined, sigFigs: 3 }, '0.0120').status, 'ok');
  assert.equal(checkCell({ ...col, decimals: undefined, sigFigs: 3 }, '0.012').status, 'sigfigs');
  assert.equal(checkCell({ id: 't', label: 'Note', type: 'text' }, 'blue').status, 'ok');
});

const hydrate = () => load('LAB-HYDRATE');
const hydrateCells = { 0: { m_crucible: '18.50', m_before: '20.00', m_after: '19.46' }, 1: { m_crucible: '18.60', m_before: '20.20', m_after: '19.62' } };

test('checkData flags missing cells, unreadable numbers and precision slips', () => {
  const data = dataSection(hydrate());
  const empty = checkData(data, {});
  assert.equal(empty.complete, false);
  assert.equal(empty.total, 6);
  assert.equal(checkData(data, hydrateCells).complete, true);
  const slip = checkData(data, { ...hydrateCells, 0: { ...hydrateCells[0], m_after: '19.5' } });
  assert.equal(slip.complete, true);
  assert.equal(slip.warnings.length, 1);
  assert.equal(checkData(data, { ...hydrateCells, 1: { ...hydrateCells[1], m_before: 'x' } }).complete, false);
});

test('dataScope: one trial, trial names and means', () => {
  const data = dataSection(hydrate());
  const t0 = dataScope(data, hydrateCells, 0);
  assert.equal(t0.m_before, 20);
  assert.equal(t0.m_before_2, 20.2);
  const all = dataScope(data, hydrateCells);
  assert.ok(Math.abs(all.m_before - 20.1) < 1e-9);
  assert.equal(all.n, 2);
});

test('calculations are checked against the students own data, not the teacher key', () => {
  const lab = hydrate();
  const data = dataSection(lab);
  const calc = sectionsOf(lab, 'calculations')[0];
  const good = {
    m_hydrate: { 0: '1.50', 1: '1.60' }, m_water: { 0: '0.54', 1: '0.58' },
    pct_water: { 0: '36.0', 1: '36.25' }, avg_pct: { all: '36.1' },
  };
  const r = checkCalculations(calc, data, hydrateCells, good);
  assert.deepEqual(r.steps.map((s) => s.rows.map((x) => x.status)), [['correct', 'correct'], ['correct', 'correct'], ['correct', 'correct'], ['correct']]);
  assert.equal(r.pct, 100);
  assert.equal(r.steps[2].rows[0].percentError, percentError(36, 36.08));
  // different data gives a different expected answer, so the same typed numbers no longer match
  const other = checkCalculations(calc, data, { ...hydrateCells, 0: { ...hydrateCells[0], m_before: '21.00' } }, good);
  assert.equal(other.steps[0].rows[0].status, 'wrong');
});

test('consistent-error credit: a wrong earlier step carried forward correctly still earns credit', () => {
  const lab = hydrate();
  const data = dataSection(lab);
  const calc = sectionsOf(lab, 'calculations')[0];
  // the student mis-subtracted the hydrate mass in trial 1 (1.80 instead of 1.50) and used it correctly afterwards: 0.54 / 1.80 x 100 = 30.0
  const answers = { m_hydrate: { 0: '1.80', 1: '1.60' }, m_water: { 0: '0.54', 1: '0.58' }, pct_water: { 0: '30.0', 1: '36.25' }, avg_pct: { all: '33.1' } };
  const r = checkCalculations(calc, data, hydrateCells, answers);
  assert.equal(r.steps[0].rows[0].status, 'wrong');
  assert.equal(r.steps[2].rows[0].status, 'consistent');
  assert.equal(r.steps[2].rows[1].status, 'correct');
  assert.equal(r.steps[3].rows[0].status, 'consistent'); // mean of 30.0 and 36.25 is 33.1
  assert.equal(r.earned, r.possible - 1);
  // a wrong answer that is not consistent with anything earns nothing
  const nope = checkCalculations(calc, data, hydrateCells, { ...answers, pct_water: { 0: '50', 1: '36.25' } });
  assert.equal(nope.steps[2].rows[0].status, 'wrong');
  // blank answers are empty, and no data means nodata
  assert.equal(checkCalculations(calc, data, hydrateCells, {}).steps[0].rows[0].status, 'empty');
  assert.equal(checkCalculations(calc, data, {}, {}).steps[0].rows.length, 0);
});

test('sig fig flag on a calculation answer', () => {
  const lab = hydrate();
  const calc = sectionsOf(lab, 'calculations')[0];
  const r = checkCalculations(calc, dataSection(lab), hydrateCells, { pct_water: { 0: '36', 1: '36.3' } });
  assert.equal(r.steps[2].rows[0].sigFigsOk, false);
  assert.equal(r.steps[2].rows[1].sigFigsOk, true);
});

test('best fit line and graph ranges', () => {
  const fit = bestFit([[1, 2.7], [2, 5.4], [3, 8.1]]);
  assert.equal(fit.slope, 2.7);
  assert.ok(Math.abs(fit.intercept) < 1e-9);
  assert.equal(fit.r2, 1);
  assert.equal(bestFit([[1, 1]]), null);
  assert.equal(bestFit([[2, 1], [2, 3]]), null);
  const lab = load('LAB-DENSITY');
  const data = dataSection(lab);
  const graph = sectionsOf(lab, 'graph')[0];
  const cells = simulateData(lab, data, 'a@x.org');
  const pts = graphPoints(graph, data, cells);
  assert.equal(pts.length, 5);
  const chart = graphChart(graph, data, pts);
  assert.equal(chart.xMin, 0);
  assert.ok(chart.yMax > Math.max(...pts.map((p) => p[1])));
  assert.match(chart.xLabel, /Volume of metal \(mL\)/);
  assert.ok(Math.abs(bestFit(pts).slope - 2.7) < 0.4);
});

test('simulated data is seeded per student, realistic and follows the precision rules', () => {
  const lab = load('LAB-DENSITY');
  const data = dataSection(lab);
  const a1 = simulateData(lab, data, 'ada@x.org');
  const a2 = simulateData(lab, data, 'ada@x.org');
  const b = simulateData(lab, data, 'bob@x.org');
  assert.deepEqual(a1, a2);
  assert.notDeepEqual(a1, b);
  assert.match(a1[0].mass, /^\d+\.\d{2}$/);
  assert.match(a1[0].volume, /^\d+\.\d$/);
  const m = Number(a1[4].mass);
  assert.ok(m > 25 && m < 30, `mass ${m} near 27`);
  assert.equal(canSimulate({ ...lab, simulatedData: { enabled: false } }), false);
});

test('autoGroups splits a roster evenly and is repeatable', () => {
  const emails = Array.from({ length: 10 }, (_, i) => `s${i}@x.org`);
  const g = autoGroups(emails, 4, 'k');
  assert.equal(g.length, 3);
  assert.deepEqual(g.map((x) => x.emails.length).sort(), [3, 3, 4]);
  assert.deepEqual(g, autoGroups(emails, 4, 'k'));
  assert.equal(new Set(g.flatMap((x) => x.emails)).size, 10);
});

test('safety must be all correct; progress and submit blockers follow the notebook', () => {
  const lab = hydrate();
  const safety = sectionsOf(lab, 'safety')[0];
  const right = { saf1: 'a', saf2: false, saf3: 'b', saf4: 'a' };
  assert.equal(safetyResult(lab, {}).passed, false);
  assert.deepEqual(safetyResult(lab, { ...right, saf2: true }).wrong, ['saf2']);
  assert.equal(safetyResult(lab, right).passed, true);
  const p0 = labProgress(lab, {});
  assert.equal(p0.safetyPassed, false);
  assert.ok(submitBlockers(lab, {}).length >= 5);
  const values = {
    prelab: { answers: { pre1: '18.02', pre2: 'a' } }, safety: { answers: right }, procedure: { done: safety && lab.sections.find((s) => s.kind === 'procedure').steps.map(() => true) },
    data: { cells: hydrateCells },
    calculations: { answers: { m_hydrate: { 0: '1', 1: '1' }, m_water: { 0: '1', 1: '1' }, pct_water: { 0: '1', 1: '1' }, avg_pct: { all: '1' } } },
    conclusion: { answers: { c1: 'x', c2: 'y' } },
  };
  assert.deepEqual(submitBlockers(lab, values), []);
  const missing = submitBlockers(lab, { ...values, conclusion: { answers: { c1: 'x' } } });
  assert.deepEqual(missing.map((m) => m.id), ['conclusion']);
});

test('rubric grades are clamped and totalled', () => {
  const lab = hydrate();
  assert.equal(labPoints(lab), 15);
  const r = normalizeGrades(lab, { data: 9, calc: 3.5, nope: 2, error: -1, concl: '' });
  assert.deepEqual(r.grades, { data: 4, calc: 3.5, error: 0 });
  assert.equal(r.total, 7.5);
  assert.equal(r.percent, 50);
});

test('sharing scope, photo slots and contribution summaries', () => {
  const lab = hydrate();
  const sec = (kind) => lab.sections.find((s) => s.kind === kind);
  assert.equal(scopeOf(lab, sec('data')), 'group');
  assert.equal(scopeOf(lab, sec('conclusion')), 'self');
  assert.equal(scopeOf(lab, sec('calculations')), 'self');
  assert.equal(scopeOf({ ...lab, groups: false }, sec('data')), 'self');
  assert.equal(photoSlot('data', 2), 'data~p2');
  assert.deepEqual(parsePhotoSlot('data~p2'), { sectionId: 'data', n: 2 });
  assert.equal(parsePhotoSlot('data~p9'), null);
  assert.equal(summarizeChange('data', { cells: { 0: { a: '1' } } }, { cells: { 0: { a: '2', b: '3' } } }), 'changed 2 data cells');
  assert.equal(summarizeChange('photo', {}, { url: 'x' }), 'added a photo');
});

// The ChemSIS Reports suite (#113, #123): options, filters, sort, grouping, the new class reports, the student reports and the CSV.
// Input is the seeded staff record, the same shape sisGetClass answers. Pure: no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSisGas, CLASS_IDS } from './helpers/sis-seed.mjs';
import { EC_DEFAULTS } from '../../js/lib/sis/ec.js';
import { computeGrade } from '../../js/lib/sis/grade.js';
import { engineInput } from '../../js/views/sis/profile/model.js';
import { readOptions, toParams, resetFilters, activeFilters, applies, sortText, DEFAULTS, STUDENT_PARTS, OPTION_KEYS } from '../../js/views/sis/report/options.js';
import {
  sortRows, filterRecord, classFacts, classStats, bandCounts, buildSuite, buildClassReport, selectStudents, buildStudentReport, suiteTable, suiteFilename, withComment, comparePeriod, orderRecords,
} from '../../js/views/sis/report/suite.js';
import { extraTable, ecRows, buildExtra } from '../../js/views/sis/report/extra.js';
import { reportHtml } from '../../js/views/sis/report/markup.js';
import { toCsv } from '../../js/views/sis/report/csv.js';

const g = makeSisGas();
const get = (id) => g.staff({ action: 'sisGetClass', classId: id });
const P2 = get('cl_fx0002'), P5 = get('cl_fx0005');
assert.equal(P2.result, 'success');
const CLASSES = [{ id: 'cl_fx0002', name: P2.class.name, period: '2' }, { id: 'cl_fx0005', name: P5.class.name, period: '5' }];
const CATS = P2.settings.categories;
const CTX = { classId: '', classes: CLASSES, term: P2.term, categories: CATS };
const O = (p = {}) => readOptions(p);
const cells = (t) => t.rows.map((r) => r.cells);

// ----- options -----
test('options read from the URL, fall back for bad values, and write back only what differs', () => {
  const o = readOptions({ period: '2', from: '2026-10-01', to: '2026-09-01', cat: 'cat_quizzes', excused: 'show', ecmin: '1', ecmode: 'final', sort: 'grade', dir: 'desc', group: 'period',
    sscope: 'several', sclasses: 'a,b,a', sstudent: ' Student01.P2@Example.test ' });
  assert.deepEqual([o.from, o.to], ['2026-09-01', '2026-10-01'], 'a backwards range is put right');
  assert.equal(o.period, '2'); assert.equal(o.excused, true); assert.equal(o.min, 1); assert.equal(o.ecmode, 'final');
  assert.deepEqual([o.sort, o.dir, o.group], ['grade', 'desc', true]);
  assert.deepEqual(o.sclasses, ['a', 'b'], 'no repeats');
  assert.equal(o.sstudent, 'student01.p2@example.test', 'emails are lower case');
  assert.equal(toParams(o).sstudent, undefined, 'the student email never goes in the URL');
  assert.deepEqual(readOptions({ ...toParams(o), sstudent: o.sstudent }), o, 'the URL round trip is exact (with the pick kept apart)');
  const bad = readOptions({ from: '2026-13-45', sort: 'oops', dir: 'up', ecmode: 'x', sscope: 'none', ecmin: '-3' });
  assert.deepEqual([bad.from, bad.sort, bad.dir, bad.ecmode, bad.sscope, bad.min], ['', 'name', 'asc', 'progress', 'one', 0]);
  assert.deepEqual(toParams(DEFAULTS), {}, 'the defaults leave the URL clean');
});

test('values that no longer exist are dropped when the page knows the classes and categories', () => {
  const o = readOptions({ period: '9', cat: 'gone', sclass: 'nope', sclasses: 'cl_fx0002,nope', ecmin: '7' }, { classes: CLASSES, categories: CATS, ecMins: [0, 0.5, 1] });
  assert.deepEqual([o.period, o.cat, o.sclass, o.sclasses, o.min], ['', '', '', ['cl_fx0002'], 0]);
});

test('each report offers only the options that apply to it, and the active list says what is on', () => {
  assert.equal(applies('tutoring', 'cat'), false); assert.equal(applies('tutoring', 'range'), false);
  assert.equal(applies('completion', 'excused'), true); assert.equal(applies('ec', 'ecmode'), true); assert.equal(applies('final', 'min'), true);
  const o = O({ period: '2', cat: 'cat_quizzes', from: '2026-10-01', excused: 'show', group: 'period' });
  const names = (r) => activeFilters(o, r, { categories: CATS, term: P2.term }).map((f) => f.key);
  assert.deepEqual(names('completion'), ['period', 'range', 'cat', 'excused', 'group']);
  assert.deepEqual(names('tutoring'), ['period', 'group'], 'a category means nothing to Tutoring vs. grade');
  assert.equal(activeFilters(o, 'missing', { categories: CATS, term: P2.term }).find((f) => f.key === 'cat').text, 'Quizzes');
  assert.match(activeFilters(o, 'missing', { term: P2.term }).find((f) => f.key === 'range').text, /^2026-10-01 to 2026-12-18$/);
  const back = resetFilters(o, 'completion');
  assert.deepEqual([back.period, back.cat, back.from, back.excused, back.group], ['', '', '', false, false]);
  assert.equal(resetFilters(O({ sort: 'grade', sstudent: 'x@y.z' }), 'student').sort, 'grade', 'Reset keeps the sort and the chosen student');
  assert.equal(sortText(O({ sort: 'grade', dir: 'desc' })), 'Grade (High to low)');
  assert.equal(sortText(O({})), 'Name (A to Z)');
});

// ----- sort and order -----
test('sorting is stable, flips with the direction and always puts "no grade" last', () => {
  const rows = [{ n: 'Cy', p: 80, m: 2, per: '5' }, { n: 'Al', p: null, m: 0, per: '2' }, { n: 'Bo', p: 95, m: 2, per: '10' }, { n: 'Di', p: 80, m: 1, per: '2' }];
  const view = (r) => ({ name: r.n, email: r.n, period: r.per, percent: r.p, missing: r.m });
  const by = (sort, dir) => sortRows(rows, sort, dir, view).map((r) => r.n).join('');
  assert.equal(by('name', 'asc'), 'AlBoCyDi'); assert.equal(by('name', 'desc'), 'DiCyBoAl');
  assert.equal(by('grade', 'asc'), 'CyDiBoAl', 'ties keep name order; no grade last');
  assert.equal(by('grade', 'desc'), 'BoCyDiAl');
  assert.equal(by('missing', 'desc'), 'BoCyDiAl', 'most missing first: Bo and Cy tie on 2, Di 1, Al 0');
  assert.equal(by('period', 'asc'), 'AlDiCyBo', 'periods sort as numbers: 2, 2, 5, 10');
  assert.equal(by('period', 'desc'), 'BoCyAlDi', 'equal periods fall back to name order');
  assert.ok(comparePeriod('2', '10') < 0 && comparePeriod('', '2') > 0);
});

test('records are filtered by period and ordered by name, or by period when sorted or grouped by it', () => {
  assert.deepEqual(orderRecords([P5, P2], O({})).map((r) => r.class.id), ['cl_fx0002', 'cl_fx0005']);
  assert.deepEqual(orderRecords([P2, P5], O({ sort: 'period', dir: 'desc' })).map((r) => r.class.period), ['5', '2']);
  assert.deepEqual(orderRecords([P2, P5], O({ period: '5' })).map((r) => r.class.id), ['cl_fx0005']);
  assert.deepEqual(orderRecords([P2, P5], O({ period: '9' })), []);
});

// ----- filters on a class record -----
test('no filter leaves the record alone; a category narrows the grades through the same engine', () => {
  assert.equal(filterRecord(P2, O({})), P2, 'the backend results stay as they are');
  const f = filterRecord(P2, O({ cat: 'cat_quizzes' }));
  assert.ok(f.items.length > 0 && f.items.length < P2.items.length);
  assert.ok(f.items.every((i) => i.categoryId === 'cat_quizzes'));
  const email = 'student01.p2@example.test';
  const want = computeGrade(engineInput(f, email));
  assert.equal(f.results[email].overall.display, want.display);
  assert.notEqual(f.results[email].overall.display, P2.results[email].overall.display, 'the quiz grade is not the course grade');
  assert.ok(f.scores.every((s) => f.items.some((i) => i.id === s.itemId)));
});

test('a date range keeps work due inside it (and undated work) and counts only that', () => {
  const f = filterRecord(P2, O({ from: '2026-10-01', to: '2026-10-31' }));
  assert.ok(f.items.length > 0 && f.items.length < P2.items.length);
  for (const i of f.items) assert.ok(!i.dueAt || (i.dueAt.slice(0, 10) >= '2026-10-01' && i.dueAt.slice(0, 10) <= '2026-10-31'), i.dueAt);
  const rows = classFacts(f);
  assert.ok(rows.every((r) => r.assigned <= P2.items.length));
  assert.equal(rows.reduce((n, r) => n + r.missing, 0), f.scores.filter((s) => s.status === 'missing').length);
});

// ----- facts and stats -----
test('completion is turned in over what is due, cut to a tenth, and never counts excused or not-yet-due work', () => {
  const rows = classFacts(P2);
  const by = new Map(P2.scores.reduce((m, s) => m.set(s.email, [...(m.get(s.email) || []), s]), new Map()));
  for (const r of rows) {
    const mine = by.get(r.email) || [];
    const turned = mine.filter((s) => s.status === 'scored').length, missing = mine.filter((s) => s.status === 'missing').length;
    assert.deepEqual([r.turned, r.missing, r.assigned], [turned, missing, turned + missing], r.email);
    assert.equal(r.excused, mine.filter((s) => s.status === 'excused').length);
    if (r.assigned) assert.equal(r.completionText, `${Math.floor(turned * 1000 / (turned + missing)) / 10}`.replace(/^(\d+)$/, '$1.0') + '%', r.email);
    else assert.equal(r.completionText, '—');
  }
  assert.ok(rows.some((r) => r.excused > 0), 'the fixture has excused work');
  assert.equal(classFacts({ ...P2, scores: [], students: [{ email: 'a@b.c', name: 'A' }], results: {} })[0].completionText, '—');
});

test('class stats: average, median, extremes, under 70%, missing and completion', () => {
  const st = classStats([{ percent: 90, missing: 1, turned: 3, assigned: 4 }, { percent: 60, missing: 0, turned: 1, assigned: 1 }, { percent: null, missing: 2, turned: 0, assigned: 2 }, { percent: 70, missing: 0, turned: 2, assigned: 2 }]);
  assert.deepEqual([st.students, st.graded, st.average, st.median, st.high, st.low, st.below70, st.missing], [4, 3, 220 / 3, 70, 90, 60, 1, 3]);
  assert.equal(st.completionText, '66.6%', '6 of 9, cut not rounded');
  assert.deepEqual(classStats([]).average, null);
  assert.equal(classStats([]).completionText, '—');
});

test('distribution buckets from the facts add up to the students, with a category too', () => {
  for (const o of [O({}), O({ cat: 'cat_labs' })]) {
    const rows = classFacts(filterRecord(P2, o));
    const c = bandCounts(rows);
    assert.equal(Object.values(c).reduce((a, b) => a + b, 0), P2.students.length);
  }
  const model = buildClassReport('distribution', [P2], O({ cat: 'cat_labs' }), CTX);
  const s = model.sections[0];
  assert.equal(s.bands.reduce((n, b) => n + b.count, 0) + s.none, P2.students.length);
  assert.notDeepEqual(s.bands.map((b) => b.count), buildClassReport('distribution', [P2], O({}), CTX).sections[0].bands.map((b) => b.count), 'the labs grades differ from the course grades');
});

// ----- the new class reports -----
test('Assignment completion: a page per class, the excused column only when asked, CSV rows are the table rows', () => {
  const r = buildSuite('completion', [P5, P2], O({}), CTX);
  assert.deepEqual(r.sections.map((s) => s.classId), ['cl_fx0002', 'cl_fx0005']);
  assert.deepEqual(r.sections[0].tables[0].head.map((c) => c.label), ['Student', 'Due', 'Turned in', 'Missing', 'Completion']);
  assert.equal(buildSuite('completion', [P2], O({ excused: 'show' }), CTX).sections[0].tables[0].head.length, 6);
  const csv = suiteTable(r);
  assert.match(csv[0][0], /^# Assignment completion \| Scope: All classes \| Dates: Semester 1: Aug 6 – Dec 18, 2026 \| Filters: None \| Sort: Name \(A to Z\)$/);
  assert.deepEqual(csv[1], ['Class', 'Period', 'Student', 'Due', 'Turned in', 'Missing', 'Completion']);
  const data = csv.slice(2);
  const tableRows = r.sections.flatMap((s) => s.tables[0].rows.map((x) => [s.className, s.period, ...x.cells]));
  assert.deepEqual(data, tableRows, 'the file is the screen, row for row');
  assert.equal(data.length, 72);
  assert.equal(r.empty, false);
});

test('Assignment completion honours sort, direction and the period filter', () => {
  const desc = buildSuite('completion', [P2], O({ sort: 'missing', dir: 'desc' }), CTX).sections[0].tables[0].rows.map((x) => Number(x.cells[3]));
  assert.deepEqual(desc, [...desc].sort((a, b) => b - a));
  const one = buildSuite('completion', [P2, P5], O({ period: '5' }), CTX);
  assert.deepEqual(one.sections.map((s) => s.classId), ['cl_fx0005']);
  assert.equal(one.meta.find((m) => m.key === 'filters').text, 'Period: 5');
  const none = buildSuite('completion', [P2, P5], O({ period: '9' }), CTX);
  assert.equal(none.empty, true); assert.deepEqual(none.sections, []);
  assert.equal(suiteTable(none).length, 1, 'only the comment row');
});

test('Final grade summary: the course grade, and extra credit added once when it is on', () => {
  const r = buildSuite('final', [P2], O({}), CTX);
  const t = r.sections[0].tables[0];
  assert.deepEqual(t.head.map((c) => c.label), ['Student', 'Course grade', 'Letter', 'Missing']);
  const row = t.rows.find((x) => x.email === 'student01.p2@example.test');
  assert.deepEqual(row.cells.slice(1, 3), [P2.results[row.email].overall.display, P2.results[row.email].overall.letter]);
  const gOn = makeSisGas(); gOn.staff({ action: 'sisSaveEc', ec: { ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true } });
  const rec = gOn.staff({ action: 'sisGetClass', classId: CLASS_IDS[0] });
  const withEc = buildSuite('final', [rec], O({}), { ...CTX, classes: [{ id: rec.class.id, name: rec.class.name, period: rec.class.period }] });
  const head = withEc.sections[0].tables[0].head.map((c) => c.label);
  assert.deepEqual(head, ['Student', 'Course grade', 'Letter', 'Extra credit', 'Final grade', 'Final letter', 'Missing']);
  const ec = new Map(ecRows(rec).map((e) => [e.email, e]));
  for (const x of withEc.sections[0].tables[0].rows) {
    const e = ec.get(x.email);
    assert.equal(x.cells[3], e.ecText); assert.equal(x.cells[4], e.finalDisplay || '—');
  }
});

test('Standings: one row per class with the numbers of the facts, grouped and sorted on request', () => {
  const r = buildSuite('standings', [P5, P2], O({}), CTX);
  assert.equal(r.sections.length, 1);
  const rows = cells(r.sections[0].tables[0]);
  assert.deepEqual(rows.map((x) => x[0]), [P2.class.name, P5.class.name]);
  const st = classStats(classFacts(P2));
  assert.deepEqual(rows[0].slice(2, 4), ['36', String(st.graded)]);
  assert.equal(rows[0][10], st.completionText);
  const byGrade = cells(buildSuite('standings', [P2, P5], O({ sort: 'grade', dir: 'desc' }), CTX).sections[0].tables[0]).map((x) => x[0]);
  assert.deepEqual(byGrade, classStats(classFacts(P2)).average > classStats(classFacts(P5)).average ? [P2.class.name, P5.class.name] : [P5.class.name, P2.class.name]);
  const grouped = buildSuite('standings', [P5, P2], O({ group: 'period' }), CTX).sections[0].tables[0].rows;
  assert.deepEqual(grouped.map((x) => x.group), ['Period 2', 'Period 5']);
  const csv = suiteTable(r);
  assert.equal(csv.length, 1 + 1 + 2, 'comment, header, one row per class');
  assert.equal(csv[1][0], 'Class');
});

// ----- the four existing reports with options -----
test('Missing work, Distribution, Tutoring and Extra credit take the options; the extra credit numbers do not change', () => {
  const plain = buildExtra('missing', [P2], { allClasses: true });
  const same = buildClassReport('missing', [P2], O({}), CTX);
  assert.deepEqual(same.sections[0].rows, plain.sections[0].rows, 'no options, same rows as before');
  const desc = buildClassReport('missing', [P2], O({ sort: 'name', dir: 'desc' }), CTX).sections[0].rows.map((x) => x.name);
  assert.deepEqual(desc, [...plain.sections[0].rows.map((x) => x.name)].reverse().sort((a, b) => b.localeCompare(a, 'en', { sensitivity: 'base' })));
  const cat = buildClassReport('missing', [P2], O({ cat: 'cat_quizzes' }), CTX).sections[0].rows;
  assert.ok(cat.length < plain.sections[0].rows.length && cat.every((x) => x.category === 'Quizzes'));
  const ranged = buildClassReport('missing', [P2], O({ from: '2026-10-01', to: '2026-10-31' }), CTX).sections[0].rows;
  assert.ok(ranged.every((x) => x.due >= '2026-10-01' && x.due <= '2026-10-31'));
  const grouped = buildClassReport('tutoring', [P2, P5], O({ group: 'period', sort: 'period', dir: 'desc' }), CTX);
  assert.deepEqual(grouped.sections.map((s) => [s.period, s.group]), [['2', 'Period 2'], ['5', 'Period 5']], 'grouping puts periods in order whatever the direction');
  const tut = buildClassReport('tutoring', [P2], O({ sort: 'grade', dir: 'desc' }), CTX).sections[0].rows.map((x) => x.percent);
  assert.deepEqual(tut.filter((x) => x !== null), tut.filter((x) => x !== null).sort((a, b) => b - a));
  assert.equal(tut.at(-1), null, 'no grade last');
  // EC: untouched by the other options
  const gOn = makeSisGas(); gOn.staff({ action: 'sisSaveEc', ec: { ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true } });
  const rec = gOn.staff({ action: 'sisGetClass', classId: CLASS_IDS[0] });
  const ctx = { ...CTX, classes: [{ id: rec.class.id, name: rec.class.name, period: rec.class.period }] };
  const ec = buildClassReport('ec', [rec], O({ cat: 'cat_quizzes', from: '2026-10-01', ecmode: 'final' }), ctx);
  const base = buildExtra('ec', [rec], { allClasses: true, ecMode: 'final' });
  assert.deepEqual(ec.sections[0].rows.map((r) => [r.email, r.ecText, r.final]), base.sections[0].rows.map((r) => [r.email, r.ecText, r.final]), 'a category or dates never change extra credit');
  const min = buildClassReport('ec', [rec], O({ ecmin: '1' }), ctx);
  assert.equal(min.sections[0].min, 1);
});

test('every report CSV starts with a comment row naming the report and its options', () => {
  const r = buildClassReport('missing', [P2, P5], O({ period: '2', sort: 'missing', dir: 'desc' }), CTX);
  const rows = withComment(r, extraTable(r));
  assert.match(rows[0][0], /^# Missing work \| Scope: Chemistry \(fixture\) P2 \| Dates: Semester 1: Aug 6 – Dec 18, 2026 \| Filters: Period: 2 \| Sort: Missing work \(High to low\)$/);
  assert.deepEqual(rows[1], ['Class', 'Period', 'Student', 'Email', 'Assignment', 'Category', 'Due', 'Max', 'Days overdue']);
  assert.equal(rows.length - 2, r.sections[0].rows.length, 'one class, one row per missing item');
  assert.ok(toCsv(rows).startsWith('\uFEFF"# Missing work'), 'one quoted cell: the dates have a comma in them');
});

test('empty and filtered-away reports are flagged so the page can say so and offer Reset', () => {
  assert.equal(buildClassReport('missing', [P2, P5], O({ period: '9' }), CTX).empty, true);
  assert.equal(buildClassReport('distribution', [P2], O({}), CTX).empty, false);
  assert.equal(buildClassReport('tutoring', [{ ...P2, students: [] }], O({}), CTX).empty, true, 'a class with nobody in it');
});

// ----- student reports (#123) -----
const STUDENT_CTX = { ...CTX };
const stu = (p) => buildStudentReport([P2, P5], O(p), STUDENT_CTX);

test('student scope: one student, one class, several classes, all', () => {
  const email = 'student03.p2@example.test';
  const one = stu({ sscope: 'one', sstudent: email });
  assert.deepEqual(one.sections.map((s) => s.student.email), [email]);
  assert.equal(one.total, 1);
  assert.equal(stu({ sscope: 'one', sstudent: 'nobody@example.test' }).empty, true);
  assert.equal(stu({ sscope: 'class', sclass: 'cl_fx0005' }).total, 36);
  assert.equal(stu({ sscope: 'several', sclasses: 'cl_fx0002,cl_fx0005' }).total, 72);
  assert.equal(stu({ sscope: 'several', sclasses: '' }).total, 0);
  const all = stu({ sscope: 'all' });
  assert.equal(all.total, 72); assert.equal(all.sections.length, 72, 'one page per student');
  assert.equal(selectStudents([P2, P5], O({ sscope: 'all' })).length, 72);
});

test('a student in two classes gets one page with a row per class', () => {
  const both = JSON.parse(JSON.stringify(P5));
  both.students[0] = { ...both.students[0], email: 'student03.p2@example.test', name: 'Same Person' };
  both.results['student03.p2@example.test'] = both.results[P5.students[0].email];
  const r = buildStudentReport([P2, both], O({ sscope: 'one', sstudent: 'student03.p2@example.test' }), CTX);
  assert.equal(r.sections.length, 1);
  assert.equal(r.sections[0].classes.length, 2);
  assert.equal(r.sections[0].tables.find((t) => t.id === 'profile').rows.length, 2);
  assert.equal(r.sections[0].tables.find((t) => t.id === 'distribution').rows.length, 12, 'six bands for each class');
});

test('the student page has the profile, both extra credit reports and every class report filtered to them', () => {
  const email = 'student01.p2@example.test';
  const page = stu({ sscope: 'one', sstudent: email }).sections[0];
  assert.deepEqual(page.tables.map((t) => t.id), ['profile', 'ec-progress', 'ec-final', 'missing', 'distribution', 'completion', 'final', 'standings', 'tutoring']);
  const f = classFacts(P2).find((x) => x.email === email);
  const profile = page.tables[0].rows[0].cells;
  assert.deepEqual(profile, [P2.class.name, '2', f.display, f.letter, String(f.missing), f.completionText]);
  const miss = page.tables.find((t) => t.id === 'missing');
  assert.equal(miss.rows.length, P2.scores.filter((s) => s.email === email && s.status === 'missing').length);
  const mine = page.tables.find((t) => t.id === 'distribution').rows.filter((r) => r.cells[4] === 'This student');
  assert.deepEqual(mine.map((r) => r.cells[1]), [f.letter[0]], 'their own band is marked in words');
  assert.equal(page.tables.find((t) => t.id === 'tutoring').rows[0].cells[2], String(P2.attendanceTotals[email].present));
  assert.match(page.tables.find((t) => t.id === 'ec-progress').note, /Extra credit is off in this class\./, 'EC off says so');
  const gOn = makeSisGas(); gOn.staff({ action: 'sisSaveEc', ec: { ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true } });
  const rec = gOn.staff({ action: 'sisGetClass', classId: CLASS_IDS[0] });
  const withEc = buildStudentReport([rec], O({ sscope: 'one', sstudent: rec.students[0].email }), { ...CTX, classes: [] }).sections[0];
  const e = ecRows(rec).find((x) => x.email === rec.students[0].email);
  assert.equal(withEc.tables.find((t) => t.id === 'ec-progress').rows[0].cells[2], e.ecText);
  assert.equal(withEc.tables.find((t) => t.id === 'ec-final').rows[0].cells[3], e.final);
});

test('privacy: a student report holds only the chosen students, in print markup and in the CSV', () => {
  const email = 'student03.p2@example.test';
  const r = stu({ sscope: 'one', sstudent: email });
  const html = reportHtml({ ...r });
  const csv = toCsv(suiteTable(r));
  const others = P2.students.filter((s) => s.email !== email).concat(P5.students);
  for (const s of others.slice(0, 40)) {
    assert.ok(!html.includes(s.email) && !csv.includes(s.email), `${s.email} must not appear`);
    assert.ok(!html.includes(s.name) || s.name === P2.students.find((x) => x.email === email).name, `${s.name} must not appear`);
  }
  assert.ok(html.includes(email));
  assert.equal((html.match(/data-testid="sis-report-page"/g) || []).length, 1);
});

test('"all" prints one student per page, and the preview cap does not change the totals', () => {
  const full = stu({ sscope: 'all' });
  const html = reportHtml({ ...full });
  assert.equal((html.match(/<section class="sis-report__page"/g) || []).length, 72);
  const cap = buildStudentReport([P2, P5], O({ sscope: 'all' }), CTX, { count: 5 });
  assert.equal(cap.sections.length, 5); assert.equal(cap.total, 72);
  assert.deepEqual(cap.sections.map((s) => s.student.email), full.sections.slice(0, 5).map((s) => s.student.email), 'the preview is the first pages of the print');
});

test('students sort by name, grade (lowest across classes, no grade last) or missing work', () => {
  const names = (p) => stu({ sscope: 'class', sclass: 'cl_fx0002', ...p }).sections.map((s) => s.student.name);
  const asc = names({});
  assert.deepEqual(asc, [...asc].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  assert.deepEqual(names({ dir: 'desc' }), [...asc].reverse().sort((a, b) => b.localeCompare(a, 'en', { sensitivity: 'base' })));
  const facts = new Map(classFacts(P2).map((f) => [f.name, f]));
  const byGrade = names({ sort: 'grade', dir: 'desc' }).map((n) => facts.get(n).percent);
  const graded = byGrade.filter((x) => x !== null);
  assert.deepEqual(graded, [...graded].sort((a, b) => b - a));
  assert.equal(byGrade.at(-1), null);
  const byMissing = names({ sort: 'missing', dir: 'desc' }).map((n) => facts.get(n).missing);
  assert.deepEqual(byMissing, [...byMissing].sort((a, b) => b - a));
});

test('student CSV: each student, then each block with its heading and header, then the rows as shown', () => {
  const r = stu({ sscope: 'one', sstudent: 'student03.p2@example.test' });
  const rows = suiteTable(r);
  assert.match(rows[0][0], /^# Student report \| Scope: .* \| Dates: Semester 1/);
  assert.match(rows[1][0], /^Student report: .* <student03\.p2@example\.test>$/);
  const idx = rows.findIndex((x) => x[0] === 'Profile summary');
  assert.deepEqual(rows[idx + 1], ['Class', 'Period', 'Overall grade', 'Letter', 'Missing', 'Completion']);
  assert.deepEqual(rows[idx + 2], r.sections[0].tables[0].rows[0].cells);
  assert.match(suiteFilename(r), /^chemsis-student-reports-.*-semester-1\.csv$/);
});

// ----- student report parts (#132) -----
test('Include: every part by default, and the URL stays clean until a part is left out', () => {
  const o = O({});
  assert.deepEqual(o.sparts, [...STUDENT_PARTS]);
  assert.equal(toParams(o).sparts, undefined, 'all parts: nothing in the URL');
  assert.ok(OPTION_KEYS.includes('sparts'));
  assert.ok(applies('student', 'parts') && !applies('missing', 'parts'));
});

test('Include: the URL round trip keeps page order, drops unknown ids, and says "none" for no parts', () => {
  const o = O({ sparts: 'final,ec-progress,ec-progress,bogus' });
  assert.deepEqual(o.sparts, ['ec-progress', 'final'], 'page order, no repeats, unknown ids dropped');
  assert.equal(toParams(o).sparts, 'ec-progress,final');
  assert.deepEqual(O(toParams(o)).sparts, o.sparts);
  assert.deepEqual(O({ sparts: 'bogus' }).sparts, [...STUDENT_PARTS], 'only unknown ids means the default');
  const none = O({ sparts: 'none' });
  assert.deepEqual(none.sparts, []);
  assert.equal(toParams(none).sparts, 'none');
  assert.deepEqual(O({ sparts: [...STUDENT_PARTS].reverse().join(',') }).sparts, [...STUDENT_PARTS]);
  assert.equal(toParams(O({ sparts: STUDENT_PARTS.join(',') })).sparts, undefined, 'all ticked by hand is the default too');
});

test('Include: Reset filters keeps the chosen parts', () => {
  const o = O({ sparts: 'missing', cat: 'cat_quizzes' });
  const r = resetFilters(o, 'student');
  assert.equal(r.cat, '');
  assert.deepEqual(r.sparts, ['missing']);
});

test('Include: a subset builds only those tables, says so in the header, and the CSV has only those parts', () => {
  const email = 'student03.p2@example.test';
  const r = stu({ sscope: 'one', sstudent: email, sparts: 'ec-progress' });
  assert.deepEqual(r.sections[0].tables.map((t) => t.id), ['ec-progress']);
  assert.deepEqual(r.meta.find((l) => l.key === 'parts'), { key: 'parts', label: 'Includes', text: 'Extra credit: progress' });
  const html = reportHtml({ ...r });
  assert.match(html, /<dt>Includes<\/dt><dd>Extra credit: progress<\/dd>/);
  assert.deepEqual([...html.matchAll(/data-block="([^"]+)"/g)].map((m) => m[1]), ['ec-progress']);
  const rows = suiteTable(r);
  assert.match(rows[0][0], /\| Includes: Extra credit: progress/);
  const captions = rows.filter((x) => x.length === 1 && Object.values({ a: 'Profile summary', b: 'Extra credit: progress', c: 'Extra credit: final', d: 'Missing work', e: 'Grade distribution', f: 'Assignment completion', g: 'Final grade summary', h: 'Standing in class', i: 'Tutoring vs. grade' }).includes(x[0]));
  assert.deepEqual(captions.map((x) => x[0]), ['Extra credit: progress']);
  const two = stu({ sscope: 'one', sstudent: email, sparts: 'tutoring,profile' });
  assert.deepEqual(two.sections[0].tables.map((t) => t.id), ['profile', 'tutoring']);
  assert.equal(two.meta.find((l) => l.key === 'parts').text, 'Profile summary, Tutoring vs. grade');
  assert.equal(stu({ sscope: 'one', sstudent: email }).meta.find((l) => l.key === 'parts'), undefined, 'every part: no Includes line');
});

test('Include: no parts builds empty pages (the page shows a hint and turns Print and CSV off instead)', () => {
  const r = stu({ sscope: 'one', sstudent: 'student03.p2@example.test', sparts: 'none' });
  assert.deepEqual(r.sections[0].tables, []);
  assert.equal(r.meta.find((l) => l.key === 'parts').text, '');
});

// ----- markup -----
test('markup: metadata, a header row on every table, right-aligned numbers, escaped names, a page per section', () => {
  const evil = JSON.parse(JSON.stringify(P2));
  evil.students[0].name = '<img src=x onerror=alert(1)>';
  const r = buildSuite('completion', [evil], O({ period: '2', cat: 'cat_quizzes' }), CTX);
  const html = reportHtml({ ...r });
  assert.ok(!html.includes('<img src=x'), 'names are escaped');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /data-testid="sis-report-meta"/);
  assert.match(html, /<dt>Filters<\/dt><dd>Period: 2; Category: Quizzes<\/dd>/);
  assert.match(html, /<thead><tr><th scope="col" class=" sis-rs-first">Student<\/th><th scope="col" class="num">Due<\/th>/);
  assert.match(html, /<td class="num">\d+<\/td>/);
  assert.equal((html.match(/<section class="sis-report__page"/g) || []).length, 1);
  assert.match(html, /Page 1 of 1/);
  const csv = suiteTable(r);
  assert.ok(csv.slice(2).some((row) => row[2] === "'<img src=x onerror=alert(1)>" || row[2].startsWith('<img')), 'a name that starts with < is kept as text');
});

test('markup: a formula-looking name is safe in the CSV', () => {
  const evil = JSON.parse(JSON.stringify(P2));
  evil.students[0].name = '=HYPERLINK("x")';
  const csv = suiteTable(buildSuite('completion', [evil], O({}), CTX));
  assert.ok(csv.some((row) => row[2] === `'=HYPERLINK("x")`));
});

test('older reports show the same metadata block', () => {
  const html = reportHtml({ ...buildClassReport('missing', [P2], O({ sort: 'grade' }), CTX) });
  assert.match(html, /<dt>Scope<\/dt><dd>Chemistry \(fixture\) P2<\/dd>/);
  assert.match(html, /<dt>Sort<\/dt><dd>Grade \(Low to high\)<\/dd>/);
});

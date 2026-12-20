// The ChemSIS Reports suite model (#113 class reports, #123 student reports). Pure: sisGetClass replies and options in, report models out
// (no DOM, no network). Percents and letters come from the backend's grade results or the same engine (js/lib/sis/grade.js); extra
// credit comes from js/lib/sis/ec.js through extra.js. Nothing here rounds a number: averages go through formatPercent (truncated).
import { computeGrade, formatPoints, formatPercent } from '../../../lib/sis/grade.js';
import { ymd } from '../../../lib/sis/terms.js';
import { normalizeEc } from '../../../lib/sis/ec.js';
import { engineInput } from '../profile/model.js';
import { shortDay } from '../route.js';
import { REPORT, REPORTS, slug } from './copy.js';
import { SUITE } from './suite-copy.js';
import { shortDate } from './model.js';
import { buildExtra, bands, bandOf, ecRows, daysBetween } from './extra.js';
import { applies, activeFilters, sortText, EC_MODES, STUDENT_PARTS, allPartsOn } from './options.js';

export const NEW_KINDS = Object.freeze(['completion', 'final', 'standings']);
export const OLD_KINDS = Object.freeze(['missing', 'distribution', 'tutoring', 'ec']);
export const PREVIEW_STUDENTS = 20; // pages of a student report drawn on screen; print and CSV have everyone
const hasNum = (x) => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x));
const D = SUITE.dash;

// ----- ordering -----
const periodKey = (p) => { const n = parseFloat(p); return Number.isFinite(n) ? n : Infinity; };
export const comparePeriod = (a, b) => (periodKey(a) - periodKey(b)) || String(a || '').localeCompare(String(b || ''), 'en', { numeric: true });
const nameOrder = (a, b) => String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base' }) || String(a.email || '').localeCompare(String(b.email || ''));

/**
 * Stable sort of rows by the report's Sort option. `f(row)` gives { name, email, period, percent, missing }. A missing value (no grade)
 * always goes last, whatever the direction. The direction flips the whole order for name, period, grade and missing.
 */
export function sortRows(rows, sort, dir, f) {
  const sign = dir === 'desc' ? -1 : 1;
  const cmp = (A, B) => {
    const a = f(A), b = f(B);
    if (sort === 'period') return sign * comparePeriod(a.period, b.period) || nameOrder(a, b);
    if (sort === 'grade' || sort === 'missing') {
      const k = sort === 'grade' ? 'percent' : 'missing';
      const x = a[k], y = b[k];
      if (x === null || x === undefined) return (y === null || y === undefined) ? nameOrder(a, b) : 1;
      if (y === null || y === undefined) return -1;
      return sign * (x - y) || nameOrder(a, b);
    }
    return sign * nameOrder(a, b);
  };
  return rows.map((r, i) => [r, i]).sort((p, q) => cmp(p[0], q[0]) || p[1] - q[1]).map(([r]) => r);
}

// ----- filtering a class record -----
const inRange = (date, from, to) => { const d = ymd(date); return !d || ((!from || d >= from) && (!to || d <= to)); };

/** Only the options this report uses count (a Tutoring report ignores a category, for one). */
export function effective(kind, o) {
  const e = { ...o };
  if (!applies(kind, 'range')) { e.from = ''; e.to = ''; }
  if (!applies(kind, 'cat')) e.cat = '';
  if (!applies(kind, 'excused')) e.excused = false;
  if (!applies(kind, 'min')) e.min = 0;
  if (!applies(kind, 'period')) e.period = '';
  return e;
}

/** Grades for every student over the filtered items (date range, category), with the same engine as the gradebook. */
export function recomputeResults(rec, range = null) {
  const out = {};
  for (const s of rec.students || []) {
    let g = null;
    try { g = computeGrade({ ...engineInput(rec, s.email), term: range }); } catch { g = null; }
    out[s.email] = { overall: g && !g.empty ? { percent: g.percent, letter: g.letter, display: g.display } : { percent: null, letter: null, display: D } };
  }
  return out;
}

/**
 * The class record narrowed to the date range and category (items by due date, scores of those items). When either is on, the grades are
 * recomputed over what is left; otherwise the backend's results are kept as they are.
 */
export function filterRecord(rec, o) {
  if (!o.from && !o.to && !o.cat) return rec;
  const items = (rec.items || []).filter((it) => (!o.cat || it.categoryId === o.cat) && inRange(it.dueAt, o.from, o.to));
  const ids = new Set(items.map((i) => i.id));
  const out = { ...rec, items, scores: (rec.scores || []).filter((s) => ids.has(s.itemId)) };
  const t = rec.term || {};
  out.results = recomputeResults(out, o.from || o.to ? { start: o.from || t.start || '0000-01-01', end: o.to || t.end || '9999-12-31' } : null);
  return out;
}

// ----- per-student facts -----
/** Completion: turned in over what is due, in whole tenths of a percent, cut (never rounded up) like every grade. 7 of 9 -> 77.7%. */
const completionOf = (turned, assigned) => (assigned ? Math.floor(turned * 1000 / assigned) : null);
const tenthsText = (t) => (t === null ? D : `${Math.floor(t / 10)}.${t % 10}%`);

/** One row of facts per student of a (filtered) class record. */
export function classFacts(rec) {
  const meta = rec.class || {};
  const by = new Map();
  for (const r of rec.scores || []) { const a = by.get(r.email) || []; a.push(r); by.set(r.email, a); }
  return (rec.students || []).map((s) => {
    const o = (rec.results && rec.results[s.email] && rec.results[s.email].overall) || {};
    const graded = hasNum(o.percent);
    let turned = 0, missing = 0, pending = 0, excused = 0;
    for (const r of by.get(s.email) || []) {
      if (r.status === 'scored') turned++; else if (r.status === 'missing') missing++; else if (r.status === 'notTurnedIn') pending++; else if (r.status === 'excused') excused++;
    }
    const assigned = turned + missing;
    const completion = completionOf(turned, assigned);
    return { email: s.email, name: s.name || s.email, classId: meta.id, className: meta.name, period: meta.period || '',
      percent: graded ? Number(o.percent) : null, letter: graded ? String(o.letter || '') : '', display: graded ? String(o.display || formatPercent(o.percent)) : D,
      turned, missing, pending, excused, assigned, completion, completionText: tenthsText(completion) };
  });
}

const median = (xs) => { const a = xs.slice().sort((p, q) => p - q), n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; };

/** Class-level numbers from the facts rows: average, median, highest, lowest, how many are under 70%, missing items, completion. */
export function classStats(rows) {
  const ps = rows.filter((r) => r.percent !== null).map((r) => r.percent);
  const turned = rows.reduce((n, r) => n + r.turned, 0), assigned = rows.reduce((n, r) => n + r.assigned, 0);
  const comp = completionOf(turned, assigned);
  return { students: rows.length, graded: ps.length, average: ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null, median: median(ps),
    high: ps.length ? Math.max(...ps) : null, low: ps.length ? Math.min(...ps) : null, below70: ps.filter((p) => p < 70).length,
    missing: rows.reduce((n, r) => n + r.missing, 0), completion: comp, completionText: tenthsText(comp) };
}
const pct = (x) => (x === null || x === undefined ? D : formatPercent(x));

/** Students per letter band (A to F) and "no grade yet", from the facts rows. */
export function bandCounts(rows) {
  const counts = { A: 0, B: 0, C: 0, D: 0, F: 0, none: 0 };
  for (const r of rows) counts[(r.percent !== null && bandOf(r.letter)) || 'none']++;
  return counts;
}

// ----- sections: ordering and metadata -----
const periodText = (p) => (p ? REPORT.period(p) : REPORT.noPeriod);

/** Records for this report: the period filter applied, ordered by name then period (or by period when sorted or grouped by it). */
export function orderRecords(records, o) {
  const keep = records.filter((r) => !o.period || String(r.class.period || '') === o.period);
  const byPeriod = o.group || o.sort === 'period';
  const sign = o.sort === 'period' && o.dir === 'desc' && !o.group ? -1 : 1;
  return keep.slice().sort((a, b) => (byPeriod ? sign * comparePeriod(a.class.period, b.class.period) : 0)
    || String(a.class.name).localeCompare(String(b.class.name)) || comparePeriod(a.class.period, b.class.period));
}

/** "Aug 6 – Dec 18, 2026" for the range on or the whole semester. */
export function rangeText(o, term) {
  const t = term || {};
  const a = o.from || t.start || '', b = o.to || t.end || '';
  const year = (b || a).slice(0, 4);
  return a && b ? `${shortDay(a)} – ${shortDay(b)}, ${year}` : '';
}

export function scopeText(o, ctx, recs) {
  if (ctx.classId) return ((ctx.classes || []).find((c) => c.id === ctx.classId) || {}).name || '';
  return recs && recs.length === 1 ? recs[0].class.name : SUITE.meta.allClasses;
}

/** The metadata lines under the title: Scope, Dates, Filters, Sort, Generated. Same lines go in the CSV's first row. */
export function metaLines(kind, o, ctx, { scope, generatedAt = '' } = {}) {
  const M = SUITE.meta;
  const filters = activeFilters(o, kind, { categories: ctx.categories, term: ctx.term, minText: ctx.minText });
  const lines = [{ key: 'scope', label: M.scope, text: scope }];
  const t = ctx.term || {};
  lines.push({ key: 'range', label: M.range, text: applies(kind, 'range') && (o.from || o.to) ? rangeText(o, t) : [t.label, rangeText({}, t)].filter(Boolean).join(': ') });
  lines.push({ key: 'filters', label: M.filters, text: filters.length ? filters.map((f) => `${f.label}: ${f.text}`).join('; ') : M.none });
  if (applies(kind, 'sort')) lines.push({ key: 'sort', label: M.sort, text: sortText(o) });
  // A student report that leaves parts out says which ones it has ("Includes: Extra credit: progress").
  if (applies(kind, 'parts') && o.sparts && !allPartsOn(o.sparts)) lines.push({ key: 'parts', label: M.parts, text: partsText(o.sparts) });
  if (generatedAt) lines.push({ key: 'generated', label: M.generated, text: generatedAt });
  return { lines, filters };
}

/** "Profile summary, Missing work": the ticked parts of a student report by name, in page order. */
export const partsText = (parts) => STUDENT_PARTS.filter((id) => parts.includes(id)).map((id) => SUITE.student.partNames[id]).join(', ');

/** The first row of a CSV: "# Missing work | Scope: … | Dates: … | Filters: …". */
export const commentRow = (title, lines) => [SUITE.csvComment(title, lines.filter((l) => l.key !== 'generated').map((l) => `${l.label}: ${l.text}`))];

// ----- new class reports: tables -----
const table = (id, caption, head, rows, extra = {}) => ({ id, caption, head, rows, ...extra });
const col = (key, label, num = false) => ({ key, label, num });

function sectionOf(rec, extra) {
  return { classId: rec.class.id, className: rec.class.name, period: rec.class.period || '', ...extra };
}

function completionSection(rec, frec, o, rows) {
  const C = SUITE.completion.cols;
  const head = [col('student', C.student), col('assigned', C.assigned, true), col('turned', C.turned, true), col('missing', C.missing, true), ...(o.excused ? [col('excused', C.excused, true)] : []), col('completion', C.completion, true)];
  const body = rows.map((r) => ({ email: r.email, cells: [r.name, String(r.assigned), String(r.turned), String(r.missing), ...(o.excused ? [String(r.excused)] : []), r.completionText] }));
  const st = classStats(rows);
  return sectionOf(rec, { lede: SUITE.completion.lede(rows.length, st.completionText), note: SUITE.completion.note, rowCount: rows.length,
    tables: [table('completion', SUITE.completion.title, head, body)] });
}

function finalSection(rec, orig, o, rows) {
  const C = SUITE.final.cols;
  const ec = ecRows(orig, { min: o.min });
  const by = new Map((ec || []).map((r) => [r.email, r]));
  const head = [col('student', C.student), col('grade', C.grade, true), col('letter', C.letter), ...(ec ? [col('ec', C.ec, true), col('final', C.final, true), col('finalLetter', C.finalLetter)] : []), col('missing', C.missing, true)];
  const body = rows.map((r) => {
    const e = by.get(r.email);
    const grade = e && e.courseDisplay ? e.courseDisplay : r.display;
    return { email: r.email, cells: [r.name, grade, r.letter || D, ...(ec ? [e ? e.ecText : D, e && e.finalDisplay ? e.finalDisplay : D, e && e.finalLetter ? e.finalLetter : D] : []), String(r.missing)] };
  });
  return sectionOf(rec, { lede: SUITE.final.lede(rows.length, rows.filter((r) => r.percent !== null).length), note: SUITE.final.note, rowCount: rows.length,
    tables: [table('final', SUITE.final.title, head, body)] });
}

function standingsTable(items, o) {
  const C = SUITE.standings.cols;
  const head = [col('cls', C.cls), col('period', C.period), col('students', C.students, true), col('graded', C.graded, true), col('average', C.average, true), col('median', C.median, true),
    col('high', C.high, true), col('low', C.low, true), col('below', C.below, true), col('missing', C.missing, true), col('completion', C.completion, true)];
  const view = (x) => ({ name: x.className, email: x.classId, period: x.period, percent: x.stats.average, missing: x.stats.missing });
  const sorted = sortRows(items, o.sort, o.dir, view);
  // Grouped: period first, the chosen order inside each period (the sort is stable).
  const grouped = o.group ? sorted.map((x, i) => [x, i]).sort((a, b) => comparePeriod(a[0].period, b[0].period) || a[1] - b[1]).map(([x]) => x) : sorted;
  const rows = grouped.map((x) => ({ email: x.classId, group: o.group ? SUITE.groupLabel(x.period) : '',
    cells: [x.className, x.period || D, String(x.stats.students), String(x.stats.graded), pct(x.stats.average), pct(x.stats.median), pct(x.stats.high), pct(x.stats.low), String(x.stats.below70), String(x.stats.missing), x.stats.completionText] }));
  return table('standings', SUITE.standings.title, head, rows);
}

/**
 * One of the new class reports (completion, final, standings). `records`: sisGetClass replies. `o`: options. `ctx`: { classId, classes, term, categories, minText }.
 * @returns { suite: true, kind, title, slug, header, meta, filters, commentRow, sections, empty }
 */
export function buildSuite(kind, records, o0, ctx = {}) {
  if (!NEW_KINDS.includes(kind)) throw new Error(`Unknown report ${kind}`);
  const o = effective(kind, o0);
  const recs = orderRecords(records, o);
  const C = SUITE[kind];
  const built = recs.map((rec) => {
    const frec = (ctx.filter || filterRecord)(rec, o);
    const rows = sortRows(classFacts(frec), o.sort, o.dir, (r) => r);
    return { rec, frec, rows, stats: classStats(rows) };
  });
  let sections;
  if (kind === 'standings') {
    const items = built.map((b) => ({ classId: b.rec.class.id, className: b.rec.class.name, period: b.rec.class.period || '', stats: b.stats }));
    const students = items.reduce((n, x) => n + x.stats.students, 0);
    sections = items.length ? [{ classId: '', className: scopeText(o, ctx, recs), period: '', lede: C.lede(items.length, students), note: C.note, rowCount: items.length, tables: [standingsTable(items, o)] }] : [];
  } else {
    sections = built.map((b) => (kind === 'completion' ? completionSection(b.rec, b.frec, o, b.rows) : finalSection(b.frec, b.rec, o, b.rows)));
    sections.forEach((s) => { s.group = o.group ? SUITE.groupLabel(s.period) : ''; });
  }
  const generatedAt = recs[0] ? recs[0].generatedAt : '';
  const { lines, filters } = metaLines(kind, o, ctx, { scope: scopeText(o, ctx, recs) });
  const empty = !sections.length || sections.every((s) => !s.rowCount);
  return { suite: true, kind, title: C.title, slug: C.slug, header: { generatedAt, term: (recs[0] && recs[0].term && recs[0].term.label) || (ctx.term && ctx.term.label) || '' },
    options: o, meta: lines, filters, comment: commentRow(C.title, lines), sections, empty };
}

// ----- the four existing reports with options -----
/**
 * Missing work, Grade distribution, Tutoring vs. grade and Extra credit with the options applied: the model buildExtra() makes, with the
 * filters applied to the records first, the rows sorted by the Sort option and the sections ordered (and labelled) by period when grouped.
 */
export function buildClassReport(kind, records, o0, ctx = {}) {
  if (NEW_KINDS.includes(kind)) return buildSuite(kind, records, o0, ctx);
  const o = effective(kind, o0);
  const recs = orderRecords(records, o);
  const filtered = recs.map((r) => (ctx.filter || filterRecord)(r, o));
  const model = buildExtra(kind, filtered, { allClasses: !ctx.classId, ecMode: EC_MODES.includes(o.ecmode) ? o.ecmode : 'progress', ecMin: o.min });
  const facts = new Map(filtered.map((r) => [r.class.id, new Map(classFacts(r).map((f) => [f.email, f]))]));
  const view = (secId) => (row) => { const f = (facts.get(secId) || new Map()).get(row.email) || {}; return { name: row.name, email: row.email, period: f.period, percent: f.percent ?? null, missing: f.missing ?? 0 }; };
  for (const s of model.sections) if (s.rows && s.rows.length) s.rows = sortRows(s.rows, o.sort, o.dir, view(s.classId));
  if (o.group || o.sort === 'period') {
    const sign = o.sort === 'period' && o.dir === 'desc' && !o.group ? -1 : 1;
    model.sections.sort((a, b) => sign * comparePeriod(a.period, b.period) || String(a.className).localeCompare(String(b.className)));
  }
  model.sections.forEach((s) => { s.group = o.group ? SUITE.groupLabel(s.period) : ''; });
  const { lines, filters } = metaLines(kind, o, ctx, { scope: scopeText(o, ctx, recs) });
  model.options = o; model.meta = lines; model.filters = filters;
  model.comment = commentRow(model.copy.title, lines);
  model.empty = !model.sections.length || filtered.every((r) => !(r.students || []).length);
  return model;
}

// ----- student reports (#123) -----
/** The people a student report covers. `records`: every loaded class record (any scope); the scope decides which classes and who. */
export function selectStudents(records, o) {
  let recs;
  if (o.sscope === 'class') recs = records.filter((r) => r.class.id === o.sclass);
  else if (o.sscope === 'several') recs = records.filter((r) => o.sclasses.includes(r.class.id));
  else recs = records;
  const people = new Map();
  for (const rec of recs) for (const s of rec.students || []) {
    if (o.sscope === 'one' && String(s.email).toLowerCase() !== o.sstudent) continue;
    const p = people.get(s.email) || { email: s.email, name: s.name || s.email, entries: [] };
    p.entries.push({ rec, student: s });
    people.set(s.email, p);
  }
  return [...people.values()];
}

/** Per-class numbers every student page needs, built once per report. `ctx.filter` (default filterRecord) lets the page memoize the filtering. */
export function prepareClass(rec, o, ctx = {}) {
  const e = effective('student', o);
  const frec = (ctx.filter || filterRecord)(rec, e);
  const rows = classFacts(frec);
  const items = new Map((frec.items || []).map((i) => [i.id, i]));
  const cats = new Map(((frec.settings && frec.settings.categories) || []).map((c) => [c.id, c.name]));
  const today = ymd(frec.generatedAt) || '';
  const missing = new Map();
  for (const r of frec.scores || []) {
    if (r.status !== 'missing' || !items.has(r.itemId)) continue;
    const it = items.get(r.itemId), due = ymd(it.dueAt) || '';
    const a = missing.get(r.email) || [];
    a.push({ title: it.title, category: cats.get(it.categoryId) || REPORT.needsCategory, due, dueText: shortDate(it.dueAt) || D,
      max: hasNum(it.pointsPossible) ? formatPoints(it.pointsPossible) : D, days: due && today ? String(daysBetween(due, today)) : D });
    missing.set(r.email, a);
  }
  for (const a of missing.values()) a.sort((x, y) => x.due.localeCompare(y.due) || x.title.localeCompare(y.title));
  const ec = ecRows(rec, { min: e.min });
  return { rec, frec, rows, by: new Map(rows.map((r) => [r.email, r])), stats: classStats(rows), counts: bandCounts(rows), missing,
    ec: ec ? new Map(ec.map((r) => [r.email, r])) : null, ecOn: normalizeEc(rec.settings && rec.settings.ec).enabled };
}

export function prepareStudentData(records, o, ctx = {}) {
  return new Map(records.map((rec) => [rec.class.id, prepareClass(rec, o, ctx)]));
}

/** The same, one class at a time with a pause between classes, so a big selection never freezes the page (`pause` returns a promise). */
export async function prepareStudentDataAsync(records, o, ctx = {}, pause = null) {
  const out = new Map();
  for (const rec of records) { out.set(rec.class.id, prepareClass(rec, o, ctx)); if (pause) await pause(); }
  return out;
}

/** What a person is sorted by across their classes: lowest grade, most missing, first period. */
function personView(p, data) {
  const facts = p.entries.map((x) => (data.get(x.rec.class.id).by.get(p.email))).filter(Boolean);
  const grades = facts.map((f) => f.percent).filter((x) => x !== null);
  return { name: p.name, email: p.email, period: facts.map((f) => f.period).sort(comparePeriod)[0] || '', percent: grades.length ? Math.min(...grades) : null, missing: facts.reduce((n, f) => n + f.missing, 0) };
}
export function orderStudents(people, data, o) {
  const e = effective('student', o);
  return sortRows(people, e.sort, e.dir, (p) => personView(p, data));
}

/** One student's page: the profile summary, their extra credit reports, and every class report filtered to them. */
export function studentPage(person, data, o) {
  const B = SUITE.student.blocks;
  const e = effective('student', o);
  const parts = new Set(o.sparts || STUDENT_PARTS);
  const want = (id) => parts.has(id); // only the parts the teacher ticked are built (#132)
  const entries = person.entries.map((x) => ({ d: data.get(x.rec.class.id), f: data.get(x.rec.class.id).by.get(person.email), rec: x.rec }));
  const clsName = (x) => x.rec.class.name;
  const classes = entries.map((x) => ({ classId: x.rec.class.id, className: clsName(x), period: x.rec.class.period || '' }));
  const tables = [];
  const P = SUITE.student.profileCols;
  if (want('profile')) tables.push(table('profile', B.profile, [col('cls', P.cls), col('period', P.period), col('grade', P.grade, true), col('letter', P.letter), col('missing', P.missing, true), col('completion', P.completion, true)],
    entries.map((x) => ({ cells: [clsName(x), x.rec.class.period || D, x.f.display, x.f.letter || D, String(x.f.missing), x.f.completionText] }))));
  // Extra credit: progress and final (when the class has it on).
  const EC = REPORTS.ec.cols;
  const ecEntries = entries.filter((x) => x.d.ecOn && x.d.ec && x.d.ec.get(person.email));
  const offNames = entries.filter((x) => !ecEntries.includes(x)).map(clsName);
  const ecNote = offNames.length ? `${offNames.join(', ')}: ${SUITE.student.ecOff}` : '';
  if (want('ec-progress')) tables.push(table('ec-progress', B.ecProgress, [col('cls', P.cls), col('qualifying', EC.qualifying, true), col('credit', EC.credit, true), col('needed', EC.needed, true), col('course', EC.course, true), col('note', EC.note)],
    ecEntries.map((x) => { const r = x.d.ec.get(person.email); return { cells: [clsName(x), r.qualifying, r.ecText, r.stillNeeded, r.course, r.note || D] }; }), { note: ecNote }));
  if (want('ec-final')) tables.push(table('ec-final', B.ecFinal, [col('cls', P.cls), col('credit', EC.credit, true), col('course', EC.course, true), col('final', EC.final, true), col('note', EC.note)],
    ecEntries.map((x) => { const r = x.d.ec.get(person.email); return { cells: [clsName(x), r.ecText, r.course, r.final, r.note || D] }; }), { note: ecNote }));
  // The class reports, filtered to this student.
  const M = REPORTS.missing.cols;
  if (want('missing')) tables.push(table('missing', B.missing, [col('cls', P.cls), col('assignment', M.assignment), col('category', M.category), col('due', M.due, true), col('max', M.max, true), col('days', M.days, true)],
    entries.flatMap((x) => (x.d.missing.get(person.email) || []).map((m) => ({ cells: [clsName(x), m.title, m.category, m.dueText, m.max, m.days] }))), { none: REPORTS.missing.none }));
  const DC = SUITE.student.distCols;
  if (want('distribution')) tables.push(table('distribution', B.distribution, [col('cls', DC.cls), col('band', DC.band), col('range', DC.range), col('students', DC.students, true), col('mark', DC.mark)],
    entries.flatMap((x) => {
      const mine = x.f.percent !== null ? bandOf(x.f.letter) : '';
      const rows = bands().map((b) => ({ cells: [clsName(x), b.letter, b.range, String(x.d.counts[b.letter]), mine === b.letter ? SUITE.student.here : ''] }));
      rows.push({ cells: [clsName(x), REPORTS.distribution.noGrade, REPORTS.distribution.noGradeRange, String(x.d.counts.none), x.f.percent === null ? SUITE.student.here : ''] });
      return rows;
    })));
  const CC = SUITE.completion.cols;
  if (want('completion')) tables.push(table('completion', B.completion, [col('cls', P.cls), col('assigned', CC.assigned, true), col('turned', CC.turned, true), col('missing', CC.missing, true), ...(e.excused ? [col('excused', CC.excused, true)] : []), col('completion', CC.completion, true)],
    entries.map((x) => ({ cells: [clsName(x), String(x.f.assigned), String(x.f.turned), String(x.f.missing), ...(e.excused ? [String(x.f.excused)] : []), x.f.completionText] }))));
  const FC = SUITE.final.cols;
  const anyEc = ecEntries.length > 0;
  if (want('final')) tables.push(table('final', B.final, [col('cls', P.cls), col('grade', FC.grade, true), col('letter', FC.letter), ...(anyEc ? [col('ec', FC.ec, true), col('final', FC.final, true), col('finalLetter', FC.finalLetter)] : []), col('missing', FC.missing, true)],
    entries.map((x) => { const r = x.d.ec && x.d.ec.get(person.email); return { cells: [clsName(x), r && r.courseDisplay ? r.courseDisplay : x.f.display, x.f.letter || D, ...(anyEc ? [r ? r.ecText : D, r && r.finalDisplay ? r.finalDisplay : D, r && r.finalLetter ? r.finalLetter : D] : []), String(x.f.missing)] }; })));
  const SC = SUITE.student.standingCols;
  if (want('standings')) tables.push(table('standings', B.standings, [col('cls', SC.cls), col('student', SC.student, true), col('average', SC.average, true), col('median', SC.median, true)],
    entries.map((x) => ({ cells: [clsName(x), x.f.display, pct(x.d.stats.average), pct(x.d.stats.median)] }))));
  const TC = REPORTS.tutoring.cols;
  if (want('tutoring')) tables.push(table('tutoring', B.tutoring, [col('cls', P.cls), col('grade', TC.grade, true), col('present', TC.present, true), col('late', TC.late, true), col('absent', TC.absent, true), col('cancelled', TC.cancelled, true)],
    entries.map((x) => { const t = (x.rec.attendanceTotals && x.rec.attendanceTotals[person.email]) || {}; return { cells: [clsName(x), x.f.display, String(t.present || 0), String(t.late || 0), String(t.absent || 0), String(t.cancelled || 0)] }; })));
  return { student: { name: person.name, email: person.email }, classes, tables, note: SUITE.student.topicNote };
}

/** The whole student report model. `pages` are built lazily by the page for big selections; here they are built for `count` people from `from`. */
export const studentRecords = (records, o) => ((o.sscope === 'one' || o.sscope === 'all') ? records : records.filter((r) => (o.sscope === 'class' ? r.class.id === o.sclass : o.sclasses.includes(r.class.id))));

export function buildStudentReport(records, o, ctx = {}, { from = 0, count = Infinity, data: prepared = null } = {}) {
  const recs = studentRecords(records, o);
  const data = prepared || prepareStudentData(recs, o, ctx);
  const people = orderStudents(selectStudents(recs, o), data, o);
  const chosen = people.slice(from, from + count);
  const sections = chosen.map((p) => studentPage(p, data, o));
  const scope = o.sscope === 'all' ? SUITE.student.metaScope.all() : recs.length === 1 ? recs[0].class.name : `${recs.length} classes`;
  const { lines, filters } = metaLines('student', o, ctx, { scope });
  return { suite: true, kind: 'student', title: SUITE.student.title, slug: SUITE.student.slug,
    header: { generatedAt: recs[0] ? recs[0].generatedAt : '', term: (recs[0] && recs[0].term && recs[0].term.label) || (ctx.term && ctx.term.label) || '' },
    options: o, meta: lines, filters, comment: commentRow(SUITE.student.title, lines), sections, total: people.length, empty: !people.length };
}

// ----- CSV rows (the on-screen tables, row for row) -----
/** Rows (arrays of cells) of a new class report: the comment row, then Class and Period plus the table's columns. Group headings are not data rows. */
export function suiteTable(report) {
  const out = [report.comment.slice()];
  if (report.kind === 'student') {
    for (const s of report.sections) {
      out.push([SUITE.student.csvTitle(report.title, `${s.student.name} <${s.student.email}>`)]);
      for (const t of s.tables) {
        out.push([], [t.caption], t.head.map((c) => c.label));
        for (const r of t.rows) out.push(r.cells.map(safe));
      }
      out.push([]);
    }
    return out;
  }
  const first = report.sections.flatMap((s) => s.tables)[0];
  if (!first) return out;
  const standings = report.kind === 'standings';
  out.push(standings ? first.head.map((c) => c.label) : ['Class', 'Period', ...first.head.map((c) => c.label)]);
  for (const s of report.sections) for (const t of s.tables) for (const r of t.rows) out.push(standings ? r.cells.map(safe) : [safe(s.className), safe(s.period), ...r.cells.map(safe)]);
  return out;
}
const safe = (v) => { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };

/** chemsis-<report>-<class or all-classes>-<semester>.csv (student reports: chemsis-student-reports-<scope>-<semester>.csv) */
export function suiteFilename(report, scopeName = '') {
  const n = report.sections.length;
  const who = report.kind === 'student' ? (report.options.sscope === 'one' && report.sections[0] ? slug(report.sections[0].student.name) : slug(scopeName) || report.options.sscope)
    : n === 1 && report.sections[0].classId ? slug(report.sections[0].className) : 'all-classes';
  return ['chemsis', report.slug, who, slug(report.header.term)].filter(Boolean).join('-') + '.csv';
}

/** The CSV rows of an existing report (extraTable) with the comment row in front. */
export function withComment(report, rows) { return [report.comment.slice(), ...rows]; }

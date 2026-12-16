// Gradebook row/column model and cell states (docs/old/v9-sis-ui-plan.md 7.3, 7.4). Pure: no DOM, no clock, no storage.
// Input is the `sisGetClass` record. Display numbers come from js/lib/sis/grade.js (never toFixed or Math.round here).
import { computeGrade, formatPoints, formatPercent, letterFor } from '../../../lib/sis/grade.js';
import { toRat, rat, ratAdd, bandFamily, percentDigits, spokenLetter } from '../../../lib/sis/scale.js';
import { ymd } from '../../../lib/sis/terms.js';

export const FROZEN_COLS = 2; // name, overall
export const ATTENTION = Object.freeze({ missing: 3, lowPercent: 70, noShows: 2 }); // same thresholds as sisHome

/** "2026-10-14T23:59:00-07:00" -> "10/14" (the teacher's calendar day as written, no time zone shift). */
export function shortDate(v) {
  const d = ymd(v);
  return d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '';
}

const hasNum = (v) => v !== '' && v != null && Number.isFinite(Number(v));
const byDue = (a, b) => {
  const x = ymd(a.dueAt) || '9999', y = ymd(b.dueAt) || '9999';
  return x < y ? -1 : x > y ? 1 : String(a.title).localeCompare(String(b.title));
};

/** points / possible * 100 as an exact rational, or null when there is no percent (no points, or 0 possible). */
export function percentRat(points, possible) {
  if (!hasNum(points) || !(Number(possible) > 0)) return null;
  const p = toRat(points), q = toRat(possible);
  return rat(p.n * 100n * q.d, p.d * q.n);
}

/**
 * One cell. `col` is a model column, `score` the score row or undefined.
 * kind: scored | missing | notturnedin | excused | notreleased | pending
 * band: 'a'..'f' tint family, only when the item counts for this student (released, scored, categorized).
 */
export function cellState(col, score) {
  const status = score ? score.status : 'notTurnedIn';
  const points = score && hasNum(score.points) ? Number(score.points) : null;
  const override = !!(score && score.isOverride);
  const base = { kind: 'notturnedin', band: '', counts: false, points: null, pointsText: '', percentText: '', percentDigits: '', letter: '', override, extra: false,
    cwPoints: override && score ? score.cwPoints : null, label: '', late: !!(score && score.late) };
  const withPoints = (kind) => {
    const r = percentRat(points, col.possible);
    return { ...base, kind, points, pointsText: formatPoints(points), percentText: r ? formatPercent(r) : '', percentDigits: r ? percentDigits(r) : '', letter: r ? letterFor(r) : '' };
  };
  if (status === 'excused' || (score && ['excused', 'na'].includes(String(score.code || '').toLowerCase()))) return { ...base, kind: 'excused', label: 'excused' };
  if (status === 'notReleased') return { ...withPoints('notreleased'), label: 'not released' };
  if (status === 'missing') {
    const counts = !!col.categoryId;
    return { ...base, kind: 'missing', counts, band: counts ? 'f' : '', label: 'missing', points: 0, pointsText: '0' };
  }
  if (status === 'scored' && points != null) {
    const s = withPoints('scored');
    const counts = !!col.categoryId;
    s.counts = counts;
    s.extra = counts && points > Number(col.possible || 0) && (col.possible > 0 || points > 0);
    s.band = counts ? (s.letter ? bandFamily(s.letter) : 'a') : ''; // zero-point extra credit has no percent: A tint
    if (s.extra && col.possible <= 0) s.letter = 'A+';
    return s;
  }
  const cw = score ? String(score.cwStatus || '') : '';
  if (col.source === 'cw' && ['submitted', 'pending', 'needs_grading', 'ungraded'].includes(cw)) return { ...base, kind: 'pending', label: 'not graded yet' };
  return { ...base, kind: 'notturnedin', label: 'not turned in' };
}

/** Spoken name of a cell (plan 9.1): "{student}, {item}: {score} of {points}, {percent} percent, {letter}. {status}. {Override}." */
export function cellName(student, col, st) {
  const head = `${student}, ${col.title}`;
  let tail;
  switch (st.kind) {
    case 'scored': tail = `${st.pointsText} of ${formatPoints(col.possible)}${st.percentDigits ? `, ${st.percentDigits} percent` : ''}${st.letter && st.counts ? `, ${spokenLetter(st.letter)}` : ''}`; break;
    case 'missing': tail = 'missing'; break;
    case 'excused': tail = 'excused'; break;
    case 'notreleased': tail = `${st.pointsText ? `${st.pointsText} of ${formatPoints(col.possible)}, ` : ''}not released, only staff can see this`; break;
    case 'pending': tail = 'not graded yet'; break;
    default: tail = 'not turned in';
  }
  const extras = [];
  if (st.extra) extras.push('Extra credit');
  if (st.override) extras.push('Changed by hand');
  if (col.categoryId === '' || col.categoryId == null) extras.push('Not counted until it has a category');
  return `${head}: ${tail}.${extras.length ? ' ' + extras.join('. ') + '.' : ''}`;
}

function normalizeResult(r) {
  const o = r && r.overall;
  const empty = !o || o.percent == null || !o.letter;
  return { empty, display: empty ? '—' : (o.display || formatPercent(toRat(o.percent))), letter: empty ? '' : o.letter, percent: empty ? null : Number(o.percent),
    missing: (r && r.missing) || 0, exact: empty ? null : toRat(o.percent) };
}

/** The engine result of one student, in the shape `results[email]` has. `scoreOf(itemId)` returns that student's score row or undefined. */
export function gradeStudent(record, email, scoreOf) {
  const { categories = [] } = record.settings || {};
  const scores = {};
  for (const it of record.items || []) {
    const s = scoreOf(it.id);
    if (!s) continue;
    scores[it.id] = { points: s.points, code: s.status === 'notReleased' ? 'na' : s.code, isOverride: s.isOverride };
  }
  const g = computeGrade({ categories, items: record.items || [], scores, today: record.generatedAt });
  return { g, result: { overall: { percent: g.percent, letter: g.letter, display: g.display }, missing: g.items.filter((r) => r.status === 'missing' && r.counts).length } };
}

// Fallback for students the reply has no `results` for (the seed fixture omits them; an edited student is recomputed locally): run the
// same engine the backend mirrors.
function computeResults(record, scoresBy, only) {
  const out = {};
  for (const st of record.students || []) {
    if (only && !only.has(st.email)) continue;
    try { out[st.email] = gradeStudent(record, st.email, (id) => scoresBy.get(st.email + '|' + id)).result; } catch { out[st.email] = { overall: { percent: null, letter: null, display: '—' }, missing: 0 }; }
  }
  return out;
}

/** Build the whole read-only model once per reply. */
export function buildModel(record) {
  const cats = (record.settings && record.settings.categories) || [];
  const catById = new Map(cats.map((c) => [c.id, c]));
  const scoresBy = new Map((record.scores || []).map((s) => [s.email + '|' + s.itemId, s]));
  const cols = [...(record.items || [])].sort(byDue).map((it) => {
    const cat = it.categoryId ? catById.get(it.categoryId) || null : null;
    return { id: it.id, title: it.title, categoryId: cat ? it.categoryId : '', categoryName: cat ? cat.name : '', possible: Number(it.pointsPossible) || 0,
      possibleText: formatPoints(it.pointsPossible), dueAt: it.dueAt || '', dueText: shortDate(it.dueAt), source: it.source || 'manual',
      released: it.released !== false, needsCategory: !cat };
  });
  const have = record.results || {};
  const need = new Set((record.students || []).filter((s) => !have[s.email]).map((s) => s.email));
  const results = need.size ? { ...have, ...computeResults(record, scoresBy, need) } : have;
  const rows = (record.students || []).map((s) => ({
    email: s.email, name: s.name || s.email, picture: s.picture || '', hasAccommodations: (s.accommodations || []).length > 0,
    result: normalizeResult(results[s.email]), absent: ((record.attendanceTotals || {})[s.email] || {}).absent || 0,
  }));
  const cells = new Map();
  for (const r of rows) for (const c of cols) cells.set(r.email + '|' + c.id, cellState(c, scoresBy.get(r.email + '|' + c.id)));
  return {
    classInfo: record.class || {}, categories: cats, cols, rows, cells, version: record.version || '', generatedAt: record.generatedAt || '',
    term: record.term || null, cell: (email, itemId) => cells.get(email + '|' + itemId),
  };
}

export function attentionReasons(row) {
  const out = [];
  if (row.result.missing >= ATTENTION.missing) out.push('missing_work');
  if (!row.result.empty && row.result.percent < ATTENTION.lowPercent) out.push('low_grade');
  if (row.absent >= ATTENTION.noShows) out.push('no_shows');
  return out;
}


/** Class average of one item, from counted cells only (scored, and missing as 0): total points over total possible. */
export function columnAverage(model, col, rows = model.rows) {
  let sum = rat(0), n = 0;
  for (const r of rows) {
    const st = model.cell(r.email, col.id);
    if (!st || !st.counts) continue;
    sum = ratAdd(sum, toRat(st.points)); n++;
  }
  if (!n || !(col.possible > 0)) return null;
  const poss = toRat(col.possible), total = rat(poss.n * BigInt(n), poss.d);
  const ex = rat(sum.n * 100n * total.d, sum.d * total.n);
  return { display: formatPercent(ex), letter: letterFor(ex), n };
}

/** Class average of the Overall column over the given rows. */
export function overallAverage(rows) {
  let sum = rat(0), n = 0;
  for (const r of rows) if (!r.result.empty) { sum = ratAdd(sum, r.result.exact); n++; }
  if (!n) return null;
  const ex = rat(sum.n, sum.d * BigInt(n));
  return { display: formatPercent(ex), letter: letterFor(ex), n };
}

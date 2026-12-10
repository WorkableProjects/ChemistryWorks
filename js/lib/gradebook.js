// Gradebook math (pure, DOM-free, unit-tested). Used by js/views/admin/gradebook.js.
//
//   normalizeSettings(raw)                 -> clean per-class settings (same rules as apps-script/Gradebook.gs)
//   latePenalty({ submittedAt, dueAt }, policy) -> { days, penalty }   penalty = percent of the score taken off
//   letterFor(pct, scale)                  -> "A-" ... from the class scale (default matches stats.js letterGrade)
//   standardLevel(pct)                     -> 0-4 (4 = 85%+, 3 = 70%+, 2 = 50%+, 1 = above 0, 0 = nothing yet)
//   computeGradebook({ students, assignments, rows, settings, overrides, now, tests })
//                                          -> { assignments, students: [{ email, name, cells, categories, total, letter, standards, standardsOverall }] }
//   toGradebookCsv(model, settings) / toClassroomTotalsCsv(model)
//
// Rules:
// - A student's score on an assignment is the final percentage of their newest submission of that test (extra attempts ignored),
//   minus the late penalty (percent of the score, `percentPerDay` for each started day after the grace period, at most `cap`).
// - Work still waiting for teacher grading is "pending" and not counted. Nothing handed in after the due date is "missing" (0).
// - Excused work is left out. Excused work never uses up a "drop lowest" (drops come from counted work only), and at least one
//   score always stays in a category.
// - The total is the weighted mean of the category averages; categories with no counted work are skipped and the weights of the
//   others are rescaled. Assignments with no category count in one "All work" category when the class has no categories at all;
//   with categories they are listed as "not counted" until the teacher files them.
// - Standards mode: for each tag, the percent over all of the student's submissions maps to a 4-point level; overall is the mean level.

import { csvField } from '../views/admin/stats.js';
import { tagStats } from './tag-stats.js';

export const MODES = ['points', 'standards'];

/** The default letter scale. Matches letterGrade() in js/views/admin/stats.js (checked by a unit test). */
export const DEFAULT_SCALE = [
  ['A+', 100], ['A', 93], ['A-', 90], ['B+', 87], ['B', 83], ['B-', 80], ['C+', 77], ['C', 73], ['C-', 70], ['D+', 67], ['D', 63], ['D-', 60], ['F', 0],
].map(([letter, min]) => ({ letter, min }));

export const LIMITS = { categories: 12, scale: 20, dropLowest: 5, graceHours: 720 };

const num = (v, fallback = 0) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : fallback; };
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const lower = (s) => String(s || '').trim().toLowerCase();

/* ---------------------------------------------------------------- settings */

export function defaultSettings() {
  return {
    categories: [],
    assignmentCategory: {},
    latePolicy: { percentPerDay: 0, cap: 50, graceHours: 0 },
    scale: DEFAULT_SCALE.map((s) => ({ ...s })),
    mode: 'points',
  };
}

/** Weights 0-100. When they do not add up to 100 they are scaled to 100 (all zero stays zero). */
export function normalizeWeights(weights) {
  const w = weights.map((x) => clamp(num(x), 0, 100));
  const sum = w.reduce((a, b) => a + b, 0);
  if (sum <= 0 || Math.abs(sum - 100) < 0.05) return w.map(round1);
  const scaled = w.map((x) => round1((x / sum) * 100));
  // Put the rounding remainder on the largest weight so the total is exactly 100.
  const diff = round1(100 - scaled.reduce((a, b) => a + b, 0));
  if (diff !== 0) { const at = scaled.indexOf(Math.max(...scaled)); scaled[at] = round1(scaled[at] + diff); }
  return scaled;
}

/** Clean any settings object (from storage, the backend or the form). Never throws. */
export function normalizeSettings(raw) {
  const r = isObj(raw) ? raw : {};
  const base = defaultSettings();
  const seen = new Set();
  let cats = (Array.isArray(r.categories) ? r.categories : []).filter(isObj).slice(0, LIMITS.categories).map((c, i) => {
    let id = SAFE_ID.test(String(c.id || '')) ? String(c.id) : `cat${i + 1}`;
    while (seen.has(id)) id += 'x';
    seen.add(id);
    const name = String(c.name == null ? '' : c.name).trim().slice(0, 60) || `Category ${i + 1}`;
    return { id, name, weight: clamp(num(c.weight), 0, 100), dropLowest: Math.round(clamp(num(c.dropLowest), 0, LIMITS.dropLowest)) };
  });
  const weights = normalizeWeights(cats.map((c) => c.weight));
  cats = cats.map((c, i) => ({ ...c, weight: weights[i] }));
  const assignmentCategory = {};
  if (isObj(r.assignmentCategory)) {
    for (const [aid, cid] of Object.entries(r.assignmentCategory)) if (SAFE_ID.test(aid) && seen.has(String(cid))) assignmentCategory[aid] = String(cid);
  }
  const lp = isObj(r.latePolicy) ? r.latePolicy : {};
  const latePolicy = {
    percentPerDay: round2(clamp(num(lp.percentPerDay, base.latePolicy.percentPerDay), 0, 100)),
    cap: round2(clamp(num(lp.cap, base.latePolicy.cap), 0, 100)),
    graceHours: round2(clamp(num(lp.graceHours, 0), 0, LIMITS.graceHours)),
  };
  return { categories: cats, assignmentCategory, latePolicy, scale: normalizeScale(r.scale), mode: MODES.includes(r.mode) ? r.mode : 'points' };
}

/** A usable letter scale: unique letters, highest cut-off first, always ending at 0. Invalid or empty -> the default. */
export function normalizeScale(raw) {
  const out = [];
  const used = new Set();
  for (const s of (Array.isArray(raw) ? raw : []).slice(0, LIMITS.scale)) {
    if (!isObj(s)) continue;
    const letter = String(s.letter == null ? '' : s.letter).trim().slice(0, 3);
    const min = clamp(num(s.min, NaN), 0, 100);
    if (!letter || !Number.isFinite(min) || used.has(letter)) continue;
    used.add(letter);
    out.push({ letter, min: round2(min) });
  }
  if (!out.length) return DEFAULT_SCALE.map((s) => ({ ...s }));
  out.sort((a, b) => b.min - a.min);
  if (out[out.length - 1].min > 0) out.push({ letter: used.has('F') ? 'F*' : 'F', min: 0 });
  return out;
}

/* ---------------------------------------------------------------- letters, levels */

/** Letter for a percentage on `scale` (default scale when omitted). null when there is no percentage. */
export function letterFor(pct, scale = DEFAULT_SCALE) {
  if (pct === null || pct === undefined || pct === '' || !Number.isFinite(Number(pct))) return null;
  const n = Number(pct);
  const s = Array.isArray(scale) && scale.length ? scale : DEFAULT_SCALE;
  const hit = [...s].sort((a, b) => b.min - a.min).find((x) => n >= x.min);
  return hit ? hit.letter : s[s.length - 1].letter;
}

/** Standards level (0-4) for a percentage. */
export function standardLevel(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n >= 85) return 4;
  if (n >= 70) return 3;
  if (n >= 50) return 2;
  return 1;
}

export const LEVEL_NAMES = ['Not yet', 'Beginning', 'Developing', 'Proficient', 'Advanced'];

/* ---------------------------------------------------------------- late policy */

const ms = (v) => { if (v instanceof Date) return v.getTime(); if (v === '' || v == null) return null; const t = Date.parse(v); return Number.isFinite(t) ? t : null; };

/**
 * Late penalty for work handed in at `submittedAt` for something due at `dueAt`:
 * hours past the due time minus the grace period, rounded up to whole days, times percentPerDay, at most `cap`.
 * -> { days, penalty } with penalty in percent of the score (0 when on time, no due date or no policy).
 */
export function latePenalty({ submittedAt, dueAt } = {}, policy = {}) {
  const sub = ms(submittedAt);
  const due = ms(dueAt);
  const per = clamp(num(policy.percentPerDay), 0, 100);
  if (sub === null || due === null) return { days: 0, penalty: 0 };
  const over = (sub - due) / 3600000 - clamp(num(policy.graceHours), 0, LIMITS.graceHours);
  if (over <= 0) return { days: 0, penalty: 0 };
  const days = Math.ceil(over / 24);
  return { days, penalty: round2(Math.min(clamp(num(policy.cap, 100), 0, 100), days * per)) };
}

/** "Late work loses 10% per day, up to 50%." or '' when the class has no late policy. */
export function latePolicyText(policy) {
  const p = policy || {};
  const per = clamp(num(p.percentPerDay), 0, 100);
  if (per <= 0) return '';
  const cap = clamp(num(p.cap, 100), 0, 100);
  const grace = clamp(num(p.graceHours), 0, LIMITS.graceHours);
  const f = (n) => String(round2(n));
  let s = `Late work loses ${f(per)}% per day`;
  if (cap > 0 && cap < 100) s += `, up to ${f(cap)}%`;
  s += '.';
  if (grace > 0) s += ` You have a ${f(grace)}-hour grace period after the due time.`;
  return s;
}

/* ---------------------------------------------------------------- cells */

/** The student's newest counted submission of a test (extra attempts ignored), or null. `rows` are normalized result rows. */
export function pickSubmission(rows, email, testCode) {
  const e = lower(email);
  const code = String(testCode || '').trim().toUpperCase();
  let best = null;
  for (const r of rows || []) {
    if (!r || lower(r.student_email) !== e || String(r.test_code || '').trim().toUpperCase() !== code || r.status === 'Extra attempt') continue;
    if (!best || String(r.timestamp) >= String(best.timestamp)) best = r;
  }
  return best;
}

function cellFor({ row, assignment, override, policy, now }) {
  const o = isObj(override) ? override : {};
  if (o.excused === true) return { state: 'excused', pct: null, raw: null, late: false, penalty: 0, days: 0, overridden: true, override: o, submittedAt: row ? row.timestamp : '' };
  const due = ms(assignment.dueAt);
  let state;
  let raw = null;
  let submittedAt = '';
  if (row) {
    submittedAt = row.timestamp || '';
    if (row.status === 'Needs grading') state = 'pending';
    else { state = 'graded'; raw = Number.isFinite(Number(row.percentage)) ? Number(row.percentage) : 0; }
  } else if (o.missing === true || (due !== null && now > due)) {
    state = 'missing'; raw = 0;
  } else {
    state = 'empty';
  }
  // A teacher-typed score replaces whatever was computed (and is not reduced again for lateness).
  const hasScore = o.score !== undefined && o.score !== null && o.score !== '' && Number.isFinite(Number(o.score));
  let late = false;
  let penalty = 0;
  let days = 0;
  if (state === 'graded') {
    const auto = latePenalty({ submittedAt, dueAt: assignment.dueAt }, policy);
    late = o.late === undefined ? auto.days > 0 : o.late === true;
    if (late && o.late === true && auto.days === 0) { const p = clamp(num(policy.percentPerDay), 0, 100); penalty = Math.min(clamp(num(policy.cap, 100), 0, 100), p); days = 1; }
    else if (late) { penalty = auto.penalty; days = auto.days; }
  }
  if (hasScore) {
    return { state: state === 'empty' || state === 'pending' ? 'graded' : state === 'missing' ? 'graded' : state, pct: round2(clamp(Number(o.score), 0, 100)), raw: round2(clamp(Number(o.score), 0, 100)), late, penalty: 0, days, overridden: true, override: o, submittedAt };
  }
  const pct = raw === null ? null : round2(raw * (1 - penalty / 100));
  return { state, pct, raw: raw === null ? null : round2(raw), late, penalty, days, overridden: Object.keys(o).length > 0, override: o, submittedAt };
}

const counted = (c) => (c.state === 'graded' || c.state === 'missing') && c.pct !== null;

/** Average of counted cell percentages after dropping the lowest `drop` (never the last one). */
export function categoryAverage(pcts, drop = 0) {
  const list = pcts.filter((p) => Number.isFinite(p)).sort((a, b) => a - b);
  if (!list.length) return { avg: null, count: 0, dropped: 0 };
  const dropped = Math.min(Math.max(0, Math.floor(drop)), list.length - 1);
  const kept = list.slice(dropped);
  return { avg: round2(kept.reduce((a, b) => a + b, 0) / kept.length), count: list.length, dropped };
}

/** Weighted total of category averages ({ avg, weight }); categories without an average are skipped and the rest rescaled. */
export function weightedTotal(parts) {
  const live = parts.filter((p) => p.avg !== null && Number.isFinite(p.avg));
  if (!live.length) return null;
  const w = live.reduce((a, p) => a + Math.max(0, p.weight), 0);
  if (w <= 0) return round2(live.reduce((a, p) => a + p.avg, 0) / live.length); // all weights zero: plain mean
  return round2(live.reduce((a, p) => a + p.avg * Math.max(0, p.weight), 0) / w);
}

/** Per-tag standards for one student: [{ id, percent, level }] and the overall mean level (null with no data). */
export function standardsFor(subs, testFor) {
  const stats = tagStats(subs, testFor, { releasedOnly: false });
  const rows = stats.filter((s) => s.possible > 0).map((s) => ({ id: s.id, percent: s.percent, level: standardLevel(s.percent), questions: s.questions }));
  const overall = rows.length ? round1(rows.reduce((a, s) => a + s.level, 0) / rows.length) : null;
  return { rows, overall };
}

/* ---------------------------------------------------------------- the whole gradebook */

/**
 * students    [{ email, name? }]               (the class roster; names fill in from submissions)
 * assignments [{ id, testCode, title, dueAt }] (the class's assignments)
 * rows        normalized result rows for those tests (see normalizeRow in js/views/admin/stats.js)
 * overrides   { [email]: { [assignmentId]: { score?, excused?, late?, missing? } } }
 * tests       { [CODE]: test } for standards mode (tags per question)
 */
export function computeGradebook({ students = [], assignments = [], rows = [], settings = null, overrides = {}, now = Date.now(), tests = {} } = {}) {
  const s = normalizeSettings(settings);
  const policy = s.latePolicy;
  const hasCats = s.categories.length > 0;
  const catOf = (a) => (hasCats ? (s.assignmentCategory[a.id] || null) : '_all');
  const cats = hasCats ? s.categories : [{ id: '_all', name: 'All work', weight: 100, dropLowest: 0 }];
  const names = new Map();
  for (const r of rows) if (r && r.student_email && r.student_name) names.set(lower(r.student_email), String(r.student_name).trim());
  const standards = s.mode === 'standards';
  const testFor = (sub) => tests[String(sub.row ? sub.row.test_code : '').toUpperCase()] || tests[sub.row && sub.row.test_code] || null;
  const out = (Array.isArray(students) ? students : []).map((st) => {
    const email = lower(st.email);
    const ov = isObj(overrides[email]) ? overrides[email] : isObj(overrides[st.email]) ? overrides[st.email] : {};
    const cells = {};
    const picked = [];
    for (const a of assignments) {
      const row = pickSubmission(rows, email, a.testCode);
      if (row) picked.push(row);
      cells[a.id] = cellFor({ row, assignment: a, override: ov[a.id], policy, now });
    }
    const categories = {};
    for (const c of cats) {
      const pcts = assignments.filter((a) => catOf(a) === c.id).map((a) => cells[a.id]).filter(counted).map((cell) => cell.pct);
      categories[c.id] = { ...categoryAverage(pcts, c.dropLowest), weight: c.weight };
    }
    const total = weightedTotal(cats.map((c) => ({ avg: categories[c.id].avg, weight: c.weight })));
    let stds = [];
    let overall = null;
    if (standards) {
      const subs = picked.map((row) => ({ row, responses: row.auto_responses || row.responses, grades: row.grades }));
      const r = standardsFor(subs, testFor);
      stds = r.rows; overall = r.overall;
    }
    return { email, name: names.get(email) || String(st.name || '').trim(), cells, categories, total, letter: letterFor(total, s.scale), standards: stds, standardsOverall: overall };
  });
  const uncategorized = hasCats ? assignments.filter((a) => !catOf(a)).map((a) => a.id) : [];
  return { settings: s, categories: cats, assignments, students: out, uncategorized, mode: s.mode };
}

/** Class summary: mean total and letter spread. */
export function classSummary(model) {
  const totals = model.students.map((x) => x.total).filter((t) => t !== null);
  const mean = totals.length ? round2(totals.reduce((a, b) => a + b, 0) / totals.length) : null;
  const spread = {};
  for (const st of model.students) if (st.letter) spread[st.letter] = (spread[st.letter] || 0) + 1;
  return { mean, count: totals.length, spread };
}

/* ---------------------------------------------------------------- CSV */

const splitName = (name) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return { last: parts.length > 1 ? parts[parts.length - 1] : '', first: parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '' };
};
const cellText = (c) => (c.state === 'excused' ? 'EX' : c.state === 'pending' ? '' : c.pct === null ? '' : c.pct);
const line = (cols) => cols.map(csvField).join(',');

/** Full gradebook CSV: one row per student with every assignment, category averages, total and letter (or standards). */
export function toGradebookCsv(model, tagName = (id) => id) {
  const { settings: s, assignments, categories } = model;
  const head = ['Last Name', 'First Name', 'Email'];
  const std = model.mode === 'standards';
  const tagIds = std ? [...new Set(model.students.flatMap((x) => x.standards.map((t) => t.id)))].sort() : [];
  if (!std) {
    head.push(...assignments.map((a) => a.title || a.testCode));
    if (model.categories.length && s.categories.length) head.push(...categories.map((c) => `${c.name} average`));
    head.push('Total %', 'Letter');
  } else {
    head.push(...tagIds.map((id) => `${tagName(id)} (0-4)`), 'Overall (0-4)');
  }
  const lines = [line(head)];
  for (const st of model.students) {
    const n = splitName(st.name);
    const cols = [n.last, n.first, st.email];
    if (!std) {
      cols.push(...assignments.map((a) => cellText(st.cells[a.id])));
      if (s.categories.length) cols.push(...categories.map((c) => (st.categories[c.id].avg === null ? '' : st.categories[c.id].avg)));
      cols.push(st.total === null ? '' : st.total, st.letter || '');
    } else {
      cols.push(...tagIds.map((id) => { const t = st.standards.find((x) => x.id === id); return t ? t.level : ''; }), st.standardsOverall === null ? '' : st.standardsOverall);
    }
    lines.push(line(cols));
  }
  return lines.join('\r\n') + '\r\n';
}

/** Classroom "Import grades" shape with one column: the course total (percent), or the overall standards level. */
export function toClassroomTotalsCsv(model, columnName = '') {
  const std = model.mode === 'standards';
  const col = columnName || (std ? 'Standards overall (0-4)' : 'Course total (%)');
  const lines = [line(['Last Name', 'First Name', 'Email Address', col])];
  for (const st of model.students) {
    const n = splitName(st.name);
    const v = std ? st.standardsOverall : st.total;
    lines.push(line([n.last, n.first, st.email, v === null ? '' : v]));
  }
  return lines.join('\r\n') + '\r\n';
}

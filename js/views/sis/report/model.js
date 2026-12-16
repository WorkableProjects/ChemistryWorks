// Assignments by topic: the pure report builder (no DOM, no network). Takes a sisTopicReport / sisMyTopicReport reply and the
// gradebook categories and returns the pages to print (docs/old/v9-sis-plan.md section 7, docs/old/v9-sis-ui-plan.md section 14).
// Every percent goes through the grade engine's formatter; the totals come from the reply, which the backend computed with the same
// engine over only this topic's counted rows (tests check that they agree with js/lib/sis/grade.js).
import { formatPercent, formatPoints, letterFor } from '../../../lib/sis/grade.js';
import { ymd } from '../../../lib/sis/terms.js';
import { REPORT } from './copy.js';

/** "2026-10-14T08:00:00-07:00" -> "10/14/26". Keeps the date part of the string, so the time zone never moves it. */
export function shortDate(v) {
  const d = ymd(v);
  return d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(2, 4)}` : '';
}

const hasNum = (x) => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x));
const catMap = (categories) => new Map((categories || []).map((c) => [c.id, c]));

/** One assignment row. `n` is the running number on the page. Nothing is computed beyond choosing words and formatting. */
export function rowModel(r, n, { categories = [], audience = 'staff' } = {}) {
  const cats = catMap(categories);
  const status = String(r.status || '');
  const measured = hasNum(r.points) && hasNum(r.max);
  const cat = r.categoryId && cats.get(r.categoryId);
  const category = cat ? cat.name : audience === 'student' ? REPORT.notCountedYet : REPORT.needsCategory;
  const subsetMissing = status === 'missing' && hasNum(r.points) && !hasNum(r.max); // draw-a-subset test: Max unknown
  const out = {
    n, itemId: r.itemId, tagId: r.tagId, title: r.title, category, status,
    assigned: shortDate(r.assignedAt), due: shortDate(r.dueAt), turnedIn: shortDate(r.submittedAt),
    correct: hasNum(r.correct) ? String(r.correct) : REPORT.dash,
    of: hasNum(r.of) ? String(r.of) : REPORT.dash,
    points: hasNum(r.points) ? formatPoints(r.points) : REPORT.dash,
    max: hasNum(r.max) ? formatPoints(r.max) : REPORT.dash,
    percent: REPORT.dash, letter: '', statusWord: '',
    counts: !!r.counts, countsText: r.counts ? REPORT.yes : REPORT.no, countsReason: r.counts ? '' : String(r.countsReason || ''),
    comment: String(r.comment || ''), partlyGraded: !!r.partlyGraded, subsetMissing,
    notReleased: audience === 'staff' && r.released === false,
    marks: '',
  };
  if (status === 'excused' || status === 'notTurnedIn') {
    out.correct = out.of = out.points = out.max = REPORT.dash;
    out.statusWord = status === 'excused' ? REPORT.status.excused : REPORT.status.notTurnedIn;
  } else if (status === 'missing') {
    out.statusWord = REPORT.status.missing;
  } else if (measured && Number(r.max) > 0 && hasNum(r.percent)) {
    out.percent = formatPercent(r.percent);
    out.letter = letterFor(r.percent) || '';
  }
  if (subsetMissing) out.marks += '*';
  if (out.partlyGraded) out.marks += '†';
  out.percentText = out.statusWord || (out.letter ? `${out.percent} ${out.letter}` : out.percent);
  return out;
}

/** Totals in the grouped sis-totals layout: group headings (display labels, with their combined weight), indented categories,
 *  a category with no group on its own row, the Total row last. */
export function totalsModel(totals, categories) {
  const cats = [...(categories || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const byId = new Map(((totals && totals.categories) || []).map((c) => [c.id, c]));
  const lines = [];
  const seen = new Map();
  for (const c of cats) {
    const t = byId.get(c.id) || { active: false };
    const line = {
      type: 'category', id: c.id, name: c.name, indent: false,
      weight: formatPercent(c.weight), active: !!t.active,
      points: t.active ? formatPoints(t.earned) : REPORT.dash,
      max: t.active ? formatPoints(t.possible) : REPORT.dash,
      percent: t.active ? t.display : REPORT.dash,
      letter: t.active && t.letter ? t.letter : '',
      note: t.active ? '' : REPORT.totals.notCounted,
    };
    if (!c.group) { lines.push(line); continue; }
    let g = seen.get(c.group);
    if (!g) { g = { type: 'heading', label: c.group, weightHundredths: 0, at: lines.length }; seen.set(c.group, g); lines.push(g); }
    g.weightHundredths += Math.floor(Number(c.weight) * 100 + 1e-6);
    line.indent = true;
    // keep a group's categories together, right under its heading
    let at = lines.indexOf(g) + 1;
    while (at < lines.length && lines[at].indent) at++;
    lines.splice(at, 0, line);
  }
  for (const l of lines) if (l.type === 'heading') l.weight = `${formatPoints(l.weightHundredths / 100)}%`;
  const o = (totals && totals.overall) || {};
  const total = { type: 'total', label: REPORT.totals.total, percent: o.letter ? o.display : REPORT.dash, letter: o.letter || '' };
  lines.push(total);
  return { lines, total, empty: !o.letter };
}

/** Points and Max of a topic total: the engine's counted category sums. */
function sums(totals) {
  let earned = 0, possible = 0;
  for (const c of (totals && totals.categories) || []) if (c.active) { earned += Number(c.earned) || 0; possible += Number(c.possible) || 0; }
  return { earned, possible, any: ((totals && totals.categories) || []).some((c) => c.active) };
}

const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.email.localeCompare(b.email);

/** Class summary rows for one topic, alphabetical. */
export function summaryRows(students, tagId) {
  return students.map((s) => {
    const t = (s.totals || {})[tagId];
    const m = sums(t);
    const o = (t && t.overall) || {};
    return {
      name: s.name || s.email, email: s.email,
      points: m.any ? formatPoints(m.earned) : REPORT.dash, max: m.any ? formatPoints(m.possible) : REPORT.dash,
      percent: o.letter ? o.display : REPORT.dash, letter: o.letter || '', percentValue: o.letter ? o.percent : null,
      missing: t ? Number(t.missing) || 0 : 0,
      ec: s.ec && s.ec.enabled ? s.ec.display + (s.ec.manual ? ' (manual)' : s.ec.adjust ? ' (adjusted)' : '') : REPORT.dash,
    };
  }).sort(byName);
}

/** Sort for the on-screen class summary. Print is always alphabetical. */
export function sortSummary(rows, key = 'name', dir = 'asc') {
  const f = dir === 'desc' ? -1 : 1;
  const nullLast = (a, b, fn) => (a === null && b === null ? 0 : a === null ? 1 : b === null ? -1 : f * fn(a, b));
  const cmp = {
    name: (a, b) => f * byName(a, b),
    percent: (a, b) => nullLast(a.percentValue, b.percentValue, (x, y) => x - y) || byName(a, b),
    missing: (a, b) => f * (a.missing - b.missing) || byName(a, b),
  }[key] || byName;
  return [...rows].sort(cmp);
}

/**
 * @param reply  sisTopicReport / sisMyTopicReport reply: { class, term, generatedAt, topics, students: [{ email, name, rows, totals }] }
 * @param opts   { scope: 'student' | 'class', categories, audience: 'staff' | 'student' }
 * @returns {{ scope, audience, header, topics, pages, students }} pages in print order:
 *   class scope: one summary page per topic, then each student's topic pages (alphabetical, students with no rows on a topic skipped);
 *   student scope: one page per topic (an empty page says so).
 */
export function buildReport(reply, { scope = 'student', categories = [], audience = 'staff' } = {}) {
  const topics = reply.topics || [];
  const students = [...(reply.students || [])].sort(byName);
  const cls = reply.class || {};
  const term = reply.term || {};
  const header = {
    className: cls.name || '', period: cls.period ? REPORT.period(cls.period) : REPORT.noPeriod, term: term.label || '',
    termLine: [term.label, cls.period ? REPORT.period(cls.period) : REPORT.noPeriod].filter(Boolean).join(' · '),
    classLine: [cls.name, term.label, cls.period ? REPORT.period(cls.period) : REPORT.noPeriod].filter(Boolean).join(' · '),
    generatedAt: reply.generatedAt || '',
  };
  const pages = [];
  // "Show extra credit status at the bottom of reports" (Setup): each student page ends with the student's current EC.
  const ecOn = !!(reply.ec && reply.ec.enabled && reply.ec.onReports);
  const pageFor = (topic, s) => {
    const rows = (s.rows || []).filter((r) => r.tagId === topic.tagId).map((r, i) => rowModel(r, i + 1, { categories, audience }));
    return {
      kind: 'student', topic, student: { name: s.name || s.email, email: s.email }, rows,
      totals: totalsModel((s.totals || {})[topic.tagId], categories),
      notes: { subset: rows.some((r) => r.subsetMissing), partly: rows.some((r) => r.partlyGraded) },
      empty: rows.length === 0,
      ec: ecOn && s.ec && s.ec.enabled ? { ...s.ec, final: s.final || null } : null,
    };
  };
  if (scope === 'class') {
    for (const t of topics) pages.push({ kind: 'summary', topic: t, rows: summaryRows(students, t.tagId) });
    for (const s of students) for (const t of topics) {
      const p = pageFor(t, s);
      if (!p.empty) pages.push(p);
    }
  } else {
    for (const t of topics) for (const s of students.slice(0, 1)) pages.push(pageFor(t, s));
  }
  return { scope, audience, header, topics, pages, ecOn, students: students.map((s) => ({ name: s.name || s.email, email: s.email })) };
}

/** The numbers the report shows for one student and topic, as plain values: used by tests to compare with the grade engine. */
export const topicRowsOf = (reply, email, tagId) => {
  const s = (reply.students || []).find((x) => x.email === email);
  return s ? (s.rows || []).filter((r) => r.tagId === tagId) : [];
};

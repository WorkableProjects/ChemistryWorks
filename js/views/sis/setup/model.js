// ChemSIS Gradebook setup: pure model (no DOM). Weights are integer hundredths of a percent so nothing is ever rounded:
// the text a person types is parsed by hand, and the same hundredths are formatted back.
// Plan: docs/old/v9-sis-plan.md "Grading categories" and docs/old/v9-sis-ui-plan.md section 8.3.

export const GROUPS = Object.freeze(['Assessments', 'Labs']); // the named groups; '' is "No group"
const FULL = 10000; // 100.00 %

/** "35", "35.5", "35.25" -> 3500, 3550, 3525. NaN for blank, negative, more than 2 decimals, or above 100. */
export function parseHund(text) {
  const m = /^\s*(\d{1,3})(?:\.(\d{0,2}))?\s*$/.exec(String(text ?? ''));
  if (!m) return NaN;
  const v = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0') || 0);
  return v > FULL ? NaN : v;
}

/** 3550 -> "35.50" (always 2 decimals). */
export const fmtHund = (n) => `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
/** 3500 -> "35", 3550 -> "35.5" (legend labels). */
export const fmtHundShort = (n) => fmtHund(n).replace(/\.?0+$/, '');

let seq = 0;
const newId = () => `cat_${Date.now().toString(36)}${(seq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Server categories -> editable rows. weightText is exactly what the input shows. */
export function toDraft(categories) {
  const rows = (categories || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0))
    .map((c) => ({ id: c.id, name: c.name || '', group: c.group || '', weightText: fmtHund(parseHund(String(c.weight)) || 0) }));
  return normalize(rows);
}

/** Group rank: Assessments, Labs, other named groups (first seen), then ungrouped. Stable inside a group. */
export function normalize(rows) {
  const others = [];
  for (const r of rows) if (r.group && !GROUPS.includes(r.group) && !others.includes(r.group)) others.push(r.group);
  const rank = (g) => (g === '' ? 1000 : GROUPS.includes(g) ? GROUPS.indexOf(g) : GROUPS.length + others.indexOf(g));
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r.group) - rank(b.r.group) || a.i - b.i).map((x) => x.r);
}

export const newCategory = () => ({ id: newId(), name: '', group: '', weightText: '0.00' });

/** Swap with the neighbour in the same group. Returns a new array (or the same one at an edge). */
export function move(rows, id, dir) {
  const i = rows.findIndex((r) => r.id === id);
  if (i < 0) return rows;
  let j = i + dir;
  while (j >= 0 && j < rows.length && rows[j].group !== rows[i].group) j += dir;
  if (j < 0 || j >= rows.length) return rows;
  const out = rows.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
export const canMove = (rows, id, dir) => move(rows, id, dir) !== rows;

export function setGroup(rows, id, group) {
  return normalize(rows.map((r) => (r.id === id ? { ...r, group } : r)));
}

/** { hund: [int|NaN], total: int|NaN, diff: int (100% minus total), state: 'exact'|'under'|'over'|'invalid' } */
export function weightStatus(rows) {
  const hund = rows.map((r) => parseHund(r.weightText));
  if (!rows.length || hund.some(Number.isNaN)) return { hund, total: NaN, diff: NaN, state: 'invalid' };
  const total = hund.reduce((a, b) => a + b, 0);
  return { hund, total, diff: FULL - total, state: total === FULL ? 'exact' : total < FULL ? 'under' : 'over' };
}

export const namesOk = (rows) => rows.every((r) => r.name.trim() && r.name.trim().length <= 80);

/** The sisSaveGradebook categories array (order follows the list). */
export const toPayload = (rows) => rows.map((r, i) => ({ id: r.id, group: r.group, name: r.name.trim(), weight: parseHund(r.weightText) / 100, order: i + 1 }));

/** Weight changes against the saved rows: [{ name, from, to }] (hundredths), biggest absolute change first. Added/removed rows count from/to 0. */
export function weightChanges(saved, rows) {
  const was = new Map(saved.map((r) => [r.id, { name: r.name, h: parseHund(r.weightText) }]));
  const out = [];
  for (const r of rows) {
    const from = was.has(r.id) ? was.get(r.id).h : 0, to = parseHund(r.weightText);
    if (from !== to) out.push({ name: r.name.trim() || was.get(r.id)?.name || '', from, to });
    was.delete(r.id);
  }
  for (const [, v] of was) if (v.h) out.push({ name: v.name, from: v.h, to: 0 });
  return out.sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from));
}

// ----- semesters -----

const DAY = 86400000;
const dayNum = (s) => Math.floor(Date.parse(`${s}T00:00:00Z`) / DAY);
const fromDayNum = (n) => new Date(n * DAY).toISOString().slice(0, 10);
/** A real calendar day written YYYY-MM-DD. */
export function validDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/**
 * terms: [{ id, label, start, end }] (edited copies). Returns
 *   errors:   [{ kind: 'missing'|'order'|'overlap', id?, a?, b?, date? }]  block saving
 *   warnings: [{ kind: 'gap', from, to }]                                  do not block (days between two semesters)
 * Overlap is reported on the later semester's first day; backend rule is start <= previous end.
 */
export function validateTerms(terms) {
  const errors = [], warnings = [];
  const ok = [];
  for (const t of terms) {
    if (!validDay(t.start) || !validDay(t.end)) { errors.push({ kind: 'missing', id: t.id, label: t.label }); continue; }
    if (t.end <= t.start) { errors.push({ kind: 'order', id: t.id, label: t.label }); continue; }
    ok.push(t);
  }
  const sorted = ok.slice().sort((a, b) => (a.start < b.start ? -1 : 1));
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i - 1], n = sorted[i];
    if (n.start <= p.end) errors.push({ kind: 'overlap', a: p.label, b: n.label, date: n.start });
    else if (dayNum(n.start) - dayNum(p.end) > 1) warnings.push({ kind: 'gap', from: fromDayNum(dayNum(p.end) + 1), to: fromDayNum(dayNum(n.start) - 1) });
  }
  return { errors, warnings };
}

/** Unsaved state: a stable string of everything the page edits. */
export const snapshot = ({ cats, terms, term, missingZero }) => JSON.stringify({
  c: cats.map((r) => [r.id, r.name, r.group, r.weightText]),
  t: terms.map((t) => [t.id, t.start, t.end]), term, mz: !!missingZero,
});

/** How many separate things differ (for "You changed N things"). */
export function changeCount(a, b) {
  let n = 0;
  const ids = new Set([...a.cats.map((r) => r.id), ...b.cats.map((r) => r.id)]);
  const A = new Map(a.cats.map((r) => [r.id, r])), B = new Map(b.cats.map((r) => [r.id, r]));
  for (const id of ids) {
    const x = A.get(id), y = B.get(id);
    if (!x || !y || x.name !== y.name || x.group !== y.group || x.weightText !== y.weightText) n++;
  }
  if (a.cats.map((r) => r.id).join() !== b.cats.map((r) => r.id).join() && n === 0) n++;
  a.terms.forEach((t, i) => { const u = b.terms[i]; if (!u || t.start !== u.start || t.end !== u.end) n++; });
  if (a.term !== b.term) n++;
  if (!!a.missingZero !== !!b.missingZero) n++;
  return n;
}

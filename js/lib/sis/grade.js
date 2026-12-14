// ChemSIS grade engine (plan section 5). Pure functions: no DOM, no storage, inputs are never mutated.
//
// input = { categories:[{id,name,group,weight}], items:[{id,title,categoryId,pointsPossible,dueAt,released}],
//           scores:{ [itemId]:{ points, code, isOverride } }, today?, term?, dropped?:[itemId] }
// code: '' | 'excused' | 'na' (not counted, not missing) | 'missing' | 'tx' (not counted, shown missing).
// A score row with isOverride is simply the effective score (it already masks the ChemistryWorks one).
import { rat, ratAdd, trunc100, letterFor, scaleMarker, formatPercent, percentDigits } from './scale.js';
import { ymd, inTerm } from './terms.js';

export { letterFor, scaleMarker, formatPercent, percentDigits };

const h100 = (x) => BigInt(Math.round(Number(x) * 100)); // points as integer hundredths

// Points: up to 2 decimals, trailing zeros trimmed ("18", "18.5", "18.25"). Built by hand, no toFixed.
export function formatPoints(x) {
  if (x == null || x === '' || !Number.isFinite(Number(x))) return '—';
  const v = Number(h100(x)), a = Math.abs(v), f = String(a % 100).padStart(2, '0').replace(/0+$/, '');
  return (v < 0 ? '-' : '') + Math.floor(a / 100) + (f ? '.' + f : '');
}

// Weights must be a complete set that totals exactly 100.
export function validateCategories(categories) {
  const total = (categories || []).reduce((s, c) => s + Math.round(Number(c.weight) * 100), 0);
  if (total !== 10000) throw new Error('Category weights must total 100% (got ' + total / 100 + '%)');
}

const hasPoints = (s) => s && s.points !== '' && s.points != null && Number.isFinite(Number(s.points));

function classify(item, score, cat, ctx) {
  if (!cat) return 'uncategorized';
  if (item.released === false) return 'unreleased';
  if (ctx.dropped.has(item.id)) return 'dropped';
  const code = String((score && score.code) || '').toLowerCase();
  if (code === 'excused' || code === 'na') return 'excused';
  if (code === 'tx') return 'tx';
  if (code !== 'missing' && hasPoints(score)) return 'scored';
  if (code === 'missing') return 'missing'; // an explicit staff code counts as 0 immediately, even before the due date
  const due = ymd(item.dueAt);
  return due && due < ctx.today ? 'missing' : 'notturnedin'; // blank work is missing (0) only once the due date has passed
}

export function computeGrade(input) {
  const { categories = [], items = [], scores = {}, term = null } = input;
  validateCategories(categories);
  const ctx = { today: ymd(input.today || new Date()), dropped: new Set(input.dropped || []) };
  const byId = new Map(categories.map((c) => [c.id, c]));
  const acc = new Map(categories.map((c) => [c.id, { E: 0n, P: 0n, n: 0 }]));
  const rows = [];
  for (const item of items) {
    if (term && ymd(item.dueAt) && !inTerm(item.dueAt, term)) continue; // only the active term's work counts; undated items count
    const score = scores[item.id] || null, cat = byId.get(item.categoryId);
    const status = classify(item, score, cat, ctx);
    const counts = status === 'scored' || status === 'missing';
    const possible = Number(item.pointsPossible) || 0;
    const points = status === 'scored' ? Number(score.points) : status === 'missing' ? 0 : null;
    if (counts) { const a = acc.get(cat.id); a.E += h100(points); a.P += h100(possible); a.n++; }
    rows.push({
      id: item.id, categoryId: cat ? cat.id : null, status, counts, points, possible, dueAt: item.dueAt || null,
      percent: counts && possible > 0 ? points / possible * 100 : null, // for cell tinting only
      isOverride: !!(score && score.isOverride),
    });
  }
  // Overall = sum(weight * category%) / sum(weights of active categories), in exact rational arithmetic.
  let sum = rat(0), weights = 0n;
  const cats = categories.map((c) => {
    const a = acc.get(c.id), active = a.n > 0 && a.P > 0n; // no counted points possible -> left out, rest re-weighted
    const pct = active ? rat(a.E * 100n, a.P) : null;
    if (active) { const w = BigInt(Math.round(c.weight * 100)); sum = ratAdd(sum, rat(w * a.E * 100n, a.P)); weights += w; }
    return { ...c, counted: a.n, earned: Number(a.E) / 100, possible: Number(a.P) / 100, active,
      exact: pct, percent: pct && Number(pct.n) / Number(pct.d), display: pct ? formatPercent(pct) : '—', letter: pct ? letterFor(pct) : null };
  });
  const exact = weights > 0n ? rat(sum.n, sum.d * weights) : null;
  return {
    empty: !exact, exact, percent: exact && Number(exact.n) / Number(exact.d),
    display: formatPercent(exact), letter: letterFor(exact),
    marker: exact ? scaleMarker(exact) : null, activeWeight: Number(weights) / 100, categories: cats, items: rows,
  };
}

const summary = (r) => ({ display: r.display, letter: r.letter, percent: r.percent, exact: r.exact });
function deltaOf(before, after) {
  if (before.empty || after.empty) return { hundredths: 0, text: '' };
  const h = trunc100(after.exact) - trunc100(before.exact);
  const t = percentDigits(Math.abs(h) / 100);
  return { hundredths: h, text: h > 0 ? `up ${t} points` : h < 0 ? `down ${t} points` : 'no change' };
}

// changes: { scores:{id:{points,code}}, drop:[id], add:[{id?,categoryId,pointsPossible,points}] }. Never mutates input.
export function whatIf(input, changes = {}) {
  const items = [...(input.items || [])], scores = { ...(input.scores || {}), ...(changes.scores || {}) };
  (changes.add || []).forEach((a, i) => {
    const id = a.id || 'practice-' + (i + 1);
    items.push({ id, title: a.title || 'Practice', categoryId: a.categoryId, pointsPossible: a.pointsPossible, released: true, practice: true });
    scores[id] = { points: a.points };
  });
  const next = { ...input, items, scores, dropped: [...(input.dropped || []), ...(changes.drop || [])] };
  const result = computeGrade(next), before = computeGrade(input);
  return { ...result, before: summary(before), delta: deltaOf(before, result) };
}

// "What would my grade be if this missing item were turned in at 100%?" null when the item can't change anything.
export function missingCost(input, itemId) {
  const row = computeGrade(input).items.find((r) => r.id === itemId);
  if (!row || !row.categoryId || row.possible <= 0 || (row.status !== 'missing' && row.status !== 'notturnedin')) return null;
  const r = whatIf(input, { scores: { [itemId]: { points: row.possible } } });
  const raises = r.delta.hundredths > 0 || r.before.exact === null;
  const sameLetter = r.before.letter === r.letter;
  const at = `${r.display} (${r.letter})`;
  const text = raises
    ? `Turning this in would raise you to ${at}${sameLetter && r.before.letter ? `, still ${/^[AF]/.test(r.letter) ? 'an' : 'a'} ${r.letter}` : ''}.`
    : `Turning this in would leave you at ${at}.`;
  return { itemId, before: r.before, after: summary(r), raises, sameLetter, delta: r.delta, text };
}

// Running overall after each counted item, in due-date order (undated last). For the staff profile sparkline.
export function trend(input) {
  const key = (r) => (r.dueAt ? ymd(r.dueAt) : '9');
  const rows = computeGrade(input).items.filter((r) => r.counts)
    .map((r, i) => ({ r, i })).sort((a, b) => (key(a.r) < key(b.r) ? -1 : key(a.r) > key(b.r) ? 1 : a.i - b.i));
  const keep = new Set();
  return rows.map(({ r }) => {
    keep.add(r.id);
    const g = computeGrade({ ...input, items: input.items.filter((it) => keep.has(it.id)) });
    return { itemId: r.id, dueAt: r.dueAt, percent: g.percent, display: g.display, letter: g.letter };
  });
}

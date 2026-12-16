// sis-totals: the grouped Totals table (docs/old/v9-sis-ui-plan.md 7.10, plan section 7 "Totals table").
// Shared by the staff profile and (Phase 9) the student pages. `totalsRows` is pure; `totalsTable` draws it.
// Input is a computeGrade() result (js/lib/sis/grade.js): its categories carry group, name, weight, earned, possible, display, letter.
import { h } from '../../../ui.js';
import { formatPoints, formatPercent } from '../../../lib/sis/grade.js';
import { sisGrade } from './grade.js';

export const TOTALS_COPY = Object.freeze({
  caption: 'Totals by category',
  cols: Object.freeze({ category: 'Category', weight: 'Perc of grade', points: 'Points', max: 'Max', percent: 'Perc', grade: 'Grade' }),
  total: 'Total',
  notCounted: 'Not counted',
  whatIf: 'What if',
  weightsInUse: (pct) => `Weights in use: ${pct} of 100%`,
  noGrade: 'No grades yet',
});

const letterAria = (l) => String(l).replace('+', ' plus').replace('-', ' minus');
const weightText = (w) => formatPoints(w); // "55", "12.5"

/**
 * Rows in display order. Grouped categories sit under one heading (group order = first member's `order`);
 * a category with no group is its own entry at the same level as the headings. The Total row is last.
 * Row kinds: { kind: 'group', label, weight, text } · { kind: 'category', id, name, grouped, weight, weightText, active, pointsText, maxText, percentText, letter }
 * · { kind: 'total', percentText, letter, empty, activeWeight, weightsText }.
 */
export function totalsRows(result) {
  const cats = [...(result.categories || [])].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  const rows = [];
  const seen = new Map();
  for (const c of cats) {
    const g = String(c.group || '').trim();
    let entry;
    if (g) {
      entry = seen.get(g);
      if (!entry) { entry = { kind: 'group', label: g, weight: 0, members: [] }; seen.set(g, entry); rows.push(entry); }
      entry.weight += Number(c.weight) || 0;
      entry.members.push(c);
    } else rows.push({ kind: 'solo', member: c });
  }
  const catRow = (c, grouped) => ({
    kind: 'category', id: c.id, name: c.name, grouped, weight: c.weight, weightText: formatPercent(c.weight), active: !!c.active,
    pointsText: c.active ? formatPoints(c.earned) : '—', maxText: c.active ? formatPoints(c.possible) : '—',
    percentText: c.active ? c.display : '—', letter: c.active ? c.letter : null,
  });
  const out = [];
  for (const r of rows) {
    if (r.kind === 'group') {
      out.push({ kind: 'group', label: r.label, weight: r.weight, text: `${r.label} (${weightText(r.weight)}%)` });
      for (const c of r.members) out.push(catRow(c, true));
    } else out.push(catRow(r.member, false));
  }
  const inUse = result.activeWeight;
  const allIn = (result.categories || []).reduce((s, c) => s + (Number(c.weight) || 0), 0);
  out.push({ kind: 'total', percentText: result.empty ? '—' : result.display, letter: result.empty ? null : result.letter, empty: !!result.empty,
    activeWeight: inUse, weightsText: !result.empty && inUse !== allIn ? TOTALS_COPY.weightsInUse(formatPercent(inUse)) : '' });
  return out;
}

function chip(letter, size = 'sm') {
  if (!letter) return h('span', { class: 'sis-totals__none' }, '—');
  return h('span', { html: sisGrade({ letter, percentText: '', ariaLabel: letterAria(letter), size }) });
}

/**
 * @param {object} result computeGrade() output
 * @param {{ testid?: string, changed?: Set<string>, caption?: string, grouped?: boolean }} [opts] `changed` = category ids to mark with the What if chip
 * @returns {HTMLElement} a div wrapping the table and its footnote
 */
export function totalsTable(result, opts = {}) {
  const C = TOTALS_COPY, rows = totalsRows(result);
  const changed = opts.changed || new Set();
  const num = (label, text, extra = '') => h('td', { class: ['sis-totals__num', extra].filter(Boolean).join(' '), dataset: { label } }, text);
  const tbodies = [];
  let cur = null;
  const open = (cls) => { cur = h('tbody', { class: cls }); tbodies.push(cur); return cur; };
  const catCells = (r) => {
    const flag = changed.has(r.id) ? h('span', { class: 'cs-tag sis-totals__chip' }, C.whatIf) : null;
    return [
      h('th', { scope: 'row', class: ['sis-totals__cat', r.grouped ? 'sis-totals__cat--in' : 'sis-totals__cat--solo'].join(' '), dataset: { label: C.cols.category } },
        h('span', { class: 'sis-totals__name' }, r.name), flag, r.active ? null : h('span', { class: 'sis-totals__note' }, C.notCounted)),
      num(C.cols.weight, r.weightText), num(C.cols.points, r.pointsText), num(C.cols.max, r.maxText), num(C.cols.percent, r.percentText),
      h('td', { class: 'sis-totals__grade', dataset: { label: C.cols.grade } }, chip(r.letter)),
    ];
  };
  for (const r of rows) {
    if (r.kind === 'group') {
      open('sis-totals__group');
      cur.append(h('tr', { class: 'sis-totals__grouprow' }, h('th', { scope: 'rowgroup', colspan: '6', class: 'sis-totals__heading' }, r.text)));
    } else if (r.kind === 'category') {
      if (!r.grouped) open('sis-totals__group sis-totals__group--solo');
      cur.append(h('tr', { class: ['sis-totals__row', r.active ? '' : 'sis-totals__row--idle'].filter(Boolean).join(' '), dataset: { testid: 'sis-totals-row', category: r.id } }, ...catCells(r)));
    }
  }
  const total = rows[rows.length - 1];
  const tfoot = h('tfoot', {}, h('tr', { class: 'sis-totals__total', dataset: { testid: 'sis-totals-total' } },
    h('th', { scope: 'row', class: 'sis-totals__cat', dataset: { label: C.cols.category } }, C.total),
    num(C.cols.weight, ''), num(C.cols.points, ''), num(C.cols.max, ''), num(C.cols.percent, total.percentText, 'sis-totals__strong'),
    h('td', { class: 'sis-totals__grade', dataset: { label: C.cols.grade } }, total.empty ? h('span', { class: 'sis-totals__none' }, C.noGrade) : chip(total.letter))));
  const table = h('table', { class: 'sis-totals', dataset: { testid: opts.testid || 'sis-totals' } },
    h('caption', { class: 'sr-only' }, opts.caption || C.caption),
    h('thead', {}, h('tr', {}, ...['category', 'weight', 'points', 'max', 'percent', 'grade'].map((k) => h('th', { scope: 'col', class: k === 'category' ? '' : 'sis-totals__colnum' }, C.cols[k])))),
    ...tbodies, tfoot);
  return h('div', { class: 'sis-totals-wrap' }, table, total.weightsText ? h('p', { class: 'cs-meta sis-totals__foot', dataset: { testid: 'sis-totals-weights' } }, total.weightsText) : null);
}

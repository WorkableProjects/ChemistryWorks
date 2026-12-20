// Markup of the printable report (`sis-report`), as an HTML string so tests can read it without a DOM. Every value is escaped.
// The same markup is the on-screen preview (css/sis.css, `/* report */`) and the printed page (css/print.css): one `.sis-report__page`
// per topic (class reports: per summary and per student and topic). Letter bands are text, never a tint.
import { escapeHtml as esc } from '../../../lib/html.js';
import { REPORT } from './copy.js';
import { sortSummary } from './model.js';
import { extraHtml } from './extra.js';
import { EC } from '../parts/ec-copy.js';
import { printedText } from './format.js';
import { suiteHtml } from './suite-html.js';

export { printedText };

const LOGO = 'assets/brand/sis/sis-lockup-mono.svg';

// Column widths in percent (the plan's, nudged so a date and "100.00% A+" each fit on one line at 8.5 in).
const COLS = [['n', 3, ''], ['category', 10.5, ''], ['assignment', 20, ''], ['assigned', 9, 'num'], ['correct', 7, 'num'], ['of', 4, 'num'], ['points', 6, 'num'],
  ['max', 5, 'num'], ['percent', 12, 'num'], ['turnedIn', 9, 'num'], ['due', 9, 'num'], ['counts', 6, '']];

function rowHtml(r) {
  const pct = r.statusWord ? `<span class="sis-report__status sis-report__status--${esc(r.status)}">${esc(r.statusWord)}</span>` : esc(r.percentText);
  const chip = r.notReleased ? ` <span class="sis-report__chip">${esc(REPORT.notReleased)}</span>` : '';
  const reason = r.countsReason ? ` title="${esc(REPORT.countsReason(r.countsReason))}"` : '';
  const hidden = r.countsReason ? `<span class="sr-only">. ${esc(REPORT.countsReason(r.countsReason))}</span>` : '';
  const cell = (v, c = '') => `<td${c ? ` class="${c}"` : ''}>${esc(v === '' ? REPORT.dash : v)}</td>`;
  const comment = r.comment
    ? `<tr class="sis-report__comment"><td></td><td colspan="${COLS.length - 1}"><span class="sis-report__comment-text">${esc(r.comment)}</span></td></tr>` : '';
  return `<tbody class="sis-report__item" data-item="${esc(r.itemId)}" data-status="${esc(r.status)}"><tr>`
    + `<td class="num">${r.n}</td>${cell(r.category)}<td class="sis-report__name">${esc(r.title)}${chip}</td>`
    + `${cell(r.assigned, 'num')}${cell(r.correct, 'num')}${cell(r.of, 'num')}${cell(r.points, 'num')}${cell(r.max, 'num')}`
    + `<td class="num sis-report__pct">${pct}${r.marks ? `<span class="sis-report__marks" aria-hidden="true">${esc(r.marks)}</span>` : ''}</td>`
    + `${cell(r.turnedIn, 'num')}${cell(r.due, 'num')}<td${reason}>${esc(r.countsText)}${hidden}</td></tr>${comment}</tbody>`;
}

function rowsTable(p) {
  const head = COLS.map(([k, , c]) => `<th scope="col"${c ? ` class="${c}"` : ''}>${esc(REPORT.cols[k])}</th>`).join('');
  const cols = COLS.map(([, w]) => `<col style="width:${w}%">`).join('');
  return `<table class="sis-report__table"><caption class="sr-only">${esc(REPORT.title(p.topic.name))}</caption><colgroup>${cols}</colgroup>`
    + `<thead><tr>${head}</tr></thead>${p.rows.map(rowHtml).join('')}</table>`;
}

function totalsTable(t) {
  const c = REPORT.totals.cols;
  const head = ['category', 'weight', 'points', 'max', 'percent', 'mark'].map((k, i) => `<th scope="col"${i ? ' class="num"' : ''}>${esc(c[k])}</th>`).join('');
  const body = t.lines.map((l) => {
    if (l.type === 'heading') return `<tr class="sis-report__group"><th scope="row" colspan="6">${esc(l.label)} (${esc(l.weight)})</th></tr>`;
    if (l.type === 'total') return `<tr class="sis-report__total"><th scope="row" colspan="4">${esc(l.label)}</th><td class="num">${esc(l.percent)}</td><td class="num">${esc(l.letter || REPORT.dash)}</td></tr>`;
    return `<tr class="${l.active ? '' : 'is-inactive'}"><th scope="row"${l.indent ? ' class="is-indent"' : ''}>${esc(l.name)}</th><td class="num">${esc(l.weight)}</td>`
      + `<td class="num">${esc(l.points)}</td><td class="num">${esc(l.max)}</td><td class="num">${esc(l.percent)}</td>`
      + `<td class="num">${esc(l.active ? (l.letter || REPORT.dash) : l.note)}</td></tr>`;
  }).join('');
  return `<table class="sis-report__totals" data-testid="sis-report-totals"><caption class="sr-only">${esc(REPORT.totals.caption)}</caption>`
    + `<colgroup><col style="width:36%"><col style="width:13%"><col style="width:11%"><col style="width:11%"><col style="width:13%"><col style="width:16%"></colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function summaryTable(p, { sortable, sort, ecOn = false }) {
  const c = REPORT.summary.cols;
  const rows = sortable ? sortSummary(p.rows, sort.key, sort.dir) : p.rows;
  // Student, Perc and Missing sort; Points, Max and Mark are plain headings.
  const th = (key, label, cls = '', canSort = true) => {
    const active = sortable && canSort && sort.key === key;
    const inner = sortable && canSort ? `<button type="button" class="sis-report__sort" data-sort="${key}" aria-label="${esc(REPORT.summary.sortBy(label))}">${esc(label)}</button>` : esc(label);
    return `<th scope="col"${cls ? ` class="${cls}"` : ''}${active ? ` aria-sort="${sort.dir === 'desc' ? 'descending' : 'ascending'}"` : ''}>${inner}</th>`;
  };
  const body = rows.length ? rows.map((r) => `<tr data-email="${esc(r.email)}"><th scope="row" class="sis-report__name">${esc(r.name)}</th><td class="num">${esc(r.points)}</td><td class="num">${esc(r.max)}</td>`
    + `<td class="num">${esc(r.percent)}</td><td class="num">${esc(r.letter || REPORT.dash)}</td><td class="num">${r.missing ? `<strong>${r.missing}</strong>` : '0'}</td>${ecOn ? `<td class="num">${esc(r.ec)}</td>` : ''}</tr>`).join('')
    : `<tr><td colspan="${ecOn ? 7 : 6}">${esc(REPORT.summary.none)}</td></tr>`;
  return `<table class="sis-report__table sis-report__table--summary" data-testid="sis-report-summary"><caption class="sr-only">${esc(REPORT.summary.caption(p.topic.name))}</caption>`
    + '<colgroup><col style="width:44%"><col style="width:12%"><col style="width:10%"><col style="width:12%"><col style="width:10%"><col style="width:12%"></colgroup>'
    + `<thead><tr>${th('name', c.student)}${th('points', c.points, 'num', false)}${th('max', c.max, 'num', false)}${th('percent', c.percent, 'num')}${th('mark', c.mark, 'num', false)}${th('missing', c.missing, 'num')}${ecOn ? `<th scope="col" class="num">${esc(EC.title)}</th>` : ''}</tr></thead><tbody>${body}</tbody></table>`;
}

/** The student's current extra credit, at the bottom of their page. */
function ecBoxHtml(ec) {
  if (!ec) return '';
  const tag = ec.excluded ? EC.excluded : [ec.manual && EC.manual, ec.adjust && EC.adjusted].filter(Boolean).join(', ');
  const fin = ec.final && !ec.excluded ? `<br>${esc(EC.final)}: ${esc(ec.final.display)} ${esc(ec.final.letter || '')}` : '';
  return `<div class="sis-report__ec" data-testid="sis-report-ec-box"><h3 class="sis-report__ectitle">${esc(EC.title)}</h3>`
    + `<p class="sis-report__notes"><strong>${esc(EC.creditEarned)}: ${esc(ec.display)}</strong>${tag ? ` <span class="sis-report__chip">${esc(tag)}</span>` : ''}`
    + ` · ${esc(EC.qualifyingCol)}: ${esc(EC.qualifying(ec.qualifying, ec.required))}${fin}</p></div>`;
}

function pageHtml(p, i, total, report, opts) {
  const h = report.header;
  const isSummary = p.kind === 'summary';
  const title = isSummary ? REPORT.summary.title(p.topic.name) : REPORT.title(p.topic.name);
  const who = isSummary ? '' : p.student.name;
  const printed = printedText(h.generatedAt);
  const right = isSummary
    ? ''
    : `<p class="sis-report__who"><strong>${esc(p.student.name)}</strong><br><span class="sis-report__email">${esc(p.student.email)}</span></p>`;
  const notes = !isSummary ? [p.notes.subset && REPORT.noteSubset, p.notes.partly && REPORT.notePartly].filter(Boolean) : [];
  const body = isSummary
    ? summaryTable(p, { ...opts, ecOn: report.ecOn })
    : p.empty ? `<p class="sis-report__empty">${esc(REPORT.empty)}</p>`
      : `${rowsTable(p)}${notes.length ? `<p class="sis-report__notes">${notes.map(esc).join('<br>')}</p>` : ''}${totalsTable(p.totals)}${ecBoxHtml(p.ec)}`;
  return `${i ? `<div class="sis-report__guide" aria-hidden="true"><span>Page ${i + 1}</span></div>` : ''}`
    + `<section class="sis-report__page" data-testid="sis-report-page" data-kind="${p.kind}" data-topic="${esc(p.topic.tagId)}"${isSummary ? '' : ` data-email="${esc(p.student.email)}"`} aria-label="${esc(REPORT.pageLabel(title, who))}">`
    + `<div class="sis-report__sheet"><header class="sis-report__head"><div class="sis-report__headin">`
    + `<p class="sis-report__class"><span>${esc(h.className)}</span> <span>${esc(h.termLine)}</span></p>`
    + `<div class="sis-report__heading">${i === 0 ? `<img class="sis-report__logo" src="${LOGO}" alt="${esc(REPORT.brand)}" height="24">` : ''}`
    + `<div><h2 class="sis-report__title">${esc(title)}</h2>${p.topic.description ? `<p class="sis-report__desc">${esc(p.topic.description)}</p>` : ''}</div></div>`
    + `<div class="sis-report__meta">${right}${printed ? `<p class="sis-report__printed">${esc(REPORT.printed(printed))}</p>` : ''}</div></div></header>`
    + `<div class="sis-report__body">${body}</div><div class="sis-report__space" aria-hidden="true"><span class="sis-report__pageno">Page ${i + 1} of ${total}</span></div></div>`
    + `<p class="sis-report__foot sis-report__foot--screen"><span>${esc(REPORT.footer)}</span><span class="sis-report__pageno">Page ${i + 1} of ${total}</span></p></section>`;
}

/** @param opts { sortable?: boolean, sort?: { key, dir } }  sortable is for the on-screen class summary only. */
export function reportHtml(report, { sortable = false, sort = { key: 'name', dir: 'asc' } } = {}) {
  if (report.suite) return suiteHtml({ ...report, printedText: printedText(report.header.generatedAt) }); // Assignment completion, Final grade summary, Standings, Student reports
  if (report.sections) return extraHtml({ ...report, printedText: printedText(report.header.generatedAt) }); // Missing work, Grade distribution, Tutoring vs. grade
  const n = report.pages.length;
  return `<div class="sis-report" data-testid="sis-report" data-scope="${esc(report.scope)}" data-pages="${n}">`
    + report.pages.map((p, i) => pageHtml(p, i, n, report, { sortable, sort })).join('')
    + `<p class="sis-report__foot sis-report__foot--print">${esc(REPORT.footer)}</p></div>`;
}

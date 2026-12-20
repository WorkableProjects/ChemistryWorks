// Markup of the new class reports (Assignment completion, Final grade summary, Standings) and of the student reports, as an HTML string
// (every value escaped). Same page structure as the other reports (`sis-report__page`, css/print.css), so one page prints per class or per
// student. The table cells are the very strings the CSV carries (suite.js suiteTable()), so the screen and the file cannot drift.
import { escapeHtml as esc } from '../../../lib/html.js';
import { REPORT } from './copy.js';
import { SUITE } from './suite-copy.js';
import { metaBlockHtml } from './format.js';

const LOGO = 'assets/brand/sis/sis-lockup-mono.svg';

function tableHtml(t, { standalone }) {
  const cols = t.head.length;
  if (!t.rows.length) {
    const msg = t.none || (t.note ? '' : SUITE.nothing);
    return `${msg ? `<p class="sis-report__empty" data-testid="sis-report-none">${esc(msg)}</p>` : ''}${t.note ? `<p class="sis-report__notes">${esc(t.note)}</p>` : ''}`;
  }
  const head = t.head.map((c, i) => `<th scope="col" class="${c.num ? 'num' : ''}${i === 0 ? ' sis-rs-first' : ''}">${esc(c.label)}</th>`).join('');
  let last = null;
  const body = t.rows.map((r) => {
    const group = r.group && r.group !== last ? `<tr class="sis-rs-grouprow"><th scope="colgroup" colspan="${cols}">${esc(r.group)}</th></tr>` : '';
    if (r.group) last = r.group;
    const cells = r.cells.map((v, i) => {
      const num = t.head[i] && t.head[i].num;
      if (i === 0) return `<th scope="row" class="sis-report__name sis-rs-first">${esc(v)}</th>`;
      return `<td${num ? ' class="num"' : ''}>${esc(v === '' ? '' : v)}</td>`;
    }).join('');
    return `${group}<tr${r.email ? ` data-email="${esc(r.email)}"` : ''}>${cells}</tr>`;
  }).join('');
  return `<table class="sis-report__table sis-report__table--summary sis-rs-table" data-testid="sis-report-table" data-table="${esc(t.id)}"><caption class="sr-only">${esc(t.caption)}</caption>`
    + `<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${t.note && !standalone ? `<p class="sis-report__notes">${esc(t.note)}</p>` : ''}`;
}

function frame({ i, total, label, kind, attrs, classLine, title, right, printed, body }) {
  return `${i ? `<div class="sis-report__guide" aria-hidden="true"><span>Page ${i + 1}</span></div>` : ''}`
    + `<section class="sis-report__page" data-testid="sis-report-page" data-kind="${esc(kind)}"${attrs} aria-label="${esc(label)}">`
    + '<div class="sis-report__sheet"><header class="sis-report__head"><div class="sis-report__headin">'
    + `${classLine}<div class="sis-report__heading">${i === 0 ? `<img class="sis-report__logo" src="${LOGO}" alt="${esc(REPORT.brand)}" height="24">` : ''}<div><h2 class="sis-report__title">${esc(title)}</h2></div></div>`
    + `<div class="sis-report__meta">${right}${printed ? `<p class="sis-report__printed">${esc(REPORT.printed(printed))}</p>` : ''}</div></div></header>`
    + `<div class="sis-report__body">${body}</div><div class="sis-report__space" aria-hidden="true"><span class="sis-report__pageno">Page ${i + 1} of ${total}</span></div></div>`
    + `<p class="sis-report__foot sis-report__foot--screen"><span>${esc(REPORT.footer)}</span><span class="sis-report__pageno">Page ${i + 1} of ${total}</span></p></section>`;
}

const periodText = (p) => (p ? REPORT.period(p) : REPORT.noPeriod);

function classPage(report, sec, i, total) {
  const classLine = `<p class="sis-report__class"><span>${esc(sec.className)}</span>${sec.classId ? ` <span>${esc(periodText(sec.period))}</span>` : ''} <span>${esc(report.header.term)}</span>${sec.group ? ` <span class="sis-rs-group">${esc(sec.group)}</span>` : ''}</p>`;
  const body = `${metaBlockHtml(report.meta)}<p class="sis-report__lede" data-testid="sis-report-total">${esc(sec.lede)}</p>`
    + sec.tables.map((t) => tableHtml(t, { standalone: true })).join('') + (sec.note ? `<p class="sis-report__notes">${esc(sec.note)}</p>` : '');
  return frame({ i, total, label: `${report.title}, ${sec.className}`, kind: report.kind, attrs: sec.classId ? ` data-class="${esc(sec.classId)}"` : '', classLine, title: report.title, right: '', printed: report.printedText, body });
}

function studentPage(report, sec, i, total) {
  const names = sec.classes.map((c) => c.className).join(', ');
  const classLine = `<p class="sis-report__class"><span>${esc(names)}</span> <span>${esc(report.header.term)}</span></p>`;
  const right = `<p class="sis-report__who"><strong>${esc(sec.student.name)}</strong><br><span class="sis-report__email">${esc(sec.student.email)}</span></p>`;
  const blocks = sec.tables.map((t) => `<section class="sis-rs-block" data-block="${esc(t.id)}"><h3 class="sis-rs-block__title">${esc(t.caption)}</h3>${tableHtml(t, { standalone: false })}</section>`).join('');
  const body = `${metaBlockHtml(report.meta)}${blocks}<p class="sis-report__notes">${esc(sec.note)}</p>`;
  return frame({ i, total, label: `${report.title}, ${sec.student.name}`, kind: 'student', attrs: ` data-email="${esc(sec.student.email)}"`, classLine, title: report.title, right, printed: report.printedText, body });
}

/** Markup of a report built by buildSuite() or buildStudentReport(). `printedText` (from the clock) is the "Printed ..." line. */
export function suiteHtml(report) {
  const n = report.sections.length;
  const page = report.kind === 'student' ? studentPage : classPage;
  return `<div class="sis-report sis-report--suite" data-testid="sis-report" data-scope="${report.kind === 'student' ? 'student' : 'class'}" data-report="${esc(report.kind)}" data-pages="${n}">`
    + report.sections.map((s, i) => page(report, s, i, n)).join('')
    + `<p class="sis-report__foot sis-report__foot--print">${esc(REPORT.footer)}</p></div>`;
}

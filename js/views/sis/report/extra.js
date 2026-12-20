// The three class reports next to Assignments by topic: Missing work, Grade distribution, Tutoring vs. grade.
// Pure: sisGetClass replies in, a report model, its markup (an HTML string; every value escaped) and its CSV out. One section per class,
// and one printed page per section. Percents and points go through js/lib/sis/grade.js; nothing here rounds or formats a number.
import { escapeHtml as esc } from '../../../lib/html.js';
import { SCALE } from '../../../lib/sis/scale.js';
import { formatPoints, percentDigits } from '../../../lib/sis/grade.js';
import { ymd } from '../../../lib/sis/terms.js';
import { REPORT, REPORTS, slug } from './copy.js';
import { shortDate } from './model.js';
import { ecForStudent, finalWithEc, formatEc, normalizeEc } from '../../../lib/sis/ec.js';
import { rat } from '../../../lib/sis/scale.js';
import { computeGrade } from '../../../lib/sis/grade.js';
import { engineInput } from '../profile/model.js';
import { EC, ruleText } from '../parts/ec-copy.js';
import { metaBlockHtml } from './format.js';

export const EXTRA_KINDS = Object.freeze(['missing', 'distribution', 'tutoring', 'ec']);
export const EC_MODES = Object.freeze(['progress', 'final']);
const LOGO = 'assets/brand/sis/sis-lockup-mono.svg';
const hasNum = (x) => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x));
const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.email.localeCompare(b.email);

/** Whole days from one yyyy-MM-dd to another (never negative). */
export function daysBetween(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`), b = Date.parse(`${to}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.floor((b - a) / 86400000)) : 0;
}

/** The letter bands (A to F) with their percent ranges read off the grade scale, highest first. */
export function bands() {
  const min = {};
  for (const s of SCALE) { const L = s.letter[0]; min[L] = Math.min(min[L] ?? Infinity, s.min); }
  const order = ['A', 'B', 'C', 'D', 'F'];
  const D = REPORTS.distribution;
  return order.map((letter, i) => {
    const lo = min[letter], hi = i ? min[order[i - 1]] : null;
    const range = !Number.isFinite(lo) ? D.under(hi) : hi === null ? D.up(lo) : D.between(lo, hi);
    return { letter, range };
  });
}

export const bandOf = (letter) => { const L = String(letter || '')[0]; return 'ABCDF'.includes(L) && L ? L : ''; };

function missingSection(rec) {
  const cats = new Map(((rec.settings && rec.settings.categories) || []).map((c) => [c.id, c.name]));
  const items = new Map((rec.items || []).map((i) => [i.id, i]));
  const people = new Map((rec.students || []).map((s) => [s.email, { name: s.name || s.email, email: s.email }]));
  const today = ymd(rec.generatedAt) || '';
  const rows = (rec.scores || []).filter((r) => r.status === 'missing' && items.has(r.itemId) && people.has(r.email)).map((r) => {
    const it = items.get(r.itemId), p = people.get(r.email);
    const due = ymd(it.dueAt) || '';
    return { name: p.name, email: p.email, title: it.title, category: cats.get(it.categoryId) || REPORT.needsCategory, due, dueText: shortDate(it.dueAt),
      max: hasNum(it.pointsPossible) ? formatPoints(it.pointsPossible) : REPORT.dash, days: due && today ? String(daysBetween(due, today)) : REPORT.dash };
  }).sort((a, b) => byName(a, b) || a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
  return { kind: 'missing', rows, students: new Set(rows.map((r) => r.email)).size };
}

function distributionSection(rec) {
  const counts = { A: 0, B: 0, C: 0, D: 0, F: 0, none: 0 };
  const students = rec.students || [];
  for (const s of students) {
    const o = rec.results && rec.results[s.email] && rec.results[s.email].overall;
    const b = o && hasNum(o.percent) ? bandOf(o.letter) : '';
    counts[b || 'none']++;
  }
  const list = bands().map((b) => ({ ...b, count: counts[b.letter] }));
  return { kind: 'distribution', bands: list, none: counts.none, total: students.length, max: Math.max(1, ...list.map((b) => b.count), counts.none) };
}

function tutoringSection(rec) {
  const rows = (rec.students || []).map((s) => {
    const o = (rec.results && rec.results[s.email] && rec.results[s.email].overall) || {};
    const t = (rec.attendanceTotals && rec.attendanceTotals[s.email]) || {};
    const graded = hasNum(o.percent);
    return { name: s.name || s.email, email: s.email, percent: graded ? o.percent : null, letter: graded ? String(o.letter || '') : '',
      grade: graded ? `${o.display || ''} ${o.letter || ''}`.trim() : REPORT.dash,
      present: String(t.present || 0), late: String(t.late || 0), absent: String(t.absent || 0), cancelled: String(t.cancelled || 0) };
  }).sort(byName);
  return { kind: 'tutoring', rows };
}

/** The Minimum choices of the Extra credit report: 0 up to the cap, in the config's steps (0.5 when rounding is off). */
export function ecMinOptions(ec) {
  const cfg = normalizeEc(ec);
  const step = cfg.step || 0.5;
  const out = [];
  for (let k = 0; k * step <= cfg.max + 1e-9 && out.length < 41; k++) out.push(Number((k * step).toPrecision(12)));
  return out;
}

/**
 * Every student's EC (and final grade) in one class record; null when EC is off. Same engine as the profile and the backend.
 * `min` (Extra credit report only): EC under it counts as 0 in this report, and the student's row says so.
 */
export function ecRows(rec, { min = 0 } = {}) {
  const cfg = normalizeEc(rec.settings && rec.settings.ec);
  if (!cfg.enabled) return null;
  return (rec.students || []).map((s) => {
    const raw = ecForStudent(rec, s.email);
    const below = min > 0 && !raw.excluded && raw.ec !== null && raw.ec < min - 1e-9;
    const res = below ? { ...raw, ec: 0, exact: rat(0n), display: formatEc(0) } : raw;
    let course = null;
    try { const g = computeGrade(engineInput(rec, s.email)); course = g.empty ? null : g; } catch { course = null; }
    const fin = course ? finalWithEc(course.exact, res) : null;
    const note = res.excluded ? EC.excluded : [below && EC.belowMin(formatEc(min)), res.manual && EC.manual, res.adjust && `${EC.adjusted} ${res.adjust > 0 ? '+' : '−'}${String(Math.abs(res.adjust))}`].filter(Boolean).join(', ');
    return { name: s.name || s.email, email: s.email, res, below, earnedText: raw.display, ec: res.ec, ecText: res.display, qualifying: EC.qualifying(res.qualifying, res.required),
      stillNeeded: res.excluded || res.manual ? REPORT.dash : String(res.stillNeeded), note,
      course: course ? `${course.display} ${course.letter}` : REPORT.dash, final: fin ? `${fin.display} ${fin.letter}` : REPORT.dash,
      coursePercent: course ? course.percent : null, finalPercent: fin ? fin.percent : null, finalLetter: fin ? fin.letter : '',
      courseDisplay: course ? course.display : '', courseLetter: course ? course.letter : '', finalDisplay: fin ? fin.display : '' };
  }).sort(byName);
}

/** "Extra credit: 12 of 36 students earning some · class average 0.83%", for the bottom of a class report. */
function ecSummary(rows) {
  const counted = rows.filter((r) => !r.res.excluded && r.ec !== null);
  const earning = counted.filter((r) => r.ec > 0).length;
  const avg = counted.length ? counted.reduce((n, r) => n + r.ec, 0) / counted.length : null;
  return REPORTS.ec.footer(earning, rows.length, avg === null ? REPORT.dash : formatEc(avg));
}

function ecSection(rec, { ecMin = 0 } = {}) {
  const rows = ecRows(rec, { min: ecMin });
  const cfg = normalizeEc(rec.settings && rec.settings.ec);
  return { kind: 'ec', off: !rows, rows: rows || [], min: ecMin, below: (rows || []).filter((r) => r.below).length,
    rule: rows ? [ruleText(cfg), cfg.step ? REPORTS.ec.stepRule(String(cfg.step)) : ''].filter(Boolean).join(' ') : '' };
}

const BUILD = { missing: missingSection, distribution: distributionSection, tutoring: tutoringSection, ec: ecSection };

/** @param records  sisGetClass replies (success), one per class.  @returns the report model. */
export function buildExtra(kind, records, { allClasses = false, ecMode = 'progress', ecMin = 0 } = {}) {
  const make = BUILD[kind];
  if (!make) throw new Error(`Unknown report ${kind}`);
  const recs = records.slice().sort((a, b) => String(a.class.name).localeCompare(String(b.class.name)) || String(a.class.period).localeCompare(String(b.class.period)));
  const first = recs[0];
  const when = first ? first.generatedAt : '';
  const mode = EC_MODES.includes(ecMode) ? ecMode : 'progress';
  const copy = kind === 'ec' ? { ...REPORTS.ec, title: REPORTS.ec.titleFor(mode), slug: `${REPORTS.ec.slug}-${mode}` } : REPORTS[kind];
  return {
    kind, allClasses, copy, ecMode: mode, ecMin: Number(ecMin) || 0,
    header: { generatedAt: when, term: first && first.term ? first.term.label : '' },
    sections: recs.map((rec) => {
      const sec = { classId: rec.class.id, className: rec.class.name, period: rec.class.period, ...make(rec, { ecMin: Number(ecMin) || 0 }) };
      // "Show extra credit status at the bottom of reports": the class reports end with each student's EC status.
      const cfg = normalizeEc(rec.settings && rec.settings.ec);
      if (kind !== 'ec' && cfg.enabled && cfg.onReports) {
        const rows = ecRows(rec);
        sec.ecFooter = { text: ecSummary(rows), rows };
        if (kind === 'tutoring') { const by = new Map(rows.map((r) => [r.email, r])); sec.rows.forEach((r) => { const e = by.get(r.email); r.ec = e ? e.ecText : REPORT.dash; r.ecNote = e ? e.note : ''; }); sec.ecColumn = true; }
      }
      return sec;
    }),
  };
}

// ----- markup -----
const periodText = (p) => (p ? REPORT.period(p) : REPORT.noPeriod);
const dashed = (v) => (v === '' || v === null || v === undefined ? REPORT.dash : v);

function ecBodyHtml(sec, report) {
  const C = report.copy;
  if (sec.off) return `<p class="sis-report__lede" data-testid="sis-report-ec-off">${esc(C.off)}</p>`;
  const fin = report.ecMode === 'final';
  const cols = fin ? [['student', ''], ['qualifying', 'num'], ['credit', 'num'], ['course', 'num'], ['final', 'num'], ['note', '']]
    : [['student', ''], ['qualifying', 'num'], ['credit', 'num'], ['needed', 'num'], ['course', 'num'], ['note', '']];
  const head = cols.map(([k, cl]) => `<th scope="col"${cl ? ` class="${cl}"` : ''}>${esc(C.cols[k])}</th>`).join('');
  const cell = (r, k) => ({ student: r.name, qualifying: r.qualifying, credit: r.ecText, needed: r.stillNeeded, course: r.course, final: r.final, note: r.note })[k];
  const body = sec.rows.length ? sec.rows.map((r) => `<tr data-email="${esc(r.email)}">${cols.map(([k, cl], i) => (i === 0 ? `<th scope="row" class="sis-report__name">${esc(r.name)}</th>`
    : `<td${cl ? ` class="${cl}"` : ''}>${esc(k === 'note' ? cell(r, k) : dashed(cell(r, k)))}</td>`)).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}">${esc(C.none)}</td></tr>`;
  const minLine = sec.min > 0 ? `<p class="sis-report__lede" data-testid="sis-report-ec-min">${esc(C.minLine(formatEc(sec.min), sec.below))}</p>` : '';
  return `<p class="sis-report__lede">${esc(fin ? C.leadFinal : C.leadProgress)}</p>${minLine}`
    + `<table class="sis-report__table sis-report__table--summary" data-testid="sis-report-ec" data-mode="${esc(report.ecMode)}"><caption class="sr-only">${esc(C.title)}</caption>`
    + '<colgroup><col style="width:30%"><col style="width:13%"><col style="width:14%"><col style="width:14%"><col style="width:16%"><col style="width:13%"></colgroup>'
    + `<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table><p class="sis-report__notes">${esc(sec.rule)}</p>`;
}

/** The EC status block at the bottom of a class report page (setting "Show extra credit status at the bottom of reports"). */
function ecFooterHtml(sec) {
  if (!sec.ecFooter) return '';
  const E = REPORTS.ec;
  const rows = sec.ecColumn ? '' : `<table class="sis-report__totals" data-testid="sis-report-ec-rows"><caption class="sr-only">${esc(E.statusCaption)}</caption>`
    + `<thead><tr><th scope="col">${esc(E.cols.student)}</th><th scope="col" class="num">${esc(E.cols.qualifying)}</th><th scope="col" class="num">${esc(E.cols.credit)}</th><th scope="col">${esc(E.cols.note)}</th></tr></thead><tbody>`
    + sec.ecFooter.rows.map((r) => `<tr data-email="${esc(r.email)}"><th scope="row">${esc(r.name)}</th><td class="num">${esc(r.qualifying)}</td><td class="num">${esc(r.ecText)}</td><td>${esc(r.note)}</td></tr>`).join('')
    + '</tbody></table>';
  return `<div class="sis-report__ec" data-testid="sis-report-ec-footer"><h3 class="sis-report__ectitle">${esc(E.statusTitle)}</h3><p class="sis-report__notes">${esc(sec.ecFooter.text)}</p>${rows}</div>`;
}

function bodyHtml(sec, report) {
  return bodyHtml0(sec, report) + ecFooterHtml(sec);
}

function bodyHtml0(sec, report) {
  const C = report.copy;
  if (sec.kind === 'ec') return ecBodyHtml(sec, report);
  if (sec.kind === 'missing') {
    const c = C.cols;
    const head = [['student', ''], ['assignment', ''], ['category', ''], ['due', 'num'], ['max', 'num'], ['days', 'num']].map(([k, cl]) => `<th scope="col"${cl ? ` class="${cl}"` : ''}>${esc(c[k])}</th>`).join('');
    const body = sec.rows.length ? sec.rows.map((r) => `<tbody class="sis-report__item" data-email="${esc(r.email)}"><tr><th scope="row" class="sis-report__name">${esc(r.name)}</th><td>${esc(r.title)}</td><td>${esc(r.category)}</td>`
      + `<td class="num">${esc(dashed(r.dueText))}</td><td class="num">${esc(r.max)}</td><td class="num">${esc(r.days)}</td></tr></tbody>`).join('')
      : `<tbody><tr><td colspan="6">${esc(C.none)}</td></tr></tbody>`;
    return `<p class="sis-report__lede" data-testid="sis-report-total">${esc(C.total(sec.rows.length, sec.students))}</p>`
      + `<table class="sis-report__table sis-report__table--wide" data-testid="sis-report-missing"><caption class="sr-only">${esc(C.title)}</caption>`
      + '<colgroup><col style="width:24%"><col style="width:30%"><col style="width:16%"><col style="width:10%"><col style="width:8%"><col style="width:12%"></colgroup>'
      + `<thead><tr>${head}</tr></thead>${body}</table>`;
  }
  if (sec.kind === 'distribution') {
    const c = C.cols;
    const row = (letter, range, count, isNone) => `<tr data-band="${esc(isNone ? 'none' : letter)}"><th scope="row" class="sis-report__name">${esc(letter)}</th><td>${esc(range)}</td><td class="num">${count}</td>`
      + `<td class="sis-hist__cell"><span class="sis-hist__bar" style="width:${count * 100 / sec.max}%" aria-hidden="true"></span></td></tr>`;
    return `<p class="sis-report__lede" data-testid="sis-report-total">${esc(C.total(sec.total))}</p>`
      + `<table class="sis-report__table sis-report__table--hist" data-testid="sis-report-hist"><caption class="sr-only">${esc(C.caption)}</caption>`
      + '<colgroup><col style="width:18%"><col style="width:26%"><col style="width:10%"><col style="width:46%"></colgroup>'
      + `<thead><tr><th scope="col">${esc(c.band)}</th><th scope="col">${esc(c.range)}</th><th scope="col" class="num">${esc(c.students)}</th><th scope="col"><span class="sr-only">${esc(c.bar)}</span></th></tr></thead>`
      + `<tbody>${sec.bands.map((b) => row(b.letter, b.range, b.count, false)).join('')}${row(C.noGrade, C.noGradeRange, sec.none, true)}</tbody></table>`;
  }
  const c = C.cols;
  const ecCol = sec.ecColumn ? `<th scope="col" class="num">${esc(REPORTS.ec.cols.credit)}</th>` : '';
  const head = [['student', ''], ['grade', ''], ['present', 'num'], ['late', 'num'], ['absent', 'num'], ['cancelled', 'num']].map(([k, cl]) => `<th scope="col"${cl ? ` class="${cl}"` : ''}>${esc(c[k])}</th>`).join('') + ecCol;
  const ecCell = (r) => (sec.ecColumn ? `<td class="num">${esc(r.ec)}${r.ecNote ? `<br><span class="sis-report__chip">${esc(r.ecNote)}</span>` : ''}</td>` : '');
  const body = sec.rows.length ? sec.rows.map((r) => `<tr data-email="${esc(r.email)}"><th scope="row" class="sis-report__name">${esc(r.name)}</th><td>${esc(r.grade)}</td>`
    + `<td class="num">${esc(r.present)}</td><td class="num">${esc(r.late)}</td><td class="num">${esc(r.absent)}</td><td class="num">${esc(r.cancelled)}</td>${ecCell(r)}</tr>`).join('')
    : `<tr><td colspan="${sec.ecColumn ? 7 : 6}">${esc(C.none)}</td></tr>`;
  return `<p class="sis-report__lede">${esc(C.note)}</p>`
    + `<table class="sis-report__table sis-report__table--summary" data-testid="sis-report-tutoring"><caption class="sr-only">${esc(C.title)}</caption>`
    + (sec.ecColumn ? '<colgroup><col style="width:27%"><col style="width:17%"><col style="width:9%"><col style="width:8%"><col style="width:9%"><col style="width:11%"><col style="width:19%"></colgroup>'
      : '<colgroup><col style="width:34%"><col style="width:22%"><col style="width:11%"><col style="width:11%"><col style="width:11%"><col style="width:11%"></colgroup>')
    + `<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function sectionHtml(sec, i, total, report) {
  const C = report.copy;
  const printed = report.printedText ? REPORT.printed(report.printedText) : '';
  const label = REPORTS.pageLabel(C.title, sec.className);
  return `${i ? `<div class="sis-report__guide" aria-hidden="true"><span>Page ${i + 1}</span></div>` : ''}`
    + `<section class="sis-report__page" data-testid="sis-report-page" data-kind="${esc(sec.kind)}" data-class="${esc(sec.classId)}" aria-label="${esc(label)}">`
    + '<div class="sis-report__sheet"><header class="sis-report__head"><div class="sis-report__headin">'
    + `<p class="sis-report__class"><span>${esc(sec.className)}</span> <span>${esc(periodText(sec.period))}</span> <span>${esc(report.header.term)}</span>${sec.group ? ` <span class="sis-rs-group">${esc(sec.group)}</span>` : ''}</p>`
    + `<div class="sis-report__heading">${i === 0 ? `<img class="sis-report__logo" src="${LOGO}" alt="${esc(REPORT.brand)}" height="24">` : ''}<div><h2 class="sis-report__title">${esc(C.title)}</h2></div></div>`
    + `<div class="sis-report__meta">${printed ? `<p class="sis-report__printed">${esc(printed)}</p>` : ''}</div></div></header>`
    + `<div class="sis-report__body">${metaBlockHtml(report.meta)}${bodyHtml(sec, report)}</div><div class="sis-report__space" aria-hidden="true"><span class="sis-report__pageno">Page ${i + 1} of ${total}</span></div></div>`
    + `<p class="sis-report__foot sis-report__foot--screen"><span>${esc(REPORT.footer)}</span><span class="sis-report__pageno">Page ${i + 1} of ${total}</span></p></section>`;
}

/** Markup of a report built by buildExtra(). `printedText` (set by the caller from the clock) is the "Printed ..." line. */
export function extraHtml(report) {
  const n = report.sections.length;
  return `<div class="sis-report" data-testid="sis-report" data-scope="class" data-report="${esc(report.kind)}" data-pages="${n}">`
    + report.sections.map((s, i) => sectionHtml(s, i, n, report)).join('')
    + `<p class="sis-report__foot sis-report__foot--print">${esc(REPORT.footer)}</p></div>`;
}

// ----- CSV -----
/** Rows (arrays of cells), header first. Cells are plain text; csv.js quotes them. */
export function extraTable(report) {
  const C = report.copy;
  const out = [[...C.csv]];
  const safe = (v) => { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
  for (const s of report.sections) {
    const cls = [safe(s.className), safe(s.period || '')];
    if (s.kind === 'missing') for (const r of s.rows) out.push([...cls, safe(r.name), safe(r.email), safe(r.title), safe(r.category), r.due, r.max === REPORT.dash ? '' : r.max, r.days === REPORT.dash ? '' : r.days]);
    else if (s.kind === 'distribution') {
      for (const b of s.bands) out.push([...cls, b.letter, b.range, String(b.count)]);
      out.push([...cls, C.noGrade, C.noGradeRange, String(s.none)]);
    } else if (s.kind === 'ec') {
      for (const r of s.rows) out.push([...cls, safe(r.name), safe(r.email), String(r.res.qualifying), String(r.res.required), r.ec === null ? '' : ecDigits(r.ecText),
        r.res.excluded || r.res.manual ? '' : String(r.res.stillNeeded), r.coursePercent === null ? '' : percentDigits(r.coursePercent), r.finalPercent === null ? '' : percentDigits(r.finalPercent), r.finalLetter, r.note]);
    } else for (const r of s.rows) out.push([...cls, safe(r.name), safe(r.email), r.percent === null ? '' : percentDigits(r.percent), r.letter, r.present, r.late, r.absent, r.cancelled]);
    // The EC status block at the bottom of the page is in the CSV too: one 'Extra credit' row per student after the class's rows.
    if (s.ecFooter && s.kind !== 'ec') for (const r of s.ecFooter.rows) out.push([...cls, REPORTS.ec.csvTag, safe(r.name), safe(r.email), r.res.qualifying + ' / ' + r.res.required, r.ec === null ? '' : ecDigits(r.ecText), r.note]);
  }
  return out;
}

const ecDigits = (t) => String(t).replace(/%$/, '');

/** chemsis-<report>-<class or all-classes>-<semester>.csv */
export function extraFilename(report) {
  const one = report.sections[0];
  const name = one ? slug(one.className) : '';
  const cls = report.sections.length === 1 ? (one.period && !name.endsWith(`-p${slug(one.period)}`) ? `${name}-p${slug(one.period)}` : name) : 'all-classes';
  return ['chemsis', report.copy.slug, cls, slug(report.header.term)].filter(Boolean).join('-') + '.csv';
}

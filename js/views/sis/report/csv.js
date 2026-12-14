// CSV for the Assignments by topic report: the printout's columns plus student, email, topic, the reason an item doesn't count and the
// comment line. UTF-8 with a BOM so Excel opens it correctly, CRLF line ends. Percent is the engine's truncated digits ("87.50").
import { percentDigits } from '../../../lib/sis/grade.js';
import { ymd } from '../../../lib/sis/terms.js';
import { REPORT, slug } from './copy.js';

// A cell a spreadsheet would read as a formula is prefixed with an apostrophe (teacher-typed titles and comments are untrusted).
const safe = (v) => { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
const quote = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? '' : String(Number(v)));

/** Rows (arrays of cells) for a report built by buildReport(), header first. Only student pages carry rows. */
export function csvTable(report, reply) {
  const out = [[...REPORT.csvHeaders]];
  const rawBy = new Map();
  for (const s of reply.students || []) for (const r of s.rows || []) rawBy.set(`${s.email}|${r.tagId}|${r.itemId}`, r);
  for (const p of report.pages) {
    if (p.kind !== 'student') continue;
    for (const r of p.rows) {
      const raw = rawBy.get(`${p.student.email}|${p.topic.tagId}|${r.itemId}`) || {};
      const none = r.status === 'excused' || r.status === 'notTurnedIn';
      out.push([
        safe(p.student.name), safe(p.student.email), safe(p.topic.name), r.n, safe(r.category), safe(r.title),
        ymd(raw.assignedAt) || '', none ? '' : num(raw.correct), none ? '' : num(raw.of), none ? '' : num(raw.points), none ? '' : num(raw.max),
        r.statusWord || (r.letter ? percentDigits(raw.percent) : ''), ymd(raw.submittedAt) || '', ymd(raw.dueAt) || '',
        r.countsText, safe(r.countsReason), safe(r.comment),
      ]);
    }
  }
  return out;
}

export const toCsv = (table) => '﻿' + table.map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n';

/** chemsis-<class>-<topics>-<semester>.csv; never mixes "ChemWorks" and "ChemistryWorks". */
export function csvFilename(report) {
  const names = report.topics.map((t) => slug(t.name)).filter(Boolean);
  const topic = names.length === 1 ? names[0] : names.length <= 3 ? names.join('-') : `${names.length}-topics`;
  const who = report.scope === 'student' && report.students[0] ? slug(report.students[0].name).split('-').slice(0, 2).join('-') : '';
  return ['chemsis', slug(report.header.className), who, topic, slug(report.header.term)].filter(Boolean).join('-') + '.csv';
}

// Teacher-only student overview. Admin panel only (behind the teacher sign-in) and filled from admin-only backend
// actions, so a student can never open it. Two ways in:
//   - the full page: ?admin=true&section=student&email=
//   - a slide-in panel: any linked student name in the teacher pages (openStudentOverview; see installStudentLinks)
// Shows: summary numbers, assignments (done / late / missing ...), every test with score and feedback state, the
// teacher's feedback (comments per question, private notes), scores by topic, attempts in progress, accommodations.
import { h, mount, icon, toast, openModal, richText, renderMath } from '../../ui.js';
import { CONFIG } from '../../config.js';
import { getStudentProfileAdmin } from '../../lib/api.js';
import { adminKey, hasAdminAuth } from '../../lib/admin-session.js';
import { loadTest } from '../../lib/tests.js';
import { adminTagStats } from '../../lib/tag-stats.js';
import { skeleton, emptyState, fmtDate, round2, gradeBadge } from './common.js';
import { letterGrade } from './stats.js';
import { openAccommodationEditor } from './accommodations.js';
import { assignmentsRes, statusRes, STATUS, studentHref } from './hub/data.js';
import { resultsResource } from './data.js';
import { normalizeRow, STATUS as SUB } from './stats.js';
import { commentBody } from '../comment-view.js';
import { isInkKey } from '../../lib/sketch-strokes.js';
import { tagSummary } from '../tag-summary.js';
import { correctionsPanel } from './portfolio-admin.js';
import { stalledStudents } from '../../lib/portfolio.js';

const emailParam = () => (new URLSearchParams(location.search).get('email') || '').trim().toLowerCase();
const mono = (t) => h('span', { class: 'as-mono' }, t);
const pct = (n) => `${Math.round(Number(n) || 0)}%`;
const DONE = new Set(['turned_in', 'late', 'graded', 'released']);
const BAR_ORDER = ['released', 'graded', 'turned_in', 'late', 'in_progress', 'not_started', 'missing'];

const testCache = new Map();
async function testFor(code) {
  if (!testCache.has(code)) {
    testCache.set(code, loadTest(code, { config: CONFIG, includeDrafts: true }).then((r) => r.test).catch(() => null));
  }
  return testCache.get(code);
}

/** Pure: summary numbers for the overview. results: profile results; assigns: [{ status }]. */
export function overviewStats(results = [], assigns = []) {
  const scored = results.filter((r) => r.scoreTotal > 0 && r.scoreAchieved !== undefined && r.scoreAchieved !== null && !/needs/i.test(r.status || ''));
  const earned = scored.reduce((s, r) => s + Number(r.scoreAchieved || 0), 0);
  const total = scored.reduce((s, r) => s + Number(r.scoreTotal || 0), 0);
  const count = (k) => assigns.filter((a) => a.status === k).length;
  return {
    average: total > 0 ? (earned / total) * 100 : null,
    submitted: results.length,
    waiting: results.filter((r) => /needs/i.test(r.status || '')).length,
    assigned: assigns.length,
    done: assigns.filter((a) => DONE.has(a.status)).length,
    late: count('late'),
    missing: count('missing'),
    counts: Object.fromEntries(BAR_ORDER.map((k) => [k, count(k)])),
  };
}

/**
 * Build the overview for `email`. Returns { el, cleanup }. In the panel (`inPanel`), the header gets an
 * "Open full page" link instead of the back button.
 */
export function studentOverview(ctx, email, { inPanel = false, onOpenPage } = {}) {
  let alive = true;
  const body = h('div', { class: 'stack' }, skeleton(4));
  const el = h('div', { class: ['stack', 'admin-student', inPanel && 'admin-student--panel'], dataset: { testid: 'student-view' } }, body);
  const corrections = email ? correctionsPanel(ctx, email) : null; // one panel for every repaint of the overview

  const section = (title, testid, ...kids) => h('section', { class: 'as-card', dataset: { testid } }, h('h3', { class: 'as-h' }, title), ...kids);
  const table = (heads, rows, testid) => h('div', { class: 'adm-table-wrap' }, h('table', { class: 'adm-table', dataset: { testid } },
    h('thead', {}, h('tr', {}, heads.map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows)));

  function feedbackState(r) {
    if (/needs/i.test(r.status || '')) return 'Waiting for grading';
    return r.released ? 'Released' : 'Not released';
  }

  const tile = (label, value, sub, tone) => h('div', { class: ['as-stat', tone && `as-stat--${tone}`], dataset: { testid: 'student-stat' } },
    h('span', { class: 'as-stat__label' }, label), h('strong', { class: 'as-stat__value' }, value), sub ? h('span', { class: 'as-stat__sub' }, sub) : null);

  function assignmentsCard(assigns, st) {
    if (!assigns.length) return section('Assignments', 'student-assignments-card', h('p', { class: 'muted' }, 'No assignments for this student’s classes yet.'));
    const seg = BAR_ORDER.filter((k) => st.counts[k]).map((k) => h('span', { class: `as-bar__seg as-bar__seg--${k}`, style: { flexGrow: String(st.counts[k]) }, title: `${STATUS[k].label}: ${st.counts[k]}` }));
    const legend = BAR_ORDER.filter((k) => st.counts[k]).map((k) => h('li', {}, h('span', { class: `as-dot as-bar__seg--${k}`, 'aria-hidden': 'true' }), `${STATUS[k].label} ${st.counts[k]}`));
    return section('Assignments', 'student-assignments-card',
      h('p', { class: 'muted' }, `${st.done} of ${st.assigned} done`),
      h('div', { class: 'as-bar', role: 'img', 'aria-label': legend.map((li) => li.textContent).join(', ') }, seg),
      h('ul', { class: 'as-legend' }, legend),
      table(['Assignment', 'Class', 'Due', 'Status'], assigns.map((a) => h('tr', {},
        h('td', {}, a.title), h('td', {}, a.className), h('td', { class: 'adm-td-nowrap' }, a.dueAt ? fmtDate(a.dueAt) : '—'),
        h('td', {}, h('span', { class: `pill ${(STATUS[a.status] || {}).cls || ''}`.trim() }, (STATUS[a.status] || {}).label || a.status || '—'), a.detail ? h('span', { class: 'faint as-mono' }, ` ${a.detail}`) : null))), 'student-assignments'));
  }

  // Teacher feedback from the submissions: comments per question (with the question) and private notes.
  function feedbackCard(rows, tests) {
    const items = rows.filter((r) => Object.entries(r.comments || {}).some(([k, c]) => !isInkKey(k) && String(c || '').trim()) || String(r.teacher_note || '').trim());
    if (!items.length) return section('Feedback', 'student-feedback', h('p', { class: 'muted' }, 'No comments or notes yet.'));
    return section('Feedback', 'student-feedback', h('ul', { class: 'as-fb' }, items.map((r) => {
      const qs = (r.auto_responses || []);
      const test = tests.get(r.test_code);
      const order = test ? test.questions.map((q) => String(q.id)) : qs.map((x) => String(x.questionId));
      const comments = Object.entries(r.comments || {}).filter(([k, c]) => !isInkKey(k) && String(c || '').trim())
        .sort(([a], [b]) => order.indexOf(String(a)) - order.indexOf(String(b)));
      return h('li', { class: 'as-fb__item', dataset: { testid: 'student-feedback-item' } },
        h('div', { class: 'as-fb__head' }, h('span', { class: 'as-tile' }, r.test_code), h('strong', {}, r.test_title || ''),
          h('span', { class: 'faint' }, fmtDate(r.timestamp)), h('span', { class: 'spacer' }),
          h('span', { class: ['pill', r.released_at ? 'pill--success' : ''] }, r.released_at ? 'Released to student' : 'Not released')),
        comments.length ? h('ol', { class: 'as-fb__list' }, comments.map(([qid, text]) => {
          const n = order.indexOf(String(qid));
          const res = qs.find((x) => String(x.questionId) === String(qid));
          return h('li', {}, h('div', { class: 'as-fb__q' }, h('strong', {}, n >= 0 ? `Q${n + 1}` : String(qid)),
            res && res.questionText ? richText(res.questionText, 'span', 'faint as-fb__qtext') : null),
          commentBody(text));
        })) : null,
        String(r.teacher_note || '').trim() ? h('p', { class: 'as-fb__note' }, h('span', { class: 'field__label' }, 'Private note (teachers only)'), ' ', r.teacher_note) : null);
    })));
  }

  // Shown when the last four scores are flat or falling and below the pass mark (js/lib/portfolio.js).
  function growthNotice(subs) {
    const s = stalledStudents(subs.filter((r) => r.status !== SUB.EXTRA))[0];
    return s ? h('p', { class: 'notice notice--warning', role: 'note', dataset: { testid: 'student-growth-stalled' } }, icon('alert'),
      h('span', {}, `Growth has stalled: the last four scores were ${s.scores.map((x) => `${Math.round(x)}%`).join(', ')}, below the pass mark.`)) : null;
  }

  function paint(d, assigns, subs, tests) {
    const p = d.profile || {};
    const classes = d.classes || [];
    const results = d.results || [];
    const attempts = d.attempts || [];
    const acc = d.accommodations || [];
    const st = overviewStats(results, assigns || []);
    const name = p.name || subs.find((r) => r.student_name)?.student_name || email;
    const topics = subs.length ? tagSummary(adminTagStats(subs.filter((r) => r.status !== SUB.EXTRA), (r) => tests.get(r.test_code)), { title: 'By topic', testid: 'student-topics', hint: 'Average across this student’s graded answers, by question tag.' }) : null;
    mount(body,
      h('header', { class: 'as-head' },
        p.picture ? h('img', { class: 'as-avatar', src: p.picture, alt: '', referrerpolicy: 'no-referrer' }) : h('span', { class: 'as-avatar as-avatar--tile', 'aria-hidden': 'true' }, name.slice(0, 2)),
        h('div', { class: 'as-id' },
          inPanel ? null : h('h2', { class: 'adm-h2' }, name), mono(email),
          h('p', { class: 'muted' }, classes.length ? classes.map((c) => c.name + (c.period ? ` · Period ${c.period}` : '')).join(', ') : 'Not on a class')),
        h('dl', { class: 'as-facts' },
          h('div', {}, h('dt', {}, 'Last seen'), h('dd', {}, p.lastSeen ? fmtDate(p.lastSeen) : 'Never')),
          h('div', {}, h('dt', {}, 'Streak'), h('dd', {}, mono(`${p.streakDays || 0} day${p.streakDays === 1 ? '' : 's'}`))))),
      h('div', { class: 'as-stats', dataset: { testid: 'student-stats' } },
        tile('Average', st.average === null ? '—' : pct(st.average), st.average === null ? 'graded tests' : `Grade ${letterGrade(st.average)} · graded tests`, st.average === null ? '' : `grade-${letterGrade(st.average)[0].toLowerCase()}`),
        tile('Assignments done', assigns ? `${st.done} / ${st.assigned}` : '…', assigns && st.assigned ? pct((st.done / st.assigned) * 100) : ''),
        tile('Missing', assigns ? String(st.missing) : '…', st.late ? `${st.late} late` : '', st.missing ? 'danger' : ''),
        tile('Tests submitted', String(st.submitted), st.waiting ? `${st.waiting} waiting for grading` : 'all graded', st.waiting ? 'warning' : '')),
      assigns ? assignmentsCard(assigns, st) : section('Assignments', 'student-assignments-card', skeleton(2)),
      section('Tests', 'student-tests', results.length ? table(['Test', 'Submitted', 'Status', 'Score', 'Feedback'], results.map((r) => h('tr', {},
        h('td', {}, h('span', { class: 'as-tile' }, r.testCode), ' ', r.title), h('td', { class: 'adm-td-nowrap' }, fmtDate(r.submittedAt)), h('td', {}, r.status || '—'),
        h('td', { class: 'adm-td-nowrap' }, r.scoreAchieved !== undefined && r.scoreAchieved !== null ? [mono(`${round2(r.scoreAchieved)} / ${round2(r.scoreTotal)} `), r.percentage !== undefined && !/needs/i.test(r.status || '') ? gradeBadge(r.percentage, `${round2(r.percentage)}%`) : null] : '—'),
        h('td', {}, feedbackState(r)))), 'student-results') : h('p', { class: 'muted' }, 'No submissions yet')),
      growthNotice(subs),
      feedbackCard(subs, tests),
      corrections,
      topics ? h('div', { class: 'as-card' }, topics) : null,
      section('In progress', 'student-attempts-card', attempts.length ? table(['Test', 'Mode', 'Done', 'Updated'], attempts.map((a) => h('tr', {},
        h('td', {}, h('span', { class: 'as-tile' }, a.code)), h('td', {}, a.mode || '—'), h('td', {}, mono(`${Math.round(a.percentDone || 0)}%`)), h('td', {}, a.updatedAt ? fmtDate(a.updatedAt) : '—'))), 'student-attempts') : h('p', { class: 'muted', dataset: { testid: 'student-attempts' } }, 'Nothing in progress')),
      h('section', { class: 'as-card', dataset: { testid: 'student-accommodations' } }, h('div', { class: 'row row--wrap' }, h('h3', { class: 'as-h' }, 'Accommodations'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: () => openAccommodationEditor(ctx, { email, onSaved: load }) } }, icon('pen', { size: 14 }), 'Edit accommodations')),
      acc.length ? h('ul', { class: 'as-list' }, acc.map((a) => h('li', {}, h('span', { class: 'as-tile' }, a.testCode === '*' ? 'All' : a.testCode), ' ',
        [a.extraTime > 1 ? `Extra time × ${a.extraTime}` : '', a.extraAttempts ? `${a.extraAttempts} extra attempt${a.extraAttempts === 1 ? '' : 's'}` : '', a.reducedChoices ? 'Reduced choices' : '', a.readAloud ? 'Read-aloud' : '', a.extensionUntil ? `Extended to ${fmtDate(a.extensionUntil)}` : ''].filter(Boolean).join(' · ') || 'No changes'))) : h('p', { class: 'muted' }, 'None set')));
    renderMath(body);
  }

  async function assignmentRowsFor(d) {
    try {
      const list = (await assignmentsRes().get()) || [];
      const ids = new Set((d.classes || []).map((c) => c.id));
      const names = Object.fromEntries((d.classes || []).map((c) => [c.id, c.name]));
      const mine = list.filter((a) => ids.has(a.classId)).slice(0, 50);
      return await Promise.all(mine.map(async (a) => {
        let row = null;
        try { const s = await statusRes(a.id).get(); row = (s.rows || []).find((r) => r.email === email); } catch { /* status unavailable */ }
        return { title: a.title || a.testCode, className: names[a.classId] || '', dueAt: a.dueAt, status: row ? row.status : '', detail: row && row.status === 'in_progress' ? `${Math.round(row.percentDone || 0)}%` : '' };
      }));
    } catch { return []; }
  }

  // This student's submissions from the shared (cached) results, with the tests they're from (for tags + order).
  async function submissionsFor() {
    try {
      const data = await resultsResource().get();
      const subs = (data?.rows || []).map(normalizeRow).filter((r) => String(r.student_email || '').toLowerCase() === email);
      const tests = new Map();
      await Promise.all([...new Set(subs.map((r) => r.test_code))].map(async (c) => { const t = await testFor(c); if (t) tests.set(c, t); }));
      return { subs, tests };
    } catch { return { subs: [], tests: new Map() }; }
  }

  async function load() {
    const r = await getStudentProfileAdmin({ gasUrl: ctx.config.GAS_WEB_APP_URL, adminKey: adminKey(), email });
    if (!alive) return;
    if (!r.ok) { mount(body, h('p', { class: 'notice notice--error', dataset: { testid: 'student-error' } }, icon('alert'), h('span', {}, `Could not load this student: ${r.error}`))); return; }
    const pSubs = submissionsFor();
    const pAssign = assignmentRowsFor(r.data);
    const { subs, tests } = await pSubs;
    if (!alive) return;
    paint(r.data, null, subs, tests);
    const assigns = await pAssign;
    if (alive) paint(r.data, assigns, subs, tests);
  }

  if (!email) mount(body, emptyState('user', 'No student chosen', 'Open a student from a class roster, a tracker or Grading.', 'student-none'));
  else if (!ctx.config.GAS_WEB_APP_URL) mount(body, emptyState('key', 'Connect the backend first', 'Student pages read the Google Sheet.', 'student-no-auth'));
  else load().catch((e) => toast(e.message, { type: 'error' }));
  if (inPanel && onOpenPage) el.prepend(h('div', { class: 'row' }, h('span', { class: 'spacer' }),
    h('a', { class: 'btn btn--ghost btn--sm', href: studentHref(email), dataset: { testid: 'student-open-page' }, on: { click: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); onOpenPage(); } } }, 'Open full page', icon('right', { size: 14 }))));
  return { el, cleanup: () => { alive = false; corrections?.cleanup?.(); } };
}

/** Full page: ?admin=true&section=student&email= */
export function renderStudent(root, ctx, { goSettings, go } = {}) {
  const email = emailParam();
  const back = () => { const u = new URL(location.href); u.searchParams.delete('email'); u.searchParams.set('section', 'classes'); history.replaceState(null, '', u); if (go) go('classes', { force: true }); else location.reload(); };
  if (email && !ctx.config.GAS_WEB_APP_URL) {
    mount(root, emptyState('key', 'Connect the backend first', 'Student pages read the Google Sheet.', 'student-no-auth'), goSettings ? h('button', { class: 'btn btn--primary', type: 'button', on: { click: goSettings } }, 'Open Settings') : null);
    return undefined;
  }
  const view = studentOverview(ctx, email);
  mount(root, h('div', { class: 'stack' },
    h('div', { class: 'row' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: back } }, icon('left', { size: 14 }), 'Classes')), view.el));
  return view.cleanup;
}

/** Slide-in panel with the overview. Teacher only: refuses without an admin session. */
export function openStudentOverview(ctx, email, { name = '', go } = {}) {
  const e = String(email || '').trim().toLowerCase();
  if (!e || !hasAdminAuth()) return null;
  let modal = null;
  const view = studentOverview(ctx, e, {
    inPanel: true,
    onOpenPage: () => {
      modal?.close();
      const u = new URL(location.href); u.searchParams.set('section', 'student'); u.searchParams.set('email', e); history.pushState(null, '', u);
      if (go) go('student', { force: true }); else location.reload();
    },
  });
  modal = openModal({ title: name || e, body: view.el, drawer: true, testid: 'student-panel', onClose: view.cleanup });
  return modal;
}

/**
 * Make every linked student name in the teacher pages (links to ?section=student&email=) open the overview panel.
 * Modified clicks (new tab / window) keep the normal link. Returns an uninstall function.
 */
export function installStudentLinks(root, ctx, { go } = {}) {
  const onClick = (ev) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = ev.target.closest && ev.target.closest('a[href*="section=student"]');
    if (!a || !root.contains(a) || a.dataset.testid === 'student-open-page') return;
    let email = '';
    try { email = new URL(a.href, location.href).searchParams.get('email') || ''; } catch { return; }
    if (!email) return;
    if (openStudentOverview(ctx, email, { name: a.dataset.studentName || a.textContent.trim(), go })) { ev.preventDefault(); ev.stopPropagation(); }
  };
  root.addEventListener('click', onClick, true); // capture: runs before row handlers that stop propagation
  return () => root.removeEventListener('click', onClick, true);
}

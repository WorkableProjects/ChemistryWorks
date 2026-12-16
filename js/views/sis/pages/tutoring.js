// ChemSIS staff Tutoring page (docs/old/v9-sis-ui-plan.md section 8.4a): one class, every student, one column per tutoring session.
// Read-only: attendance is marked in Chem Scheduler and only read here (sisGetClass: slots, bookings, attendanceTotals). Attendance never changes a grade.
// Wide screens get the matrix (frozen Student and Overall columns on the left, Totals on the right); phones get one card per student.
import { h, icon } from '../../../ui.js';
import { TUTORING as T } from '../tutoring/copy.js';
import { buildMatrix, tutorLabel, CELL_KINDS } from '../tutoring/model.js';
import { avatar, gradeNode } from '../parts/people.js';

const CELL_ICON = { present: 'check', late: 'clock', absent: 'x', cancelled: 'minus', booked: 'calendar' };
const dayText = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const timeText = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

const cellNode = (kind, withDash = true) => (kind
  ? h('span', { class: `sis-att sis-att--${kind}`, dataset: { kind } }, icon(CELL_ICON[kind], { size: 14 }), T.cell[kind])
  : (withDash ? h('span', { class: 'sis-att sis-att--none', dataset: { kind: 'none' } }, h('span', { 'aria-hidden': 'true' }, T.cell.none), h('span', { class: 'sr-only' }, T.cellNone)) : null));

export async function mount(root, ctx) {
  let alive = true;
  const wrap = h('div', { class: 'sis-tut', dataset: { testid: 'sis-tutoring' } });
  root.replaceChildren(wrap);

  const openScheduler = () => { window.location.href = T.schedulerHref; };
  const schedulerLink = h('a', { class: 'cs-btn cs-btn--secondary', href: T.schedulerHref, dataset: { testid: 'sis-tutoring-scheduler' } }, icon('external', { size: 16 }), T.scheduler);

  async function load({ quiet = false } = {}) {
    if (!quiet) ctx.setStatus('loading');
    const r = await ctx.api('sisGetClass', { classId: ctx.classId });
    if (!alive) return;
    if (r.result !== 'success') {
      if (r.error === 'forbidden') return ctx.setStatus('denied');
      return ctx.setStatus(r.offline ? 'offline' : 'error', { retry: () => load() });
    }
    if (!paint(r)) ctx.setStatus('ready');
  }

  function paint(rec) {
    const m = buildMatrix(rec);
    const cls = rec.class || {};
    const where = cls.period ? `Period ${cls.period}` : cls.name;
    ctx.setHeader({ meta: T.meta(where, (ctx.term && ctx.term.label) || (rec.term && rec.term.label)), actions: [schedulerLink] });
    if (!m.sessions.length) {
      wrap.replaceChildren();
      ctx.setStatus('empty', { title: T.empty.title, body: T.empty.body, action: { label: T.empty.action, onClick: openScheduler } });
      return true;
    }
    const head = (s) => h('th', { scope: 'col', class: 'sis-tut__session', dataset: { testid: 'sis-tutoring-session', slotId: s.id } },
      h('span', { class: 'cs-time' }, `${dayText(s.start)} ${timeText(s.start)}`),
      h('span', { class: 'cs-meta' }, tutorLabel(s.tutorEmail)),
      s.location ? h('span', { class: 'cs-meta sis-tut__where' }, s.location) : null);
    const table = h('table', { class: 'cs-table sis-tut__table', dataset: { testid: 'sis-tutoring-table' } },
      h('caption', { class: 'sr-only' }, T.matrixLabel(cls.name || '')),
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col', class: 'sis-tut__stu' }, T.cols.student),
        h('th', { scope: 'col', class: 'sis-tut__overall' }, T.cols.overall),
        ...m.sessions.map(head),
        h('th', { scope: 'col', class: 'sis-tut__tot' }, T.cols.totals))),
      h('tbody', {}, ...m.students.map((s) => h('tr', { dataset: { testid: 'sis-tutoring-row', email: s.email } },
        h('th', { scope: 'row', class: 'sis-tut__stu' }, h('span', { class: 'sis-person' }, avatar(s, 24), h('span', {}, s.name))),
        h('td', { class: 'sis-tut__overall' }, gradeNode(s.percent, 'sm')),
        ...m.sessions.map((sess) => h('td', { dataset: { testid: 'sis-tutoring-cell', slotId: sess.id, kind: s.cells[sess.id] || 'none' } }, cellNode(s.cells[sess.id]))),
        h('td', { class: 'sis-tut__tot', dataset: { testid: 'sis-tutoring-totals' } }, h('span', { 'aria-hidden': 'true' }, T.totals(s.totals)), h('span', { class: 'sr-only' }, T.totalsLabel(s.name, s.totals)))))));
    const cards = h('ul', { class: 'sis-cards sis-tut__cards', dataset: { testid: 'sis-tutoring-cards' } }, ...m.students.map((s) => h('li', { class: 'cs-card sis-tut__card', dataset: { email: s.email } },
      h('div', { class: 'sis-tut__cardhead' }, h('span', { class: 'sis-person' }, avatar(s, 24), h('strong', {}, s.name)), gradeNode(s.percent, 'sm')),
      h('p', { class: 'cs-meta' }, T.totals(s.totals)),
      Object.keys(s.cells).length ? h('ul', { class: 'sis-tut__strip', 'aria-label': T.cardSessions }, ...m.sessions.filter((x) => s.cells[x.id]).map((x) => h('li', {},
        h('span', { class: 'cs-time' }, dayText(x.start)), cellNode(s.cells[x.id])))) : h('p', { class: 'cs-meta' }, T.cardNoSessions))));
    const legend = h('ul', { class: 'sis-tut__legend', 'aria-label': T.legendLabel, dataset: { testid: 'sis-tutoring-legend' } }, ...CELL_KINDS.map((k) => h('li', {}, cellNode(k))));
    wrap.replaceChildren(
      h('div', { class: 'cs-card sis-tut__card-wrap' }, h('div', { class: 'sis-tut__scroll', role: 'region', tabindex: '0', 'aria-label': T.matrixLabel(cls.name || '') }, table)),
      cards, legend, h('p', { class: 'cs-meta sis-tut__note', dataset: { testid: 'sis-tutoring-note' } }, T.note));
    return false;
  }

  ctx.onChange(() => { load(); });
  await load();
  return () => { alive = false; };
}

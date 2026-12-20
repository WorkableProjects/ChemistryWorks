// ChemSIS student Tutoring (docs/old/v9-sis-ui-plan.md 8.10): upcoming booked sessions, past sessions with attendance, semester totals.
// Read-only. Booking and cancelling stay in Chem Scheduler (its own rules), so the links hand over to it. Attendance is never part of a grade.
import { h, icon } from '../../../ui.js';
import { COPY } from '../copy.js';
import { STUDENT } from './copy.js';
import { sessionsOf, attendanceTotal } from './model.js';
import { whenText } from './dashboard.js';
import { routeLink } from './bits.js';

const T = STUDENT.tutoring;
const ATT_ICON = { present: 'check', late: 'clock', absent: 'x', cancelled: 'minus', none: 'hourglass' };

const attKey = (s) => (s.status === 'cancelled' ? 'cancelled' : s.attendance === 'present' ? 'present' : s.attendance === 'late' ? 'late' : s.attendance === 'absent' ? 'absent' : 'none');

/** @param {HTMLElement} root @param {object} env { record, ctx, go, href } */
export function mountTutoring(root, env) {
  const { upcoming, past } = sessionsOf(env.record);
  const many = (env.record.classes || []).length > 1;
  const { ctx } = env;
  const book = (primary) => routeLink({ href: '?view=scheduler', class: `cs-btn ${primary ? 'cs-btn--primary' : 'cs-btn--secondary'}`, dataset: { testid: 'sis-tutoring-book' } }, [T.book], () => ctx.navigate('scheduler'));
  const manage = () => routeLink({ href: '?view=scheduler#sessions', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'sis-tutoring-manage' } }, [T.manage], () => ctx.navigate('scheduler', { tab: 'sessions' }));

  if (!upcoming.length && !past.length) {
    root.replaceChildren(h('div', { class: 'sis-mytut', dataset: { testid: 'sis-tutoring' } },
      h('div', { class: 'cs-empty sis-empty sis-mytut__empty', dataset: { testid: 'sis-tutoring-empty' } },
        h('span', { class: 'sis-empty__icon', 'aria-hidden': 'true' }, icon('calendar', { size: 24 })),
        h('p', { class: 'cs-meta sis-empty__body' }, COPY.tutoringEmptyStudent), book(true)),
      h('p', { class: 'cs-meta sis-mytut__note' }, COPY.attendanceNote)));
    return () => {};
  }

  const tutorOf = (s) => s.tutorName || null;
  const upList = upcoming.length
    ? h('ul', { class: 'cs-sessions sis-mytut__list', dataset: { testid: 'sis-upcoming' } }, ...upcoming.map((s) => h('li', { class: 'cs-card cs-session sis-mytut__session', dataset: { testid: 'sis-upcoming-row' } },
      h('div', { class: 'cs-session__main' },
        h('span', { class: 'cs-time' }, whenText(s.start)),
        h('span', { class: 'cs-meta' }, [s.location, tutorOf(s) ? STUDENT.dashboard.tutor(tutorOf(s)) : COPY.tutorReveal].filter(Boolean).join(' · ')),
        many ? h('span', { class: 'cs-meta' }, T.forClass(s.className)) : null),
      manage())))
    : h('p', { class: 'cs-meta', dataset: { testid: 'sis-upcoming-none' } }, T.noUpcoming);

  const rows = past.map((s) => {
    const k = attKey(s);
    return h('tr', { dataset: { testid: 'sis-past-row', attendance: k } },
      h('th', { scope: 'row', class: 'sis-past__date', dataset: { label: T.cols.date } }, h('span', { class: 'cs-time' }, whenText(s.start)), many ? h('span', { class: 'cs-meta' }, s.className) : null),
      h('td', { dataset: { label: T.cols.tutor } }, s.tutorName || T.noTutor),
      h('td', { dataset: { label: T.cols.status } }, h('span', { class: ['sis-mystatus', `sis-mystatus--att-${k}`], dataset: { testid: 'sis-attendance', status: k } }, icon(ATT_ICON[k], { size: 16 }), h('span', {}, T.attendance[k]))));
  });
  const pastTable = past.length
    ? h('div', { class: 'sis-myitems__wrap', tabindex: '0', role: 'region', 'aria-label': `${T.past} table` }, h('table', { class: 'sis-myitems sis-past', dataset: { testid: 'sis-past' } },
      h('caption', { class: 'sr-only' }, T.past),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, T.cols.date), h('th', { scope: 'col' }, T.cols.tutor), h('th', { scope: 'col' }, T.cols.status))),
      h('tbody', {}, ...rows)))
    : null;
  const t = attendanceTotal(env.record);
  root.replaceChildren(h('div', { class: 'sis-mytut', dataset: { testid: 'sis-tutoring' } },
    h('section', { class: 'sis-mytut__section', 'aria-labelledby': 'sis-tut-up' },
      h('div', { class: 'sis-mytut__bar' }, h('h2', { class: 'sis-mytut__h', id: 'sis-tut-up' }, T.upcoming), book(false)), upList),
    h('section', { class: 'sis-mytut__section', 'aria-labelledby': 'sis-tut-past' },
      h('h2', { class: 'sis-mytut__h', id: 'sis-tut-past' }, T.past), pastTable || h('p', { class: 'cs-meta' }, COPY.tutoringEmptyStudent),
      h('p', { class: 'sis-mytut__totals', dataset: { testid: 'sis-attendance-totals' } }, h('span', { class: 'sr-only' }, `${T.totalsLabel}: `), T.totals(t.present, t.late, t.absent))),
    h('p', { class: 'cs-meta sis-mytut__note', dataset: { testid: 'sis-attendance-note' } }, COPY.attendanceNote)));
  return () => {};
}

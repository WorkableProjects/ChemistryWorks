// ChemSIS student Dashboard (docs/old/v9-sis-ui-plan.md 8.8): the next tutoring session, then one grade card per class.
// A card is a link to Gradebook details (the class name carries the link, stretched over the card); "2 missing" opens the same page
// with Only missing on. Never shown here: other students, tutor notes, unreleased work, any official-grade claim.
import { h, icon } from '../../../ui.js';
import { fmtDay, fmtTime } from '../../../lib/cs-time.js';
import { formatRelative } from '../../../lib/dates.js';
import { COPY } from '../copy.js';
import { STUDENT } from './copy.js';
import { nextSession } from './model.js';
import { gradeEl, scaleView, routeLink } from './bits.js';

const D = STUDENT.dashboard;

/** "Tue, Dec 15 · 3:30 PM" */
export const whenText = (start) => `${fmtDay(start)} · ${fmtTime(start)}`;

function nextStrip(env) {
  const s = nextSession(env.record);
  const { ctx } = env;
  const book = routeLink({ href: '?view=scheduler', class: 'cs-btn cs-btn--primary', dataset: { testid: 'sis-next-book' } }, [D.book], () => ctx.navigate('scheduler'));
  const body = s
    ? [h('p', { class: 'sis-next__when' }, h('span', { class: 'cs-time', dataset: { testid: 'sis-next-when' } }, whenText(s.start))),
      h('p', { class: 'cs-meta sis-next__meta', dataset: { testid: 'sis-next-meta' } },
        [s.location ? D.where(s.location) : null, s.tutorName ? D.tutor(s.tutorName) : D.tutorHidden].filter(Boolean).join(' · '))]
    : [h('p', { class: 'sis-next__none', dataset: { testid: 'sis-next-none' } }, D.noSession)];
  const details = s ? routeLink({ href: env.href('tutoring'), class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-next-details' } }, [D.details], () => env.go('tutoring')) : null;
  return h('section', { class: 'cs-card sis-next', 'aria-labelledby': 'sis-next-title', dataset: { testid: 'sis-next' } },
    h('div', { class: 'sis-next__main' }, h('h2', { class: 'sis-next__label', id: 'sis-next-title' }, D.nextTitle), ...body),
    h('div', { class: 'sis-next__actions' }, book, details));
}

function classCard(env, m) {
  const { cls, result } = m;
  const id = cls.class.id;
  const scale = scaleView('lg');
  scale.update(result, null);
  const notCountedOnly = result.empty && m.uncategorizedScored > 0;
  const hero = notCountedOnly
    ? h('span', { class: 'sis-gcard__notcounted', dataset: { testid: 'sis-card-notcounted' } }, D.notCounted)
    : gradeEl(result, 'lg');
  const explain = notCountedOnly ? COPY.studentNotCounted : result.empty ? COPY.studentNoGrades : '';
  const missing = m.missing > 0
    ? routeLink({ href: env.href('gradebook', { class: id, missing: 1 }), class: 'sis-gcard__missing sis-gcard__missing--some', 'aria-label': D.missingLabel(m.missing, cls.class.name), dataset: { testid: 'sis-card-missing' } },
      [icon('alert', { size: 16 }), h('span', {}, D.missing(m.missing))], () => env.go('gradebook', { class: id, missing: 1 }))
    : h('span', { class: 'sis-gcard__missing', dataset: { testid: 'sis-card-missing' } }, icon('check', { size: 16 }), h('span', {}, D.nothingMissing));
  const upd = m.update ? COPY.staleGrade(formatRelative(m.update.at), `${m.update.title} scored`) : '';
  return h('article', { class: 'cs-card sis-gcard', dataset: { testid: 'sis-class-card', classId: id } },
    h('header', { class: 'sis-gcard__head' },
      h('h3', { class: 'sis-gcard__name' }, routeLink({ href: env.href('gradebook', { class: id }), class: 'sis-gcard__link', 'aria-label': D.cardLabel(cls.class.name), dataset: { testid: 'sis-card-link' } }, [cls.class.name], () => env.go('gradebook', { class: id }))),
      cls.class.period ? h('span', { class: 'cs-meta sis-gcard__period' }, STUDENT.period(cls.class.period)) : null),
    h('div', { class: 'sis-gcard__hero', dataset: { testid: 'sis-card-grade' } }, hero),
    scale.el,
    explain ? h('p', { class: 'cs-meta sis-gcard__explain', dataset: { testid: 'sis-card-explain' } }, explain) : null,
    cls.ec && cls.ec.enabled && !cls.ec.excluded ? h('p', { class: 'cs-meta sis-gcard__ec', dataset: { testid: 'sis-card-ec' } }, cls.ec.manual ? D.ecManual(cls.ec.display) : D.ec(cls.ec.display, cls.ec.qualifying, cls.ec.required)) : null,
    h('div', { class: 'sis-gcard__foot' }, missing, upd ? h('span', { class: 'cs-meta sis-gcard__updated', dataset: { testid: 'sis-card-updated' } }, upd) : null));
}

/** @param {HTMLElement} root @param {object} env { record, models: Map, ctx, go, href, frame } */
export function mountDashboard(root, env) {
  const cards = [...env.models.values()].map((m) => classCard(env, m));
  root.replaceChildren(h('div', { class: 'sis-mydash', dataset: { testid: 'sis-dashboard' } },
    nextStrip(env),
    h('section', { class: 'sis-mydash__classes', 'aria-labelledby': 'sis-classes-title' },
      h('h2', { class: 'sr-only', id: 'sis-classes-title' }, D.classesTitle),
      h('div', { class: 'sis-mydash__grid' }, ...cards))));
  return () => {};
}

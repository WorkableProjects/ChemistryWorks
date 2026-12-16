// ChemSIS student Profile (docs/old/v9-sis-ui-plan.md 8.11): read-only. Photo, name, email, classes with period, accommodations without notes.
// No notes of any kind. "Something wrong here?" is plain text on purpose (no email link).
import { h } from '../../../ui.js';
import { avatar } from '../parts/people.js';
import { COPY } from '../copy.js';
import { STUDENT } from './copy.js';
import { accommodationsOf } from './model.js';
import { EC, ecHeadline, ecItemsTable, ruleText } from '../parts/ec.js';

const P = STUDENT.profile;

/** @param {HTMLElement} root @param {object} env { record, user } */
export function mountProfile(root, env) {
  const st = env.record.student || {};
  const name = st.name || (env.user && env.user.name) || '';
  const email = st.email || (env.user && env.user.email) || '';
  const acc = accommodationsOf(env.record);
  const classes = env.record.classes || [];
  const row = (label, ...value) => h('div', { class: 'sis-myprof__row' }, h('dt', { class: 'sis-myprof__k' }, label), h('dd', { class: 'sis-myprof__v' }, ...value));
  root.replaceChildren(h('div', { class: 'cs-card sis-myprof', dataset: { testid: 'sis-profile' } },
    h('div', { class: 'sis-myprof__who' }, avatar({ name, picture: st.picture }, 32),
      h('div', { class: 'sis-myprof__id' }, h('h2', { class: 'sis-myprof__name', dataset: { testid: 'sis-profile-name' } }, name), h('p', { class: 'cs-meta', dataset: { testid: 'sis-profile-email' } }, email))),
    h('dl', { class: 'sis-myprof__list' },
      row(P.classes, classes.length
        ? h('ul', { class: 'sis-myprof__plain', dataset: { testid: 'sis-profile-classes' } }, ...classes.map((c) => h('li', {}, c.class.name, c.class.period ? h('span', { class: 'cs-meta' }, ` · ${STUDENT.period(c.class.period)}`) : null)))
        : h('span', { class: 'cs-meta', dataset: { testid: 'sis-profile-classes' } }, STUDENT.noClasses.title)),
      row(P.accommodations, acc.length
        ? h('ul', { class: 'sis-myprof__plain', dataset: { testid: 'sis-profile-accommodations' } }, ...acc.map((a) => h('li', {}, h('strong', {}, `${a.scope}: `), a.lines.join(', '))))
        : h('span', { class: 'cs-meta', dataset: { testid: 'sis-profile-accommodations' } }, COPY.accommodationsEmpty))),
    ...ecSections(env.record),
    h('p', { class: 'cs-meta sis-myprof__wrong' }, P.wrong)));
  return () => {};
}

/** One Extra credit section per class while the teacher has EC on. Numbers come from the backend (the same engine staff see). */
function ecSections(record) {
  const results = record.results || {};
  return (record.classes || []).filter((c) => c.ec && c.ec.enabled).map((c) => {
    const r = results[c.class.id] || {};
    const course = r.overall && r.overall.letter ? r.overall : null;
    const hid = `sis-myec-${c.class.id}`;
    return h('section', { class: 'sis-myprof__ec', 'aria-labelledby': hid, dataset: { testid: 'sis-myprof-ec', classId: c.class.id } },
      h('h3', { class: 'sis-myprof__ectitle', id: hid }, `${EC.title}: ${c.class.name}`),
      ecHeadline(c.ec, { course, final: course ? r.final : null }),
      ecItemsTable(c.ec, { caption: `${EC.title}: ${c.class.name}` }),
      h('p', { class: 'cs-meta' }, ruleText(c.ec)));
  });
}

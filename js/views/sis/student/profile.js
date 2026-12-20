// ChemSIS student Profile (docs/old/v9-sis-ui-plan.md 8.11, redesigned in 10.3): read-only. Extra credit first (it is why most students open this tab),
// then who they are: photo, name, email, classes with period, accommodations without notes. No notes of any kind.
// "Something wrong here?" is plain text on purpose (no email link). The extra credit block is id="extra-credit" (testid sis-student-ec) so the
// home button can land on it: it scrolls into view when the URL has #extra-credit or focus=ec (env.focusEc()).
import { h, icon } from '../../../ui.js';
import { avatar } from '../parts/people.js';
import { COPY } from '../copy.js';
import { STUDENT } from './copy.js';
import { accommodationsOf } from './model.js';
import { gradeEl } from './bits.js';
import { EC, ecBadge, ratioText, ruleText, maxText } from '../parts/ec.js';

const P = STUDENT.profile;
const E = P.ec;
const STATUS_ICON = { turnedIn: 'check', notTurnedIn: 'minus', notGraded: 'hourglass', missing: 'alert', excused: 'minus' };

/** @param {HTMLElement} root @param {object} env { record, user, focusEc? } */
export function mountProfile(root, env) {
  const st = env.record.student || {};
  const name = st.name || (env.user && env.user.name) || '';
  const email = st.email || (env.user && env.user.email) || '';
  const acc = accommodationsOf(env.record);
  const classes = env.record.classes || [];
  const ec = ecBlock(env.record);

  const identity = h('section', { class: 'cs-card sis-myprof__card sis-myprof__who', 'aria-label': P.identity },
    avatar({ name, picture: st.picture }, 56),
    h('div', { class: 'sis-myprof__id' }, h('h2', { class: 'sis-myprof__name', dataset: { testid: 'sis-profile-name' } }, name), h('p', { class: 'cs-meta', dataset: { testid: 'sis-profile-email' } }, email)));
  const classCard = h('section', { class: 'cs-card sis-myprof__card', 'aria-labelledby': 'sis-myprof-classes' },
    h('h2', { class: 'sis-myprof__h', id: 'sis-myprof-classes' }, P.classes),
    classes.length
      ? h('ul', { class: 'sis-myprof__plain', dataset: { testid: 'sis-profile-classes' } }, ...classes.map((c) => h('li', { class: 'sis-myprof__class' },
        h('span', { class: 'sis-myprof__classname' }, c.class.name),
        c.class.period ? [h('span', { class: 'sis-myprof__sep' }, ' · '), h('span', { class: 'cs-tag sis-myprof__period' }, STUDENT.period(c.class.period))] : null)))
      : h('p', { class: 'cs-meta', dataset: { testid: 'sis-profile-classes' } }, STUDENT.noClasses.title));
  const accCard = h('section', { class: 'cs-card sis-myprof__card', 'aria-labelledby': 'sis-myprof-acc' },
    h('h2', { class: 'sis-myprof__h', id: 'sis-myprof-acc' }, P.accommodations),
    acc.length
      ? h('ul', { class: 'sis-myprof__plain sis-myprof__acc', dataset: { testid: 'sis-profile-accommodations' } }, ...acc.map((a) => h('li', {}, h('strong', {}, `${a.scope}: `), a.lines.join(', '))))
      : h('p', { class: 'cs-meta', dataset: { testid: 'sis-profile-accommodations' } }, COPY.accommodationsEmpty));

  root.replaceChildren(h('div', { class: ['sis-myprof', !ec && 'sis-myprof--solo'], dataset: { testid: 'sis-profile' } },
    h('div', { class: 'sis-myprof__cols' },
      ec,
      h('div', { class: 'sis-myprof__side' }, identity, classCard, accCard)),
    h('p', { class: 'cs-meta sis-myprof__wrong' }, P.wrong)));

  if (ec && env.focusEc && env.focusEc()) {
    // After the frame is shown (it is hidden until the page is ready), bring the extra credit block into view and give it focus.
    requestAnimationFrame(() => requestAnimationFrame(() => { ec.scrollIntoView({ block: 'start' }); ec.focus({ preventScroll: true }); }));
  }
  return () => {};
}

/** The block of Extra credit cards, one per class while the teacher has EC on, or null. Numbers come from the backend (the same engine staff see). */
function ecBlock(record) {
  const results = record.results || {};
  const cards = (record.classes || []).filter((c) => c.ec && c.ec.enabled).map((c) => ecCard(c, results[c.class.id] || {}));
  if (!cards.length) return null;
  return h('section', { class: 'sis-myprof__main sis-myec', id: 'extra-credit', tabindex: '-1', 'aria-label': E.region, dataset: { testid: 'sis-student-ec' } }, ...cards);
}

/** How one extra credit assignment is doing: the label key for the chip. */
function itemKey(i) {
  if (typeof i.q === 'number') return 'turnedIn';
  if (i.qualifies || i.status === 'pending') return 'notGraded';
  return E.status[i.status] ? i.status : 'notTurnedIn';
}

function itemRow(i) {
  const k = itemKey(i);
  const graded = k === 'turnedIn';
  return h('li', { class: 'sis-myec__item', dataset: { testid: 'sis-ec-item', itemId: i.itemId, qualifies: String(!!i.qualifies) } },
    h('span', { class: 'sis-myec__title' }, i.title),
    h('span', { class: ['sis-mystatus', `sis-mystatus--${k}`] }, icon(STATUS_ICON[k], { size: 16 }), h('span', {}, E.status[k])),
    graded ? h('span', { class: 'cs-meta sis-myec__detail' },
      `${EC.cols.completion} ${ratioText(i.completion)} · ${EC.cols.correct} ${ratioText(i.correct)}`, ' · ', h('strong', {}, E.quality(ratioText(i.q)), i.belowMin ? ` ${EC.belowMinMark}` : '')) : null);
}

function ecCard(c, r) {
  const res = c.ec;
  const course = r.overall && r.overall.letter ? r.overall : null;
  const final = course ? r.final : null;
  const hid = `sis-myec-${c.class.id}`;
  const earned = typeof res.ec === 'number' && !res.excluded && res.max > 0;
  const pct = earned ? Math.max(0, Math.min(100, (res.ec / res.max) * 100)) : 0; // layout only, never shown
  const cap = maxText(res.max);

  const how = h('details', { class: 'sis-myec__how', dataset: { testid: 'sis-ec-how' } },
    h('summary', {}, E.how),
    h('div', { class: 'sis-myec__howbody' },
      h('p', { class: 'cs-meta' }, ruleText(res)),
      res.parts && !res.excluded ? h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-parts' } }, EC.partsLine(res)) : null,
      !res.excluded && res.adjust ? h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-adjust-line' } }, EC.adjustLine(res.earnedDisplay, res.adjust, res.unroundedDisplay || res.display)) : null,
      !res.excluded && res.unroundedDisplay && res.unroundedDisplay !== res.display ? h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-step-line' } }, EC.stepLine(res.unroundedDisplay, res.display, maxText(res.step))) : null));

  return h('article', { class: 'cs-card sis-myec__card', 'aria-labelledby': hid, dataset: { testid: 'sis-myprof-ec', classId: c.class.id } },
    h('header', { class: 'sis-myec__head' },
      h('h3', { class: 'sis-myec__ectitle', id: hid }, `${EC.title}: ${c.class.name}`),
      c.class.period ? h('span', { class: 'cs-tag sis-myprof__period' }, STUDENT.period(c.class.period)) : null),
    h('div', { class: 'sis-myec__hero' },
      h('p', { class: 'sis-myec__value' }, h('span', { class: 'sis-myec__num cs-num', dataset: { testid: 'sis-ec-value' } }, res.display), ecBadge(res)),
      h('p', { class: 'sis-myec__sub', dataset: { testid: 'sis-ec-qualifying' } }, res.excluded ? E.excluded : E.turnedIn(res.qualifying, res.required))),
    course && final && !res.excluded
      ? h('p', { class: 'sis-myec__eq', dataset: { testid: 'sis-ec-final' } },
        h('span', { class: 'sis-myec__term' }, course.display), h('span', { class: 'sis-myec__op' }, ' + '),
        h('span', { class: 'sis-myec__term' }, `${res.display} extra credit`), h('span', { class: 'sis-myec__op' }, ' = '),
        h('span', { class: 'sis-myec__term sis-myec__term--sum' }, gradeEl(final, 'sm')))
      : null,
    earned ? h('div', { class: 'sis-myec__cap', dataset: { testid: 'sis-ec-cap' } },
      h('div', { class: 'sis-myec__track', role: 'meter', 'aria-label': E.capLabel(cap), 'aria-valuemin': '0', 'aria-valuemax': String(res.max), 'aria-valuenow': String(res.ec), 'aria-valuetext': E.capText(res.display, cap) },
        h('span', { class: 'sis-myec__fill', style: { width: `${pct}%` } })),
      h('p', { class: 'cs-meta sis-myec__captext' }, E.capText(res.display, cap))) : null,
    !res.excluded && !res.manual ? h('p', { class: 'cs-meta sis-myec__needed', dataset: { testid: 'sis-ec-needed' } }, EC.stillNeeded(res.stillNeeded)) : null,
    res.items && res.items.length
      ? h('ul', { class: 'sis-myec__list', 'aria-label': E.listTitle, dataset: { testid: 'sis-ec-items' } }, ...res.items.map(itemRow))
      : h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-none' } }, EC.none),
    how);
}

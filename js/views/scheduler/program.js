// Chem Scheduler tutor program pages (#76, #93): session notes dialog, My students, Resources, Analytics, Help, the onboarding
// checklist and the program fields of the Policies page. Every function takes `env` from admin.js:
//   { ctx, call(action, payload), say(msg), errText(res), data(), reload(), isOwner(), canWrite(), nameOf(email), avatar(email),
//     dialog({...}), field(label, control, hint), setPage(id), markDone(id) }
// Contract testids: csp-log-dialog, csp-att-<bookingId>, csp-students, csp-student, csp-resources, csp-resource, csp-analytics,
// csp-help, csp-onboarding, csp-onboarding-dismiss, csp-policy-program.

import { h, mount, icon } from '../../ui.js';
import { fmtWhen, fmtTime, minutesBetween } from '../../lib/cs-time.js';
import { ATTENDANCE, ATTENDANCE_LABEL, parseTopics, onboardingState, groupResources, barPercents, fmtChange } from '../../lib/cs-program.js';

const lc = (s) => String(s || '').toLowerCase();
const loading = (label) => h('p', { class: 'cs-meta', 'aria-busy': 'true' }, label);
const failure = (env, res, retry) => h('div', { class: 'cs-empty cs-panel' }, h('p', {}, env.errText(res)), h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: retry } }, 'Try again'));

/* ------------------------------------------------------------------ session notes */

/** The log dialog for one session: topics, attendance per student, a note for the teacher. s = { slot, students, log }. */
export function logSessionDialog(env, s, done) {
  const policyTopics = env.data()?.policies?.topics || [];
  const prefill = s.log ? s.log.topics : [...new Set(s.students.map((x) => x.topic).filter(Boolean))].join(', ');
  const topics = h('input', { class: 'cs-input', maxlength: 300, value: prefill, list: 'csp-topic-options', dataset: { testid: 'csp-log-topics' }, placeholder: 'Moles, limiting reagent' });
  const options = h('datalist', { id: 'csp-topic-options' }, ...policyTopics.map((t) => h('option', { value: t })));
  const note = h('textarea', { class: 'cs-textarea', maxlength: 1000, rows: 3, dataset: { testid: 'csp-log-note' } }, s.log ? s.log.teacher_note : '');
  const choice = {};
  s.students.forEach((st) => { choice[st.bookingId] = st.attendance || ''; });
  const rows = s.students.map((st) => {
    const name = `csp-att-${st.bookingId}`;
    const radios = ATTENDANCE.map(([v, label]) => h('label', { class: 'csp-radio' },
      h('input', { type: 'radio', name, value: v, checked: choice[st.bookingId] === v, dataset: { testid: `csp-att-${st.bookingId}-${v}` }, on: { change: () => { choice[st.bookingId] = v; } } }), h('span', {}, label)));
    return h('fieldset', { class: 'csp-att', dataset: { testid: `csp-att-${st.bookingId}` } },
      h('legend', {}, h('b', {}, st.name), st.topic ? h('span', { class: 'cs-meta' }, ` · ${st.topic}`) : null), h('div', { class: 'csp-att__opts' }, ...radios));
  });
  const all = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'csp-all-attended' }, on: { click: () => {
    s.students.forEach((st) => { choice[st.bookingId] = 'attended'; });
    d.dlg.querySelectorAll('input[type="radio"][value="attended"]').forEach((r) => { r.checked = true; });
  } } }, 'Mark everyone attended');
  const content = h('div', { class: 'csa-stack' },
    h('p', { class: 'cs-meta' }, `${fmtWhen(s.slot.start)} to ${fmtTime(s.slot.end)}${s.slot.location ? ` · ${s.slot.location}` : ''}`),
    env.field('Topics covered', topics, 'Separate topics with commas.'), options,
    s.students.length ? h('div', { class: 'csa-stack' }, h('div', { class: 'csa-row' }, h('span', { class: 'cs-label' }, 'Who came'), all), ...rows) : h('p', { class: 'cs-meta' }, 'No students are booked for this session.'),
    env.field('Note for the teacher (optional)', note, 'The teacher sees this. Students do not.'));
  const d = env.dialog({ title: 'Log this session', content, okLabel: 'Save log', testid: 'csp-log-dialog', wide: true, onOk: async (btn) => {
    const r = await env.call('csLogSession', { slotId: s.slot.id, topics: parseTopics(topics.value), teacherNote: note.value.trim(), attendance: choice });
    if (!r.ok) { env.say(r.error === 'too_early' ? 'You can log a session once it has started.' : env.errText(r)); return false; }
    env.say('Session logged');
    env.markDone('notes');
    await done?.();
    return true;
  } });
  return d;
}

/* ------------------------------------------------------------------ my students */

export function studentsPage(env) {
  const host = h('div', { class: 'csa-stack csa-pagepad', dataset: { testid: 'csp-students' } }, loading('Loading students'));
  let query = '';
  let list = [];
  const draw = () => {
    const q = lc(query);
    const shown = list.filter((s) => !q || lc(s.name).includes(q) || lc(s.email).includes(q) || s.sessions.some((x) => lc(x.topic).includes(q) || lc(x.logTopics).includes(q)));
    const search = h('input', { class: 'cs-input', type: 'search', placeholder: 'Search students or topics', 'aria-label': 'Search students', value: query, dataset: { testid: 'csp-student-search' },
      on: { input: (e) => { query = e.target.value; draw(); host.querySelector('input[type="search"]')?.focus(); } } });
    mount(host,
      h('div', { class: 'csa-row' }, h('h2', { class: 'cs-dialog__title' }, env.isOwner() ? 'Students' : 'My students'), search),
      h('p', { class: 'cs-hint' }, env.isOwner() ? 'Every student who has booked tutoring, with their sessions and the notes tutors left.' : 'Students who booked your sessions, with their past sessions and notes. Students who came back are listed first.'),
      shown.length ? h('div', { class: 'csp-list' }, ...shown.map(card)) : h('div', { class: 'cs-empty cs-panel' }, h('p', {}, list.length ? 'No one matches that search.' : 'No students yet. They show up here after they book one of your sessions.')));
  };
  const card = (s) => h('details', { class: 'cs-card csp-student', dataset: { testid: 'csp-student' } },
    h('summary', {}, h('span', { class: 'csp-student__name' }, s.name), s.repeat ? h('span', { class: 'cs-tag cs-tag--booked' }, 'Repeat student') : null,
      h('span', { class: 'cs-meta' }, `${s.total} session${s.total === 1 ? '' : 's'} · ${s.attended} attended${s.noShows ? ` · ${s.noShows} no-show${s.noShows === 1 ? '' : 's'}` : ''} · last ${fmtWhen(s.last)}`)),
    h('ul', { class: 'csp-history' }, ...s.sessions.map((x) => h('li', {},
      h('div', {}, h('b', {}, fmtWhen(x.start)), ` · ${minutesBetween(x.start, x.end)} min`, x.location ? ` · ${x.location}` : '',
        ' ', h('span', { class: ['cs-tag', x.attendance === 'no_show' ? 'cs-tag--cancelled' : x.attendance ? 'cs-tag--booked' : ''] }, ATTENDANCE_LABEL[x.attendance || ''])),
      h('div', { class: 'cs-meta' }, [x.topic ? `Topic: ${x.topic}` : '', x.logTopics ? `Covered: ${x.logTopics}` : '', x.tutors.length ? `With ${x.tutors.join(', ')}` : ''].filter(Boolean).join(' · ')),
      x.teacherNote ? h('p', { class: 'csp-note' }, h('b', {}, 'Note: '), x.teacherNote) : null,
      x.feedback ? h('div', { class: 'cs-meta' }, `Student said it was ${x.feedback === 'yes' ? '' : 'not '}helpful.`) : null))));
  async function load() {
    const r = await env.call('csMyStudents');
    if (!r.ok) { mount(host, failure(env, r, load)); return; }
    list = r.data.students || [];
    draw();
  }
  load();
  return host;
}

/* ------------------------------------------------------------------ resources */

const KIND = { link: 'Link', note: 'Note', practice: 'Practice set' };
export function resourcesPage(env, { topic = '', embedded = false } = {}) {
  const host = h('div', { class: embedded ? 'csa-stack' : 'csa-stack csa-pagepad', dataset: { testid: 'csp-resources' } }, loading('Loading resources'));
  let items = [];
  async function load() {
    const r = await env.call('csListResources');
    if (!r.ok) { mount(host, failure(env, r, load)); return; }
    items = r.data.resources || [];
    draw();
  }
  function editor(res) {
    const policyTopics = env.data()?.policies?.topics || [];
    const f = {
      title: h('input', { class: 'cs-input', maxlength: 120, value: res?.title || '', dataset: { testid: 'csp-res-title' } }),
      topic: h('input', { class: 'cs-input', maxlength: 60, value: res?.topic || topic || '', list: 'csp-res-topics', dataset: { testid: 'csp-res-topic' } }),
      kind: h('select', { class: 'cs-select' }, ...Object.entries(KIND).map(([k, l]) => h('option', { value: k, selected: (res?.kind || 'link') === k }, l))),
      url: h('input', { class: 'cs-input', type: 'url', maxlength: 500, placeholder: 'https://', value: res?.url || '', dataset: { testid: 'csp-res-url' } }),
      note: h('textarea', { class: 'cs-textarea', rows: 3, maxlength: 1000, dataset: { testid: 'csp-res-note' } }, res?.note || ''),
    };
    const err = h('p', { class: 'cs-error', role: 'alert' });
    env.dialog({ title: res ? 'Edit resource' : 'Add a resource', okLabel: 'Save', testid: 'csp-res-dialog',
      content: h('div', { class: 'csa-stack' }, env.field('Title', f.title), env.field('Topic', f.topic, 'Match a topic from Policies so tutors find it with the session.'),
        h('datalist', { id: 'csp-res-topics' }, ...policyTopics.map((t) => h('option', { value: t }))),
        h('div', { class: 'csa-grid' }, env.field('Type', f.kind), env.field('Link (https)', f.url, 'Needed for a link. Optional for a note or practice set.')), env.field('Note', f.note), err),
      onOk: async () => {
        const r = await env.call('csSaveResource', { resource: { id: res?.id, title: f.title.value, topic: f.topic.value, kind: f.kind.value, url: f.url.value.trim(), note: f.note.value } });
        if (!r.ok) { err.textContent = r.error === 'missing_title' ? 'Give it a title.' : r.error === 'invalid_url' ? 'Add a link that starts with https://.' : env.errText(r); return false; }
        env.say('Resource saved'); await load(); return true;
      } });
  }
  function removeDialog(r) {
    env.dialog({ title: `Delete ${r.title}?`, okLabel: 'Delete', danger: true, content: h('p', {}, 'Tutors will no longer see it.'), onOk: async () => {
      const x = await env.call('csDeleteResource', { id: r.id });
      if (!x.ok) { env.say(env.errText(x)); return false; }
      env.say('Resource deleted'); await load(); return true;
    } });
  }
  function row(r) {
    const title = r.url ? h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, r.title) : h('b', {}, r.title);
    const acts = env.isOwner() ? h('div', { class: 'csa-row' },
      h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', 'aria-label': `Edit ${r.title}`, on: { click: () => editor(r) } }, 'Edit'),
      h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', 'aria-label': `Delete ${r.title}`, on: { click: () => removeDialog(r) } }, 'Delete')) : null;
    return h('li', { dataset: { testid: 'csp-resource' } },
      h('div', {}, title, ' ', h('span', { class: 'cs-tag' }, KIND[r.kind] || 'Link'), r.note ? h('p', { class: 'cs-meta' }, r.note) : null), acts);
  }
  function draw() {
    const groups = groupResources(items, topic);
    const add = env.isOwner() ? h('button', { type: 'button', class: 'cs-btn cs-btn--primary cs-btn--sm', dataset: { testid: 'csp-res-add' }, on: { click: () => editor(null) } }, icon('plus', { size: 16 }), 'Add resource') : null;
    const lead = embedded ? null : h('p', { class: 'cs-hint' }, env.isOwner() ? 'Links, notes and practice sets for each topic. Tutors can read them from their workspace.' : 'Links, notes and practice sets your teacher collected for each topic.');
    const empty = h('div', { class: 'cs-empty cs-panel' }, h('p', {}, 'No resources yet.'), env.isOwner() ? h('p', { class: 'cs-meta' }, 'Add links to videos, notes or practice sets for the topics students ask about.') : null);
    const body = groups.length ? h('div', { class: 'csp-list' }, ...groups.map((g) => h('section', { class: 'cs-card', 'aria-label': g.topic },
      h('h3', { class: 'cs-label' }, g.topic), h('ul', { class: 'csp-resources' }, ...g.items.map(row))))) : empty;
    mount(host, h('div', { class: 'csa-row' }, h('h2', { class: 'cs-dialog__title' }, 'Resource library'), add), lead, body);
  }
  load();
  return host;
}

/* ------------------------------------------------------------------ analytics */

export function analyticsPage(env) {
  const host = h('div', { class: 'csa-stack csa-pagepad', dataset: { testid: 'csp-analytics' } }, loading('Loading analytics'));
  async function load() {
    const r = await env.call('csAnalytics');
    if (!r.ok) { mount(host, failure(env, r, load)); return; }
    const a = r.data;
    const bookings = (env.data()?.bookings || []).filter((b) => b.status === 'booked');
    const yes = bookings.filter((b) => b.feedback === 'yes').length, no = bookings.filter((b) => b.feedback === 'no').length;
    const pcts = barPercents(a.weeks || []);
    const tpcts = barPercents(a.topics || [], 'count');
    const stat = (label, value, hint) => h('div', { class: 'cs-card csp-stat' }, h('span', { class: 'cs-meta' }, label), h('strong', { class: 'csp-stat__v cs-num' }, value), hint ? h('span', { class: 'cs-hint' }, hint) : null);
    const sc = a.scoreChange || { attended: {}, notAttended: {} };
    mount(host,
      h('h2', { class: 'cs-dialog__title' }, 'Tutoring analytics'),
      h('div', { class: 'csa-grid' },
        stat('No-show rate', a.noShowRate === null || a.noShowRate === undefined ? 'No data yet' : `${a.noShowRate}%`, `${a.noShows || 0} no-show${a.noShows === 1 ? '' : 's'} of ${a.logged || 0} logged`),
        stat('Sessions attended', String(a.attended || 0), 'Counts attended and late'),
        stat('Found it helpful', yes + no ? `${Math.round((yes / (yes + no)) * 100)}%` : 'No data yet', `${yes + no} answer${yes + no === 1 ? '' : 's'}`)),
      h('section', { class: 'cs-card', 'aria-label': 'Sessions per week' }, h('h3', { class: 'cs-label' }, 'Sessions per week'),
        (a.weeks || []).length ? h('ul', { class: 'csp-bars' }, ...a.weeks.map((w, i) => h('li', {}, h('span', { class: 'csp-bars__label' }, `Week of ${w.week.slice(5)}`),
          h('span', { class: 'csp-bars__bar', 'aria-hidden': 'true' }, h('span', { style: `width: ${pcts[i]}%` })), h('b', { class: 'cs-num' }, String(w.sessions))))) : h('p', { class: 'cs-meta' }, 'No past sessions yet.')),
      h('section', { class: 'cs-card', 'aria-label': 'Top topics' }, h('h3', { class: 'cs-label' }, 'Top topics'),
        (a.topics || []).length ? h('ul', { class: 'csp-bars' }, ...a.topics.map((t, i) => h('li', {}, h('span', { class: 'csp-bars__label' }, t.topic),
          h('span', { class: 'csp-bars__bar', 'aria-hidden': 'true' }, h('span', { style: `width: ${tpcts[i]}%` })), h('b', { class: 'cs-num' }, String(t.count))))) : h('p', { class: 'cs-meta' }, 'Topics show up once students pick one when booking.')),
      h('section', { class: 'cs-card', 'aria-label': 'Score change' }, h('h3', { class: 'cs-label' }, 'Test score change around the first session'),
        h('div', { class: 'csa-grid' }, stat('Students who attended', fmtChange(sc.attended.avgChange), `${sc.attended.n || 0} student${sc.attended.n === 1 ? '' : 's'}`),
          stat('Classmates who did not', fmtChange(sc.notAttended.avgChange), `${sc.notAttended.n || 0} student${sc.notAttended.n === 1 ? '' : 's'}`)),
        h('p', { class: 'csp-caution', role: 'note' }, icon('info', { size: 16 }), ` Correlation, not cause. ${a.note || ''} It compares the average of up to three tests before and after the first session, within the same class.`)));
  }
  load();
  return host;
}

/* ------------------------------------------------------------------ help */

const HELP = {
  tutor: [
    ['Add sessions', 'Press Create on the calendar. Choose Repeat weekly to add a session on several weekdays until a date. Holidays and your days off are skipped for you.'],
    ['Edit or delete a repeating session', 'Open a session and choose Edit or Delete. For a repeating session you can change just this one or this and all later sessions. Sessions that already have students keep their time.'],
    ['Before a session', 'Open Workspace to see who is coming, the topic they picked and the note they wrote. If your teacher turned on score sharing you also see recent scores and missed questions on that topic.'],
    ['During a session', 'The workspace has a whiteboard, a quick practice link for the topic, a calculator and a periodic table. The whiteboard is one canvas on one screen. It is not shared.'],
    ['After a session', 'Press Log session. Mark each student as attended, late or no-show and add a short note for the teacher. This counts toward your volunteer hours.'],
    ['Volunteer hours', 'Hours shows sessions where at least one student came. Export a CSV or print a certificate for the month or the semester.'],
    ['What tutors cannot do', 'You cannot see other tutors\' students, change policies, or edit the resource library. Ask the owner.'],
  ],
  owner: [
    ['Policies for the program', 'Under Policies you set the no-show limit, whether tutors see scores, the topic list, the semester start and reminders.'],
    ['Repeating sessions and waitlists', 'Tutors can repeat sessions weekly. When a session is full students can join a waitlist and the first one is booked automatically when someone cancels.'],
    ['Reminders', 'Students get an email a day before and an hour before, with a one-click cancel link until the session starts. Tutors are pinged in Discord an hour before when a webhook is set. Reminders stop when the daily email quota is low.'],
    ['Resources and analytics', 'Add links and notes per topic under Resources. Analytics shows sessions per week, no-shows, top topics and a test score comparison. The comparison is a correlation, not proof.'],
    ['Backend', 'This needs the latest Code.gs. Run setup() again once so the new sheets and the hourly reminder trigger exist.'],
  ],
  viewer: [
    ['What you can see', 'You can read the calendar, bookings and the resource library. Ask an owner for a tutor role if you need to add sessions.'],
  ],
};
export function helpPage(env) {
  const role = env.data()?.me?.role || 'viewer';
  const sections = role === 'owner' ? [...HELP.tutor, ...HELP.owner] : role === 'tutor' ? HELP.tutor : HELP.viewer;
  env.markDone('help');
  return h('div', { class: 'csa-stack csa-pagepad', dataset: { testid: 'csp-help' } },
    h('h2', { class: 'cs-dialog__title' }, role === 'owner' ? 'Owner and tutor help' : role === 'tutor' ? 'Tutor help' : 'Help'),
    ...sections.map(([t, body]) => h('section', { class: 'cs-card' }, h('h3', { class: 'cs-label' }, t), h('p', {}, body))));
}

/* ------------------------------------------------------------------ onboarding checklist */

/** The getting-started card for tutors. Returns null when it should not show. */
export function onboardingCard(env) {
  const d = env.data();
  if (!d || !d.profile || d.me.role === 'viewer') return null;
  const st = onboardingState(d.profile);
  if (st.dismissed || st.doneCount === st.total) return null;
  return h('section', { class: 'cs-card csp-onboard', 'aria-label': 'Getting started', dataset: { testid: 'csp-onboarding' } },
    h('div', { class: 'csa-row' }, h('div', {}, h('h2', { class: 'cs-dialog__title' }, 'Getting started'), h('p', { class: 'cs-meta' }, `${st.doneCount} of ${st.total} done`)),
      h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'csp-onboarding-dismiss' }, on: { click: () => env.dismissOnboarding() } }, 'Hide checklist')),
    h('ul', { class: 'csp-steps' }, ...st.items.map((i) => h('li', { class: i.done ? 'is-done' : '' },
      h('span', { class: 'csp-steps__mark', 'aria-hidden': 'true' }, i.done ? icon('check', { size: 14 }) : null),
      h('button', { type: 'button', class: 'csp-steps__go', on: { click: () => env.setPage(i.page) } }, h('span', {}, i.label, h('span', { class: 'sr-only' }, i.done ? ' (done)' : ' (not done)')), h('small', {}, i.hint))))));
}

/* ------------------------------------------------------------------ policies: program fields (owner) */

/** Fieldset for the Policies page. -> { el, values(), dirty(), problems() } */
export function policyProgramFields(env, p, onChange) {
  const no = h('input', { class: 'cs-input', type: 'number', min: 0, max: 20, value: p.no_show_limit ?? 3, name: 'no_show_limit', dataset: { testid: 'csp-noshow-limit' } });
  const sem = h('input', { class: 'cs-input', type: 'date', value: p.semester_start || '', name: 'semester_start', dataset: { testid: 'csp-semester-start' } });
  const share = h('input', { type: 'checkbox', checked: p.share_scores_with_tutors === true, name: 'share_scores_with_tutors', dataset: { testid: 'csp-share-scores' } });
  const rem = h('input', { type: 'checkbox', checked: p.session_reminders !== false, name: 'session_reminders', dataset: { testid: 'csp-session-reminders' } });
  const topics = h('textarea', { class: 'cs-textarea', rows: 5, maxlength: 2400, name: 'topics', value: (p.topics || []).join('\n'), 'aria-label': 'Topics', dataset: { testid: 'csp-topics' } });
  topics.value = (p.topics || []).join('\n');
  const values = () => ({ no_show_limit: Math.max(0, Math.min(20, Math.floor(Number(no.value) || 0))), semester_start: sem.value || '', share_scores_with_tutors: share.checked,
    session_reminders: rem.checked, topics: parseTopics(topics.value) });
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const el = h('fieldset', { class: 'csa-fs', dataset: { testid: 'csp-policy-program' }, on: { input: onChange, change: onChange } }, h('legend', {}, 'Tutoring program'),
    h('div', { class: 'csa-grid' },
      env.field('No-show limit per semester', no, 'Students at the limit cannot book or join a waitlist. 0 turns the limit off.'),
      env.field('Semester start (optional)', sem, 'No-shows before this date do not count. Blank uses August 1 or January 1.')),
    h('label', { class: 'csa-check' }, share, h('span', {}, 'Let tutors see recent scores and missed questions on the topic a student picked')),
    h('p', { class: 'cs-hint' }, 'Off by default. When off, tutors see only the topic and the note the student wrote.'),
    h('label', { class: 'csa-check' }, rem, h('span', {}, 'Email students a day before and an hour before their session')),
    env.field('Topics students can pick', topics, 'One per line. Use the same names as your skill tags so quick practice and prep cards find them.'));
  return { el, values,
    dirty: () => { const v = values(); return v.no_show_limit !== Number(p.no_show_limit ?? 3) || v.semester_start !== (p.semester_start || '') || v.share_scores_with_tutors !== (p.share_scores_with_tutors === true)
      || v.session_reminders !== (p.session_reminders !== false) || !same(v.topics, p.topics || []); },
    problems: () => (Number(no.value) < 0 || Number(no.value) > 20 ? ['The no-show limit is 0 to 20.'] : []) };
}

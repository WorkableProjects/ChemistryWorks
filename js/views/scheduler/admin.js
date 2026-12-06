// Chem Scheduler admin (tutors, owner, viewer). Mounted in the ChemistryWorks admin panel (sidebar group "Chem Scheduler")
// and as the standalone `csadmin` view for tutors who are not ChemistryWorks admins.
// Tabs: Bookings, My slots, Calendar, and for the owner Assignments, People, Policies. Viewers get read-only lists.
// Contract testids: csa-root, csa-tab-<id>, csa-bookings, csa-slot-form, csa-slots, csa-event-form, csa-events, csa-assign, csa-people, csa-policies.

import { h, mount, icon } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { csStudentCall } from '../../lib/api.js';
import { fmtTime, fmtWhen, fmtDay, minutesBetween, windowDays, hourRange, placement, offOn, localDate } from '../../lib/cs-time.js';

const ERR = {
  forbidden: 'You do not have permission to do that.', not_scheduler: 'This account is not on the Chem Scheduler list. Ask the owner to add you.',
  slot_booked: 'That slot is booked. Move or cancel the booking first.', slot_taken: 'That slot is no longer open.', invalid_time: 'Check the date, time and length.',
  invalid_tutor: 'Pick a tutor from the People list.', last_owner: 'Keep at least one owner.', cannot_remove_self: 'You cannot remove yourself.',
  invalid_discord_id: 'A Discord user ID is a long number.', invalid_email: 'Enter a valid email.', missing_title: 'Give it a name.', invalid_date: 'Check the dates.',
  no_backend_url: 'The scheduler is not connected yet.',
};
const errText = (r) => ERR[r.error] || 'Something went wrong. Try again.';
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const localIso = (date, time) => { const [y, m, d] = date.split('-').map(Number); const [hh, mm] = time.split(':').map(Number); return new Date(y, m - 1, d, hh, mm).toISOString(); };

export const styles = ['scheduler'];

/** Mount the scheduler admin into `host`. `standalone` adds the page shell (lockup + sign-out link). */
export function renderSchedulerAdmin(host, ctx, { standalone = false } = {}) {
  ensureCss('scheduler');
  let data = null;
  let tab = 'bookings';
  let weekOffset = 0; // Calendar tab: weeks after the current booking window
  let alive = true;
  const call = (action, payload) => csStudentCall(action, payload, { gasUrl: ctx.config.GAS_WEB_APP_URL });
  const body = h('div', { class: 'csa-body' });
  const tabsEl = h('div', { class: 'cs-tabs csa-tabs', role: 'tablist', 'aria-label': 'Chem Scheduler admin' });
  const status = h('p', { class: 'cs-meta', role: 'status', 'aria-live': 'polite' });
  const toasts = h('div', { class: 'cs-toasts', role: 'status', 'aria-live': 'polite' });
  const say = (msg) => { const t = h('div', { class: 'cs-toast' }, msg); toasts.append(t); setTimeout(() => t.remove(), 3500); };

  mount(host, h('section', { class: ['cs', 'csa', standalone ? 'cs-page' : ''], dataset: { testid: 'csa-root' } },
    h('div', { class: standalone ? 'cs-page__inner' : 'csa-inner' },
      standalone ? h('div', { class: 'cs-page__top' },
        h('div', {}, h('img', { class: 'cs-page__lockup cs-lockup-light', src: 'assets/brand/cs/cs-lockup.svg', alt: 'Chem Scheduler', width: 180, height: 32 }),
          h('img', { class: 'cs-page__lockup cs-lockup-dark', src: 'assets/brand/cs/cs-lockup-dark.svg', alt: '', width: 180, height: 32 })),
        h('a', { href: './', class: 'cs-btn cs-btn--ghost cs-btn--sm', on: { click: (e) => { e.preventDefault(); ctx.navigate('landing'); } } }, icon('home', { size: 16 }), 'ChemWorks')) : null,
      h('div', { class: 'cs-page__head' }, h('div', {}, h('h1', { 'data-view-title': '' }, 'Chem Scheduler'), status), tabsEl),
      body),
    toasts));

  const role = () => data?.me?.role || 'viewer';
  const canWrite = () => role() !== 'viewer';
  const isOwner = () => role() === 'owner';
  const people = () => (data?.people || []);
  const nameOf = (email) => { const p = people().find((x) => String(x.email).toLowerCase() === String(email).toLowerCase()); return (p && p.name) || String(email || '').split('@')[0]; };
  const tutors = () => people().filter((p) => p.role !== 'viewer');

  function tabsFor() {
    const list = [['bookings', 'Bookings'], ['slots', isOwner() ? 'Slots' : 'My slots'], ['calendar', 'Calendar']];
    if (isOwner()) list.push(['assignments', 'Assignments'], ['people', 'People'], ['policies', 'Policies']);
    if (canWrite()) list.push(['feed', 'Feed link']);
    return list;
  }
  function paintTabs() {
    mount(tabsEl, ...tabsFor().map(([id, label]) => h('button', { type: 'button', class: 'cs-tab', role: 'tab', 'aria-selected': String(tab === id), dataset: { testid: `csa-tab-${id}` },
      on: { click: () => { tab = id; paint(); } } }, label)));
  }
  function paint() {
    if (!data) return;
    paintTabs();
    status.textContent = `Signed in as ${data.me.email} · ${data.me.role}`;
    const views = { bookings, slots, calendar, assignments, people: peopleView, policies, feed };
    mount(body, (views[tab] || bookings)());
  }
  async function load() {
    mount(body, h('div', { class: 'cs-empty', 'aria-busy': 'true' }, 'Loading…'));
    const r = await call('csListAll');
    if (!alive) return;
    if (!r.ok) { mount(body, h('div', { class: 'cs-empty' }, h('p', {}, errText(r)), h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: load } }, 'Try again'))); return; }
    data = r.data;
    paint();
  }
  async function act(btn, action, payload, okMsg) {
    if (btn) { btn.setAttribute('aria-busy', 'true'); btn.disabled = true; }
    const r = await call(action, payload);
    if (btn) { btn.removeAttribute('aria-busy'); btn.disabled = false; }
    if (!r.ok) { say(errText(r)); return null; }
    if (okMsg) say(okMsg);
    await load();
    return r;
  }

  // A small native-dialog helper: fields built by `build()`, `onOk(close)` runs on the primary button.
  function dialog({ title, content, okLabel, danger = false, onOk }) {
    const ok = h('button', { type: 'submit', class: ['cs-btn', danger ? 'cs-btn--danger' : 'cs-btn--primary'] }, okLabel);
    const dlg = h('dialog', { class: 'cs cs-dialog', 'aria-label': title },
      h('form', { method: 'dialog', on: { submit: async (e) => { e.preventDefault(); ok.setAttribute('aria-busy', 'true'); const done = await onOk(); ok.removeAttribute('aria-busy'); if (done !== false) dlg.close(); } } },
        h('div', { class: 'cs-dialog__body' }, h('h2', { class: 'cs-dialog__title' }, title), content),
        h('div', { class: 'cs-dialog__foot' }, h('button', { type: 'button', class: 'cs-btn cs-btn--ghost', on: { click: () => dlg.close() } }, 'Back'), ok)));
    dlg.addEventListener('close', () => dlg.remove());
    host.querySelector('.csa').append(dlg);
    dlg.showModal();
    return dlg;
  }
  const field = (label, control, hint) => h('label', { class: 'cs-field' }, h('span', { class: 'cs-label' }, label), control, hint ? h('span', { class: 'cs-hint' }, hint) : null);
  const tagFor = (st) => h('span', { class: ['cs-tag', `cs-tag--${st === 'cancelled' ? 'cancelled' : st === 'booked' ? 'booked' : 'open'}`] }, st[0].toUpperCase() + st.slice(1));
  const table = (testid, heads, rows, empty) => (rows.length
    ? h('div', { class: 'cs-panel csa-tablewrap' }, h('table', { class: 'cs-table', dataset: { testid } },
      h('thead', {}, h('tr', {}, ...heads.map((x) => h('th', { scope: 'col' }, x || h('span', { class: 'sr-only' }, 'Actions'))))), h('tbody', {}, ...rows)))
    : h('div', { class: 'cs-empty cs-panel', dataset: { testid } }, empty));

  // ----- Bookings -----
  function bookings() {
    const now = Date.now();
    const list = data.bookings.filter((b) => b.start && new Date(b.end) > now - 7 * 86400000).sort((a, b) => (a.start < b.start ? -1 : 1));
    const cls = Object.fromEntries((data.classes || []).map((c) => [c.id, c.name]));
    return table('csa-bookings', ['When', 'Student', 'Class', 'Tutor', 'Where', 'Status', ''], list.map((b) => h('tr', {},
      h('td', {}, h('span', { class: 'cs-time' }, fmtWhen(b.start)), h('div', { class: 'cs-meta' }, `${minutesBetween(b.start, b.end)} min`)),
      h('td', {}, b.student_name || b.student_email, b.note ? h('div', { class: 'cs-meta' }, b.note) : null),
      h('td', {}, cls[b.class_id] || '—', b.test_id ? h('div', { class: 'cs-meta' }, `After ${b.test_id}`) : null),
      h('td', {}, nameOf(b.tutor_email)),
      h('td', {}, b.location || '—'),
      h('td', {}, tagFor(b.status), b.flagged ? h('span', { class: 'cs-tag cs-tag--holiday' }, 'On a day off') : null),
      h('td', { class: 'csa-actions' },
        h('a', { class: 'cs-btn cs-btn--ghost cs-btn--sm', href: mailto(b) }, 'Email student'),
        canWrite() && b.status === 'booked' ? h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', on: { click: () => moveDialog(b) } }, 'Move') : null,
        canWrite() && b.status === 'booked' ? h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', on: { click: () => cancelDialog(b) } }, 'Cancel') : null))),
    'No bookings yet.');
  }
  function mailto(b) {
    const subject = `Chem Scheduler: tutoring on ${fmtWhen(b.start)}`;
    const text = `Hi ${b.student_name || ''},\n\nYour tutoring session is on ${fmtWhen(b.start)} (${minutesBetween(b.start, b.end)} minutes) at ${b.location || 'the usual room'}.\n\nSee you there,\n${data.me.email}`;
    return `mailto:${encodeURIComponent(b.student_email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  }
  function cancelDialog(b) {
    const reason = h('input', { class: 'cs-input', maxlength: 300 });
    dialog({ title: `Cancel ${fmtWhen(b.start)}?`, okLabel: 'Cancel booking', danger: true,
      content: h('div', { class: 'csa-stack' }, h('p', {}, `${b.student_name || b.student_email} will see it as cancelled. Email them so they know.`), field('Reason (optional)', reason)),
      onOk: async () => !!(await act(null, 'csCancelBooking', { bookingId: b.id, reason: reason.value }, 'Booking cancelled')) });
  }
  function moveDialog(b) {
    const open = data.slots.filter((s) => s.status === 'open' && !s.blocked && new Date(s.start) > Date.now()).sort((x, y) => (x.start < y.start ? -1 : 1));
    if (!open.length) { say('There are no open slots to move to.'); return; }
    const sel = h('select', { class: 'cs-select' }, ...open.map((s) => h('option', { value: s.id }, `${fmtWhen(s.start)} · ${nameOf(s.tutor_email)} · ${s.location}`)));
    dialog({ title: 'Move booking', okLabel: 'Move', content: field('New time', sel),
      onOk: async () => !!(await act(null, 'csMoveBooking', { bookingId: b.id, slotId: sel.value }, 'Booking moved')) });
  }

  // ----- Slots -----
  function slots() {
    const mine = data.slots.filter((s) => isOwner() || String(s.tutor_email).toLowerCase() === data.me.email).filter((s) => new Date(s.end) > Date.now())
      .sort((a, b) => (a.start < b.start ? -1 : 1));
    return h('div', { class: 'csa-stack' }, canWrite() ? slotForm() : null,
      table('csa-slots', ['When', 'Length', 'Where', ...(isOwner() ? ['Tutor'] : []), 'Status', ''], mine.map((s) => h('tr', {},
        h('td', {}, h('span', { class: 'cs-time' }, fmtWhen(s.start))),
        h('td', { class: 'num' }, `${minutesBetween(s.start, s.end)} min`),
        h('td', {}, s.location || '—'),
        isOwner() ? h('td', {}, nameOf(s.tutor_email)) : null,
        h('td', {}, tagFor(s.status), s.blocked ? h('span', { class: 'cs-tag cs-tag--holiday' }, 'Day off') : null),
        h('td', { class: 'csa-actions' }, canWrite() ? [
          h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', disabled: s.status === 'booked', on: { click: () => editSlot(s) } }, 'Edit'),
          h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', disabled: s.status === 'booked', on: { click: (e) => act(e.currentTarget, 'csDeleteSlot', { id: s.id }, 'Slot deleted') } }, 'Delete')] : null))),
      'No upcoming slots. Add your times above.'));
  }
  function slotForm() {
    const dates = new Set();
    const dateIn = h('input', { class: 'cs-input', type: 'date', min: ymd(new Date()) });
    const chips = h('div', { class: 'cs-agenda__times' });
    const drawChips = () => mount(chips, ...[...dates].sort().map((d) => h('button', { type: 'button', class: 'cs-chip', 'aria-label': `Remove ${fmtDay(d)}`,
      on: { click: () => { dates.delete(d); drawChips(); } } }, fmtDay(d), ' ×')));
    const addDate = () => { if (dateIn.value) { dates.add(dateIn.value); dateIn.value = ''; drawChips(); } };
    const time = h('input', { class: 'cs-input', type: 'time', value: '15:30', required: true });
    const len = h('select', { class: 'cs-select' }, ...[30, 45, 60, 90].map((m) => h('option', { value: m, selected: m === 30 }, `${m} minutes`)));
    const loc = h('input', { class: 'cs-input', maxlength: 120, placeholder: 'Room 12' });
    const tutorSel = isOwner() ? h('select', { class: 'cs-select' }, ...tutors().map((p) => h('option', { value: p.email, selected: p.email === data.me.email }, p.name || p.email))) : null;
    const err = h('p', { class: 'cs-error', role: 'alert' });
    const save = h('button', { type: 'submit', class: 'cs-btn cs-btn--primary' }, 'Add slots');
    return h('form', { class: 'cs-card csa-form', dataset: { testid: 'csa-slot-form' }, on: { submit: async (e) => {
      e.preventDefault(); addDate();
      if (!dates.size) { err.textContent = 'Pick at least one date.'; return; }
      err.textContent = '';
      const list = [...dates].map((d) => { const start = localIso(d, time.value); return { start, end: new Date(new Date(start).getTime() + Number(len.value) * 60000).toISOString(), location: loc.value, tutor_email: tutorSel?.value }; });
      const r = await act(save, 'csSaveSlots', { slots: list }, `${list.length} slot${list.length === 1 ? '' : 's'} added`);
      if (r) { dates.clear(); drawChips(); }
    } } },
    h('h2', { class: 'cs-dialog__title' }, 'Add slots'),
    h('div', { class: 'csa-grid' },
      field('Dates', h('div', { class: 'csa-row' }, dateIn, h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: addDate } }, 'Add date')), 'Add each day you can tutor.'),
      field('Start time', time), field('Length', len), field('Location', loc), tutorSel ? field('Tutor', tutorSel) : null),
    chips, err, h('div', {}, save));
  }
  function editSlot(s) {
    const st = new Date(s.start);
    const date = h('input', { class: 'cs-input', type: 'date', value: ymd(st) });
    const time = h('input', { class: 'cs-input', type: 'time', value: hm(st) });
    const len = h('input', { class: 'cs-input', type: 'number', min: 10, max: 240, step: 5, value: minutesBetween(s.start, s.end) });
    const loc = h('input', { class: 'cs-input', maxlength: 120, value: s.location });
    dialog({ title: 'Edit slot', okLabel: 'Save', content: h('div', { class: 'csa-stack' }, field('Date', date), field('Start time', time), field('Length (minutes)', len), field('Location', loc)),
      onOk: async () => { const start = localIso(date.value, time.value);
        return !!(await act(null, 'csSaveSlots', { slots: [{ id: s.id, start, end: new Date(new Date(start).getTime() + Number(len.value) * 60000).toISOString(), location: loc.value, tutor_email: s.tutor_email }] }, 'Slot saved')); } });
  }

  // ----- Calendar (holidays, days off, events) -----
  function calendar() {
    const list = [...data.events].sort((a, b) => (a.start_date < b.start_date ? -1 : 1)).filter((e) => (e.end_date || e.start_date) >= ymd(new Date()));
    const typeName = { holiday: 'Holiday', dayoff: 'Day off', event: 'Event' };
    return h('div', { class: 'csa-stack' }, weekGrid(), canWrite() ? eventForm() : null,
      table('csa-events', ['Dates', 'Name', 'Type', 'Who', ''], list.map((e) => h('tr', {},
        h('td', {}, h('span', { class: 'cs-time' }, e.end_date && e.end_date !== e.start_date ? `${fmtDay(e.start_date)} – ${fmtDay(e.end_date)}` : fmtDay(e.start_date))),
        h('td', {}, e.title, e.note ? h('div', { class: 'cs-meta' }, e.note) : null),
        h('td', {}, h('span', { class: ['cs-tag', e.type === 'event' ? '' : 'cs-tag--holiday'] }, typeName[e.type] || e.type)),
        h('td', {}, e.tutor_email ? nameOf(e.tutor_email) : 'Everyone'),
        h('td', { class: 'csa-actions' }, canWrite() && (isOwner() || String(e.tutor_email).toLowerCase() === data.me.email)
          ? h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', on: { click: (ev) => act(ev.currentTarget, 'csDeleteEvent', { id: e.id }, 'Removed') } }, 'Delete') : null))),
      'No upcoming holidays or days off.'));
  }
  // Week grid with tutor names (the student grid, plus who and what). Holidays apply to everyone; a day off greys one tutor's slots.
  function weekGrid() {
    const base = data.window.from || localDate(new Date());
    const [y, m, d] = base.split('-').map(Number);
    const days = windowDays(localDate(new Date(y, m - 1, d + weekOffset * 7)));
    const inWeek = data.slots.filter((x) => x.status !== 'cancelled' && days.includes(localDate(x.start)));
    const { first, last } = hourRange(inWeek);
    const today = localDate(new Date());
    const holidays = data.events.filter((e) => !e.tutor_email);
    const byId = Object.fromEntries(data.bookings.filter((b) => b.status === 'booked').map((b) => [b.slot_id, b]));
    const nav = (delta, label) => h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', on: { click: () => { weekOffset += delta; paint(); } } }, label);
    return h('div', { class: 'csa-stack', dataset: { testid: 'csa-week' } },
      h('div', { class: 'cs-page__head' }, h('h2', { class: 'cs-dialog__title' }, `Week of ${fmtDay(days[0])}`),
        h('div', { class: 'csa-row' }, nav(-1, 'Previous week'), weekOffset ? nav(-weekOffset, 'This week') : null, nav(1, 'Next week'))),
      inWeek.length || holidays.some((e) => days.some((x) => offOn(x, [e]))) ? h('div', { class: 'cs-week csa-week', style: `--cs-hours: ${last - first}` },
        h('div', { class: 'cs-week__head', 'aria-hidden': 'true' }),
        ...days.map((x) => h('div', { class: 'cs-week__head', 'aria-current': x === today ? 'date' : null }, fmtDay(x).split(',')[0], h('b', {}, String(Number(x.slice(8)))))),
        h('div', { class: 'cs-week__hours', 'aria-hidden': 'true' },
          ...Array.from({ length: last - first }, (_, i) => h('div', { class: 'cs-week__hour' }, fmtTime(new Date(2000, 0, 1, first + i)).replace(':00', '')))),
        ...days.map((x) => {
          const off = offOn(x, holidays);
          return h('div', { class: ['cs-week__col', off ? 'cs-week__col--off' : ''], role: 'group', 'aria-label': fmtDay(x) },
            off ? h('span', { class: 'cs-week__offlabel' }, off.title) : null,
            ...inWeek.filter((sl) => localDate(sl.start) === x).map((sl) => {
              const p = placement(sl, first);
              const b = byId[sl.id];
              return h('div', { class: ['cs-slot', b ? 'cs-slot--mine' : 'cs-slot--open', sl.blocked ? 'csa-slot--blocked' : ''], style: `--start: ${p.start}; --dur: ${p.dur}`,
                title: `${fmtWhen(sl.start)} · ${nameOf(sl.tutor_email)}${b ? ` · ${b.student_name || b.student_email}` : ''}` },
              h('strong', {}, fmtTime(sl.start)), h('span', {}, nameOf(sl.tutor_email)), b ? h('span', {}, b.student_name || b.student_email) : null);
            }));
        })) : h('div', { class: 'cs-empty cs-panel' }, 'No slots this week.'));
  }

  function eventForm() {
    const title = h('input', { class: 'cs-input', maxlength: 100, placeholder: isOwner() ? 'Thanksgiving break' : 'Day off', value: isOwner() ? '' : 'Day off' });
    const type = h('select', { class: 'cs-select', disabled: !isOwner() }, ...[['dayoff', 'Day off'], ['holiday', 'Holiday'], ['event', 'Event']].map(([v, l]) => h('option', { value: v }, l)));
    if (isOwner()) type.value = 'holiday';
    const from = h('input', { class: 'cs-input', type: 'date', required: true });
    const to = h('input', { class: 'cs-input', type: 'date' });
    const who = isOwner() ? h('select', { class: 'cs-select' }, h('option', { value: '' }, 'Everyone'), ...tutors().map((p) => h('option', { value: p.email }, p.name || p.email))) : null;
    const save = h('button', { type: 'submit', class: 'cs-btn cs-btn--primary' }, 'Add to calendar');
    return h('form', { class: 'cs-card csa-form', dataset: { testid: 'csa-event-form' }, on: { submit: async (e) => {
      e.preventDefault();
      const r = await act(save, 'csSaveEvent', { event: { title: title.value, type: type.value, start_date: from.value, end_date: to.value || from.value,
        tutor_email: isOwner() ? who.value : data.me.email } }, 'Added to the calendar');
      if (r) { from.value = ''; to.value = ''; }
    } } },
    h('h2', { class: 'cs-dialog__title' }, isOwner() ? 'Add a holiday, day off or event' : 'Add a day off'),
    h('div', { class: 'csa-grid' }, field('Name', title), field('Type', type), field('From', from), field('To', to, 'Leave empty for one day.'), who ? field('Applies to', who) : null),
    h('p', { class: 'cs-hint' }, 'Slots on a holiday or day off are hidden from students. Bookings already on that day are flagged in Bookings.'),
    h('div', {}, save));
  }

  // ----- Owner: assignments, people, policies -----
  function assignments() {
    const cur = Object.fromEntries(data.assignments.map((a) => [a.class_id, a.tutor_email]));
    return table('csa-assign', ['Class', 'Period', 'Peer tutor'], (data.classes || []).map((c) => {
      const sel = h('select', { class: 'cs-select', 'aria-label': `Tutor for ${c.name}`, on: { change: () => act(null, 'csSaveAssignment', { classId: c.id, tutorEmail: sel.value }, 'Saved') } },
        h('option', { value: '' }, 'No tutor'), ...tutors().map((p) => h('option', { value: p.email, selected: String(cur[c.id] || '') === p.email }, p.name || p.email)));
      return h('tr', {}, h('td', {}, c.name), h('td', { class: 'num' }, c.period || '—'), h('td', {}, sel));
    }), 'No classes yet. Add classes in ChemistryWorks first.');
  }
  function peopleView() {
    const email = h('input', { class: 'cs-input', type: 'email', required: true, placeholder: 'tutor@school.org' });
    const name = h('input', { class: 'cs-input', maxlength: 80 });
    const roleSel = h('select', { class: 'cs-select' }, ...['tutor', 'viewer', 'owner'].map((r) => h('option', { value: r }, r)));
    const discord = h('input', { class: 'cs-input', inputmode: 'numeric', placeholder: 'Optional' });
    const add = h('button', { type: 'submit', class: 'cs-btn cs-btn--primary' }, 'Add person');
    const saveRow = (p, patch, btn) => act(btn, 'csSavePerson', { person: { ...p, ...patch } }, 'Saved');
    return h('div', { class: 'csa-stack' },
      h('form', { class: 'cs-card csa-form', on: { submit: async (e) => { e.preventDefault();
        if (await act(add, 'csSavePerson', { person: { email: email.value, name: name.value, role: roleSel.value, discord_user_id: discord.value } }, 'Person added')) { email.value = ''; name.value = ''; discord.value = ''; } } } },
      h('h2', { class: 'cs-dialog__title' }, 'Add a person'),
      h('div', { class: 'csa-grid' }, field('Email', email), field('Name', name, 'Shown to students after the reveal time.'), field('Role', roleSel), field('Discord user ID', discord, 'For @mentions in reminders.')),
      h('div', {}, add)),
      table('csa-people', ['Name', 'Email', 'Role', 'Discord ID', ''], people().map((p) => {
        const rs = h('select', { class: 'cs-select', 'aria-label': `Role for ${p.email}`, on: { change: () => saveRow(p, { role: rs.value }) } },
          ...['owner', 'tutor', 'viewer'].map((r) => h('option', { value: r, selected: p.role === r }, r)));
        return h('tr', {}, h('td', {}, p.name || '—'), h('td', {}, p.email), h('td', {}, rs), h('td', { class: 'num' }, p.discord_user_id || '—'),
          h('td', { class: 'csa-actions' }, String(p.email).toLowerCase() === data.me.email ? null
            : h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', on: { click: (e) => act(e.currentTarget, 'csRemovePerson', { email: p.email }, 'Removed') } }, 'Remove')));
      }), 'No people yet.'));
  }
  function policies() {
    const p = data.policies;
    const num = (k, min, max) => h('input', { class: 'cs-input', type: 'number', min, max, value: p[k], name: k });
    const chk = (k) => h('input', { type: 'checkbox', checked: !!p[k], name: k });
    const f = { studentCancel: chk('studentCancel'), cancelCutoffHours: num('cancelCutoffHours', 0, 168), revealHours: num('revealHours', 0, 336), maxPerWindow: num('maxPerWindow', 1, 10),
      atRiskCount: num('atRiskCount', 1, 10), atRiskWindow: num('atRiskWindow', 1, 20), reminderHour: num('reminderHour', 0, 23), atRiskDiscord: chk('atRiskDiscord') };
    const save = h('button', { type: 'submit', class: 'cs-btn cs-btn--primary' }, 'Save policies');
    const check = (k, label) => h('label', { class: 'csa-check' }, f[k], h('span', {}, label));
    return h('form', { class: 'cs-card csa-form', dataset: { testid: 'csa-policies' }, on: { submit: (e) => { e.preventDefault();
      const out = {}; for (const [k, el] of Object.entries(f)) out[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
      act(save, 'csSavePolicies', { policies: out }, 'Policies saved'); } } },
    h('h2', { class: 'cs-dialog__title' }, 'Tutoring policies'),
    h('p', { class: 'cs-hint' }, 'These apply to every session. Students book within one week, Saturday to Friday.'),
    h('div', { class: 'csa-grid' },
      check('studentCancel', 'Students can cancel their own booking'),
      field('Cancel cutoff (hours before)', f.cancelCutoffHours),
      field('Show tutor name (hours before)', f.revealHours),
      field('Sessions per student per week', f.maxPerWindow),
      field('At-risk alert: low scores', f.atRiskCount, 'How many F to D+ scores trigger the alert.'),
      field('… within the last N assignments', f.atRiskWindow),
      field('Weekend reminder hour (0–23)', f.reminderHour),
      check('atRiskDiscord', 'Post at-risk alerts to Discord')),
    h('div', {}, save));
  }

  // ----- Feed link (iCal) -----
  function feed() {
    const box = h('div', { class: 'cs-card csa-form', dataset: { testid: 'csa-feed' } }, h('p', { class: 'cs-meta', 'aria-busy': 'true' }, 'Loading the feed link…'));
    const draw = (token) => {
      const url = `${ctx.config.GAS_WEB_APP_URL}?action=ical&k=${token}`;
      const input = h('input', { class: 'cs-input', readonly: true, value: url, 'aria-label': 'Calendar feed URL', dataset: { testid: 'csa-feed-url' }, on: { focus: (e) => e.target.select() } });
      mount(box,
        h('h2', { class: 'cs-dialog__title' }, 'Calendar feed'),
        h('p', {}, 'Every booking, holiday and day off, with student names. Anyone with this link can read it, so share it only with tutors.'),
        h('div', { class: 'csa-row' }, input,
          h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: async () => { try { await navigator.clipboard.writeText(url); say('Feed link copied'); } catch { input.select(); say('Press Ctrl+C to copy'); } } } }, icon('copy', { size: 16 }), 'Copy')),
        h('div', { class: 'csa-row' },
          h('a', { class: 'cs-btn cs-btn--primary', target: '_blank', rel: 'noopener', href: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(url.replace(/^https:/, 'webcal:'))}` }, 'Add to Google Calendar'),
          isOwner() ? h('button', { type: 'button', class: 'cs-btn cs-btn--danger', on: { click: () => dialog({ title: 'Make a new feed link?', okLabel: 'Make new link', danger: true,
            content: h('p', {}, 'The old link stops working. Everyone who subscribed must add the new one.'),
            onOk: async () => { const r = await call('csRotateFeed'); if (!r.ok) { say(errText(r)); return false; } draw(r.data.token); say('New feed link made'); return true; } }) } }, 'Make a new link') : null),
        h('p', { class: 'cs-hint' }, 'Google Calendar refreshes subscribed feeds on its own schedule, usually every 8 to 24 hours. The feed itself is always current.'));
    };
    call('csFeed').then((r) => { if (r.ok) draw(r.data.token); else mount(box, h('p', { class: 'cs-error' }, errText(r))); });
    return box;
  }

  load();
  return () => { alive = false; };
}

/** Standalone view for tutors who are not ChemistryWorks admins (`?view=csadmin`). */
export function render(root, ctx) {
  return renderSchedulerAdmin(root, ctx, { standalone: true });
}

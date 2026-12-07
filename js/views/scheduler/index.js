// Chem Scheduler, student booking view. Tabs: Week (week grid on desktop, agenda on phones) and My sessions.
// params: { tab?: 'week' | 'sessions', testId?: string }. Students see times only; the tutor name appears after the reveal time.
// Contract testids: cs-page, cs-tab-week, cs-tab-sessions, cs-week, cs-agenda, cs-slot, cs-dialog, cs-book, cs-sessions, cs-empty.

import { h, mount, icon } from '../../ui.js';
import { csStudentCall } from '../../lib/api.js';
import { windowDays, hourRange, placement, offOn, fmtTime, fmtDay, fmtWhen, localDate, minutesBetween, inkFor } from '../../lib/cs-time.js';

export const styles = ['scheduler'];

const ERRORS = {
  slot_taken: 'That time is no longer available. Pick another one.',
  already_booked: 'You are already booked for that time. See My sessions.',
  invalid_time: 'That time is no longer available.',
  cancel_closed: 'This session can no longer be cancelled here. Talk to your tutor.',
  no_backend_url: 'The scheduler is not connected yet.',
};
const errText = (res) => (res.error === 'limit_reached'
  ? `You can book ${res.data?.max || 1} session${(res.data?.max || 1) === 1 ? '' : 's'} per week.`
  : ERRORS[res.error] || 'Something went wrong. Try again in a moment.');

export function render(root, ctx, params = {}) {
  let tab = params.tab === 'sessions' ? 'sessions' : 'week';
  let data = null;
  let alive = true;
  const call = (action, payload) => csStudentCall(action, payload, { gasUrl: ctx.config.GAS_WEB_APP_URL });

  const toasts = h('div', { class: 'cs-toasts', role: 'status', 'aria-live': 'polite' });
  const showToast = (msg) => {
    const t = h('div', { class: 'cs-toast' }, icon('check', { size: 16 }), msg);
    toasts.append(t);
    setTimeout(() => t.remove(), 4000);
  };

  const body = h('div', { class: 'cs-page__body' });
  const tabBtn = (id, label) => h('button', { type: 'button', class: 'cs-tab', role: 'tab', id: `cs-tab-${id}`, 'aria-selected': String(tab === id),
    dataset: { testid: `cs-tab-${id}` }, on: { click: () => { tab = id; history.replaceState(null, '', id === 'sessions' ? '#sessions' : location.pathname + location.search); paint(); } } }, label);
  const tabs = h('div', { class: 'cs-tabs', role: 'tablist', 'aria-label': 'Chem Scheduler' }, tabBtn('week', 'Week'), tabBtn('sessions', 'My sessions'));
  const lockup = (dark) => h('img', { class: `cs-page__lockup ${dark ? 'cs-lockup-dark' : 'cs-lockup-light'}`, src: `assets/brand/cs/cs-lockup${dark ? '-dark' : ''}.svg`, alt: dark ? '' : 'Chem Scheduler', width: 180, height: 32 });

  mount(root, h('main', { class: 'cs cs-page', dataset: { testid: 'cs-page' } },
    h('div', { class: 'cs-page__inner' },
      h('div', { class: 'cs-page__top' },
        h('div', {}, lockup(false), lockup(true)),
        h('a', { href: './', class: 'cs-btn cs-btn--ghost cs-btn--sm', on: { click: (e) => { e.preventDefault(); ctx.navigate('landing'); } } },
          icon('home', { size: 16 }), 'ChemWorks')),
      h('div', { class: 'cs-page__head' },
        h('div', {}, h('h1', {}, 'Book tutoring'), h('p', { class: 'cs-meta' }, 'Pick an open time. A peer tutor will meet you there.')),
        tabs),
      body),
    toasts));

  function paint() {
    tabs.querySelectorAll('.cs-tab').forEach((b) => b.setAttribute('aria-selected', String(b.id === `cs-tab-${tab}`)));
    if (!data) { mount(body, h('div', { class: 'cs-empty', 'aria-busy': 'true' }, 'Loading open times…')); return; }
    if (data.error) {
      mount(body, h('div', { class: 'cs-empty', dataset: { testid: 'cs-empty' } }, h('p', {}, data.error),
        h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: load } }, 'Try again')));
      return;
    }
    mount(body, tab === 'week' ? weekView() : sessionsView());
  }

  async function load() {
    data = null; paint();
    const res = await call('csGetWeek');
    if (!alive) return;
    data = res.ok ? res.data : { error: errText(res) };
    paint();
  }

  // ----- Week -----
  function weekView() {
    const days = windowDays(data.window.from);
    const mine = data.sessions.filter((s) => s.status === 'booked' && s.start);
    const today = localDate(new Date());
    const COLORS = ['slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink'];
    // Events the teacher chose to show students (calendar only, slots stay open).
    const noticesOn = (d) => (data.events || []).filter((e) => e.type === 'event' && d >= e.start_date && d <= (e.end_date || e.start_date));
    const hex = (c) => /^#[0-9a-f]{6}$/i.test(String(c || ''));
    const notice = (e) => h('span', { class: ['cs-notice', COLORS.includes(e.color) ? `csa-ec--${e.color}` : hex(e.color) ? 'csa-ec--custom' : ''], style: hex(e.color) ? `--ec: ${e.color}; --cs-on-fill: ${inkFor(e.color)}` : null,
      title: [e.title, e.start_time ? `${e.start_time}${e.end_time ? `–${e.end_time}` : ''}` : '', e.location].filter(Boolean).join(' · ') },
    e.start_time ? h('b', {}, e.start_time) : null, e.title);
    const byDay = {};
    for (const t of data.times) (byDay[localDate(t.start)] ||= []).push(t);
    if (!data.times.length && !mine.length) {
      return h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'cs-empty' } }, icon('calendar', { size: 20 }),
        h('p', {}, 'No open times this week. New times are usually posted by Sunday.'));
    }
    const { first, last } = hourRange([...data.times, ...mine]);
    const hours = last - first;

    const slotBtn = (t) => {
      const p = placement(t, first);
      return h('button', { type: 'button', class: 'cs-slot cs-slot--open', style: `--start: ${p.start}; --dur: ${p.dur}`, 'aria-pressed': 'false',
        'aria-label': `Open: ${(t.titles || []).length ? `${t.titles.join(' / ')}, ` : ''}${fmtWhen(t.start)}, ${p.dur} minutes`, dataset: { testid: 'cs-slot' }, on: { click: (e) => openBooking(t, e.currentTarget) } },
      h('strong', {}, fmtTime(t.start)), (t.titles || []).length ? h('span', { class: 'cs-slot__title' }, t.titles.join(' / ')) : null, h('span', {}, t.locations.join(', ')));
    };
    const mineBlock = (s) => {
      const p = placement(s, first);
      return h('div', { class: 'cs-slot cs-slot--mine', style: `--start: ${p.start}; --dur: ${p.dur}` }, h('strong', {}, fmtTime(s.start)), h('span', {}, 'Your session'));
    };

    const week = h('div', { class: 'cs-week', style: `--cs-hours: ${hours}`, dataset: { testid: 'cs-week' } },
      h('div', { class: 'cs-week__head', 'aria-hidden': 'true' }),
      ...days.map((d) => h('div', { class: 'cs-week__head', 'aria-current': d === today ? 'date' : null },
        fmtDay(d).split(',')[0], h('b', {}, String(Number(d.slice(8)))), ...noticesOn(d).map(notice))),
      h('div', { class: 'cs-week__hours', 'aria-hidden': 'true' },
        ...Array.from({ length: hours }, (_, i) => h('div', { class: 'cs-week__hour' }, fmtTime(new Date(2000, 0, 1, first + i)).replace(':00', '')))),
      ...days.map((d) => {
        const off = offOn(d, data.events);
        return h('div', { class: ['cs-week__col', off ? 'cs-week__col--off' : ''], role: 'group', 'aria-label': fmtDay(d) },
          off ? h('span', { class: 'cs-week__offlabel' }, off.title) : null,
          ...(off ? [] : (byDay[d] || []).map(slotBtn)),
          ...mine.filter((s) => localDate(s.start) === d).map(mineBlock));
      }));

    const agenda = h('div', { class: 'cs-agenda cs-agenda--phone', dataset: { testid: 'cs-agenda' } },
      ...days.map((d) => {
        const off = offOn(d, data.events);
        const list = byDay[d] || [];
        const notes = noticesOn(d);
        if (!off && !list.length && !notes.length) return null;
        return h('section', { class: 'cs-agenda__day' },
          h('h2', { class: 'cs-agenda__date' }, fmtDay(d).split(',')[0], h('span', {}, fmtDay(d).split(', ')[1])),
          notes.length ? h('div', { class: 'cs-notices' }, ...notes.map(notice)) : null,
          off ? h('div', { class: 'cs-agenda__off' }, off.title)
            : h('div', { class: 'cs-agenda__times' }, ...list.map((t) => h('button', { type: 'button', class: 'cs-chip', 'aria-pressed': 'false',
              'aria-label': `Open: ${(t.titles || []).length ? `${t.titles.join(' / ')}, ` : ''}${fmtWhen(t.start)}`, on: { click: (e) => openBooking(t, e.currentTarget) } },
              fmtTime(t.start), (t.titles || []).length ? ` · ${t.titles.join(' / ')}` : ''))));
      }));
    return h('div', {}, week, agenda);
  }

  // ----- Booking dialog -----
  function openBooking(t, trigger) {
    trigger.setAttribute('aria-pressed', 'true');
    const topic = h('input', { class: 'cs-input', id: 'cs-topic', required: true, maxlength: 120,
      value: params.testId ? `Help after test ${params.testId}` : '' });
    const note = h('textarea', { class: 'cs-textarea', id: 'cs-note', maxlength: 360 });
    const topicField = h('div', { class: 'cs-field' }, h('label', { class: 'cs-label', for: 'cs-topic' }, 'Topic'), topic);
    const err = h('p', { class: 'cs-error', role: 'alert' });
    const label = `Book ${fmtTime(t.start)}`;
    const book = h('button', { type: 'submit', class: 'cs-btn cs-btn--primary', dataset: { testid: 'cs-book' } }, label);
    const dlg = h('dialog', { class: 'cs-dialog cs', 'aria-labelledby': 'cs-dlg-title', dataset: { testid: 'cs-dialog' } },
      h('form', { method: 'dialog', on: { submit: submit } },
        h('div', { class: 'cs-dialog__body' },
          h('h2', { class: 'cs-dialog__title', id: 'cs-dlg-title' }, fmtWhen(t.start)),
          (t.titles || []).length ? h('p', { class: 'cs-dialog__sub' }, t.titles.join(' / ')) : null,
          h('p', { class: 'cs-meta' }, `${minutesBetween(t.start, t.end)} minutes · ${t.locations.join(' or ')}`),
          topicField,
          h('div', { class: 'cs-field' }, h('label', { class: 'cs-label', for: 'cs-note' }, 'Note (optional)'), note,
            h('span', { class: 'cs-hint' }, 'What you are stuck on helps your tutor prepare.')),
          err),
        h('div', { class: 'cs-dialog__foot' },
          h('button', { type: 'button', class: 'cs-btn cs-btn--ghost', on: { click: () => dlg.close() } }, 'Cancel'), book)));
    dlg.addEventListener('close', () => { trigger.setAttribute('aria-pressed', 'false'); dlg.remove(); if (trigger.isConnected) trigger.focus(); });
    root.querySelector('.cs-page').append(dlg);
    dlg.showModal();
    topic.focus();

    async function submit(e) {
      e.preventDefault();
      if (!topic.value.trim()) { topicField.setAttribute('data-invalid', ''); err.textContent = 'Add a topic so your tutor knows what to bring.'; topic.focus(); return; }
      book.setAttribute('aria-busy', 'true'); book.disabled = true; err.textContent = '';
      const res = await call('csBook', { start: t.start, end: t.end, testId: params.testId || '',
        note: [topic.value.trim(), note.value.trim()].filter(Boolean).join(' — ') });
      book.removeAttribute('aria-busy'); book.disabled = false;
      if (!res.ok) { err.textContent = errText(res); if (res.error === 'slot_taken') load(); return; }
      dlg.close();
      showToast(`Booked for ${fmtWhen(res.data.booking.start)}`);
      tab = 'sessions';
      load();
    }
  }

  // ----- My sessions -----
  function sessionsView() {
    const now = Date.now();
    const list = data.sessions.filter((s) => s.start && (s.status === 'booked' || new Date(s.start) > now - 86400000 * 14));
    if (!list.length) {
      return h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'cs-empty' } }, h('p', {}, 'No sessions yet. Pick a time in the Week tab.'));
    }
    return h('div', { class: 'cs-sessions', dataset: { testid: 'cs-sessions' } }, ...list.map((s) => {
      const past = new Date(s.end) < now;
      const tag = s.status === 'cancelled' ? ['cancelled', 'Cancelled'] : past ? ['', 'Done'] : ['booked', 'Booked'];
      return h('article', { class: 'cs-card cs-session' },
        h('div', { class: 'cs-session__main' },
          h('span', { class: 'cs-time' }, fmtWhen(s.start)),
          s.title ? h('strong', { class: 'cs-session__title' }, s.title) : null,
          h('span', {}, `${minutesBetween(s.start, s.end)} minutes · ${s.location || 'Location to be confirmed'}`),
          h('span', { class: 'cs-meta' }, s.tutor ? `Tutor${s.tutor.includes(' and ') ? 's' : ''}: ${s.tutor}` : s.status === 'booked' ? 'Your tutor\'s name shows closer to the session.' : '')),
        h('div', { class: 'cs-session__actions' },
          h('span', { class: ['cs-tag', tag[0] ? `cs-tag--${tag[0]}` : ''] }, tag[1]),
          s.canCancel ? h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', on: { click: (e) => cancel(s, e.currentTarget) } }, 'Cancel session') : null));
    }));
  }
  async function cancel(s, btn) {
    btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
    const res = await call('csCancel', { bookingId: s.id });
    if (!res.ok) { btn.removeAttribute('aria-busy'); btn.disabled = false; showToast(errText(res)); return; }
    showToast(`Cancelled your session on ${fmtWhen(s.start)}`);
    load();
  }

  load();
  return () => { alive = false; };
}

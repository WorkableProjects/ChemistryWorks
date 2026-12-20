// Chem Scheduler, student booking view. Tabs: Week (week grid on desktop, agenda on phones) and My sessions.
// params: { tab?: 'week' | 'sessions', testId?: string }. Students see times only; the tutor name appears after the reveal time.
// Contract testids: cs-page, cs-tab-week, cs-tab-sessions, cs-week, cs-agenda, cs-slot, cs-dialog, cs-book, cs-sessions, cs-empty.

import { h, mount, icon, appSwitcher, themeControl } from '../../ui.js';
import { csStudentCall } from '../../lib/api.js';
import { readCache, writeCache } from '../../lib/swr-cache.js';
import { pickTopic, topicMatches, noShowMessage, ATTENDANCE_LABEL } from '../../lib/cs-program.js';
import { windowDays, hourRange, placement, offOn, fmtTime, fmtDay, fmtWhen, localDate, minutesBetween, inkFor } from '../../lib/cs-time.js';

export const styles = ['scheduler'];

const ERRORS = {
  slot_taken: 'That time is no longer available. Pick another one.',
  already_booked: 'You are already booked for that time. See My sessions.',
  invalid_time: 'That time is no longer available.',
  cancel_closed: 'This session can no longer be cancelled here. Talk to your tutor.',
  no_backend_url: 'The scheduler is not connected yet.',
  outside_window: 'You can only book times in this week\'s booking window, Saturday to Friday. Reload to see the current week.',
  slot_open: 'That time has opened up. Close this and book it.',
  already_waitlisted: 'You are already on the waitlist for that time.',
};
const OFFLINE = 'Could not reach the server. Check your connection and try again.';
const errText = (res) => (res.error === 'no_show_limit' ? noShowMessage(res.data?.limit || 3, res.data?.count || 3) : res.error === 'limit_reached'
  ? `You can book ${res.data?.max || 1} session${(res.data?.max || 1) === 1 ? '' : 's'} per week (Saturday to Friday).`
  : ERRORS[res.error] || (res.unavailable ? OFFLINE : 'Something went wrong. Try again in a moment.'));

/** A one-event .ics file for a booked session (client-side only; works with Google, Apple and Outlook calendars). */
export function icsFor(sess) {
  const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (t) => String(t || '').replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ChemWorks//Chem Scheduler//EN', 'BEGIN:VEVENT',
    `UID:${esc(sess.id || stamp(sess.start))}@chemscheduler`, `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(sess.start)}`, `DTEND:${stamp(sess.end)}`, `SUMMARY:${esc(sess.title || 'Chem tutoring')}`,
    `LOCATION:${esc(sess.location)}`, `DESCRIPTION:${esc([sess.note, sess.tutor ? `Tutor: ${sess.tutor}` : ''].filter(Boolean).join('\n'))}`,
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
function downloadIcs(sess) {
  const url = URL.createObjectURL(new Blob([icsFor(sess)], { type: 'text/calendar' }));
  const a = h('a', { href: url, download: 'chem-tutoring.ics', hidden: true });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** "2 spots left" when the server says how many; nothing otherwise (students never see who else is booked). */
const spotsText = (n) => (Number.isFinite(n) && n > 0 ? `${n} ${n === 1 ? 'spot' : 'spots'} left` : '');
const icsBtn = (sess) => h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'cs-ics' }, 'aria-label': `Add the session on ${fmtWhen(sess.start)} to your calendar`,
  on: { click: () => downloadIcs(sess) } }, icon('download', { size: 16 }), 'Add to calendar');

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
  const tabBtn = (id, label) => h('button', { type: 'button', class: 'cs-tab seg__btn', role: 'tab', id: `cs-tab-${id}`, 'aria-selected': String(tab === id),
    dataset: { testid: `cs-tab-${id}` }, on: { click: () => { tab = id; history.replaceState(null, '', id === 'sessions' ? '#sessions' : location.pathname + location.search); paint(); } } }, label);
  const tabs = h('div', { class: 'seg cs-segtabs', role: 'tablist', 'aria-label': 'Chem Scheduler' }, tabBtn('week', 'Open times'), tabBtn('sessions', 'My sessions'));
  const nextHost = h('div', { class: 'cs-nexthost' });
  const noteHost = h('div', { class: 'cs-notehost' });
  const lockup = (dark) => h('img', { class: `cs-page__lockup ${dark ? 'cs-lockup-dark' : 'cs-lockup-light'}`, src: `assets/brand/cs/cs-lockup${dark ? '-dark' : ''}.svg`, alt: dark ? '' : 'Chem Scheduler', width: 180, height: 32 });

  mount(root, h('main', { class: 'cs cs-page', dataset: { testid: 'cs-page' } },
    h('div', { class: 'cs-page__inner' },
      h('div', { class: 'cs-page__top' },
        h('div', {}, lockup(false), lockup(true)),
        h('div', { class: 'cs-page__actions' },
          h('a', { href: './', class: 'cs-btn cs-btn--ghost cs-btn--sm', on: { click: (e) => { e.preventDefault(); ctx.navigate('landing'); } } },
            icon('home', { size: 16 }), 'ChemWorks'),
          appSwitcher({ current: 'cs', role: 'student', navigate: ctx.navigate }), themeControl())),
      h('div', { class: 'cs-page__head' },
        h('div', {}, h('h1', {}, 'Book tutoring'), h('p', { class: 'cs-meta' }, 'Pick an open time. A peer tutor will meet you there.')),
        tabs),
      noteHost,
      nextHost,
      body),
    toasts));

  function paint() {
    tabs.querySelectorAll('.cs-tab').forEach((b) => b.setAttribute('aria-selected', String(b.id === `cs-tab-${tab}`)));
    if (!data) {
      mount(nextHost);
      mount(body, h('div', { class: 'cs-skelweek', 'aria-busy': 'true', 'aria-label': 'Loading open times' }, ...Array.from({ length: 21 }, () => h('span', { class: 'skel skel--block' }))));
      return;
    }
    const upcoming = (data.sessions || []).filter((x) => x.status === 'booked' && x.start && new Date(x.end) > Date.now()).sort((a, b) => (a.start < b.start ? -1 : 1));
    const n = upcoming.length;
    const sb = tabs.querySelector('#cs-tab-sessions');
    if (sb) mount(sb, 'My sessions', n ? h('span', { class: 'cs-segcount', 'aria-label': `, ${n} upcoming` }, String(n)) : null);
    const nx = upcoming[0];
    mount(nextHost, nx ? h('section', { class: 'cs-next', 'aria-label': 'Your next session', dataset: { testid: 'cs-next' } },
      h('span', { class: 'cs-next__icon', 'aria-hidden': 'true' }, icon('check', { size: 18 })),
      h('div', { class: 'cs-next__text' }, h('span', { class: 'cs-next__label' }, 'Your next session'),
        h('strong', { class: 'cs-num' }, fmtWhen(nx.start)),
        h('span', { class: 'cs-meta' }, [nx.location, nx.tutor ? `with ${nx.tutor}` : '', nx.note].filter(Boolean).join(' · '))),
      icsBtn(nx)) : null);
    mount(noteHost, data.noShow && data.noShow.blocked ? h('div', { class: 'cs-notice-bar', role: 'status', dataset: { testid: 'cs-noshow' } }, icon('alert', { size: 16 }), noShowMessage(data.noShow.limit, data.noShow.count)) : null);
    if (data.error) {
      mount(body, h('div', { class: 'cs-empty', dataset: { testid: 'cs-empty' } }, h('p', {}, data.error),
        h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: load } }, 'Try again')));
      return;
    }
    mount(body, tab === 'week' ? weekView() : sessionsView());
  }

  // Speed: paint the week this tab showed last (sessionStorage, per user) at once, then replace it with the fresh reply.
  const weekKey = `csGetWeek:${ctx.user?.email || ''}`;
  async function load({ quiet = false } = {}) {
    if (!quiet || !data) {
      const cached = !data && readCache(weekKey);
      data = cached || null;
      paint();
      if (cached) body.setAttribute('aria-busy', 'true');
    }
    const res = await call('csGetWeek');
    if (!alive) return;
    body.removeAttribute('aria-busy');
    if (res.ok) writeCache(weekKey, res.data);
    data = res.ok ? res.data : (data && !data.error ? data : { error: errText(res) });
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
    // Teacher events (finals, review weeks) as continuous banners across the week, lane-packed.
    function bannerRow() {
      const evs = (data.events || []).filter((e) => e.type === 'event' && e.start_date <= days.at(-1) && (e.end_date || e.start_date) >= days[0]);
      if (!evs.length) return null;
      const lanes = [];
      return h('div', { class: 'cs-week__banners' }, ...evs.map((e) => {
        const from = Math.max(0, days.indexOf(e.start_date < days[0] ? days[0] : e.start_date));
        const endK = (e.end_date || e.start_date) > days.at(-1) ? days.at(-1) : (e.end_date || e.start_date);
        const to = Math.max(from, days.indexOf(endK));
        let lane = lanes.findIndex((x) => x < from); if (lane < 0) { lane = lanes.length; lanes.push(to); } else lanes[lane] = to;
        const el = notice(e); el.style.gridColumn = `${from + 1} / ${to + 2}`; el.style.gridRow = String(lane + 1);
        return el;
      }));
    }
    const byDay = {};
    for (const t of data.times) (byDay[localDate(t.start)] ||= []).push(t);
    if (!data.times.length && !mine.length) {
      return h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'cs-empty' } }, icon('calendar', { size: 20 }),
        h('p', {}, 'No open times this week. New times are usually posted by Sunday.'), windowNote(days));
    }
    const { first, last } = hourRange([...data.times, ...mine]);
    const hours = last - first;

    // A student who is over the no-show limit cannot book; only leaving a waitlist stays possible.
    const blocked = !!(data.noShow && data.noShow.blocked);
    const unavailable = (t) => blocked && !(t.full && t.waitlisted);
    const slotBtn = (t) => {
      const p = placement(t, first);
      return h('button', { type: 'button', disabled: unavailable(t), class: ['cs-slot', 'cs-slot--open', t.full ? 'cs-slot--full' : ''], style: `--start: ${p.start}; --dur: ${p.dur}`, 'aria-pressed': 'false',
        'aria-label': `${t.full ? (t.waitlisted ? 'Full, you are on the waitlist' : 'Full, join the waitlist') : 'Open'}: ${(t.titles || []).length ? `${t.titles.join(' / ')}, ` : ''}${fmtWhen(t.start)}, ${p.dur} minutes`, dataset: { testid: t.full ? 'cs-slot-full' : 'cs-slot' }, on: { click: (e) => openBooking(t, e.currentTarget) } },
      h('strong', {}, fmtTime(t.start)), (t.titles || []).length ? h('span', { class: 'cs-slot__title' }, t.titles.join(' / ')) : null, h('span', {}, t.locations.join(', ')),
      h('span', { class: 'cs-slot__book', 'aria-hidden': 'true' }, t.full ? (t.waitlisted ? 'Waitlisted' : 'Full') : [icon('plus', { size: 12 }), 'Book']));
    };
    const mineBlock = (s) => {
      const p = placement(s, first);
      return h('div', { class: 'cs-slot cs-slot--mine', style: `--start: ${p.start}; --dur: ${p.dur}` }, h('strong', {}, icon('check', { size: 12 }), fmtTime(s.start)), h('span', {}, s.note ? `You · ${s.note}` : 'Your session'));
    };

    const week = h('div', { class: 'cs-week', style: `--cs-hours: ${hours}`, dataset: { testid: 'cs-week' } },
      h('div', { class: 'cs-week__head', 'aria-hidden': 'true' }),
      ...days.map((d) => h('div', { class: 'cs-week__head', 'aria-current': d === today ? 'date' : null },
        fmtDay(d).split(',')[0], h('b', {}, String(Number(d.slice(8)))))),
      bannerRow(),
      h('div', { class: 'cs-week__hours', 'aria-hidden': 'true' },
        ...Array.from({ length: hours }, (_, i) => h('div', { class: 'cs-week__hour' }, fmtTime(new Date(2000, 0, 1, first + i)).replace(':00', '')))),
      ...days.map((d) => {
        const off = offOn(d, data.events);
        return h('div', { class: ['cs-week__col', off ? 'cs-week__col--off' : ''], role: 'group', 'aria-label': fmtDay(d) },
          off ? h('span', { class: 'cs-week__offlabel' }, off.title) : null,
          ...(off ? [] : (byDay[d] || []).map(slotBtn)),
          ...mine.filter((s) => localDate(s.start) === d).map(mineBlock));
      }));

    // Phones: one row per time, easy to compare. Time and length on the left, where on the right, and the state in words (Open, 2 spots left, Full).
    const slotRow = (t) => {
      const off = unavailable(t);
      const minutes = minutesBetween(t.start, t.end);
      const spots = spotsText(t.spotsLeft);
      const state = off ? 'Unavailable' : t.full ? (t.waitlisted ? 'Waitlisted' : 'Full') : spots || 'Open';
      const what = [(t.titles || []).join(' / '), t.locations.join(', ')].filter(Boolean).join(' · ');
      return h('button', { type: 'button', disabled: off, class: ['cs-chip', 'cs-slotrow', t.full && 'cs-slotrow--full', off && 'cs-slotrow--off'], 'aria-pressed': 'false', dataset: { testid: 'cs-slotrow' },
        'aria-label': `${off ? 'Unavailable' : t.full ? (t.waitlisted ? 'Full, you are on the waitlist' : 'Full, join the waitlist') : 'Open'}: ${(t.titles || []).length ? `${t.titles.join(' / ')}, ` : ''}${fmtWhen(t.start)}, ${minutes} minutes${spots && !off ? `, ${spots}` : ''}`,
        on: { click: (e) => openBooking(t, e.currentTarget) } },
      h('span', { class: 'cs-slotrow__time' }, h('strong', { class: 'cs-num' }, fmtTime(t.start)), h('span', { class: 'cs-slotrow__len' }, `${minutes} min`)),
      h('span', { class: 'cs-slotrow__what' }, what),
      h('span', { class: 'cs-slotrow__state' }, icon(off || t.full ? (t.waitlisted && !off ? 'clock' : 'minus') : 'plus', { size: 14 }), state));
    };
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
            : h('div', { class: 'cs-agenda__times cs-agenda__times--rows' }, ...list.map(slotRow)));
      }));
    return h('div', {}, windowNote(days), week, agenda);
  }
  /** Which days can be booked: students may book only this Saturday-to-Friday window, and new times open each week. */
  const windowNote = (days) => h('p', { class: 'cs-meta cs-window', dataset: { testid: 'cs-window' } },
    `You can book times from ${fmtDay(days[0])} to ${fmtDay(days.at(-1))}. Next week's times open on Saturday.`);

  // ----- Booking dialog -----
  function openBooking(t, trigger) {
    trigger.setAttribute('aria-pressed', 'true');
    const topics = data.policies?.topics || [];
    const blocked = !!(data.noShow && data.noShow.blocked);
    const topic = h('input', { class: 'cs-input', id: 'cs-topic', required: true, maxlength: 120,
      value: params.topic || (params.testId ? `Help after test ${params.testId}` : '') });
    const note = h('textarea', { class: 'cs-textarea', id: 'cs-note', maxlength: 360 });
    // Topic picker: the owner's topic list as one-tap chips (tutors strong in a topic are matched first); free text still works.
    const chips = topics.map((tp) => h('button', { type: 'button', class: 'cs-chip', 'aria-pressed': String(pickTopic(topic.value, topics) === tp), dataset: { testid: 'cs-topic-chip' },
      on: { click: () => { topic.value = tp; syncChips(); } } }, tp));
    const match = h('p', { class: 'cs-hint', 'aria-live': 'polite', dataset: { testid: 'cs-topic-match' } });
    function syncChips() {
      const cur = pickTopic(topic.value, topics);
      chips.forEach((c, i) => c.setAttribute('aria-pressed', String(topics[i] === cur)));
      match.textContent = cur && (t.topics || []).length ? (topicMatches(t.topics, cur) ? `A tutor who is strong in ${cur} is here at this time.` : `No tutor listed as strong in ${cur} at this time. You can still book.`) : '';
    }
    topic.addEventListener('input', syncChips);
    const topicField = h('div', { class: 'cs-field' }, h('label', { class: 'cs-label', for: 'cs-topic' }, 'Topic'),
      chips.length ? h('div', { class: 'cs-chips', role: 'group', 'aria-label': 'Pick a topic' }, ...chips) : null, topic, match);
    const err = h('p', { class: 'cs-error', role: 'alert' });
    if (blocked) err.textContent = noShowMessage(data.noShow.limit, data.noShow.count);
    const full = !!t.full;
    const label = full ? (t.waitlisted ? 'Leave waitlist' : 'Join waitlist') : `Book ${fmtTime(t.start)}`;
    const book = h('button', { type: 'submit', class: 'cs-btn cs-btn--primary', disabled: blocked && !(full && t.waitlisted), dataset: { testid: full ? 'cs-waitlist' : 'cs-book' } }, label);
    const fullNote = t.waitlisted
      ? 'This time is full and you are on the waitlist. If someone cancels you are booked automatically and we email you.'
      : 'This time is full. Join the waitlist: if someone cancels, you are booked automatically and we email you.';
    const dlg = h('dialog', { class: 'cs-dialog cs', 'aria-labelledby': 'cs-dlg-title', dataset: { testid: 'cs-dialog' } },
      h('form', { method: 'dialog', on: { submit: submit } },
        h('div', { class: 'cs-dialog__body' },
          h('h2', { class: 'cs-dialog__title', id: 'cs-dlg-title' }, fmtWhen(t.start)),
          (t.titles || []).length ? h('p', { class: 'cs-dialog__sub' }, t.titles.join(' / ')) : null,
          h('p', { class: 'cs-meta' }, `${minutesBetween(t.start, t.end)} minutes · ${t.locations.join(' or ')}`),
          full ? h('p', { class: 'cs-notice-bar', dataset: { testid: 'cs-full-note' } }, fullNote) : null,
          t.waitlisted ? null : topicField,
          t.waitlisted ? null : h('div', { class: 'cs-field' }, h('label', { class: 'cs-label', for: 'cs-note' }, 'Note (optional)'), note,
            h('span', { class: 'cs-hint' }, 'What you are stuck on helps your tutor prepare.')),
          err),
        h('div', { class: 'cs-dialog__foot' },
          h('button', { type: 'button', class: 'cs-btn cs-btn--ghost', on: { click: () => dlg.close() } }, 'Cancel'), book)));
    dlg.addEventListener('close', () => { trigger.setAttribute('aria-pressed', 'false'); dlg.remove(); if (trigger.isConnected) trigger.focus(); });
    root.querySelector('.cs-page').append(dlg);
    dlg.showModal();
    syncChips();
    (t.waitlisted ? book : topic).focus();

    async function submit(e) {
      e.preventDefault();
      if (t.waitlisted) {
        const w = (data.waitlist || []).find((x) => x.start === t.start && x.end === t.end);
        book.disabled = true;
        const r = await call('csLeaveWaitlist', { id: w ? w.id : '' });
        book.disabled = false;
        if (!r.ok) { err.textContent = errText(r); return; }
        dlg.close(); showToast('You left the waitlist'); load({ quiet: true });
        return;
      }
      // Guard: a full time is never booked (it only offers the waitlist), and nothing is booked while the no-show limit applies.
      if (data.noShow && data.noShow.blocked) { err.textContent = noShowMessage(data.noShow.limit, data.noShow.count); return; }
      if (!topic.value.trim()) { topicField.setAttribute('data-invalid', ''); err.textContent = 'Add a topic so your tutor knows what to bring.'; topic.focus(); return; }
      book.setAttribute('aria-busy', 'true'); book.disabled = true; err.textContent = '';
      const note2 = [topic.value.trim(), note.value.trim()].filter(Boolean).join(' — ');
      const res = t.full
        ? await call('csJoinWaitlist', { start: t.start, end: t.end, topic: pickTopic(topic.value, topics), note: note2 })
        : await call('csBook', { start: t.start, end: t.end, testId: params.testId || '', topic: pickTopic(topic.value, topics), note: note2 });
      book.removeAttribute('aria-busy'); book.disabled = false;
      if (!res.ok) { err.textContent = errText(res); if (['slot_taken', 'outside_window', 'slot_open'].includes(res.error)) load(); return; }
      dlg.close();
      if (full) { showToast(`On the waitlist for ${fmtWhen(t.start)}`); load({ quiet: true }); return; }
      showToast(`Booked for ${fmtWhen(res.data.booking.start)}`);
      tab = 'sessions';
      load();
    }
  }

  // ----- My sessions -----
  function sessionsView() {
    const now = Date.now();
    const list = data.sessions.filter((s) => s.start && (s.status === 'booked' || new Date(s.start) > now - 86400000 * 14));
    const waiting = (data.waitlist || []).filter((w) => new Date(w.end) > now);
    if (!list.length && !waiting.length) {
      return h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'cs-empty' } }, h('p', {}, 'No sessions yet. Pick a time in the Week tab.'));
    }
    const waitCard = (w) => h('article', { class: 'cs-card cs-session', dataset: { testid: 'cs-waiting' } },
      h('div', { class: 'cs-session__main' }, h('span', { class: 'cs-time' }, fmtWhen(w.start)), h('span', { class: 'cs-meta' }, 'This time is full. You are booked automatically if someone cancels.')),
      h('div', { class: 'cs-session__actions' }, h('span', { class: 'cs-tag cs-tag--holiday' }, 'On the waitlist'),
        h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', 'aria-label': `Leave the waitlist for ${fmtWhen(w.start)}`, on: { click: async (e) => {
          e.currentTarget.disabled = true;
          const r = await call('csLeaveWaitlist', { id: w.id });
          if (!r.ok) { showToast(errText(r)); e.currentTarget.disabled = false; return; }
          showToast('You left the waitlist'); load({ quiet: true });
        } } }, 'Leave waitlist')));
    return h('div', { class: 'cs-sessions', dataset: { testid: 'cs-sessions' } }, ...waiting.map(waitCard), ...list.map((s) => {
      const past = new Date(s.end) < now;
      const tag = s.status === 'cancelled' ? ['cancelled', 'Cancelled'] : past ? ['', 'Done'] : ['booked', 'Booked'];
      return h('article', { class: 'cs-card cs-session' },
        h('div', { class: 'cs-session__main' },
          h('span', { class: 'cs-time' }, fmtWhen(s.start)),
          s.title ? h('strong', { class: 'cs-session__title' }, s.title) : null,
          h('span', {}, `${minutesBetween(s.start, s.end)} minutes · ${s.location || 'Location to be confirmed'}`),
          s.topic ? h('span', { class: 'cs-meta' }, `Topic: ${s.topic}`) : null,
          h('span', { class: 'cs-meta' }, s.tutor ? `Tutor${s.tutor.includes(' and ') ? 's' : ''}: ${s.tutor}` : s.status === 'booked' ? 'Your tutor\'s name shows closer to the session.' : ''),
          s.canFeedback ? feedbackBox(s) : s.feedback ? h('span', { class: 'cs-meta' }, 'Thanks for your feedback.') : null),
        h('div', { class: 'cs-session__actions' },
          h('span', { class: ['cs-tag', tag[0] ? `cs-tag--${tag[0]}` : ''] }, tag[1]),
          s.attendance ? h('span', { class: ['cs-tag', s.attendance === 'no_show' ? 'cs-tag--cancelled' : 'cs-tag--booked'], dataset: { testid: 'cs-attendance' } }, ATTENDANCE_LABEL[s.attendance]) : null,
          !past && s.status === 'booked' ? icsBtn(s) : null,
          s.canCancel ? h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', on: { click: (e) => cancel(s, e.currentTarget) } }, 'Cancel session') : null));
    }));
  }
  /** "Was this helpful?" after an attended session: one tap on Yes or No, then an optional comment. */
  function feedbackBox(s) {
    const box = h('div', { class: 'cs-feedback', role: 'group', 'aria-label': 'Was this helpful?', dataset: { testid: 'cs-feedback' } });
    const send = async (helpful, comment = '') => {
      const r = await call('csFeedback', { bookingId: s.id, helpful, comment });
      if (!alive) return false;
      if (!r.ok) { showToast(errText(r)); return false; }
      return true;
    };
    const askComment = (helpful) => {
      const input = h('input', { class: 'cs-input', maxlength: 500, 'aria-label': 'Add a comment (optional)', placeholder: 'Add a comment (optional)', dataset: { testid: 'cs-feedback-comment' } });
      mount(box, h('span', { class: 'cs-meta', role: 'status' }, 'Thanks for telling us.'), input,
        h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'cs-feedback-send' }, on: { click: async (e) => {
          if (!input.value.trim()) { s.canFeedback = false; s.feedback = helpful ? 'yes' : 'no'; paint(); return; }
          e.currentTarget.disabled = true;
          if (await send(helpful, input.value.trim())) { s.canFeedback = false; s.feedback = helpful ? 'yes' : 'no'; paint(); showToast('Comment sent'); } else e.currentTarget.disabled = false;
        } } }, 'Send comment'));
      input.focus();
    };
    const tap = (helpful, label) => h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: helpful ? 'cs-feedback-yes' : 'cs-feedback-no' }, on: { click: async () => { if (await send(helpful)) askComment(helpful); } } }, label);
    mount(box, h('span', { class: 'cs-label' }, 'Was this helpful?'), tap(true, 'Yes'), tap(false, 'No'));
    return box;
  }
  /** Optimistic cancel: the session shows as cancelled at once and rolls back if the server says no. */
  async function cancel(s, btn) {
    btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
    const before = { status: s.status, canCancel: s.canCancel };
    s.status = 'cancelled'; s.canCancel = false; paint();
    const res = await call('csCancel', { bookingId: s.id });
    if (!alive) return;
    if (!res.ok) { Object.assign(s, before); paint(); showToast(`Not cancelled: ${errText(res)}`); return; }
    showToast(`Cancelled your session on ${fmtWhen(s.start)}`);
    load({ quiet: true });
  }

  load();
  return () => { alive = false; };
}

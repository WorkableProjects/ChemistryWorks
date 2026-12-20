// Chem Scheduler admin: its own app (view `csadmin`) for owners, tutors and viewers, laid out like a calendar app.
// Top bar: Today, previous/next, the period title, search, Day/Week/Month/Schedule. Left side: Create, a mini month,
// what to show (open slots, booked sessions, time off), tutors with colours and hours, and the Manage pages.
// Month: click a day to add a slot or time off. Day/Week: click or drag on the grid to add a slot, drag a slot to move it,
// drag its bottom edge to change its length. Clicking anything opens a quick card with its actions.
// Keys: t today, c create, d/w/m/a views, n/p or arrows next/previous, / search, Esc closes.
// Contract testids: csa-root, csa-today, csa-prev, csa-next, csa-title, csa-view-<day|week|month|agenda>, csa-search, csa-create,
// csa-mini, csa-month, csa-day-<yyyy-mm-dd>, csa-timegrid, csa-agenda, csa-ev, csa-pop, csa-create-dialog, csa-slot-form,
// csa-event-form, csa-tab-<calendar|bookings|assignments|people|policies|feed>, csa-bookings, csa-assign, csa-people, csa-policies, csa-feed.

import { h, mount, icon, appSwitcher, appBar } from '../../ui.js';
import { isTutorOnly } from '../../lib/app-nav.js';
import { ensureCss } from '../../lib/css-loader.js';
import { openCommandPalette } from '../widgets/command-palette.js';
import { csStudentCall } from '../../lib/api.js';
import { getUser } from '../../lib/auth.js';
import { load as loadPref, save as savePref } from '../../lib/storage.js';
import { fmtTime, fmtWhen, fmtDay, minutesBetween, localDate, inkFor, PRESET_LENGTHS, isPresetLength, parseClock, clockStr, fmtLength, validateRange, fitsInDay,
  dragStep, snapTo, buildTimes, clampMove, resizeLength, parseWhen, layoutBanners } from '../../lib/cs-time.js';
import { makeSeriesId, splitBlocked, seriesFrom, ATTENDANCE_LABEL, topicMatches } from '../../lib/cs-program.js';
import { logSessionDialog, studentsPage, resourcesPage, analyticsPage, helpPage, onboardingCard, policyProgramFields } from './program.js';
import { workspacePage } from './workspace.js';
import { hoursPage } from './hours.js';
import { MAX_LOCATIONS, MAX_LOCATION_LEN, cleanLocations, canonLocation, isPresetLocation, listProblems, addLocation, moveItem, initialLocation } from './locations.js';

const ERR = {
  forbidden: 'You do not have permission to do that.', not_scheduler: 'This account is not on the Chem Scheduler list. Ask the owner to add you.',
  slot_booked: 'That slot is booked. Move or cancel the booking first.', slot_taken: 'That slot is no longer open.', invalid_time: 'Check the date, time and length.',
  invalid_tutor: 'Pick a tutor from the People list.', last_owner: 'Keep at least one owner.', cannot_remove_self: 'You cannot remove yourself.',
  invalid_discord_id: 'A Discord user ID is a long number.', invalid_email: 'Enter a valid email.', missing_title: 'Give it a name.', invalid_date: 'Check the dates.',
  invalid_slots: 'Add between 1 and 60 slots at a time.', too_many_tutors: 'A session can have up to 10 tutors.',
  already_booked: 'That student is already in that session.', invalid_capacity: 'Max students is 1 to 500, or empty for no limit.',
  capacity_below_booked: 'More students are already booked than that. Raise the limit or move some first.', lead_cannot_leave: 'The lead tutor can\'t leave. Edit the session to change the lead.',
  slot_past: 'That session is over.', too_early: 'Attendance opens when the session starts.', booking_cancelled: 'That booking was cancelled.',
  invalid_attendance: 'Pick Present, Late or Absent.', no_backend_url: 'The scheduler is not connected yet.', invalid_location: 'Pick a location from the list.',
};
const OFFLINE = 'Could not reach the server. Check your connection and try again.';
const errText = (r) => ERR[r.error] || (r.unavailable ? OFFLINE : 'Something went wrong. Try again.');
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const weekStart = (d) => addDays(d, -d.getDay()); // Sunday
const minsOf = (iso) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
const isoAt = (day, mins) => { const d = dateOf(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, mins).toISOString(); };
const fmtMins = (m) => fmtTime(new Date(2000, 0, 1, 0, m));
const hours = (m) => `${Math.round(m / 6) / 10}h`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SNAP = 15; // grid drag step in minutes; hold Alt/Option for 5 (cs-time dragStep)
const LOC_CUSTOM = '__custom';
const LANE_CAP = 4; // sessions shown in one Tutors-view cell before "+N more"
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const HOUR_PX = 64;
const MAX_BULK = 60;
const MAX_TUTORS = 10; // per session: the lead tutor plus up to 9 co-tutors
const COLORS = 8;
const typeName = { holiday: 'Holiday', dayoff: 'Day off', event: 'Event' };
// Event colors (Code.gs CS_EVENT_COLORS). '' = the type's default color.
export const EVENT_COLORS = [['', 'Default'], ['slate', 'Slate'], ['red', 'Red'], ['orange', 'Orange'], ['amber', 'Amber'], ['green', 'Green'],
  ['teal', 'Teal'], ['blue', 'Blue'], ['indigo', 'Indigo'], ['purple', 'Purple'], ['pink', 'Pink']];
const HEX_RE = /^#[0-9a-f]{6}$/i;
const isPreset = (c) => !!c && EVENT_COLORS.some(([k]) => k === c);
/** CSS color for a saved color: a preset name or #rrggbb (Code.gs csColor_), else ''. */
export const colorCss = (c) => (isPreset(c) ? `var(--cs-ev-${c})` : HEX_RE.test(String(c || '')) ? String(c) : '');
const colorClass = (e) => (isPreset(e.color) ? `csa-ec--${e.color}` : HEX_RE.test(String(e.color || '')) ? 'csa-ec--custom' : '');
const evStyle = (e) => (HEX_RE.test(String(e.color || '')) ? `--ec: ${e.color}; --cs-on-fill: ${inkFor(e.color)}` : null);
/** Swatches for the presets plus a custom color well (any hex). value() is '', a preset name or #rrggbb. */
function colorPicker(initial = '', { defaultLabel = 'Default' } = {}) {
  let color = isPreset(initial) || HEX_RE.test(initial) ? initial : '';
  const custom = h('input', { type: 'color', class: 'csa-color csa-color--custom', 'aria-label': 'Custom color', title: 'Custom color',
    value: HEX_RE.test(color) ? color : '#2563eb', dataset: { testid: 'csa-color-custom' } });
  const hex = h('input', { class: 'cs-input csa-hex', maxlength: 7, placeholder: '#rrggbb', 'aria-label': 'Hex color', value: HEX_RE.test(color) ? color : '', dataset: { testid: 'csa-color-hex' } });
  const el = h('div', { class: 'csa-colors', role: 'radiogroup', 'aria-label': 'Color' },
    ...EVENT_COLORS.map(([k, label]) => h('button', { type: 'button', role: 'radio', class: ['csa-color', k ? `csa-ec--${k}` : 'csa-color--default'],
      'aria-checked': String(color === k), 'aria-label': k ? label : defaultLabel, title: k ? label : defaultLabel, dataset: { color: k },
      on: { click: (ev) => { set(k); ev.currentTarget.focus(); } } })),
    custom, hex);
  const lcHex = (v) => String(v || '').trim().toLowerCase();
  function set(v) {
    color = v;
    el.querySelectorAll('button.csa-color').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.color === v)));
    custom.classList.toggle('is-on', HEX_RE.test(v));
    if (HEX_RE.test(v)) { custom.value = v.toLowerCase(); if (lcHex(hex.value) !== v.toLowerCase()) hex.value = v.toLowerCase(); }
  }
  custom.addEventListener('input', () => set(custom.value));
  hex.addEventListener('input', () => { const v = lcHex(hex.value); const full = v.startsWith('#') ? v : `#${v}`; if (HEX_RE.test(full)) set(full); });
  set(color);
  return { el, value: () => color };
}
const safeUrl = (u) => (/^https:\/\/\S+$/i.test(String(u || '')) ? String(u) : '');

export const styles = ['scheduler'];

/** Mount the scheduler app into `host`. */
export function renderSchedulerAdmin(host, ctx, opts = {}) {
  ensureCss('scheduler');
  let data = null;
  let alive = true;
  let page = 'calendar';
  let view = window.matchMedia?.('(max-width: 720px)').matches ? 'agenda' : 'month';
  let lastPaintKey = '';
  let cursor = new Date(); cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
  let miniMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  let query = '';
  let bookingFilter = 'upcoming';
  const show = { open: true, booked: true, off: true };
  const hiddenTutors = new Set();
  let locFilter = ''; // show only sessions in this location ('' = all)
  let pop = null;
  let sideOpen = false;
  const call = (action, payload) => csStudentCall(action, payload, { gasUrl: ctx.config.GAS_WEB_APP_URL });

  // ----- frame -----
  const toasts = h('div', { class: 'cs-toasts', role: 'status', 'aria-live': 'polite' });
  function say(msg, { undo } = {}) {
    const t = h('div', { class: 'cs-toast' }, h('span', {}, msg),
      undo ? h('button', { type: 'button', class: 'csa-toast__undo', on: { click: () => { t.remove(); undo(); } } }, 'Undo') : null);
    toasts.append(t);
    setTimeout(() => t.remove(), undo ? 7000 : 3500);
  }
  const titleText = h('span', {}, 'Chem Scheduler');
  const titleBtn = h('button', { type: 'button', class: 'csa-titlebtn', 'aria-haspopup': 'dialog', title: 'Jump to a date', dataset: { testid: 'csa-jump' },
    on: { click: (e) => {
      if (page !== 'calendar') return;
      if (pop && pop.anchor === e.currentTarget) { closePop(); return; }
      miniMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
      openPop(h('div', { class: 'csa-jump' }, miniCal()), e.currentTarget, { below: true, label: 'Jump to a date', left: true });
    } } }, titleText, h('span', { class: 'csa-titlebtn__caret', 'aria-hidden': 'true' }, icon('down', { size: 16 })));
  const titleEl = h('h1', { class: 'csa-title', 'data-view-title': '', dataset: { testid: 'csa-title' } }, titleBtn);
  const searchIn = h('input', { class: 'cs-input csa-search', type: 'search', placeholder: 'Search students, tutors, or rooms...', 'aria-label': 'Search', dataset: { testid: 'csa-search' },
    on: { input: () => { query = searchIn.value.trim().toLowerCase(); paintBody(); } } });
  const viewBtns = h('div', { class: 'seg csa-views', role: 'group', 'aria-label': 'Calendar view' });
  const navBtns = h('div', { class: 'csa-navbtns' },
    h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'csa-today' }, title: 'Today (T)', on: { click: () => goToday() } }, 'Today'),
    h('span', { class: 'csa-stepper' },
      h('button', { type: 'button', class: 'csa-icon', 'aria-label': 'Previous', title: 'Previous (P)', dataset: { testid: 'csa-prev' }, on: { click: () => step(-1) } }, icon('left', { size: 18 })),
      h('button', { type: 'button', class: 'csa-icon', 'aria-label': 'Next', title: 'Next (N)', dataset: { testid: 'csa-next' }, on: { click: () => step(1) } }, icon('right', { size: 18 }))));
  // v2 frame: icon rail | content (Up-next strip, filter bar, calendar) | inspector.
  const side = h('nav', { class: 'csa-rail', 'aria-label': 'Chem Scheduler pages' });
  const strip = h('section', { class: 'csa-strip', 'aria-label': 'Up next and this week' });
  const onboardHost = h('div', { class: 'csa-onboard' });
  const fbar = h('div', { class: 'csa-fbar', role: 'toolbar', 'aria-label': 'Filters' });
  const insp = h('aside', { class: 'csa-insp', 'aria-label': 'Details', hidden: true });
  const createBtn = h('button', { type: 'button', class: 'csa-create', dataset: { testid: 'csa-create' }, title: 'Create (C)', hidden: true,
    on: { click: () => openCreate({ day: ymd(cursor) }) } }, icon('plus', { size: 18 }), h('span', { class: 'csa-create__label' }, 'Create'));
  const body = h('div', { class: 'csa-main' });
  const meLine = h('p', { class: 'cs-meta csa-me' });
  // Settings gear: a quick-switch menu (all apps, policies, feed link) instead of a bare Apps link.
  const menuItem = (label, ic, testid, onClick) => h('button', { type: 'button', class: 'csa-menuitem', role: 'menuitem', dataset: { testid }, on: { click: () => { closePop(); onClick(); } } }, icon(ic, { size: 16 }), label);
  const back = opts.standalone === false ? null
    : h('button', { type: 'button', class: 'csa-icon csa-gear', 'aria-label': 'Settings and apps', 'aria-haspopup': 'menu', title: 'Settings and apps', dataset: { testid: 'csa-gear' },
      on: { click: (e) => {
        if (pop && pop.anchor === e.currentTarget) { closePop(); return; }
        openPop(h('div', { class: 'csa-menulist', role: 'menu', 'aria-label': 'Settings and apps' },
          data ? h('div', { class: 'csa-menuwho' }, avatar(data.me.email), h('span', {}, h('strong', {}, nameOf(data.me.email)), h('small', {}, `${data.me.email} · ${data.me.role}`))) : null,
          isOwner() ? menuItem('Policies', 'settings', 'csa-tab-policies', () => setPage('policies')) : null,
          canWrite() ? menuItem('Calendar feed link', 'external', 'csa-tab-feed', () => setPage('feed')) : null,
          menuItem(`Command palette (${IS_MAC ? '⌘K' : 'Ctrl+K'})`, 'keyboard', 'csa-open-palette', () => openPalette()),
          menuItem('All apps', 'grid', 'csa-apps', () => ctx.navigate(ctx.__fromApps ? 'apps' : 'landing'))), e.currentTarget, { below: true, label: 'Settings and apps' });
      } } }, icon('settings', { size: 20 }));
  /** Put the signed-in user's Google photo on the menu button (gear stays as a small badge). */
  function paintMe() {
    if (!back || !data) return;
    const email = data.me.email;
    back.classList.add('csa-gear--me');
    back.replaceChildren(avatar(email), h('span', { class: 'csa-gear__badge', 'aria-hidden': 'true' }, icon('settings', { size: 12 })));
    back.setAttribute('aria-label', `${nameOf(email)}: settings and apps`);
  }
  const lockup = h('span', { class: 'csa-brand' },
    h('img', { class: 'cs-page__lockup cs-lockup-light', src: 'assets/brand/cs/cs-lockup.svg', alt: 'Chem Scheduler', width: 160, height: 28 }),
    h('img', { class: 'cs-page__lockup cs-lockup-dark', src: 'assets/brand/cs/cs-lockup-dark.svg', alt: '', width: 160, height: 28 }));
  const menuBtn = h('button', { type: 'button', class: 'csa-icon csa-menu', 'aria-label': 'Show pages', 'aria-expanded': 'false',
    on: { click: () => { sideOpen = !sideOpen; root.classList.toggle('csa--side-open', sideOpen); menuBtn.setAttribute('aria-expanded', String(sideOpen)); } } }, icon('menu', { size: 20 }));
  const top = appBar({ className: 'csa-top', brandClass: 'csa-top__left', actionsClass: 'csa-top__right',
    brand: [menuBtn, lockup, h('div', { class: 'csa-datectl' }, navBtns, titleEl)],
    actions: [viewBtns, searchIn, createBtn,
      opts.standalone === false ? null : appSwitcher({ current: 'cs', role: isTutorOnly() ? 'tutor' : 'teacher', navigate: ctx.navigate }), back] });
  const scrim = h('div', { class: 'csa-scrim', 'aria-hidden': 'true', on: { click: () => menuBtn.click() } });
  const root = h('main', { class: ['cs', 'csa', 'csa-app', 'csa-v2'], dataset: { testid: 'csa-root' } }, top,
    h('div', { class: 'csa-layout' }, side, scrim, h('div', { class: 'csa-content' }, strip, fbar, onboardHost, body), insp), toasts);
  mount(host, root);

  // ----- data helpers -----
  const role = () => data?.me?.role || 'viewer';
  const canWrite = () => role() !== 'viewer';
  const isOwner = () => role() === 'owner';
  const people = () => (data?.people || []);
  const me = () => String(data?.me?.email || '').toLowerCase();
  const lc = (s) => String(s || '').toLowerCase();
  const nameOf = (email) => { const p = people().find((x) => lc(x.email) === lc(email)); return (p && p.name) || String(email || '').split('@')[0]; };
  const tutors = () => people().filter((p) => p.role !== 'viewer');
  const colorOf = (email) => { const i = tutors().findIndex((p) => lc(p.email) === lc(email)); return `csa-c${(i < 0 ? 0 : i) % COLORS}`; };
  const initials = (email) => nameOf(email).split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  // Google profile photo when the tutor has one (saved when they sign in), else colored initials.
  const pictureOf = (email) => {
    const p = people().find((x) => lc(x.email) === lc(email));
    const me = getUser();
    const mine = lc(email) === lc(data?.me?.email) || (me && lc(me.email) === lc(email));
    return (p && p.picture) || (mine && ((me && me.picture) || data?.me?.picture)) || '';
  };
  const avatar = (email) => {
    const pic = pictureOf(email);
    const el = h('span', { class: ['csa-avatar', colorOf(email), pic ? 'has-pic' : ''] }, initials(email));
    if (pic) {
      const img = h('img', { class: 'csa-avatar__img', src: pic, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy', decoding: 'async' });
      img.addEventListener('error', () => { img.remove(); el.classList.remove('has-pic'); });
      el.append(img);
    }
    return el;
  };
  const canEditSlot = (s) => canWrite() && (isOwner() || lc(s.tutor_email) === me());
  const canEditEvent = (e) => canWrite() && (isOwner() || lc(e.tutor_email) === me());
  // A slot is one session: a lead tutor plus up to MAX_TUTORS - 1 co-tutors, and any number of students.
  const bookingsOf = (s) => data.bookings.filter((b) => b.slot_id === s.id && b.status === 'booked');
  const waitingOn = (s) => (data.waitlist || []).filter((w) => w.slot_id === s.id);
  /** A session in the shape the notes dialog wants (same as the workspace). */
  const sessionForLog = (s) => ({ slot: s, log: (data.logs || []).find((l) => l.slot_id === s.id) || null,
    students: bookingsOf(s).map((b) => ({ bookingId: b.id, email: b.student_email, name: b.student_name || b.student_email, topic: b.topic || '', note: b.note || '', attendance: b.attendance || '' })) });
  const tutorsOf = (s) => (s.tutors && s.tutors.length ? s.tutors : [s.tutor_email]).filter(Boolean);
  const hasTutor = (s, email) => tutorsOf(s).some((t) => lc(t) === lc(email));
  const tutorNames = (s) => joinNames(tutorsOf(s).map(nameOf));
  /** "Jayden Martinez" -> "Jayden M." (used on every badge so names never truncate). */
  const shortName = (email) => { const w = nameOf(email).trim().split(/\s+/); return w.length > 1 ? `${w[0]} ${w.at(-1)[0]}.` : w[0]; };
  /** "5:00 PM" -> "5:00p". */
  const shortTime = (iso) => fmtTime(iso).replace(/\s?([AP])M$/i, (_, x) => x.toLowerCase());
  const whoShort = (s) => { const t = tutorsOf(s); return t.length > 1 ? `${shortName(t[0])} +${t.length - 1}` : shortName(t[0]); };
  const studentsLabel = (list) => (list.length === 1 ? list[0].student_name || list[0].student_email : `${list.length} students`);
  /** "Ana", "Ana and Ben", "Ana, Ben and Cy". */
  const joinNames = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
  const capOf = (s) => Number(s.capacity) || 0;
  /** Inline style for a slot's own color (overrides the tutor color). */
  const slotColor = (s) => (colorCss(s.color) ? `--c: ${colorCss(s.color)}` : '');
  const matches = (...parts) => !query || parts.some((p) => lc(p).includes(query));

  function slotVisible(s) {
    if (s.status === 'cancelled' || tutorsOf(s).every((t) => hiddenTutors.has(lc(t)))) return false;
    if (locFilter && lc(s.location) !== lc(locFilter)) return false;
    const list = bookingsOf(s);
    if (list.length ? !show.booked : !show.open) return false;
    return matches(tutorNames(s), s.location, s.title, ...list.flatMap((b) => [b.student_name, b.student_email, b.note]));
  }
  const eventVisible = (e) => show.off && !(e.tutor_email && hiddenTutors.has(lc(e.tutor_email))) && matches(e.title, e.note, e.tutor_email && nameOf(e.tutor_email));
  const slotsOn = (day) => data.slots.filter((s) => localDate(s.start) === day && slotVisible(s)).sort((a, b) => (a.start < b.start ? -1 : 1));
  const eventsOn = (day) => data.events.filter((e) => day >= e.start_date && day <= (e.end_date || e.start_date) && eventVisible(e));
  /** Time off that hides a tutor's slot on a day: a holiday for everyone, or that tutor's day off. */
  const offFor = (day, email) => data.events.find((e) => e.type !== 'event' && day >= e.start_date && day <= (e.end_date || e.start_date)
    && (!e.tutor_email || e.type === 'holiday' || lc(e.tutor_email) === lc(email))) || null;

  /** Time off that hides a session: a holiday for everyone, or a day off for every tutor on it. */
  function offForSlot(s) {
    const day = localDate(s.start);
    const all = offFor(day, '__nobody__');
    if (all) return all;
    const offs = tutorsOf(s).map((t) => offFor(day, t));
    return offs.every(Boolean) ? offs[0] : null;
  }

  /** Problems with a set of proposed slots: overlaps with the same tutor's other slots, and time off. */
  function conflicts(list) {
    const out = [];
    list.forEach((c, i) => {
      const s = new Date(c.start), e = new Date(c.end), who = lc(c.tutor_email || me());
      const clash = data.slots.find((x) => x.id !== c.id && x.status !== 'cancelled' && hasTutor(x, who) && new Date(x.start) < e && new Date(x.end) > s);
      const twin = list.find((x, j) => j !== i && lc(x.tutor_email || me()) === who && new Date(x.start) < e && new Date(x.end) > s);
      const off = offFor(localDate(c.start), who);
      if (clash) out.push(`${fmtWhen(c.start)}: ${nameOf(who)} already has a slot at ${fmtTime(clash.start)}.`);
      else if (twin && list.indexOf(twin) > i) out.push(`${fmtWhen(c.start)}: two of the new slots overlap.`);
      if (off) out.push(`${fmtWhen(c.start)}: on ${off.title} (${typeName[off.type] || off.type}). Students will not see it.`);
    });
    return [...new Set(out)];
  }

  // ----- tutor program (program.js, workspace.js, hours.js) -----
  const marking = new Set();
  const programEnv = {
    ctx, call, say, errText,
    data: () => data, reload: () => load({ quiet: true }), isOwner: () => isOwner(), canWrite: () => canWrite(), nameOf: (e) => nameOf(e), avatar: (e) => avatar(e),
    dialog: (o) => dialog(o), field: (l, c, hint) => field(l, c, hint), setPage: (id) => setPage(id),
    setProfile: (p) => { if (data) data.profile = p; paintOnboarding(); },
    markDone: (id) => markDone(id), dismissOnboarding: () => saveOnboarding({ dismissed: true }),
  };
  /** Save the tutor's checklist state; the card updates at once and rolls back if the server says no. */
  async function saveOnboarding(patch) {
    if (!data || !data.profile) return;
    const prev = data.profile.onboarding || { dismissed: false, done: [] };
    const next = { dismissed: patch.dismissed === undefined ? prev.dismissed === true : patch.dismissed, done: patch.done || prev.done || [] };
    data.profile.onboarding = next; paintOnboarding();
    const r = await call('csSaveProfile', { onboarding: next });
    if (!alive) return;
    if (!r.ok) { data.profile.onboarding = prev; paintOnboarding(); say(errText(r)); }
  }
  function markDone(id) {
    const ob = data && data.profile && data.profile.onboarding;
    if (!ob || ob.dismissed || (ob.done || []).includes(id) || marking.has(id)) return;
    marking.add(id);
    saveOnboarding({ done: [...(ob.done || []), id] }).finally(() => marking.delete(id));
  }
  function paintOnboarding() {
    const show = data && (page === 'calendar' || page === 'workspace');
    const card = show ? onboardingCard(programEnv) : null;
    mount(onboardHost, card);
  }

  // ----- load / act -----
  async function load({ quiet = false } = {}) {
    if (!quiet || !data) mount(body, skeleton());
    const r = await call('csListAll');
    if (!alive) return;
    if (!r.ok) {
      mount(body, h('div', { class: 'cs-empty' }, h('p', {}, errText(r)), h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: () => load() } }, 'Try again')));
      return;
    }
    data = r.data;
    paint();
  }
  async function act(btn, action, payload, okMsg, extra) {
    if (btn) { btn.setAttribute('aria-busy', 'true'); btn.disabled = true; }
    const r = await call(action, payload);
    if (btn && btn.isConnected) { btn.removeAttribute('aria-busy'); btn.disabled = false; }
    if (!r.ok) { say(errText(r)); return null; }
    if (okMsg) say(okMsg, extra);
    await load({ quiet: true });
    return r;
  }
  const skeleton = () => h('div', { class: 'csa-skel', 'aria-busy': 'true', 'aria-label': 'Loading' }, ...Array.from({ length: 35 }, () => h('span')));

  // ----- painting -----
  function paint() {
    if (!data) return;
    meLine.textContent = `${data.me.email} · ${data.me.role}`;
    paintMe();
    paintViews(); paintSide(); paintBody();
    if (data.profile && data.slots.some((x) => lc(x.tutor_email) === me() && x.status !== 'cancelled')) markDone('slot');
    paintOnboarding();
  }
  function paintViews() {
    const onCal = page === 'calendar';
    navBtns.hidden = !onCal; viewBtns.hidden = !onCal; strip.hidden = !onCal; fbar.hidden = !onCal;
    titleBtn.disabled = !onCal;
    if (canWrite()) createBtn.hidden = false; else createBtn.remove();
    mount(viewBtns, ...[['day', 'Day', 'D'], ['week', 'Week', 'W'], ['month', 'Month', 'M'], ['agenda', 'Schedule', 'A'], ['tutors', 'Tutors', 'U']].map(([id, label, key]) =>
      h('button', { type: 'button', class: 'seg__btn', 'aria-pressed': String(view === id), title: `${label} (${key})`, dataset: { testid: `csa-view-${id}` },
        on: { click: () => setView(id) } }, label)));
  }
  function paintTitle() {
    if (page !== 'calendar') { titleText.textContent = { bookings: 'Bookings', assignments: 'Assignments', people: 'People', policies: 'Policies', feed: 'Calendar feed', workspace: 'Workspace', students: isOwner() ? 'Students' : 'My students',
      hours: 'Volunteer hours', resources: 'Resources', analytics: 'Analytics', help: 'Help' }[page]; return; }
    if (view === 'day') titleText.textContent = cursor.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    else if (view === 'week' || view === 'tutors') {
      const a = weekStart(cursor), b = addDays(a, 6);
      titleText.textContent = a.getMonth() === b.getMonth() ? `${MONTHS[a.getMonth()]} ${a.getFullYear()}`
        : `${MONTHS[a.getMonth()].slice(0, 3)} – ${MONTHS[b.getMonth()].slice(0, 3)} ${b.getFullYear()}`;
    } else titleText.textContent = `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;
  }
  function paintBody() {
    if (!data) return;
    closePop();
    paintTitle();
    const pages = { calendar: calendarPage, bookings, assignments, people: peopleView, policies, feed, workspace: () => workspacePage(programEnv), students: () => studentsPage(programEnv),
      hours: () => hoursPage(programEnv), resources: () => resourcesPage(programEnv), analytics: () => analyticsPage(programEnv), help: () => helpPage(programEnv) };
    const prevKey = lastPaintKey;
    lastPaintKey = `${page}|${view}|${cursor.getTime()}`;
    const fwd = prevKey && prevKey.split('|')[0] === page && Number(prevKey.split('|')[2]) < cursor.getTime();
    const next = (pages[page] || calendarPage)();
    // Animate only real navigation (page, view or date change), never a background refresh.
    if (prevKey !== lastPaintKey && next instanceof Element) {
      const dir = !prevKey || prevKey.split('|').slice(0, 2).join() !== `${page},${view}` ? 'csa-enter' : fwd ? 'csa-enter--next' : 'csa-enter--prev';
      next.classList.add('csa-enter', dir);
      next.addEventListener('animationend', () => next.classList.remove('csa-enter', 'csa-enter--next', 'csa-enter--prev'), { once: true });
    }
    mount(body, next);
  }
  function setView(id) { view = id; page = 'calendar'; paintViews(); paintSide(); paintBody(); }
  function setPage(id) { page = id; if (sideOpen) menuBtn.click(); paintViews(); paintSide(); paintBody(); paintOnboarding(); }
  function goToday() { const n = new Date(); cursor = new Date(n.getFullYear(), n.getMonth(), n.getDate()); miniMonth = new Date(n.getFullYear(), n.getMonth(), 1); paintSide(); paintBody(); }
  function step(dir) {
    if (view === 'month') cursor = new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1);
    else cursor = addDays(cursor, dir * (view === 'week' || view === 'tutors' ? 7 : view === 'agenda' ? 14 : 1));
    miniMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    paintSide(); paintBody();
  }

  // ----- side panel -----
  function paintSide() {
    const wk = weekStart(new Date()), wkEnd = addDays(wk, 7);
    const load7 = (email) => {
      const list = data.slots.filter((s) => s.status !== 'cancelled' && hasTutor(s, email) && new Date(s.start) >= wk && new Date(s.start) < wkEnd);
      const booked = list.filter((s) => bookingsOf(s).length);
      return { mins: list.reduce((n, s) => n + minutesBetween(s.start, s.end), 0), booked: booked.length, bookedMins: booked.reduce((n, s) => n + minutesBetween(s.start, s.end), 0) };
    };
    // Filters are toggle pills; tutors are toggles with their colour, name and a weekly-hours bar (booked share of slot time).
    const pill = (key, label, cls) => h('button', { type: 'button', class: ['toggle-pill', 'csa-pill', cls], 'aria-pressed': String(show[key]), dataset: { testid: `csa-show-${key}` },
      on: { click: (e) => { show[key] = !show[key]; e.currentTarget.setAttribute('aria-pressed', String(show[key])); paintStrip(); paintBody(); } } }, h('span', { class: 'toggle-pill__dot', 'aria-hidden': 'true' }), label);
    const pageBtn = (id, label, ic, badge) => h('button', { type: 'button', class: 'csa-nav', 'aria-current': page === id ? 'page' : null, dataset: { testid: `csa-tab-${id}` },
      on: { click: () => setPage(id) } }, h('span', { class: 'csa-nav__icon' }, icon(ic, { size: 20 }),
      badge ? h('span', { class: 'csa-nav__badge cs-num', 'aria-label': `${badge} to check` }, String(badge)) : null), h('span', { class: 'csa-nav__label' }, label));
    mount(side,
      pageBtn('calendar', 'Calendar', 'calendar'), pageBtn('bookings', 'Bookings', 'list', flaggedCount()),
      canWrite() ? [pageBtn('workspace', 'Workspace', 'pencil'), pageBtn('students', isOwner() ? 'Students' : 'My students', 'user'), pageBtn('hours', 'Hours', 'clock')] : null,
      pageBtn('resources', 'Resources', 'book'),
      isOwner() ? [pageBtn('analytics', 'Analytics', 'chart'), pageBtn('assignments', 'Assignments', 'layers'), pageBtn('people', 'People', 'user')] : null,
      pageBtn('help', 'Help', 'info'),
      h('span', { class: 'csa-rail__spacer' }), meLine);
    // Filter bar: toggle pills, then one chip per tutor (accent dot, short name, weekly hours ring). Click a chip to hide or show that tutor.
    mount(fbar,
      h('div', { class: 'csa-pills', role: 'group', 'aria-label': 'Show on the calendar' },
        pill('open', 'Open', 'csa-pill--open'), pill('booked', 'Booked', 'csa-pill--booked'), pill('off', 'Holidays', 'csa-pill--off')),
      tutors().length ? h('div', { class: 'csa-tutors', role: 'group', 'aria-label': 'Tutors this week' },
        ...tutors().map((p) => {
          const w = load7(p.email);
          const on = !hiddenTutors.has(lc(p.email));
          const pct = w.mins ? Math.round((w.bookedMins / w.mins) * 100) : 0;
          return h('button', { type: 'button', class: ['csa-tutor', colorOf(p.email)], 'aria-pressed': String(on), dataset: { testid: 'csa-tutor' },
            title: `${p.name || p.email}: ${hours(w.mins)} of slots this week, ${w.booked} booked`,
            'aria-label': `${p.name || p.email}: ${hours(w.mins)} of slots this week, ${w.booked} booked. ${on ? 'Shown' : 'Hidden'} on the calendar.`,
            on: { click: () => { if (on) hiddenTutors.add(lc(p.email)); else hiddenTutors.delete(lc(p.email)); paintSide(); paintBody(); } } },
          h('span', { class: 'csa-tutor__ring', style: `--p: ${pct}`, 'aria-hidden': 'true' }, avatar(p.email)),
          h('span', { class: 'csa-tutor__name' }, shortName(p.email)),
          h('span', { class: 'csa-tutor__load cs-num', 'aria-hidden': 'true' }, hours(w.mins)));
        })) : null,
      locationFilter());
    paintStrip();
  }
  /** "All locations" list in the filter bar; only when sessions use two or more different locations. */
  function locationFilter() {
    const seen = new Map();
    for (const s of data.slots) if (s.status !== 'cancelled' && String(s.location || '').trim() && !seen.has(lc(s.location.trim()))) seen.set(lc(s.location.trim()), s.location.trim());
    const names = [...seen.values()].sort((a, b) => a.localeCompare(b));
    if (locFilter && !seen.has(lc(locFilter))) locFilter = '';
    if (names.length < 2) return null;
    const sel = h('select', { class: 'cs-select csa-locfilter', 'aria-label': 'Filter by location', dataset: { testid: 'csa-loc-filter' },
      on: { change: () => { locFilter = sel.value; paintBody(); } } }, h('option', { value: '' }, 'All locations'), ...names.map((n) => h('option', { value: n }, n)));
    sel.value = locFilter;
    return sel;
  }
  /** Up-next strip: the next three booked sessions, then this week's coverage (open, booked, hours). */
  function paintStrip() {
    const now = Date.now();
    const next = data.slots.filter((x) => x.status !== 'cancelled' && new Date(x.end) > now && bookingsOf(x).length && !offForSlot(x))
      .sort((a, b) => (a.start < b.start ? -1 : 1)).slice(0, 3);
    const wk = weekStart(new Date()), wkEnd = addDays(wk, 7);
    const week = data.slots.filter((x) => x.status !== 'cancelled' && new Date(x.start) >= wk && new Date(x.start) < wkEnd && !offForSlot(x));
    const booked = week.filter((x) => bookingsOf(x).length).length;
    const mins = week.reduce((n, x) => n + minutesBetween(x.start, x.end), 0);
    const until = (iso) => {
      const m = Math.round((new Date(iso) - now) / 60000);
      if (m <= 0) return 'in progress';
      if (m < 60) return `in ${m} min`;
      if (m < 24 * 60) return `in ${Math.round(m / 60)} h`;
      return fmtDay(localDate(iso));
    };
    mount(strip,
      h('div', { class: 'csa-strip__next' },
        h('h2', { class: 'csa-strip__title' }, 'Up next'),
        next.length ? h('ol', { class: 'csa-upnext' }, ...next.map((x) => {
          const list = bookingsOf(x);
          return h('li', {}, h('button', { type: 'button', class: ['csa-upnext__card', colorOf(x.tutor_email)], style: slotColor(x) || null, dataset: { testid: 'csa-upnext' },
            'aria-label': `Booked: ${studentsLabel(list)}, ${fmtWhen(x.start)}, with ${tutorNames(x)}${x.location ? `, ${x.location}` : ''}`,
            on: { click: (e) => openPop(slotCard(x), e.currentTarget) } },
          h('span', { class: 'csa-upnext__when cs-num' }, shortTime(x.start), h('small', {}, until(x.start))),
          h('span', { class: 'csa-upnext__who' }, h('strong', {}, studentsLabel(list)), h('span', {}, `with ${whoShort(x)}${x.location ? ` · ${x.location}` : ''}`))));
        })) : h('p', { class: 'cs-meta csa-upnext__none' }, 'No booked sessions coming up.')),
      h('dl', { class: 'csa-stats' },
        h('div', { class: 'csa-stat' }, h('dt', {}, 'Open this week'), h('dd', { class: 'cs-num' }, String(week.length - booked))),
        h('div', { class: 'csa-stat' }, h('dt', {}, 'Booked'), h('dd', { class: 'cs-num' }, String(booked))),
        h('div', { class: 'csa-stat' }, h('dt', {}, 'Tutor hours'), h('dd', { class: 'cs-num' }, hours(mins)))));
  }
  const flaggedCount = () => data.bookings.filter((b) => b.flagged && b.status === 'booked' && new Date(b.end) > Date.now()).length;

  function miniCal() {
    const first = weekStart(miniMonth);
    const today = ymd(new Date());
    const busy = new Set(data.slots.filter((s) => s.status !== 'cancelled').map((s) => localDate(s.start)));
    const cells = Array.from({ length: 42 }, (_, i) => addDays(first, i));
    const sel = ymd(cursor);
    return h('div', { class: 'csa-mini', dataset: { testid: 'csa-mini' } },
      h('div', { class: 'csa-mini__head' }, h('strong', {}, `${MONTHS[miniMonth.getMonth()]} ${miniMonth.getFullYear()}`),
        h('span', {},
          h('button', { type: 'button', class: 'csa-icon csa-icon--sm', 'aria-label': 'Previous month', on: { click: (e) => { miniMonth = new Date(miniMonth.getFullYear(), miniMonth.getMonth() - 1, 1); e.currentTarget.closest('.csa-mini').replaceWith(miniCal()); } } }, icon('left', { size: 14 })),
          h('button', { type: 'button', class: 'csa-icon csa-icon--sm', 'aria-label': 'Next month', on: { click: (e) => { miniMonth = new Date(miniMonth.getFullYear(), miniMonth.getMonth() + 1, 1); e.currentTarget.closest('.csa-mini').replaceWith(miniCal()); } } }, icon('right', { size: 14 })))),
      h('div', { class: 'csa-mini__grid' },
        ...WD.map((d) => h('span', { class: 'csa-mini__wd', 'aria-hidden': 'true' }, d[0])),
        ...cells.map((d) => {
          const k = ymd(d);
          return h('button', { type: 'button', class: ['csa-mini__day', d.getMonth() !== miniMonth.getMonth() ? 'is-out' : '', busy.has(k) ? 'has-items' : ''],
            'aria-label': d.toDateString(), 'aria-current': k === today ? 'date' : null, 'aria-pressed': String(k === sel),
            on: { click: () => { closePop(); cursor = d; if (view === 'agenda') view = 'day'; page = 'calendar'; paintViews(); paintSide(); paintBody(); } } }, String(d.getDate()));
        })));
  }

  // ----- calendar views -----
  function calendarPage() {
    if (query && view !== 'agenda') return agendaView(true);
    return { month: monthView, week: () => timeGrid(7), day: () => timeGrid(1), agenda: () => agendaView(false), tutors: tutorsView }[view]();
  }

  // Slot badge: "5:00p · Jayden M." Open = dashed outline + hollow dot; booked = solid fill + check + student and topic.
  const chipFor = (s) => {
    const list = bookingsOf(s);
    const blocked = !!offForSlot(s);
    const booked = list.length > 0;
    const topic = list.length === 1 && list[0].note ? ` · ${list[0].note}` : '';
    const label = s.title || (booked ? `${studentsLabel(list)}${topic}` : whoShort(s));
    return h('button', { type: 'button', class: ['csa-chip', colorOf(s.tutor_email), booked ? 'is-booked' : 'is-open', blocked ? 'is-blocked' : ''], dataset: { testid: 'csa-ev', id: s.id },
      style: slotColor(s) || null, title: `${shortTime(s.start)} · ${label}`,
      'aria-label': `${booked ? `Booked: ${studentsLabel(list)}${topic}` : 'Open slot'}${s.title ? ` (${s.title})` : ''}, ${fmtWhen(s.start)}, ${tutorNames(s)}${blocked ? ', on time off' : ''}`,
      on: { click: (e) => { e.stopPropagation(); openPop(slotCard(s), e.currentTarget); } } },
    booked ? h('span', { class: 'csa-chip__icon', 'aria-hidden': 'true' }, icon('check', { size: 10 })) : h('span', { class: 'csa-chip__dot', 'aria-hidden': 'true' }),
    h('span', { class: 'csa-chip__time' }, `${shortTime(s.start)} ·`),
    h('span', { class: 'csa-chip__text' }, label));
  };
  /** Pastel kind for an event: holidays and days off amber, exams/finals red, other events violet; a saved colour wins. */
  const evKind = (e) => (e.type !== 'event' ? 'holiday' : /\b(final|finals|exam|exams|test|midterm)\b/i.test(e.title) ? 'exam' : 'event');
  const barFor = (e, day) => h('button', { type: 'button', class: ['csa-bar', `csa-bar--${e.type}`, `csa-bar--${evKind(e)}`, colorClass(e), day > e.start_date ? 'is-cont' : '', day < (e.end_date || e.start_date) ? 'is-more' : ''], style: evStyle(e),
    dataset: { testid: 'csa-ev' }, 'aria-label': `${typeName[e.type] || 'Event'}: ${e.title}${e.end_date && e.end_date !== e.start_date ? `, ${fmtDay(e.start_date)} to ${fmtDay(e.end_date)}` : ''}${e.tutor_email ? `, ${nameOf(e.tutor_email)}` : ''}`,
    on: { click: (ev) => { ev.stopPropagation(); openPop(eventCard(e), ev.currentTarget); } } },
  e.start_time ? h('b', { class: 'csa-bar__time' }, `${e.start_time} `) : null, e.title, e.tutor_email && e.type === 'dayoff' ? h('span', { class: 'csa-bar__who' }, ` · ${shortName(e.tutor_email)}`) : null);

  /** Multi-day (and one-day) events for a run of days as continuous banners: [{ e, from, to, lane, contFrom, contTo }] (cs-time layoutBanners). */
  const bannersFor = (keys) => layoutBanners(data.events.filter(eventVisible), keys);
  const bannerEl = (b, keys) => {
    const el = barFor(b.e, keys[b.from]);
    el.classList.toggle('is-more', b.contTo || (b.e.end_date || b.e.start_date) > keys[b.to]);
    el.classList.toggle('is-cont', b.contFrom);
    el.classList.add('csa-banner');
    el.style.gridColumn = `${b.from + 1} / ${b.to + 2}`;
    el.style.gridRow = String(b.lane + 1);
    return el;
  };

  function monthView() {
    const firstOfMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const start = weekStart(firstOfMonth);
    const lastOfMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    const nRows = Math.max(5, Math.ceil((Math.round((lastOfMonth - start) / 86400000) + 1) / 7));
    const today = ymd(new Date());
    const now = new Date(); const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const cells = Array.from({ length: nRows * 7 }, (_, i) => addDays(start, i));
    return h('div', { class: 'csa-month', style: `--rows: ${nRows}`, role: 'grid', 'aria-label': `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`, dataset: { testid: 'csa-month' } },
      h('div', { class: 'csa-month__head', role: 'row' }, ...WD.map((d) => h('div', { role: 'columnheader', class: 'csa-month__wd' }, d))),
      ...Array.from({ length: nRows }, (_, r) => {
        const days = cells.slice(r * 7, r * 7 + 7);
        const keys = days.map(ymd);
        const banners = bannersFor(keys);
        const nLanes = banners.reduce((m, b) => Math.max(m, b.lane + 1), 0);
        const lanesAt = keys.map((_, i) => banners.filter((b) => b.from <= i && b.to >= i).reduce((m, b) => Math.max(m, b.lane + 1), 0));
        return h('div', { class: 'csa-month__row', role: 'row', style: `--lanes: ${nLanes}` },
          ...days.map((d, i) => {
            const k = keys[i];
            const sl = slotsOn(k);
            const limit = 3; // rows grow to fit banners + three badges
            const extra = sl.length - limit;
            const shown = extra > 0 ? sl.slice(0, limit - 1) : sl;
            const past = d < todayDate;
            const off = data.events.some((e) => e.type !== 'event' && !e.tutor_email && k >= e.start_date && k <= (e.end_date || e.start_date));
            const live = sl.filter((x) => !offForSlot(x));
            const nBooked = live.filter((x) => bookingsOf(x).length).length;
            const newHere = () => { if (canWrite()) openCreate({ day: k }); else { cursor = d; setView('day'); } };
            return h('div', { class: ['csa-day', d.getMonth() !== cursor.getMonth() ? 'is-out' : '', past ? 'is-past' : '', off ? 'is-off' : ''],
              role: 'gridcell', dataset: { testid: `csa-day-${k}`, date: k }, 'aria-current': k === today ? 'date' : null,
              on: { click: (e) => { if (e.target === e.currentTarget || e.target.classList.contains('csa-day__items')) newHere(); } } },
            h('div', { class: 'csa-day__top' },
              h('button', { type: 'button', class: 'csa-day__num', 'aria-label': `${d.toDateString()}, open day view`,
                on: { click: () => { cursor = d; setView('day'); } } }, d.getDate() === 1 ? `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}` : String(d.getDate())),
              live.length ? h('span', { class: 'csa-day__meter', title: `${live.length - nBooked} open, ${nBooked} booked`, 'aria-hidden': 'true' },
                h('span', { class: 'is-booked', style: `flex: ${nBooked}` }), h('span', { class: 'is-open', style: `flex: ${live.length - nBooked}` })) : null,
              canWrite() ? h('span', { class: 'csa-day__quick' },
                h('button', { type: 'button', class: 'csa-day__add csa-day__off', 'aria-label': `Block off ${fmtDay(k)}`, title: 'Block off this day', dataset: { testid: 'csa-quick-off' }, on: { click: () => openCreate({ day: k, off: true }) } }, icon('minus', { size: 14 })),
                h('button', { type: 'button', class: 'csa-day__add', 'aria-label': `Add an open slot on ${fmtDay(k)}`, title: 'Add an open slot', dataset: { testid: 'csa-quick-add' }, on: { click: () => openCreate({ day: k }) } }, icon('plus', { size: 14 }))) : null),
            h('div', { class: 'csa-day__items', style: `--lanes-here: ${lanesAt[i]}` }, ...shown.map(chipFor),
              extra > 0 ? h('button', { type: 'button', class: 'csa-more', on: { click: () => { cursor = d; setView('day'); } } }, `+${extra + 1} more`) : null));
          }),
          banners.length ? h('div', { class: 'csa-banners' }, ...banners.map((b) => bannerEl(b, keys))) : null);
      }));
  }

  /** Tutors view: one row per tutor, one column per day of the week. Shows coverage gaps and who is busy at a glance. */
  function tutorsView() {
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart(cursor), i));
    const keys = days.map(ymd);
    const today = ymd(new Date());
    const list = tutors().filter((p) => !hiddenTutors.has(lc(p.email)));
    if (!list.length) return h('div', { class: 'cs-empty csa-empty' }, h('p', {}, 'No tutors to show.'), isOwner() ? h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: () => setPage('people') } }, 'Add tutors under People') : null);
    const banners = bannersFor(keys);
    return h('div', { class: 'csa-lanes', role: 'grid', 'aria-label': 'Tutors this week', style: `--lanes: ${banners.reduce((m, b) => Math.max(m, b.lane + 1), 0)}`, dataset: { testid: 'csa-lanes' } },
      h('div', { class: 'csa-lanes__row csa-lanes__head', role: 'row' }, h('div', { class: 'csa-lanes__corner', role: 'columnheader' }, 'Tutor'),
        ...days.map((d, i) => h('div', { role: 'columnheader', class: 'csa-lanes__day', 'aria-current': keys[i] === today ? 'date' : null },
          h('span', {}, WD[d.getDay()]), h('button', { type: 'button', class: 'csa-tg__num', 'aria-label': `${d.toDateString()}, open day view`, on: { click: () => { cursor = d; setView('day'); } } }, String(d.getDate()))))),
      banners.length ? h('div', { class: 'csa-lanes__row csa-lanes__events', role: 'row' }, h('div', { class: 'csa-lanes__corner cs-meta', role: 'rowheader' }, 'Events'),
        h('div', { class: 'csa-lanes__banners', role: 'gridcell' }, ...banners.map((b) => bannerEl(b, keys)))) : null,
      ...list.map((p) => {
        let mins = 0;
        const cells = keys.map((k) => {
          const sl = slotsOn(k).filter((x) => hasTutor(x, p.email));
          mins += sl.reduce((n, x) => n + minutesBetween(x.start, x.end), 0);
          const off = offFor(k, p.email);
          return h('div', { class: ['csa-lanes__cell', off ? 'is-off' : '', k < today ? 'is-past' : ''], role: 'gridcell', 'aria-label': `${p.name || p.email}, ${fmtDay(k)}: ${sl.length ? `${sl.length} slot${sl.length === 1 ? '' : 's'}` : off ? off.title : 'nothing'}` },
            ...sl.slice(0, sl.length > LANE_CAP ? LANE_CAP - 1 : sl.length).map(chipFor),
            sl.length > LANE_CAP ? h('button', { type: 'button', class: 'csa-lanes__more', 'aria-label': `${sl.length - LANE_CAP + 1} more for ${p.name || p.email} on ${fmtDay(k)}, open day view`,
              dataset: { testid: 'csa-lanes-more' }, on: { click: () => { cursor = dateOf(k); setView('day'); } } }, `+${sl.length - LANE_CAP + 1} more`) : null,
            !sl.length && canWrite() && (isOwner() || lc(p.email) === me()) && !off ? h('button', { type: 'button', class: 'csa-lanes__add', 'aria-label': `Add a slot for ${p.name || p.email} on ${fmtDay(k)}`, on: { click: () => openCreate({ day: k }) } }, icon('plus', { size: 14 })) : null);
        });
        return h('div', { class: ['csa-lanes__row', colorOf(p.email)], role: 'row' },
          h('div', { class: 'csa-lanes__who', role: 'rowheader' }, avatar(p.email), h('span', {}, h('strong', {}, shortName(p.email)), h('small', { class: 'cs-num' }, `${hours(mins)} this week`))),
          ...cells);
      }));
  }

  function timeGrid(n) {
    const days = n === 7 ? Array.from({ length: 7 }, (_, i) => addDays(weekStart(cursor), i)) : [cursor];
    const keys = days.map(ymd);
    const inView = data.slots.filter((s) => s.status !== 'cancelled' && keys.includes(localDate(s.start)));
    let first = 7, last = 19;
    for (const s of inView) { first = Math.min(first, Math.floor(minsOf(s.start) / 60)); last = Math.max(last, Math.ceil((minsOf(s.start) + minutesBetween(s.start, s.end)) / 60)); }
    last = Math.min(24, Math.max(last, first + 1));
    const today = ymd(new Date());
    const nowMins = minsOf(new Date().toISOString());
    const allBanners = bannersFor(keys);
    const anyAllDay = allBanners.length > 0;
    const gridStyle = `--days: ${n}; --first: ${first}; --hours: ${last - first}; --hour: ${HOUR_PX}px`;
    const grid = h('div', { class: 'csa-tg', style: gridStyle, dataset: { testid: 'csa-timegrid' } },
      h('div', { class: 'csa-tg__corner' }),
      ...days.map((d, i) => h('div', { class: 'csa-tg__head', 'aria-current': keys[i] === today ? 'date' : null },
        h('span', {}, WD[d.getDay()].toUpperCase()),
        h('button', { type: 'button', class: 'csa-tg__num', 'aria-label': `${d.toDateString()}, open day view`, on: { click: () => { cursor = d; setView('day'); } } }, String(d.getDate())))),
      anyAllDay ? h('div', { class: 'csa-tg__alllabel cs-meta' }, 'All day') : null,
      anyAllDay ? h('div', { class: 'csa-tg__allday', style: `--days: ${n}` }, ...allBanners.map((b) => bannerEl(b, keys))) : null,
      h('div', { class: 'csa-tg__hours', 'aria-hidden': 'true' }, ...Array.from({ length: last - first }, (_, i) => h('div', { class: 'csa-tg__hour' }, i ? fmtMins((first + i) * 60).replace(':00', '') : ''))),
      ...keys.map((k) => {
        const col = h('div', { class: ['csa-tg__col', k < today ? 'is-past' : '', offFor(k, '__nobody__') ? 'is-off' : ''], dataset: { date: k }, role: 'group', 'aria-label': fmtDay(k) });
        if (k === today && nowMins >= first * 60 && nowMins <= last * 60) {
          col.append(h('div', { class: 'csa-tg__pastfill', style: `--m: ${nowMins - first * 60}` }), h('div', { class: 'csa-now', style: `--m: ${nowMins - first * 60}`, 'aria-hidden': 'true' }));
        }
        for (const s of slotsOn(k)) col.append(blockFor(s, first));
        return col;
      }));
    grid.addEventListener('pointerdown', (e) => onGridDown(e, grid, first, last));
    const wrap = h('div', { class: 'csa-tgwrap' }, grid);
    requestAnimationFrame(() => { // start scrolled near the afternoon tutoring block
      const target = Math.max(0, (Math.min(...inView.map((s) => minsOf(s.start)), 14 * 60) / 60 - first - 1) * HOUR_PX);
      wrap.scrollTop = target;
    });
    return wrap;
  }
  function blockFor(s, first) {
    const list = bookingsOf(s);
    const b = list[0];
    const blocked = !!offForSlot(s);
    const dur = minutesBetween(s.start, s.end);
    const editable = canEditSlot(s) && !b;
    return h('div', { class: ['csa-block', colorOf(s.tutor_email), b ? 'is-booked' : 'is-open', blocked ? 'is-blocked' : '', editable ? 'is-draggable' : '', dur < 40 ? 'is-short' : ''],
      style: `--start: ${minsOf(s.start) - first * 60}; --dur: ${dur}${slotColor(s) ? `; ${slotColor(s)}` : ''}`, tabindex: '0', role: 'button', dataset: { testid: 'csa-ev', id: s.id },
      'aria-label': `${b ? `Booked: ${studentsLabel(list)}` : 'Open slot'}${s.title ? ` (${s.title})` : ''}, ${fmtWhen(s.start)}, ${dur} minutes, ${tutorNames(s)}${s.location ? `, ${s.location}` : ''}`,
      on: { keydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPop(slotCard(s), e.currentTarget); } } } },
    h('strong', { class: 'csa-block__title' }, s.title ? `${s.title}${b ? ` · ${studentsLabel(list)}` : ''}` : b ? studentsLabel(list) : `Open · ${whoShort(s)}`),
    h('span', { class: 'csa-block__meta' }, `${fmtTime(s.start)} – ${fmtTime(s.end)}${s.location ? ` · ${s.location}` : ''}`),
    b ? h('span', { class: 'csa-block__meta' }, `${tutorNames(s)}${list.length === 1 && b.note ? ` · ${b.note}` : ''}`) : null,
    editable ? h('span', { class: 'csa-block__grip', 'aria-hidden': 'true' }) : null);
  }

  // Pointer work on the time grid: drag on empty space to draw a new slot, drag a slot to move it, drag its grip to resize.
  function onGridDown(e, grid, first, last) {
    if (e.button !== 0 || e.target.closest('.csa-tg__head, .csa-tg__allday, button')) return;
    const col = e.target.closest('.csa-tg__col');
    if (!col) return;
    const blockEl = e.target.closest('.csa-block');
    const s = blockEl ? data.slots.find((x) => x.id === blockEl.dataset.id) : null;
    const mode = s ? (e.target.classList.contains('csa-block__grip') ? 'resize' : 'move') : 'create';
    if (mode === 'create' && !canWrite()) return;
    const y0 = e.clientY, x0 = e.clientX;
    const gridMins = (last - first) * 60;
    // Alt/Option while dragging snaps to 5 minutes instead of 15 (for odd times like 3:10 to 4:25).
    const minAt = (clientY, c = col, step = SNAP) => {
      const r = c.getBoundingClientRect();
      return Math.max(0, Math.min(gridMins, snapTo((clientY - r.top) / HOUR_PX * 60, step)));
    };
    const startMin = minAt(y0, col, dragStep(e.altKey));
    const sDur = s ? minutesBetween(s.start, s.end) : 0;
    const sStart = s ? minsOf(s.start) - first * 60 : 0;
    const grab = s ? minAt(y0, col, 5) - sStart : 0;
    let moved = false;
    let ghost = null;
    let target = { col, start: startMin, dur: 30 };
    const draggable = s && canEditSlot(s) && !bookingsOf(s).length;
    const onMove = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (s && !draggable) return;
      moved = true;
      ev.preventDefault();
      if (mode === 'create') {
        const step = dragStep(ev.altKey || e.altKey);
        const m = minAt(ev.clientY, col, step);
        const a = Math.min(startMin, m), b = Math.max(startMin, m);
        target = { col, start: a, dur: Math.max(step, b - a) };
        if (!ghost) { ghost = h('div', { class: 'csa-block csa-ghost', 'aria-hidden': 'true' }); col.append(ghost); }
        ghost.style.cssText = `--start: ${target.start}; --dur: ${target.dur}`;
        ghost.textContent = `${fmtMins(first * 60 + target.start)} – ${fmtMins(first * 60 + target.start + target.dur)}`;
      } else if (mode === 'move') {
        const over = document.elementsFromPoint(ev.clientX, ev.clientY).find((el) => el.classList?.contains('csa-tg__col')) || target.col;
        const step = dragStep(ev.altKey);
        const st = clampMove(minAt(ev.clientY, over, 5) - grab, sDur, gridMins);
        target = { col: over, start: clampMove(snapTo(st, step), sDur, gridMins), dur: sDur };
        if (blockEl.parentElement !== over) over.append(blockEl);
        blockEl.style.setProperty('--start', target.start);
        blockEl.classList.add('is-dragging');
      } else {
        const step = dragStep(ev.altKey);
        target = { col, start: sStart, dur: resizeLength(sStart, minAt(ev.clientY, col, step), step, gridMins) };
        blockEl.style.setProperty('--dur', target.dur);
        blockEl.classList.add('is-dragging');
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      ghost?.remove();
      const day = target.col.dataset.date;
      if (mode === 'create') { openCreate({ day, startMin: first * 60 + (moved ? target.start : Math.floor(startMin / 30) * 30), len: moved ? target.dur : 30 }); return; }
      if (!moved) {
        openPop(slotCard(s), blockEl); return;
      }
      const start = isoAt(day, first * 60 + target.start);
      const end = new Date(new Date(start).getTime() + target.dur * 60000).toISOString();
      if (start === s.start && end === s.end) { paintBody(); return; }
      saveSlots([{ id: s.id, start, end, location: s.location, tutor_email: s.tutor_email }], null, mode === 'move' ? 'Slot moved' : 'Slot length changed', { previous: s });
    };
    if (mode === 'create') e.preventDefault();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  /** Save slots after a conflict check; a second press saves anyway. `previous` enables Undo for a move. */
  const slotSnapshot = (s) => ({ id: s.id, start: s.start, end: s.end, location: s.location, tutor_email: s.tutor_email, co_tutors: tutorsOf(s).slice(1),
    color: s.color || '', title: s.title || '', capacity: s.capacity || '' });
  async function saveSlots(list, btn, okMsg, { previous, onWarn } = {}) {
    const warn = conflicts(list);
    if (warn.length && !(onWarn && onWarn.confirmed)) {
      if (onWarn) { onWarn.show(warn); return null; }
      return new Promise((resolve) => confirmDialog('Save with these conflicts?', h('ul', { class: 'csa-warn' }, ...warn.map((w) => h('li', {}, w))), 'Save anyway',
        async () => resolve(await saveSlots(list, btn, okMsg, { previous, onWarn: { confirmed: true } })), () => { paintBody(); resolve(null); }));
    }
    // Undo puts back everything the session had (time, room, lead, co-tutors, color, name and limit), not just the time.
    const undo = previous ? () => act(null, 'csSaveSlots', { slots: [slotSnapshot(previous)] }, 'Change undone') : null;
    return act(btn, 'csSaveSlots', { slots: list }, okMsg, undo ? { undo } : undefined);
  }

  function agendaView(searching) {
    const from = searching ? addDays(new Date(), -30) : cursor;
    const to = addDays(from, searching ? 120 : 30);
    const days = [];
    for (let d = from; d < to; d = addDays(d, 1)) {
      const k = ymd(d);
      const evs = eventsOn(k);
      const sl = slotsOn(k);
      if (evs.length || sl.length) days.push({ d, k, evs, sl });
    }
    if (!days.length) {
      return h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'csa-agenda' } },
        icon('calendar', { size: 20 }), h('p', {}, searching ? `Nothing matches “${query}”.` : 'Nothing scheduled in the next 30 days.'),
        canWrite() && !searching ? h('button', { type: 'button', class: 'cs-btn cs-btn--primary', on: { click: () => openCreate({ day: ymd(cursor) }) } }, icon('plus', { size: 16 }), 'Add a slot') : null);
    }
    const today = ymd(new Date());
    return h('div', { class: 'csa-agenda cs-panel', dataset: { testid: 'csa-agenda' } }, ...days.map(({ d, k, evs, sl }) => h('section', { class: 'csa-agenda__day', 'aria-current': k === today ? 'date' : null },
      h('button', { type: 'button', class: 'csa-agenda__date', on: { click: () => { cursor = d; setView('day'); } } },
        h('b', {}, String(d.getDate())), h('span', {}, `${MONTHS[d.getMonth()].slice(0, 3)}, ${WD[d.getDay()]}`)),
      h('ul', { class: 'csa-agenda__list' },
        ...evs.map((e) => h('li', {}, h('button', { type: 'button', class: 'csa-agenda__item', dataset: { testid: 'csa-ev' }, on: { click: (ev) => openPop(eventCard(e), ev.currentTarget) } },
          h('span', { class: 'csa-agenda__time' }, 'All day'), h('span', { class: ['csa-sw', 'csa-sw--off'] }), h('span', {}, e.title, e.tutor_email ? h('span', { class: 'cs-meta' }, ` · ${nameOf(e.tutor_email)}`) : null)))),
        ...sl.map((s) => { const list = bookingsOf(s); const b = list[0]; return h('li', {}, h('button', { type: 'button', class: 'csa-agenda__item', dataset: { testid: 'csa-ev' }, on: { click: (ev) => openPop(slotCard(s), ev.currentTarget) } },
          h('span', { class: 'csa-agenda__time cs-num' }, `${fmtTime(s.start)} – ${fmtTime(s.end)}`), h('span', { class: ['csa-sw', colorOf(s.tutor_email), b ? '' : 'is-hollow'], style: slotColor(s) || null }),
          h('span', {}, s.title ? `${s.title}: ` : '', b ? studentsLabel(list) : 'Open slot', h('span', { class: 'cs-meta' }, ` · ${tutorNames(s)}${s.location ? ` · ${s.location}` : ''}`),
            list.some((x) => x.flagged) ? h('span', { class: 'cs-tag cs-tag--holiday' }, 'On a day off') : null))); })))));
  }

  // ----- quick-view card -----
  function closePop() {
    if (!pop) return;
    const p = pop; pop = null; p.el.remove();
    if (p.outside) document.removeEventListener('pointerdown', p.outside, true);
    if (p.docked) { insp.hidden = true; root.classList.remove('csa--insp-open'); root.querySelectorAll('.is-selected').forEach((x) => x.classList.remove('is-selected')); }
    p.anchor?.isConnected && p.anchor.focus?.({ preventScroll: true });
  }
  function openPop(content, anchor, { below = false, label = 'Details', left: alignLeft = false } = {}) {
    closePop();
    if (!below) { // details dock in the inspector panel
      const el = h('div', { class: ['cs', 'csa-pop', 'csa-insp__card'], role: 'dialog', 'aria-modal': 'false', 'aria-label': label, tabindex: '-1', dataset: { testid: 'csa-pop' },
        on: { keydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } } } },
      h('div', { class: 'csa-pop__bar' }, h('span', { class: 'csa-insp__label' }, 'Details'),
        h('button', { type: 'button', class: 'csa-icon csa-icon--sm', 'aria-label': 'Close', on: { click: closePop } }, icon('x', { size: 16 }))),
      content);
      mount(insp, el); insp.hidden = false; root.classList.add('csa--insp-open');
      anchor?.classList?.add('is-selected');
      pop = { el, anchor, docked: true };
      el.focus({ preventScroll: true });
      return;
    }
    const el = h('div', { class: ['cs', 'csa-pop', below ? 'csa-pop--menu' : ''], role: 'dialog', 'aria-modal': 'false', 'aria-label': label, tabindex: '-1', dataset: { testid: 'csa-pop' },
      on: { keydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } } } },
    h('div', { class: 'csa-pop__bar' }, h('button', { type: 'button', class: 'csa-icon csa-icon--sm', 'aria-label': 'Close', on: { click: closePop } }, icon('x', { size: 16 }))),
    content);
    root.append(el);
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth, hgt = el.offsetHeight;
    let left = below ? Math.max(8, Math.min(alignLeft ? r.left : r.right - w, innerWidth - w - 8)) : r.right + 8; if (left + w > innerWidth - 8) left = Math.max(8, r.left - w - 8);
    let topY = below ? r.bottom + 6 : Math.min(innerHeight - hgt - 8, Math.max(8, r.top));
    el.style.left = `${left}px`; el.style.top = `${topY}px`;
    const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) closePop(); };
    document.addEventListener('pointerdown', outside, true);
    pop = { el, outside, anchor };
    el.focus();
  }
  const popRow = (ic, ...text) => h('div', { class: 'csa-pop__row' }, icon(ic, { size: 16 }), h('div', {}, ...text));
  const popBtn = (label, onClick, cls = 'cs-btn--ghost') => h('button', { type: 'button', class: ['cs-btn', 'cs-btn--sm', cls], on: { click: onClick } }, label);
  // Attendance (ChemSIS): Present / Late / Absent per booked student once the session has started. Stored as attended / late / no_show.
  const ATT_OPTS = [['attended', 'Present', 'check'], ['late', 'Late', 'clock'], ['no_show', 'Absent', 'x']];
  function attendanceBlock(s, list) {
    if (!canWrite() || !list.length) return null;
    if (new Date(s.start) > Date.now()) return h('p', { class: 'cs-meta csa-att__soon', dataset: { testid: 'csa-att-soon' } }, 'Attendance opens when the session starts.');
    const groups = new Map(); // booking id -> { x, btns }
    const paintRow = (x, btns) => btns.forEach((btn, i) => {
      const on = (x.attendance || '') === ATT_OPTS[i][0];
      btn.setAttribute('aria-checked', String(on));
      btn.tabIndex = on || (!x.attendance && i === 0) ? 0 : -1;
    });
    async function mark(rows, value) {
      const prev = rows.map((x) => [x, x.attendance || '', x.attendance_by, x.attendance_at]);
      rows.forEach((x) => { x.attendance = value; });
      rows.forEach((x) => paintRow(x, groups.get(x.id).btns));
      const r = await call('csMarkAttendance', rows.length === 1 ? { bookingId: rows[0].id, attendance: value } : { slotId: s.id, marks: rows.map((x) => ({ bookingId: x.id, attendance: value })) });
      if (r.ok) {
        const by = new Map((r.bookings || []).map((k) => [k.id, k]));
        rows.forEach((x) => { const k = by.get(x.id); if (k) { x.attendance_by = k.attendance_by; x.attendance_at = k.attendance_at; } });
        return;
      }
      prev.forEach(([x, a, by, at]) => { x.attendance = a; x.attendance_by = by; x.attendance_at = at; if (groups.has(x.id)) paintRow(x, groups.get(x.id).btns); });
      say(`${errText(r)} Attendance was not saved.`);
    }
    const row = (x) => {
      const name = x.student_name || x.student_email;
      const btns = ATT_OPTS.map(([val, label, ic], i) => h('button', { type: 'button', role: 'radio', class: 'seg__btn csa-att__btn', 'aria-checked': 'false', tabindex: '-1', dataset: { testid: `csa-att-${val}` },
        on: {
          click: () => { if ((x.attendance || '') !== val) mark([x], val); },
          keydown: (e) => {
            const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (!d) return;
            e.preventDefault(); e.stopPropagation();
            const n = (i + d + ATT_OPTS.length) % ATT_OPTS.length;
            btns[n].focus();
            mark([x], ATT_OPTS[n][0]);
          },
        } }, icon(ic, { size: 16 }), h('span', {}, label)));
      groups.set(x.id, { x, btns });
      paintRow(x, btns);
      return h('li', { class: 'csa-att__row', dataset: { testid: 'csa-att-row' } }, h('span', { class: 'csa-att__name' }, name),
        h('div', { class: 'seg csa-att__seg', role: 'radiogroup', 'aria-label': `Attendance for ${name}` }, ...btns));
    };
    const all = h('button', { type: 'button', class: 'cs-btn cs-btn--sm cs-btn--secondary', dataset: { testid: 'csa-att-all' },
      on: { click: () => { const todo = list.filter((x) => x.attendance !== 'attended'); if (todo.length) mark(todo, 'attended'); } } }, icon('check', { size: 14 }), 'Mark all present');
    return h('section', { class: 'csa-att', 'aria-label': 'Attendance', dataset: { testid: 'csa-attendance-block' } },
      h('div', { class: 'csa-att__head' }, h('h3', { class: 'csa-att__title' }, 'Attendance'), all),
      h('ul', { class: 'csa-att__list' }, ...list.map(row)));
  }
  function slotCard(s) {
    const list = bookingsOf(s);
    const b = list[0];
    const off = offForSlot(s);
    const cls = Object.fromEntries((data.classes || []).map((c) => [c.id, c.name]));
    const details = `${s.title ? `${s.title}\n` : ''}${b ? `Tutoring: ${list.map((x) => x.student_name || x.student_email).join(', ')}` : 'Open tutoring slot'}\n${fmtWhen(s.start)} – ${fmtTime(s.end)}\nTutor${tutorsOf(s).length > 1 ? 's' : ''}: ${tutorNames(s)}${s.location ? `\nWhere: ${s.location}` : ''}`;
    const future = new Date(s.end) > Date.now();
    const student = (x) => h('li', { class: 'csa-pop__student', dataset: { testid: 'csa-student' } },
      h('div', {}, h('b', {}, x.student_name || x.student_email),
        h('div', { class: 'cs-meta' }, [x.note || x.topic || 'No topic given', x.class_id ? cls[x.class_id] : '', x.test_id ? `after ${x.test_id}` : ''].filter(Boolean).join(' · ')),
        null),
      h('div', { class: 'csa-pop__studentacts' },
        h('a', { class: 'cs-btn cs-btn--ghost cs-btn--sm', href: mailto(x), 'aria-label': `Email ${x.student_name || x.student_email}` }, 'Email'),
        canWrite() && future ? popBtn('Move', () => { closePop(); moveDialog(x); }) : null,
        canWrite() && future ? h('button', { type: 'button', class: 'cs-btn cs-btn--sm cs-btn--danger', 'aria-label': `Cancel booking for ${x.student_name || x.student_email}`, on: { click: () => { closePop(); cancelDialog(x); } } }, 'Cancel') : null));
    return h('div', { class: 'csa-pop__body' },
      h('div', { class: 'csa-pop__head' }, h('span', { class: ['csa-sw', colorOf(s.tutor_email), b ? '' : 'is-hollow'], style: slotColor(s) || null }),
        h('div', {}, h('h2', { class: 'csa-pop__title' }, s.title || (b ? studentsLabel(list) : 'Open slot')),
          h('p', { class: 'cs-meta' }, `${dateOf(localDate(s.start)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} · ${fmtTime(s.start)} – ${fmtTime(s.end)}`))),
      popRow('user', h('span', { class: 'csa-pop__tutors' }, ...tutorsOf(s).map((t) => h('span', { class: 'csa-who' }, avatar(t), nameOf(t))))),
      s.location ? popRow('home', s.location) : null,
      b ? popRow('book', h('div', { class: 'cs-meta', dataset: { testid: 'csa-capacity' } }, capOf(s) ? `${list.length} of ${capOf(s)} booked${list.length >= capOf(s) ? ' · full' : ''}` : `${list.length} student${list.length === 1 ? '' : 's'} booked · more can still join`),
        h('ul', { class: 'csa-pop__students' }, ...list.map(student))) : null,
      b ? attendanceBlock(s, list) : null,
      off ? popRow('alert', h('span', { class: 'cs-tag cs-tag--holiday' }, `${typeName[off.type] || 'Time off'}: ${off.title}`), h('div', { class: 'cs-meta' }, b ? 'Students were booked before this was added. Move or cancel.' : 'Hidden from students.')) : null,
      !b && capOf(s) ? popRow('book', h('span', { class: 'cs-meta' }, `Up to ${capOf(s)} student${capOf(s) === 1 ? '' : 's'}`)) : null,
      waitingOn(s).length ? popRow('clock', h('span', { class: 'cs-meta', dataset: { testid: 'csa-waiting' } }, `${waitingOn(s).length} on the waitlist: ${waitingOn(s).map((w) => w.student_name || w.student_email).join(', ')}`)) : null,
      s.series_id ? popRow('refresh', h('span', { class: 'cs-meta' }, seriesFrom(data.slots, s).length > 1 ? `Repeating session, ${seriesFrom(data.slots, s).length} from this one on` : 'Last one in a repeating series')) : null,
      h('div', { class: 'csa-pop__actions' },
        canWrite() && b && new Date(s.start) <= Date.now() && (isOwner() || hasTutor(s, me()))
          ? h('button', { type: 'button', class: 'cs-btn cs-btn--sm cs-btn--primary', dataset: { testid: 'csa-log' }, on: { click: () => { closePop(); logSessionDialog(programEnv, sessionForLog(s), () => load({ quiet: true })); } } }, 'Log session') : null,
        canWrite() && future && !hasTutor(s, me()) && tutorsOf(s).length < MAX_TUTORS
          ? h('button', { type: 'button', class: 'cs-btn cs-btn--sm cs-btn--primary', dataset: { testid: 'csa-metoo' }, title: 'Add yourself as a tutor for this session',
            on: { click: () => { closePop(); act(null, 'csJoinSlot', { id: s.id }, 'You\'re on this session', { undo: () => act(null, 'csJoinSlot', { id: s.id, leave: true }, 'Undone') }); } } }, icon('plus', { size: 14 }), 'Me too') : null,
        canWrite() && hasTutor(s, me()) && lc(s.tutor_email) !== me()
          ? popBtn('Leave session', () => { closePop(); act(null, 'csJoinSlot', { id: s.id, leave: true }, 'You left this session', { undo: () => act(null, 'csJoinSlot', { id: s.id }, 'Rejoined') }); }) : null,
        canEditSlot(s) ? popBtn('Edit', () => { closePop(); openCreate({ slot: s }); }) : null,
        canEditSlot(s) && !b ? popBtn('Delete', () => { closePop(); deleteSlot(s); }, 'cs-btn--danger') : null,
        list.length > 1 ? h('a', { class: 'cs-btn cs-btn--ghost cs-btn--sm', href: mailtoAll(list) }, 'Email all') : null,
        popBtn('Copy details', async () => { try { await navigator.clipboard.writeText(details); say('Details copied'); } catch { say('Could not copy'); } })));
  }
  function eventCard(e) {
    const range = e.end_date && e.end_date !== e.start_date ? `${fmtDay(e.start_date)} – ${fmtDay(e.end_date)}` : fmtDay(e.start_date);
    const hit = data.bookings.filter((b) => b.status === 'booked' && b.start && localDate(b.start) >= e.start_date && localDate(b.start) <= (e.end_date || e.start_date)
      && (!e.tutor_email || e.type === 'holiday' || (b.tutors || [b.tutor_email]).some((t) => lc(t) === lc(e.tutor_email))) && e.type !== 'event');
    return h('div', { class: 'csa-pop__body' },
      h('div', { class: 'csa-pop__head' }, h('span', { class: ['csa-sw', `csa-sw--${e.type === 'event' ? 'event' : 'off'}`, colorClass(e)], style: evStyle(e) }),
        h('div', {}, h('h2', { class: 'csa-pop__title' }, e.title), h('p', { class: 'cs-meta' }, `${typeName[e.type] || e.type} · ${range}${e.start_time ? ` · ${e.start_time}${e.end_time ? `–${e.end_time}` : ''}` : ''}`))),
      popRow('user', e.tutor_email ? nameOf(e.tutor_email) : 'Everyone'),
      e.location ? popRow('flag', e.location) : null,
      e.type === 'event' && String(e.students) === 'true' ? popRow('eye', 'Shown to students') : null,
      safeUrl(e.url) ? popRow('external', h('a', { class: 'csa-link', href: safeUrl(e.url), target: '_blank', rel: 'noopener noreferrer' }, 'Open link')) : null,
      e.note ? popRow('info', e.note) : null,
      hit.length ? popRow('alert', `${hit.length} booking${hit.length === 1 ? '' : 's'} on ${hit.length === 1 ? 'this day' : 'these days'} need${hit.length === 1 ? 's' : ''} a move or cancel.`,
        h('div', {}, h('button', { type: 'button', class: 'csa-link', on: { click: () => { bookingFilter = 'attention'; setPage('bookings'); } } }, 'See them in Bookings'))) : null,
      h('div', { class: 'csa-pop__actions' },
        canEditEvent(e) ? popBtn('Edit', () => { closePop(); openCreate({ event: e }); }) : null,
        canEditEvent(e) ? popBtn('Delete', () => { closePop(); act(null, 'csDeleteEvent', { id: e.id }, `${e.title} removed`, { undo: () => act(null, 'csSaveEvent', { event: { ...e, id: '' } }, 'Restored') }); }, 'cs-btn--danger') : null));
  }
  function deleteSlot(s) {
    const later = seriesFrom(data.slots, s);
    if (later.length < 2) {
      act(null, 'csDeleteSlot', { id: s.id }, 'Slot deleted', {
        undo: () => act(null, 'csSaveSlots', { slots: [{ ...slotSnapshot(s), id: undefined }], series: s.series_id ? { id: s.series_id, skipBlocked: false } : undefined }, 'Slot restored') });
      return;
    }
    // A repeating series: this one, or this and every later one (sessions that already have students stay).
    const withStudents = later.filter((x) => bookingsOf(x).length).length;
    let scope = 'this';
    const radio = (v, label, hint) => h('label', { class: 'csp-scope' }, h('input', { type: 'radio', name: 'csa-del-scope', value: v, checked: v === scope, dataset: { testid: `csa-del-${v}` }, on: { change: () => { scope = v; } } }),
      h('span', {}, h('b', {}, label), h('small', {}, hint)));
    dialog({ title: 'Delete a repeating session', okLabel: 'Delete', danger: true, testid: 'csa-del-series',
      content: h('div', { class: 'csa-stack' }, radio('this', 'Only this session', fmtWhen(s.start)),
        radio('future', `This and all later sessions (${later.length})`, withStudents ? `${withStudents} with students stay and must be moved or cancelled first.` : 'Every later session in this series.')),
      onOk: async (btn) => {
        if (scope === 'this') { if (bookingsOf(s).length) { say(errText({ error: 'slot_booked' })); return false; } return !!(await act(btn, 'csDeleteSlot', { id: s.id }, 'Session deleted')); }
        const r = await act(btn, 'csDeleteSlot', { id: s.id, scope: 'future' }, null);
        if (!r) return false;
        const d = r.data || {};
        say(`${d.deleted ?? later.length} session${d.deleted === 1 ? '' : 's'} deleted${d.kept ? `, ${d.kept} kept because students are booked` : ''}`);
        return true;
      } });
  }

  // ----- dialogs -----
  function dialog({ title, content, okLabel, danger = false, onOk, onCancel, testid, wide = false }) {
    const ok = h('button', { type: 'submit', class: ['cs-btn', danger ? 'cs-btn--danger' : 'cs-btn--primary'] }, okLabel);
    let done = false;
    const dlg = h('dialog', { class: ['cs', 'cs-dialog', wide ? 'csa-dialog--wide' : ''], 'aria-label': title, dataset: { testid } },
      h('form', { method: 'dialog', novalidate: true, on: { submit: async (e) => { e.preventDefault(); ok.setAttribute('aria-busy', 'true'); const r = await onOk(ok); ok.removeAttribute('aria-busy'); if (r !== false) { done = true; dlg.close(); } } } },
        h('div', { class: 'cs-dialog__body' }, h('h2', { class: 'cs-dialog__title' }, title), content),
        h('div', { class: 'cs-dialog__foot' }, h('button', { type: 'button', class: 'cs-btn cs-btn--ghost', on: { click: () => dlg.close() } }, 'Back'), ok)));
    dlg.addEventListener('close', () => { dlg.remove(); if (!done) onCancel?.(); });
    root.append(dlg);
    dlg.showModal();
    return { dlg, ok };
  }
  const confirmDialog = (title, content, okLabel, onOk, onCancel) => dialog({ title, content, okLabel, danger: true, onOk: async () => { await onOk(); }, onCancel });
  const field = (label, control, hint) => h('label', { class: 'cs-field' }, h('span', { class: 'cs-label' }, label), control, hint ? h('span', { class: 'cs-hint' }, hint) : null);
  /**
   * Location control for the slot and event forms. With preset locations (Policies) it is a list plus "Custom…" (when custom is allowed);
   * with none it is a plain text box. value() is the text to save; problem() is '' or a message; persist() saves "Save as preset" (owner).
   */
  let locSeq = 0;
  function locationField({ current = null, last = '', owner = false, label = 'Location', useDefault = true } = {}) {
    const pol = data.policies || {};
    const presets = cleanLocations(pol.locations);
    const allowCustom = pol.allow_custom_location !== false;
    const init = initialLocation({ presets, current, last: useDefault ? last : '', defaultLocation: useDefault ? pol.default_location || '' : '' });
    let changed = () => {};
    let onText = () => changed(); // select mode also refreshes "Save as preset" while typing
    const text = h('input', { class: 'cs-input', maxlength: MAX_LOCATION_LEN, placeholder: presets.length ? 'Type a location' : 'Room 12', value: init.text,
      'aria-label': presets.length ? `${label} (custom)` : label, dataset: { testid: 'csa-loc-text' }, on: { input: () => onText() } });
    if (init.mode === 'text') {
      return { el: field(label, text), value: () => text.value.trim(), problem: () => '', focus: () => text.focus(), onChange: (fn) => { changed = fn; }, persist: async () => {} };
    }
    const selId = `csa-loc-${++locSeq}`;
    const sel = h('select', { class: 'cs-select', id: selId, dataset: { testid: 'csa-loc-select' } },
      h('option', { value: '' }, 'No location'), ...presets.map((p) => h('option', { value: p }, p)),
      allowCustom || init.select === LOC_CUSTOM ? h('option', { value: LOC_CUSTOM }, 'Custom…') : null);
    sel.value = init.select;
    const save = h('input', { type: 'checkbox', dataset: { testid: 'csa-loc-save' }, on: { change: () => changed() } });
    const saveRow = h('label', { class: 'csa-check', hidden: true }, save, h('span', {}, 'Save as a preset location'));
    const textBox = h('div', { class: 'csa-loc-custom', hidden: init.select !== LOC_CUSTOM }, text, owner ? saveRow : null);
    const customOn = () => sel.value === LOC_CUSTOM;
    function syncPreset() {
      const t = text.value.trim();
      saveRow.hidden = !(owner && customOn() && t && !isPresetLocation(t, presets) && presets.length < MAX_LOCATIONS);
      if (saveRow.hidden) save.checked = false;
    }
    sel.addEventListener('change', () => { textBox.hidden = !customOn(); syncPreset(); if (customOn()) text.focus(); changed(); });
    onText = () => { syncPreset(); changed(); };
    syncPreset();
    const value = () => (customOn() ? canonLocation(text.value, presets) : sel.value);
    return {
      el: h('div', { class: 'cs-field csa-loc' }, h('label', { class: 'cs-label', for: selId }, label), sel, textBox),
      value,
      problem: () => {
        const v = value();
        if (!v) return customOn() ? 'Type a location, or pick one from the list.' : '';
        return !allowCustom && !isPresetLocation(v, presets) && v !== String(current || '') ? 'Pick a location from the list.' : '';
      },
      focus: () => (customOn() ? text : sel).focus(),
      onChange: (fn) => { changed = fn; },
      persist: async () => {
        const v = value();
        if (!owner || !customOn() || !save.checked || !v || isPresetLocation(v, presets) || presets.length >= MAX_LOCATIONS) return;
        const r = await call('csSavePolicies', { policies: { locations: [...presets, v] } });
        if (r.ok) { say(`“${v}” saved as a preset location`); await load({ quiet: true }); } else say(errText(r));
      },
    };
  }
  const timeSelect = (mins, label) => h('select', { class: 'cs-select', 'aria-label': label },
    ...Array.from({ length: (22 - 6) * 4 + 1 }, (_, i) => 6 * 60 + i * 15).map((m) => h('option', { value: m, selected: m === mins }, fmtMins(m))));

  /** Create or edit: a tutoring slot, or time off (holiday, day off, event). Opened from Create, a day, or the grid. */
  function openCreate({ day, startMin, len, slot, event, off = false } = {}) {
    if (!canWrite()) return;
    closePop();
    let mode = event || off ? 'off' : 'slot';
    const editing = !!(slot || event);
    const sForm = slotForm({ day, startMin, len, slot });
    const eForm = eventForm({ day, event });
    const tabs = editing ? null : h('div', { class: 'cs-tabs csa-ctabs', role: 'tablist', 'aria-label': 'What to add' },
      ...[['slot', 'Tutoring slot'], ['off', isOwner() ? 'Time off or event' : 'Day off']].map(([id, label]) => h('button', { type: 'button', role: 'tab', class: 'cs-tab', 'aria-selected': String(mode === id),
        dataset: { testid: `csa-create-${id}` }, on: { click: (e) => { mode = id; e.currentTarget.parentElement.querySelectorAll('.cs-tab').forEach((b) => b.setAttribute('aria-selected', String(b === e.currentTarget))); swap(); } } }, label)));
    const slotHost = h('div', {}, sForm.el), offHost = h('div', {}, eForm.el);
    const swap = () => { slotHost.hidden = mode !== 'slot'; offHost.hidden = mode !== 'off'; ok.textContent = mode === 'slot' ? sForm.label() : eForm.label(); };
    const { ok } = dialog({ title: editing ? (slot ? 'Edit slot' : 'Edit time off') : 'Add to the calendar', testid: 'csa-create-dialog', wide: true, okLabel: '',
      content: h('div', { class: 'csa-stack' }, tabs, slotHost, offHost),
      onOk: (btn) => (mode === 'slot' ? sForm.submit(btn) : eForm.submit(btn)) });
    sForm.onLabel = eForm.onLabel = () => { ok.textContent = mode === 'slot' ? sForm.label() : eForm.label(); };
    swap();
  }

  function slotForm({ day, startMin = 15 * 60 + 30, len = 30, slot } = {}) {
    const s0 = slot ? new Date(slot.start) : null;
    const dateIn = h('input', { class: 'cs-input', type: 'date', required: true, value: slot ? ymd(s0) : day || ymd(new Date()) });
    const time = timeSelect(slot ? minsOf(slot.start) : startMin, 'Start time');
    const curStart = slot ? minsOf(slot.start) : startMin;
    const curLen = slot ? minutesBetween(slot.start, slot.end) : len;
    const lenLabel = (m) => (m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? '' : 's'}`);
    const lenSel = h('select', { class: 'cs-select', 'aria-label': 'Length' }, ...PRESET_LENGTHS.map((m) => h('option', { value: m, selected: m === curLen }, lenLabel(m))));
    // Time mode: "Preset length" (start + length lists) or "Custom range" (any start and end, 5-minute steps). The last mode is remembered.
    // A session whose start is off the 15-minute grid or whose length is not a preset (a 75-minute session, a 3:10 start) opens in Custom.
    const lastLen = Number(loadPref('cs.lastLen', 0)) || 30;
    const needsCustom = (curStart % 15 !== 0) || !isPresetLength(curLen);
    let timeMode = needsCustom ? 'custom' : (loadPref('cs.timeMode', 'preset') === 'custom' ? 'custom' : 'preset');
    const startT = h('input', { class: 'cs-input', type: 'time', step: 300, required: true, value: clockStr(curStart), 'aria-describedby': 'csa-len-label', dataset: { testid: 'csa-start-time' } });
    // New session: the end defaults to start + the last length used. Editing (or a dragged range): its own length.
    const endDefault = slot || len !== 30 ? curLen : lastLen;
    const endT = h('input', { class: 'cs-input', type: 'time', step: 300, required: true, 'aria-describedby': 'csa-len-label', dataset: { testid: 'csa-end-time' },
      value: clockStr(Math.min(24 * 60 - 5, curStart + endDefault)) });
    const lengthText = h('p', { class: 'cs-hint csa-len', id: 'csa-len-label', 'aria-live': 'polite', dataset: { testid: 'csa-len-label' } });
    const timeErr = h('p', { class: 'cs-error csa-time-err', role: 'alert', dataset: { testid: 'csa-time-error' } });
    const modeBtns = [['preset', 'Preset length'], ['custom', 'Custom range']].map(([id, label]) => h('button', { type: 'button', class: 'seg__btn', 'aria-pressed': String(timeMode === id),
      dataset: { testid: `csa-time-mode-${id}` }, on: { click: () => setTimeMode(id) } }, label));
    const modeSeg = h('div', { class: 'seg csa-timemode', role: 'group', 'aria-label': 'How to set the time' }, ...modeBtns);
    const presetBox = h('div', { class: 'csa-grid' }, field('Start', time), field('Length', lenSel));
    const customBox = h('div', { class: 'csa-grid' }, field('Start', startT), field('End', endT));
    /** { start, len, end } in minutes from the active mode (len is NaN while a custom time is incomplete). */
    function timeNow() {
      if (timeMode === 'custom') { const a = parseClock(startT.value), b = parseClock(endT.value); return { start: a, len: a == null || b == null ? NaN : b - a, end: b }; }
      return { start: Number(time.value), len: Number(lenSel.value), end: Number(time.value) + Number(lenSel.value) };
    }
    function setTimeMode(id) {
      if (id === timeMode) return;
      const t = timeNow();
      timeMode = id;
      if (id === 'custom') {
        if (t.start != null && !Number.isNaN(t.start)) { startT.value = clockStr(t.start); if (!Number.isNaN(t.len) && t.len > 0) endT.value = clockStr(Math.min(24 * 60 - 5, t.start + t.len)); }
        lastStart = parseClock(startT.value); endTouched = false;
      } else {
        // Back to presets: snap to the nearest start on the list and a preset length.
        const st = t.start == null || Number.isNaN(t.start) ? Number(time.value) : snapTo(t.start, 15);
        time.value = String(Math.max(6 * 60, Math.min(22 * 60, st)));
        const want = Number.isNaN(t.len) ? 30 : t.len;
        lenSel.value = String(PRESET_LENGTHS.reduce((best, m) => (Math.abs(m - want) < Math.abs(best - want) ? m : best), PRESET_LENGTHS[0]));
      }
      modeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['preset', 'custom'][i] === timeMode)));
      update();
    }
    const lastLoc = data.slots.filter((x) => lc(x.tutor_email) === me()).sort((a, b) => (a.start < b.start ? 1 : -1))[0]?.location || '';
    const locField = locationField({ current: slot ? slot.location || '' : null, last: lastLoc, owner: isOwner() });
    const tutorSel = isOwner() ? h('select', { class: 'cs-select' }, ...tutors().map((p) => h('option', { value: p.email, selected: lc(p.email) === lc(slot ? slot.tutor_email : data.me.email) }, p.name || p.email))) : null;
    // Co-tutors: up to MAX_TUTORS - 1 more tutors teaching the same session.
    const coSet = new Set(slot ? tutorsOf(slot).slice(1).map(lc) : []);
    const leadOf = () => lc(tutorSel ? tutorSel.value : (slot?.tutor_email || data.me.email));
    const coBox = h('div', { class: 'csa-cotutors', dataset: { testid: 'csa-cotutors' } });
    const drawCo = () => {
      coSet.delete(leadOf());
      const others = tutors().filter((p) => lc(p.email) !== leadOf());
      mount(coBox, ...(others.length ? others.map((p) => {
        const on = coSet.has(lc(p.email));
        return h('label', { class: 'csa-check' }, h('input', { type: 'checkbox', checked: on, disabled: !on && coSet.size >= MAX_TUTORS - 1,
          on: { change: (e) => { if (e.target.checked) coSet.add(lc(p.email)); else coSet.delete(lc(p.email)); drawCo(); update(); } } }), avatar(p.email), h('span', {}, p.name || p.email));
      }) : [h('span', { class: 'cs-meta' }, 'Add more tutors under People first.')]));
    };
    const booked = slot ? bookingsOf(slot).length : 0;
    const titleIn = h('input', { class: 'cs-input', maxlength: 80, placeholder: 'Optional, e.g. Unit 3 test review', value: slot?.title || '', dataset: { testid: 'csa-slot-title' } });
    const capIn = h('input', { class: 'cs-input', type: 'number', min: Math.max(1, booked), max: 500, step: 1, inputmode: 'numeric', placeholder: 'No limit',
      value: slot && capOf(slot) ? capOf(slot) : '', dataset: { testid: 'csa-slot-cap' } });
    const picker = colorPicker(slot?.color || '', { defaultLabel: 'Tutor color' });
    // Repeat, back-to-back, break (new slots only)
    const repeat = h('select', { class: 'cs-select', 'aria-label': 'Repeat' }, h('option', { value: 'none' }, 'Does not repeat'), h('option', { value: 'weekly' }, 'Weekly on…'));
    const wdSet = new Set([dateOf(dateIn.value).getDay()]);
    const wdRow = h('div', { class: 'csa-wd', role: 'group', 'aria-label': 'Repeat on' });
    const drawWd = () => mount(wdRow, ...WD.map((d, i) => h('button', { type: 'button', class: 'csa-wd__btn', 'aria-pressed': String(wdSet.has(i)), 'aria-label': d,
      on: { click: () => { if (wdSet.has(i)) wdSet.delete(i); else wdSet.add(i); drawWd(); update(); } } }, d[0])));
    const until = h('input', { class: 'cs-input', type: 'date', value: ymd(addDays(dateOf(dateIn.value), 28)) });
    const repeatBox = h('div', { class: 'csa-grid', hidden: true }, field('Repeat on', wdRow), field('Until', until, 'Last date to add, e.g. the day before finals.'));
    const count = h('input', { class: 'cs-input', type: 'number', min: 1, step: 1, value: 1, inputmode: 'numeric', 'aria-label': 'How many back to back' });
    const gap = h('select', { class: 'cs-select' }, ...[0, 5, 10, 15].map((n) => h('option', { value: n }, n ? `${n} minutes` : 'No break')));
    const summary = h('p', { class: 'cs-hint csa-summary', 'aria-live': 'polite' });
    // Editing one session of a repeating series: change only this one, or this and all later ones.
    const seriesLeft = slot && slot.series_id ? seriesFrom(data.slots, slot) : [];
    let editScope = 'this';
    const scopeBox = seriesLeft.length > 1 ? h('fieldset', { class: 'cs-field csa-cofield', dataset: { testid: 'csa-edit-scope' } }, h('legend', { class: 'cs-label' }, 'This is a repeating session'),
      ...[['this', 'Only this session'], ['future', `This and all later sessions (${seriesLeft.length})`]].map(([v, label]) => h('label', { class: 'csp-scope' },
        h('input', { type: 'radio', name: 'csa-edit-scope', value: v, checked: v === editScope, dataset: { testid: `csa-edit-${v}` }, on: { change: () => { editScope = v; update(); } } }), h('span', {}, h('b', {}, label)))),
      h('span', { class: 'cs-hint' }, 'Sessions that already have students keep their time.')) : null;
    const seriesId = makeSeriesId();
    /** The edited session plus every later session of its series with the same changes. Times change only for sessions without students. */
    function seriesBatch(first) {
      const t = timeNow();
      const timeChanged = t.start !== minsOf(slot.start) || t.len !== minutesBetween(slot.start, slot.end);
      const rest = seriesLeft.filter((x) => x.id !== slot.id).map((x) => {
        const bk = bookingsOf(x).length;
        const day = localDate(x.start);
        const move = timeChanged && !bk;
        return { id: x.id, start: move ? isoAt(day, t.start) : x.start, end: move ? isoAt(day, t.start + t.len) : x.end, location: first.location, tutor_email: first.tutor_email,
          co_tutors: first.co_tutors, title: first.title, color: first.color, capacity: first.capacity === '' ? '' : Math.max(Number(first.capacity), bk) };
      });
      return [first, ...rest];
    }
    const warnEl = h('ul', { class: 'csa-warn', hidden: true });
    const err = h('p', { class: 'cs-error', role: 'alert' });
    let confirmed = false;

    function build() {
      const dates = [];
      if (!slot && repeat.value === 'weekly' && until.value) {
        for (let d = dateOf(dateIn.value); ymd(d) <= until.value && dates.length <= 400; d = addDays(d, 1)) if (wdSet.has(d.getDay())) dates.push(ymd(d));
      } else if (dateIn.value) dates.push(dateIn.value);
      const n = slot ? 1 : Math.max(1, Math.floor(Number(count.value)) || 1), G = Number(gap.value);
      const t = timeNow();
      if (!Number.isFinite(t.start) || !Number.isFinite(t.len) || t.len <= 0) return [];
      // Every date and every back-to-back session keeps the same clock times (local time, also across a daylight-saving change).
      return buildTimes({ dates, startMin: t.start, len: t.len, count: n, gap: G }).map(({ start, end }) => ({ id: slot?.id, start, end, location: locField.value(),
        tutor_email: tutorSel ? tutorSel.value : (slot?.tutor_email || data.me.email), co_tutors: [...coSet],
        title: titleIn.value.trim(), capacity: capIn.value ? Math.floor(Number(capIn.value)) : '', color: picker.value() }));
    }
    /** The message for a time that cannot be saved ('' when fine): range rules, and a back-to-back series that would run past midnight. */
    function timeProblem() {
      const t = timeNow();
      if (timeMode === 'custom') { const v = validateRange(t.start, t.end); if (!v.ok) return v.message; }
      if (!slot) {
        const n = Math.max(1, Math.floor(Number(count.value)) || 1), G = Number(gap.value);
        if (Number.isFinite(t.len) && !fitsInDay(t.start + (n - 1) * (t.len + G), t.len)) return 'The last session would run past midnight. Start earlier or add fewer.';
      }
      return '';
    }
    function update() {
      confirmed = false; warnEl.hidden = true; err.textContent = '';
      repeatBox.hidden = slot || repeat.value !== 'weekly';
      presetBox.hidden = timeMode !== 'preset'; customBox.hidden = timeMode !== 'custom';
      const t = timeNow();
      lengthText.textContent = timeMode === 'custom' ? (Number.isFinite(t.len) && t.len > 0 ? `Length: ${fmtLength(t.len)}` : 'Length: set a start and an end') : '';
      lengthText.hidden = timeMode !== 'custom';
      timeErr.textContent = timeProblem();
      endT.setAttribute('aria-invalid', String(timeMode === 'custom' && !!timeErr.textContent));
      const list = build();
      const skip = !slot && repeat.value === 'weekly' ? splitBlocked(list, data.events, tutorSel ? tutorSel.value : data.me.email) : { keep: list, skipped: [] };
      summary.textContent = list.length ? `${skip.keep.length} slot${skip.keep.length === 1 ? '' : 's'}: ${skip.keep.length > 1 ? `${fmtWhen(skip.keep[0].start)} to ${fmtWhen(skip.keep.at(-1).start)}` : skip.keep.length ? `${fmtWhen(skip.keep[0].start)} – ${fmtTime(skip.keep[0].end)}` : 'none'}${skip.skipped.length ? `. ${skip.skipped.length} skipped for holidays or days off.` : ''}` : 'Pick a date.';
      api.onLabel?.();
    }
    [dateIn, time, lenSel, repeat, until, count, gap, tutorSel].forEach((el) => el?.addEventListener('change', update));
    // Changing the start in Custom mode moves the end with it (same length), unless the end was typed by hand afterwards.
    let lastStart = parseClock(startT.value);
    let endTouched = false;
    startT.addEventListener('input', () => {
      const a = parseClock(startT.value), b = parseClock(endT.value);
      if (a != null && lastStart != null && b != null && !endTouched) endT.value = clockStr(Math.max(0, Math.min(24 * 60 - 5, b + (a - lastStart))));
      if (a != null) lastStart = a;
      update();
    });
    endT.addEventListener('input', () => { endTouched = true; update(); });
    [startT, endT].forEach((el) => el.addEventListener('change', update));
    locField.onChange(update);
    count.addEventListener('input', update);
    tutorSel?.addEventListener('change', drawCo);
    if (booked) [dateIn, time, lenSel, startT, endT, ...modeBtns].forEach((el) => { el.disabled = true; });
    drawCo();
    dateIn.addEventListener('change', () => { if (repeat.value === 'none') { wdSet.clear(); wdSet.add(dateOf(dateIn.value).getDay()); drawWd(); } });
    drawWd();

    const api = {
      el: h('div', { class: 'csa-form', dataset: { testid: 'csa-slot-form' } },
        h('div', { class: 'csa-grid' }, field('Date', dateIn), h('div', { class: 'cs-field' }, h('span', { class: 'cs-label' }, 'Time'), modeSeg), locField.el, tutorSel ? field('Lead tutor', tutorSel) : null),
        presetBox, customBox, lengthText, timeErr,
        booked ? h('p', { class: 'cs-hint' }, `${booked} student${booked === 1 ? ' is' : 's are'} booked, so the time is locked. Move or cancel them to change it.`) : null,
        h('div', { class: 'csa-grid' }, field('Session name', titleIn, 'Students see it next to the time.'), field('Max students', capIn, 'Leave empty for no limit.')),
        h('fieldset', { class: 'cs-field csa-cofield' }, h('legend', { class: 'cs-label' }, 'Color'), picker.el, h('span', { class: 'cs-hint' }, 'Pick a preset or any custom color. Default uses the tutor\'s color.')),
        h('fieldset', { class: 'cs-field csa-cofield' }, h('legend', { class: 'cs-label' }, `Co-tutors (up to ${MAX_TUTORS - 1})`), coBox,
          h('span', { class: 'cs-hint' }, 'Tutors who run this session together. Any number of students can book it.')),
        slot ? null : h('div', { class: 'csa-grid' }, field('Repeat', repeat), field('How many', count, 'Back-to-back slots in a row.'), field('Break between', gap, 'Time to reset between back-to-back students.')),
        repeatBox, scopeBox, summary, warnEl, err),
      label: () => { const n = (!slot && repeat.value === 'weekly' ? splitBlocked(build(), data.events, tutorSel ? tutorSel.value : data.me.email).keep : build()).length; return slot ? 'Save' : confirmed ? 'Save anyway' : n > 1 ? `Add ${n} slots` : 'Add slot'; },
      submit: async (btn) => {
        const list = build();
        const tp = timeProblem();
        if (tp) { timeErr.textContent = tp; (timeMode === 'custom' ? endT : time).focus(); return false; }
        if (!list.length) { err.textContent = 'Pick a date.'; return false; }
        const locErr = locField.problem();
        if (locErr) { err.textContent = locErr; locField.focus(); return false; }
        if (capIn.value && (Number(capIn.value) < Math.max(1, booked) || Number(capIn.value) > 500)) { err.textContent = booked ? `Max students can't be below the ${booked} already booked.` : 'Max students is 1 to 500, or empty for no limit.'; capIn.focus(); return false; }
        if (!slot && new Date(list[0].start) < Date.now() - 60000) { err.textContent = 'That time has passed.'; return false; }
        // A weekly repeat becomes a series: holidays and days off are skipped. Editing "this and all later" changes the rest of the series too.
        const isSeries = !slot && repeat.value === 'weekly';
        let toSave = list, skipped = [];
        if (isSeries) {
          const sp = splitBlocked(list, data.events, tutorSel ? tutorSel.value : data.me.email);
          toSave = sp.keep; skipped = sp.skipped;
          if (!toSave.length) { err.textContent = 'Every one of those dates is a holiday or a day off.'; return false; }
        } else if (slot && editScope === 'future' && seriesLeft.length > 1) toSave = seriesBatch(list[0]);
        const series = isSeries ? { id: seriesId, skipBlocked: true } : undefined;
        const addedMsg = (n) => `${n} slot${n === 1 ? '' : 's'} added${skipped.length ? `, ${skipped.length} skipped for holidays or days off` : ''}`;
        const warn = conflicts(toSave);
        if (warn.length && !confirmed) {
          mount(warnEl, ...warn.slice(0, 6).map((w) => h('li', {}, w)), warn.length > 6 ? h('li', {}, `and ${warn.length - 6} more`) : null);
          warnEl.hidden = false; confirmed = true; api.onLabel?.(); return false;
        }
        if (toSave.length > MAX_BULK) {
          // The backend takes MAX_BULK per request, so send larger sets in batches (a series keeps one id across them).
          btn?.setAttribute('aria-busy', 'true'); if (btn) btn.disabled = true;
          let done = 0, bad = null;
          for (let i = 0; i < toSave.length && !bad; i += MAX_BULK) {
            const r = await call('csSaveSlots', { slots: toSave.slice(i, i + MAX_BULK), series });
            if (r.ok) done += Math.min(MAX_BULK, toSave.length - i); else bad = r;
          }
          if (btn && btn.isConnected) { btn.removeAttribute('aria-busy'); btn.disabled = false; }
          say(bad ? `${done} of ${toSave.length} slots ${slot ? 'saved' : 'added'}. ${errText(bad)}` : slot ? `${toSave.length} sessions saved` : addedMsg(toSave.length));
          await load({ quiet: true });
          if (!bad) { remember(); await locField.persist(); }
          return !bad;
        }
        const r = await act(btn, 'csSaveSlots', { slots: toSave, series }, slot ? (toSave.length > 1 ? `${toSave.length} sessions saved` : 'Slot saved') : addedMsg(toSave.length),
          slot && toSave.length === 1 ? { undo: () => act(null, 'csSaveSlots', { slots: [slotSnapshot(slot)] }, 'Change undone') } : undefined);
        if (r) { remember(); await locField.persist(); }
        return !!r;
      },
    };
    /** Keep the tutor's last time mode and length for next time. */
    function remember() {
      const t = timeNow();
      savePref('cs.timeMode', timeMode);
      if (Number.isFinite(t.len) && t.len > 0) savePref('cs.lastLen', t.len);
    }
    update();
    return api;
  }

  function eventForm({ day, event } = {}) {
    const title = h('input', { class: 'cs-input', maxlength: 100, required: true, placeholder: isOwner() ? 'Winter break' : 'Day off', value: event ? event.title : isOwner() ? '' : 'Day off' });
    const type = h('select', { class: 'cs-select', disabled: !isOwner() }, ...[['dayoff', 'Day off'], ['holiday', 'Holiday'], ['event', 'Event (no change to slots)']].map(([v, l]) => h('option', { value: v }, l)));
    type.value = event ? event.type : isOwner() ? 'holiday' : 'dayoff';
    const from = h('input', { class: 'cs-input', type: 'date', required: true, value: event ? event.start_date : day || '' });
    const to = h('input', { class: 'cs-input', type: 'date', value: event && event.end_date !== event.start_date ? event.end_date : '' });
    const who = isOwner() ? h('select', { class: 'cs-select' }, h('option', { value: '' }, 'Everyone'), ...tutors().map((p) => h('option', { value: p.email, selected: event && lc(event.tutor_email) === lc(p.email) }, p.name || p.email))) : null;
    const note = h('input', { class: 'cs-input', maxlength: 300, value: event?.note || '', placeholder: 'Optional' });
    const place = locationField({ current: event ? event.location || '' : null, owner: isOwner(), useDefault: false });
    const link = h('input', { class: 'cs-input', type: 'url', maxlength: 500, value: event?.url || '', placeholder: 'https://… (optional)' });
    const startT = h('input', { class: 'cs-input', type: 'time', step: 300, value: event?.start_time || '' });
    const endT = h('input', { class: 'cs-input', type: 'time', step: 300, value: event?.end_time || '' });
    const students = h('input', { type: 'checkbox', checked: String(event?.students) === 'true' });
    const studentsRow = h('label', { class: 'csa-check' }, students, h('span', {}, 'Show this event to students on the booking page'));
    const picker = colorPicker(event?.color || '');
    const err = h('p', { class: 'cs-error', role: 'alert' });
    const effect = h('p', { class: 'cs-hint', 'aria-live': 'polite' });
    const preset = (label, n) => h('button', { type: 'button', class: 'cs-chip csa-preset', on: { click: () => { if (!from.value) from.value = day || ymd(new Date()); to.value = n ? ymd(addDays(dateOf(from.value), n)) : ''; update(); } } }, label);
    function update() {
      err.textContent = to.value && from.value && to.value < from.value ? '“To” is before “From”.' : '';
      const end = to.value || from.value;
      const whoEmail = who ? who.value : data.me.email;
      const hitting = !from.value || type.value === 'event' ? [] : data.bookings.filter((b) => b.status === 'booked' && b.start && localDate(b.start) >= from.value && localDate(b.start) <= end
        && (type.value === 'holiday' || !whoEmail || lc(b.tutor_email) === lc(whoEmail)));
      effect.textContent = type.value === 'event' ? 'Shows on the calendar only. Slots stay open.'
        : `Slots ${type.value === 'holiday' || !whoEmail ? 'for everyone' : `for ${nameOf(whoEmail)}`} on these days are hidden from students.${hitting.length ? ` ${hitting.length} booking${hitting.length === 1 ? '' : 's'} already on these days will be flagged.` : ''}`;
    }
    const syncKind = () => { studentsRow.hidden = type.value !== 'event'; };
    type.addEventListener('change', syncKind); syncKind();
    [type, from, to, who].forEach((el) => el?.addEventListener('change', update));
    update();
    return {
      el: h('div', { class: 'csa-form', dataset: { testid: 'csa-event-form' } },
        h('div', { class: 'csa-grid' }, field('Name', title), field('Type', type), who ? field('Applies to', who) : null),
        h('div', { class: 'csa-grid' }, field('From', from), field('To', to, 'Leave empty for one day.')),
        h('div', { class: 'csa-row csa-presets' }, h('span', { class: 'cs-hint' }, 'Quick:'), preset('One day', 0), preset('3 days', 2), preset('1 week', 6), preset('2 weeks', 13)),
        h('div', { class: 'csa-grid' }, field('Starts', startT, 'Leave empty for all day.'), field('Ends', endT)),
        h('fieldset', { class: 'cs-field csa-cofield' }, h('legend', { class: 'cs-label' }, 'Color'), picker.el),
        h('div', { class: 'csa-grid' }, place.el, field('Link', link)),
        field('Note', note), studentsRow, effect, err),
      label: () => (event ? 'Save' : 'Add to calendar'),
      submit: async (btn) => {
        if (!title.value.trim()) { err.textContent = 'Give it a name.'; title.focus(); return false; }
        if (!from.value) { err.textContent = 'Pick a start date.'; from.focus(); return false; }
        if (to.value && to.value < from.value) { err.textContent = '“To” is before “From”.'; to.focus(); return false; }
        if (endT.value && (!startT.value || endT.value <= startT.value)) { err.textContent = '“Ends” must be after “Starts”.'; endT.focus(); return false; }
        if (link.value.trim() && !safeUrl(link.value.trim())) { err.textContent = 'Links must start with https://'; link.focus(); return false; }
        const placeErr = place.problem();
        if (placeErr) { err.textContent = placeErr; place.focus(); return false; }
        const r = await act(btn, 'csSaveEvent', { event: { id: event?.id || '', title: title.value.trim(), type: type.value, start_date: from.value, end_date: to.value || from.value,
          tutor_email: isOwner() ? who.value : data.me.email, note: note.value, color: picker.value(), location: place.value(), url: link.value.trim(), start_time: startT.value, end_time: endT.value, students: type.value === 'event' && students.checked } }, event ? 'Saved' : 'Added to the calendar');
        if (r) await place.persist();
        return !!r;
      },
    };
  }

  // ----- Bookings -----
  function bookings() {
    const now = Date.now();
    const cls = Object.fromEntries((data.classes || []).map((c) => [c.id, c.name]));
    const bt = (b) => (b.tutors && b.tutors.length ? b.tutors : [b.tutor_email]);
    const all = data.bookings.filter((b) => b.start).filter((b) => !bt(b).every((t) => hiddenTutors.has(lc(t))))
      .filter((b) => matches(b.student_name, b.student_email, b.note, bt(b).map(nameOf).join(' '), b.location, cls[b.class_id], b.test_id));
    const groups = {
      upcoming: all.filter((b) => b.status === 'booked' && new Date(b.end) > now),
      attention: all.filter((b) => b.status === 'booked' && new Date(b.end) > now && b.flagged),
      past: all.filter((b) => b.status === 'booked' && new Date(b.end) <= now).reverse(),
      cancelled: all.filter((b) => b.status === 'cancelled'),
    };
    const list = (groups[bookingFilter] || groups.upcoming).sort((a, b) => (bookingFilter === 'upcoming' || bookingFilter === 'attention' ? (a.start < b.start ? -1 : 1) : (a.start < b.start ? 1 : -1)));
    const filt = h('div', { class: 'cs-tabs csa-filters', role: 'group', 'aria-label': 'Which bookings' },
      ...[['upcoming', 'Upcoming'], ['attention', 'Needs attention'], ['past', 'Past'], ['cancelled', 'Cancelled']].map(([id, label]) =>
        h('button', { type: 'button', class: 'cs-tab', 'aria-pressed': String(bookingFilter === id), dataset: { testid: `csa-bfilter-${id}` },
          on: { click: () => { bookingFilter = id; paintBody(); } } }, `${label} (${groups[id].length})`)));
    const openCount = data.slots.filter((s) => s.status !== 'cancelled' && !s.blocked && new Date(s.start) > now).length;
    const tableEl = list.length ? h('div', { class: 'cs-panel csa-tablewrap' }, h('table', { class: 'cs-table', dataset: { testid: 'csa-bookings' } },
      h('thead', {}, h('tr', {}, ...['When', 'Student', 'Class', 'Tutor', 'Where', 'Status', ''].map((x) => h('th', { scope: 'col' }, x || h('span', { class: 'sr-only' }, 'Actions'))))),
      h('tbody', {}, ...list.map((b) => h('tr', {},
        h('td', {}, h('span', { class: 'cs-time' }, fmtWhen(b.start)), h('div', { class: 'cs-meta' }, `${minutesBetween(b.start, b.end)} min`)),
        h('td', {}, b.student_name || b.student_email, b.note || b.topic ? h('div', { class: 'cs-meta' }, b.note || b.topic) : null),
        h('td', {}, cls[b.class_id] || '—', b.test_id ? h('div', { class: 'cs-meta' }, `After ${b.test_id}`) : null),
        h('td', {}, h('span', { class: 'csa-who' }, avatar(b.tutor_email), bt(b).map(nameOf).join(', '))),
        h('td', {}, b.location || '—'),
        h('td', {}, tagFor(b.status), b.flagged && b.status === 'booked' ? h('span', { class: 'cs-tag cs-tag--holiday' }, 'On a day off') : null,
          b.attendance ? h('span', { class: ['cs-tag', b.attendance === 'no_show' ? 'cs-tag--cancelled' : 'cs-tag--booked'], dataset: { testid: 'csa-attendance' } }, ATTENDANCE_LABEL[b.attendance]) : null,
          b.feedback ? h('span', { class: 'cs-meta' }, b.feedback === 'yes' ? 'Helpful' : 'Not helpful') : null),
        h('td', { class: 'csa-actions' },
          h('a', { class: 'cs-btn cs-btn--ghost cs-btn--sm', href: mailto(b) }, 'Email student'),
          canWrite() && b.status === 'booked' && new Date(b.end) > now ? h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', on: { click: () => moveDialog(b) } }, 'Move') : null,
          canWrite() && b.status === 'booked' && new Date(b.end) > now ? h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', on: { click: () => cancelDialog(b) } }, 'Cancel') : null))))))
      : h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'csa-bookings' } },
        h('p', {}, { upcoming: 'No upcoming bookings.', attention: 'Nothing needs attention.', past: 'No past sessions yet.', cancelled: 'No cancelled sessions.' }[bookingFilter] + (query ? ` (searching “${query}”)` : '')),
        bookingFilter === 'upcoming' ? h('p', { class: 'cs-meta' }, `${openCount} open slot${openCount === 1 ? '' : 's'} ahead. Students book them from Chem Scheduler.`) : null,
        bookingFilter === 'upcoming' && canWrite() ? h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: () => setPage('calendar') } }, 'Open the calendar') : null);
    return h('div', { class: 'csa-stack csa-pagepad' }, filt, tableEl);
  }
  const tagFor = (st) => h('span', { class: ['cs-tag', `cs-tag--${st === 'cancelled' ? 'cancelled' : st === 'booked' ? 'booked' : 'open'}`] }, st[0].toUpperCase() + st.slice(1));
  function mailto(b) {
    const subject = `Chem Scheduler: tutoring on ${fmtWhen(b.start)}`;
    const text = `Hi ${b.student_name || ''},\n\nYour tutoring session is on ${fmtWhen(b.start)} (${minutesBetween(b.start, b.end)} minutes) at ${b.location || 'the usual room'}.\n\nSee you there,\n${data.me.email}`;
    return `mailto:${encodeURIComponent(b.student_email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  }
  function mailtoAll(list) {
    const subject = `Chem Scheduler: tutoring on ${fmtWhen(list[0].start)}`;
    return `mailto:?bcc=${list.map((b) => encodeURIComponent(b.student_email)).join(',')}&subject=${encodeURIComponent(subject)}`;
  }
  function cancelDialog(b) {
    const reason = h('input', { class: 'cs-input', maxlength: 300 });
    dialog({ title: `Cancel ${fmtWhen(b.start)}?`, okLabel: 'Cancel booking', danger: true,
      content: h('div', { class: 'csa-stack' }, h('p', {}, `${b.student_name || b.student_email} will see it as cancelled. Email them so they know.`), field('Reason (optional)', reason)),
      // Optimistic: the booking leaves the calendar at once; if the server says no it comes back with an error.
      onOk: () => { cancelBooking(b, reason.value); return true; } });
  }
  async function cancelBooking(b, reason) {
    const wasStatus = b.status;
    b.status = 'cancelled';
    paint();
    const r = await call('csCancelBooking', { bookingId: b.id, reason });
    if (!alive) return;
    if (!r.ok) {
      b.status = wasStatus;
      paint();
      say(`${errText(r)} The booking was not cancelled.`);
      return;
    }
    say('Booking cancelled');
    await load({ quiet: true });
  }
  function moveDialog(b) {
    // Sessions whose tutors are strong in the student's topic come first (tutors' strong topics are in Workspace).
    const strong = (s) => tutorsOf(s).flatMap((t) => (people().find((p) => lc(p.email) === lc(t)) || {}).topics || []);
    const open = data.slots.filter((s) => s.status !== 'cancelled' && !s.blocked && s.id !== b.slot_id && new Date(s.start) > Date.now()
      && !bookingsOf(s).some((x) => lc(x.student_email) === lc(b.student_email)))
      .sort((x, y) => (topicMatches(strong(y), b.topic) ? 1 : 0) - (topicMatches(strong(x), b.topic) ? 1 : 0) || (x.start < y.start ? -1 : 1));
    if (!open.length) { say('There are no other sessions to move to. Add one first.'); return; }
    const sel = h('select', { class: 'cs-select' }, ...open.map((s) => { const n = bookingsOf(s).length;
      return h('option', { value: s.id }, `${fmtWhen(s.start)} · ${tutorNames(s)}${s.location ? ` · ${s.location}` : ''}${n ? ` · ${n} booked` : ''}`); }));
    dialog({ title: 'Move booking', okLabel: 'Move', content: field('New time', sel),
      onOk: async (btn) => !!(await act(btn, 'csMoveBooking', { bookingId: b.id, slotId: sel.value }, 'Booking moved')) });
  }

  // ----- Owner: assignments, people, policies -----
  function assignments() {
    const cur = Object.fromEntries(data.assignments.map((a) => [a.class_id, a.tutor_email]));
    const rows = (data.classes || []).map((c) => {
      const sel = h('select', { class: 'cs-select', 'aria-label': `Tutor for ${c.name}`, on: { change: () => act(null, 'csSaveAssignment', { classId: c.id, tutorEmail: sel.value }, 'Saved') } },
        h('option', { value: '' }, 'No tutor'), ...tutors().map((p) => h('option', { value: p.email, selected: String(cur[c.id] || '') === p.email }, p.name || p.email)));
      const t = cur[c.id];
      const upcoming = t ? data.slots.filter((s) => hasTutor(s, t) && s.status !== 'cancelled' && new Date(s.start) > Date.now()).length : 0;
      return h('tr', {}, h('td', {}, c.name), h('td', { class: 'num' }, c.period || '—'),
        h('td', {}, h('span', { class: 'csa-who' }, t ? avatar(t) : null, sel)),
        h('td', { class: 'cs-meta' }, t ? `${upcoming} upcoming slot${upcoming === 1 ? '' : 's'}` : 'Students in this class see every tutor\'s slots'));
    });
    return h('div', { class: 'csa-stack csa-pagepad' },
      h('p', { class: 'cs-meta' }, 'Each class has one peer tutor. That tutor gets the class\'s reminders and at-risk alerts. Students can still book any open slot.'),
      rows.length ? h('div', { class: 'cs-panel csa-tablewrap' }, h('table', { class: 'cs-table', dataset: { testid: 'csa-assign' } },
        h('thead', {}, h('tr', {}, ...['Class', 'Period', 'Peer tutor', 'Coverage'].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', {}, ...rows)))
        : h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'csa-assign' } }, 'No classes yet. Add classes in ChemWorks first.'));
  }
  function peopleView() {
    const email = h('input', { class: 'cs-input', type: 'email', required: true, placeholder: 'tutor@school.org' });
    const name = h('input', { class: 'cs-input', maxlength: 80 });
    const roleSel = h('select', { class: 'cs-select' }, ...['tutor', 'viewer', 'owner'].map((r) => h('option', { value: r }, r[0].toUpperCase() + r.slice(1))));
    const discord = h('input', { class: 'cs-input', inputmode: 'numeric', placeholder: 'Optional' });
    const add = h('button', { type: 'submit', class: 'cs-btn cs-btn--primary' }, 'Add person');
    const saveRow = (p, patch) => act(null, 'csSavePerson', { person: { ...p, ...patch } }, 'Saved');
    const wk = weekStart(new Date()), wkEnd = addDays(wk, 7);
    return h('div', { class: 'csa-stack csa-pagepad' },
      h('form', { class: 'cs-card csa-form', on: { submit: async (e) => { e.preventDefault();
        if (await act(add, 'csSavePerson', { person: { email: email.value, name: name.value, role: roleSel.value, discord_user_id: discord.value } }, 'Person added')) { email.value = ''; name.value = ''; discord.value = ''; } } } },
      h('h2', { class: 'cs-dialog__title' }, 'Add a person'),
      h('div', { class: 'csa-grid' }, field('Email', email), field('Name', name, 'Shown to students after the reveal time.'), field('Role', roleSel)),
      h('dl', { class: 'csa-roles' },
        h('dt', {}, 'Owner'), h('dd', {}, 'Everything: all slots, holidays, people, assignments, policies and the feed link.'),
        h('dt', {}, 'Tutor'), h('dd', {}, 'Adds and edits their own slots and days off, moves and cancels bookings, sees student names and topics.'),
        h('dt', {}, 'Viewer'), h('dd', {}, 'Sees the calendar and bookings. Cannot change anything.')),
      h('details', { class: 'csa-details' }, h('summary', {}, 'Notifications (Discord, optional)'),
        field('Discord user ID', discord, 'Lets new-booking alerts @mention this person. In Discord: Settings, Advanced, Developer Mode, then right-click the name and Copy User ID.')),
      h('div', {}, add)),
      people().length ? h('div', { class: 'cs-panel csa-tablewrap' }, h('table', { class: 'cs-table', dataset: { testid: 'csa-people' } },
        h('thead', {}, h('tr', {}, ...['Name', 'Email', 'Role', 'This week', 'Discord', ''].map((x) => h('th', { scope: 'col' }, x || h('span', { class: 'sr-only' }, 'Actions'))))),
        h('tbody', {}, ...people().map((p) => {
          const rs = h('select', { class: 'cs-select', 'aria-label': `Role for ${p.email}`, on: { change: () => saveRow(p, { role: rs.value }) } },
            ...['owner', 'tutor', 'viewer'].map((r) => h('option', { value: r, selected: p.role === r }, r[0].toUpperCase() + r.slice(1))));
          const mine = data.slots.filter((s) => hasTutor(s, p.email) && s.status !== 'cancelled' && new Date(s.start) >= wk && new Date(s.start) < wkEnd);
          return h('tr', {},
            h('td', {}, h('span', { class: 'csa-who' }, avatar(p.email), p.name || '—')),
            h('td', {}, p.email), h('td', {}, rs),
            h('td', { class: 'num' }, p.role === 'viewer' ? '—' : `${mine.filter((s) => bookingsOf(s).length).length} booked · ${hours(mine.reduce((n, s) => n + minutesBetween(s.start, s.end), 0))}`),
            h('td', { class: 'num' }, p.discord_user_id ? 'Linked' : '—'),
            h('td', { class: 'csa-actions' }, lc(p.email) === me() ? null
              : h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', on: { click: () => confirmDialog(`Remove ${p.name || p.email}?`, h('p', {}, 'They lose access to Chem Scheduler. Their slots and bookings stay.'), 'Remove',
                () => act(null, 'csRemovePerson', { email: p.email }, 'Removed')) } }, 'Remove')));
        })))) : h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'csa-people' } }, 'No people yet.'));
  }
  function policies() {
    const p = data.policies;
    const num = (k, min, max) => h('input', { class: 'cs-input', type: 'number', min, max, value: p[k], name: k });
    const chk = (k) => h('input', { type: 'checkbox', checked: !!p[k], name: k });
    const f = { studentCancel: chk('studentCancel'), cancelCutoffHours: num('cancelCutoffHours', 0, 168), revealHours: num('revealHours', 0, 336), maxPerWindow: num('maxPerWindow', 1, 10),
      atRiskCount: num('atRiskCount', 1, 10), atRiskWindow: num('atRiskWindow', 1, 20), reminderHour: num('reminderHour', 0, 23), atRiskDiscord: chk('atRiskDiscord') };
    const prog = policyProgramFields(programEnv, p, () => update());
    const save = h('button', { type: 'submit', class: 'cs-btn cs-btn--primary' }, 'Save policies');
    const dirty = h('span', { class: 'cs-meta', 'aria-live': 'polite' });
    // Preset locations (owner only page): editable rows, an "allow custom" switch and an optional default.
    let locs = cleanLocations(p.locations);
    let defIdx = locs.findIndex((x) => lc(x) === lc(p.default_location));
    const allowCustom = h('input', { type: 'checkbox', checked: p.allow_custom_location !== false, name: 'allow_custom_location', dataset: { testid: 'csa-loc-allow' } });
    const locList = h('ul', { class: 'csa-locs', dataset: { testid: 'csa-loc-list' } });
    const locAdd = h('input', { class: 'cs-input', maxlength: MAX_LOCATION_LEN, placeholder: 'Room 214, Library, Zoom…', 'aria-label': 'New location', dataset: { testid: 'csa-loc-add' } });
    const locAddErr = h('p', { class: 'cs-error', role: 'alert' });
    const locValues = () => ({ locations: cleanLocations(locs), allow_custom_location: allowCustom.checked,
      default_location: defIdx >= 0 && locs[defIdx] && locs[defIdx].trim() ? canonLocation(locs[defIdx], cleanLocations(locs)) : '' });
    function drawLocs() {
      mount(locList, ...(locs.length ? locs.map((v, i) => h('li', { class: 'csa-locs__row' },
        h('input', { class: 'cs-input', maxlength: MAX_LOCATION_LEN, value: v, 'aria-label': `Location ${i + 1}`, dataset: { testid: 'csa-loc-row' },
          on: { input: (e) => { locs[i] = e.target.value; update(); } } }),
        h('button', { type: 'button', class: 'csa-icon', 'aria-label': `Move ${v || `location ${i + 1}`} up`, disabled: i === 0, on: { click: () => { locs = moveItem(locs, i, -1); if (defIdx === i) defIdx = i - 1; else if (defIdx === i - 1) defIdx = i; drawLocs(); update(); locList.children[Math.max(0, i - 1)]?.querySelectorAll('button')[0]?.focus(); } } }, icon('up', { size: 16 })),
        h('button', { type: 'button', class: 'csa-icon', 'aria-label': `Move ${v || `location ${i + 1}`} down`, disabled: i === locs.length - 1, on: { click: () => { locs = moveItem(locs, i, 1); if (defIdx === i) defIdx = i + 1; else if (defIdx === i + 1) defIdx = i; drawLocs(); update(); locList.children[Math.min(locs.length - 1, i + 1)]?.querySelectorAll('button')[1]?.focus(); } } }, icon('down', { size: 16 })),
        h('button', { type: 'button', class: 'cs-chip csa-locs__def', 'aria-pressed': String(defIdx === i), title: 'Used for new sessions when the tutor has no last-used location',
          on: { click: () => { defIdx = defIdx === i ? -1 : i; drawLocs(); update(); } } }, defIdx === i ? 'Default for new sessions' : 'Make default'),
        h('button', { type: 'button', class: 'cs-btn cs-btn--danger cs-btn--sm', 'aria-label': `Remove ${v || `location ${i + 1}`}`,
          on: { click: () => { locs.splice(i, 1); if (defIdx === i) defIdx = -1; else if (defIdx > i) defIdx--; drawLocs(); update(); locAdd.focus(); } } }, 'Remove')))
        : [h('li', { class: 'cs-meta' }, 'No preset locations yet. Tutors type a location for each session.')]));
    }
    function addLoc() {
      const r = addLocation(locs, locAdd.value);
      locAddErr.textContent = r.error || '';
      if (r.error) { locAdd.focus(); return; }
      locs = r.list; locAdd.value = ''; drawLocs(); update(); locAdd.focus();
    }
    locAdd.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addLoc(); } });
    locAdd.addEventListener('input', () => { locAddErr.textContent = ''; });
    drawLocs();
    const err = h('p', { class: 'cs-error', role: 'alert' });
    const preview = h('ul', { class: 'csa-preview', 'aria-live': 'polite' });
    const check = (k, label) => h('label', { class: 'csa-check' }, f[k], h('span', {}, label));
    const vals = () => { const out = {}; for (const [k, el] of Object.entries(f)) out[k] = el.type === 'checkbox' ? el.checked : Number(el.value); return out; };
    const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    const hr = (n) => (n === 1 ? '1 hour' : `${n} hours`);
    const clock = (h24) => fmtMins(h24 * 60);
    function update() {
      const v = vals();
      f.cancelCutoffHours.disabled = !v.studentCancel;
      mount(preview,
        h('li', {}, v.studentCancel ? `Students can cancel up to ${hr(v.cancelCutoffHours)} before their session.` : 'Students cannot cancel. Only tutors and owners can.'),
        h('li', {}, v.revealHours ? `Students see their tutor's name ${hr(v.revealHours)} before the session.` : 'Students see their tutor\'s name only when the session starts.'),
        h('li', {}, `Each student can book ${v.maxPerWindow} session${v.maxPerWindow === 1 ? '' : 's'} per week (Saturday to Friday).`),
        h('li', {}, `A student is flagged at risk after ${v.atRiskCount} F to D+ score${v.atRiskCount === 1 ? '' : 's'} in their last ${v.atRiskWindow} assignments${v.atRiskDiscord ? ', with a Discord alert' : ''}.`),
        h('li', {}, `Weekend reminders go out at ${clock(v.reminderHour)}.`),
        (() => { const pv = prog.values(); return h('li', {}, pv.no_show_limit ? `Students who miss ${pv.no_show_limit} booked session${pv.no_show_limit === 1 ? '' : 's'} in a semester cannot book until you raise the limit.` : 'There is no limit on no-shows.'); })(),
        h('li', {}, prog.values().share_scores_with_tutors ? 'Tutors see recent scores and missed questions on the topic a student picked.' : 'Tutors do not see scores. They see the topic and note a student wrote.'),
        h('li', {}, locs.length ? `Tutors pick a location from ${locs.length} preset${locs.length === 1 ? '' : 's'}${allowCustom.checked ? ' or type their own' : ' and cannot type their own'}.`
          : 'No preset locations: tutors type a location for each session.'));
      const bad = listProblems(locs);
      if (v.cancelCutoffHours >= 168) bad.push('The cancel cutoff is a week or more, so students can never cancel. Turn cancelling off instead.');
      if (v.atRiskCount > v.atRiskWindow) bad.push('The at-risk count is larger than the number of assignments it looks at, so no one will be flagged.');
      if (v.maxPerWindow < 1) bad.push('Students need at least 1 session per week.');
      if (v.reminderHour < 0 || v.reminderHour > 23) bad.push('Pick a reminder hour from 0 to 23.');
      bad.push(...prog.problems());
      err.textContent = bad.join(' ');
      save.disabled = bad.length > 0;
      const lv = locValues();
      const locDirty = !sameList(lv.locations, cleanLocations(p.locations)) || lv.allow_custom_location !== (p.allow_custom_location !== false) || lv.default_location !== (p.default_location || '');
      dirty.textContent = locDirty || prog.dirty() || Object.entries(v).some(([k, x]) => x !== (typeof p[k] === 'boolean' ? p[k] : Number(p[k]))) ? 'Unsaved changes' : '';
    }
    const form = h('form', { class: 'cs-card csa-form', dataset: { testid: 'csa-policies' }, on: { input: update, change: update, submit: (e) => { e.preventDefault();
      act(save, 'csSavePolicies', { policies: { ...vals(), ...locValues(), ...prog.values() } }, 'Policies saved').then((r) => {
        // A backend from before preset locations ignores them: say so instead of looking like it worked.
        if (r && r.data && r.data.policies && r.data.policies.locations === undefined) say('Saved, but the locations were not kept. Redeploy the latest Code.gs to use preset locations.');
      }); } } },
    h('h2', { class: 'cs-dialog__title' }, 'Tutoring policies'),
    h('fieldset', { class: 'csa-fs' }, h('legend', {}, 'Booking and cancelling'),
      h('div', { class: 'csa-grid' }, check('studentCancel', 'Students can cancel their own booking'), field('Cancel cutoff (hours before)', f.cancelCutoffHours),
        field('Sessions per student per week', f.maxPerWindow))),
    h('fieldset', { class: 'csa-fs' }, h('legend', {}, 'Privacy'),
      h('div', { class: 'csa-grid' }, field('Show tutor name (hours before)', f.revealHours, 'Students only ever see times and rooms until then.'))),
    h('fieldset', { class: 'csa-fs' }, h('legend', {}, 'Alerts and reminders'),
      h('div', { class: 'csa-grid' }, field('At-risk alert: low scores', f.atRiskCount, 'How many F to D+ scores trigger the alert.'), field('… within the last N assignments', f.atRiskWindow),
        field('Weekend reminder hour (0–23)', f.reminderHour), check('atRiskDiscord', 'Post at-risk alerts to Discord'))),
    prog.el,
    h('fieldset', { class: 'csa-fs', dataset: { testid: 'csa-locations' } }, h('legend', {}, 'Locations'),
      h('p', { class: 'cs-hint' }, 'Rooms and places tutors pick from when they add a session or an event. Students see the location the tutor chose.'),
      locList,
      h('div', { class: 'csa-row' }, locAdd, h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'csa-loc-add-btn' }, on: { click: addLoc } }, 'Add location')),
      locAddErr,
      h('label', { class: 'csa-check' }, allowCustom, h('span', {}, 'Allow custom locations (tutors can pick Custom… and type one)')),
      h('p', { class: 'cs-hint' }, `Up to ${MAX_LOCATIONS} locations, ${MAX_LOCATION_LEN} characters each. Turn custom off to keep every session on a preset.`)),
    h('div', { class: 'csa-previewbox' }, h('h3', { class: 'cs-label' }, 'In plain words'), preview),
    err, h('div', { class: 'csa-row csa-row--center' }, save, dirty));
    update();
    return h('div', { class: 'csa-stack csa-pagepad' }, form);
  }

  // ----- Feed link (iCal) -----
  function feed() {
    markDone('feed');
    const box = h('div', { class: 'cs-card csa-form', dataset: { testid: 'csa-feed' } }, h('p', { class: 'cs-meta', 'aria-busy': 'true' }, 'Loading the feed link…'));
    const draw = (token) => {
      const url = `${ctx.config.GAS_WEB_APP_URL}?action=ical&k=${token}`;
      const input = h('input', { class: 'cs-input', readonly: true, value: url, 'aria-label': 'Calendar feed URL', dataset: { testid: 'csa-feed-url' }, on: { focus: (e) => e.target.select() } });
      const copy = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: async () => {
        try { await navigator.clipboard.writeText(url); copy.replaceChildren(icon('check', { size: 16 }), 'Copied'); setTimeout(() => copy.isConnected && copy.replaceChildren(icon('copy', { size: 16 }), 'Copy'), 2000); } catch { input.select(); say('Press Ctrl+C to copy'); } } } },
      icon('copy', { size: 16 }), 'Copy');
      mount(box,
        h('h2', { class: 'cs-dialog__title' }, 'Calendar feed'),
        h('p', {}, 'Every booking, holiday and day off, with student names. Anyone with this link can read it, so share it only with tutors.'),
        h('div', { class: 'csa-row' }, input, copy),
        h('div', { class: 'csa-row' },
          h('a', { class: 'cs-btn cs-btn--primary', target: '_blank', rel: 'noopener', href: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(url.replace(/^https:/, 'webcal:'))}` }, 'Add to Google Calendar'),
          isOwner() ? h('button', { type: 'button', class: 'cs-btn cs-btn--danger', on: { click: () => dialog({ title: 'Make a new feed link?', okLabel: 'Make new link', danger: true,
            content: h('p', {}, `The old link stops working. Everyone who subscribed (${tutors().length} tutor${tutors().length === 1 ? '' : 's'} on the People list) must add the new one.`),
            onOk: async () => { const r = await call('csRotateFeed'); if (!r.ok) { say(errText(r)); return false; } draw(r.data.token); say('New feed link made'); return true; } }) } }, 'Make a new link') : null),
        h('p', { class: 'cs-hint' }, 'Google Calendar refreshes subscribed feeds on its own schedule, usually every 8 to 24 hours. The feed itself is always current.'));
    };
    call('csFeed').then((r) => { if (r.ok) draw(r.data.token); else mount(box, h('p', { class: 'cs-error' }, errText(r))); });
    return h('div', { class: 'csa-stack csa-pagepad' }, box);
  }

  // ----- command palette (Ctrl+K): jump to a date, switch view, find a student or tutor, create -----
  function openPalette() {
    const base = () => [
      ...(canWrite() ? [{ label: 'Create a slot or time off', hint: 'C', ic: 'plus', run: () => openCreate({ day: ymd(cursor) }) }] : []),
      { label: 'Go to today', hint: 'T', ic: 'calendar', run: goToday },
      ...[['month', 'Month'], ['week', 'Week'], ['day', 'Day'], ['agenda', 'Schedule'], ['tutors', 'Tutors']].map(([id, l]) => ({ label: `${l} view`, ic: 'grid', run: () => setView(id) })),
      { label: 'Bookings', ic: 'list', run: () => setPage('bookings') },
      ...(isOwner() ? [{ label: 'People', ic: 'user', run: () => setPage('people') }, { label: 'Policies', ic: 'settings', run: () => setPage('policies') }] : []),
    ];
    function search(text) {
      const q = String(text || '').trim().toLowerCase();
      const out = base().filter((it) => !q || it.label.toLowerCase().includes(q));
      const d = parseWhen(q);
      if (d) out.unshift({ label: `Go to ${d.toDateString()}`, ic: 'calendar', run: () => { cursor = d; page = 'calendar'; if (view === 'agenda') view = 'day'; paintViews(); paintSide(); paintBody(); } });
      if (q.length > 1) {
        tutors().filter((p) => lc(p.name).includes(q) || lc(p.email).includes(q)).slice(0, 4).forEach((p) => out.push({ label: `Show only ${p.name || p.email}`, ic: 'user',
          run: () => { hiddenTutors.clear(); tutors().forEach((t) => { if (lc(t.email) !== lc(p.email)) hiddenTutors.add(lc(t.email)); }); paintSide(); paintBody(); } }));
        const seen = new Set();
        data.bookings.filter((b) => b.status === 'booked' && (lc(b.student_name).includes(q) || lc(b.student_email).includes(q))).forEach((b) => {
          if (seen.has(lc(b.student_email)) || seen.size >= 4) return; seen.add(lc(b.student_email));
          out.push({ label: `Find ${b.student_name || b.student_email}`, ic: 'list', run: () => { searchIn.value = b.student_name || b.student_email; query = lc(searchIn.value); page = 'calendar'; paintViews(); paintBody(); } });
        });
      }
      return out.map((it) => ({ ...it, icon: it.ic }));
    }
    // The dialog, keyboard handling and ARIA are the shared component (js/views/widgets/command-palette.js); the commands stay here.
    openCommandPalette({ host: root, filter: false, limit: 12, getItems: search, idPrefix: 'csa-pal', label: 'Command', placeholder: 'Type a command, date, student or tutor…',
      hint: `${IS_MAC ? '⌘K' : 'Ctrl+K'} opens this · ↑ ↓ to move · Enter to run · Esc to close`, emptyText: 'Nothing matches. Try a date like "tomorrow", "next mon" or "12/15", a student or a tutor.',
      classes: { dialog: ['cs', 'cs-dialog', 'csa-palette'], input: 'cs-input csa-palette__input', list: 'csa-palette__list', item: 'csa-palette__item', none: 'cs-meta csa-palette__none', hint: 'cs-meta csa-palette__hint' },
      testids: { dialog: 'csa-palette', input: 'csa-palette-input', empty: 'csa-palette-empty' } });
  }

  // ----- keyboard -----
  function onKey(e) {
    // Ctrl+K on Windows, Linux and Chromebooks; Cmd+K on a Mac.
    if (data && (e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
    if (!data || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && pop) { closePop(); return; }
    const t = e.target;
    if (t && (t.closest?.('input, textarea, select, [contenteditable], dialog') || root.querySelector('dialog[open]'))) return;
    const k = e.key.toLowerCase();
    const map = {
      t: goToday, c: () => openCreate({ day: ymd(cursor) }), d: () => setView('day'), w: () => setView('week'), m: () => setView('month'), a: () => setView('agenda'), u: () => setView('tutors'),
      n: () => step(1), j: () => step(1), arrowright: () => step(1), p: () => step(-1), k: () => step(-1), arrowleft: () => step(-1), '/': () => searchIn.focus(),
    };
    // Month grid: arrow keys move between days (Enter opens the day, Esc closes details).
    const cell = t && t.closest?.('.csa-month .csa-day');
    if (cell && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
      const all = [...root.querySelectorAll('.csa-month .csa-day')];
      const i = all.indexOf(cell) + { arrowleft: -1, arrowright: 1, arrowup: -7, arrowdown: 7 }[k];
      e.preventDefault();
      if (all[i]) all[i].querySelector('.csa-day__num')?.focus();
      else { step(i < 0 ? -1 : 1); requestAnimationFrame(() => { const nx = [...root.querySelectorAll('.csa-month .csa-day')]; (i < 0 ? nx.at(-1) : nx[0])?.querySelector('.csa-day__num')?.focus(); }); }
      return;
    }
    if (!map[k] || (page !== 'calendar' && !['/', 'c'].includes(k))) return;
    if (k.startsWith('arrow') && t && t.closest?.('.csa-mini, .cs-tabs')) return;
    e.preventDefault();
    map[k]();
  }
  document.addEventListener('keydown', onKey);
  const onResize = () => closePop();
  window.addEventListener('resize', onResize);

  load();
  return () => { alive = false; closePop(); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); };
}

/** The Chem Scheduler app page (`?view=csadmin`, or `?admin=true&app=cs` from the teacher launcher). */
export function render(root, ctx, params = {}) {
  return renderSchedulerAdmin(root, Object.assign(Object.create(ctx), { __fromApps: !!params.fromApps }), { standalone: true });
}

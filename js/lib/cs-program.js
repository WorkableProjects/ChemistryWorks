// Chem Scheduler tutor program (#76) and workspace (#93): pure helpers shared by the tutor pages and the student booking view.
// No DOM, no network. Backend: apps-script/SchedulerProgram.gs.

import { localDate } from './cs-time.js';

export const ATTENDANCE = [['attended', 'Attended'], ['late', 'Late'], ['no_show', 'No-show']];
export const ATTENDANCE_LABEL = { attended: 'Attended', late: 'Late', no_show: 'No-show', '': 'Not logged' };
export const MAX_TOPIC_LEN = 60;

const lc = (s) => String(s || '').trim().toLowerCase();

/** A new series id, accepted by the backend (sr-<lowercase letters, digits, dashes>). */
export function makeSeriesId(rand = Math.random, now = Date.now) {
  return `sr-${now().toString(36)}-${Math.floor(rand() * 1e6).toString(36)}`;
}

/** Topics from a text area (one per line or comma separated): trimmed, no blanks, no case-insensitive duplicates. */
export function parseTopics(text, max = 40) {
  const out = [], seen = new Set();
  for (const raw of String(text || '').split(/[\n,;]/)) {
    const t = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_TOPIC_LEN);
    if (!t || seen.has(t.toLowerCase()) || out.length >= max) continue;
    seen.add(t.toLowerCase()); out.push(t);
  }
  return out;
}

/* ------------------------------------------------------------------ repeating sessions */

/**
 * Is a session on a holiday, or on a day off for every tutor on it? Mirrors Code.gs csBlocked_.
 * events: { type, start_date, end_date, tutor_email }. tutors: emails on the session.
 */
export function isBlockedDay(startIso, tutors, events) {
  const d = localDate(startIso);
  const off = new Set();
  for (const e of events || []) {
    if (e.type === 'event') continue;
    if (d < e.start_date || d > (e.end_date || e.start_date)) continue;
    if (!e.tutor_email) return true;
    off.add(lc(e.tutor_email));
  }
  const list = (tutors || []).map(lc).filter(Boolean);
  return list.length > 0 && list.every((t) => off.has(t));
}

/** Split proposed slots into the ones to save and the dates skipped for holidays or days off. -> { keep, skipped: ['yyyy-mm-dd'] } */
export function splitBlocked(list, events, defaultTutor) {
  const keep = [], skipped = [];
  for (const s of list) {
    const tutors = [s.tutor_email || defaultTutor, ...(s.co_tutors || [])];
    if (isBlockedDay(s.start, tutors, events)) skipped.push(localDate(s.start)); else keep.push(s);
  }
  return { keep, skipped };
}

/** Slots in the same series from `slot` on (including it), oldest first. Without a series id, just the slot. */
export function seriesFrom(slots, slot) {
  if (!slot || !slot.series_id) return slot ? [slot] : [];
  return slots.filter((s) => s.series_id === slot.series_id && s.start >= slot.start && s.status !== 'cancelled').sort((a, b) => (a.start < b.start ? -1 : 1));
}

/** How a series edit will play out: slots with students keep their time. -> { total, withStudents } */
export function seriesImpact(slots, slot, bookedCount) {
  const list = seriesFrom(slots, slot);
  return { total: list.length, withStudents: list.filter((s) => bookedCount(s) > 0).length };
}

/* ------------------------------------------------------------------ matching and booking */

/** Does any of the topics (strong topics of the tutors at a time) match the picked topic? Case-insensitive. */
export function topicMatches(topics, picked) {
  const p = lc(picked);
  return !!p && (topics || []).some((t) => lc(t) === p);
}

/** Open sessions sorted so the ones whose tutors cover `topic` come first, then by time. */
export function sortByMatch(list, topic, topicsOf) {
  return list.slice().sort((a, b) => (topicMatches(topicsOf(b), topic) ? 1 : 0) - (topicMatches(topicsOf(a), topic) ? 1 : 0) || (a.start < b.start ? -1 : 1));
}

/** The booking dialog's topic: the tag the student picked when it is on the list, else free text. */
export function pickTopic(text, topics) {
  const t = String(text || '').trim();
  const hit = (topics || []).find((x) => lc(x) === lc(t));
  return hit || '';
}

/** Student message for a no-show limit refusal. */
export function noShowMessage(limit, count) {
  return `You missed ${count} booked session${count === 1 ? '' : 's'} this semester, which is the limit (${limit}). Talk to your teacher to book again.`;
}

/** Tutors: sessions as text for the student's note ("Topic: note"). */
export function bookingNote(topic, note) { return [String(topic || '').trim(), String(note || '').trim()].filter(Boolean).join(' — '); }

/* ------------------------------------------------------------------ attendance */

/** Counts: { attended, late, noShow, unlogged } for booked students (cancelled ones are not passed in). */
export function attendanceCounts(students) {
  const c = { attended: 0, late: 0, noShow: 0, unlogged: 0 };
  for (const s of students) {
    if (s.attendance === 'attended') c.attended++;
    else if (s.attendance === 'late') c.late++;
    else if (s.attendance === 'no_show') c.noShow++;
    else c.unlogged++;
  }
  return c;
}

/** Past sessions of mine that still need notes (no log and at least one student unlogged). */
export function needsLog(sessions, now = Date.now()) {
  return sessions.filter((x) => new Date(x.slot.end).getTime() <= now && x.students.length && x.students.some((s) => !s.attendance));
}

/* ------------------------------------------------------------------ volunteer hours */

/** 90 -> "1.5 h", 45 -> "0.75 h", 0 -> "0 h". */
export function fmtHours(minutes) {
  const h = Math.round((minutes / 60) * 100) / 100;
  return `${h} h`;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function monthLabel(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  return m >= 1 && m <= 12 ? `${MONTHS[m - 1]} ${y}` : String(ym);
}

/** One CSV cell: quoted when needed, and a leading = + - @ is neutralised so a spreadsheet never runs it as a formula. */
export function csvCell(v) {
  let t = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** Hours CSV: one row per attended session per tutor. rows come from csHours (tutors[].rows). */
export function hoursCsv(tutors) {
  const head = ['Tutor', 'Email', 'Date', 'Start', 'End', 'Minutes', 'Hours', 'Students attended', 'Location'];
  const t = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const lines = [head];
  for (const tu of tutors) {
    for (const r of tu.rows || []) lines.push([tu.name, tu.email, r.date, t(r.start), t(r.end), r.minutes, Math.round((r.minutes / 60) * 100) / 100, r.students, r.location]);
  }
  return lines.map((l) => l.map(csvCell).join(',')).join('\r\n');
}

/** Rows of one tutor between two dates (inclusive, yyyy-mm-dd; blank = open). */
export function rowsBetween(tutor, from, to) {
  return (tutor.rows || []).filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
}
export const sumMinutes = (rows) => rows.reduce((n, r) => n + (r.minutes || 0), 0);

/* ------------------------------------------------------------------ onboarding checklist */

export const ONBOARDING = [
  { id: 'profile', label: 'Add your strong topics', hint: 'Students get matched with tutors who know their topic.', page: 'workspace' },
  { id: 'slot', label: 'Add your first session', hint: 'Use Create on the calendar. Repeat weekly to save time.', page: 'calendar' },
  { id: 'feed', label: 'Subscribe to the calendar feed', hint: 'See your sessions next to everything else in your calendar app.', page: 'feed' },
  { id: 'workspace', label: 'Look at the session workspace', hint: 'Prep card, whiteboard, calculator and periodic table in one place.', page: 'workspace' },
  { id: 'notes', label: 'Log a finished session', hint: 'Mark who came and write a short note for the teacher.', page: 'workspace' },
  { id: 'help', label: 'Read the tutor help page', hint: 'A short guide to what you can and cannot do.', page: 'help' },
];
export function onboardingState(profile) {
  const ob = (profile && profile.onboarding) || {};
  const done = new Set(Array.isArray(ob.done) ? ob.done : []);
  const items = ONBOARDING.map((i) => ({ ...i, done: done.has(i.id) }));
  return { dismissed: ob.dismissed === true, items, doneCount: items.filter((i) => i.done).length, total: items.length };
}

/* ------------------------------------------------------------------ resources and practice */

/** Resources grouped by topic (case-insensitive), "General" for none; optional topic filter first. */
export function groupResources(list, topic = '') {
  const by = new Map();
  for (const r of list || []) {
    const key = lc(r.topic) || '';
    if (!by.has(key)) by.set(key, { topic: r.topic || 'General', items: [] });
    by.get(key).items.push(r);
  }
  const groups = [...by.values()].sort((a, b) => {
    const am = topic && lc(a.topic) === lc(topic) ? 0 : 1, bm = topic && lc(b.topic) === lc(topic) ? 0 : 1;
    return am - bm || (a.topic === 'General' ? 1 : b.topic === 'General' ? -1 : a.topic.localeCompare(b.topic));
  });
  return groups;
}

/** Link that opens quick practice for a topic on the student's own device (Skills view; see js/app.js `practice`). */
export function practiceLink(base, topic) {
  const u = new URL(String(base || 'https://example.invalid/'));
  u.search = ''; u.hash = '';
  u.searchParams.set('view', 'skills');
  u.searchParams.set('practice', String(topic || '').trim());
  return u.href;
}
/* ------------------------------------------------------------------ analytics */

/** Bar widths (0-100) for a list of { sessions }. */
export function barPercents(list, key = 'sessions') {
  const max = Math.max(0, ...list.map((x) => x[key] || 0));
  return list.map((x) => (max ? Math.round(((x[key] || 0) / max) * 100) : 0));
}
export function fmtChange(v) { return v === null || v === undefined ? 'not enough data' : `${v > 0 ? '+' : ''}${v} points`; }

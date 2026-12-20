// Class Hub on the student home: "Up next" rows from profile.hub, shared date/status helpers, teacher-reminder banner.
// The Today strip (today.js) takes what is due now; Up next lists the rest.
// Rows reuse the home's .row / element-tile style. Tokens only (css/hub.css, css/home.css).

import { h, icon } from '../../ui.js';
import { elementTile, symbolOf } from './parts.js';
import { formatDue } from '../../lib/dates.js';
import { toMs, dueOf, isDone, dayDiff } from '../../lib/today.js';

// ms epoch, due time and "handed in" live in js/lib/today.js (the Today strip uses the same rules); re-exported for the calendar.
export { toMs, dueOf, isDone };
const weekday = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short' });
const dateShort = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** { text, tone } chip for an assignment at `now` (tone: info | warn | muted). */
export function assignmentChip(a, now = Date.now()) {
  const due = dueOf(a); const opens = toMs(a.opensAt);
  if (isDone(a)) {
    if (a.status === 'late' || a.late) return { text: 'Late', tone: 'warn' };
    return { text: a.status === 'graded' || a.status === 'released' ? 'Graded' : 'Turned in', tone: 'muted' };
  }
  if (a.status === 'missing') return { text: 'Missing', tone: 'warn' };
  if (a.status === 'late') return { text: 'Late', tone: 'warn' };
  if (opens != null && opens > now) return { text: dayDiff(opens, now) < 7 ? `Opens ${weekday(opens)}` : `Opens ${dateShort(opens)}`, tone: 'muted' };
  if (a.required === false) return { text: 'Optional practice', tone: 'muted' };
  if (due != null) {
    if (due < now) return { text: 'Late', tone: 'warn' };
    const d = dayDiff(due, now);
    if (d === 0) return { text: 'Due today', tone: 'info' };
    if (d === 1) return { text: 'Due tomorrow', tone: 'info' };
    return { text: d < 7 ? `Due ${weekday(due)}` : `Due ${dateShort(due)}`, tone: 'muted' };
  }
  return { text: 'No due date', tone: 'muted' };
}

export const dueText = (a) => formatDue(dueOf(a));

/** Assignments not yet turned in, due soonest first (no due date last). */
export function upcomingAssignments(hub) {
  const list = hub && Array.isArray(hub.assignments) ? hub.assignments : [];
  return list.filter((a) => !isDone(a)).sort((x, y) => (dueOf(x) ?? Infinity) - (dueOf(y) ?? Infinity));
}

export const chipEl = (c, testid) => h('span', { class: `chip hub-chip hub-chip--${c.tone}`, dataset: testid ? { testid } : {} }, c.text);

/** One assignment row. Opens the test with the assignment's allowed modes (no code typed). */
export function assignmentRow(ctx, a, { now = Date.now() } = {}) {
  const c = assignmentChip(a, now);
  const opens = toMs(a.opensAt);
  const done = isDone(a);
  const locked = (opens != null && opens > now) || (a.canSubmit === false && !done);
  const meta = [dueText(a), a.percentDone > 0 && !done ? `${Math.round(a.percentDone)}% done` : null].filter(Boolean).join(' · ');
  return h('li', { class: 'row', dataset: { testid: `assignment-${a.id}`, code: a.testCode } },
    elementTile(symbolOf(a.testCode), null),
    h('div', { class: 'row__main' },
      h('span', { class: 'row__title' }, a.title || a.testCode),
      h('span', { class: 'row__meta' }, meta),
      chipEl(c, `assignment-chip-${a.id}`)),
    h('div', { class: 'row__actions' }, !done && dueOf(a) != null ? h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: `assignment-study-${a.id}` }, 'aria-label': `Study plan for ${a.title || a.testCode}`,
      on: { click: () => ctx.navigate('study', { code: String(a.testCode).toUpperCase() }) } }, 'Study') : null, locked || done ? null
      : h('button', { type: 'button', class: 'btn btn--primary btn--sm', dataset: { testid: `assignment-open-${a.id}` },
        on: { click: () => ctx.openTest(a.testCode, { modes: a.modes, mode: a.lastMode || (a.modes && a.modes[0]) || null }) } },
      a.percentDone > 0 ? 'Continue' : 'Open', icon('right', { size: 14 }))));
}

/**
 * The "Up next" list: assignments not yet turned in, soonest first, leaving out the ones the Today strip already shows (`skip`: ids).
 * Returns the section element, or null when nothing is left.
 */
export function upNextList(ctx, profile, { skip = new Set(), now = Date.now(), limit = 5 } = {}) {
  const items = upcomingAssignments(profile.hub).filter((a) => !skip.has(String(a.id))).slice(0, limit);
  if (!items.length) return null;
  return h('section', { class: 'home-section home-upnext__list', id: 'home-upnext-list', 'aria-label': 'Up next', tabindex: '-1' },
    h('h2', { class: 'home-section__title' }, 'Up next'),
    h('ul', { class: 'rows', dataset: { testid: 'up-next-list' } }, items.map((a) => assignmentRow(ctx, a, { now }))));
}

/** Banner for tests the teacher reminded this student about. */
export function reminderBanner(ctx, profile) {
  const hub = profile.hub;
  const codes = hub && Array.isArray(hub.reminders) ? hub.reminders : [];
  if (!codes.length) return null;
  const titleOf = (code) => ((hub.assignments || []).find((a) => a.testCode === code) || {}).title || code;
  return h('div', { class: 'hub-student hub-banner', role: 'status', dataset: { testid: 'reminder-banner' } },
    icon('alert', { size: 16 }),
    h('span', {}, codes.length === 1 ? `Your teacher reminded you about ${titleOf(codes[0])}` : `Your teacher reminded you about ${codes.length} assignments`),
    h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: () => ctx.openTest(codes[0]) } }, 'Open'));
}

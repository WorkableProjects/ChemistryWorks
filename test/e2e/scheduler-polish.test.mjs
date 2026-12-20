// Chem Scheduler polish and edge cases (#65) and compatibility with an older backend (#67).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid, signIn, noHorizontalScroll } from './helpers.mjs';
import { mockScheduler, openApp, ymd, addDays, at, savedSlots, POLICIES } from './scheduler-helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const waitToast = (s, re) => s.page.waitForFunction((src) => [...document.querySelectorAll('.cs-toast')].some((t) => new RegExp(src).test(t.textContent)), re.source);
const slotAt = (id, tutor, start, mins, extra = {}) => ({ id, tutor_email: tutor, start: start.toISOString(), end: new Date(start.getTime() + mins * 60000).toISOString(), location: 'Rm 12',
  status: 'open', blocked: false, tutors: [tutor], ...extra });
/** Jump the calendar to a date through the Ctrl+K palette. */
async function goTo(s, phrase) {
  await s.page.keyboard.press('Control+k');
  await s.page.locator(tid('csa-palette-input')).fill(phrase);
  await s.page.keyboard.press('Enter');
}

// ---------- multi-day banners across week and month boundaries ----------
test('a multi-day event continues across a week and a month boundary in Month, Week and Tutors views', async () => {
  const s = await newSession(env, { viewport: { width: 1400, height: 900 } });
  try {
    // Sat Dec 28 2030 to Thu Jan 3 2031: crosses a week boundary (Sat to Sun) and the month boundary.
    mockScheduler(s, { events: [{ id: 'fin', title: 'Finals week', type: 'event', start_date: '2030-12-28', end_date: '2031-01-03', tutor_email: '' }] });
    await openApp(s);
    await goTo(s, '12/30/2030');
    await s.page.locator(tid('csa-month')).waitFor();
    const month = s.page.locator('.csa-month .csa-banner', { hasText: 'Finals week' });
    assert.equal(await month.count(), 2, 'one banner per week row, not per day');
    const classes = await month.evaluateAll((els) => els.map((e) => e.className));
    assert.match(classes[0], /is-more/, 'the first piece says it goes on');
    assert.doesNotMatch(classes[0], /is-cont/);
    assert.match(classes[1], /is-cont/, 'the second piece says it continues');
    assert.doesNotMatch(classes[1], /is-more/);
    // The second piece spans Sun Dec 29 to Thu Jan 3 (6 columns).
    assert.equal(await month.nth(1).evaluate((e) => e.style.gridColumn), '1 / 7');
    // Week view: the week of Dec 29 shows the continuing piece; the next week (Jan 5) shows none.
    await s.page.locator(tid('csa-view-week')).click();
    const allDay = s.page.locator('.csa-tg__allday .csa-banner', { hasText: 'Finals week' });
    assert.equal(await allDay.count(), 1);
    assert.match(await allDay.getAttribute('class'), /is-cont/);
    await s.page.locator(tid('csa-next')).click();
    assert.equal(await s.page.locator('.csa-banner', { hasText: 'Finals week' }).count(), 0);
    await s.page.locator(tid('csa-prev')).click();
    await s.page.locator(tid('csa-prev')).click(); // the week of Dec 22: the event starts on its last day
    const first = s.page.locator('.csa-tg__allday .csa-banner', { hasText: 'Finals week' });
    assert.equal(await first.count(), 1);
    assert.match(await first.getAttribute('class'), /is-more/);
    // Tutors view for the continuing week.
    await s.page.locator(tid('csa-next')).click();
    await s.page.locator(tid('csa-view-tutors')).click();
    const lane = s.page.locator('.csa-lanes__banners .csa-banner', { hasText: 'Finals week' });
    assert.equal(await lane.count(), 1);
    assert.match(await lane.getAttribute('class'), /is-cont/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

// ---------- Tutors view with many tutors and sessions ----------
test('Tutors view with 12 tutors and a crowded day: no sideways page scroll, rows stay compact, extra sessions fold into "+N more"', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 800 } });
  try {
    const names = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hana', 'Ivo', 'Jo', 'Kim', 'Lou'];
    const people = [{ email: 'own@x.org', name: 'Owner', role: 'owner' }, ...names.map((n) => ({ email: `${n.toLowerCase()}@x.org`, name: `${n} Longname`, role: 'tutor' }))];
    // Monday of this week 3 PM onward: Ana has 7 sessions that day; everyone else has one.
    const monday = addDays(new Date(), -new Date().getDay() + 1);
    const slots = [];
    for (let i = 0; i < 7; i++) slots.push(slotAt(`a${i}`, 'ana@x.org', new Date(monday.getFullYear(), monday.getMonth(), monday.getDate(), 12 + i, 0), 30));
    names.slice(1).forEach((n, i) => slots.push(slotAt(`o${i}`, `${n.toLowerCase()}@x.org`, new Date(monday.getFullYear(), monday.getMonth(), monday.getDate(), 15, 0), 30)));
    mockScheduler(s, { people, slots });
    await openApp(s);
    await s.page.locator(tid('csa-view-tutors')).click();
    const lanes = s.page.locator(tid('csa-lanes'));
    await lanes.waitFor();
    assert.equal(await lanes.locator('.csa-lanes__who').count(), 13, 'the owner plus 12 tutors');
    assert.equal(await noHorizontalScroll(s.page), true, 'the board scrolls inside itself, not the page');
    const more = lanes.locator(tid('csa-lanes-more'));
    assert.equal(await more.count(), 1);
    assert.match(await more.textContent(), /\+4 more/);
    assert.equal(await lanes.locator('.csa-lanes__cell .csa-chip').count() >= 12, true);
    // Rows are readable: each tutor row stays under 220 px tall even for the crowded one, and the name and hours are not clipped.
    const heights = await lanes.locator('.csa-lanes__who').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
    assert.ok(Math.max(...heights) < 220, `row heights ${heights}`);
    const clipped = await lanes.locator('.csa-lanes__who strong').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
    assert.equal(clipped, 0, 'tutor names are not cut off');
    assert.match(await lanes.locator('.csa-lanes__who', { hasText: 'Ana L.' }).first().textContent(), /3\.5h this week/);
    await more.click(); // opens the day view
    await s.page.locator(tid('csa-timegrid')).waitFor();
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

// ---------- Up next ----------
test('Up next: an empty state with no bookings, and "in progress" for a session happening right now', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s);
    await openApp(s);
    assert.match(await s.page.locator('.csa-strip').textContent(), /No booked sessions coming up/);
    assert.equal(await s.page.locator(tid('csa-upnext')).count(), 0);
  } finally { await s.close(); }
  const t = await newSession(env);
  try {
    const now = new Date(Date.now() - 10 * 60000);
    const sl = slotAt('now', 'ana@x.org', now, 30);
    const later = slotAt('later', 'ana@x.org', new Date(Date.now() + 3 * 3600000), 30);
    const bk = (id, slot, who) => ({ id, slot_id: slot.id, student_email: `${who}@x.org`, student_name: who, status: 'booked', start: slot.start, end: slot.end, location: 'Rm 12', tutor_email: 'ana@x.org', tutors: ['ana@x.org'], note: 'Moles' });
    mockScheduler(t, { slots: [sl, later], bookings: [bk('b1', sl, 'Sam'), bk('b2', later, 'Kim')] });
    await openApp(t);
    const cards = t.page.locator(tid('csa-upnext'));
    assert.equal(await cards.count(), 2);
    assert.match(await cards.first().textContent(), /in progress.*Sam/s);
    assert.match(await cards.nth(1).textContent(), /in [23] h.*Kim/s);
  } finally { await t.close(); }
});

// ---------- optimistic cancel ----------
test('admin cancel is optimistic: the booking leaves at once, and comes back with an error when the server fails', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const sl = slotAt('s1', 'ana@x.org', at(1, 16), 30);
    const bk = { id: 'bk1', slot_id: 's1', student_email: 'sam@x.org', student_name: 'Sam Lee', status: 'booked', start: sl.start, end: sl.end, location: 'Rm 12', tutor_email: 'ana@x.org', tutors: ['ana@x.org'], note: 'Moles' };
    const st = mockScheduler(s, { slots: [sl], bookings: [bk], fail: { csCancelBooking: 'forbidden' } });
    await openApp(s);
    await s.page.keyboard.press('a');
    const agenda = s.page.locator(tid('csa-agenda'));
    await agenda.getByRole('button', { name: /Sam Lee/ }).click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: /Cancel booking for Sam Lee/ }).click();
    const reasonDialog = s.page.locator('dialog[open]');
    await reasonDialog.getByRole('button', { name: 'Cancel booking' }).click();
    await waitToast(s, /You do not have permission to do that\. The booking was not cancelled\./);
    assert.equal(st.calls.filter((c) => c.action === 'csCancelBooking').length, 1);
    assert.match(await agenda.textContent(), /Sam Lee/, 'the booking is back');
    assert.equal(st.bookings[0].status, 'booked');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('admin cancel while offline: the booking comes back and the message says the server could not be reached', async () => {
  const s = await newSession(env);
  try {
    const sl = slotAt('s1', 'ana@x.org', at(1, 16), 30);
    const bk = { id: 'bk1', slot_id: 's1', student_email: 'sam@x.org', student_name: 'Sam Lee', status: 'booked', start: sl.start, end: sl.end, location: 'Rm 12', tutor_email: 'ana@x.org', tutors: ['ana@x.org'] };
    mockScheduler(s, { slots: [sl], bookings: [bk] });
    await openApp(s);
    await s.page.keyboard.press('a');
    const agenda = s.page.locator(tid('csa-agenda'));
    await agenda.getByRole('button', { name: /Sam Lee/ }).click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: /Cancel booking for Sam Lee/ }).click();
    s.modes.gas = 'fail';
    await s.page.locator('dialog[open]').getByRole('button', { name: 'Cancel booking' }).click();
    await waitToast(s, /Could not reach the server.*not cancelled/);
    assert.match(await agenda.textContent(), /Sam Lee/);
  } finally { await s.close(); }
});

test('admin cancel that works: the booking is gone and the toast confirms', async () => {
  const s = await newSession(env);
  try {
    const sl = slotAt('s1', 'ana@x.org', at(1, 16), 30);
    const bk = { id: 'bk1', slot_id: 's1', student_email: 'sam@x.org', student_name: 'Sam Lee', status: 'booked', start: sl.start, end: sl.end, location: 'Rm 12', tutor_email: 'ana@x.org', tutors: ['ana@x.org'] };
    const st = mockScheduler(s, { slots: [sl], bookings: [bk] });
    await openApp(s);
    await s.page.keyboard.press('a');
    const agenda = s.page.locator(tid('csa-agenda'));
    await agenda.getByRole('button', { name: /Sam Lee/ }).click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: /Cancel booking for Sam Lee/ }).click();
    await s.page.locator('dialog[open]').getByRole('button', { name: 'Cancel booking' }).click();
    await waitToast(s, /Booking cancelled/);
    assert.equal(st.calls.filter((c) => c.action === 'csCancelBooking').length, 1);
    assert.doesNotMatch(await agenda.textContent(), /Sam Lee/);
  } finally { await s.close(); }
});

// ---------- drag near the edges, undo ----------
test('dragging a session below the grid or above it stays inside the grid; Undo restores co-tutors, color, name and limit', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const tomorrow = at(1, 12);
    const sl = slotAt('s1', 'ana@x.org', at(1, 18), 30, { color: '#12ab9f', title: 'Unit 3 review', capacity: 3, tutors: ['ana@x.org', 'own@x.org'], co_tutors: 'own@x.org' });
    const st = mockScheduler(s, { slots: [sl] });
    await openApp(s);
    await s.page.locator(tid('csa-jump')).click();
    await s.page.locator(tid('csa-mini')).getByRole('button', { name: tomorrow.toDateString() }).first().click();
    await s.page.keyboard.press('w');
    await s.page.locator(tid('csa-timegrid')).waitFor();
    await s.page.locator('.csa-tgwrap').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const block = s.page.locator('.csa-block[data-id="s1"]');
    const b = await block.boundingBox();
    const col = await s.page.locator(`.csa-tg__col[data-date="${ymd(tomorrow)}"]`).boundingBox();
    // Drag far below the bottom of the grid.
    await s.page.mouse.move(b.x + 20, b.y + 8);
    await s.page.mouse.down();
    await s.page.mouse.move(b.x + 20, b.y + 40, { steps: 3 });
    await s.page.mouse.move(b.x + 20, col.y + col.height + 300, { steps: 4 });
    await s.page.mouse.up();
    await s.page.waitForFunction(() => document.querySelector('.csa-toast__undo'));
    const moved = savedSlots(st)[0];
    const d = new Date(moved.start);
    assert.deepEqual([d.getHours(), d.getMinutes()], [18, 30], 'clamped so the 30-minute block ends at the grid bottom (7 PM)');
    assert.equal(new Date(moved.end).getHours(), 19);
    assert.equal(moved.co_tutors, undefined, 'a move does not touch the other fields');
    await s.page.locator('.csa-toast__undo').click();
    await waitToast(s, /Change undone/);
    const undo = savedSlots(st)[0];
    assert.deepEqual([undo.id, undo.start, undo.end], ['s1', sl.start, sl.end]);
    assert.deepEqual(undo.co_tutors, ['own@x.org']);
    assert.deepEqual([undo.color, undo.title, undo.capacity], ['#12ab9f', 'Unit 3 review', 3]);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('dragging a session across days keeps its time of day; resizing is capped at 4 hours', async () => {
  const s = await newSession(env, { viewport: { width: 1400, height: 900 } });
  try {
    const mon = addDays(new Date(), 1 - new Date().getDay() + 7); // next Monday
    const sl = slotAt('s1', 'ana@x.org', new Date(mon.getFullYear(), mon.getMonth(), mon.getDate(), 16, 0), 30);
    const st = mockScheduler(s, { slots: [sl] });
    await openApp(s);
    await goTo(s, ymd(mon));
    await s.page.keyboard.press('w');
    await s.page.locator(tid('csa-timegrid')).waitFor();
    await s.page.locator('.csa-tgwrap').evaluate((el) => { el.scrollTop = 0; });
    const block = s.page.locator('.csa-block[data-id="s1"]');
    await block.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const b = await block.boundingBox();
    const next = await s.page.locator(`.csa-tg__col[data-date="${ymd(addDays(mon, 1))}"]`).boundingBox();
    await s.page.mouse.move(b.x + 20, b.y + 8);
    await s.page.mouse.down();
    await s.page.mouse.move(b.x + 40, b.y + 8, { steps: 3 });
    await s.page.mouse.move(next.x + 20, b.y + 8, { steps: 6 });
    await s.page.mouse.up();
    await s.page.waitForFunction(() => document.querySelector('.csa-toast__undo'));
    const moved = savedSlots(st)[0];
    assert.equal(ymd(new Date(moved.start)), ymd(addDays(mon, 1)));
    assert.equal(new Date(moved.start).getHours(), 16);
    // Resize far down: capped at 4 hours.
    const grip = s.page.locator('.csa-block[data-id="s1"] .csa-block__grip');
    const g = await grip.boundingBox();
    await s.page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await s.page.mouse.down();
    await s.page.mouse.move(g.x + g.width / 2, g.y + 100, { steps: 4 });
    await s.page.mouse.move(g.x + g.width / 2, g.y + 64 * 8, { steps: 6 });
    await s.page.mouse.up();
    await s.page.waitForFunction(() => document.querySelectorAll('.cs-toast').length > 1);
    const resized = savedSlots(st)[0];
    const len = (new Date(resized.end) - new Date(resized.start)) / 60000;
    assert.ok(len <= 240 && len >= 30, `length ${len}`);
  } finally { await s.close(); }
});

// ---------- command palette ----------
test('palette: "tomorrow", "next mon" and "12/15" jump to dates; Cmd+K opens it; empty state explains', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s);
    await openApp(s);
    const input = s.page.locator(tid('csa-palette-input'));
    const items = () => s.page.locator('.csa-palette__item').allTextContents();
    await s.page.keyboard.press('Meta+k');
    await input.waitFor();
    const today = new Date();
    await input.fill('tomorrow');
    assert.match((await items())[0], new RegExp(`Go to ${addDays(today, 1).toDateString()}`));
    const nextMon = addDays(today, 7 - today.getDay() + 1);
    await input.fill('next mon');
    assert.match((await items())[0], new RegExp(`Go to ${nextMon.toDateString()}`));
    await input.fill('12/15/2030');
    assert.match((await items())[0], /Go to Sun Dec 15 2030/);
    await input.fill('12/15');
    assert.match((await items())[0], /Go to \w{3} Dec 15 \d{4}/);
    await input.fill('zzzz nothing');
    assert.match(await s.page.locator(tid('csa-palette-empty')).textContent(), /Nothing matches.*tomorrow.*next mon.*12\/15/);
    await input.fill('12/15/2030');
    await s.page.keyboard.press('Enter');
    assert.match(await s.page.locator(tid('csa-title')).textContent(), /December 2030/);
    await s.page.keyboard.press('Control+k'); // and Ctrl+K still works
    await input.waitFor();
    await s.page.keyboard.press('Escape');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

// ---------- profile photo fallback ----------
test('the profile photo falls back to initials when it fails to load, or when the backend sends none', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s, { me: { picture: 'https://lh3.googleusercontent.com/broken.png' },
      people: [{ email: 'own@x.org', name: 'Olive Owner', role: 'owner', picture: 'https://lh3.googleusercontent.com/broken.png' }, { email: 'ana@x.org', name: 'Ana Tutor', role: 'tutor' }] });
    await openApp(s);
    await s.page.waitForFunction(() => document.querySelectorAll('.csa-gear--me').length === 1);
    await s.page.waitForFunction(() => !document.querySelector('.csa-gear--me img'));
    assert.match(await s.page.locator('.csa-gear--me .csa-avatar').textContent(), /OO/);
    assert.equal(await s.page.locator('.csa-avatar.has-pic').count(), 0);
    // Ana never had a photo: initials too.
    assert.match(await s.page.locator('.csa-tutor', { hasText: 'Ana' }).locator('.csa-avatar').textContent(), /AT/);
  } finally { await s.close(); }
});

// ---------- 360 px ----------
test('at 360 px the details panel and the create dialog fit the screen', async () => {
  const s = await newSession(env, { viewport: { width: 360, height: 740 } });
  try {
    const sl = slotAt('s1', 'ana@x.org', at(1, 16), 30, { title: 'Unit 3 review' });
    mockScheduler(s, { slots: [sl], people: [{ email: 'own@x.org', name: 'Owner', role: 'owner' }, { email: 'ana@x.org', name: 'Ana', role: 'tutor' }, { email: 'ben@x.org', name: 'Ben', role: 'tutor' }],
      policies: { locations: ['Room 214', 'Library'], allow_custom_location: true } });
    await openApp(s, '/?admin=true&app=cs').catch(async () => { await s.page.locator(tid('csa-agenda')).waitFor(); });
    await s.page.locator(tid('csa-agenda')).waitFor();
    await s.page.locator(tid('csa-agenda')).getByRole('button', { name: /Unit 3 review/ }).click();
    const pop = s.page.locator(tid('csa-pop'));
    await pop.waitFor();
    await s.page.waitForFunction(() => !document.querySelector('.csa-insp').getAnimations().length); // it slides in first
    const box = await pop.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 360 + 1, `details panel x ${box.x}, w ${box.width}`);
    assert.equal(await pop.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, 'no sideways scroll inside the panel');
    assert.equal(await noHorizontalScroll(s.page), true);
    await pop.getByRole('button', { name: 'Edit' }).click();
    const dlg = s.page.locator(tid('csa-create-dialog'));
    await dlg.waitFor();
    await dlg.locator(tid('csa-time-mode-custom')).click();
    const d = await dlg.boundingBox();
    assert.ok(d.x >= 0 && d.x + d.width <= 361, `dialog x ${d.x}, w ${d.width}`);
    assert.equal(await dlg.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, 'no sideways scroll inside the dialog');
    // Every field fits inside the dialog.
    const wide = await dlg.locator('input, select, button').evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 361; }).length);
    assert.equal(wide, 0);
    assert.equal(await noHorizontalScroll(s.page), true);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('arrow keys move between days in the month grid and are kept from scrolling the page; elsewhere Up and Down are left to the browser', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 420 } });
  try {
    mockScheduler(s);
    await openApp(s);
    const today = new Date();
    const cell = s.page.locator(tid(`csa-day-${ymd(today)}`)).locator('.csa-day__num');
    await cell.focus();
    // On a day button the arrow is handled (default prevented) so the page does not also scroll.
    const handled = await s.page.evaluate(() => {
      const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      document.activeElement.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    assert.equal(handled, true);
    assert.equal(await s.page.evaluate(() => document.activeElement.closest('.csa-day')?.dataset.date), ymd(addDays(today, 7)));
    // Outside the grid, Up/Down are not intercepted (so the page can scroll).
    const prevented = await s.page.evaluate(() => {
      document.activeElement?.blur();
      const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      document.body.dispatchEvent(down);
      const up = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true });
      document.body.dispatchEvent(up);
      return [down.defaultPrevented, up.defaultPrevented];
    });
    assert.deepEqual(prevented, [false, false]);
    // And typing in the search box keeps arrows for the text field.
    await s.page.locator(tid('csa-search')).focus();
    const inSearch = await s.page.evaluate(() => { const ev = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(ev); return ev.defaultPrevented; });
    assert.equal(inSearch, false);
  } finally { await s.close(); }
});

// ---------- booking window message (student) ----------
function studentMock(s, { bookError, window } = {}) {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const from = addDays(day, -((day.getDay() + 1) % 7));
  const to = addDays(from, 7);
  const start = new Date(addDays(to, -1)); start.setHours(16, 0, 0, 0);
  const end = new Date(start.getTime() + 30 * 60000);
  // The booked session is five days out at 10 am, so it never sits on top of the 4 pm open time in the week grid.
  const mineStart = addDays(day, 5); mineStart.setHours(10, 0, 0, 0);
  const state = { cancelled: [], sessions: [{ id: 'bk1', status: 'booked', start: mineStart.toISOString(), end: new Date(mineStart.getTime() + 1800000).toISOString(), location: 'Room 12', tutor: '', canCancel: true, note: 'Moles' }] };
  s.onGas = (b) => {
    if (b.action === 'csGetWeek') {
      return { result: 'success', window: window || { from: ymd(from), to: ymd(to) }, classId: 'c1', policies: { studentCancel: true, cancelCutoffHours: 0, maxPerWindow: 1 },
        times: [{ start: start.toISOString(), end: end.toISOString(), locations: ['Room 12'] }], events: [], sessions: state.sessions };
    }
    if (b.action === 'csBook') return bookError ? { result: 'error', error: bookError } : { result: 'success', booking: { id: 'bk2', start: b.start, end: b.end, location: 'Room 12' } };
    if (b.action === 'csCancel') { state.cancelled.push(b); return { result: 'success' }; }
    return null;
  };
  return { state, from, to };
}

test('student: the week shows its booking window, and booking outside it explains the Saturday-to-Friday rule', async () => {
  const s = await newSession(env);
  try {
    const { from, to } = studentMock(s, { bookError: 'outside_window' });
    await s.page.goto(s.url + '/');
    await signIn(s.page);
    await s.page.locator(tid('app-cs')).click();
    await s.page.locator(tid('cs-week')).waitFor();
    const note = await s.page.locator(tid('cs-window')).textContent();
    assert.match(note, /You can book times from \w{3}, \w{3} \d+ to \w{3}, \w{3} \d+\. Next week's times open on Saturday\./);
    assert.ok(note.includes(String(from.getDate())) && note.includes(String(addDays(to, -1).getDate())));
    await s.page.locator(`${tid('cs-week')} ${tid('cs-slot')}`).click();
    await s.page.locator('#cs-topic').fill('Moles');
    await s.page.locator(tid('cs-book')).click();
    await s.page.waitForFunction(() => /Saturday to Friday/.test(document.querySelector('.cs-dialog .cs-error')?.textContent || ''));
    assert.match(await s.page.locator('.cs-dialog .cs-error').textContent(), /this week's booking window, Saturday to Friday\. Reload to see the current week/);
  } finally { await s.close(); }
});

test('student: cancelling while offline puts the session back and says the server could not be reached', async () => {
  const s = await newSession(env);
  try {
    studentMock(s);
    await s.page.goto(s.url + '/');
    await signIn(s.page);
    await s.page.locator(tid('app-cs')).click();
    await s.page.locator(tid('cs-tab-sessions')).click();
    await s.page.locator(tid('cs-sessions')).waitFor();
    s.modes.gas = 'fail';
    await s.page.getByRole('button', { name: 'Cancel session' }).click();
    await waitToast(s, /Not cancelled: Could not reach the server/);
    assert.equal(await s.page.getByRole('button', { name: 'Cancel session' }).count(), 1, 'the session and its Cancel button are back');
    assert.equal(await s.page.locator('.cs-tag--cancelled').count(), 0);
  } finally { await s.close(); }
});

// ---------- an older (7.6.x) backend ----------
test('7.6.x backend: the admin app loads, shows initials, creates a slot, and cancels a booking without photo, location or length fields', async () => {
  const s = await newSession(env);
  try {
    const sl = slotAt('s1', 'ana@x.org', at(1, 16), 30);
    const bk = { id: 'bk1', slot_id: 's1', student_email: 'sam@x.org', student_name: 'Sam Lee', status: 'booked', start: sl.start, end: sl.end, location: 'Rm 12', tutor_email: 'ana@x.org', tutors: ['ana@x.org'] };
    const st = mockScheduler(s, { slots: [sl], bookings: [bk] });
    // The 7.6.x answer: no me.picture, no people[].picture and none of the 8.1 policy fields.
    const base = s.onGas;
    s.onGas = (b) => {
      const r = base(b);
      if (b.action === 'csListAll') { r.policies = { ...POLICIES }; delete r.me.picture; r.people = r.people.map(({ picture, ...p }) => p); }
      return r;
    };
    await openApp(s);
    assert.equal(await s.page.locator('.csa-avatar img').count(), 0);
    assert.match(await s.page.locator('.csa-gear--me .csa-avatar').textContent(), /^O/);
    // Create: a plain text location (no presets), preset-length times.
    await s.page.locator(tid('csa-create')).click();
    const form = s.page.locator(tid('csa-slot-form'));
    await form.waitFor();
    const d = form.locator('input[type="date"]').first();
    await d.fill('2030-01-07'); await d.dispatchEvent('change');
    assert.equal(await form.locator(tid('csa-loc-select')).count(), 0);
    await form.locator(tid('csa-loc-text')).fill('Rm 3');
    await s.page.locator(tid('csa-create-dialog')).getByRole('button', { name: 'Add slot' }).click();
    await waitToast(s, /slot added/);
    assert.equal(savedSlots(st)[0].location, 'Rm 3');
    // Policies page: the Locations section is there and empty.
    await s.page.locator(tid('csa-gear')).click();
    await s.page.locator(tid('csa-tab-policies')).click();
    assert.match(await s.page.locator(tid('csa-locations')).textContent(), /No preset locations yet/);
    // A backend without the fields drops them on save: the page says so rather than looking saved.
    const keep = st.policies;
    s.onGas = ((prev) => (b) => { if (b.action === 'csSavePolicies') { st.calls.push(b); return { result: 'success', policies: { ...POLICIES } }; } return prev(b); })(s.onGas);
    await s.page.locator(tid('csa-loc-add')).fill('Room 214');
    await s.page.locator(tid('csa-loc-add-btn')).click();
    await s.page.getByRole('button', { name: 'Save policies' }).click();
    await waitToast(s, /locations were not kept.*Redeploy the latest Code\.gs/);
    assert.ok(keep);
    // Cancel a booking.
    await s.page.locator(tid('csa-tab-calendar')).click();
    await s.page.keyboard.press('a');
    await s.page.locator(tid('csa-agenda')).getByRole('button', { name: /Sam Lee/ }).first().click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: /Cancel booking for Sam Lee/ }).click();
    await s.page.locator('dialog[open]').getByRole('button', { name: 'Cancel booking' }).click();
    await waitToast(s, /Booking cancelled/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('7.6.x backend: a student loads the week, books and cancels with only the fields a 7.6.x Code.gs returns', async () => {
  const s = await newSession(env);
  try {
    const { state } = studentMock(s);
    await s.page.goto(s.url + '/');
    await signIn(s.page);
    await s.page.locator(tid('app-cs')).click();
    await s.page.locator(tid('cs-week')).waitFor();
    await s.page.locator(`${tid('cs-week')} ${tid('cs-slot')}`).click();
    await s.page.locator('#cs-topic').fill('Moles');
    await s.page.locator(tid('cs-book')).click();
    await s.page.locator(tid('cs-sessions')).waitFor();
    await s.page.getByRole('button', { name: 'Cancel session' }).click();
    await waitToast(s, /Cancelled your session/);
    assert.equal(state.cancelled.length, 1);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

// ---------- the redeploy banner says what an older backend is missing (#67) ----------
test('the admin redeploy banner lists what a 7.6.x backend lacks (8.0 photos, then the 8.1 features) and says everything else keeps working', async () => {
  const s = await newSession(env);
  try {
    await s.context.route(/script\.google\.com\/macros\/s\/TEST\/exec\?.*action=ping/, (route) => route.fulfill({ status: 200, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ result: 'success', version: '7.6.2' }) }));
    mockScheduler(s);
    await s.page.goto(s.url + '/?admin=true');
    const banner = s.page.locator(tid('version-banner'));
    await banner.waitFor();
    assert.match(await banner.textContent(), /backend is version 7\.6\.2/);
    assert.match(await banner.locator(tid('version-banner-missing')).textContent(), /^Not updated yet: profile photos in Chem Scheduler; the gradebook, .*Chem Scheduler preset locations.*\. Everything else keeps working\.$/);
  } finally { await s.close(); }
});

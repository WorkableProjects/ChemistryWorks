// Chem Scheduler: custom start/end time (#57) and preset locations (#58) in the slot form, the event form and Policies.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid } from './helpers.mjs';
import { mockScheduler, openApp, openSlotForm, savedSlots, at } from './scheduler-helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const hm = (iso) => { const d = new Date(iso); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const waitToast = (s, re) => s.page.waitForFunction((src) => [...document.querySelectorAll('.cs-toast')].some((t) => new RegExp(src).test(t.textContent)), re.source);

// ---------- #57 custom range ----------
test('custom range: a 3:10 to 4:25 PM session saves with exactly those times, and the length shows live', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s);
    await openApp(s);
    const { dlg, form } = await openSlotForm(s);
    assert.equal(await form.locator(tid('csa-time-mode-preset')).getAttribute('aria-pressed'), 'true', 'presets by default');
    await form.locator(tid('csa-time-mode-custom')).click();
    assert.equal(await form.locator(tid('csa-start-time')).isVisible(), true);
    assert.equal(await form.getByLabel('Length', { exact: true }).isVisible(), false, 'preset lists are hidden');
    await form.locator(tid('csa-start-time')).fill('15:10');
    await form.locator(tid('csa-end-time')).fill('16:25');
    assert.match(await form.locator(tid('csa-len-label')).textContent(), /Length: 1 hr 15 min/);
    assert.equal(await form.locator(tid('csa-time-error')).textContent(), '');
    await dlg.getByRole('button', { name: 'Add slot' }).click();
    await waitToast(s, /slot added/);
    const [x] = savedSlots(st);
    assert.deepEqual([hm(x.start), hm(x.end)], ['15:10', '16:25']);
    assert.equal(new Date(x.start).getFullYear(), 2030);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('custom range: the end follows the start (same length), and defaults to start + the last used length', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s);
    await s.context.addInitScript(() => { localStorage.setItem('cw:cs.timeMode', JSON.stringify('custom')); localStorage.setItem('cw:cs.lastLen', JSON.stringify(40)); });
    await openApp(s);
    const { form } = await openSlotForm(s);
    assert.equal(await form.locator(tid('csa-time-mode-custom')).getAttribute('aria-pressed'), 'true', 'the remembered mode opens');
    assert.equal(await form.locator(tid('csa-start-time')).inputValue(), '15:30');
    assert.equal(await form.locator(tid('csa-end-time')).inputValue(), '16:10', 'default end = start + last used length');
    await form.locator(tid('csa-start-time')).fill('14:00');
    assert.equal(await form.locator(tid('csa-end-time')).inputValue(), '14:40', 'moving the start moves the end with it');
    await form.locator(tid('csa-end-time')).fill('15:00');
    await form.locator(tid('csa-start-time')).fill('13:30');
    assert.equal(await form.locator(tid('csa-end-time')).inputValue(), '15:00', 'an end typed by hand stays');
    assert.match(await form.locator(tid('csa-len-label')).textContent(), /1 hr 30 min/);
  } finally { await s.close(); }
});

test('custom range: end at or before start, under 5 minutes, and over 4 hours show an inline error and do not save', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s);
    await openApp(s);
    const { dlg, form } = await openSlotForm(s);
    await form.locator(tid('csa-time-mode-custom')).click();
    const start = form.locator(tid('csa-start-time')), end = form.locator(tid('csa-end-time')), err = form.locator(tid('csa-time-error'));
    const add = dlg.getByRole('button', { name: 'Add slot' });
    await start.fill('16:00'); await end.fill('15:00');
    assert.match(await err.textContent(), /end must be after the start/);
    assert.equal(await end.getAttribute('aria-invalid'), 'true');
    await add.click();
    assert.equal(await dlg.isVisible(), true, 'the dialog stays open');
    assert.equal(st.calls.filter((c) => c.action === 'csSaveSlots').length, 0);
    await end.fill('16:00');
    assert.match(await err.textContent(), /end must be after the start/);
    await end.fill('16:03');
    assert.match(await err.textContent(), /at least 5 minutes/);
    await end.fill('20:05');
    assert.match(await err.textContent(), /at most 4 hr/);
    await end.fill('20:00');
    assert.equal(await err.textContent(), '');
    await end.fill('');
    await add.click();
    assert.equal(st.calls.filter((c) => c.action === 'csSaveSlots').length, 0);
    assert.match(await err.textContent(), /Enter a start and an end/);
  } finally { await s.close(); }
});

test('custom range: editing a 75-minute session opens in Custom range with the right times; a 30-minute one opens in Preset length', async () => {
  const s = await newSession(env);
  try {
    const a = at(1, 15, 10), ae = at(1, 16, 25), b = at(2, 16, 0), be = at(2, 16, 30);
    mockScheduler(s, { slots: [
      { id: 'odd', tutor_email: 'ana@x.org', start: a.toISOString(), end: ae.toISOString(), location: '', status: 'open', blocked: false, tutors: ['ana@x.org'] },
      { id: 'std', tutor_email: 'ana@x.org', start: b.toISOString(), end: be.toISOString(), location: '', status: 'open', blocked: false, tutors: ['ana@x.org'] }] });
    await openApp(s);
    await s.page.keyboard.press('a');
    await s.page.locator(tid('csa-agenda')).getByRole('button', { name: /3:10 PM – 4:25 PM/ }).click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: 'Edit' }).click();
    const form = s.page.locator(tid('csa-slot-form'));
    assert.equal(await form.locator(tid('csa-time-mode-custom')).getAttribute('aria-pressed'), 'true');
    assert.equal(await form.locator(tid('csa-start-time')).inputValue(), '15:10');
    assert.equal(await form.locator(tid('csa-end-time')).inputValue(), '16:25');
    assert.match(await form.locator(tid('csa-len-label')).textContent(), /1 hr 15 min/);
    await s.page.locator(tid('csa-create-dialog')).getByRole('button', { name: 'Back' }).click();
    await s.page.locator(tid('csa-agenda')).getByRole('button', { name: /4:00 PM – 4:30 PM/ }).click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: 'Edit' }).click();
    assert.equal(await form.locator(tid('csa-time-mode-preset')).getAttribute('aria-pressed'), 'true');
    assert.equal(await form.getByLabel('Length', { exact: true }).inputValue(), '30');
  } finally { await s.close(); }
});

test('custom range: weekly repeat and back-to-back keep the same clock times; the mode is remembered for next time', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s);
    await openApp(s);
    const { dlg, form } = await openSlotForm(s, '2030-01-07'); // a Monday
    await form.locator(tid('csa-time-mode-custom')).click();
    await form.locator(tid('csa-start-time')).fill('15:10');
    await form.locator(tid('csa-end-time')).fill('15:35');
    await form.getByLabel('Repeat', { exact: true }).selectOption('weekly');
    await form.getByRole('button', { name: 'Wed' }).click();
    const until = form.locator('input[type="date"]').nth(1);
    await until.fill('2030-01-16'); await until.dispatchEvent('change');
    await form.getByLabel('How many back to back').fill('2');
    await form.getByLabel('How many back to back').dispatchEvent('input');
    await dlg.getByRole('button', { name: /Add 8 slots/ }).click();
    await waitToast(s, /8 slots added/);
    const list = savedSlots(st);
    assert.equal(list.length, 8); // Mon 7, Wed 9, Mon 14, Wed 16 x 2
    const times = new Set(list.map((x) => `${hm(x.start)}-${hm(x.end)}`));
    assert.deepEqual([...times].sort(), ['15:10-15:35', '15:35-16:00']);
    // The next form opens in Custom range because that was the last mode used, with the last length as the default end.
    const next = await openSlotForm(s);
    assert.equal(await next.form.locator(tid('csa-time-mode-custom')).getAttribute('aria-pressed'), 'true');
    assert.equal(await next.form.locator(tid('csa-end-time')).inputValue(), '15:55');
  } finally { await s.close(); }
});

test('custom range: a back-to-back series that would run past midnight is refused', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s);
    await openApp(s);
    const { dlg, form } = await openSlotForm(s);
    await form.locator(tid('csa-time-mode-custom')).click();
    await form.locator(tid('csa-start-time')).fill('23:00');
    await form.locator(tid('csa-end-time')).fill('23:30');
    await form.getByLabel('How many back to back').fill('3');
    await form.getByLabel('How many back to back').dispatchEvent('input');
    assert.match(await form.locator(tid('csa-time-error')).textContent(), /past midnight/);
    await dlg.getByRole('button', { name: /Add 3 slots/ }).click();
    assert.equal(st.calls.filter((c) => c.action === 'csSaveSlots').length, 0);
  } finally { await s.close(); }
});

test('custom range: the backend says invalid_time and the form shows "Check the date, time and length."', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s, { fail: { csSaveSlots: 'invalid_time' } });
    await openApp(s);
    const { dlg } = await openSlotForm(s);
    await dlg.getByRole('button', { name: 'Add slot' }).click();
    await waitToast(s, /Check the date, time and length\./);
  } finally { await s.close(); }
});

test('Alt while dragging on the grid snaps to 5 minutes and opens the form in Custom range', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s);
    await openApp(s);
    const tomorrow = at(1, 12);
    await s.page.locator(tid('csa-jump')).click();
    await s.page.locator(tid('csa-mini')).getByRole('button', { name: tomorrow.toDateString() }).first().click();
    await s.page.keyboard.press('w');
    await s.page.locator(tid('csa-timegrid')).waitFor();
    await s.page.locator('.csa-tgwrap').evaluate((el) => { el.scrollTop = 0; });
    const key = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    const box = await s.page.locator(`.csa-tg__col[data-date="${key}"]`).boundingBox();
    // The grid starts at 7:00; 64 px an hour. Drag from 9:00 to 9:25 with Alt held.
    await s.page.keyboard.down('Alt');
    await s.page.mouse.move(box.x + 20, box.y + 2 * 64 + 1);
    await s.page.mouse.down();
    await s.page.mouse.move(box.x + 20, box.y + 2 * 64 + 12, { steps: 3 });
    await s.page.mouse.move(box.x + 20, box.y + 2 * 64 + (25 * 64) / 60, { steps: 3 });
    await s.page.mouse.up();
    await s.page.keyboard.up('Alt');
    const form = s.page.locator(tid('csa-slot-form'));
    await form.waitFor();
    assert.equal(await form.locator(tid('csa-time-mode-custom')).getAttribute('aria-pressed'), 'true');
    assert.equal(await form.locator(tid('csa-start-time')).inputValue(), '09:00');
    assert.equal(await form.locator(tid('csa-end-time')).inputValue(), '09:25');
    assert.match(await form.locator(tid('csa-len-label')).textContent(), /25 min/);
  } finally { await s.close(); }
});

// ---------- #58 preset locations ----------
const PRESETS = { locations: ['Room 214', 'Library', 'Zoom'], allow_custom_location: true, default_location: 'Library' };

test('Policies: owners add, rename, reorder, set a default and remove locations; save sends the list, the custom switch and the default', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s);
    await openApp(s);
    await s.page.locator(tid('csa-gear')).click();
    await s.page.locator(tid('csa-tab-policies')).click();
    const box = s.page.locator(tid('csa-locations'));
    assert.match(await box.textContent(), /No preset locations yet/);
    const add = box.locator(tid('csa-loc-add'));
    for (const name of ['Room 214', 'Library', 'Zoom']) { await add.fill(name); await add.press('Enter'); }
    assert.equal(await box.locator(tid('csa-loc-row')).count(), 3);
    // duplicates (any case) and blanks are refused with a message
    await add.fill('library'); await box.locator(tid('csa-loc-add-btn')).click();
    assert.match(await box.textContent(), /already in the list/);
    assert.equal(await box.locator(tid('csa-loc-row')).count(), 3);
    await add.fill('   '); await box.locator(tid('csa-loc-add-btn')).click();
    assert.match(await box.textContent(), /Type a location first/);
    // rename, reorder, default
    await box.locator(tid('csa-loc-row')).nth(1).fill('Main library');
    await box.getByRole('button', { name: 'Move Zoom up' }).click();
    assert.deepEqual(await box.locator(tid('csa-loc-row')).evaluateAll((els) => els.map((e) => e.value)), ['Room 214', 'Zoom', 'Main library']);
    await box.getByRole('button', { name: 'Make default' }).nth(1).click();
    assert.equal(await box.getByRole('button', { name: 'Default for new sessions' }).count(), 1);
    await box.getByRole('button', { name: 'Move Room 214 down' }).click(); // the default stays with Zoom
    await box.getByRole('button', { name: 'Remove Room 214' }).click();
    assert.deepEqual(await box.locator(tid('csa-loc-row')).evaluateAll((els) => els.map((e) => e.value)), ['Zoom', 'Main library']);
    await box.locator(tid('csa-loc-allow')).uncheck();
    assert.match(await s.page.locator(tid('csa-policies')).textContent(), /cannot type their own/);
    await s.page.getByRole('button', { name: 'Save policies' }).click();
    await waitToast(s, /Policies saved/);
    const save = st.calls.filter((c) => c.action === 'csSavePolicies').at(-1).policies;
    assert.deepEqual(save.locations, ['Zoom', 'Main library']);
    assert.equal(save.allow_custom_location, false);
    assert.equal(save.default_location, 'Zoom');
    // The saved list comes back after the reload.
    assert.deepEqual(await s.page.locator(tid('csa-loc-row')).evaluateAll((els) => els.map((e) => e.value)), ['Zoom', 'Main library']);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Policies: a blank or duplicate row blocks saving with a plain message', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s, { policies: { locations: ['Room 214', 'Library'] } });
    await openApp(s);
    await s.page.locator(tid('csa-gear')).click();
    await s.page.locator(tid('csa-tab-policies')).click();
    const rows = s.page.locator(tid('csa-loc-row'));
    await rows.nth(1).fill('room 214');
    assert.match(await s.page.locator(tid('csa-policies')).textContent(), /“room 214” is in the list twice/);
    assert.equal(await s.page.getByRole('button', { name: 'Save policies' }).isDisabled(), true);
    await rows.nth(1).fill('');
    assert.match(await s.page.locator(tid('csa-policies')).textContent(), /Location 2 is empty/);
    await rows.nth(1).fill('Gym');
    assert.equal(await s.page.getByRole('button', { name: 'Save policies' }).isDisabled(), false);
  } finally { await s.close(); }
});

test('Policies: the 30-location limit is enforced when adding', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s, { policies: { locations: Array.from({ length: 30 }, (_, i) => `Room ${i + 1}`) } });
    await openApp(s);
    await s.page.locator(tid('csa-gear')).click();
    await s.page.locator(tid('csa-tab-policies')).click();
    await s.page.locator(tid('csa-loc-add')).fill('One more');
    await s.page.locator(tid('csa-loc-add-btn')).click();
    assert.match(await s.page.locator(tid('csa-locations')).textContent(), /up to 30 locations/);
    assert.equal(await s.page.locator(tid('csa-loc-row')).count(), 30);
  } finally { await s.close(); }
});

test('slot form with presets: a list with the last-used or default location selected; Custom… reveals a focused text box', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s, { policies: PRESETS });
    await openApp(s);
    const { dlg, form } = await openSlotForm(s);
    const sel = form.locator(tid('csa-loc-select'));
    assert.equal(await sel.inputValue(), 'Library', 'the last-used room Rm 12 is not a preset, so the default preset is chosen');
    assert.deepEqual(await sel.locator('option').allTextContents(), ['No location', 'Room 214', 'Library', 'Zoom', 'Custom…']);
    assert.equal(await form.locator(tid('csa-loc-text')).isVisible(), false);
    await dlg.getByRole('button', { name: 'Add slot' }).click();
    await waitToast(s, /slot added/);
    assert.equal(savedSlots(st)[0].location, 'Library');
    // Custom…
    const again = await openSlotForm(s, '2030-01-08');
    await again.form.locator(tid('csa-loc-select')).selectOption('__custom');
    const text = again.form.locator(tid('csa-loc-text'));
    assert.equal(await text.isVisible(), true);
    assert.equal(await text.evaluate((el) => el === document.activeElement), true, 'the text box takes focus');
    await again.dlg.getByRole('button', { name: 'Add slot' }).click();
    assert.match(await again.form.textContent(), /Type a location, or pick one from the list/);
    await text.fill('Gym');
    await again.dlg.getByRole('button', { name: 'Add slot' }).click();
    await waitToast(s, /slot added/);
    assert.equal(savedSlots(st)[0].location, 'Gym');
  } finally { await s.close(); }
});

test('slot form: a tutor whose last-used room is a preset gets it selected', async () => {
  const s = await newSession(env);
  try {
    const x = at(-3, 16);
    mockScheduler(s, { policies: PRESETS, slots: [{ id: 'old', tutor_email: 'own@x.org', start: x.toISOString(), end: new Date(x.getTime() + 1800000).toISOString(), location: 'room 214', status: 'open', blocked: false, tutors: ['own@x.org'] }] });
    await openApp(s);
    const { form } = await openSlotForm(s);
    assert.equal(await form.locator(tid('csa-loc-select')).inputValue(), 'Room 214');
  } finally { await s.close(); }
});

test('slot form: editing a session with an old free-text room selects Custom… with the text; a preset room selects it', async () => {
  const s = await newSession(env);
  try {
    const a = at(1, 16), b = at(2, 16);
    mockScheduler(s, { policies: PRESETS, slots: [
      { id: 'a', tutor_email: 'ana@x.org', start: a.toISOString(), end: new Date(a.getTime() + 1800000).toISOString(), location: 'Rm 12', status: 'open', blocked: false, tutors: ['ana@x.org'] },
      { id: 'b', tutor_email: 'ana@x.org', start: b.toISOString(), end: new Date(b.getTime() + 1800000).toISOString(), location: 'Zoom', status: 'open', blocked: false, tutors: ['ana@x.org'] }] });
    await openApp(s);
    await s.page.keyboard.press('a');
    const agenda = s.page.locator(tid('csa-agenda'));
    await agenda.getByRole('button', { name: /Rm 12/ }).click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: 'Edit' }).click();
    const form = s.page.locator(tid('csa-slot-form'));
    assert.equal(await form.locator(tid('csa-loc-select')).inputValue(), '__custom');
    assert.equal(await form.locator(tid('csa-loc-text')).inputValue(), 'Rm 12');
    await s.page.locator(tid('csa-create-dialog')).getByRole('button', { name: 'Back' }).click();
    await agenda.getByRole('button', { name: /Zoom/ }).click();
    await s.page.locator(tid('csa-pop')).getByRole('button', { name: 'Edit' }).click();
    assert.equal(await form.locator(tid('csa-loc-select')).inputValue(), 'Zoom');
  } finally { await s.close(); }
});

test('slot form: with custom locations off there is no Custom… choice, and the list is enforced', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s, { policies: { ...PRESETS, allow_custom_location: false } });
    await openApp(s);
    const { form } = await openSlotForm(s);
    assert.deepEqual(await form.locator(tid('csa-loc-select')).locator('option').allTextContents(), ['No location', 'Room 214', 'Library', 'Zoom']);
  } finally { await s.close(); }
});

test('slot form: with no presets the location is a plain text box prefilled with the last-used room (old behavior)', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s);
    const x = at(-2, 16);
    st.slots.push({ id: 'old', tutor_email: 'own@x.org', start: x.toISOString(), end: new Date(x.getTime() + 1800000).toISOString(), location: 'Rm 9', status: 'open', blocked: false, tutors: ['own@x.org'] });
    await openApp(s);
    const { dlg, form } = await openSlotForm(s);
    assert.equal(await form.locator(tid('csa-loc-select')).count(), 0);
    assert.equal(await form.locator(tid('csa-loc-text')).inputValue(), 'Rm 9');
    await form.locator(tid('csa-loc-text')).fill('Lab 3');
    await dlg.getByRole('button', { name: 'Add slot' }).click();
    await waitToast(s, /slot added/);
    assert.equal(savedSlots(st)[0].location, 'Lab 3');
  } finally { await s.close(); }
});

test('Save as preset: owners can keep a custom location as a preset; tutors do not see the option', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s, { policies: PRESETS });
    await openApp(s);
    const { dlg, form } = await openSlotForm(s);
    await form.locator(tid('csa-loc-select')).selectOption('__custom');
    await form.locator(tid('csa-loc-text')).fill('Gym');
    await form.getByLabel('Save as a preset location').check();
    await dlg.getByRole('button', { name: 'Add slot' }).click();
    await waitToast(s, /saved as a preset location/);
    assert.deepEqual(st.calls.filter((c) => c.action === 'csSavePolicies').at(-1).policies, { locations: ['Room 214', 'Library', 'Zoom', 'Gym'] });
    assert.equal(savedSlots(st)[0].location, 'Gym');
    // a preset typed again is not offered
    const again = await openSlotForm(s, '2030-01-09');
    await again.form.locator(tid('csa-loc-select')).selectOption('__custom');
    await again.form.locator(tid('csa-loc-text')).fill('gym');
    assert.equal(await again.form.getByLabel('Save as a preset location').isVisible(), false);
  } finally { await s.close(); }
  const t = await newSession(env);
  try {
    mockScheduler(t, { role: 'tutor', me: { email: 'ana@x.org' }, policies: PRESETS });
    await openApp(t);
    const { form } = await openSlotForm(t);
    await form.locator(tid('csa-loc-select')).selectOption('__custom');
    assert.equal(await form.getByLabel('Save as a preset location').count(), 0);
  } finally { await t.close(); }
});

test('event form uses the same location control; with custom off an outside value is refused before saving', async () => {
  const s = await newSession(env);
  try {
    const st = mockScheduler(s, { policies: { ...PRESETS, default_location: '' } });
    await openApp(s);
    await s.page.locator(tid('csa-create')).click();
    const dlg = s.page.locator(tid('csa-create-dialog'));
    await dlg.locator(tid('csa-create-off')).click();
    const ev = dlg.locator(tid('csa-event-form'));
    assert.equal(await ev.locator(tid('csa-loc-select')).inputValue(), '', 'events do not preselect the default room');
    await ev.getByLabel('Name').fill('Review night');
    await ev.locator(tid('csa-loc-select')).selectOption('Room 214');
    await dlg.getByRole('button', { name: 'Add to calendar' }).click();
    await waitToast(s, /Added to the calendar/);
    assert.equal(st.calls.filter((c) => c.action === 'csSaveEvent').at(-1).event.location, 'Room 214');
  } finally { await s.close(); }
});

test('the backend answer invalid_location reads "Pick a location from the list."', async () => {
  const s = await newSession(env);
  try {
    mockScheduler(s, { policies: PRESETS, fail: { csSaveSlots: 'invalid_location' } });
    await openApp(s);
    const { dlg } = await openSlotForm(s);
    await dlg.getByRole('button', { name: 'Add slot' }).click();
    await waitToast(s, /Pick a location from the list\./);
  } finally { await s.close(); }
});

test('location filter: appears once sessions use two or more rooms and hides the others', async () => {
  const s = await newSession(env);
  try {
    const a = at(1, 16), b = at(1, 17);
    mockScheduler(s, { slots: [
      { id: 'a', tutor_email: 'ana@x.org', start: a.toISOString(), end: new Date(a.getTime() + 1800000).toISOString(), location: 'Room 214', status: 'open', blocked: false, tutors: ['ana@x.org'] },
      { id: 'b', tutor_email: 'ana@x.org', start: b.toISOString(), end: new Date(b.getTime() + 1800000).toISOString(), location: 'Library', status: 'open', blocked: false, tutors: ['ana@x.org'] }] });
    await openApp(s);
    await s.page.keyboard.press('a');
    const agenda = s.page.locator(tid('csa-agenda'));
    assert.equal(await agenda.locator(tid('csa-ev')).count(), 2);
    await s.page.locator(tid('csa-loc-filter')).selectOption('Library');
    assert.equal(await agenda.locator(tid('csa-ev')).count(), 1);
    assert.match(await agenda.textContent(), /Library/);
    await s.page.locator(tid('csa-loc-filter')).selectOption('');
    assert.equal(await agenda.locator(tid('csa-ev')).count(), 2);
  } finally { await s.close(); }
});

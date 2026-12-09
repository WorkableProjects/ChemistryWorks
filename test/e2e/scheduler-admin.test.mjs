// Chem Scheduler as its own app: teacher launcher, calendar (month, week, schedule), create dialog, quick-view card,
// bookings filters, owner pages, viewer read-only, feed link, and the at-risk list in the ChemWorks panel.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid, unlockAdmin } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function mock(s, role) {
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(16, 0, 0, 0);
  const e = new Date(d.getTime() + 30 * 60000);
  const o = new Date(d.getTime() + 60 * 60000), oe = new Date(o.getTime() + 30 * 60000);
  const state = { calls: [], slots: [
    { id: 'sl1', tutor_email: 'ana@x.org', start: d.toISOString(), end: e.toISOString(), location: 'Rm 12', status: 'booked', blocked: false },
    { id: 'sl2', tutor_email: 'ana@x.org', start: o.toISOString(), end: oe.toISOString(), location: 'Rm 12', status: 'open', blocked: false }] };
  s.onGas = (b) => {
    if (!String(b.action).startsWith('cs')) return null;
    state.calls.push(b);
    if (b.action === 'csListAll') {
      return { result: 'success', me: { email: 'own@x.org', role }, window: { from: '', to: '' }, slots: state.slots,
        bookings: [{ id: 'bk1', slot_id: 'sl1', student_email: 'sam@x.org', student_name: 'Sam Lee', class_id: 'c1', test_id: 'CHEM101', note: 'Moles', status: 'booked',
          start: d.toISOString(), end: e.toISOString(), location: 'Rm 12', tutor_email: 'ana@x.org', flagged: true }],
        events: [{ id: 'ev1', title: 'Staff day', type: 'holiday', start_date: ymd(d), end_date: ymd(d), tutor_email: '' }],
        assignments: [], classes: [{ id: 'c1', name: 'Period 1', period: '1' }],
        people: [{ email: 'own@x.org', name: 'Owner', role: 'owner' }, { email: 'ana@x.org', name: 'Ana', role: 'tutor' }],
        policies: { studentCancel: true, cancelCutoffHours: 12, revealHours: 24, maxPerWindow: 1, atRiskCount: 2, atRiskWindow: 5, reminderHour: 12, atRiskDiscord: false } };
    }
    return { result: 'success' };
  };
  return state;
}
const openApp = async (s) => { await s.page.goto(s.url + '/?admin=true&app=cs'); await s.page.locator(tid('csa-month')).waitFor(); };

test('teacher launcher opens ChemWorks or Chem Scheduler directly; the ChemWorks sidebar has no scheduler tab', async () => {
  const s = await newSession(env);
  try {
    mock(s, 'owner');
    await s.page.goto(s.url + '/?admin=true');
    await s.page.locator(tid('apps')).waitFor();
    await s.page.locator(tid('app-cs')).click();
    await s.page.locator(tid('csa-month')).waitFor();
    assert.match(s.page.url(), /admin=true&app=cs/);
    await s.page.locator(tid('csa-gear')).click();
    await s.page.locator(tid('csa-apps')).click();
    await s.page.locator(tid('app-cw')).click();
    await s.page.locator(tid('admin')).waitFor();
    assert.equal(await s.page.locator(tid('tab-scheduler')).count(), 0);
    await s.page.locator(tid('open-scheduler')).click();
    await s.page.locator(tid('csa-root')).waitFor();
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('owner: month shows holiday and sessions; click a day to add weekly slots and time off; quick card actions', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = mock(s, 'owner');
    await openApp(s);
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    const cellId = `csa-day-${ymd(tomorrow)}`;
    // Tomorrow may be next month: step there.
    if (!(await s.page.locator(tid(cellId)).count())) await s.page.locator(tid('csa-next')).click();
    const cell = s.page.locator(tid(cellId));
    assert.match(await cell.textContent(), /Sam Lee/); // multi-day banners sit on the week row, not in the cell
    assert.match(await cell.locator('xpath=..').textContent(), /Staff day/);
    // Quick card for the booking
    await cell.getByRole('button', { name: /Booked: Sam Lee/ }).click();
    const pop = s.page.locator(tid('csa-pop'));
    await pop.waitFor();
    assert.match(await pop.textContent(), /Moles.*Holiday: Staff day/s);
    assert.match(await pop.locator('a', { hasText: 'Email' }).getAttribute('href'), /^mailto:sam%40x\.org\?subject=/);
    await s.page.keyboard.press('Escape');
    assert.equal(await pop.count(), 0);

    // Click an empty day far ahead: add a weekly slot on Mon + Wed for two weeks
    await s.page.locator(tid('csa-create')).click();
    const dlg = s.page.locator(tid('csa-create-dialog'));
    await dlg.waitFor();
    const form = dlg.locator(tid('csa-slot-form'));
    await form.locator('input[type="date"]').first().fill('2030-01-07');
    await form.locator('input[type="date"]').first().dispatchEvent('change');
    await form.getByLabel('Repeat', { exact: true }).selectOption('weekly');
    await form.getByRole('button', { name: 'Wed' }).click();
    await form.locator('input[type="date"]').nth(1).fill('2030-01-16');
    await form.locator('input[type="date"]').nth(1).dispatchEvent('change');
    await dlg.getByRole('button', { name: 'Add 4 slots' }).click();
    await s.page.waitForFunction(() => document.querySelector('.cs-toast'));
    const save = st.calls.find((c) => c.action === 'csSaveSlots');
    assert.equal(save.slots.length, 4);
    assert.equal(new Date(save.slots[0].end) - new Date(save.slots[0].start), 30 * 60000);

    // Time off from a day cell's + button
    await cell.hover();
    await cell.getByRole('button', { name: /^Add an open slot on/ }).click();
    await dlg.waitFor();
    await dlg.locator(tid('csa-create-off')).click();
    const ev = dlg.locator(tid('csa-event-form'));
    await ev.getByLabel('Name').fill('Winter break');
    await ev.getByRole('button', { name: '1 week' }).click();
    assert.match(await ev.textContent(), /1 booking already on these days will be flagged/);
    await dlg.getByRole('button', { name: 'Add to calendar' }).click();
    await s.page.waitForFunction(() => document.querySelectorAll('.cs-toast').length);
    const evSave = st.calls.find((c) => c.action === 'csSaveEvent');
    assert.equal(evSave.event.title, 'Winter break');
    assert.equal(evSave.event.start_date, ymd(tomorrow));
    assert.ok(evSave.event.end_date > evSave.event.start_date);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('week view: drag on the grid to draw a slot; drag an open slot to move it (conflict check, then Undo)', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = mock(s, 'owner');
    await openApp(s);
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    await s.page.locator(tid('csa-jump')).click();
    await s.page.locator(tid('csa-mini')).getByRole('button', { name: tomorrow.toDateString() }).first().click(); // day view
    await s.page.keyboard.press('w');
    await s.page.locator(tid('csa-timegrid')).waitFor();
    await s.page.locator('.csa-tgwrap').evaluate((el) => { el.scrollTop = 0; });
    const col = s.page.locator(`.csa-tg__col[data-date="${ymd(tomorrow)}"]`);
    const box = await col.boundingBox();
    // 9:00 to 10:00 (grid starts at 7)
    await s.page.mouse.move(box.x + 20, box.y + 2 * 64 + 2);
    await s.page.mouse.down();
    await s.page.mouse.move(box.x + 20, box.y + 2.5 * 64, { steps: 4 });
    await s.page.mouse.move(box.x + 20, box.y + 3 * 64 + 2, { steps: 4 });
    await s.page.mouse.up();
    const dlg = s.page.locator(tid('csa-create-dialog'));
    await dlg.waitFor();
    assert.match(await dlg.locator('.csa-summary').textContent(), /9:00 AM – 10:00 AM/);
    await dlg.getByRole('button', { name: 'Back' }).click();

    // Move the open 5:00 PM slot down one hour
    const block = s.page.locator('.csa-block[data-id="sl2"]');
    await block.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const b = await block.boundingBox();
    await s.page.mouse.move(b.x + 20, b.y + 8);
    await s.page.mouse.down();
    await s.page.mouse.move(b.x + 20, b.y + 30, { steps: 4 });
    await s.page.mouse.move(b.x + 20, b.y + 8 + 64, { steps: 4 });
    await s.page.mouse.up();
    // Tomorrow is a holiday in the mock, so the move asks first.
    await s.page.getByRole('button', { name: 'Save anyway' }).click();
    await s.page.waitForFunction(() => document.querySelector('.csa-toast__undo'));
    const mv = st.calls.find((c) => c.action === 'csSaveSlots');
    assert.equal(mv.slots[0].id, 'sl2');
    assert.equal(new Date(mv.slots[0].start).getHours(), 18);
    await s.page.locator('.csa-toast__undo').click();
    await s.page.waitForFunction(() => [...document.querySelectorAll('.cs-toast')].some((t) => /undone/.test(t.textContent)));
    assert.equal(new Date(st.calls.filter((c) => c.action === 'csSaveSlots').at(-1).slots[0].start).getHours(), 17);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('bookings filters, assignments, policies preview', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = mock(s, 'owner');
    await openApp(s);
    await s.page.locator(tid('csa-tab-bookings')).click();
    assert.match(await s.page.locator(tid('csa-bookings')).textContent(), /Sam Lee.*On a day off/s);
    await s.page.locator(tid('csa-bfilter-attention')).click();
    assert.match(await s.page.locator(tid('csa-bookings')).textContent(), /Sam Lee/);
    await s.page.locator(tid('csa-bfilter-cancelled')).click();
    assert.match(await s.page.locator(tid('csa-bookings')).textContent(), /No cancelled sessions/);
    await s.page.locator(tid('csa-tab-assignments')).click();
    await s.page.locator(tid('csa-assign')).locator('select').selectOption('ana@x.org');
    await s.page.waitForFunction(() => document.querySelector('.cs-toast'));
    assert.deepEqual(st.calls.filter((c) => c.action === 'csSaveAssignment').map((c) => [c.classId, c.tutorEmail]), [['c1', 'ana@x.org']]);
    await s.page.locator(tid('csa-gear')).click();
    await s.page.locator(tid('csa-tab-policies')).click();
    const pol = s.page.locator(tid('csa-policies'));
    assert.match(await pol.textContent(), /Students can cancel up to 12 hours before/);
    await pol.getByLabel('Cancel cutoff (hours before)').fill('6');
    assert.match(await pol.textContent(), /up to 6 hours before.*Unsaved changes/s);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('viewer sees the calendar without Create, edit actions or owner pages', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    mock(s, 'viewer');
    await openApp(s);
    assert.equal(await s.page.locator(tid('csa-create')).count(), 0);
    assert.equal(await s.page.locator(tid('csa-tab-people')).count(), 0);
    await s.page.locator(tid('csa-tab-bookings')).click();
    await s.page.locator(tid('csa-bookings')).waitFor();
    assert.equal(await s.page.getByRole('button', { name: 'Cancel', exact: true }).count(), 0);
  } finally { await s.close(); }
});

test('feed link and the at-risk students list in ChemWorks', async () => {
  const s = await newSession(env);
  try {
    mock(s, 'owner');
    const base = s.onGas;
    s.onGas = (b) => {
      if (b.action === 'csFeed') return { result: 'success', token: 'tok1' };
      if (b.action === 'csRotateFeed') return { result: 'success', token: 'tok2' };
      if (b.action === 'csAtRiskList') return { result: 'success', students: [{ email: 'sam@x.org', name: 'Sam Lee', count: 2, latestId: 's3', bookedFor: '', failed: [{ code: 'CHEM101', pct: 62 }, { code: 'CHEM102', pct: 58 }] }] };
      return base(b);
    };
    await openApp(s);
    await s.page.locator(tid('csa-gear')).click();
    await s.page.locator(tid('csa-tab-feed')).click();
    await s.page.waitForFunction(() => document.querySelector('[data-testid="csa-feed-url"]')?.value.endsWith('k=tok1'));
    await s.page.getByRole('button', { name: 'Make a new link' }).click();
    await s.page.getByRole('button', { name: 'Make new link' }).click();
    await s.page.waitForFunction(() => document.querySelector('[data-testid="csa-feed-url"]')?.value.endsWith('k=tok2'));
    await unlockAdmin(s.page, s.url, { dashboard: true });
    await s.page.locator(tid('tab-atrisk')).click();
    await s.page.locator(`table${tid('atrisk-list')}`).waitFor();
    assert.match(await s.page.locator(tid('atrisk-list')).textContent(), /Sam Lee.*CHEM101.*62%.*Not booked/s);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('one session with several tutors and students: card lists everyone; the form saves co-tutors', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = mock(s, 'owner');
    const base = s.onGas;
    s.onGas = (b) => {
      const r = base(b);
      if (b.action !== 'csListAll') return r;
      r.people.push({ email: 'ben@x.org', name: 'Ben', role: 'tutor' }, { email: 'cy@x.org', name: 'Cy', role: 'tutor' });
      r.slots = r.slots.map((x) => ({ ...x, status: 'open', tutors: x.id === 'sl1' ? ['ana@x.org', 'ben@x.org'] : ['ana@x.org'], co_tutors: x.id === 'sl1' ? 'ben@x.org' : '' }));
      const b1 = r.bookings[0];
      r.bookings = [{ ...b1, tutors: ['ana@x.org', 'ben@x.org'] }, { ...b1, id: 'bk2', student_email: 'kim@x.org', student_name: 'Kim Park', note: 'Gas laws', flagged: false, tutors: ['ana@x.org', 'ben@x.org'] }];
      return r;
    };
    await openApp(s);
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    if (!(await s.page.locator(tid(`csa-day-${ymd(tomorrow)}`)).count())) await s.page.locator(tid('csa-next')).click();
    const cell = s.page.locator(tid(`csa-day-${ymd(tomorrow)}`));
    await cell.getByRole('button', { name: /Booked: 2 students.*Ana and Ben/ }).click();
    const pop = s.page.locator(tid('csa-pop'));
    await pop.waitFor();
    assert.equal(await pop.locator(tid('csa-student')).count(), 2);
    assert.match(await pop.textContent(), /Ana.*Ben.*Sam Lee.*Moles.*Kim Park.*Gas laws/s);
    assert.match(await pop.locator('a', { hasText: 'Email all' }).getAttribute('href'), /^mailto:\?bcc=sam%40x\.org,kim%40x\.org/);
    await pop.getByRole('button', { name: 'Edit' }).click();
    const form = s.page.locator(tid('csa-slot-form'));
    await form.waitFor();
    assert.equal(await form.locator('input[type="date"]').first().isDisabled(), true, 'time locked while students are booked');
    const co = form.locator(tid('csa-cotutors'));
    assert.equal(await co.getByLabel('Ben').isChecked(), true);
    await co.getByLabel('Cy').check();
    const dlg = s.page.locator(tid('csa-create-dialog'));
    await dlg.getByRole('button', { name: 'Save', exact: true }).click();
    await dlg.getByRole('button', { name: 'Save', exact: true }).click(); // tomorrow is a holiday in the mock
    await s.page.waitForFunction(() => document.querySelector('.cs-toast'));
    const save = st.calls.filter((c) => c.action === 'csSaveSlots').at(-1);
    assert.equal(save.slots[0].id, 'sl1');
    assert.deepEqual(save.slots[0].co_tutors.sort(), ['ben@x.org', 'cy@x.org']);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('"Me too" on another tutor\'s session; new slot with a name, max students and a custom hex color; time off with a hex color', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = mock(s, 'owner');
    const base = s.onGas;
    s.onGas = (b) => {
      const r = base(b);
      if (b.action === 'csListAll') r.slots = r.slots.map((x) => (x.id === 'sl2' ? { ...x, color: '#ff00aa', title: 'Unit 3 review', capacity: 4 } : x));
      return r;
    };
    await openApp(s);
    await s.page.keyboard.press('a'); // schedule view lists every session
    const item = s.page.locator(tid('csa-agenda')).getByRole('button', { name: /Unit 3 review/ });
    await item.click();
    const pop = s.page.locator(tid('csa-pop'));
    await pop.waitFor();
    assert.match(await pop.textContent(), /Unit 3 review.*Up to 4 students/s);
    assert.match(await pop.locator('.csa-sw').getAttribute('style'), /--c: #ff00aa/);
    await pop.locator(tid('csa-metoo')).click();
    await s.page.waitForFunction(() => document.querySelector('.cs-toast'));
    assert.deepEqual(st.calls.filter((c) => c.action === 'csJoinSlot').map((c) => [c.id, c.leave]), [['sl2', undefined]]);

    await s.page.locator(tid('csa-create')).click();
    const dlg = s.page.locator(tid('csa-create-dialog'));
    const form = dlg.locator(tid('csa-slot-form'));
    await form.locator('input[type="date"]').first().fill('2030-01-07');
    await form.locator('input[type="date"]').first().dispatchEvent('change');
    await form.locator(tid('csa-slot-title')).fill('Lab practical prep');
    await form.locator(tid('csa-slot-cap')).fill('12');
    await form.locator(tid('csa-color-hex')).fill('#12ab9f');
    assert.equal(await form.locator(tid('csa-color-custom')).inputValue(), '#12ab9f');
    await dlg.getByRole('button', { name: 'Add slot' }).click();
    await s.page.waitForFunction(() => document.querySelectorAll('.cs-toast').length > 1);
    const save = st.calls.filter((c) => c.action === 'csSaveSlots').at(-1).slots[0];
    assert.deepEqual([save.title, save.capacity, save.color], ['Lab practical prep', 12, '#12ab9f']);

    await s.page.locator(tid('csa-create')).click();
    await dlg.locator(tid('csa-create-off')).click();
    const ev = dlg.locator(tid('csa-event-form'));
    await ev.getByLabel('Name').fill('Science fair');
    await ev.getByRole('radio', { name: 'Teal' }).click();
    await ev.locator(tid('csa-color-hex')).fill('7e22ce');
    assert.equal(await ev.getByRole('radio', { name: 'Teal' }).getAttribute('aria-checked'), 'false');
    await dlg.getByRole('button', { name: 'Add to calendar' }).click();
    await s.page.waitForFunction(() => document.querySelectorAll('.cs-toast').length > 2);
    assert.equal(st.calls.filter((c) => c.action === 'csSaveEvent').at(-1).event.color, '#7e22ce');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('v2: multi-day banners, filter pills, Tutors view, Ctrl+K palette, arrow keys, quick block-off', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 900 } });
  try {
    const st = mock(s, 'owner');
    const a = new Date(); a.setDate(a.getDate() + 1); const b = new Date(a); b.setDate(b.getDate() + 3);
    const base = s.onGas;
    s.onGas = (q) => { const r = base(q); if (q.action === 'csListAll') r.events.push({ id: 'ev2', title: 'Finals Week', type: 'event', start_date: ymd(a), end_date: ymd(b), tutor_email: '' }); return r; };
    await openApp(s);
    // One banner per week row, not one per day.
    const n = await s.page.locator('.csa-banner', { hasText: 'Finals Week' }).count();
    assert.ok(n >= 1 && n <= 2, `banners: ${n}`);
    // Pills toggle open slots off.
    const open = () => s.page.locator('.csa-month .csa-chip.is-open').count();
    assert.ok(await open() > 0);
    await s.page.locator(tid('csa-show-open')).click();
    assert.equal(await open(), 0);
    assert.equal(await s.page.locator(tid('csa-show-open')).getAttribute('aria-pressed'), 'false');
    await s.page.locator(tid('csa-show-open')).click();
    // Arrow keys move between days.
    const today = new Date();
    await s.page.locator(tid(`csa-day-${ymd(today)}`)).locator('.csa-day__num').focus();
    await s.page.keyboard.press('ArrowRight');
    const tm = new Date(); tm.setDate(tm.getDate() + 1);
    assert.equal(await s.page.evaluate(() => document.activeElement.closest('.csa-day')?.dataset.date), ymd(tm));
    // Ctrl+K palette switches to the Tutors view.
    await s.page.keyboard.press('Control+k');
    await s.page.locator(tid('csa-palette-input')).fill('tutors');
    await s.page.keyboard.press('Enter');
    await s.page.locator(tid('csa-lanes')).waitFor();
    assert.match(await s.page.locator(tid('csa-lanes')).textContent(), /Ana/);
    // Quick block-off from a month cell opens the time-off form.
    await s.page.locator(tid('csa-view-month')).click();
    await s.page.locator(tid(`csa-day-${ymd(today)}`)).hover();
    await s.page.locator(tid(`csa-day-${ymd(today)}`)).locator(tid('csa-quick-off')).click();
    assert.equal(await s.page.locator(tid('csa-create-off')).getAttribute('aria-selected'), 'true');
    assert.ok(st.calls.length >= 1);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

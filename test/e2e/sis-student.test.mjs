// ChemSIS Phase 9: the student pages (Dashboard, Gradebook details with the Totals table, what-if, Tutoring, Profile).
// The backend is the real Apps Script code in the vm harness, seeded from test/fixtures/sis/seed.json, "now" 2026-12-12.
// A student reads only their own record: no other names, no unreleased work, uncategorized work shown as "Not counted yet".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid, signInStudentAs } from './helpers.mjs';
import { makeSisGas, F } from '../unit/helpers/sis-seed.mjs';
import { classModel } from '../../js/views/sis/student/model.js';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NOW = new Date('2026-12-12T12:00:00-08:00');
const CLASS_IDS = Object.keys(F.staff);
const ALL_STUDENTS = CLASS_IDS.flatMap((id) => F.staff[id].students);
const ME = F.staff[CLASS_IDS[0]].students[0]; // Alfa Testerson: a missing item, two uncategorized items, held-back work, three sessions
const OTHER_NAMES = [...new Set(ALL_STUDENTS.filter((s) => s.email !== ME.email).map((s) => s.name))];
const HELD_BACK = ['Notebook check 2', 'Quiz 4: Gases']; // released: false for this student: must never appear

/** A signed-in student whose sisMyRecord is answered by the seeded backend for exactly their own token. */
async function session(student = ME, opts = {}) {
  const s = await newSession(env, opts);
  const g = makeSisGas();
  s.sis = { g, calls: [] };
  s.onGas = (b) => {
    if (!/^sis/.test(String(b.action))) return null;
    s.sis.calls.push(b.action);
    const who = /^mock\.(.+)$/.exec(String(b.idToken || ''));
    if (b.action === 'sisMyRecord') return g.as(who ? who[1] : student.email, { action: b.action });
    return { result: 'error', error: 'forbidden' };
  };
  await signInStudentAs(s, { name: student.name, email: student.email });
  await s.context.clock.setFixedTime(NOW);
  s.record = g.as(student.email, { action: 'sisMyRecord' });
  return s;
}
const open = async (s, search = '?view=sis') => { await s.page.goto(`${s.url}/${search}`); await s.page.locator(tid('sis-student')).waitFor(); await ready(s); };
const ready = (s) => s.page.waitForSelector('[data-testid="sis-student-frame"][data-state="ready"], [data-testid="sis-student-frame"][data-state="empty"], [data-testid="sis-student-frame"][data-state="error"]');
const params = (s) => new URL(s.page.url()).searchParams;
const text = (s, id) => s.page.locator(tid(id)).textContent().then((t) => t.replace(/\s+/g, ' ').trim());

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => {
      const d = (n.any || []).map((c) => c.data).find((c) => c && c.contrastRatio);
      return n.target.join(' ') + (d ? ` [${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}]` : '');
    }).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

test('Dashboard: one grade card per class with the grade, the scale, missing work and the next session; only my own data', async () => {
  const s = await session();
  try {
    await open(s);
    const model = classModel(s.record.classes[0]);
    assert.equal((await text(s, 'sis-student-title')), 'Dashboard');
    assert.equal(await s.page.locator(tid('sis-class-card')).count(), 1);
    const card = s.page.locator(tid('sis-class-card'));
    assert.match(await card.textContent(), /Chemistry \(fixture\) P2/);
    assert.match(await card.textContent(), /Period 2/);
    assert.equal(await text(s, 'sis-card-grade'), model.result.display.replace('%', '%')); // chip is decoration; the percent text is visible
    assert.equal(await card.locator('.sis-grade').getAttribute('aria-label'), 'D minus, 61.23 percent');
    assert.equal(await card.locator('.sis-scale--lg').count(), 1, 'the student scale is the large one');
    assert.match(await card.locator('.sis-scale').getAttribute('aria-label'), /^61\.23 percent\. D minus is 60 to under 63/);
    assert.equal(await text(s, 'sis-card-missing'), '1 missing');
    assert.match(await text(s, 'sis-card-updated'), /^Updated .+: Stoichiometry lab scored\.$|^Updated .+: .+ scored\.$/);
    // Next tutoring session: the Dec 15 booking; the tutor is hidden until 1 hour before.
    assert.match(await text(s, 'sis-next-when'), /^[A-Z][a-z]{2}, Dec 1[56] · \d{1,2}:\d{2} [AP]M$/);
    assert.match(await text(s, 'sis-next-meta'), /Room 214 \(fixture\) · Tutor shown 1 hour before$/);
    assert.equal(await s.page.locator(tid('sis-next-book')).getAttribute('href'), '?view=scheduler');
    const body = await s.page.locator('body').textContent();
    for (const name of OTHER_NAMES) assert.ok(!body.includes(name), `no other student: ${name}`);
    for (const t of HELD_BACK) assert.ok(!body.includes(t));
    assert.match(await text(s, 'sis-student-footer'), /not an official grade/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Dashboard: the card opens Gradebook details for that class; the missing link opens it with Only missing on', async () => {
  const s = await session();
  try {
    await open(s);
    await s.page.locator(tid('sis-card-missing')).click();
    await s.page.locator(tid('sis-gradebook')).waitFor();
    assert.equal(params(s).get('tab'), 'gradebook');
    assert.equal(params(s).get('missing'), '1');
    assert.equal(params(s).get('class'), CLASS_IDS[0]);
    assert.equal(await s.page.locator(tid('sis-gb-only-missing')).getAttribute('aria-pressed'), 'true');
    assert.equal(await s.page.locator(tid('sis-item-row')).count(), 1);
    assert.equal(await s.page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-student-title');
    await s.page.locator(tid('sis-student-tab-dashboard')).click();
    await s.page.locator(tid('sis-card-link')).click();
    await s.page.locator(tid('sis-gradebook')).waitFor();
    assert.equal(await s.page.locator(tid('sis-gb-only-missing')).getAttribute('aria-pressed'), 'false');
    assert.ok(await s.page.locator(tid('sis-item-row')).count() > 10);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Gradebook: released items only, "Not counted yet" for uncategorized work, statuses, the cost line and the Totals table', async () => {
  const s = await session();
  try {
    await open(s, '?view=sis&tab=gradebook');
    const cls = s.record.classes[0];
    const model = classModel(cls);
    assert.equal(await s.page.locator(tid('sis-item-row')).count(), cls.items.length);
    const body = await s.page.locator('body').textContent();
    for (const t of HELD_BACK) assert.ok(!body.includes(t), `unreleased item is absent: ${t}`);
    for (const name of OTHER_NAMES) assert.ok(!body.includes(name));
    // Uncategorized: "Not counted yet" chip, no percent, never missing, and a one-line note above the table.
    const unc = s.page.locator(`${tid('sis-item-row')}[data-counted="false"]`);
    assert.equal(await unc.count(), model.notCounted);
    for (let i = 0; i < await unc.count(); i++) {
      assert.equal(await unc.nth(i).locator(tid('sis-not-counted')).textContent(), 'Not counted yet');
      assert.equal(await unc.nth(i).locator(tid('sis-item-percent')).textContent(), '—');
    }
    assert.match(await text(s, 'sis-gb-note'), /^2 assignments aren't counted yet\. Your teacher hasn't picked a category for them\.$/);
    // Statuses use the student vocabulary.
    const statuses = new Set(await s.page.locator(tid('sis-item-status')).allTextContents());
    assert.ok(statuses.has('Graded') && statuses.has('Missing') && statuses.has('Not turned in'));
    assert.ok(![...statuses].some((t) => /Needs category|Not released|Override/.test(t)));
    // Cost line: exactly the engine's sentence, under the missing item only.
    const miss = model.rows.find((r) => r.status === 'missing');
    const costs = s.page.locator(tid('sis-missing-cost'));
    assert.equal(await costs.count(), 1);
    assert.equal((await costs.textContent()).trim(), miss.cost.text);
    assert.match(miss.cost.text, /^Turning this in would raise you to \d+\.\d\d% \([A-F][+-]?\)/);
    assert.equal(await s.page.locator(`${tid('sis-item-row')}[data-item-id="${miss.item.id}"] ${tid('sis-missing-cost')}`).count(), 1);
    // Summary band and Totals.
    assert.equal(await text(s, 'sis-gb-grade'), '61.23%');
    assert.equal(await s.page.locator(`${tid('sis-gb-summary')} .sis-scale--lg`).count(), 1);
    assert.equal(await s.page.locator(`${tid('sis-totals')} ${tid('sis-totals-row')}`).count(), 5);
    assert.equal((await text(s, 'sis-totals-total')).replace(/\s+/g, ' ').includes('61.23%'), true);
    // Newest due date first.
    const dues = await s.page.locator(`${tid('sis-item-row')} .sis-myitems__due`).allTextContents();
    assert.equal(dues[0], 'Dec 17');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Gradebook: Only missing filters, the sort flips, and the choice stays in the URL', async () => {
  const s = await session();
  try {
    await open(s, '?view=sis&tab=gradebook');
    const total = await s.page.locator(tid('sis-item-row')).count();
    await s.page.locator(tid('sis-gb-only-missing')).click();
    assert.equal(await s.page.locator(tid('sis-item-row')).count(), 1);
    assert.equal(params(s).get('missing'), '1');
    await s.page.locator(tid('sis-gb-only-missing')).click();
    assert.equal(await s.page.locator(tid('sis-item-row')).count(), total);
    assert.equal(params(s).get('missing'), null);
    await s.page.locator(tid('sis-gb-sort-due')).click();
    assert.equal(await s.page.locator('th[aria-sort]').getAttribute('aria-sort'), 'ascending');
    assert.equal((await s.page.locator(`${tid('sis-item-row')} .sis-myitems__due`).first().textContent()).trim(), 'Sep 17');
  } finally { await s.close(); }
});

test('What if: practice scores, Leave out, a practice assignment and Reset change the numbers and write nothing anywhere', async () => {
  const s = await session();
  try {
    // Spy on every way a page can send or keep data, from the first script on.
    await s.context.addInitScript(() => {
      window.__spy = [];
      const rec = (k, ...a) => window.__spy.push([k, ...a.map(String)]);
      const set = Storage.prototype.setItem, rm = Storage.prototype.removeItem, clr = Storage.prototype.clear;
      Storage.prototype.setItem = function (...a) { rec(this === localStorage ? 'localStorage.setItem' : 'sessionStorage.setItem', ...a); return set.apply(this, a); };
      Storage.prototype.removeItem = function (...a) { rec('removeItem', ...a); return rm.apply(this, a); };
      Storage.prototype.clear = function () { rec('clear'); return clr.apply(this); };
      const f = window.fetch; window.fetch = function (...a) { rec('fetch', a[0]); return f.apply(this, a); };
      const send = XMLHttpRequest.prototype.send; XMLHttpRequest.prototype.send = function (...a) { rec('xhr'); return send.apply(this, a); };
      if (navigator.sendBeacon) navigator.sendBeacon = (...a) => { rec('beacon', a[0]); return true; };
    });
    await open(s, '?view=sis&tab=gradebook');
    const model = classModel(s.record.classes[0]);
    const callsBefore = s.sis.calls.length, postsBefore = s.gas.length;
    await s.page.evaluate(() => { window.__spy.length = 0; });
    const base = await text(s, 'sis-gb-grade');
    assert.equal(await s.page.locator(tid('sis-whatif-band')).isVisible(), false);

    await s.page.locator(tid('sis-gb-whatif')).click();
    assert.equal(await s.page.locator(tid('sis-gradebook')).getAttribute('data-whatif'), 'true');
    assert.equal(await s.page.locator(tid('sis-whatif-band')).isVisible(), true);
    assert.match(await text(s, 'sis-whatif-band'), /Practice mode: nothing here is saved\./);
    assert.equal(await s.page.locator(tid('sis-gb-print')).isDisabled(), true);
    assert.equal(await s.page.locator(tid('sis-missing-cost')).count(), 0, 'cost lines give way to the practice tools');

    // Try a full score on the missing item.
    const miss = model.rows.find((r) => r.status === 'missing');
    const row = s.page.locator(`${tid('sis-item-row')}[data-item-id="${miss.item.id}"]`);
    await row.locator(tid('sis-wi-input')).fill(String(miss.item.pointsPossible));
    await s.page.waitForFunction(() => document.querySelector('[data-testid="sis-whatif-result"]') && !document.querySelector('[data-testid="sis-whatif-result"]').hidden);
    const res = await text(s, 'sis-whatif-result');
    assert.ok(res.startsWith(`Now ${model.result.display} (${model.result.letter}). What if ${miss.cost.after.display} (${miss.cost.after.letter}), up `), res);
    assert.match(res, /, up \d+\.\d\d points\.$/);
    assert.equal(await text(s, 'sis-gb-grade'), base, 'the real grade does not move');
    assert.equal(await row.locator(tid('sis-wi-chip')).count(), 1);
    assert.match(await row.locator(tid('sis-wi-was')).textContent(), /Was missing/);
    assert.equal(await s.page.locator(`${tid('sis-gb-summary')} .sis-scale__marker--whatif`).count(), 1, 'a hollow marker on the scale');
    assert.match(await s.page.locator(`${tid('sis-gb-summary')} .sis-scale__readout`).textContent(), /^Now 61\.23% → What if /);
    assert.ok(await s.page.locator(`${tid('sis-totals')} .cs-tag`).count() >= 1, 'the changed category is marked');
    await s.page.waitForFunction(() => document.querySelector('[data-testid="sis-whatif-live"]').textContent.includes('What if'));

    // A typo is flagged, not applied.
    await row.locator(tid('sis-wi-input')).fill('abc');
    assert.equal(await row.locator(tid('sis-wi-input')).getAttribute('aria-invalid'), 'true');

    // Leave out, then a practice assignment.
    await row.locator(tid('sis-wi-input')).fill('');
    await row.locator(tid('sis-wi-leave')).click();
    assert.equal(await s.page.locator(`${tid('sis-item-row')}[data-item-id="${miss.item.id}"] ${tid('sis-wi-input')}`).isDisabled(), true);
    assert.match(await text(s, 'sis-whatif-result'), /up \d/);
    await s.page.locator(tid('sis-whatif-add')).click();
    await s.page.locator(tid('sis-wi-add-dialog')).waitFor();
    await s.page.locator(tid('sis-wi-add-confirm')).click();
    assert.match(await text(s, 'sis-wi-add-error'), /Choose a category/);
    await s.page.locator(tid('sis-wi-add-category')).selectOption('cat_quizzes');
    await s.page.locator(tid('sis-wi-add-possible')).fill('10');
    await s.page.locator(tid('sis-wi-add-score')).fill('10');
    await s.page.locator(tid('sis-wi-add-confirm')).click();
    await s.page.locator(tid('sis-practice-row')).waitFor();
    assert.equal(await s.page.locator(tid('sis-practice-row')).count(), 1);

    // Reset is instant and puts everything back; Done leaves practice mode.
    await s.page.locator(tid('sis-whatif-reset')).click();
    assert.equal(await s.page.locator(tid('sis-practice-row')).count(), 0);
    assert.equal(await s.page.locator(tid('sis-wi-chip')).count(), 0);
    assert.equal(await s.page.locator(tid('sis-whatif-result')).isVisible(), false);
    await row.locator(tid('sis-wi-input')).fill('5');
    await s.page.locator(tid('sis-whatif-done')).click();
    assert.equal(await s.page.locator(tid('sis-gradebook')).getAttribute('data-whatif'), 'false');
    assert.equal(await s.page.locator(tid('sis-whatif-band')).isVisible(), false);
    assert.equal(await s.page.locator(tid('sis-wi-input')).count(), 0);
    assert.equal(await s.page.locator(tid('sis-missing-cost')).count(), 1, 'the cost line is back, unchanged');
    assert.equal(await text(s, 'sis-gb-grade'), base);
    assert.equal(await s.page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-gb-whatif');

    assert.deepEqual(await s.page.evaluate(() => window.__spy), [], 'what-if wrote to storage or called the network');
    assert.equal(s.sis.calls.length, callsBefore);
    assert.equal(s.gas.length, postsBefore);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Tutoring: upcoming session, past sessions with attendance, semester totals, and the way to Chem Scheduler', async () => {
  const s = await session();
  try {
    await open(s, '?view=sis&tab=tutoring');
    assert.equal(await s.page.locator(`${tid('sis-student-tab-tutoring')}[aria-current="page"]`).count(), 1);
    assert.equal(await s.page.locator(tid('sis-upcoming-row')).count(), 1);
    assert.match(await text(s, 'sis-upcoming-row'), /Dec 1[56] · .*Room 214 \(fixture\) · Your tutor is shown 1 hour before the session\./);
    assert.equal(await s.page.locator(tid('sis-past-row')).count(), 3);
    const att = await s.page.locator(tid('sis-attendance')).allTextContents();
    assert.deepEqual(att.sort(), ['Late', 'No-show', 'Present']);
    assert.equal(await text(s, 'sis-attendance-totals'), 'Semester totals: 1 present · 1 late · 1 no-show');
    assert.equal(await text(s, 'sis-attendance-note'), "Tutoring attendance isn't part of your grade.");
    assert.equal(await s.page.locator(tid('sis-tutoring-book')).getAttribute('href'), '?view=scheduler');
    assert.equal(await s.page.locator(tid('sis-tutoring-manage')).getAttribute('href'), '?view=scheduler#sessions');
    // The past tutors are named (revealed once held); the upcoming one is not yet.
    assert.match(await text(s, 'sis-past'), /Tutor Ay/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('Profile: own name, email, classes with period, accommodations in plain words, no notes', async () => {
  const s = await session();
  try {
    await open(s, '?view=sis&tab=profile');
    assert.equal(await text(s, 'sis-profile-name'), ME.name);
    assert.equal(await text(s, 'sis-profile-email'), ME.email);
    assert.equal(await text(s, 'sis-profile-classes'), 'Chemistry (fixture) P2 · Period 2');
    const acc = await text(s, 'sis-profile-accommodations');
    assert.match(acc, /All tests: Extra time \(1\.5×\), Read aloud/);
    assert.match(acc, /For FX-UNIT1: 1 extra attempt/);
    assert.match(acc, /For FX-UNIT2: Fewer answer choices, Extension until Nov 21/);
    const body = await s.page.locator(tid('sis-profile')).textContent();
    assert.ok(/Something wrong here\? Ask Mrs\. Ponce\./.test(body));
    assert.equal(await s.page.locator(`${tid('sis-profile')} a`).count(), 0, 'plain text, no email link');
    assert.ok(!/note/i.test(body));
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('a class with no counted grades says so, a student with no classes gets a calm empty page, and a failed load can be retried', async () => {
  // Only uncategorized work scored: "Not counted yet" in place of the chip.
  const only = ALL_STUDENTS.find((st) => { const m = classModel(makeSisGas().as(st.email, { action: 'sisMyRecord' }).classes[0]); return m.result.empty && m.uncategorizedScored > 0; });
  if (only) {
    const s = await session(only);
    try {
      await open(s);
      assert.equal(await text(s, 'sis-card-notcounted'), 'Not counted yet');
      assert.match(await text(s, 'sis-card-explain'), /^Not counted yet\. Your teacher hasn't picked a category for this one\.$/);
      assert.equal(await s.page.locator('.sis-scale').count(), 0);
    } finally { await s.close(); }
  }
  // Nothing scored at all.
  {
    const s = await session();
    try {
      const real = s.onGas;
      s.onGas = (b) => { const r = real(b); if (b.action === 'sisMyRecord') r.classes.forEach((c) => { c.scores = []; }); return r; };
      await open(s);
      assert.match(await text(s, 'sis-class-card'), /No grades yet/);
      assert.equal(await text(s, 'sis-card-explain'), 'Your first grade will show up here after a score is released.');
      assert.equal(await s.page.locator('.sis-scale').count(), 0);
    } finally { await s.close(); }
  }
  const nobody = await session({ name: 'Pat Nobody', email: 'pat.nobody@example.test' });
  try {
    await open(nobody);
    assert.match(await text(nobody, 'sis-empty'), /No classes yet\..*When your teacher adds you to a class/);
    await nobody.page.locator(tid('sis-student-tab-tutoring')).click();
    assert.match(await text(nobody, 'sis-tutoring-empty'), /No sessions yet\. Book one when you want help\./);
    await nobody.page.locator(tid('sis-student-tab-profile')).click();
    assert.equal(await text(nobody, 'sis-profile-classes'), "No classes yet.");
    assert.match(await text(nobody, 'sis-profile-accommodations'), /None on file\./);
  } finally { await nobody.close(); }
  const s = await session();
  try {
    let fail = true;
    const real = s.onGas;
    s.onGas = (b) => (fail && b.action === 'sisMyRecord' ? { result: 'error', error: 'server_busy' } : real(b));
    await open(s);
    await s.page.locator(tid('sis-error')).waitFor();
    assert.match(await text(s, 'sis-error'), /Couldn't load your gradebook\./);
    fail = false;
    await s.page.locator(tid('sis-retry')).click();
    await s.page.locator(tid('sis-class-card')).waitFor();
    assert.equal(await s.page.locator(tid('sis-error')).count(), 0);
  } finally { await s.close(); }
});

for (const theme of ['light', 'dark']) {
  test(`student pages have no axe violations at 360, 768 and 1366 (${theme})`, async () => {
    const found = [];
    for (const width of [360, 768, 1366]) {
      const s = await session(ME, { viewport: { width, height: 900 } });
      try {
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        for (const [label, search] of [['dashboard', '?view=sis'], ['gradebook', '?view=sis&tab=gradebook'], ['tutoring', '?view=sis&tab=tutoring'], ['profile', '?view=sis&tab=profile']]) {
          await open(s, search);
          await s.page.waitForTimeout(350);
          found.push(...await axe(s.page, `${theme} ${width} ${label}`));
        }
        await open(s, '?view=sis&tab=gradebook');
        await s.page.locator(tid('sis-gb-whatif')).click();
        const miss = s.page.locator(`${tid('sis-item-row')}[data-status="missing"]`);
        await miss.locator(tid('sis-wi-input')).fill('20');
        await s.page.locator(tid('sis-whatif-add')).click();
        await s.page.locator(tid('sis-wi-add-category')).selectOption('cat_quizzes');
        await s.page.locator(tid('sis-wi-add-possible')).fill('10');
        await s.page.locator(tid('sis-wi-add-score')).fill('9');
        await s.page.locator(tid('sis-wi-add-confirm')).click();
        await s.page.waitForTimeout(500);
        found.push(...await axe(s.page, `${theme} ${width} what-if`));
        const wide = await s.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
        // On failure, name what sticks out (font metrics differ between machines, so CI can overflow where a laptop does not).
        const culprits = wide ? await s.page.evaluate(() => [...document.querySelectorAll('body *')]
          .filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
          .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).trim().split(/\s+/).join('.')} → ${Math.round(e.getBoundingClientRect().right)}px`).slice(0, 12).join('; ')) : '';
        if (width === 360) assert.equal(wide, false, `no sideways scroll at 360 px (${theme}): ${culprits}`);
        assert.deepEqual(s.errors.filter((e) => !/Content Security Policy/.test(e)), [], 'axe itself fetches cross-origin CSS, which the CSP blocks');
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

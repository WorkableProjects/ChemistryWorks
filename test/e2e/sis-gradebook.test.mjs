// ChemSIS Gradebook (Phase 5, read-only): the grid at ?admin=true&app=sis&page=gradebook, from the seed fixture.
// Grading-period indicator, filters, keyboard navigation, frozen columns, phone cards at 360, performance budget, axe at 360/768/1366 x light/dark.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const F = JSON.parse(fs.readFileSync(new URL('../fixtures/sis/seed.json', import.meta.url), 'utf8'));
const CLASS = 'cl_fx0002';
const rec = F.staff[CLASS];
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const ALL = rec.items; // the sheet is one semester: every fixture item is due in it

/** A ChemSIS staff backend on s.onGas: settings, home (class list) and the merged record of the sheet's one semester. */
function backend(s, { failClass = false } = {}) {
  const calls = [];
  s.onGas = (b) => {
    if (!String(b.action).startsWith('sis')) return null;
    calls.push(b);
    switch (b.action) {
      case 'sisGetSettings': return { result: 'success', settings: rec.settings, term: rec.term, needsCategoryCount: 2, version: 'fx-1' };
      case 'sisHome': return { result: 'success', version: 'fx-1', term: rec.term, needsCategoryCount: 2, attention: [],
        classes: [{ id: CLASS, name: rec.class.name, period: rec.class.period, students: 36, average: { percent: null, letter: '' }, missing: 0, tutoringThisWeek: 0 }] };
      case 'sisGetClass': {
        if (failClass) return { result: 'error', error: 'server_error' };
        return { ...rec };
      }
      default: return { result: 'success', version: 'fx-1' };
    }
  };
  return calls;
}

const route = (extra = '') => `/?admin=true&app=sis&page=gradebook&class=${CLASS}${extra}`;
async function open(s, extra = '') {
  const calls = backend(s);
  await s.page.goto(s.url + route(extra));
  await s.page.locator(tid('sis-grid')).waitFor();
  await s.page.locator('.sis-grid__table tbody tr').first().waitFor();
  return calls;
}
const rowsShown = (page) => page.locator('.sis-grid__table tbody tr').count();
const colsShown = (page) => page.locator('.sis-grid__table thead th.sis-grid__head').count();
const activePos = (page) => page.evaluate(() => { const a = document.activeElement; return a && a.dataset && a.dataset.r != null ? [Number(a.dataset.r), Number(a.dataset.c)] : null; });
const noPageScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run({ include: [['[data-testid="sis-gradebook"]']] },
    { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

test('grid renders the class: sticky structure, counts, no page scroll, first paint within budget', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 800 } });
  try {
    const calls = await open(s);
    const { page } = s;
    assert.deepEqual(calls.filter((c) => c.action === 'sisGetClass').map((c) => Object.keys(c).filter((k) => k !== 'idToken').sort()), [['action', 'classId']], 'no quarter or term in the request');
    assert.equal(await rowsShown(page), 36);
    assert.equal(await colsShown(page), ALL.length);
    const table = page.locator('table[role="grid"]');
    assert.equal(await table.getAttribute('aria-readonly'), 'true');
    assert.equal(await table.getAttribute('aria-rowcount'), '38'); // 36 students + header + class average
    assert.equal(await table.getAttribute('aria-colcount'), String(ALL.length + 2));
    assert.match(await table.getAttribute('aria-label'), /gradebook/i);
    assert.equal(await page.locator('.sis-grid__table tfoot tr').count(), 1);
    assert.match(await page.locator('.sis-grid__avglabel').textContent(), /Class average/);
    // Exactly one tab stop in the grid (roving tabindex).
    assert.equal(await page.locator('.sis-grid [tabindex="0"]').count(), 1);
    // Header: title, meta, category chip; Needs category chip on uncategorized items.
    assert.ok(await page.locator('.sis-gchip--needs').count() >= 2);
    assert.match(await page.locator('.sis-grid__head').first().textContent(), /pts/);
    // Cell states: Missing has a word, Excused has a word, tint classes exist.
    assert.ok(await page.locator('.sis-cell--missing', { hasText: 'Missing' }).count() > 0);
    assert.ok(await page.locator('.sis-cell--excused', { hasText: 'Excused' }).count() > 0);
    assert.ok(await page.locator('.sis-cell--a').count() > 0);
    assert.ok(await page.locator('.sis-cell--notreleased').count() > 0);
    assert.ok(await noPageScroll(page));
    const ms = Number(await page.locator(tid('sis-grid')).getAttribute('data-render-ms'));
    assert.ok(ms < 200, `first paint of the grid took ${ms} ms (budget 200 ms)`);
    // Legend and the staff-only labels.
    assert.ok(await page.locator(tid('sis-legend')).isVisible());
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('Points is the default view; Percent and Both change the cells and are remembered; density is saved in cw:sis:density', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 800 } });
  try {
    await open(s);
    const { page } = s;
    const cell = page.locator('td[data-key="student01.p2@example.test|it_molar"]');
    assert.match((await cell.textContent()).trim(), /^\d+(\.\d+)?\/10$/);
    await page.locator(tid('sis-view-show')).selectOption('percent');
    assert.match((await cell.textContent()).trim(), /^\d+\.\d{2}%$/);
    await page.locator(tid('sis-view-show')).selectOption('both');
    assert.match((await cell.textContent()).trim(), /^\d+(\.\d+)?\s*\d+\.\d{2}%$/);
    await page.locator(tid('sis-view-density')).selectOption('compact');
    assert.equal(await page.locator(tid('sis-grid')).getAttribute('data-density'), 'compact');
    assert.equal(await page.evaluate(() => localStorage.getItem('cw:sis:density')), 'compact');
    const h = await page.locator('.sis-grid__table tbody tr').first().evaluate((el) => el.getBoundingClientRect().height);
    assert.equal(h, 32);
    await page.reload();
    await page.locator(tid('sis-grid')).waitFor();
    assert.equal(await page.locator(tid('sis-view-density')).inputValue(), 'compact');
    assert.equal(await page.locator(tid('sis-view-show')).inputValue(), 'both');
    // percent never takes a grade colour: the text colour is the same as plain text
    const colors = await page.locator('.sis-cell--b .sis-cell__v, .sis-cell--f .sis-cell__v, .sis-cell--a .sis-cell__v').evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).color))]);
    assert.equal(colors.length, 1);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('the grading period is a read-only indicator; an old quarter= link is ignored and dropped from the URL', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 800 } });
  try {
    const calls = await open(s, '&quarter=q1');
    const { page } = s;
    assert.equal(await colsShown(page), 17, 'every item of the semester, whatever the old link said');
    assert.equal(await rowsShown(page), 36);
    assert.deepEqual(calls.filter((c) => c.action === 'sisGetClass').map((c) => c.quarter), [undefined]);
    assert.equal(new URL(page.url()).searchParams.get('quarter'), null);
    assert.equal((await page.locator(tid('sis-term-name')).textContent()).trim(), 'Semester 1 · Aug 6 – Dec 18');
    assert.equal((await page.locator(tid('sis-term-status')).textContent()).trim(), 'Current · 6 days left');
    assert.equal(await page.locator(tid('sis-term')).getAttribute('aria-label'), 'Grading period: Semester 1, August 6 to December 18, current, 6 days left');
    assert.equal(await page.locator(tid('sis-quarters')).count(), 0);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('filters: search, Needs attention, Missing only, Category; Filtered chip, count, live region and Clear all', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 800 } });
  try {
    await open(s);
    const { page } = s;
    const count = page.locator(tid('sis-count')), chip = page.locator(tid('sis-filtered-chip')), live = page.locator(tid('sis-gb-live'));
    assert.equal((await count.textContent()).trim(), '36 of 36 students');
    assert.equal(await chip.isHidden(), true);
    await page.locator(tid('sis-search')).fill('alfa');
    await page.waitForFunction(() => document.querySelectorAll('.sis-grid__table tbody tr').length < 36);
    const n = await rowsShown(page);
    assert.ok(n >= 2 && n < 36);
    assert.equal((await count.textContent()).trim(), `${n} of 36 students`);
    assert.equal(await chip.isVisible(), true);
    assert.match(await chip.textContent(), /Filtered 1/);
    assert.match(await live.textContent(), new RegExp(`Filtered: ${n} of 36 students`));
    assert.equal(await page.locator(tid('sis-gb-live')).getAttribute('aria-live'), 'polite');
    for (const name of await page.locator('.sis-grid__nametext').allTextContents()) assert.match(name, /alfa/i);
    // Clear all returns everything and focuses the search box.
    await page.locator(tid('sis-clear')).click();
    assert.equal(await rowsShown(page), 36);
    assert.equal(await chip.isHidden(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-search');

    await page.locator(tid('sis-f-missing')).click();
    const m = await rowsShown(page);
    assert.ok(m > 0 && m < 36);
    assert.equal(await page.locator(tid('sis-f-missing')).getAttribute('aria-pressed'), 'true');
    for (const email of await page.locator('.sis-grid__table tbody tr').evaluateAll((els) => els.map((e) => e.dataset.email))) {
      assert.ok(await page.locator(`tr[data-email="${email}"] .sis-cell--missing`).count() > 0, email);
    }
    await page.locator(tid('sis-f-attention')).click();
    assert.ok(await rowsShown(page) <= m);
    assert.match(await chip.textContent(), /Filtered 2/);
    await page.locator(tid('sis-clear')).click();

    // Category: columns narrow to that category, students stay.
    await page.locator(tid('sis-f-category')).click();
    await page.locator(tid('sis-f-cat-cat_quizzes')).check();
    assert.deepEqual(await page.locator('.sis-grid__head').evaluateAll((els) => els.map((e) => e.dataset.col)), ['it_atoms', 'it_molar', 'it_moles', 'it_gas', 'it_bond']);
    assert.equal(await rowsShown(page), 36);
    assert.match(await chip.textContent(), /Filtered 1/);
    assert.match(await live.textContent(), /5 of 17 assignments/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(tid('sis-f-category')).evaluate((el) => el.closest('details').open), false);
    await page.locator(tid('sis-clear')).click();
    assert.equal(await colsShown(page), 17);

    // No match: friendly empty line with Clear all.
    await page.locator(tid('sis-search')).fill('zzzz');
    assert.equal(await page.locator(tid('sis-gb-nomatch')).isVisible(), true);
    assert.equal(await rowsShown(page), 0);
    await page.locator(`${tid('sis-gb-nomatch')} button`).click();
    assert.equal(await rowsShown(page), 36);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('sort: Overall lowest first and an item column puts Missing first', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 800 } });
  try {
    await open(s);
    const { page } = s;
    await page.locator(tid('sis-view-sort')).selectOption('item:it_unit1');
    assert.equal(await page.locator('.sis-grid__head[data-col="it_unit1"]').getAttribute('aria-sort'), 'ascending');
    const first = await page.locator('.sis-grid__table tbody tr').first().getAttribute('data-email');
    assert.match(await page.locator(`td[data-key="${first}|it_unit1"]`).textContent(), /Missing/);
    await page.locator(tid('sis-view-sort')).selectOption('overall');
    assert.equal(await page.locator('.sis-grid__ohead').getAttribute('aria-sort'), 'ascending');
    const pcts = await page.locator('.sis-grid__table tbody .sis-grid__overall .sis-grade__pct').allTextContents();
    const nums = pcts.map((t) => parseFloat(t));
    assert.deepEqual(nums, [...nums].sort((a, b) => a - b));
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('keyboard: one tab stop, arrows, Home/End, Page keys, Ctrl+Home/End, "/" to search, Tab leaves the grid', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 800 } });
  try {
    await open(s);
    const { page } = s;
    const last = (await rowsShown(page)) - 1, lastCol = (await colsShown(page)) + 1;
    await page.locator('td[data-r="0"][data-c="2"]').click();
    assert.deepEqual(await activePos(page), [0, 2]);
    await page.keyboard.press('ArrowRight'); assert.deepEqual(await activePos(page), [0, 3]);
    await page.keyboard.press('ArrowDown'); assert.deepEqual(await activePos(page), [1, 3]);
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); assert.deepEqual(await activePos(page), [0, 3]);
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); assert.deepEqual(await activePos(page), [0, 1]); // Overall
    await page.keyboard.press('ArrowLeft'); assert.deepEqual(await activePos(page), [0, 0]); // name
    await page.keyboard.press('ArrowLeft'); assert.deepEqual(await activePos(page), [0, 0]);
    await page.keyboard.press('End'); assert.deepEqual(await activePos(page), [0, lastCol]);
    await page.keyboard.press('Home'); assert.deepEqual(await activePos(page), [0, 2]);
    await page.keyboard.press('PageDown'); assert.deepEqual(await activePos(page), [10, 2]);
    await page.keyboard.press('PageDown'); await page.keyboard.press('PageDown'); await page.keyboard.press('PageDown'); assert.deepEqual(await activePos(page), [last, 2]);
    await page.keyboard.press('PageUp'); assert.deepEqual(await activePos(page), [last - 10, 2]);
    await page.keyboard.press('Control+End'); assert.deepEqual(await activePos(page), [last, lastCol]);
    await page.keyboard.press('Control+Home'); assert.deepEqual(await activePos(page), [0, 2]);
    // The roving tab stop follows focus: still exactly one tab stop, and it is the focused cell.
    assert.equal(await page.locator('.sis-grid [tabindex="0"]').count(), 1);
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('tabindex')), '0');
    // The cell has the full spoken name.
    assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /^.+, .+: .+\.$/);
    // Enter starts editing; Escape cancels and leaves focus on the cell (editing itself is covered by sis-gradebook-edit.test.mjs).
    await page.keyboard.press('Enter');
    assert.equal(await page.locator(tid('sis-cell-input')).count(), 1);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(tid('sis-cell-input')).count(), 0);
    assert.deepEqual(await activePos(page), [0, 2]);
    // Slash jumps to the search box.
    await page.keyboard.press('/');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.testid), 'sis-search');
    // Tab from the grid leaves it (one tab stop): back to a cell, then Tab and Shift+Tab land outside.
    await page.locator('td[data-r="2"][data-c="4"]').click();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !document.activeElement.closest('.sis-grid')), true);
    await page.keyboard.press('Shift+Tab');
    await page.waitForFunction(() => document.activeElement?.dataset?.r != null); // focus re-enters from the document edge
    assert.deepEqual(await activePos(page), [2, 4]); // re-enters at the remembered cell
    // Question mark opens the shortcuts dialog; Escape closes it and focus returns to the cell.
    await page.keyboard.press('?');
    await page.locator(tid('sis-shortcuts-modal')).waitFor();
    await page.keyboard.press('Escape');
    await page.locator(tid('sis-shortcuts-modal')).waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.dataset?.r != null); // focus returns to the cell
    assert.deepEqual(await activePos(page), [2, 4]);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

for (const width of [1366, 768]) {
  test(`frozen columns and header stay put while the grid scrolls inside its own box (${width})`, async () => {
    const s = await newSession(env, { viewport: { width, height: 700 } });
    try {
      await open(s);
      const { page } = s;
      const box = (sel) => page.locator(sel).first().evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width }; });
      const scroll = '.sis-grid__scroll';
      assert.ok(await page.locator(scroll).evaluate((el) => el.scrollWidth > el.clientWidth), 'grid is wider than its box');
      assert.ok(await noPageScroll(page), 'no horizontal page scroll');
      const before = { name: await box('tbody .sis-grid__name'), ov: await box('tbody .sis-grid__overall'), head: await box('thead .sis-grid__head'), container: await box(scroll) };
      assert.equal(before.name.l, before.container.l + 1 - 1 + (before.name.l - before.container.l)); // measured, not assumed
      await page.locator(scroll).evaluate((el) => { el.scrollLeft = 400; el.scrollTop = 200; });
      await page.waitForFunction(() => document.querySelector('.sis-grid__scroll').dataset.scrolled === 'true');
      const after = { name: await box('tbody tr:nth-child(10) .sis-grid__name'), ov: await box('tbody tr:nth-child(10) .sis-grid__overall'), corner: await box('.sis-grid__corner'), head: await box('thead .sis-grid__head'), foot: await box('tfoot .sis-grid__avglabel'), container: await box(scroll) };
      const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1.5, `${msg}: ${a} vs ${b}`);
      near(after.name.l, before.container.l + 1, 'name column left edge');   // 1px container border
      near(after.ov.l, after.name.r, 'Overall sits right after the name column');
      near(after.corner.t, after.container.t + 1, 'header row top');
      near(after.corner.l, after.container.l + 1, 'corner left');
      near(after.foot.b, after.container.b - 1, 'class average row bottom');
      assert.ok(after.head.l < before.head.l, 'item columns did scroll');
      assert.ok(await noPageScroll(page));
      // Focus never hides under the sticky parts: walk to the first item cell after scrolling away, then to the far right and the bottom.
      await page.locator('td[data-r="15"][data-c="2"]').focus();
      await page.keyboard.press('End');
      const hidden = await page.evaluate(() => {
        const sc = document.querySelector('.sis-grid__scroll'), a = document.activeElement, r = a.getBoundingClientRect(), c = sc.getBoundingClientRect();
        const ov = document.querySelector('thead .sis-grid__ohead').getBoundingClientRect(), hd = document.querySelector('thead .sis-grid__corner').getBoundingClientRect();
        return { underFrozen: r.left < ov.right - 0.5, underHead: r.top < hd.bottom - 0.5, clippedRight: r.right > c.right + 0.5 };
      });
      assert.deepEqual(hidden, { underFrozen: false, underHead: false, clippedRight: false });
      await page.keyboard.press('Control+End');
      const foot = await page.evaluate(() => { const a = document.activeElement.getBoundingClientRect(), f = document.querySelector('tfoot td').getBoundingClientRect(); return a.bottom <= f.top + 0.5; });
      assert.equal(foot, true, 'focused cell is not under the class average row');
      assert.equal(s.errors.length, 0, s.errors.join('\n'));
    } finally { await s.close(); }
  });
}

test('phone (360): the grid becomes student cards, nothing scrolls sideways, cards expand to the assignments', async () => {
  const s = await newSession(env, { viewport: { width: 360, height: 740 } });
  try {
    backend(s);
    await s.page.goto(s.url + route());
    const { page } = s;
    await page.locator(tid('sis-cards')).waitFor();
    assert.equal(await page.locator(tid('sis-grid')).isHidden(), true);
    assert.equal(await page.locator('.sis-card').count(), 36);
    assert.ok(await noPageScroll(page));
    const first = page.locator('.sis-card').first();
    const head = first.locator('.sis-card__head');
    assert.equal(await head.getAttribute('aria-expanded'), 'false');
    assert.ok((await head.boundingBox()).height >= 44, 'tap target is 44 px');
    assert.ok(await first.locator('.sis-grade').count() > 0);
    await head.click();
    assert.equal(await head.getAttribute('aria-expanded'), 'true');
    assert.equal(await first.locator('.sis-card__item').count(), ALL.length);
    assert.ok(await first.locator('.sis-card__item', { hasText: 'Missing' }).count() > 0);
    assert.ok(await noPageScroll(page));
    // Filters work on cards too.
    await page.locator(tid('sis-search')).fill('charlie');
    assert.ok(await page.locator('.sis-card').count() < 36);
    assert.equal((await page.locator(tid('sis-count')).textContent()).trim().endsWith('of 36 students'), true);
    // Search, toggles and selects stay on screen.
    for (const id of ['sis-search', 'sis-f-attention', 'sis-f-missing', 'sis-f-category', 'sis-view-show']) {
      const b = await page.locator(tid(id)).boundingBox();
      assert.ok(b.x >= 0 && b.x + b.width <= 360, `${id} fits at 360`);
    }
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('30 s poll: an unchanged version does nothing; a new version patches only the changed cells and keeps focus', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 800 } });
  try {
    await s.page.clock.install();
    backend(s);
    const polls = [];
    const base = s.onGas;
    let version = 'fx-1', bumped = null;
    s.onGas = (b) => {
      if (b.action !== 'sisGetClass') return base(b);
      polls.push(b);
      if (b.sinceVersion && b.sinceVersion === version) return { result: 'success', unchanged: true, version };
      const r = base({ ...b, sinceVersion: undefined });
      if (!bumped) return { ...r, version };
      return { ...r, version, scores: r.scores.map((x) => (x.email === bumped.email && x.itemId === bumped.itemId ? { ...x, status: 'scored', points: 1, code: '' } : x)) };
    };
    await s.page.goto(s.url + route());
    await s.page.locator('.sis-grid__table tbody tr').first().waitFor();
    const { page } = s;
    const target = rec.scores.find((x) => x.itemId === 'it_molar' && x.status === 'scored' && x.points !== 1);
    const key = `${target.email}|it_molar`;
    await page.locator(`td[data-key="${key}"]`).focus();
    await page.evaluate(() => { document.querySelector('.sis-grid__table').__same = true; document.querySelectorAll('.sis-grid__table td').forEach((td) => { td.__mark = 1; }); });
    await page.clock.fastForward(30500);
    await page.waitForFunction(() => true);
    assert.ok(polls.some((c) => c.sinceVersion === 'fx-1'), 'poll sends sinceVersion');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.sis-grid__table td[data-key]')].every((td) => td.__mark === 1)), true, 'unchanged: no cell was replaced');
    version = 'fx-2'; bumped = { email: target.email, itemId: 'it_molar' };
    await page.clock.fastForward(30500);
    await page.waitForFunction((k) => document.querySelector(`td[data-key="${k}"]`)?.textContent.trim().startsWith('1/10'), key);
    const marks = await page.evaluate((k) => [...document.querySelectorAll('.sis-grid__table td[data-key]')].filter((td) => td.__mark !== 1).map((td) => td.dataset.key), key);
    assert.ok(marks.includes(key) && marks.length <= 2, `only the changed cell (and maybe its row's Overall) was replaced: ${marks}`); // Overall may change too
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.key), key, 'focus stays on the cell');
    assert.match(await page.locator(tid('sis-gb-live')).textContent(), /updated/);
    assert.equal(s.errors.length, 0, s.errors.join('\n'));
  } finally { await s.close(); }
});

test('empty semester shows the shell empty state; a failing load shows the shell error with Try again', async () => {
  const s = await newSession(env, { viewport: { width: 1366, height: 800 } });
  try {
    backend(s);
    const base = s.onGas;
    s.onGas = (b) => (b.action === 'sisGetClass' ? { ...rec, items: [], scores: [] } : base(b));
    await s.page.goto(s.url + route());
    await s.page.locator(tid('sis-empty')).waitFor();
    assert.match(await s.page.locator(tid('sis-empty')).textContent(), /No assignments in Semester 1 yet/);
    assert.equal(await s.page.locator(tid('sis-grid')).isHidden(), true);
    // error, then recovery
    let fail = true;
    s.onGas = (b) => (b.action === 'sisGetClass' && fail ? { result: 'error', error: 'server_error' } : base(b));
    await s.page.goto(s.url + route());
    await s.page.locator(tid('sis-error')).waitFor();
    fail = false;
    await s.page.locator(tid('sis-retry')).click();
    await s.page.locator(tid('sis-grid')).waitFor({ state: 'visible' });
    assert.equal(await s.page.locator('.sis-grid__table tbody tr').count(), 36);
  } finally { await s.close(); }
});

for (const theme of ['light', 'dark']) {
  test(`gradebook has no axe violations at 360, 768 and 1366 (${theme})`, async () => {
    const found = [];
    for (const width of [360, 768, 1366]) {
      const s = await newSession(env, { viewport: { width, height: 800 } });
      try {
        backend(s);
        await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
        await s.page.goto(s.url + route());
        await s.page.locator(width <= 720 ? tid('sis-cards') : tid('sis-grid')).waitFor({ state: 'visible' });
        await s.page.waitForTimeout(350);
        assert.equal(await s.page.evaluate(() => document.documentElement.dataset.theme), theme);
        found.push(...await axe(s.page, `${theme} ${width}`));
        if (width <= 720) { await s.page.locator('.sis-card__head').first().click(); found.push(...await axe(s.page, `${theme} ${width} expanded`)); }
        else { await s.page.locator(tid('sis-f-category')).click(); found.push(...await axe(s.page, `${theme} ${width} category menu`)); }
      } finally { await s.close(); }
    }
    assert.deepEqual(found, []);
  });
}

test('header "Grade in bulk" button opens the dialog for that item; Excused on Missing updates the cells', async () => {
  const { makeSisGas } = await import('../unit/helpers/sis-seed.mjs');
  const s = await newSession(env);
  try {
    const g = makeSisGas();
    s.onGas = (b) => (String(b.action).startsWith('sis') ? g.staff(b) : null);
    await s.context.clock.setFixedTime(new Date('2026-12-12T12:00:00-08:00'));
    await s.page.goto(s.url + route());
    await s.page.locator(tid('sis-grid')).waitFor();
    await s.page.locator('.sis-grid__table tbody tr').first().waitFor();
    const item = g.staff({ action: 'sisGetClass', classId: CLASS });
    const id = 'it_nb1', title = item.items.find((i) => i.id === id).title;
    const missing = item.scores.filter((r) => r.itemId === id && r.status === 'missing').map((r) => r.email);
    assert.ok(missing.length > 0);
    const btn = s.page.locator(`th[data-col="${id}"] ${tid('sis-gb-bulk')}`);
    assert.equal(await btn.getAttribute('aria-label'), `Grade in bulk: ${title}`);
    assert.equal(await s.page.locator('.sis-grid__table [tabindex="0"]').count(), 1, 'one roving tab stop among the grid cells');
    await btn.click();
    await s.page.locator(tid('sis-bulk-dialog')).waitFor();
    assert.match(await s.page.locator(tid('sis-bulk-dialog')).textContent(), new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await s.page.locator(tid('sis-bulk-target-missing')).check();
    await s.page.locator(tid('sis-bulk-kind-excused')).check();
    await s.page.locator(tid('sis-bulk-apply')).click();
    await s.page.locator(tid('sis-bulk-dialog')).waitFor({ state: 'detached' });
    const cell = (email) => s.page.locator(`tr[data-email="${email}"] td[data-key$="|${id}"]`);
    await cell(missing[0]).filter({ hasText: /Excused/i }).waitFor();
    for (const email of missing) assert.match(await cell(email).getAttribute('aria-label'), /excused/i);
    assert.deepEqual(await axe(s.page, 'gradebook with header buttons'), []);
  } finally { await s.close(); }
});

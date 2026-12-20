// Shared app bar contract (issue #131 section 6.5, docs/app-shell.md): every app header is built with appBar(), keeps the
// app switcher before Settings, sizes both to the same box with a 44 px tap target, and works from the keyboard.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid } from './helpers.mjs';
import { SURFACES, NOW } from '../visual/surfaces.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

// The headers of ChemWorks (student and teacher), Chem Scheduler (student and teacher) and ChemSIS (student and teacher).
const BARS = ['student-home', 'admin-shell', 'sis-staff', 'sis-student', 'scheduler-student', 'scheduler-admin', 'teacher-launcher'];

for (const width of [1280, 390]) {
  for (const id of BARS) {
    const surface = SURFACES.find((x) => x.id === id);
    test(`${surface.title} is a shared app bar at ${width} px`, async () => {
      const s = await newSession(env, { viewport: { width, height: 900 } });
      try {
        await s.context.clock.setFixedTime(NOW);
        const selector = await surface.open(s);
        await s.page.waitForTimeout(500);
        const bar = s.page.locator('.app-bar').first();
        assert.ok(await bar.count(), 'the page has an .app-bar');
        const info = await bar.evaluate((el) => {
          const actions = el.querySelector(':scope > .app-bar__actions');
          const toggle = el.querySelector('[data-testid="app-nav-toggle"]');
          const settings = el.querySelector('[data-testid="theme-toggle"]');
          const box = (n) => { const r = n.getBoundingClientRect(); return { w: r.width, h: r.height, top: r.top, left: r.left }; };
          const ring = (n) => parseFloat(getComputedStyle(n, '::before').top) || 0;
          return {
            hasActions: Boolean(actions), switcher: Boolean(toggle), settings: Boolean(settings),
            order: toggle && settings ? Boolean(toggle.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
            toggle: toggle && box(toggle), set: settings && box(settings), toggleRing: toggle ? ring(toggle) : 0, setRing: settings ? ring(settings) : 0,
            inActions: toggle ? Boolean(actions && actions.contains(toggle)) : null,
          };
        });
        assert.ok(info.hasActions, 'the controls sit in the actions slot');
        assert.ok(info.switcher, 'the app switcher is in the bar');
        assert.equal(info.inActions, true, 'the app switcher is in the actions slot');
        if (info.settings) {
          assert.equal(info.order, true, 'the app switcher comes before Settings');
          assert.ok(Math.abs(info.toggle.h - info.set.h) <= 1, `switcher ${info.toggle.h} px and Settings ${info.set.h} px are the same height`);
          assert.ok(Math.abs((info.toggle.top + info.toggle.h / 2) - (info.set.top + info.set.h / 2)) <= 1, 'switcher and Settings share a centre line');
        }
        for (const [name, b, ringTop] of [['switcher', info.toggle, info.toggleRing], ['Settings', info.set, info.setRing]]) {
          if (!b) continue;
          assert.ok(b.h + Math.abs(ringTop) * 2 >= 44 && b.w + Math.abs(ringTop) * 2 >= 44 || b.h >= 44, `${name} keeps a 44 px tap target (box ${b.w}x${b.h}, ring ${ringTop})`);
        }
        // Keyboard: Enter opens the switcher, the arrow keys move through it, Escape closes it and returns focus.
        await s.page.locator(`${selector} ${tid('app-nav-toggle')}`).first().focus();
        await s.page.keyboard.press('Enter');
        await s.page.locator(tid('app-nav-menu')).first().waitFor({ state: 'visible' });
        const first = await s.page.evaluate(() => document.activeElement?.dataset?.testid);
        assert.match(first || '', /^app-nav-/, 'focus moves into the menu');
        await s.page.keyboard.press('ArrowDown');
        assert.notEqual(await s.page.evaluate(() => document.activeElement?.dataset?.testid), first, 'ArrowDown moves to the next app');
        await s.page.keyboard.press('Escape');
        await s.page.locator(tid('app-nav-menu')).first().waitFor({ state: 'hidden' });
        assert.equal(await s.page.evaluate(() => document.activeElement?.dataset?.testid), 'app-nav-toggle', 'Escape returns focus to the switcher button');
      } finally { await s.close(); }
    });
  }
}

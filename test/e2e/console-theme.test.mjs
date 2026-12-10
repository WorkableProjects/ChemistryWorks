// Test console colours (#59, #64): with each of the seven accents, in light and dark, the console takes its colours from the
// theme. Next is the accent fill, selected options use the accent, nothing is purple unless the accent is violet, text on
// the paper passes axe contrast, and the paper tokens are present. Saves screenshots of a multiple choice, a matching and a
// formula question per accent and theme to test-results/console-*.png (not committed) for a visual check.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { scan } from './console-axe.mjs';
import { startEnv, newSession, startTest, tid, activeCard, nextFrames, poll } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const ACCENTS = ['navy', 'blue', 'violet', 'teal', 'rose', 'orange', 'green'];
const opts = (...texts) => texts.map((t, i) => ({ id: String.fromCharCode(97 + i), text: t }));
const CODE = 'CONSOLETHEME';
const themeTest = () => ({
  code: CODE, title: 'Ions and Ionic Bonding Assessment', description: '', timeLimitMinutes: null,
  sections: [{ id: 's1', title: 'Section A: Vocabulary', instructions: 'Choose the best answer for each question.' }],
  questions: [
    { id: 'q1', type: 'matching', section: 's1', text: 'Match each ion with its charge and describe how it forms from a neutral atom by gaining or losing electrons.', points: 4,
      left: opts('Sodium ion', 'Chloride ion', 'Calcium ion', 'Oxide ion'), right: opts('1+', '1-', '2+', '2-', '3+'), correctAnswer: { a: 'a', b: 'b', c: 'c', d: 'd' } },
    { id: 'q2', type: 'mcq', section: 's1', text: 'Which statement best describes an ionic bond between sodium and chlorine?', points: 1,
      options: opts('Electrons are shared equally', 'An electron moves from sodium to chlorine', 'Protons move from chlorine to sodium', 'Neutrons hold the atoms together'), correctAnswer: 'b' },
    { id: 'q3', type: 'formula', section: 's1', text: 'Write the chemical formula for sulfuric acid.', points: 1, correctAnswer: 'H2SO4' },
  ],
});

/** Hue (0-360) and saturation (0-1) of a computed `rgb()` / `rgba()` colour; null for transparent or unparsable. */
const hueOf = (c) => {
  const m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/.exec(c);
  if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => Number(x) / 255);
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
  if (!d) return { h: 0, s: 0 };
  const l = (max + min) / 2;
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s };
};
const isPurple = (c) => { const x = hueOf(c); return !!x && x.s >= 0.25 && x.h >= 262 && x.h <= 300; };

for (const theme of ['light', 'dark']) {
  for (const accent of ACCENTS) {
    test(`console colours follow the ${accent} accent, ${theme}`, { timeout: 120000 }, async () => {
      const s = await newSession(env, { viewport: { width: 1280, height: 860 } });
      try {
        const { page } = s;
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await s.context.addInitScript(([t, a]) => {
          try { localStorage.setItem('cw:theme', JSON.stringify(t)); localStorage.setItem('cw:accent:student', JSON.stringify(a)); } catch { /* ignore */ }
        }, [theme, accent]);
        s.serveTest(CODE, themeTest());
        await startTest(s, CODE);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), accent);
        const tok = await page.evaluate(() => {
          const runner = document.querySelector('[data-testid="runner"]');
          const cs = getComputedStyle(runner);
          const probe = document.createElement('i');
          runner.appendChild(probe); // the paper tokens are defined on .runner
          probe.style.transition = 'none';
          const col = (name) => { probe.style.color = `var(${name})`; void probe.offsetWidth; return getComputedStyle(probe).color; };
          const out = Object.fromEntries(['--primary', '--paper', '--paper-2', '--paper-ink', '--paper-rule', '--paper-margin', '--header-line'].map((n) => [n, col(n)]));
          probe.remove();
          out.serif = cs.getPropertyValue('--font-serif').trim();
          return out;
        });
        for (const n of ['--paper', '--paper-2', '--paper-ink', '--paper-rule', '--paper-margin']) assert.ok(tok[n] && tok[n] !== 'rgb(0, 0, 0)', `${n} is defined`);
        assert.ok(tok.serif.length > 5, 'the serif stack is defined');

        const shot = async (name) => { mkdirSync('test-results', { recursive: true }); await page.screenshot({ path: `test-results/console-${name}-${theme}-${accent}.png` }); };
        const problems = [];
        const bg = (sel) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);
        const colorsIn = () => page.evaluate(() => {
          const root = document.querySelector('[data-testid="runner"]');
          const out = [];
          for (const el of root.querySelectorAll('*')) {
            if (el.closest('svg, .theme-ctl, [class*="swatch"]')) continue; // the appearance picker shows every accent on purpose
            const c = getComputedStyle(el);
            for (const p of ['color', 'backgroundColor', 'borderTopColor', 'borderLeftColor', 'borderBottomColor', 'outlineColor']) out.push([p, c[p], String(el.className).slice(0, 30)]);
          }
          return out;
        });
        const purple = async (where) => {
          if (accent === 'violet') return;
          const hits = (await colorsIn()).filter(([, c]) => isPurple(c)).map(([p, c, n]) => `${p} ${c} on ${n}`);
          if (hits.length) problems.push(`${where}: purple outside the violet accent: ${[...new Set(hits)].slice(0, 4).join('; ')}`);
        };

        // matching (with a section header)
        await activeCard(page).locator('.q-match').waitFor();
        await activeCard(page).locator(tid('match-a-a')).check({ force: true });
        await nextFrames(page);
        assert.equal(await bg(tid('next-btn')), tok['--primary'], 'Next is filled with the accent');
        assert.equal(await page.locator('.q-section__title').first().evaluate((el) => getComputedStyle(el).color), tok['--paper-ink'], 'the section title is paper ink, not an accent colour');
        assert.equal(await page.locator('.q-split__answer').first().evaluate((el) => getComputedStyle(el).backgroundColor), tok['--paper'], 'the answer side is --paper');
        assert.equal(await page.locator('.q-split__prompt').first().evaluate((el) => getComputedStyle(el).backgroundColor), tok['--paper-2'], 'the prompt side is --paper-2');
        await purple('matching');
        problems.push(...await scan(page, `${theme} ${accent} matching`));
        await shot('matching');

        // multiple choice
        await page.locator(tid('next-btn')).click();
        await poll(async () => (await activeCard(page).getAttribute('data-question-id')) === 'q2');
        await activeCard(page).locator(tid('option-b')).click();
        await nextFrames(page);
        const sel = await activeCard(page).locator(tid('option-b')).evaluate((el) => getComputedStyle(el).borderTopColor);
        assert.equal(sel, tok['--primary'], 'the selected option uses the accent');
        await purple('multiple choice');
        problems.push(...await scan(page, `${theme} ${accent} multiple choice`));
        await shot('mcq');

        // formula, typed so the preview shows
        await page.locator(tid('next-btn')).click();
        await poll(async () => (await activeCard(page).getAttribute('data-question-id')) === 'q3');
        await activeCard(page).locator(tid('formula-input')).fill('H2SO4');
        await nextFrames(page);
        assert.equal(await page.locator(tid('formula-input')).evaluate((el) => getComputedStyle(el).fontFamily.includes('mono')), false, 'the formula input is not monospace');
        assert.equal(await page.locator(tid('formula-preview')).evaluate((el) => getComputedStyle(el).backgroundColor), tok['--paper-2'], 'the preview box is paper-toned');
        await purple('formula');
        problems.push(...await scan(page, `${theme} ${accent} formula`));
        await shot('formula');
        assert.deepEqual(problems, []);
      } finally { await s.close(); }
    });
  }
}

test('preview banner, offline notice and the round summary use theme tokens', async () => {
  const s = await newSession(env, { viewport: { width: 1280, height: 860 } });
  try {
    const { page } = s;
    s.serveTest(CODE, themeTest());
    await startTest(s, CODE);
    // the "back online" / "offline" notice is a theme-coloured notice, not a fixed colour
    const hex = await page.evaluate(async () => {
      const sheets = [...document.styleSheets].filter((x) => /\/css\/(runner|qtypes|qt-matching|qt-formula|qt-hotspot|qt-ordering)\.css/.test(x.href || ''));
      const bad = [];
      for (const sh of sheets) for (const r of sh.cssRules) if (/#[0-9a-f]{3,8}\b/i.test(r.cssText)) bad.push(r.cssText.slice(0, 80));
      return bad;
    });
    assert.deepEqual(hex, [], 'no hex colour in the console style sheets');
  } finally { await s.close(); }
});

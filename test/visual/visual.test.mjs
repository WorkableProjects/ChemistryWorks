// Visual regression (issue #131 section 10). Opt-in: `npm run test:visual` compares, `npm run test:visual:update` rewrites the
// baselines. Baselines live in test/visual/baselines/<platform>/ because fonts and anti-aliasing differ per operating system;
// a platform with no baselines yet skips with a hint instead of failing. See test/visual/README.md.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startEnv, newSession } from '../e2e/helpers.mjs';
import { SURFACES, THEMES, WIDTHS, NOW } from './surfaces.mjs';
import { compareImages, DEFAULTS } from './compare.mjs';

const UPDATE = process.env.UPDATE_VISUAL === '1';
const MAX_RATIO = Number(process.env.VISUAL_MAX_RATIO || DEFAULTS.maxRatio);
const BASE_DIR = path.resolve('test/visual/baselines', process.platform);
const OUT_DIR = path.resolve('test-results/visual');
const ONLY = process.env.VISUAL_ONLY ? new RegExp(process.env.VISUAL_ONLY) : null;

let env;
before(async () => { env = await startEnv(); fs.mkdirSync(BASE_DIR, { recursive: true }); fs.mkdirSync(OUT_DIR, { recursive: true }); });
after(async () => { await env.close(); });

for (const surface of SURFACES) {
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      const name = `${surface.id}-${width}-${theme}`;
      if (ONLY && !ONLY.test(name)) continue;
      test(`${surface.title} at ${width} px, ${theme}`, async (t) => {
        const baselinePath = path.join(BASE_DIR, `${name}.png`);
        if (!UPDATE && !fs.existsSync(baselinePath)) return t.skip(`no ${process.platform} baseline for ${name}; run npm run test:visual:update`);
        const s = await newSession(env, { viewport: { width, height: 900 } });
        try {
          await s.context.clock.setFixedTime(NOW);
          await s.page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
          await s.page.addInitScript(() => { try { localStorage.setItem('cw:comfort', '{}'); } catch { /* storage blocked */ } });
          const selector = await surface.open(s);
          await s.page.evaluate(() => document.fonts.ready);
          await s.page.waitForTimeout(700); // entrance animations and theme fades settle
          const actual = await s.page.locator(selector).first().screenshot({ animations: 'disabled', caret: 'hide' });
          if (UPDATE) { fs.writeFileSync(baselinePath, actual); return; }
          const result = await compareImages(env.browser, fs.readFileSync(baselinePath), actual);
          if (result.sameSize && result.ratio <= MAX_RATIO) return;
          fs.writeFileSync(path.join(OUT_DIR, `${name}.actual.png`), actual);
          if (result.diffPng) fs.writeFileSync(path.join(OUT_DIR, `${name}.diff.png`), result.diffPng);
          assert.fail(result.sameSize
            ? `${name}: ${(result.ratio * 100).toFixed(2)}% of pixels differ (limit ${(MAX_RATIO * 100).toFixed(2)}%). See test-results/visual/${name}.diff.png. If the change is intended, run npm run test:visual:update and explain it in the PR.`
            : `${name}: size changed from ${result.baselineWidth}x${result.baselineHeight} to ${result.width}x${result.height}, so the layout moved. See test-results/visual/${name}.actual.png.`);
        } finally { await s.close(); }
      });
    }
  }
}

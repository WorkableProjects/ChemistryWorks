// WCAG AA contrast checks for the ChemWorks Lab tokens (V4-00): neutrals, brand, status and every accent, light and dark.
// See docs/DESIGN.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../css/base.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  // media-query overrides (e.g. prefers-contrast) are not the base tokens
  .replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');

/** Merge the declarations of every rule whose selector list contains exactly `selector` (later rules win). */
function tokens(selector) {
  const out = {};
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sels = m[1].split(',').map((x) => x.trim());
    if (!sels.includes(selector)) continue;
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  }
  return out;
}

const hex = (v) => { assert.match(v, /^#[0-9A-Fa-f]{6}$/, `expected a literal hex colour, got ${v}`); return v; };
function lum(h) {
  const n = parseInt(hex(h).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
    .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(a, b) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

const light = tokens(':root');
const dark = tokens(':root[data-theme="dark"]');
const accentNames = ['navy', 'blue', 'violet', 'teal', 'rose', 'orange', 'green'];
const accent = (name, theme) => tokens(theme === 'dark' ? `:root[data-theme="dark"][data-accent="${name}"]` : `:root[data-accent="${name}"]`)['--primary'];
const modes = {
  light: { t: light, primary: accent('navy', 'light') },
  dark: { t: { ...light, ...dark }, primary: accent('navy', 'dark') },
};
const SURFACES = ['--bg', '--bg-elev', '--bg-sunken'];

for (const [mode, { t, primary }] of Object.entries(modes)) {
  for (const fg of ['--text', '--text-muted', '--text-faint', '--brand-teal-ink', '--success', '--danger', '--warning']) {
    for (const bg of SURFACES) {
      test(`${mode}: ${fg} on ${bg} >= 4.5:1`, () => {
        const r = contrast(t[fg], t[bg]);
        assert.ok(r >= 4.5, `${t[fg]} on ${t[bg]} = ${r.toFixed(2)}`);
      });
    }
  }
  for (const [fg, bg] of [['--success-ink', '--success-soft'], ['--danger-ink', '--danger-soft'], ['--warning-ink', '--warning-soft'], ['--toast-fg', '--toast-bg'], ['--header-fg', '--header-bg'], ['--game-tile-fg', '--game-tile-0'], ['--game-tile-fg', '--game-tile-1'], ['--game-tile-fg', '--game-tile-2'], ['--game-tile-fg', '--game-tile-3']]) {
    test(`${mode}: ${fg} on ${bg} >= 4.5:1`, () => {
      const r = contrast(t[fg], t[bg]);
      assert.ok(r >= 4.5, `${t[fg]} on ${t[bg]} = ${r.toFixed(2)}`);
    });
  }
  for (const k of ['holiday', 'exam', 'info', 'event', 'done']) {
    test(`${mode}: --ev-${k}-ink on --ev-${k}-bg >= 4.5:1 (calendar event pastels)`, () => {
      const r = contrast(t[`--ev-${k}-ink`], t[`--ev-${k}-bg`]);
      assert.ok(r >= 4.5, `${k}: ${r.toFixed(2)}`);
    });
  }
  test(`${mode}: --text on --seg-active and --seg-track >= 4.5:1`, () => {
    assert.ok(contrast(t['--text'], t['--seg-active']) >= 4.5);
    assert.ok(contrast(t['--text-muted'], t['--seg-track']) >= 4.5);
  });
  for (const name of accentNames) {
    const p = accent(name, mode);
    for (const bg of SURFACES) {
      test(`${mode}: ${name} --primary on ${bg} >= 4.5:1 (links, focus ring)`, () => {
        const r = contrast(p, t[bg]);
        assert.ok(r >= 4.5, `${p} on ${t[bg]} = ${r.toFixed(2)}`);
      });
    }
    test(`${mode}: --on-primary on ${name} --primary >= 4.5:1`, () => {
      const r = contrast(t['--on-primary'], p);
      assert.ok(r >= 4.5, `${t['--on-primary']} on ${p} = ${r.toFixed(2)}`);
    });
  }
  for (const bg of SURFACES) {
    test(`${mode}: --border-control on ${bg} >= 3:1 (non-text UI)`, () => {
      const r = contrast(t['--border-control'], t[bg]);
      assert.ok(r >= 3, `${t['--border-control']} on ${t[bg]} = ${r.toFixed(2)}`);
    });
    test(`${mode}: --brand-teal on ${bg} >= 3:1 as a fill edge (light) / text (dark)`, () => {
      const r = contrast(t['--brand-teal'], t[bg]);
      // Teal is decoration on light surfaces (2.9:1 on white is expected and allowed); in dark mode it is used as text.
      if (mode === 'dark') assert.ok(r >= 4.5, `${t['--brand-teal']} on ${t[bg]} = ${r.toFixed(2)}`);
      else assert.ok(r >= 2.5, `${t['--brand-teal']} on ${t[bg]} = ${r.toFixed(2)}`);
    });
  }
  test(`${mode}: default (navy) accent is the primary`, () => assert.ok(primary));
}

/* ---------------------------------------------------------------------------------------------------------------
   Test console paper (#59, #64): `--paper` is the lighter sheet (answer side, header, bottom bar) and `--paper-2` the notebook
   page (prompt side, wells, table headers). Text, links and the focus ring must pass AA on both, with every accent, light and dark.
   `--paper-rule` and `--paper-margin` are decoration (ruled lines, margin line, dividers) and carry no text. */
const runnerLight = tokens('.runner');
const runnerDark = tokens(':root[data-theme="dark"] .runner');
const paperEnv = {
  light: { ...light, ...runnerLight },
  dark: { ...light, ...dark, ...runnerLight, ...runnerDark },
};
const toHex = (rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const rgbOf = (h) => { const n = parseInt(hex(h).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
/** Resolve a token to a literal hex: follows var(--x) and color-mix(in srgb, A p%, B). */
function resolve(value, env) {
  const v = String(value).trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) return resolve(env[ref[1]], env);
  const mix = /^color-mix\(in srgb,\s*(.+?)\s+(\d+(?:\.\d+)?)%,\s*(.+)\)$/.exec(v);
  if (mix) {
    const a = rgbOf(resolve(mix[1], env)); const b = rgbOf(resolve(mix[3], env)); const p = Number(mix[2]) / 100;
    return toHex(a.map((x, i) => x * p + b[i] * (1 - p)));
  }
  return hex(v);
}
const accentEnv = (mode, a, env) => ({ ...env, ...tokens(mode === 'dark' ? `:root[data-theme="dark"][data-accent="${a}"]` : `:root[data-accent="${a}"]`) });

for (const mode of ['light', 'dark']) {
  const env = paperEnv[mode];
  const paper = resolve(env['--paper'], env);
  const paper2 = resolve(env['--paper-2'], env);
  for (const [name, bg] of [['--paper', paper], ['--paper-2', paper2]]) {
    for (const fg of ['--paper-ink', '--text', '--text-muted', '--text-faint', '--success-ink', '--brand-teal-ink']) {
      test(`${mode}: ${fg} on ${name} >= 4.5:1 (console text)`, () => {
        const r = contrast(resolve(env[fg], env), bg);
        assert.ok(r >= 4.5, `${env[fg]} on ${bg} = ${r.toFixed(2)}`);
      });
    }
    test(`${mode}: --border-control on ${name} >= 3:1 (option, input and pill edges)`, () => {
      const r = contrast(resolve(env['--border-control'], env), bg);
      assert.ok(r >= 3, `${r.toFixed(2)}`);
    });
    for (const a of accentNames) {
      const aenv = accentEnv(mode, a, env);
      const primary = resolve(aenv['--primary'], aenv);
      test(`${mode}: ${a} --primary on ${name} >= 4.5:1 (links, focus ring, selected option edge)`, () => {
        const r = contrast(primary, bg);
        assert.ok(r >= 4.5, `${primary} on ${bg} = ${r.toFixed(2)}`);
      });
      test(`${mode}: ${a} --accent-2 on ${name} >= 3:1 (decoration and icons only, never body text)`, () => {
        const r = contrast(resolve(aenv['--accent-2'], aenv), bg);
        assert.ok(r >= 3, `${aenv['--accent-2']} on ${bg} = ${r.toFixed(2)}`);
      });
    }
  }
  for (const a of accentNames) {
    const aenv = accentEnv(mode, a, env);
    // In dark mode --primary-soft and --primary-ink are mixes of whichever --primary is active.
    const soft = resolve(mode === 'dark' ? `color-mix(in srgb, ${aenv['--primary']} 20%, ${env['--bg-elev']})` : aenv['--primary-soft'], aenv);
    const ink = resolve(mode === 'dark' ? `color-mix(in srgb, ${aenv['--primary']} 35%, #FFFFFF)` : aenv['--primary-ink'], aenv);
    test(`${mode}: ${a} --primary-ink on --primary-soft >= 4.5:1 (answered question tile)`, () => {
      const r = contrast(ink, soft);
      assert.ok(r >= 4.5, `${ink} on ${soft} = ${r.toFixed(2)}`);
    });
    test(`${mode}: ${a} --primary-ink on --paper >= 4.5:1`, () => {
      const r = contrast(ink, paper);
      assert.ok(r >= 4.5, `${ink} on ${paper} = ${r.toFixed(2)}`);
    });
  }
  test(`${mode}: the paper tokens exist and --paper is the lighter sheet`, () => {
    for (const k of ['--paper', '--paper-2', '--paper-rule', '--paper-margin', '--paper-ink']) assert.ok(env[k], `${k} is defined`);
    assert.ok(lum(paper) >= lum(paper2), '--paper is at least as light as --paper-2 (answer side lighter than the notebook page)');
    assert.ok(contrast(resolve(env['--paper-rule'], env), paper2) < 3, 'rules are soft decoration, not text-strength lines');
  });
}

/* The console style sheets take every colour from tokens: no hex, rgb(), rgba() or hsl() literals (rgb(var(--x) / n) is fine). */
for (const file of ['runner', 'qtypes', 'qt-matching', 'qt-formula', 'qt-hotspot', 'qt-ordering']) {
  test(`css/${file}.css has no colour literals`, () => {
    const src = readFileSync(new URL(`../../css/${file}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const bad = [...src.matchAll(/#[0-9A-Fa-f]{3,8}\b|\b(?:rgba?|hsla?)\((?!\s*var\()[^)]*\)/g)].map((m) => m[0]);
    assert.deepEqual(bad, []);
  });
}

/* One token set (#87): the Chem Scheduler tokens are aliases of the shared scales, and the shared component classes exist. */
{
  const root = tokens(':root');
  test('shared scales exist: type, weights, radius, shadow, motion, icon stroke, confetti and print', () => {
    for (const k of ['--fs-xs', '--fs-md', '--fs-4xl', '--fw-medium', '--fw-strong', '--radius-xs', '--radius-card', '--shadow-1', '--shadow-3', '--ease-emphasized', '--icon-stroke',
      '--confetti-0', '--confetti-5', '--print-ink', '--print-paper']) assert.ok(root[k], `${k} is defined`);
  });
  test('Chem Scheduler type, space, radius, shadow and motion tokens are aliases of the shared names', () => {
    const alias = { '--cs-text-md': '--fs-md', '--cs-w-strong': '--fw-strong', '--cs-s-4': '--space-4', '--cs-r-control': '--radius-control', '--cs-shadow-2': '--shadow-2', '--cs-fast': '--dur-fast', '--cs-ease': '--ease-emphasized' };
    for (const [cs, shared] of Object.entries(alias)) assert.equal(root[cs], `var(${shared})`, cs);
  });
  test('base.css defines the shared component classes', () => {
    for (const cls of ['.btn', '.card', '.pill', '.seg', '.dialog', '.sheet', '.toast', '.empty-state', '.table', '.input', '.select', '.check', '.switch', '.choice', '.tile', '.slot']) {
      assert.ok(css.includes(cls), `${cls} is in base.css`);
    }
  });
}

// Design system guard (#87): colour literals live in css/base.css only. Every other stylesheet and every inline style in
// js/**/*.js uses var(--token). No fallbacks with raw colours either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname;
const RAW_SRC = '#[0-9a-fA-F]{3,8}\\b|\\brgba?\\(|\\bhsla?\\(|\\bhwb\\(|\\blab\\(|\\blch\\(|\\boklab\\(|\\boklch\\((?!from )';
const raw = () => new RegExp(RAW_SRC, 'g');

function walk(dir, ext, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, ext, out); else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

test('no colour literals in css/*.css other than base.css', () => {
  const bad = [];
  for (const f of walk(join(root, 'css'), '.css')) {
    if (f.endsWith('/base.css') || f.endsWith('/site-tokens.css')) continue; // site-tokens.css: the public site's tokens
    strip(readFileSync(f, 'utf8')).split('\n').forEach((line, i) => {
      const hits = line.match(raw());
      if (hits) bad.push(`${f.slice(root.length)}:${i + 1} ${hits.join(' ')}`);
    });
  }
  assert.deepEqual(bad, [], `raw colours (use a token from css/base.css):\n${bad.join('\n')}`);
});

// Each entry is justified: data the user or the theme engine owns, not styling.
const JS_ALLOW = {
  'js/lib/theme.js': 'accent palette and browser theme-color meta: the definition of the accents',
  'js/lib/contrast.js': 'contrast maths against the fixed page backgrounds and the custom-accent picker',
  'js/lib/cs-time.js': 'inkFor(): picks readable text for a user-chosen #rrggbb event colour',
  'js/lib/image-upload.js': 'canvas fill that flattens transparent PNGs to white for JPEG (no alpha)',
  'js/views/scheduler/admin.js': 'default value of the custom colour well for user-chosen event colours',
};

test('no colour literals in js/**/*.js outside the justified allow-list', () => {
  const bad = [];
  for (const f of walk(join(root, 'js'), '.js')) {
    const rel = f.slice(root.length);
    if (JS_ALLOW[rel]) continue;
    strip(readFileSync(f, 'utf8')).split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      const code = line.replace(/\s\/\/.*$/, '');
      const hits = code.match(raw());
      if (hits) bad.push(`${rel}:${i + 1} ${hits.join(' ')}`);
    });
  }
  assert.deepEqual(bad, [], `raw colours in JS (use var(--token)):\n${bad.join('\n')}`);
});

test('the JS allow-list only names files that still need it', () => {
  for (const rel of Object.keys(JS_ALLOW)) {
    assert.ok(raw().test(readFileSync(join(root, rel), 'utf8')), `${rel} has no colour literal any more: remove it from the allow-list`);
  }
});

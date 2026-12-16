// ChemSIS never formats numbers by hand (docs/old/v9-sis-ui-plan.md section 4.3): percentages floor through the shared formatter,
// so `toFixed(` and `Math.round(` are banned under js/views/sis/**.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../js/views/sis/', import.meta.url).pathname;
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else if (p.endsWith('.js') || p.endsWith('.mjs')) out.push(p);
  }
  return out;
}

test('no toFixed( or Math.round( in js/views/sis/**', () => {
  const bad = [];
  for (const f of walk(root)) {
    readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).split('\n').forEach((line, i) => {
      if (/\.toFixed\(|\btoFixed\(|Math\.round\(/.test(line.replace(/\/\/.*$/, ''))) bad.push(`${f.slice(root.length)}:${i + 1} ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, [], `use the shared percent formatter instead:\n${bad.join('\n')}`);
});

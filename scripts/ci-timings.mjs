// Run every e2e file on its own and print how long each takes (slowest first).
// Usage: node scripts/ci-timings.mjs [--write]   (--write refreshes test/e2e/durations.json, used by ci-shard.mjs)
import { spawn } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const e2eDir = fileURLToPath(new URL('../test/e2e/', import.meta.url));
const files = readdirSync(e2eDir).filter((f) => f.endsWith('.test.mjs')).sort();
const concurrency = Number(process.env.CI_TIMINGS_JOBS || 1);

function runFile(f) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(process.execPath, ['--test', '--test-concurrency=1', `test/e2e/${f}`], { stdio: 'ignore', timeout: 300000 }); // a hung file is reported as FAIL after 5 minutes
    p.on('close', (code) => resolve({ file: f, seconds: Math.round((Date.now() - t0) / 100) / 10, ok: code === 0 }));
  });
}

const results = [];
const queue = [...files];
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (queue.length) {
    const r = await runFile(queue.shift());
    results.push(r);
    console.error(`${r.ok ? 'pass' : 'FAIL'} ${r.file} ${r.seconds.toFixed(1)} s`); // progress while the table is built
  }
}));

results.sort((a, b) => b.seconds - a.seconds);
const total = results.reduce((n, r) => n + r.seconds, 0);
console.log('| file | seconds | result |\n|---|---:|---|');
for (const r of results) console.log(`| ${r.file} | ${r.seconds.toFixed(1)} | ${r.ok ? 'pass' : 'FAIL'} |`);
console.log(`| total | ${total.toFixed(1)} | |`);

if (process.argv.includes('--write')) {
  const out = {};
  for (const r of [...results].sort((a, b) => a.file.localeCompare(b.file))) out[r.file] = Math.max(1, Math.round(r.seconds));
  writeFileSync(new URL('../test/e2e/durations.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
  console.log('wrote test/e2e/durations.json');
}

// Split the e2e files across CI machines by measured duration (test/e2e/durations.json).
// Usage: node scripts/ci-shard.mjs <n> <total>   -> prints the files of shard n (1-based), one per line.
// Every file lands in exactly one shard. Files missing from the table get the median duration, so a new file is still placed.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const e2eDir = new URL('../test/e2e/', import.meta.url);

/** Greedy longest-first assignment. Returns an array of `total` arrays of file names. Deterministic. */
export function assignShards(files, durations, total) {
  const known = Object.values(durations).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const fallback = known.length ? known[Math.floor(known.length / 2)] : 1;
  const weight = (f) => (Number.isFinite(durations[f]) ? durations[f] : fallback);
  const shards = Array.from({ length: total }, () => ({ load: 0, files: [] }));
  const ordered = [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
  for (const f of ordered) {
    const target = shards.reduce((best, s) => (s.load < best.load ? s : best));
    target.files.push(f);
    target.load += weight(f);
  }
  return shards.map((s) => s.files.sort());
}

export function listE2eFiles() {
  return readdirSync(fileURLToPath(e2eDir)).filter((f) => f.endsWith('.test.mjs')).sort();
}

export function loadDurations() {
  try { return JSON.parse(readFileSync(new URL('durations.json', e2eDir), 'utf8')); } catch { return {}; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const n = Number(process.argv[2]);
  const total = Number(process.argv[3]);
  if (!Number.isInteger(n) || !Number.isInteger(total) || n < 1 || n > total) {
    console.error('usage: node scripts/ci-shard.mjs <n> <total>');
    process.exit(2);
  }
  console.log(assignShards(listE2eFiles(), loadDurations(), total)[n - 1].join('\n'));
}

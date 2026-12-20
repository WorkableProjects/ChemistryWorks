// Assemble the same runtime-only Pages output used by .github/workflows/pages.yml.
import { cp, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));

export async function buildPages(out = resolve(ROOT, '_site')) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await cp(resolve(ROOT, 'index.html'), resolve(out, 'index.html'));
  await cp(resolve(ROOT, '404.html'), resolve(out, '404.html'));
  await cp(resolve(ROOT, '.nojekyll'), resolve(out, '.nojekyll'));
  for (const name of ['manifest.webmanifest', 'sw.js', 'sw-list.js', 'Scheduler', 'css', 'js', 'data', 'assets', 'changelog', 'site']) {
    await cp(resolve(ROOT, name), resolve(out, name), { recursive: true });
  }
  await rm(resolve(out, 'site', '_src'), { recursive: true, force: true });
  await mkdir(resolve(out, 'test'), { recursive: true });
  await cp(resolve(ROOT, '404.html'), resolve(out, 'test', 'index.html'));
  await mkdir(resolve(out, 'docs'), { recursive: true });
  await cp(resolve(ROOT, 'docs', 'guide.md'), resolve(out, 'docs', 'guide.md'));
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(`built ${await buildPages()}`);
}

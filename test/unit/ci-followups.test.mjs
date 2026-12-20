import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDocsOnly } from '../../scripts/ci-changes.mjs';
import { buildPages } from '../../scripts/build-pages.mjs';

test('docs-only CI classification is narrow', () => {
  assert.equal(isDocsOnly(['docs/ci.md', 'README.md']), true);
  assert.equal(isDocsOnly(['docs/ci.md', 'js/app.js']), false);
  assert.equal(isDocsOnly([]), false);
});

test('package concurrency keeps serial by default and adds isolated fast mode', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.match(pkg.scripts['test:e2e'], /--test-concurrency=1/);
  assert.match(pkg.scripts['test:e2e:fast'], /--test-concurrency=4/);
});

test('built Pages assembler creates runtime output and removes source pages', async () => {
  const out = '/tmp/chemistryworks-ci-pages-test';
  await buildPages(out);
  const fs = await import('node:fs');
  assert.equal(fs.existsSync(`${out}/index.html`), true);
  assert.equal(fs.existsSync(`${out}/404.html`), true);
  assert.equal(fs.existsSync(`${out}/docs/guide.md`), true);
  assert.equal(fs.existsSync(`${out}/test/index.html`), true);
  assert.equal(fs.existsSync(`${out}/site/_src`), false);
  await fs.promises.rm(out, { recursive: true, force: true });
});

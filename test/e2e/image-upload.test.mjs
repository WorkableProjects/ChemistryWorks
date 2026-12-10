// Uploaded pictures are read as data URLs, so they load under the page CSP (img-src 'self' data: https:, no blob:).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

test('compressImageFile turns an uploaded PNG into a data URL under the page CSP', async () => {
  const s = await newSession(env);
  try {
    await s.page.goto(s.url);
    const out = await s.page.evaluate(async () => {
      const { compressImageFile } = await import('./js/lib/image-upload.js');
      const c = document.createElement('canvas'); c.width = 40; c.height = 30;
      c.getContext('2d').fillRect(0, 0, 20, 15);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      const file = new File([blob], 'a.png', { type: 'image/png' });
      const res = await compressImageFile(file);
      return { ok: res.url.startsWith('data:image/'), w: res.width, h: res.height };
    });
    assert.deepEqual(out, { ok: true, w: 40, h: 30 });
  } finally { await s.close(); }
});

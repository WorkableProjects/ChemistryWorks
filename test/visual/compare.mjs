// Pixel comparison for the visual regression suite (issue #131 section 10). No image library is installed, so the two PNGs are
// decoded by Chromium itself (a canvas in a blank page) and compared there. A pixel counts as different when any colour channel
// moves by more than `channelTolerance` (anti-aliasing noise stays under it); the image passes when no more than `maxRatio` of
// its pixels differ. Different sizes always fail: a layout shift is exactly what this suite is for.

export const DEFAULTS = { channelTolerance: 12, maxRatio: 0.002 };

/** -> { sameSize, width, height, diffPixels, ratio, diffPng: Buffer | null } */
export async function compareImages(browser, baseline, actual, { channelTolerance = DEFAULTS.channelTolerance } = {}) {
  const page = await browser.newPage();
  try {
    const r = await page.evaluate(async ({ a, b, tol }) => {
      const load = (b64) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('image decode failed')); i.src = `data:image/png;base64,${b64}`; });
      const [A, B] = await Promise.all([load(a), load(b)]);
      if (A.width !== B.width || A.height !== B.height) return { sameSize: false, width: B.width, height: B.height, bw: A.width, bh: A.height };
      const px = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height); };
      const da = px(A), db = px(B);
      const out = new ImageData(A.width, A.height);
      let diff = 0;
      for (let i = 0; i < da.data.length; i += 4) {
        const d = Math.max(Math.abs(da.data[i] - db.data[i]), Math.abs(da.data[i + 1] - db.data[i + 1]), Math.abs(da.data[i + 2] - db.data[i + 2]), Math.abs(da.data[i + 3] - db.data[i + 3]));
        if (d > tol) { diff += 1; out.data.set([255, 0, 80, 255], i); } else { out.data.set([db.data[i], db.data[i + 1], db.data[i + 2], 70], i); }
      }
      const c = document.createElement('canvas'); c.width = A.width; c.height = A.height; c.getContext('2d').putImageData(out, 0, 0);
      return { sameSize: true, width: A.width, height: A.height, diffPixels: diff, diffPng: c.toDataURL('image/png').split(',')[1] };
    }, { a: baseline.toString('base64'), b: actual.toString('base64'), tol: channelTolerance });
    if (!r.sameSize) return { sameSize: false, width: r.width, height: r.height, baselineWidth: r.bw, baselineHeight: r.bh, diffPixels: Infinity, ratio: 1, diffPng: null };
    return { sameSize: true, width: r.width, height: r.height, diffPixels: r.diffPixels, ratio: r.diffPixels / (r.width * r.height), diffPng: Buffer.from(r.diffPng, 'base64') };
  } finally { await page.close(); }
}

// ChemSIS letter scale. Pure: no DOM. Letters come from the EXACT percent; displayed percent is truncated.
// Exact values are handled as rationals {n, d} (BigInt) so 92.995 vs 93 never hits float edge errors.

// Half-open bands, highest first: letter >= min (and below the previous band's min).
export const SCALE = [
  { letter: 'A+', min: 100 }, { letter: 'A', min: 93 }, { letter: 'A-', min: 90 },
  { letter: 'B+', min: 87 }, { letter: 'B', min: 83 }, { letter: 'B-', min: 80 },
  { letter: 'C+', min: 77 }, { letter: 'C', min: 73 }, { letter: 'C-', min: 70 },
  { letter: 'D+', min: 67 }, { letter: 'D', min: 63 }, { letter: 'D-', min: 60 },
  { letter: 'F', min: -Infinity },
];

const gcd = (a, b) => { a = a < 0n ? -a : a; while (b) [a, b] = [b, a % b]; return a || 1n; };
export function rat(n, d = 1n) { n = BigInt(n); d = BigInt(d); if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; }
export const ratAdd = (a, b) => rat(a.n * b.d + b.n * a.d, a.d * b.d);

// number | {n,d} -> rational. Floats are read as the decimal they print as (15 significant digits), which removes
// representation noise (0.29 * 100 style) without changing any value a person typed.
export function toRat(x) {
  if (x && typeof x === 'object') return x;
  const v = Number(x);
  if (!Number.isFinite(v)) throw new Error('Not a number: ' + x);
  const s = v.toPrecision(15);
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(s);
  if (!m) return rat(0);
  const frac = m[3] || '';
  let n = BigInt(m[2] + frac) * (m[1] ? -1n : 1n);
  let d = 10n ** BigInt(frac.length);
  const e = Number(m[4] || 0);
  if (e > 0) n *= 10n ** BigInt(e); else if (e < 0) d *= 10n ** BigInt(-e);
  return rat(n, d);
}

// floor(percent * 100) as an integer (hundredths of a percent). The ONLY truncation in the system.
export function trunc100(x) {
  const { n, d } = toRat(x);
  let q = (n * 100n) / d;
  if (n < 0n && (n * 100n) % d !== 0n) q -= 1n;
  return Number(q);
}

const hundredthsText = (h) => {
  const neg = h < 0, a = Math.abs(h);
  return (neg ? '-' : '') + Math.floor(a / 100) + '.' + String(a % 100).padStart(2, '0');
};
// "88.41" (no % sign). Truncated, never rounded, no toFixed.
export const percentDigits = (x) => hundredthsText(trunc100(x));
// "88.41%", or an em dash when there is no grade.
export const formatPercent = (x) => (x == null ? '—' : percentDigits(x) + '%');

export function bandFor(x) {
  const { n, d } = toRat(x);
  for (const b of SCALE) if (b.min === -Infinity || n >= BigInt(b.min) * d) return b;
}
export const letterFor = (x) => (x == null ? null : bandFor(x).letter);

// 'B+' -> 'b' (colour family), 'b-plus' (css class suffix used elsewhere), 'B plus' (speech).
export const bandFamily = (letter) => String(letter || '')[0].toLowerCase();
export const bandClass = (letter) => String(letter).toLowerCase().replace(/\+$/, '-plus').replace(/-$/, '-minus');
export const spokenLetter = (letter) => String(letter).replace('+', ' plus').replace('-', ' minus');

// Marker for the sis-scale ruler. position is 0..1 over 50-100; the aria label is built here, not in views.
export function scaleMarker(x) {
  const r = toRat(x), h = trunc100(r), p = h / 100;
  const i = SCALE.indexOf(bandFor(r)), band = SCALE[i], up = SCALE[i - 1]; // up = next band above, or undefined for A+
  const position = Math.min(1, Math.max(0, (p - 50) / 50));
  let range;
  if (!up) range = `${spokenLetter(band.letter)} is ${band.min} or more`;
  else if (band.min === -Infinity) range = `${spokenLetter(band.letter)} is under ${up.min}`;
  else range = `${spokenLetter(band.letter)} is ${band.min} to under ${up.min}`;
  let ariaLabel = `${hundredthsText(h)} percent. ${range}`;
  if (up) {
    const gap = hundredthsText(up.min * 100 - h);
    const art = /^[AF]/.test(up.letter) ? 'an' : 'a';
    ariaLabel += `. ${gap} points below ${art} ${spokenLetter(up.letter)}`;
  }
  return { position, below50: p < 50, letter: band.letter, ariaLabel };
}

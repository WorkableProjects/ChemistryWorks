# ChemSIS brand assets

ChemSIS is the gradebook app. Its mark is a sibling of the ChemWorks flask and the Chem Scheduler clock molecule (`../cs/`).
Spec: `docs/old/v9-sis-ui-plan.md` section 15. Themeable source: `../source/chemsis-mark.svg` (uses `--brand-navy`, `--brand-teal`,
`--brand-mark-gap`, with fallbacks).

## Rationale

- **Kept** from the Chem Scheduler mark: the glass, neck and liquid geometry, viewBox `0 -8 100 140`, and the navy and teal pair.
- **The one lever:** the liquid's surface is a three-step staircase (rising left to right) instead of a meniscus line. It reads as a
  gradebook column and as stepped graduation marks.
- **Dropped:** the bubbles and clock hands (they belong to the sibling marks and would compete with the steps).
- **Avoided:** axes, checkmarks, graduation caps, gradients, a "SIS" monogram in the glass.
- **Wordmark:** "Chem" in navy and "SIS" in teal ink (`#00797D`, AA on white), joined as in "ChemWorks". The "Chem" and the S
  glyphs are the outlines from `cs-lockup.svg` (Plus Jakarta Sans 600), the I is a plain rectangle of the same stem width. No live
  `<text>` anywhere.

## Files

| File | Use |
|---|---|
| `sis-mark.svg` | Default mark on light |
| `sis-mark-dark.svg` | On dark surfaces |
| `sis-mark-mono.svg` | One colour (navy), print header |
| `sis-mark-white.svg` | One colour (white) on navy or photos |
| `sis-mark-small.svg` | 24 to 40 px (heavier neck and gap) |
| `sis-favicon.svg`, `sis-favicon-64.png` | Favicon, 16 px minimum |
| `sis-app-icon.svg`, `sis-app-icon-64/180/512.png` | Launcher, PWA, touch icon |
| `sis-lockup.svg`, `-dark`, `-mono` | Mark plus wordmark, 120 px minimum width |

Clear space: flask-neck width (16 % of mark width) on every side. Minimum sizes: 16 px favicon, 24 px small mark, 40 px mark,
120 px lockup. Never recolor outside these files, rotate, flip, stretch, shadow or animate.

## Quality gates

| Gate | Result | Notes |
|---|---|---|
| Focal hierarchy | PASS | The teal staircase is the single focal point inside one navy silhouette. |
| Legibility at 16 px | PASS | Flask silhouette and teal block read; `sis-favicon.svg` uses the heavy neck and gap. The individual steps are not resolved below about 24 px, which is accepted for a favicon. |
| One-color survival, both polarities | PASS | Mono (navy on white) and white (on navy) keep the steps, drawn by the gap stroke. |
| Scale (0.75 in and 16 px) | PASS | Checked at 16, 24 and 40 px and in the 30 and 40 px tall lockup; wordmark stays legible. |
| Color 75/25 with AA | PASS | Roughly 75 % navy, 25 % teal. Wordmark teal is `#00797D` on white (AA); dark lockup uses `#3CC8CC` on `#0B1524`. The decorative teal liquid is not text. |
| Governance (no raster, no live fonts) | PASS | SVGs are plain paths with no `<text>`, filters or images. PNGs are exports of the app icon and favicon only. |

PNGs were rendered with Chromium from the SVGs.

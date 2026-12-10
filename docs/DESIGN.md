# ChemistryWorks design system: "ChemWorks Lab" (V4-00)

One look, built from the logo: navy `#00224F` and teal `#01A9AE` on cool off-white (light) or deep navy (dark).
It replaces the v2 "Lab notebook" theme (warm paper, ink blue, graph paper). Everything is driven by custom
properties in `css/base.css`; view CSS only references tokens (a unit test fails on hex colours in any CSS file
except `base.css` and `print.css`). Print stays black on white (`css/print.css`).

## Name

| Use | Name | Where |
|---|---|---|
| Full name | **ChemistryWorks** | `<title>`, landing intro, sign-in prompts, PDF title/footer, docs, `package.json`, CSV filenames |
| Short name | **ChemWorks** | the wordmark, the compact header, toasts where space is tight |

Never mix both in one string (asserted by `test/unit/brand-names.test.mjs`). Storage prefix (`cw:`) and backend names
are unchanged.

## Logo

- Source: `assets/brand/source/chemworks-mark.svg` — plain paths (no filters, no embedded rasters), colours as CSS
  variables with hex fallbacks. The older `main-*.svg` files are PNG exports wrapped in SVG; keep them only as
  reference.
- In the app: `brandLogo('wordmark' | 'mark', { mono })` (`js/ui.js`) renders the mark as inline SVG plus
  "Chem"/"Works" set in the display face. Colours come from `--brand-navy`, `--brand-teal` and `--brand-mark-gap`
  (the bubbles and the rim of the liquid), so the logo follows the theme, the navy header (where it turns white +
  light teal) and print (all black).
- Variants: wordmark, mark only (header under 480 px), mono (`{ mono: true }`: one colour, `currentColor`), and the
  animated flask loader (`flaskLoader()`) as the one app-wide loading indicator.
- PNGs (`assets/brand/*.png`) stay for the favicon, touch icon and social preview.
- Placement: wordmark on the landing hero and admin sign-in; mark + "ChemWorks" in the app header; mark only under
  480 px. Height drives the size (never stretched). Minimum clear space = one bubble diameter (≈ 8% of the mark height).

## Tokens

Light values are the `:root` defaults; dark values come from `:root[data-theme="dark"]`. Contrast is asserted by
`test/unit/contrast-tokens.test.mjs` for every text/surface pair, every accent, status inks, toasts, header and game tiles.

| Token | Light | Dark | Purpose |
|---|---|---|---|
| `--brand-navy` | `#00224F` | `#E7EDF7` | Logo glass, headings accent |
| `--brand-teal` | `#01A9AE` | `#2CC5C9` | Fills, highlights, progress, score ring, game accents. **Never text on light surfaces** (2.9:1) |
| `--brand-teal-ink` | `#00797D` | `#2CC5C9` | Teal text, links, control edges (≥ 4.5:1) |
| `--brand-teal-soft` | teal 14% | teal 16% | Tinted icon circles, decorative bubbles |
| `--bg` | `#F5F8FB` | `#0B1424` | Page |
| `--bg-elev` | `#FFFFFF` | `#14213A` | Cards, inputs, question cards (always solid) |
| `--bg-sunken` | `#EAF0F6` | `#08101D` | Wells, table headers, chips, ring track |
| `--border` / `--border-strong` | `#D8E1EB` / `#B9C6D6` | `#22314D` / `#31446A` | Hairlines / hover edges |
| `--border-control` | `#718299` | `#6F82A3` | Form controls and interactive diagrams (≥ 3:1) |
| `--text` / `--text-muted` / `--text-faint` | `#0B1F3A` / `#3A4D68` / `#53647D` | `#E7EDF7` / `#B3C0D6` / `#91A1BB` | Text (all ≥ 4.5:1 on every surface) |
| `--primary` (+ `-hover`, `-soft`, `-line`, `-ink`, `-ring`) | navy | teal | Buttons, links, focus ring, selection |
| `--on-primary` | `#FFFFFF` | `#04121F` | Text on primary/success/danger fills |
| `--success` / `--danger` / `--warning` (+ `-soft`, `-ink`, `-line`) | `#08704F` / `#C42B2B` / `#97460C` | `#34D399` / `#F87171` / `#F5A524` | Status; always with an icon or text |
| `--header-bg` / `--header-fg` | `#00224F` / white | `#08101D` / `#E7EDF7` | Slim navy app bar (admin: a darker navy) |
| `--toast-*`, `--overlay`, `--glass*`, `--skeleton-hi`, `--img-mat` | | | Toasts, modal backdrop, skeletons, picture mat |
| `--game-tile-0…3`, `--game-tile-fg` | red / blue / amber / green, white | same | Game answer tiles (≥ 4.5:1) |
| `--font-display` | Plus Jakarta Sans 600–800 | | Headings, buttons, scores, wordmark |
| `--font-body` | Atkinson Hyperlegible | | Body text |
| `--font-mono` | IBM Plex Mono | | Formulas, numbers, codes, timer |
| `--space-1 … --space-8` | 4, 8, 12, 16, 24, 32, 48, 64 px | | Spacing |
| `--radius-sm/-/-lg/-xl` | 8 / 12 / 16 / 22 px | | Corners |
| `--shadow-sm/-/-lg` | navy-tinted | black-tinted | Elevation |
| `--dur-fast` / `--dur-base` / `--dur-slow` | 120 / 200 / 320 ms | | Motion durations |
| `--ease`, `--ease-out`, `--ease-enter`, `--ease-spring` | | | Standard / enter / playful easing |
| `--header-h`, `--touch` | 60 px, 44 px | | Header height, minimum touch target |

The v2 texture variables (`--texture`, `--texture-strength`, `--grid-*`, `--margin-rule`) still exist so older
rules keep working, but resolve to nothing: there is no graph paper in v4.

**Display font choice.** Plus Jakarta Sans, Outfit and Lexend were compared with the wordmark; Plus Jakarta Sans
800 is closest to its round "C", open "W" and short-armed "k".

## Accent palettes

`data-accent` on `<html>` (`js/lib/theme.js`): `navy` (default for students and admins), `blue`, `violet`, `teal`,
`green`, `orange`, `rose`. In dark mode navy becomes teal. Choices saved by v3 users still apply. Each light accent
keeps white text ≥ 4.5:1; dark accents are lighter and use dark `--on-primary`.

## Components

- **App header** (`appHeader()`): slim navy bar, mark + "ChemWorks", the page title, any extra controls, and one
  **Settings** popover (theme, reduce motion, accent). Widgets on the bar re-point their tokens to the header colours.
- **Icons**: one sprite (`icon(name)` in `js/ui.js`), Lucide-style 2 px strokes on a 24 px grid.
- **Buttons**: pill shape, sizes `--sm` / default / `--lg`, ≥ 44 px touch area on phones; `--primary`, `--ghost`,
  `--subtle`, `--success`, `--danger`. Press = scale 0.97.
- **Cards**: solid `--bg-elev`, 1 px `--border`, `--shadow`; hover lift 1–2 px where the card is clickable.
- **Pills / chips**: soft fill + ink text, always with text.
- **Inputs**: `--bg-elev`, 1.5 px `--border-control`, focus ring in the accent.
- **Loader**: the animated flask (`flaskLoader`) for full-page waits; skeleton shimmer for lists.

## Motion

Calm and quick: only `transform` and `opacity`, nothing longer than about 400 ms, durations and easings from the
tokens. `prefers-reduced-motion` and the in-app switch (`:root[data-motion="reduce"]`) zero the duration tokens and
all animations globally; JS-driven animation checks `prefersReducedMotion()`. Nothing flashes more than 3 times per
second and no animation blocks input.

## Accessibility rules

- Text ≥ 4.5:1 on all surfaces in both themes; interactive boundaries ≥ 3:1. Teal is decoration on light surfaces.
- One focus style: `:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px }`, never removed.
- No information by colour alone: status has an icon and text.
- `prefers-contrast: more`: stronger borders, logo teal turns navy, decorative patterns off.
- Works from 360 px with no horizontal scroll.

## Lab-notebook rules (the test page and the Student view)

The student test page reads as one notebook sheet. The look is a layer scoped to `.runner` (`css/runner.css`, tokens in `css/base.css`); new question types and new screens that sit on that page must follow it, and must not add their own look.

**Paper.** Two papers, both tokens, both with light and dark values: `--paper` is the lighter sheet (answer side, header, bottom bar, number tile, section strip) and `--paper-2` the slightly darker page (prompt side, wells, table headers, formula preview box). Body text on paper is `--paper-ink`; secondary text is `--text-muted`. Never write a colour literal in view CSS: a unit test rejects `#`, `rgb()` and `hsl()` outside `base.css`.

**Ruled lines.** Ruled lines sit only behind the serif prompt text (`.q-prompt .q-text`), drawn as a repeating `linear-gradient` in `--paper-rule` with spacing `--paper-line-h` (36px; 32px under 880px of card width; 30px under 520px), so each line of text rests on a rule. The line height of the prompt equals `--paper-line-h`; paragraphs are separated by one full line. Do not draw ruled lines behind answers, options, tables, inputs, images or any other widget. Ruled lines are a CSS background, never an element, so they are not read by screen readers. Dividers (answer bar, answer foot, section strip, the split's centre) are 1px `--paper-rule` rules, not ruled lines.

**Margin line.** One vertical line in `--paper-margin` through the whole split and the section strip (`.q-split::before`, `.q-section::before`), at `--margin-x` (48px; 24px when stacked), with the text starting at `--pad-l` (72px; 40px when stacked). It is decorative (`pointer-events: none`), and it runs full height without gaps.

**Fonts.** Three faces and no others. The **prompt** (the question text only) is `--font-serif` (Iowan Old Style, Charter, Cambria, Georgia), 24px, weight 500, max 62ch. **Headings, the number tile, the question title, section titles, buttons and scores** are `--font-display`. **Everything else** (options, inputs, labels, pills, hints, explanations) is `--font-body`. Formulas and number inputs use the body face because it renders subscripts and charges; do not use the serif or a monospace for them (mono is only for codes and the timer). The dyslexia-friendly option replaces the serif and the body face together.

**Colours.** Accents come only from `--primary` (and `--accent-2` for fills), so every `data-accent` and dark mode follow. Next is the accent-filled button; Back and Submit are the same outlined button; the question pill is outlined paper. Selected options and hover use the accent (`--selected-bg`, `--primary`), never a hard-coded blue or purple. The only reds are the margin line (`--paper-margin`) and status inks (`--danger-ink`). Status is always icon plus text. Type, points and pills sit on one line, muted and outlined, so the prompt stays the most prominent thing on the sheet.

**Checklist for a new question type on the page.** Prompt in the serif on rules, answer in the body face on `--paper`; wells and tables on `--paper-2`; edges `--paper-rule` or `--border-control` (interactive, 3:1); 44px targets; nothing wider than the card unless it scrolls inside its own box; check 360, 768, 1024 and 1366px, both themes, every accent (`test/e2e/console-layout.test.mjs` and `console-theme.test.mjs` walk every fixture).

## Component library

One set of components serves the student app, the admin shell and Chem Scheduler; this file lists their rules and tokens above (buttons, cards, pills, inputs, segmented control, toast, tooltips, skeletons). A rendered catalogue of every component in light and dark with each accent is the `/styleguide` page. If a component is not on that page, add it there when you add it to `css/base.css`.

## Adding a new view

1. Use only tokens from `css/base.css`; no hex or rgb colour literals.
2. Page on `--bg`; content on `--bg-elev` / `--bg-sunken`.
3. `--font-display` for headings, `--font-mono` for formulas, numbers and scores.
4. Rely on the global `:focus-visible`.
5. Pair every status colour with an icon or text.
6. Check light and dark at 360, 768 and 1366 px, plus `prefers-contrast: more` and reduced motion.

## Student page width

Every student screen (question view, game modes, results, feedback) uses `--student-w`, `--student-max` and `--student-gutter` from `base.css`, so they line up edge to edge. Prompt and explanation text keep a 75ch measure; answer areas use the full width. Each question type declares `layout: 'split'` (default: prompt left, answer right while the card is 880px wide or more, stacked below that) or `layout: 'wide'` (answer stacked below the prompt, full width: matching, categorize, ordering, graph, structure, lewis, molbuild, hotspot, ptable). Short options (40 characters or fewer, no image) flow into 2 columns from 900px and 3 from 1400px outside the test console; inside the console they stay one list. Below 760px nothing changes.

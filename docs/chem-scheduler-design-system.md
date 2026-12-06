# Chem Scheduler design system (v1)

These are the visual rules for Chem Scheduler. The same rules are also the baseline for the UI refresh across `/WorkableProjects`: copy the tokens and change only the brand colors.

- Tokens and components: `css/cs-design-system.css`. Everything is prefixed `cs-`, so it can't clash with ChemWorks CSS.
- Live reference page: `docs/design-system/chem-scheduler.html`. Open it with `npm start` at `/docs/design-system/chem-scheduler.html`.
- Logo files: `assets/brand/cs/`. There's also a themeable copy at `assets/brand/source/chemscheduler-mark.svg`, which uses CSS variables.

## Direction

- **Product:** peer tutors and students book short chemistry tutoring sessions around the school day.
- **Character:** calm, exact, a little warm.
- **World:** a lab bench and its timer. That means ink-blue glassware, teal liquid, and graduation marks.
- **Moment:** the week view. It's the one rich surface on the screen; everything around it stays quiet.
- **Signature:** every time is set in IBM Plex Mono with a small teal tick in front (`.cs-time`), like a mark on a burette. Use it for times and dates only.

## Logo

This is the ChemWorks flask with one change. The molecule is bent like water (about 104°), so its two bonds read as an hour hand and a minute hand. The glass, the liquid and the bubbles are untouched, so the two logos read as siblings.

| File | Use |
|---|---|
| `cs-mark.svg` | Default, on light backgrounds |
| `cs-mark-dark.svg` | Dark backgrounds (colors lightened, not inverted) |
| `cs-mark-mono.svg` / `cs-mark-white.svg` | One-color print, stamps, Discord embeds |
| `cs-app-icon.svg` | PWA icon, favicon, Discord webhook avatar |
| `cs-lockup*.svg` | Header logo: mark plus "ChemScheduler" (navy "Chem", teal "Scheduler", like ChemWorks) |

- **Clear space:** keep a gap around the mark equal to the width of the flask neck (about 16% of the mark's width) on every side.
- **Minimum size:** 16 px for the app icon, 24 px tall for the bare mark, and 120 px wide for the lockup.
- **Never:** recolor it outside these files, rotate, flip or stretch it, add shadows, place it on photos, or animate the clock hands.
- The lockup sets its wordmark as live text in Plus Jakarta Sans 700. Before printing it, convert the text to outlines in Figma or Illustrator.

## Color

There's one neutral ramp, tinted toward the navy. **Navy** is used for the primary action. **Teal** marks open times, selection and the time tick. Most of the screen is neutral: aim for about 75% neutral, under 25% brand color.

| Role | Light | Dark | Notes |
|---|---|---|---|
| Text | `#0B1F3A` | `#E6EDF5` | 16.5:1 |
| Text 2 | `#4A586C` | `#A9B6C6` | ≥ 7:1 |
| Muted | `#5F6D80` | `#8796A9` | ≥ 4.5:1 |
| Primary button | `#00224F` + white | `#E6EDF5` + navy | |
| Teal (fills) | `#01A9AE` | `#3CC8CC` | Not for text on white (2.9:1) |
| Teal ink (text) | `#00797D` | `#5FD4D7` | 5.3:1 |
| Open slot | teal ink | | |
| Booked | navy | `#A9C4EA` | |
| Holiday / day off | `#8A5A00` on `#FBF1D9` | | |
| Cancelled / error | `#B42323` | `#F19A92` | |
| At risk (F to D+) | `#B8500A` | `#F2A86B` | Same scale as the grades in `stats.js` |

## Type

Use the fonts ChemWorks already loads, so no new font requests.

- **Atkinson Hyperlegible:** body text, labels and inputs. It's designed to be easy for students to read.
- **Plus Jakarta Sans 600:** headings. Use 30, 24 and 18 px.
- **IBM Plex Mono 500:** times, dates and counts, always with `tabular-nums`.
- **Sizes:** 12, 14, 16, 18, 20, 24, 30, 36. Use weights 400, 500 and 600 only.
- **Case:** sentence case everywhere. No uppercase labels, no italics, no exclamation marks.

## Space, shape, motion

- **Spacing:** a 4 px grid, using 4, 8, 12, 16, 24, 32, 48 and 64.
- **Corner radius:** tags 6, controls 8, cards 12, panels and dialogs 16. Not everything is a pill.
- **Depth:** light theme uses 3 neutral shadow levels. Dark theme uses surface steps and hairline borders instead, with no shadows.
- **Motion:** one easing curve, `cubic-bezier(0.2, 0, 0, 1)`, at 150, 200 or 300 ms. Animate color, opacity and transform only.
  - Pressing a button scales it to 98%.
  - Dialogs and toasts rise 4 px as they appear.
  - Nothing pulses or loops, except the loading spinner.
  - All of it respects the reduced-motion setting.

## Components

| Class | States |
|---|---|
| `.cs-btn` `--primary` `--secondary` `--ghost` `--danger` `--sm` | hover, `:focus-visible` ring, `:active`, `disabled`, `aria-busy="true"` (spinner) |
| `.cs-field`, `.cs-input`, `.cs-select`, `.cs-textarea`, `.cs-hint`, `.cs-error` | focus, `data-invalid` |
| `.cs-card`, `.cs-panel` | |
| `.cs-tag` `--open` `--booked` `--holiday` `--cancelled` `--atrisk` | Small dot plus text |
| `.cs-week`, `.cs-slot--open`, `.cs-slot--booked`, `.cs-week__col--off` | A slot uses `aria-pressed="true"` when selected |
| `.cs-dialog` (native `<dialog>`) | Opens with a rise; the backdrop dims the page |
| `.cs-toast`, `.cs-banner` (at-risk suggestion), `.cs-tabs`, `.cs-app` (home chooser), `.cs-empty`, `.cs-time` | |

- **Icons:** Lucide, at 16 px with a 1.75 stroke, in the same color as the text next to them. No emoji in the interface. In Discord, emoji are allowed only as the colored dot before a status.
- **Dark theme:** add `data-theme="dark"` or `.cs-dark` to any container.

## Copy

Say exactly what happens, in plain words:
- Use "Book 4:00 PM", not "Submit".
- Use "Booked for Tue, Dec 9 at 4:00 PM", not "Success!".
- Use "A tutoring session could help", not "You're failing".

Students never see a tutor's name before the reveal time (see the plan, §10.3).

## Quality gates (checked for v1)

| Gate | Result |
|---|---|
| Mark works in one color, both polarities | Pass (`cs-mark-mono`, `cs-mark-white`) |
| Mark readable at 16 px | Pass (app icon; the molecule merges into one shape, but the flask still reads) |
| Text contrast meets WCAG AA in light and dark | Pass (values above) |
| Control borders and focus rings ≥ 3:1 | Pass |
| No gradients, glows, emoji, uppercase tracked labels | Pass |
| Spacing on the 4 px grid | Pass |

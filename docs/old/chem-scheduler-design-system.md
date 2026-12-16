# Chem Scheduler design system (v2) SUGGESTIONS

These are the visual rules for Chem Scheduler. The same rules are also the baseline for the UI refresh across `/WorkableProjects`: copy the tokens and change only the brand colors.

- Tokens and components: `docs/old/design-system/cs-design-system.css` (moves to `css/` during the build, with its hex values turned into `base.css` tokens per `brand-names.test.mjs`). Everything is prefixed `cs-`, so it can't clash with ChemWorks CSS.
- Live reference page: `docs/old/design-system/chem-scheduler.html`. Open it with `npm start` at `/docs/old/design-system/chem-scheduler.html`.
- Logo files: `assets/brand/cs/`. There's also a themeable copy at `assets/brand/source/chemscheduler-mark.svg`, which uses CSS variables.

## v1 critique → v2 changes

| # | Problem in v1 | Fix in v2 |
|---|---|---|
| 1 | Three font families (Atkinson, Jakarta, Plex). Unslop allows one interface family plus one partner | Jakarta for the whole interface, Plex Mono for times. Atkinson dropped from Chem Scheduler only; ChemWorks keeps it |
| 2 | A colored stripe on the left of slots, banners and swatches. This is a common AI-UI tell, and it fought with the signature time tick | All stripes removed. Open slots are a soft teal fill; the banner uses a neutral icon tile and a shadow |
| 3 | Status tags were five tinted pills in a row, which reads as a pastel rainbow | Tags are neutral chips with a hairline border. Color lives only in the 6 px dot |
| 4 | Slots were placed with hand-typed `top` values; hour labels didn't line up with gridlines; 30-minute slots cut off the location | Slots are placed from data (`--start`, `--dur` in minutes). 1 hour = 96 px, so 15 minutes = 24 px, on the 4 px grid. Hour labels sit on their gridline |
| 5 | Booked and selected were both navy, so students couldn't tell them apart | Taken by someone else: grey, "Unavailable", no details. Your own session: soft navy. Selected: solid navy |
| 6 | No phone layout. Students book on phones, and a 7-column grid at 375 px is unusable | `.cs-agenda`: days stacked, times as 40 px tap targets. The week view hides itself under 720 px |
| 7 | At 16 px the molecule merged into one blob | `cs-favicon.svg` and `cs-mark-small.svg`: no bubbles, heavier bonds, bigger atoms |
| 8 | The pivot atom was larger than the others, so the molecule read as a lollipop | All three atoms are close in size |
| 9 | The lockup wordmark was live text, so it changed with the fonts installed and broke in print | Wordmark converted to outlines (Plus Jakarta Sans 700). No font is needed to display it |
| 10 | The doc's contrast figures were estimates (it claimed 16.5:1 for body text) | Every pair is computed below |
| 11 | No admin table, Discord embed, or home chooser pair, though the plan needs all three | `.cs-table` (stacks on phones), the Discord embed spec, and `.cs-apps` |
| 12 | Product name written two ways | The name in copy is always "Chem Scheduler". The wordmark joins it as "ChemScheduler" to match "ChemWorks" |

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
| `cs-app-icon.svg` | PWA icon (≥ 48 px), Discord webhook avatar |
| `cs-favicon.svg` / `cs-mark-small.svg` | 16 to 32 px: browser tab, small UI |
| `cs-lockup*.svg` | Header logo: mark plus "ChemScheduler" (navy "Chem", teal "Scheduler", like ChemWorks) |

- **Clear space:** keep a gap around the mark equal to the width of the flask neck (about 16% of the mark's width) on every side.
- **Minimum size:** 16 px for the favicon, 24 px tall for the small mark, 40 px for the full mark, and 120 px wide for the lockup.
- **Never:** recolor it outside these files, rotate, flip or stretch it, add shadows, place it on photos, or animate the clock hands.

## Color

There's one neutral ramp, tinted toward the navy. **Navy** is used for the primary action. **Teal** marks open times, selection and the time tick. Most of the screen is neutral: aim for about 75% neutral, under 25% brand color.

Contrast is computed (WCAG 2.1), not estimated:

| Pair | Light | Dark |
|---|---|---|
| Text on background | 15.7 | 15.5 |
| Text 2 on surface | 7.2 | ≥ 7 |
| Muted on surface / surface 2 | 5.3 / 4.7 | 5.6 |
| Teal ink on white | 5.2 | 9.5 |
| Open slot text on its fill | 4.6 | 7.6 |
| Booked on its fill | 13.1 | 7.3 |
| Holiday on its fill | 5.3 | 7.6 |
| Cancelled / at-risk on white | 6.6 / 5.0 | ≥ 4.5 |
| Primary button text | 13+ | 13.3 |
| Control border | 3.6 | 3.9 |

Teal `#01A9AE` (2.9:1 on white) is used for fills, dots and ticks only, never for text.

## Type

- **Plus Jakarta Sans:** the whole interface. Use 400 for body, 500 for labels and buttons, 600 for headings (30, 24 and 18 px).
- **IBM Plex Mono 500:** times, dates and counts, always with `tabular-nums`.
- **Sizes:** 12, 14, 16, 18, 20, 24, 30, 36. No other weights.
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
| `.cs-tag` `--open` `--booked` `--holiday` `--cancelled` `--atrisk` | Neutral chip; color in the dot only |
| `.cs-week` (`--cs-days`, `--cs-hours`), `.cs-slot--open` / `--booked` / `--mine` (`--start`, `--dur`), `.cs-week__col--off` | A slot uses `aria-pressed="true"` when selected; the week view hides under 720 px |
| `.cs-agenda`, `.cs-chip`, `.cs-agenda__off` | Phone booking view, 40 px tap targets |
| `.cs-table` | Row hover; numbers right-aligned in mono; stacks into cards on phones |
| `.cs-dialog` (native `<dialog>`) | Opens with a rise; the backdrop dims the page |
| `.cs-toast`, `.cs-banner` (at-risk suggestion), `.cs-tabs`, `.cs-apps` + `.cs-app` (home chooser), `.cs-empty`, `.cs-time` | |

- **Icons:** Lucide, at 16 px with a 1.75 stroke, in the same color as the text next to them. No emoji in the interface. In Discord, emoji are allowed only as the colored dot before a status.
- **Dark theme:** add `data-theme="dark"` or `.cs-dark` to any container.

## Discord embeds

Every post uses the same layout:
- **Title:** what happened and when, e.g. "New booking · Tue, Dec 9 at 4:00 PM".
- **Inline fields:** Student, Class, Tutor, Length, Where, After (the test and score, when the booking came from a fail).
- **Note:** the student's note, as a full-width field.
- **Footer:** links to "Email student" and "Open in admin".
- **Bot:** the name is "Chem Scheduler" and the avatar is `cs-app-icon` rendered as a PNG.

| Event | Color bar | Channel |
|---|---|---|
| New booking | `#01A9AE` (109998) | cs-bookings |
| Moved | `#C98A12` (13208082) | cs-bookings |
| Cancelled | `#B42323` (11805475) | cs-bookings |
| At-risk student | `#B8500A` (12079114) | cs-bookings |
| Schedule change | `#4A586C` (4872300) | cs-schedule-changes |
| Reminder (@everyone) | `#00224F` (8783) | reminders |

## Copy

Say exactly what happens, in plain words:
- Use "Book 4:00 PM", not "Submit".
- Use "Booked for Tue, Dec 9 at 4:00 PM", not "Success!".
- Use "A tutoring session could help", not "You're failing".

Students never see a tutor's name before the reveal time (see the plan, §10.3).

## Quality gates (checked for v2)

| Gate | Result |
|---|---|
| Mark works in one color, both polarities | Pass |
| Readable at 16 px | Pass, using `cs-favicon` |
| Text contrast meets WCAG AA, light and dark | Pass (computed above) |
| Control borders and focus rings ≥ 3:1 | Pass |
| Two font families, weights 400 to 600 in the interface | Pass |
| No gradients, glows, emoji, side stripes, uppercase tracked labels | Pass |
| 4 px grid, including the calendar scale | Pass |
| Works at 375 px | Pass (agenda view, stacked table) |
| Template check: would this fit another product with the name swapped? | No. The clock molecule, the graduation tick and the timed week grid are specific to this product |

## v2 (8.0)

Layout: icon rail (88px) | content (Up-next strip, filter bar, calendar) | details panel (360px; overlays below 1280px).
Rail becomes a slide-over drawer below 900px. Tokens added in `css/base.css`: `--ev-*-bg/ink` event pastels,
`--grid-line`, `--grid-line-soft`, `--day-off-bg`, `--seg-track`, `--seg-active`. Shared components: `.seg`,
`.toggle-pill`, `.ev-chip`, `.skel`, `.tip`, `.tnum`.

- Slot badges: `5:00p · Jayden M.` (short names via `shortName()`); open = dashed + hollow dot, booked = solid + check.
- Multi-day events: lane-packed `.csa-banner`s laid over each week row (month), in the sticky all-day row (week/day),
  in the event row (Tutors view) and `.cs-week__banners` (student page).
- Keyboard: T today, C create, D/W/M/A/U views, N/P or arrows step, arrows move between days in month, Ctrl+K palette,
  Esc closes the details panel.

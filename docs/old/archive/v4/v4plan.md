# ChemWorks v4.0 — Plan

> **Status:** Draft — decisions settled (see "Decisions")
> **Size:** the biggest update so far. Built over many sessions (each about one 5-hour Claude quota). See **Running v4 across sessions** at the end.
> **Builds on:** v3.0 (verified identity, released feedback, single submission, 20 question types, 6 games, new ChemWorks logos)

## Original notes

- Full UI revamp (with the logos)
- More question types
- More teacher tools
- More game options
- Etc.
- Condense the question-type list in the builder (too long; screenshot showed 20 items in one column).
- Fix the grading bug reported by Jayden (repeating "Saved grade" / "That was the last one in this list" toasts, kicked back to the grading list).
- Fix "Label the diagram": pins misaligned with the image, and the teacher editor is buggy and looks bad.
- (Later) Add more: this is the biggest update and will run across multiple 5-hour Claude quotas.

## Revised scope

| ID | Requirement | Priority |
|---|---|---|
| V4-FIX | Fixes before v4 work: grading save loop, question-type picker, Label the diagram | High (first) |
| V4-00 | Brand + design system: "ChemWorks" identity built on the new logos | High |
| V4-01 | Full UI revamp, view by view | High |
| V4-02 | Teacher tools: insights, question bank, scheduling, accommodations, faster grading | High |
| V4-03 | More question types | Medium |
| V4-04 | More game options + new games | Medium |
| V4-05 | Student tools ("Etc."): calculator, scratchpad, review my mistakes, read-aloud | Medium |
| V4-06 | Polish, performance, tests, docs | Medium |
| V4-07 | Admin accounts, classes and rosters | High |
| V4-08 | Platform (browser only): backups, version checks, error reporting | Medium |
| V4-09 | Algorithmic questions and authoring power tools | Medium |

---

## What the code does today (research)

- **Logos are in, the UI isn't.** `assets/brand/` has `mark`, `wordmark` (+ `-dark`) PNGs, a favicon, a touch icon and source SVGs (`assets/brand/source/`). `brandLogo()` in `js/ui.js` places them in the header and on the landing page. Everything else still uses the v2 "Lab notebook" theme (`docs/old/DESIGN.md`): warm paper, ink-blue `#2348A4` accent, graph-paper texture.
- **Brand colors don't match the theme.** Sampled from the logo: navy `#00224F`, teal `#01A9AE` (dark variant: `#E7EDF7` / `#2CC5C9`). The app accent is a different blue, and the warm paper fights the cool navy/teal.
- **Teal fails contrast as text.** `#01A9AE` on white is about 2.9:1 (below 4.5:1 for text and 3:1 for UI edges). Teal can be a fill or decoration; text and control edges need a darker teal (around `#00797D`, about 5.2:1).
- **Product name is mixed.** The logo says "ChemWorks"; titles, PDF export, CSV filenames, docs and `package.json` say "ChemistryWorks".
- **Question types:** 20 (`TYPE_LABELS` in `js/lib/schema.js`). v3 split per-type code into `js/lib/qtypes/`, `js/views/widgets/` and `js/views/admin/editors/`, so a new type is now mostly new files plus registry entries. `runner.js` (1,214 lines) and `builder.js` (1,489 lines) are still large.
- **Teacher tools:** library, visual builder, grading (filters, release all, allow retake, overrides, comments, gradebook CSV), PDF export, settings. No per-question analytics, no shared question bank, no open/close dates, no per-student accommodations, no grade-by-question view.
- **Games:** Classic, Survival, Lightning Round, Element Hunt, Match-Up, Flashcards (`js/lib/games/`, `js/views/games/`, shared `game-shell.js`). Test JSON has `gameMode` and optional `games: [...]`. Game rules (time, lives, length, power-ups) are hard-coded per game. Best scores are per device.
- **Admins share one password.** Every admin action uses the single `ADMIN_KEY` script property (`js/views/admin/settings.js`, kept in `sessionStorage`), which each admin has to type in by hand. The backend can't tell teachers apart, so "added by", per-teacher comment banks and audit logs need V4-07 first.
- **Backend:** `apps-script/Code.gs` 3.0.0, 24 Submissions columns, public `getTest` / `getStudentStatus` / `submit`, admin actions for tests and grading.

---

## V4-FIX — Fixes before v4 work

These ship on their own, before the revamp, because teachers hit them today.

### FIX-1 — Grading "Save & next" loop (reported by Jayden) — **done** on branch `claude/fix-grading-save-loop`

- **Symptom:** after Save / Save & next, "Saved grade for …" and "That was the last one in this list." toasts kept repeating for minutes, each one throwing the teacher back to the grading list.
- **Cause:** in `js/views/admin/grading.js` the click handler was named `save()`, which hid the storage `save()` import. The line meant to remember the "Graded by" name, `save('gradedBy', …)`, called the grade-save function again with a truthy "next" flag: an endless loop of `saveGrade` requests (about 120 per second against the mock backend). It happened on **any** save with "Graded by" filled, not only on the last student; on the last one it was most visible because each loop also went back to the list.
- **Fix:** handler renamed `saveGradeAndMaybeNext()`; storage import renamed `saveLocal`. A regression E2E test checks that one click sends exactly one `saveGrade`.
- **Follow-up:** check the Submissions sheet for the affected period; repeated saves rewrote the same row (same grades), so no data should be wrong, but the Apps Script quota may have been hit that day.

### FIX-2 — Condensed question-type picker — **done** on the same branch

- The Add question menu was one column of 20 long names (taller than the screen).
- Now: four groups (Basics, Match & sort, Chemistry, Diagrams & graphs) in a two-column grid, short names ("Electron config", "Sig figs", "Lewis dots"), a small **Teacher** tag instead of "(teacher graded)", a filter box (type "lewis" → 2 results, Enter adds the first), and arrow-key navigation. Full names stay as tooltips. About 55% of the old height; still two columns on phones, scrolls inside the popup.
- Test IDs (`add-question-<type>`) are unchanged. New types from V4-03 go into a group in `TYPE_GROUPS` (`builder.js`); any type not listed lands in a "More" group automatically.
- V4-01 later adds icons and the builder's two-pane layout on top of this.

### FIX-3 — "Label the diagram" (`hotspot`) alignment + teacher editor — **done (part)**, see "Status" below

**What's wrong (from the screenshot)**
- **Pins are misaligned with the image.** The stage (`.q-hot__stage`) is `display: inline-block`, but inside a flex column (`.stack`) it stretches to the full card width. Pins are positioned in % of the **stage**, not the **image**, so whenever the image is narrower than the card, every pin is shifted right (label 3 sat in empty space past the picture). Same risk in the student runner, results, grading and PDF wherever the parent is a flex/grid column.
- **Teacher editor layout is broken.** Each label row puts a full-width text box, then the x and y number boxes (`width: 6.5em`, `type="number"`) after it; they wrap onto a second line, overflow the card on the right, and the browser's number spinner draws over the digits ("0.6X2"). Raw fractions (0.22, 0.672) mean nothing to a teacher.
- Other rough edges: a separate "Refresh picture" button, no way to drag a pin, no visible "answer circle" for the accepted distance, the selected label is only shown by colour, and the empty state is plain text.

**Fix**
- **Shared stage component** (`js/views/widgets/hotspot-stage.js`) used by the editor, runner, results, grading and PDF: a wrapper sized to the **rendered image** (`width: fit-content; max-width: 100%; align-self: flex-start`), pins and hit-testing in % of the image box, re-measured on image `load` and on resize (`ResizeObserver`). One implementation, so the teacher's view and the student's view always match.
- **Editor redesign:**
  - Image on top, full width it can take without upscaling; a label list beside it on desktop (below on phones).
  - Each label row: number badge, text box, "Placed ✓ / Not placed" status, delete. No raw x/y boxes in the default view; an "Exact position" disclosure shows x / y as **percent** (0–100) text inputs (no spinners) for keyboard users.
  - Click the image to place the selected label; **drag** pins to move them; arrow keys nudge the selected pin 1% (Shift = 5%).
  - The accepted distance is shown as a translucent circle around each pin, with a slider ("Small / Medium / Large" plus exact %), so teachers see what counts as correct.
  - Selected label = filled pin + ring + bold row (not colour alone). Auto-select the next unplaced label after placing one.
  - Image changes redraw automatically (remove "Refresh picture"). Empty state with an image picker button and the flask illustration.
  - Warn when two targets overlap (their circles intersect), since students can't tell them apart.
- **Student side:** same stage; pins snap-animate into place; on small screens the image can be tapped to zoom.
- **Data:** keep `x`, `y`, `radius` as 0–1 fractions in JSON (no migration); the editor just shows percent.

**Status**
- Done: stage sized to the image (`width: fit-content`, `align-self: flex-start`), so pins line up in the editor and student view. Teacher editor rebuilt for this question type only: label rows (number, text, Placed / Not placed, remove), click to place with auto-advance to the next unplaced label, drag pins, arrow-key nudge, answer circle drawn on the picture with Small / Medium / Large + slider + %, overlap warning, "Exact positions" in percent (no spinners), empty state, auto-redraw when the Image URL changes ("Refresh picture" removed).
- Done (round 2): pins, answer circles and the student crosshair now sit in `.q-hot__frame`, a box exactly the size of the rendered picture, in both the editor and the student widget. Before, they were positioned against the outer stage, which could be wider or taller than the picture (minimum sizes, stretching), so the spot the teacher saw was not the spot students had to click.
- Done: **any picture** works for this question type. The editor has its own Picture panel: paste a link (http is upgraded to https; Google Drive and Dropbox share links are turned into direct image links), upload a file, paste a screenshot, or drop a picture on the box. Uploads are scaled and compressed (WebP/JPEG, about 30 KB max) and stored in the test, since a published test must fit in one Sheet cell (49,000 characters). `safeImageUrl` now accepts raster `data:image/...` URLs (not SVG). The generic Image row is hidden for this type.
- Teachers should re-check answer keys made with the old editor: positions typed by hand or adjusted to "look right" may be off.
- Still to do: show placed labels on the picture in results, grading and PDF; tap-to-zoom for students; check every view against the acceptance criteria.

**Acceptance criteria**
- [ ] With an image narrower than the card, wider than the card, and portrait, each pin sits on the same spot of the picture in the editor, runner, results, grading view and PDF (at 360, 768 and 1366 px).
- [ ] A teacher can place, drag, nudge, rename and delete labels without typing numbers.
- [ ] No horizontal overflow in the editor at 360 px; no number spinners over digits.
- [ ] Everything works by keyboard; the selected label is clear without colour.

---

## V4-00 — Brand + design system

**Goal:** one look, built from the logo, used everywhere. Replace "Lab notebook" with a cleaner, cooler system ("ChemWorks Lab").

**Name**
- **ChemistryWorks** is the full name; **ChemWorks** is the short name (the logo).
- Full name: `<title>`, landing intro text, PDF export footer, docs, `package.json`, sign-in prompts.
- Short name: the wordmark, the compact header, toasts where space is tight.
- Never mix them in one sentence. Keep the storage prefix (`cw:`) and backend names unchanged.

**Logo use**
- Switch `brandLogo()` to inline SVG from `assets/brand/source/` (sharp at any size, recolorable through `currentColor` / CSS variables). Keep PNGs for favicon, touch icon, PDF and social preview.
- Clean up the source SVGs (they are export output with filters and clip paths): one simple path set per mark, `viewBox` trimmed, colors as `fill="var(--brand-navy)"` / `var(--brand-teal)`.
- Variants: full wordmark, mark only, mono (one color, for print and high contrast), and the animated flask loader (from v3) as the one app-wide loading indicator.
- Placement rules: wordmark on landing and admin sign-in; mark + "ChemWorks" in the app header; mark only under 480 px; never stretched, minimum clear space = the flask's bubble diameter.

**Tokens (`css/base.css`)**

| Token | Light | Dark | Notes |
|---|---|---|---|
| `--brand-navy` | `#00224F` | `#E7EDF7` | Headings, header, primary button fill (light) |
| `--brand-teal` | `#01A9AE` | `#2CC5C9` | Fills, highlights, progress, game accents. Never body text on light surfaces |
| `--brand-teal-ink` | `#00797D` | `#2CC5C9` | Teal text, links, control edges (≥ 4.5:1) |
| `--bg` | cool off-white (around `#F5F8FB`) | deep navy (around `#0B1424`) | Replaces warm paper |
| `--bg-elev` / `--bg-sunken` | white / pale blue-grey | lifted navy / darker navy | Solid surfaces |
| `--primary` | navy | teal | Buttons, focus ring; derived `-hover`, `-soft`, `-ring` |
| `--success` / `--danger` / `--warning` | re-tuned for cool surfaces | same | Keep icon + text pairing |

- Surfaces: cool off-white in light mode and deep navy in dark mode (chosen to match the logo; warm paper is dropped).
- Texture: drop graph paper. Optional subtle hex/molecule pattern on the landing hero only (decorative SVG, off under `prefers-contrast: more`).
- Type: keep Atkinson Hyperlegible (body) and IBM Plex Mono (formulas, numbers). Add a geometric display face close to the wordmark for headings, buttons and scores (shortlist: Plus Jakarta Sans, Outfit, Lexend 600–800; pick the closest match to the wordmark's round "C", "W" and "k" in a side-by-side, Google Fonts only).
- Accent palettes (`data-accent`): keep the switch, but default student and admin both to navy/teal; admin gets a darker header bar instead of violet.
- Rewrite `docs/old/DESIGN.md` for the new system. Extend `v2-contrast.test.mjs` to cover every new token pair in both themes.

**Acceptance criteria**
- [ ] Full name and short name used per the rules above; no mixed use in one string.
- [ ] All text tokens ≥ 4.5:1 and control edges ≥ 3:1 on all surfaces, light and dark (unit test).
- [ ] Logo is crisp at every size, correct in dark mode and high-contrast mode, and never distorted.
- [ ] No hex literals in view CSS (lint check in tests).

---

## V4-01 — Full UI revamp

Apply V4-00 view by view. Same features, same `data-testid`s (E2E tests must keep passing), new layout and components.

**Shared components (`js/ui.js` + `css/base.css`)**
- App shell: slim navy header with logo, test title, theme/motion/accent menu in one settings popover.
- Buttons: one size scale (sm/md/lg), icon + label, 44 px minimum touch target.
- Cards, pills, tabs, modals, toasts, empty states, skeleton loaders: restyled once, used everywhere.
- One icon set (inline SVG sprite, e.g. Lucide-style strokes) replacing mixed glyphs/emoji.

**Student views**
- **Landing:** hero with the wordmark, code entry as the main action, sign-in card, "Continue where you left off" and "Your tests" (with Released / Submitted / In progress badges) as cards. Small, muted version label (e.g. "v4.0.0") under the sign-in card, from the site version.
- **Mode select:** three large cards (Take test, Study, Play) with icons and one-line descriptions.
- **Runner:** calmer, more space. Sticky top bar (title, timer, progress), question navigator as a collapsible side rail on desktop and a bottom sheet on phones, reference pane as a right drawer. Question card on a solid surface; no decoration during a test.
- **Results / feedback:** score ring in teal, summary chips (correct / partial / incorrect / pending), per-question cards matching the PDF.
- **Submitted / already submitted / pending:** one shared status page layout with the flask illustration.

**Teacher views**
- **Admin layout (Google Classroom–style shell):** replaces the top tabs.
  - **Top bar:** menu (☰) button that collapses/expands the sidebar, ChemWorks mark, breadcrumb of where you are (e.g. "ChemWorks › Grading › Unit 3 Test"). **Profile picture top right** (from the admin's Google sign-in, V4-07; initials in a colored circle as fallback); clicking it opens a menu with name, email, theme toggle and sign out.
  - **Left sidebar:** icon + label for each section: **Dashboard**, Library, Builder, Grading, Insights, Question bank, Classes, Settings. Grouped with small headings (e.g. "Teaching": Dashboard, Library, Builder, Grading; "Tools": Insights, Question bank, Classes; Settings at the bottom). The current section is highlighted with a rounded pill in the accent tint so it's always clear which tab you're on. Optional "Recent tests" group listing the last few tests opened, for one-click access.
  - **Inside a test:** a row of horizontal tabs under the top bar (Overview, Questions, Submissions, Insights, Settings), with an underline on the active tab; the sidebar still shows which section you're in.
  - **Responsive:** full sidebar on wide screens; icons only on medium screens; on phones the sidebar becomes a slide-out drawer opened by ☰. Remembers collapsed/expanded per device.
  - Keyboard and screen reader: the sidebar is a `nav` landmark, the active item has `aria-current="page"`, the tabs are a proper `tablist`.
- **Dashboard (new admin home):** the first screen after sign-in, with everything at a glance. The other tabs stay as they are; the dashboard summarizes them and links into them.
  - **Greeting:** a heading with the admin's first name (from their Google sign-in, V4-07; falls back to no name, e.g. "Good morning"). Picked at random on each load from a large pool keyed to the local time of day, plus day-of-week and occasional fun ones. Lives in one easy-to-edit list (`js/lib/greetings.js`), at least 10 per time slot. Examples:
    - Early morning (5–8): "Morning, {FirstName}", "Early start, {FirstName}", "Coffee first, {FirstName}", "Rise and titrate, {FirstName}", "Up before the bell, {FirstName}?"
    - Morning (8–12): "Good morning, {FirstName}", "Hey {FirstName}, ready to react?", "Let's get to work, {FirstName}", "Welcome back, {FirstName}", "Morning, {FirstName}. Lab's open."
    - Afternoon (12–17): "Good afternoon, {FirstName}", "Afternoon, {FirstName}", "Halfway there, {FirstName}", "Keep it balanced, {FirstName}", "Still going strong, {FirstName}"
    - Evening (17–21): "Good evening, {FirstName}", "Evening, {FirstName}", "Wrapping up, {FirstName}?", "Late grading session, {FirstName}?", "One more batch, {FirstName}?"
    - Late night (21–1): "Go to sleep, {FirstName}", "It's late, {FirstName}", "The tests will still be here tomorrow, {FirstName}", "Burning the midnight oil, {FirstName}?", "Even electrons rest, {FirstName}"
    - Very late (1–5): "Seriously, go to sleep, {FirstName}", "Why are you awake, {FirstName}?", "Bed. Now. {FirstName}.", "Your half-life is showing, {FirstName}"
    - Day-of-week / occasional: "Happy Monday, {FirstName}", "Almost Friday, {FirstName}", "Happy Friday, {FirstName}!", "Working on a weekend, {FirstName}?", "Happy Mole Day, {FirstName}!" (Oct 23)
  - **Needs attention:** submissions waiting to be graded (per test), grades not yet released, flagged questions (V4-05 flag-to-teacher), errors (V4-08), version-mismatch banner.
  - **Today / this week:** tests opening or closing soon (V4-02 scheduling), live tests with a link to the live monitor.
  - **Recent activity:** latest submissions and admin actions (activity log, V4-07).
  - **Quick stats:** tests published, submissions this week, class average on the latest test, with a link to Insights.
  - **Quick actions:** new test, open builder on last edited test, grade next, release all.
  - Cards for features that aren't built yet stay hidden behind `FEATURES` flags (V4-08). One combined backend read where possible, so the dashboard loads in a single request.
- **Library:** card grid or table toggle, search, filters (published, has submissions, needs grading), quick actions per test.
- **Builder:** two-pane (outline on the left, editor on the right, live student preview toggle). Question-type picker: build on FIX-2 (add icons and a one-line description on hover).
- **Grading:** split view (student list | submission), keyboard shortcuts (J/K next/previous, number keys for points), sticky score bar.

**Motion (app-wide, subtle):** more animation everywhere, but calm and quick; it should feel smooth, never flashy or slow anyone down. Lower priority than layout and features: build it with each view, polish in S18.
- **Shared tokens** (V4-00): durations `--dur-fast` 120 ms, `--dur` 200 ms, `--dur-slow` 320 ms; one standard easing and one "enter" easing. No animation longer than about 400 ms. Only `transform` and `opacity` (no layout jank).
- **Admin panel:** sidebar slides open/closed on ☰ and the active pill glides to the new item; tab underline slides between tabs; page content fades/slides up a few px on navigation; dashboard cards stagger in on load (≤ 40 ms apart) and stat numbers count up; greeting fades in; profile menu and popovers scale in from their anchor; grading list → submission slides sideways; "Saved" check mark pops in.
- **Student side:** question-to-question slide in the runner, navigator dots fill when answered, progress bar eases forward, gentle shake on an invalid answer, score ring draws in on results, confetti-free "nice" pulse on correct answers in **games only**.
- **Everywhere:** buttons press down slightly; hover lifts cards 1–2 px; toasts slide in and out; modals and drawers fade the backdrop and slide the panel; skeleton shimmer while loading (flask loader for full-page waits); list items animate when added, removed or reordered (builder drag-and-drop).
- **Accessibility:** respects `prefers-reduced-motion` and the in-app motion switch (header popover): with motion off, everything becomes an instant change or a simple fade. Nothing flashes more than 3 times per second. No animation blocks input.
- **Implementation:** CSS transitions/keyframes plus a tiny helper for staggers and FLIP list moves; no animation library.

**PDF export:** new header with the logo, navy/teal accents in screen view, black-and-white safe in print.

**Acceptance criteria**
- [ ] Every view uses only V4-00 tokens and shared components.
- [ ] Every admin page shows the sidebar with the current section highlighted and the admin's profile picture top right; the sidebar collapses on ☰ and becomes a drawer on phones.
- [ ] Navigation, sidebar, tabs, toasts and modals animate smoothly (≤ 400 ms); with reduced motion on, nothing slides or scales.
- [ ] Signing in to admin lands on the Dashboard, which shows a time-appropriate greeting with the admin's first name and links into every other tab.
- [ ] All existing E2E tests pass without changing `data-testid`s (selectors may move, IDs stay).
- [ ] Works at 360, 768, 1366 px; no horizontal scroll.
- [ ] Screenshots of every view, light and dark, attached to the PR.

---

## V4-02 — Teacher tools

| Tool | What it does | Backend |
|---|---|---|
| **Insights** (new admin tab) | Per test: score distribution, average, median, time spent; per question: % correct, average points, most-chosen wrong answer (for `mcq`/`multi`/`truefalse`), "flag for review" when < 40% correct. Click a question to see every student's answer. | None (computed client-side from `getResults`) |
| **Grade by question** | Grade question 5 for every student in a row, instead of student by student. Best for `short`/`open`/`orbital`. | Uses existing `saveGrade` |
| **Comment bank** | Saved reusable comments per teacher, one click to insert, optional per-question rubric (criteria + points). | Settings stored in a new `Settings` sheet (or `localStorage` first) |
| **Question bank** | Save any question to a bank shared by **all admins** on the deployment, with tags (topic, unit, difficulty, NGSS standard) and "added by". Search and insert into any test (inserting copies the question). Import from existing tests. Any admin can edit or delete; edits record who and when. | New `Bank` sheet + `listBank` / `saveBankItem` / `deleteBankItem` admin actions |
| **Question pools** | A section can draw N random questions from a pool (or from bank tags) per student. The drawn IDs are stored with the submission so grading and feedback show the right questions. | Submission stores `drawn_questions` |
| **Open / close window** | `opensAt` / `closesAt` per test. Before: "Opens on…". After: "This test is closed." Teacher can extend for one student. | `getTest` / `submit` check the window server-side |
| **Accommodations** | Per-student (by email): extra time (×1.5, ×2, custom), extra attempts, reduced answer choices for `mcq` (removes one wrong option), read-aloud on. | New `Accommodations` sheet; returned in `getStudentStatus` |
| **Duplicate / versions** | Duplicate a test with a new code; "Version B" shuffles questions and options with a fixed seed so teachers can print or assign forms. | None |
| **Regrade** | After fixing an answer key, re-run auto-grading on all submissions for that test (overrides are kept). | New `regrade` admin action |
| **Live monitor** | During a test: who has started, how far along (answered / total), time left, who has submitted, who went idle (no ping for 3 min). Auto-refreshes every 30 s while open. | Heartbeat action `progressPing` every 60 s + admin `getLive`; `Live` sheet, one row per student per test, overwritten in place (not appended) to stay within quota |
| **Mastery report** | Tag questions with standards/topics (from the bank tags). Per student and per class: % mastery per topic, with a heat map. "Who needs help with stoichiometry?" | None (client-side from results + tags) |
| **Student profile** | One page per student: every test, score, trend line, released status, accommodations, notes. | Reads existing rows by email |
| **Print test** | Paper version of a test (student copy + answer key), with versions A/B. Uses the PDF export renderer. | None |
| **Late work** | Optional late window after `closesAt` with a penalty (% per day or flat); submissions marked Late. | `submit` marks Late; column 27 `Late` |
| **Release emails** | Optional: when grades are released, email the student "Your grade for {test} is ready" with the test link (no score in the email). | `MailApp`; new permission; daily quota noted |
| **Announcements** | Short note shown at the top of a test (before start) and on the feedback page. | Test JSON `announcement` |
| **Activity log** | Who published, edited, deleted, graded, released, regraded, and when. | `Log` sheet, appended by every admin action |
| **Bulk tools** | Bulk release / un-release / allow retake / delete from the grading list with checkboxes. | Batched admin actions |
| **Gradebook export** | Keep CSV; add per-question columns option and a Google Classroom-friendly format. | None |

- Start with Insights, Grade by question and Comment bank (no backend changes), then Question bank and pools, then window/accommodations.
- Answer keys are still public (client-side grading). Pools do not change that; note it in the guide.

**Acceptance criteria**
- [ ] Insights numbers match a hand calculation on the fixture data (unit test on pure helpers in `stats.js`).
- [ ] Grade by question saves to the same rows as the per-student view.
- [ ] A pooled test shows each student only their drawn questions, everywhere (runner, results, grading, feedback, PDF).
- [ ] A closed test cannot be started or submitted, even by calling the backend directly.
- [ ] Extra time applies on any device the student signs in on.

---

## V4-03 — More question types

Follow the v3 per-type checklist: `js/lib/qtypes/<type>.js` (normalize, validate, grade, format), `js/views/widgets/<type>.js`, `js/views/admin/editors/<type>.js`, export rendering, `scripts/validate-tests.mjs`, a sample in `data/tests/`, a JSON example in `docs/guide.md`, unit + E2E tests.

| Type | What the student does | Grading | Priority |
|---|---|---|---|
| `multipart` — Multi-part problem | One stem (text, data table, image) with parts a, b, c… each of any auto-graded type | Sum of parts; each part graded by its own type | High |
| `naming` — Name ↔ formula | Writes the name for a formula, or the formula for a name (ionic, covalent, acids, hydrates) | Auto. Normalizes case, spacing, "mono-", Roman numerals; accepts a list of names | High |
| `dropdown` — Inline dropdown cloze | Picks words/values from dropdowns inside a sentence or equation | Auto, per blank | High |
| `dimensional` — Dimensional analysis | Builds a chain of conversion factors (fraction tiles with value + unit), units cancel visually, enters the final answer | Auto: final value (tolerance) + units; optional credit for a valid chain | High |
| `nuclear` — Isotope / nuclear notation | Fills mass number, atomic number and symbol; or completes a nuclear equation (α, β, γ) | Auto. Conservation checked | Medium |
| `reaction` — Predict the products | Types the product side (and states) of a reaction, or a net ionic equation | Auto. Reuses formula parser; order-free, coefficients optional or required | Medium |
| `vsepr` — Molecular shape | Picks electron geometry, molecular geometry and bond angle from illustrated choices | Auto, credit per field | Medium |
| `datatable` — Complete the table | Fills cells in a data table (e.g. protons/neutrons/electrons, ICE table) | Auto per cell, tolerance per column | Medium |
| `molarmass` — Molar mass / calc with work | Enters the answer plus optional work steps; the built-in molar-mass checker validates the formula used | Auto on the final answer; work shown to the teacher | Medium |
| `imagechoice` — Image choice | Picks one or more images (glassware, hazard symbols, particle diagrams) | Auto (like `mcq`/`multi`) | Medium |
| `particles` — Particle diagram | Picks or builds a particle-level picture (solid/liquid/gas, mixture, before/after a reaction) by placing atoms in a box | Auto: counts per species and phase | Low |
| `titration` — Virtual titration | Adds titrant from a burette on a simple simulated curve, then reads the endpoint volume / pH | Auto within tolerance | Low |
| `estimate` — Slider | Drags a slider to a value (pH, temperature, percent) | Auto within tolerance | Low |

- **Per-question extras for every type:** confidence rating (optional, "how sure are you?", shown in Insights), hint that costs points (optional), explanation shown after release (exists for some types; make it universal).
- `multipart`, `naming`, `dropdown` cover the most common worksheet patterns; do them first.
- Add auto-graded types to games where they fit (`naming`, `nuclear`, `vsepr`, `dropdown` in Classic / Survival / Lightning; `naming` pairs in Match-Up and Flashcards).
- `sketch` (draw on a canvas) is **skipped** for v4: there is nowhere good to store images.

**Acceptance criteria**
- [ ] Each type can be authored in the builder and in JSON, validated, taken, auto-graded (or teacher graded), reviewed in results and feedback, exported to PDF, and used in pools/bank.
- [ ] Keyboard and screen-reader support for every new widget (no drag-only interaction).

---

## V4-04 — More game options

**Per-test game settings** (builder → Game mode panel, stored as `gameOptions` in test JSON):

| Option | Applies to | Default |
|---|---|---|
| Games offered | all | all playable (existing `games`) |
| Number of questions | Classic, Survival, Match-Up, Flashcards | all |
| Time per question / total time | Classic / Lightning | game default |
| Lives | Survival | 3 |
| Power-ups on/off (50/50, Freeze, + new Skip, Hint) | Classic, Survival | on |
| Untimed / relaxed mode | all timed games | off (student can turn on if teacher allows) |
| Question types included | all | all playable |
| Sound allowed | all | on (still off by default for the student) |
| Class leaderboard | all scored games | off |

**New games** (original designs only):

| Game | Mechanic | Uses |
|---|---|---|
| **Reaction Lab** | Drag coefficients and products onto a reaction bench before the timer runs out; streaks unlock harder reactions. | `balance`, `reaction`, built-in reaction list |
| **Molecule Builder** | Build a molecule from atoms to match a target formula or shape; score by speed and correctness. | Element data, `vsepr` / `structure` |
| **Tower** | Each correct answer adds a block; wrong answers make the tower wobble; three wobbles and it falls. Height = score. | All auto-graded types |
| **Mistake Review** | Replays only the questions the student got wrong (from released feedback or past game rounds) until each is right twice. Not scored. | All auto-graded types |
| **Periodic Puzzle** | Drag element tiles into their spot on an empty periodic table, by group/period clues. Timed or relaxed. | Element data |
| **Unit Dash** | Fast unit conversions and sig-fig rounding against the clock. | Generated (no test questions needed) |
| **Boss Battle** | Questions as attacks on a "boss" with a health bar; harder questions hit harder; wrong answers let the boss hit back. Same scoring core as Survival. | All auto-graded types |
| **Daily Element** | One short daily challenge from built-in element data; streak counter on the landing page. | Element data |

**Progress and rewards (local only, no leaderboard):**
- XP per game, levels, and badges ("10 in a row", "Noble gas master") saved in `localStorage` per student.
- Best score per game shown on picker cards (exists), plus a personal history chart (last 10 rounds).
- Cosmetics earned with XP: flask colors and badge frames on the end screen (original art only, no copied characters).
- Teacher can assign a game as homework practice: "Play Survival on CHEM101 and reach 2,000" shown on the student's landing page. Completion is local unless the leaderboard is on.

**Class leaderboard (only when the game option is on):**
- Shown only if the test has `gameMode: true` **and** `gameOptions.leaderboard: true`. Otherwise nothing is sent and no leaderboard appears.
- Per test and per game: top 10 best scores, plus the student's own rank. On the game picker and the end screen.
- Names: first name + last initial by default; teacher can choose "nicknames" (student picks one from a generated list like "Brave Boron", no free text) instead.
- Scores are submitted with the verified ID token; the backend keeps only the best score per student per game. Teacher can clear a test's leaderboard or hide one entry.
- Backend: `Leaderboard` sheet; public `submitGameScore` and `getLeaderboard` (verified token, checks the test's settings); admin `clearLeaderboard`.
- Cheating limit: scores are computed in the browser, so they can be faked. Cap each game's score at its maximum possible value and say in the guide that the leaderboard is for fun, not grades.
- A live team game (host-controlled, like a quiz show) is still out of scope.

**Acceptance criteria**
- [ ] Every option in `gameOptions` is respected by each game it applies to (unit tests per game).
- [ ] Untimed mode removes all time pressure, including speed points.
- [ ] With the leaderboard off, games send nothing to the backend. With it on, they send only the final score.
- [ ] A test without game mode never shows or accepts leaderboard scores (checked server-side).

---

## V4-05 — Student tools ("Etc.")

| Tool | Notes | Teacher control |
|---|---|---|
| **Calculator** | Scientific calculator in the reference pane (log, ln, exponents, scientific notation, memory). | `tools.calculator` on/off per test |
| **Scratchpad** | Free-draw / typed notes per question, saved with progress, not submitted. | on by default |
| **Unit converter + constants** | Common units and constants (R, N_A, c, h) as a reference tab. | `tools.constants` |
| **Read-aloud** | Web Speech API reads the question and choices (formulas spelled sensibly: "H two O"). | Accommodation or test setting |
| **Highlighter / strike-out** | Highlight text in the question; strike out answer choices. | on |
| **Review my mistakes** | After release, a button on the feedback page starts the Mistake Review game. | follows `gameMode` |
| **My dashboard** | Landing page for signed-in students: all their tests (in progress, submitted, released), scores, upcoming open/close dates, assigned practice. | always |
| **Flag + note to teacher** | Flag a question as confusing with a short note; teacher sees it in grading. | on |
| **Offline-safe test taking** | If Wi-Fi drops mid-test, answers keep autosaving in the browser and the submission waits in the outbox (exists) with a clear banner. Browser only: no install, no service worker. | always |
| **Font size / dyslexia-friendly spacing** | In the settings popover, saved locally. | always available |

---

## V4-06 — Polish, performance, tests, docs

- **Code health:** finish splitting `runner.js` and `builder.js` into a shell + per-feature modules (navigator, timer, autosave, submit flow; builder outline, settings panel, section editor).
- **Performance:** lazy-load admin, games and heavy widgets (already started in v3); SVG sprite instead of many inline icons; keep landing + runner Lighthouse ≥ 90 performance, ≥ 95 accessibility.
- **Accessibility:** axe check on every new view; focus order through the new sidebar, drawers and bottom sheet; `aria-live` for game and timer updates.
- **Tests:** visual-regression screenshots (Playwright) for key views in both themes; unit tests for every new helper; E2E for each teacher tool and question type.
- **Docs:** `docs/old/DESIGN.md` (rewritten), `docs/ARCHITECTURE.md` ("V4 contracts"), `docs/guide.md` (new types, tools, game options), `DEPLOYMENT.md` ("Upgrading to v4").

---

## V4-07 — Admin accounts, classes and rosters

**Admin accounts (do first; other features depend on it)**
- Admins sign in with Google, same as students. No password: if the signed-in email is on the admin list, the admin panel opens and every admin action (editing tests, grading, settings) just works.
- Backend verifies the admin's ID token (reuses `verifyStudent_` from v3) instead of `ADMIN_KEY`. The client sends the token automatically with every admin request; there is no password field for listed admins.
- Upgrade period: `ADMIN_KEY` still works for anyone not yet on the list. A listed admin is never asked for it (no prompt, nothing to paste); the client fills the auth in from the Google sign-in. After the upgrade, `ADMIN_KEY` can be removed.
- Token expiry: when the Google token expires mid-session, the client refreshes it silently (or re-prompts Google sign-in, never a password) and retries the request, so unsaved work isn't lost.
- Optional: when an admin is added, also share the backing Google Sheet with them as an editor (`SpreadsheetApp.addEditor`), so they can open the raw sheet too; removing them revokes it. Needs the Drive permission; off unless the owner turns it on.

**Admin list (easy to edit)**
- One source of truth: the `Admins` sheet, one row per admin: `Email` | `Role` (`owner` / `admin`) | `Added by` | `Added at`. Add an admin by typing an email in a new row; remove one by deleting the row. No redeploy, no script properties, no code change.
- Same list is editable in **Settings → Admins** (owner only): add by email, remove, change role. Writes the same sheet.
- Emails are trimmed and lower-cased when read, so stray spaces or capitals don't lock anyone out. Blank rows are ignored.
- First deploy: if the `Admins` sheet is empty or missing, it's created and seeded from the `ADMIN_EMAILS` script property (comma list), with the first email as `owner`. After that the sheet wins; the property is only a fallback if the sheet is emptied.
- The owner can't remove themselves or the last owner (prevents a lockout).
- Changes apply on the admin's next request (the list is read per request, or cached ≤ 60 s).
- `DEPLOYMENT.md` gets a short "Add or remove an admin" section (open the sheet → `Admins` tab → add/delete a row).
- Every admin action records the admin's email (activity log, "Graded by", "Added by" in the bank).
- Optional per-test owner: tests show "Created by"; any admin can still edit (shared, per decision 4).

**Classes and rosters**
- A **class** = name, period, admin(s), list of student emails. Create by pasting emails or importing a CSV (Google Classroom / Aeries export).
- Assign a test to one or more classes. Grading, Insights, Mastery and the live monitor can filter by class.
- Students not on any roster can still take a test unless the test is set to "Roster only".
- Accommodations can be set per class member from the roster screen.

**Backend:** `Admins`, `Classes` sheets; actions `listAdmins`, `saveAdmin`, `listClasses`, `saveClass`, `deleteClass`; `getTest`/`submit` check "Roster only".

**Acceptance criteria**
- [ ] A listed admin signs in with Google and can edit tests, grade and change settings without ever typing a password.
- [ ] Adding an email row to the `Admins` sheet (or in Settings) gives that person admin access on their next request, with no redeploy.
- [ ] Two admins signed in on different machines are recorded separately in the log and in "Graded by".
- [ ] Removing an admin stops their access on their next request.
- [ ] A "Roster only" test refuses a student who isn't on an assigned class, server-side.

---

## V4-08 — Platform

ChemWorks stays **browser only**: no installable app, web manifest or service worker.

- **Version check:** on load, compare the site version with `?action=ping`; if the backend is older, show admins a banner with the upgrade steps instead of failing quietly.
- **Backup / restore:** admin button to download every test (JSON zip) plus the bank; restore uploads them. Plus a "copy deployment" guide for a second teacher.
- **Error reporting:** client errors (with no student answers) sent to a `Errors` sheet, rate-limited, so problems show up without students reporting them. Off by default.
- **Feature flags:** `js/config.js` `FEATURES` map so half-done v4 features can ship hidden between sessions.

---

## V4-09 — Algorithmic questions and authoring power tools

- **Algorithmic (randomized) questions:** variables in a question (`{m} g of {compound}`), with ranges, steps, sig figs and a formula for the answer (`= m / molarMass(compound)`). Each student gets their own numbers (seeded by email + test code, so it's stable on reload and in grading/feedback). Works with `numeric`, `sigfigs`, `dimensional`, `multipart`.
- **Built-in chemistry functions** for answer formulas: `molarMass()`, `moles()`, unit conversion, ideal gas, dilution, pH.
- **Import:** paste questions as plain text (simple numbered format), CSV, or Google Forms export → draft test to review.
- **Templates:** starter tests per unit (atomic structure, bonding, stoichiometry, gases, solutions, acids/bases) built from the bank.
- **Bulk edit:** select questions → change points, required, section, tags at once.
- **Preview as student** with a fake email (to see their randomized numbers and accommodations).
- **Undo/redo** in the builder and an autosaved draft history (last 20 versions).

**Acceptance criteria**
- [ ] The same student sees the same numbers on every device and in grading, feedback and PDF.
- [ ] A teacher can change a variable range and regrade (V4-02) without breaking existing submissions.

---

## Backend changes summary (`apps-script/Code.gs` → 4.0.0)

- `VERSION = '4.0.0'`.
- New sheets: `Admins`, `Classes`, `Log`, `Errors` (optional), `Bank` (shared by all admins), `Accommodations`, `Settings` (comment bank, rubrics), `Live`, `Leaderboard`.
- New Submissions columns: 25 `Drawn Questions` (pools), 26 `Time Limit Applied` (accommodations), 27 `Late`, 28 `Seed` (algorithmic questions), 29 `Class`. Auto-appended by `getSheet_()`.
- New admin actions: `listBank`, `saveBankItem`, `deleteBankItem`, `getAccommodations`, `saveAccommodation`, `saveSettings`, `getSettings`, `regrade`, `extendWindow`, `getLive`, `clearLeaderboard`, `listAdmins`, `saveAdmin`, `listClasses`, `saveClass`, `deleteClass`, `getLog`, bulk grading actions.
- Admin auth: verified Google ID token checked against the `Admins` sheet (seeded from `ADMIN_EMAILS`); no password for listed admins; `ADMIN_KEY` accepted only during the upgrade.
- Optional `MailApp` release emails (new permission).
- New public actions (verified token): `progressPing`, `submitGameScore`, `getLeaderboard`.
- `getTest` / `submit`: enforce `opensAt` / `closesAt` (plus per-student extensions).
- `getStudentStatus`: also returns the student's accommodations and window extension.
- V4-00, V4-01, V4-05, V4-04 (except the leaderboard) and Insights / Grade by question / Comment bank (local) need **no** backend change.

## Running v4 across sessions

v4 is too big for one sitting. It is split into **sessions**, each sized for about one 5-hour Claude quota. Every session must leave the project working.

**Rules for every session**
1. Start: read this plan, `docs/old/archive/v4/v4-progress.md` and the last session's handoff notes. Pull `v4`.
2. Work on a branch `claude/v4-sNN-<topic>` cut from `v4`. Merge back into `v4` (PR) at the end. `main` only gets v4 when it's released.
3. Unfinished features hide behind `FEATURES` flags (V4-08) so `v4` always runs.
4. Before ending: `npm run test:all` and `npm run validate:tests` green; commit; push; update `v4-progress.md` (done, in progress, next step, any surprises). Stop early rather than leave things half-wired.
5. Contracts first: when a session adds backend actions, columns or test JSON fields, write them into `docs/ARCHITECTURE.md` ("V4 contracts") in the same session.
6. Large chunks can use the `plan-and-delegate` approach (subagents for independent question types, games or views), with the main session reviewing and running tests.

**Session map** (order matters; estimates, not promises)

| # | Session | Covers | Depends on |
|---|---|---|---|
| S00 | Fixes | V4-FIX: FIX-1 and FIX-2 (done, branch `claude/fix-grading-save-loop`), FIX-3 Label the diagram | — |
| S01 | Foundations | `v4` branch, `FEATURES` flags, progress file, code-health split of `runner.js` / `builder.js` | — |
| S02 | Brand system | V4-00: tokens, display font, SVG logos, naming rules, contrast tests, DESIGN.md | S01 |
| S03 | App shell + student views | V4-01: shared components, icon sprite, header, landing, mode select, status pages | S02 |
| S04 | Runner + results revamp | V4-01: runner layout, navigator rail / bottom sheet, results, feedback, PDF header | S03 |
| S05 | Admin revamp | V4-01: Classroom-style shell (sidebar, top bar, profile picture, in-test tabs), dashboard home + greetings, library, builder two-pane, grading split view + shortcuts | S03 |
| S06 | Admin accounts + backend 4.0 base | V4-07 admin sign-in, `Admins`, `Log`, version check, deploy notes | S01 |
| S07 | Teacher tools I (client only) | Insights, grade by question, comment bank, bulk tools, print test, duplicate/versions | S05 |
| S08 | Question types I | `multipart`, `naming`, `dropdown`, per-question extras | S01 |
| S09 | Question types II | `dimensional`, `nuclear`, `reaction`, `vsepr`, `datatable` | S08 |
| S10 | Question types III + algorithmic | `molarmass`, `imagechoice`, `particles`, `titration`, `estimate`; V4-09 variables + functions | S09 |
| S11 | Classes + bank + pools | V4-07 classes/rosters; question bank; pools; templates; import | S06 |
| S12 | Scheduling + accommodations | Open/close, late work, extensions, accommodations, regrade, release emails, announcements | S11 |
| S13 | Live + mastery | Live monitor, mastery report, student profiles | S12 |
| S14 | Games I | `gameOptions`, Mistake Review, Tower, Boss Battle, Unit Dash | S08 |
| S15 | Games II + leaderboard | Reaction Lab, Molecule Builder, Periodic Puzzle, Daily Element, XP/badges, assigned practice, leaderboard | S14, S06 |
| S16 | Student tools | Calculator, scratchpad, constants, read-aloud, highlighter, dashboard, flag-to-teacher | S04 |
| S17 | Platform | Backup/restore, version check polish, error reporting | S16 |
| S18 | Hardening | Accessibility + performance pass, motion polish, visual regression, bug list, every flag on | all |
| S19 | Release | Docs (guide, ARCHITECTURE, DEPLOYMENT "Upgrading to v4"), Apps Script 4.0.0 deploy, `v4` → `main`, step-by-step go-live instructions | S18 |

- Sessions without a dependency between them (e.g. S08 and S06, or S14 and S16) can run in parallel in separate sessions.
- If a session runs short, the leftovers go first in the next session's list in `v4-progress.md`; don't skip ahead.
- Re-plan after S05 and after S13: update this map with what was learned.

## Decisions

| # | Question | Decision |
|---|---|---|
| 1 | Name | **ChemistryWorks** = full name, **ChemWorks** = short name (logo, compact spots) |
| 2 | Surface style | Cool off-white / deep navy, to match the logo |
| 3 | Display font | A geometric face close to the wordmark, for headings |
| 4 | Question bank | Shared by all admins |
| 5 | Live features | Live monitor in v4. Leaderboard in v4 **only** as a game option (off by default). No live team game |
| 6 | Sketch answers | Skipped |

## Known limits (unchanged / out of scope)

- No installable app (PWA): ChemWorks is browser only.
- English only (no Spanish / translations in v4).
- Answer keys remain public (client-side grading).
- Best scores, XP and badges live on one device (leaderboard scores excepted, when that option is on).
- Apps Script quotas limit anything real-time; live features stay polling-based and optional.

## When done implementing

Let Dutch know everything that needs to be done by hand (e.g., update `Code.gs` in Apps Script and redeploy, add script properties, fill in the `Admins` sheet, approve new permissions), as a clear step-by-step list.

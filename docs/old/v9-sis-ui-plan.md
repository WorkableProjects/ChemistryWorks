# ChemSIS 9.0.0 — UI redesign plan

Companion to `docs/old/v9-sis-plan.md` (what ChemSIS does, data, grade rules, phases). This file is **how it looks, feels and
behaves**: every page, component, state, key, string and breakpoint, written so a Sonnet or Haiku subagent can build it
with no follow-up questions. Where the two plans disagree, §1 lists the change to make in `v9-sis-plan.md`.

No code is written by this plan. Nothing here changes `v9-sis-plan.md` until the owner approves §1.

Sources: the repo (`docs/old/DESIGN.md`, `docs/old/chem-scheduler-design-system.md`, `css/base.css`, `css/scheduler.css`,
`css/gradebook.css`, `css/print.css`, `js/ui.js`, `js/views/apps.js`) and the skills run for this plan: **impeccable
shape** (brief, mode, direction), **dtch-ui-ux-studio** (design-system-first, states, verify), **dtch-unslop** (direction
lines, slop audit, template check), **dtch-dutch-designer** (logo brief and gates), **dtch-plan-and-delegate** (§17),
**design:design-system / accessibility-review / ux-copy / design-handoff** (§6–§13). `dtch-ultimate-image-generator` and
`design-taste-frontend` were considered and not used (§15).

---

## 0. Summary

| | |
|---|---|
| Surface mode | **Operate** (impeccable): people finish a task. Scanability and consistency beat novelty |
| Look | The Chem Scheduler v2 system, unchanged in tokens: Plus Jakarta Sans, IBM Plex Mono, navy primary, teal marks, neutral ramp, 4 px grid, no gradients/glows/emoji/stripes |
| One rich moment per surface | Staff: the **gradebook grid**. Student: the **class grade card** with the grade scale |
| Signature | The **grade scale**: a thin ruler with ticks at 60 / 70 / 80 / 90 / 100 and a marker at the exact percent, like a reading on a burette. Used on every grade card, Details header, profile row and the what-if comparison |
| New code | `css/sis.css` (screen), print rules for `sis-report` in `css/print.css`, tokens in `css/base.css`, `js/views/sis/**`, `assets/brand/sis/**`, a ChemSIS section in `/styleguide` |
| Cost | No new fonts, libraries or build step (the repo is vanilla ES modules; the React/shadcn/Storybook stack in `dtch-ui-ux-studio` does not apply) |

### Three findings that change the build

1. **Existing letter chips fail contrast in light mode.** `.grade--b`, `--c`, `--d` in `css/base.css` draw the base
   ink on its own soft fill at **4.29 : 1, 4.46 : 1, 4.16 : 1** (computed, WCAG 2.1). The chips are 14 px / 600, so the
   4.5 : 1 rule applies. No unit test covers grade tokens today (`contrast-tokens.test.mjs` has no `grade` pair). A, F
   and every dark-theme pair pass. Fix in Phase 0 with new `--grade-*-ink` tokens (§5.2). This also repairs every
   teacher view that already uses `.grade`, so it goes in the 9.0.0 changelog under Fixed.
2. **The plus/minus chip system already exists.** `.grade--a-plus … -minus` in `base.css` encode `+` as a solid fill and
   `−` as an outline ring, F as solid. That is cleaner than the "lighter / darker shade" idea in `v9-sis-plan.md` §8, and
   it already satisfies "never color alone". ChemSIS reuses it. §1 drops the plus/minus token table.
3. **The plan's rail lists "Students" but no page spec exists for it.** §8.7 specifies it. Also, today's gradebook
   (`css/gradebook.css`, prefix `gb-`) belongs to ChemWorks admin and stays untouched; ChemSIS uses `sis-`.

---

## 1. Edits to make in `docs/old/v9-sis-plan.md` once approved

| Where | Change |
|---|---|
| Intro table (phases) | Add row note: "UI per `docs/old/v9-sis-ui-plan.md`; each phase's UI section is its acceptance list" |
| §8 Grade colors | Replace the plus/minus token table and the "chip fill carries the difference" paragraph with: reuse `.grade--*-plus/-minus` as is; add `--grade-{a,b,c,d,f}-ink` (light B/C/D darkened, dark = existing) and `--sis-tint-*`; extend `contrast-tokens.test.mjs` (UI plan §5.2) |
| §8 New components | Add `sis-scale`, `sis-shell`, `sis-cmdbar`, `sis-filterbar`, `sis-bulkbar`, `sis-cellstate`, `sis-banner`, `sis-whatif`, `sis-weightbar` rows (UI plan §7) |
| §7 Staff pages | Add **Students** page row (UI plan §8.7). Add Home "Semester has not started" and "Semester has ended" states |
| Phase 0 | Add: UI tokens, contrast fix, icons, `/styleguide` ChemSIS section, logo files, copy constants file `js/views/sis/copy.js` |
| Phase 4 | Add: shell spec, command bar, student shell with tabs, empty/loading/error states for every page |
| Phase 5/6/7/8/9/10 | Add the "Done when" UI checks in §16 |
| §10 Risks | Add: grid keyboard model is the riskiest UI piece (Opus writes it, §9); light-mode grade ink change touches old screens |
| Version | `SITE_VERSION` is **8.1.0** in `js/version.js` today; the plan says "stays 8.0.0". Use 8.1.0 as the baseline |

---

## 2. Brief (impeccable `shape`)

**Product.** ChemSIS is a tutoring-only gradebook for Mrs. Ponce and the peer tutors (staff) and for students reading
their own record. Percent and letter look like Aeries on purpose; nothing is official.

**Users and scenes.**

| Who | Scene | Device | Frequency | What they must get in under 10 seconds |
|---|---|---|---|---|
| Mrs. Ponce | Planning period, entering a stack of paper scores, then checking who is slipping | Chromebook / desktop, 1366 px | Daily | Class averages, who needs attention, enter 36 scores without touching the mouse |
| Peer tutor (admin) | Lunch tutoring, phone or Chromebook, checking one student's missing work before a session | Phone 360–412 px, Chromebook | Several times a week | One student's overall, what's missing, what turning it in is worth |
| Student | Between classes on a phone, or at home on a laptop, after a score is released | Phone first | Daily, in spikes after releases | My grade per class, what's missing, my next tutoring session |
| Student, stressed | "What do I need on the final?" | Phone | Weekly | What-if: try scores, see the letter, nothing saved |

**Jobs, in order.** (1) See my/their grade honestly. (2) See what is missing and what it costs. (3) Enter or fix a score.
(4) Print something for a conference. Everything else is secondary.

**Anti-references.** Aeries (too many clicks, "Grading Complete TRUE/FALSE", stale "Last updated"); a generic
SaaS dashboard (stat-card rows, gradient headers, sparkline noise); a spreadsheet with no meaning (all cells the same).

**Mode rules applied (Operate).** Familiar patterns win (table, sticky headers, spreadsheet keys). Ambition shows as
precision: alignment, one rich moment, plain words. No hero imagery. No decorative motion.

**Direction (unslop's five lines).**

- **Product:** a gradebook for chemistry tutoring that tells students the truth and tells staff what needs doing.
- **Character:** calm, exact, a little warm (inherited from Chem Scheduler, verified against this product).
- **World:** the lab bench and its burette: graduation marks, a meniscus reading.
- **Moments:** the staff grid (tinted by grade band, status as icon + text) and the student grade card (letter + scale).
- **Signature:** the grade scale ruler (`sis-scale`). Only grades use it.

**Template check.** Swap "ChemSIS" for "SchoolOS": would the screen still fit? The grade scale with letter cutoffs,
the truncated-percent rule, "Needs category" chips and the tutoring attendance strip are specific. Pass.

---

## 3. Slop audit of what the plan could drift into

Checked against `dtch-unslop` signs, with the ChemSIS-specific guard:

| Tell | Risk in ChemSIS | Guard |
|---|---|---|
| Rainbow of pastel chips | 5 letter tints + category chips + status chips in one row | Category chips are neutral (hairline, no tint). Status chips neutral with a 6 px dot. Tint exists **only** on score cells and the letter chip |
| Stat-card row on Home | Four KPI tiles | Home is a **table** (Class Summary), plus one banner and one attention strip. No KPI tiles |
| Sparklines everywhere | Trend in every row | Trend only on the staff profile (`sis-spark`), as the plan says |
| Colored side stripe | Needs-category rows, overrides, errors | None. Use an icon + text chip. The existing `.gb-cell.is-edited` inset stripe is not reused |
| Green/red text for deltas | "+1.8" in green | Deltas are `--text` with an arrow icon and text "up 1.8 points" |
| Greeting headlines | "Welcome back" | Page titles name context: "Chemistry, period 3 · Q2" |
| Uppercase tracked labels | Table headers | Sentence case, 12 px 500, `--text-muted` |
| Emoji / sparkle badges | "New ✨", flask emoji | Lucide-style `icon()` only |
| Tilted/glowing grade ring | Big circular score ring | No ring (the app's score ring belongs to ChemWorks). Letter chip + percent + ruler |
| Hover lift on every card | `hover:scale` | Only clickable cards lift 1 px (existing `.cs-app`) |
| Same-size equal card grid | Dashboard cards | Dashboard cards are equal by content (one per class) but the Next-session strip is a different shape and sits above |

---

## 4. Tokens

All colors are tokens; no hex outside `base.css` and `print.css` (`no-raw-colors.test.mjs`). ChemSIS lives under a
`.sis` root that also carries `.cs` so the existing `--cs-*` aliases resolve (same pattern as Chem Scheduler).

### 4.1 Inherited (do not redefine)

`--bg`, `--bg-elev`, `--bg-sunken`, `--border`, `--border-strong`, `--border-control`, `--text`, `--text-muted`,
`--text-faint`, `--primary*`, `--success*`, `--danger*`, `--warning*`, `--grade-{a..f}` / `-soft`, `--grade-on`,
`--grade-f-solid`, `--space-1..8` (4, 8, 12, 16, 24, 32, 48, 64), `--fs-xs..4xl` (12, 14, 16, 18, 20, 24, 30, 36),
`--fw-regular/medium/strong` (400/500/600), `--radius-xs` 6, `--radius-control` 10, `--radius-card`, `--radius-panel`,
`--shadow-1..3`, `--dur-fast/base/slow`, `--ease-emphasized`, `--icon-stroke`, `--touch` 44, `--hover-tint`,
`--selected-bg`, `--grid-line`, `--grid-line-soft`, `--seg-track`, `--seg-active`, `--overlay`, `--font-mono`,
`--cs-font-body` (Plus Jakarta Sans). Weights above 600 are not used in ChemSIS.

### 4.2 New tokens (added to `css/base.css`, one `/* ChemSIS */` block, light and dark)

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--grade-a-ink` | `var(--grade-a)` (`#1D4ED8`) | `var(--grade-a)` | Letter text on `-soft` (5.39 : 1) |
| `--grade-b-ink` | `#137638` | `var(--grade-b)` | 4.89 : 1 on `-soft`, 4.98 on `--bg-sunken` |
| `--grade-c-ink` | `#7F6200` | `var(--grade-c)` | 5.06 : 1 on `-soft`, 5.01 on sunken |
| `--grade-d-ink` | `#A94A09` | `var(--grade-d)` | 4.75 : 1 on `-soft`, 4.98 on sunken |
| `--grade-f-ink` | `var(--grade-f)` (`#8A0303`) | `var(--grade-f)` | 7.58 : 1 on `-soft` |
| `--sis-tint-a … -f` | `var(--grade-*-soft)` | same | Score-cell backgrounds (five bands, not 13) |
| `--sis-scale-track` | `var(--bg-sunken)` | same | Scale ruler track |
| `--sis-scale-tick` | `var(--border-strong)` | same | Cutoff ticks |
| `--sis-marker` | `var(--text)` | same | Marker on the ruler |
| `--sis-whatif` | `var(--primary-soft)` | same | What-if band and chips |
| `--sis-row-h` | `40px` | | Grid and table row (comfortable). `32px` in compact density, `48px` under `pointer: coarse` |
| `--sis-head-h` | `72px` | | Grid column header |
| `--sis-name-w` | `224px` | | Sticky name column |
| `--sis-overall-w` | `112px` | | Sticky Overall column |
| `--sis-col-w` | `104px` | | Item column (min 96, max 160 by title) |
| `--sis-insp-w` | `360px` | | Score inspector |
| `--sis-rail-w` | `88px` | | Icon rail (same as `--rail-w`) |
| `--sis-z-corner / -head / -col / -insp / -rail / -scrim` | 4 / 3 / 2 / 30 / 40 / 35 | | Sticky layering |

Letter chip rule: text `var(--grade-X-ink)` on `var(--grade-X-soft)`; `+` = fill `var(--grade-X)` with `--grade-on`
text (existing); `−` = transparent with a 1.5 px inset ring in `currentColor` (existing); F = `--grade-f-solid` with
`--grade-f-on`. After the ink change, `-minus` rings draw on `--grade-X-ink`, which clears 3 : 1 on `--bg` and
`--bg-sunken` in both themes.

**Percent never takes a grade color.** `--text` only.

### 4.3 Type scale in ChemSIS

| Role | Size / weight | Face | Examples |
|---|---|---|---|
| Page title | 24 / 600 | Jakarta | "Gradebook" |
| Section title | 18 / 600 | Jakarta | "Totals" |
| Group heading in Totals | 20 / 600 | Jakarta | "Assessments (55%)" (largest text in the table, per plan) |
| Body | 14 / 400 | Jakarta | Table text, comments |
| Label, button | 14 / 500 | Jakarta | |
| Meta | 12 / 400 | Jakarta | `--text-muted` |
| Big grade (student card) | 30 letter chip, 24 percent | Jakarta 600 / Plex Mono 500 | |
| Numbers | 14 / 500, `tabular-nums` | Plex Mono | Scores, %, points, dates, counts |

Percent display: always `Math.floor(p*100)/100` with two decimals and a `%` sign; points: up to two decimals, trailing
zero trimmed to `.5`/`.25` only when the input had them (`18`, `18.5`, `18.25`). Dates `.cs-time` style (teal tick)
only for **times and tutoring sessions**; assignment due dates are plain Plex Mono `10/14` (no tick, to keep the
signature rare).

### 4.4 Density

Default row 40 px. A **Density** toggle (Comfortable 48 / Standard 40 / Compact 32) lives in the grid's view menu, saved
in `localStorage` (`cw:sis:density`). Phones and `pointer: coarse` always use 48.

---

## 5. Color and contrast

### 5.1 Meaning map

| Color | Means | Never |
|---|---|---|
| Navy / `--primary` | The primary action, selection, focus | Decoration |
| Teal | Open/selected tick, `.cs-time` tick, scale marker highlight (not text) | Text on light surfaces |
| `--text-muted` | Meta, units, "of 20" | Primary numbers |
| Grade tint + letter ink | **Letter band** of a score or an average | Status |
| `--danger-ink` + alert icon | Missing, errors | Low grades (a low grade is F-tinted, not "danger") |
| `--warning-ink` | Needs category, nothing else | |
| `--sis-whatif` | Practice / hypothetical | Real data |
| Neutral | Everything else | |

Missing and F share a red family, so **Missing always carries the word "Missing" and an icon**, and an F score never
does. A missing cell shows "Missing" over the F tint with `--danger-ink` text; that pair is computed in §5.3.

### 5.2 Contrast table (computed, WCAG 2.1; Phase 0 turns each row into an assertion)

| Pair | Light | Dark |
|---|---|---|
| `--text` on each `-soft` (cell text) | 13.29 / 14.14 / 14.54 / 13.71 / 12.49 (A–F) | 12.66 / 12.17 / 11.97 / 12.61 / 13.95 |
| `--text-muted` on each `-soft` (units, "of 20") | 6.92 / 7.36 / 7.57 / 7.14 / 6.51 | 8.10 / 7.79 / 7.66 / 8.07 / 8.93 |
| `--grade-X-ink` on `-soft` (chip) | A 5.39, **B 4.89, C 5.06, D 4.75**, F 7.58 | A 7.17, B 8.41, C 9.55, D 7.75, F 6.50 |
| `--grade-X-ink` on `--bg-elev` | ≥ 5.4 | ≥ 6.36 |
| `--grade-X-ink` on `--bg-sunken` | B 4.98, C 5.01, D 4.98 (A 5.84, F 8.73) | ≥ 7.55 |
| `--grade-on` on `--grade-X` (plus chip) | A 6.70, B 5.02, C 5.07, D 5.01 | A 8.87, B 10.82, C 12.50, D 9.63 |
| `--grade-f-on` on `--grade-f-solid` | 10.02 | 6.95 |
| `--danger-ink` on `--danger-soft` | 7.50 | 8.14 |
| `--text-faint` on `--bg-elev` / `--bg-sunken` | 6.02 / 5.25 | 6.13 / 7.28 |

Values for the new light inks were solved against `-soft` with 5 % headroom. The old values (B 4.29, C 4.46, D 4.16
on soft) are the failing baseline. Phase 0 must still run `v2-contrast`-style assertions and add the **missing-cell**
pair (`--danger-ink` on `--grade-f-soft`), the **tint + hover** pair (cell hover mixes 8 % `--primary`; recompute),
and the **what-if** pair (`--primary-ink` on `--sis-whatif`) for all seven accents.

### 5.3 Non-text contrast

Focus ring `outline: 2px solid var(--primary)` (offset 2) on cards/controls; inside the grid `outline-offset: -2px`.
Scale ticks are decoration (the number carries the value). Control edges `--border-control` (3 : 1).

---

## 6. Layout system

### 6.1 Breakpoints (all existing in `scheduler.css`; reuse, add none)

| Width | Staff shell | Student shell |
|---|---|---|
| ≥ 1280 | Rail 88 · content · inspector 360 inline | Content centered by `--student-w` / `--student-max` / `--student-gutter` |
| 901–1279 | Rail 88 · content; inspector overlays from the right (`position: fixed`, `--shadow-3`) | Same |
| 721–900 | Rail becomes a 240 px slide-over (menu button), content full width | Tabs scroll horizontally |
| ≤ 720 | Grid → card list; tables stack into cards; dialogs become bottom sheets (`.modal--drawer`) | Single column; sticky page tabs |
| ≤ 480 | Header shows mark only; the class picker and grading-period indicator collapse into one "Class and grading period" sheet | Same |

Pages sit on `--bg`; cards on `--bg-elev` with `1px --border` and `--shadow-1` (light) / hairline only (dark). 4 px grid
everywhere; page gutter 24 (≥ 721), 16 (≤ 720). Content max width: Home 1280; Assignments, Tutoring, Reports, Setup
1080; Gradebook fills the viewport; Student pages `--student-*`.

### 6.2 Staff shell anatomy (`sis-shell`)

```
┌──────────────────────────────────────────────────────────────────────────┐ 60
│ [menu≤900] ChemSIS mark+wordmark │ class ▾  Q1 Q2 Q3 Q4 Year │ search ⌘K │ bell · Settings │
├──────┬───────────────────────────────────────────────────┬───────────────┤
│ rail │ page header: title · meta · page actions          │ inspector 360 │
│  88  │ ─────────────────────────────────────────────────  │ (sticky,      │
│      │ filter bar (page specific)                        │  page-owned)  │
│      │ content                                           │               │
└──────┴───────────────────────────────────────────────────┴───────────────┘
```

- **Top bar** reuses `appHeader()` (navy, 60 px) with the ChemSIS lockup, then the **command bar**:
  - Class picker: native `<select class="cs-select">`, 240 px, label "Class", options "Chemistry · Period 3" (class
    name from `Classes`, period beside it). "All classes" exists only on Home, Students and Reports.
  - Grading-period indicator (read-only, not a control; replaces the quarter picker): `.sis-term`, a `role="group"` with
    an `aria-label` such as "Grading period: Semester 1, August 6 to December 18, current". Text "Semester 1 · Aug 6 – Dec 18"
    plus a status: "Current" (with " · N days left" only when 14 or fewer), "Ended Dec 18" or "Starts Jan 11". One sheet is
    one semester (plan §1), so nothing to pick; the same indicator sits in the student header.
  - Search: opens the existing palette pattern (`css/palette.css`) with students and pages. `Ctrl+K` / `⌘K`.
  - Right: existing bell (notifications), Settings popover. A "Back to apps" ghost button on ≥ 900.
  - The class lives in the URL (`?admin=true&app=sis&page=gradebook&class=…`) so reload and share work. An old `quarter=` is ignored.
- **Rail** (`.sis-rail`, built like `.csa-rail`): Home, Gradebook, Assignments, Tutoring, Students, Reports, Setup. Icon
  20 px, label 11 px, active = teal-soft icon tile + accent-ink label (existing look). Badges: Assignments shows the
  **Needs category** count; Gradebook none. Order is by frequency. Setup sits last, after a spacer.
- **Page header**: `h1` 24/600, meta line (e.g. "36 students · 14 assignments · updated 2 min ago"), page actions
  right-aligned (max one primary).
- **Inspector**: only Gradebook and Assignments use it. Opening animates 4 px + opacity over `--dur-base`; Esc closes
  and returns focus to the cell that opened it.

### 6.3 Student shell (`sis-student`)

No rail. `appHeader()` plus a `cs-tabs` row: **Dashboard · Gradebook · Tutoring · Profile**. The class and grading-period indicator
pickers sit in the page header of Gradebook only. Navigation is a route inside `sisstudent`, never a new document.

### 6.4 Page frame states (every page implements all five)

| State | Look |
|---|---|
| Loading | Skeleton blocks (`.skel`, existing shimmer) in the page's real shape; the flask loader only on first app open. No spinner-only screens. Under 150 ms show nothing |
| Empty | `.cs-empty`: one line what, one line why, one action (copy in §11) |
| Error | `.notice--error` with icon, plain cause, **Try again** button; stale data stays visible under it with a "Showing data from 3:40 PM" line |
| Offline / slow | `.notice--warning` "You're offline. Changes will save when you're back." Edits queue (§9.8) |
| Not allowed | A student who opens a staff URL lands on their Dashboard with a toast "That page is for staff". Never a blank screen |

Every page ends with the footer: "ChemSIS tutoring view: not an official grade. Your Aeries grade is the one that counts."
(12 px, `--text-muted`, in the page, not floating).

---

## 7. Component catalog

Naming: `sis-` prefix, BEM-ish (`sis-grid__cell`), tokens only, one stylesheet `css/sis.css` loaded via the view's
`styles = ['scheduler', 'sis']` export (like `apps.js`). Existing `.cs-btn`, `.cs-card`, `.cs-tag`, `.cs-tabs`,
`.cs-table`, `.cs-empty`, `.cs-dialog`, `.cs-banner`, `.cs-input/.cs-select`, `.seg`, `.toggle-pill`, `.skel`, `.tip`,
`.tnum`, `.grade` are reused unchanged. Each new component below lists anatomy, states, ARIA, and tokens.

### 7.1 `sis-grade` (letter chip + percent)

- Anatomy: `<span class="sis-grade">` = chip (`.grade .grade--b-plus`, `data-grade="B+"`) then percent in Plex Mono
  (`--text`). Sizes: `--sm` (chip 24 px, percent 14), default (chip 28, percent 16), `--lg` (chip 40 px / 30 text, percent 24).
- Empty (no counted items): "—" and the label "No grades yet". Never "0.00%" or "F".
- ARIA: one text node for assistive tech: `aria-label="B plus, 88.41 percent"` on the wrapper; the visible chip is
  `aria-hidden`. Screen readers must never read "B dash".
- Truncation: percent shown via the Phase 1 formatter only (no `toFixed`, no rounding anywhere in UI code; a unit test
  greps for `toFixed(` in `js/views/sis/**`).

### 7.2 `sis-scale` (signature)

- Anatomy: a 12 px-tall track (`--sis-scale-track`, radius 6) spanning 50 %–100 % (anything below 50 clamps to the left
  end and the marker gets a "below 50" note). Ticks at 60, 70, 80, 90, 100 (`--sis-scale-tick`, 2 px × 12 px); tick labels
  12 px Plex Mono `--text-muted` under the track at 60/70/80/90 only. Letter-band segments are **not** colored: the
  ruler is neutral. The marker is a 2 px × 20 px bar in `--sis-marker` with a 6 px teal cap (decoration). The exact
  percent sits to the marker's side in Plex Mono (flips to the left of the marker past 92 % so it never clips).
- What-if: a second, hollow marker (`--sis-whatif` fill, `--primary-ink` 2 px outline) with a tick-to-tick bridge in
  `--sis-whatif`; the number row reads "Now 88.41% → What if 91.20%".
- Sizes: `--lg` (student card, 560 px max), default (Details header), `--sm` (staff table row, 96 px wide, no labels).
- ARIA: `role="img"` with `aria-label="88.41 percent. B plus is 87 to under 90. 1.59 points below an A minus"`. Computed by
  the engine, not the view.
- No animation on load. Marker moves with a 200 ms `transform` transition only when the value changes in what-if.
- Reduced motion: no transition.
- Not used for anything but grades.

### 7.3 `sis-grid` (staff gradebook grid) — see §9 for the behavior spec

Anatomy: scroll container (`overflow: auto`, `max-height: calc(100vh - top - header - filterbar - 16px)`, its own focus
target for horizontal scroll) → `<table role="grid">`.

- **Sticky:** header row (`--sis-z-head` 3), name column (`--sis-z-col` 2, `left: 0`), Overall column (`left:
  var(--sis-name-w)`), corner cell (4). The two frozen columns have a `--shadow-1`-free hairline right edge
  (`1px --border-strong`) that darkens to a 4 px soft shadow only when horizontally scrolled (`data-scrolled`), light
  theme only; dark uses the hairline.
- **Header cell** (height 72): line 1 item title (14/600, 2 lines max with ellipsis, `title` attr = full); line 2 meta
  `10/14 · 30 pts` (Plex Mono 12, `--text-muted`); line 3 chips: category chip (neutral, text "Quizzes") or **Needs
  category** (`--warning` dot, warning-ink text); source glyph (`icon('link')` for ChemWorks, `icon('pen')` for manual)
  with a visually hidden "From ChemWorks" / "Added by hand"; "Not released" chip (`eye-off`) where it applies. Header is
  a button that opens the item in the inspector (item mode).
- **Name cell** (224): photo 24 px circle (initials fallback via `elementTile`) · name 14/500 (ellipsis) · optional
  accommodation indicator `icon('info')` with tooltip "Has accommodations" (staff only).
- **Overall cell** (112): `sis-grade` size sm (letter + percent). Student with no counted items shows "—".
- **Class average row** is a **footer** `<tfoot>` sticky bottom (not a header): "Class average" per item in
  Plex Mono (percent, truncated), Overall average in the frozen cell. Letter-colored letter only.
- **Item cell** states are in §7.4.
- **Zebra:** none. Row hover = `--hover-tint` across the row; focused row's name cell gets `--selected-bg`.
- **Column resize:** none (fixed `--sis-col-w`); **column order** = due date ascending, then title. A **Sort** menu
  (Name, Overall, Missing count, Due date of an item) sorts rows; sort state shown by `aria-sort` and an icon in the
  header corner. Sorting by an item column puts missing first, then lowest.
- **Row/column counts** in `aria-rowcount` / `aria-colcount` (+ frozen columns).
- Empty grid (class with no items): `.cs-empty` "No assignments in Semester 1 yet" with **Add assignment** (opens manual item dialog).

### 7.4 `sis-cell` / `sis-score` states (Operate: tint carries band, text carries status)

Cell box 104 × row-h, padding 0 8 px, content right-aligned. Score = Plex Mono 14/500; status label 12/500. Tint = the
cell's **letter family** (A–F) `--sis-tint-*` **only when the item counts for that student** (released, scored,
categorized). The grid legend (below the grid, `.cs-meta`) lists the five tints with letter ranges ("A 93–100 …") and
the status icons.

| State | Cell content | Background | Border | Text | Notes |
|---|---|---|---|---|---|
| Scored, counts | `18` (+ `/20` muted when density ≥ standard and "Show max" on) | band tint | none | `--text` | Hover/focus reveals % in tooltip |
| Scored, extra credit | `22` + `+2` badge text "Extra credit" in tooltip | A tint | none | `--text` | Percent > 100 renders A tint (matches A+ rule) |
| Missing (past due, blank) | `Missing` with `icon('alert', 12)` | `--grade-f-soft` | none | `--danger-ink` | Shows a muted `0` only in the inspector. Counts as 0 |
| Not turned in (before due) | `—` plus visually hidden "Not turned in" | none | none | `--text-faint` | Does not count |
| Excused | `Excused` with `icon('minus-circle', 12)` | none | 1.5 px dashed `--border-strong`, full perimeter | `--text-muted` | Not counted. (No left stripe) |
| Not released (staff only) | score + `icon('eye-off', 12)` | none | 1.5 px dashed `--border-strong` | `--text-muted` | Does not count. Staff sees the real score |
| Needs category (whole column) | score | none | none | `--text` | Column header shows the chip; cells are untinted and tooltip says "Not counted until it has a category" |
| Override | score + `icon('pen', 12)` top-right | band tint | none | `--text` | Tooltip "Changed by hand. ChemWorks score was 17." |
| Linked (from ChemWorks), pending grade | `Not graded yet` | none | none | `--text-muted` | Staff: "Needs grading" link in inspector |
| Editing | `<input>` replaces content | `--bg-elev` | 2 px `--primary` + `--shadow-2` | `--text` | Select-all on enter edit |
| Focused (not editing) | | unchanged | `outline: 2px solid var(--primary)`, offset −2 | | Never removed; `forced-colors` safe |
| Selected range | | `--selected-bg` over tint | 1 px `--primary-line` outer edge | | Fill-down, copy-paste |
| Saving | `icon('clock', 12)` replaces the override icon | unchanged | | | `aria-busy` on cell |
| Save failed | `icon('alert', 12)` + `Not saved` | `--danger-soft` | 1.5 px `--danger-line` | `--danger-ink` | Retries on Enter; inspector shows reason |
| Read-only (semester ended or student view) | | | | | No input; no pen icon |

Status words never rely on color alone (they are text). Icons 12 px, `--icon-stroke`, same color as adjacent text.

### 7.5 `sis-inspector`

Right panel, `--sis-insp-w`. Two modes:

- **Score mode** (cell focused + `Enter` on a cell with Shift, or click an info button; or `Space`): header = student
  name, item title, close button. Body sections, each a `<section>` with `h3` 14/600:
  1. **Score**: number input + "of 30" + percent (read-only), code select (Scored / Missing / Excused / Not turned in),
     comment textarea (max 500, counter shown at 450+).
  2. **Source**: "From ChemWorks · released 10/16 3:42 PM" or "Added by hand"; for linked scores a read-only
     "ChemWorks score: 17 / 20" row; **Revert to ChemWorks score** (secondary button, appears only with an override;
     confirm in §11).
  3. **Counts toward grade?**: Yes/No with the reason (Needs category, Not released, Excused, Not yet due) and, when
     Yes, "Moves Quizzes from 91.00% to 91.40%" (live, from the engine).
  4. **History**: last 5 `SisAudit` rows for this cell: time (`.cs-time`), who (short name), "17 → 18", reason. "See all"
     expands. Empty: "No changes yet".
- **Item mode** (header clicked): title, category select (staff), points, due date, released switch (manual items),
  **Open scoring view** link, source line, class average, missing count, histogram (§7.11).
- **Phones:** opens as a bottom sheet (`.modal--drawer`), 85 vh max; Save/Close are in a sticky footer.

### 7.6 `sis-filterbar`

One row under the page header; wraps on ≤ 900. Left: search ("Search students"), then pills: **Needs attention** toggle,
**Missing only** toggle, **Category** multi-select, **Show** (Points / Percent / Both), **Density**, **Sort**. Right:
count ("36 of 36 students"). When any filter is active a **Filtered** chip (`icon('filter')` + count) appears with
**Clear all**; the grid also shows "Filtered: 4 of 36 students" in `aria-live="polite"` so the change is announced.

### 7.7 `sis-bulkbar`

Sticky bar at the bottom of a table when rows are selected: "3 selected" · **Set category ▾** · **Clear**. Slides up 4 px.
Focus stays on the checkbox that triggered it. `Esc` clears selection.

### 7.8 `sis-banner`

`.cs-banner` with a neutral 40 px icon tile (`--bg-sunken`, icon `--text`), title 14/600, one line body, one action.
Variants by icon only: `tag` (Needs category), `alert` (Missing work), `calendar` (Semester not started or ended). Dismissible
only for informational banners; **Needs category** is never dismissible while count > 0.

### 7.9 `sis-weightbar` (Gradebook setup)

- A horizontal bar 16 px tall, radius 8, split into one segment per category in order, widths = weight. Segment fills are
  **five steps of the navy ramp** (`color-mix(in srgb, var(--primary) N%, var(--bg-elev))` with N = 100/78/56/38/22),
  separated by 2 px `--bg-elev` gaps, so one color family and no rainbow. Each segment is labeled beneath (name + "35 %")
  in a legend row, not inside the bar.
- Scale under the bar: ticks at 0, 25, 50, 75, 100 in `--sis-scale-tick` with Plex Mono labels. (It rhymes with
  `sis-scale`, which is the point.)
- Total readout, right of the section title: `100.00% of 100%` with `icon('check')` and `--success-ink` when exact;
  `95.00% · 5.00% left to give` with `icon('alert')` and `--warning-ink` when under; `105.00% · 5.00% over` with
  `icon('alert')` and `--danger-ink` when over. Over: the bar adds a hatched-free "over" segment drawn as a 2 px
  `--danger` underline and the legend shows the overflow. Save stays disabled and a line under the Save button says why.
- Weight inputs: `cs-input` numeric, step 0.5, min 0, max 100, 2 decimals, Plex Mono, width 96; typing updates the bar
  live (no animation, instant).
- ARIA: bar is `role="img"` with a text alternative listing weights; the total is an `aria-live="polite"` `output`.

### 7.10 `sis-totals` (Totals table; plan §7 defines the rows)

- Markup: `<table>` with one `<thead>`, then for each group a `<tbody>` whose first `<tr>` is a `<th scope="rowgroup"
  colspan="6">` heading ("Assessments (55%)", `--font-display` 20/600, `--text`), then category rows (`<th
  scope="row">` indented `--space-4`), then the ungrouped category (Notebook/Engagement/Practice) as its own `<tbody>`
  with its name styled as a group-level heading but still a `th scope="row"`; finally `<tfoot>` Total.
- Columns: Category, Perc of grade, Points, Max, Perc, Grade. Numbers Plex Mono tabular right-aligned. Perc truncated.
  Grade = `sis-grade` chip only (no percent repeat). Total row has a 2 px top rule `--border-strong`, Perc bold 600.
- A category with nothing counted: "—" in Points, Max, Perc, Grade and a "Not counted" note (`--text-muted`) in the
  Category cell under the name; its weight cell is struck from the re-weighted sum and the footnote below the table says
  "Weights in use: 85.00% of 100%" so re-weighting is never hidden.
- Phones: each group becomes a card with the group heading as card title and categories as rows (label left, value right);
  Total card pinned last.
- Print: same structure, no tints, letter as text.

### 7.11 Other components

| Component | Spec |
|---|---|
| `sis-spark` | 120 × 32 SVG polyline of the running overall; 1.5 px `--text`; last point a 4 px dot; `role="img"` with `aria-label="Overall went from 84.10% to 88.41% over 12 graded items"`. Hidden under 10 items with "Needs 10 graded items" meta |
| `sis-strip` | Last 5 tutoring sessions: five 56 × 56 tiles, oldest left. Each tile: date (Plex Mono 12), status icon + text ("Present", "Late", "No-show", "Cancelled"). Tile = neutral `--bg-sunken`; no tint; empty slot is a dashed outline with "—". Ordered list semantics |
| `sis-histogram` | Item score distribution: five bars A–F (neutral `--text` fill 60 %, A–F letters beneath, counts above in Plex Mono). Bars start at zero, not animated |
| `sis-chip--category` | `.cs-tag` neutral; category name; **Needs category** variant `--warning` dot |
| `sis-source` | 16 px glyph + hidden text; `link` = ChemWorks, `pen` = by hand |
| `sis-whatif` | See §10.2 |
| `sis-kbd` | Keycap for shortcuts in menus: `kbd` 12 px Plex Mono, `--bg-sunken`, 1 px `--border`, radius 6 |
| `sis-save-status` | Page-header text: "Saved" (check) · "Saving…" (clock) · "3 changes waiting" (warning) · "Couldn't save 2 scores" (danger) with **Retry**. `aria-live="polite"` / `assertive` for failures |
| Toast | Existing `.cs-toast`: "Saved 3 scores" with **Undo** (5 s). Never the only copy of an error |

---

## 8. Page specs

Each: purpose, layout (desktop → phone), content, interactions, states, copy keys, acceptance. Heights are rows of
4 px grid; widths in px. "Copy key" refers to §11.

### 8.1 Staff Home

- **Purpose:** class summary and what needs me.
- **Layout (≥ 1280):** page header ("Home" · "Q2 · Oct 13 – Dec 18"). Row 1: Needs-category banner (if count > 0).
  Row 2: **Needs attention** strip (section title + up to 4 items as full-width clickable rows in a `cs-card`; "See all
  N" opens a dialog). Row 3: **Class Summary** `cs-table`.
- **Class Summary columns:** Period · Class · Students · Class average (`sis-grade` sm + `sis-scale --sm` 96 px) ·
  Missing (count; danger-ink with alert icon when > 0, else "None") · Tutoring this week (count of sessions with a booked
  student of this class, Plex Mono) · **Open gradebook** (ghost button, `icon('right')`). Row height 52. Whole row is a
  link target via the button; the class name is also a link.
- **Needs attention items (plain sentences):** "Jordan P. has 3 missing assignments in Chemistry (3)", "Priya K.
  dropped from B+ to B- this week", "Sam T. is below the tutoring threshold (3 low scores)", "Luca M. had 2 no-shows this
  semester". Each row: student photo 24, sentence, class meta, `icon('right')`. Rule order and caps per plan §7; max 4
  shown, sorted by severity then name. Never show other students' scores on the student side (this is staff only).
- **≤ 720:** Class Summary becomes cards (class, period, average with scale, missing, "Open gradebook"). Attention
  strip first, then cards.
- **States:** no classes ("No classes yet", action **Open ChemWorks** to add classes); data loading (skeleton rows ×3);
  semester not started (banner "Semester 2 starts Jan 11. Nothing is due yet." and the table shows "—"); semester ended (banner "Semester 1 has ended. Start a new sheet for Semester 2 (same setup).", no button);
  zero attention items: the strip is replaced by a one-line "Nothing needs attention" with a check icon.
- **Acceptance:** no "Refresh now" button; the page refetches on focus and every 60 s while visible; Home e2e checks
  banner count equals Assignments badge.

### 8.2 Gradebook (read and edit)

- **Layout:** page header ("Chemistry · Period 3", meta "36 students · 14 assignments · updated 2 min ago"; actions:
  Add assignment (primary, `cs-btn--primary`), **Export CSV**, view menu). Filter bar. Grid fills remaining height (no
  page scroll behind it). Legend under the grid. Inspector right.
- **Sticky scroll model:** the grid scrolls inside its box; `scroll-padding-left: calc(var(--sis-name-w) +
  var(--sis-overall-w))` and `scroll-padding-top: var(--sis-head-h)` so keyboard focus never hides under sticky parts
  (WCAG 2.4.11).
- **Live updates:** polls every 30 s while the tab is visible (plan), merging by item/student key; a cell the user is
  editing is never overwritten (the poll result shows a small "ChemWorks changed this" inspector note). A release in
  ChemWorks flashes the affected cells' background to `--selected-bg` for 600 ms (one flash, no loop) and the Overall
  cell tweens its number over 200 ms; `aria-live="polite"` says "3 scores released in Quiz 4".
- **Phone (≤ 720):** `sis-grid` is replaced by a **student card list**: search, sort, then one card per student:
  name + photo · `sis-grade` · "2 missing" link · expand chevron revealing a compact item list (title · score · status).
  Tapping an item opens the inspector sheet. A second tab **By assignment** shows the per-item scoring list
  (§8.4) because that is how people enter scores on phones.
- **Acceptance:** axe clean at 360/768/1366 × light/dark; e2e for the grading-period indicator, category filter ("Filtered" chip), sort,
  keyboard walk; frozen columns stay frozen at 360 px width inside the grid's scroll box on tablets (no
  horizontal page scroll anywhere).

### 8.3 Gradebook setup

- **Layout (≤ 1080):** three `cs-card`s in order, each with a title and one-line explanation.
  1. **Categories and weights** — groups listed as sections: "Assessments", "Labs", and the ungrouped row. Each category row:
     drag-free reorder (up/down icon buttons, `aria-label="Move Quizzes up"`), name (`cs-input`), group select (Assessments /
     Labs / None), weight input, delete (`icon('trash')`, disabled if any item uses it; tooltip says why). **Add category**
     button. The `sis-weightbar` sits at the top of the card (sticky within the card on scroll).
  2. **Semesters** — two rows (name, start date, end date), plus the sheet's term (Semester 1, Semester 2 or by date), and a validation list. Warnings (not errors): overlaps are
     errors ("Semester 1 and Semester 2 overlap on Dec 18"); gaps are warnings ("Dec 19 – Jan 10 isn't in a semester. Work due then won't
     count anywhere"). Today's 2026–27 dates are the defaults (plan table).
  3. **Rules** — switch "Missing work counts as 0 after its due date" (default on, helper text explains "Before the due
     date it shows 'Not turned in' and doesn't count"); read-only **Letter scale** table (13 rows, letter chip + range, Plex
     Mono) with the note "The scale is fixed for now".
- **Save model:** one **Save changes** button in a sticky footer bar (`position: sticky; bottom: 0`) with the status line;
  disabled when total ≠ 100 or a semester error exists; **Discard** returns to saved values (confirm if dirty). A dirty page
  warns on route change (`beforeunload` + in-app prompt).
- **Impact note before saving a changed weight:** "This changes every class. 36 + 34 students will see new grades." Confirm
  dialog lists the three biggest category changes only if the weights changed.
- **A11y:** each row is a `fieldset` with a visually hidden legend ("Category 2 of 5"). Errors tied with `aria-describedby`.
- **Phone:** rows stack to two lines (name; group · weight · actions).
- **Acceptance:** weight meter blocks a 95 % save; semester gap/overlap messages; reorder with keyboard; e2e as plan Phase 6.

### 8.4 Assignments

- **Table** (`cs-table`, sticky header, max 1080) columns: select checkbox · Title (source glyph + title + "Not released"
  chip) · Category (inline `cs-select`, shows **Needs category** as an unset state "Choose category…") · Semester (derived,
  read-only text "Q2") · Due (`10/14`) · Points · Scored (`34 / 36`, with hidden "34 of 36 students scored") · Released
  (check + text "Released" / "Not released" / "Partly released") · row menu (⋯: Open scoring, Edit, Delete (manual only)).
- **Filter bar:** search; **Needs category** toggle (default **on** when any exist, with count); Source (All / ChemWorks /
  By hand); the semester is the sheet's.
- **Bulk:** select rows → `sis-bulkbar` with **Set category** (confirm: "Set 5 assignments to Quizzes? They will count in every
  class.").
- **Setting a category inline** shows a toast "Quiz 5 now counts as Quizzes in every class. Grades updated." with **Undo**.
- **Manual item dialog** (`cs-dialog`, 560 px, sheet on phones): Title (required, max 80), Category (select with "Not
  yet, count nothing"), Points possible (number, ≥ 0; 0 = extra credit with helper text), Date assigned, Due date,
  Released (switch, default on). Primary "Add assignment". Validation text under fields.
- **Per-item scoring view** (route `assignments/:id`): header with item facts and **Back to list**; class tabs
  (`cs-tabs`, one per class); table of students: name · score input (Plex Mono, 96 px, `inputmode="decimal"`) · code select ·
  comment (icon button opening an inline textarea) · status. **Only missing** toggle; **Fill blanks with…** menu (Missing, Excused,
  a number) that touches blanks only and shows a "Filled 6 blank scores" toast with **Undo**. Enter moves to the next
  student; this is the phone entry flow so inputs are 48 px tall on coarse pointers.
- **Linked items:** category and due are editable, title and points are read-only with the line "From ChemWorks. Change
  it there." and a link. Scores display ChemWorks values; editing creates an override per §7.5.
- **States:** no assignments ("No assignments yet. Tests assigned in ChemWorks show up here on their own"); filter returns
  none ("No assignments match. Clear filters"); category mid-save shows `aria-busy`.
- **Acceptance:** e2e from plan Phase 7 (needs category → no grade change → set once → every class moves → release moves again).

### 8.4a Tutoring (staff)

- **Layout:** header "Tutoring · Period 3 · Q2"; deep link button **Mark in Chem Scheduler** (secondary,
  `icon('external')`). A `cs-card` containing a matrix: frozen first columns **Student** (224) and **Overall** (`sis-grade`
  sm), then session columns (one per session, newest right), then frozen right column **Totals** ("Present 5 · Late 1 ·
  No-show 0").
- **Session column header:** `.cs-time` date + start time, tutor short name (staff may see it), location meta.
- **Cell:** icon + text: **Present** (`check`), **Late** (`clock`), **No-show** (`x`), **Cancelled** (`minus`), blank "—"
  for not booked. No tints; neutral cells. Text 12/500.
- **Legend** underneath. Totals are text. Attendance never changes a grade (a note: "Attendance isn't part of the grade").
- **≤ 720:** per-student cards with the `sis-strip`.
- **Empty:** "No tutoring sessions booked this semester" + **Open Chem Scheduler**.

### 8.5 Students (the page missing from the plan)

- **Purpose:** find a student fast, across classes.
- **Layout:** header "Students"; filter bar: search, class select (All classes default), **Needs attention** toggle,
  sort. `cs-table` columns: Student (photo + name + email meta) · Classes (period chips, max 3 then "+1") · Lowest
  overall (`sis-grade` sm for the lowest class) · Missing (total) · Tutoring (no-shows this semester, text) · row link
  to profile. Row height 52; the name is the link; the whole row is also keyboard-activatable.
- **≤ 720:** cards.
- **Empty:** "No students match".

### 8.6 Student profile (staff view)

- **Header band** (`cs-card`): photo 72 circle, name 24/600, email meta, class chips (period + class), right side actions:
  **Print by topic** (secondary), **Open in ChemWorks** (ghost, external). Class picker row below for multi-class students.
- **Two columns ≥ 1280 (8/4), one below:**
  - Main: (1) **Class summary** table: Period · Class · Overall (`sis-grade`) · `sis-scale --sm` · Trend (`sis-spark`) ·
    Missing (bold `--danger-ink` + alert icon when > 0) · Past 5 tutoring (`sis-strip` compact) · Updated ("Quiz 4 scored 2 h
    ago", a sentence naming what changed). (2) **Missing work** list: item, class, due, days late, and the **cost line**
    "Turning in CER 3 would raise Chemistry to 88.41% (B+)". (3) **Totals** (`sis-totals`) with a class tab per class.
    (4) **Recent scores**: last 8 with score, percent, comment.
  - Side: **Accommodations** card (read-only text from `Accommodations`; "None on file" empty state; lock icon "Only staff see
    this"). **Tutor-only notes** card: list (author short name, date, note) newest first + textarea "Add a note" with **Save
    note**; helper "Students never see notes"; max 1,000 chars; saved notes are immutable except by the author within 10
    minutes (matches `SisNotes` having no edit column; delete is out of scope).
- **Phone:** header collapses (name + chips), then sections in this order: Missing work, Class summary cards, Totals, Recent
  scores, Accommodations, Notes.

### 8.7 Reports

- **Layout:** left report picker (`cs-tabs` vertical on ≥ 900, horizontal scroll below) · right **builder + preview**.
  Reports: **Assignments by topic**, Missing work by class, Grade distribution, Tutoring attendance vs. grade.
- **Assignments by topic builder:** Scope seg (**Student × topic** / **Class × topic**), Class select
  (Q1–Q4, Year), Student combobox (Student × topic only), Topic multi-select (combobox with chips; lists only tags used
  by that class's assignments in the semester, name + color chip on screen). Info line: "7 of 12 assignments have no
  tags and can't appear here" (plan §10 risk). Preview pane renders the real `sis-report` at screen scale with page-break
  guides. Buttons: **Print**, **Download CSV**. Disabled with a reason until at least one topic is chosen.
- **Other reports:** same shell; each has Print and CSV. Grade distribution shows five horizontal bars (A–F, neutral fill,
  counts in Plex Mono, bars start at zero). Tutoring vs. grade is a small table, not a scatter plot.
- **Empty/edge:** class with no tagged tests ("None of this class's tests have topics. Tag questions in ChemWorks to use this
  report", link).

### 8.8 Student Dashboard

- **Order:** (1) **Next tutoring session** strip (full width, 80 px tall, `cs-card`): `.cs-time` "Tue, Dec 9 · 4:00 PM",
  location, tutor name only after the Chem Scheduler reveal time (otherwise "Tutor shown 1 hour before"), buttons **Book a
  session** (primary) / **See details**. No session: "No session booked" + **Book a session**. (2) **Class grade cards**.
- **Grade card** (`cs-card`, min 320, grid `repeat(auto-fit, minmax(320px, 1fr))`, gap 16): header class name 18/600 + meta
  "Period 3"; hero row `sis-grade --lg` (chip 40 + percent 24); `sis-scale --lg`; divider; row: missing link "2 missing"
  (`alert` icon, `--danger-ink`, underlined on hover) or "Nothing missing" (`check`); meta line "Updated 2 h ago: Quiz 4 scored".
  Whole card is a link to Gradebook details for that class; the missing link goes to details with "Only
  missing" on.
- The grading period is the read-only indicator (no picker).
- **States:** no grades yet ("Your first grade will show up here after a score is released"); class with only
  uncategorized work shows "Not counted yet" in place of the chip and a one-line explanation; loading skeleton cards ×2.
- **Never shown:** other students, tutor notes, unreleased items, any official-grade claim.

### 8.9 Gradebook details (student)

- **Header:** Class select, switches **Only missing**, **What if**; menu **Print** (Print this page / Print by
  topic). Summary band: `sis-grade --lg`, `sis-scale`, "Updated 2 h ago: Quiz 4 scored".
- **Layout ≥ 1280:** items table (flex) + **Totals** `sis-totals` in a sticky right column (360) so the grade math is
  always visible. Below: single column, Totals above items.
- **Items table columns:** Assignment (title + `sis-chip--category` or **Not counted yet**) · Score (`18 / 20` Plex Mono,
  tinted by band **only when counted**) · Percent · Status (plain labels, icon + text: **Graded**, **Not graded yet**, **Missing**,
  **Not turned in**, **Excused**) · Due · Comment (teacher note when released; "—" otherwise). A **Missing** row shows the cost
  line under the title: "Turning this in would raise you to 88.41% (B+)". Sort: due date descending by default.
- **Unreleased ChemWorks items are absent** (not "hidden", absent). Items with no category show **Not counted yet**.
- **≤ 720:** items become cards; Totals card appears above them.
- **Print:** prints the visible table with Totals, footer note, no tints.

### 8.10 Student Tutoring

- **Layout:** header with the grading-period indicator. Two parts: **Upcoming** (list of booked sessions, `.cs-session` rows from
  Chem Scheduler: date, time, tutor after reveal, location, **Cancel** per Chem Scheduler's rules) and **Past sessions** (table:
  date, tutor, status = Present / Late / No-show / Cancelled with icon + text). **Semester totals** line under the table in
  Plex Mono: "5 present · 1 late · 0 no-shows". Note: "Tutoring attendance isn't part of your grade."
- **Empty:** "No sessions yet. Book one when you want help" + **Book a session**.

### 8.11 Student Profile

Read-only: photo, name, email, classes (period), accommodations (or "None on file"). A line "Something wrong here? Ask Mrs.
Ponce" (plain text; no email link). No notes anywhere.

---

## 9. Grid behavior spec (Opus writes; the riskiest piece)

### 9.1 Roles and focus

`<table role="grid" aria-label="Chemistry period 3 gradebook" aria-rowcount aria-colcount>`; header cells `columnheader`,
name cells `rowheader`, item cells `gridcell`. **Roving tabindex:** exactly one cell has `tabindex="0"`; `Tab` enters the grid
at that cell and `Tab` again leaves it (the grid is one tab stop). Filter bar and inspector are separate tab stops.
`aria-readonly="true"` until a cell enters edit mode.

Cell accessible name (computed): "{student}, {item}: {score} of {points}, {percent} percent, {letter}. {status}. {Override}."
Missing: "…, missing". Not released: "…, not released, only staff can see this."

### 9.2 Keys (Aeries-style plus spreadsheet)

| Key | Navigation mode | Edit mode |
|---|---|---|
| ←↑→↓ | Move one cell | Commit, then move (↑↓); ←→ move caret |
| Enter | Start editing (cursor at end) | Commit, move **down** one student (Aeries behavior) |
| Shift+Enter | Open inspector | Commit, move up |
| Tab / Shift+Tab | Next / previous **assignment** in the row (Aeries), at row end go to next student's first | Commit, move right/left |
| Digit, `.`, `-` | Start editing, **overwrite** | Types |
| `E` | Set **Excused** | |
| `M` | Set **Missing** (explicit 0 counted) | |
| Delete / Backspace | Clear to blank | Delete char |
| Esc | Close inspector / clear range | Cancel, restore value |
| Ctrl/⌘+Z, Shift+Ctrl/⌘+Z | Undo/redo (stack 50, per page load) | |
| Ctrl/⌘+D | **Fill down** blanks only in the selected range | |
| Shift+arrows | Extend range | |
| Ctrl/⌘+C / V | Copy / paste a single column of values (tab/newline); paste skips non-blank cells and reports "Pasted 12, skipped 3 with scores" | |
| Home / End | First / last item in row | |
| Ctrl+Home / End | First / last cell | |
| PageUp / PageDown | 10 rows | |
| `/` | Focus the search box | |
| `?` | Shortcut cheat-sheet dialog | |

Letter keys only act in navigation mode. A cheat-sheet lives behind a visible **Shortcuts** button in the view menu (the keys
are not the only route; every action has a button in the inspector).

### 9.3 Validation

Score must be a number ≥ 0, up to 2 decimals, max 10,000; above points possible is **allowed** (extra credit) and shows an
info line in the inspector ("22 of 20 is 110%. It counts as extra credit"). Non-numeric → cell shows the error state,
`aria-invalid`, message "Enter a number, or press E for Excused". Pasting text is rejected cell by cell.

### 9.4 Saving

Debounce 600 ms or on blur; batch via the plan's `batch` + `sisSaveScores`. Optimistic update; engine recomputes locally and
the Overall cell tweens 200 ms. `sis-save-status` shows state. Failure keeps the cell in the Save failed state and queues for
Retry. Offline edits persist in memory only (no localStorage for grades: privacy); closing the tab warns if queued edits
exist.

### 9.5 Conflict

Server version stamp compare on write. If the cell changed since load: inspector shows "Changed by Mrs. P. at 3:41 PM to 17.
Keep yours or use theirs" with two buttons. Never silently overwrite.

### 9.6 Performance budget

36 students × up to 60 items = 2,160 cells. Render the visible window + 2 rows/cols overscan using plain DOM recycling
only if first paint exceeds 200 ms on a mid Chromebook (measure in Phase 5); otherwise render all. Poll merge must update
changed cells only (no full re-render).

---

## 10. Student features

### 10.1 Missing cost line

Shown on Gradebook details (student and staff profile) under a missing item: "Turning this in would raise you to 88.41%
(B+)." If the item cannot raise the letter: "…to 88.41% (B+), still a B+." Where the item has no category: no line
(it does not count).

### 10.2 What-if (`sis-whatif`)

- Entry: switch **What if** in the Details header. On: sticky band under the header ( `--sis-whatif` bg, `icon('flask')`
  + "Practice mode: nothing here is saved" + **Reset** + **Done** buttons). The band is always visible; the page also gets
  `data-whatif="true"` so print is disabled with a tooltip.
- Score cells become `cs-input` Plex Mono (48 px target). Edited cells get a `What if` chip and the flask icon; the
  original sits beneath in muted text ("Was 16").
- Row actions: **Leave out** (`minus-circle`; drops the item from the math) and, per missing/not-turned-in row, "Try a score".
- **Add practice assignment** dialog: Category (select), Points possible, Your score. Practice rows show a flask icon and a
  **Remove** button.
- Result display (summary band): "Now 88.41% (B+) → What if 91.20% (A−)", a second hollow marker on `sis-scale`, and
  "up 2.79 points". `aria-live="polite"` announces changes after 500 ms of no typing.
- Never persisted (no storage writes); leaving the page discards with no prompt; **Reset** is instant.
- Totals table updates live and marks changed rows with the `What if` chip.

### 10.3 Next tutoring session

Component `sis-next`: reads the earliest future booked session for this student (Chem Scheduler data, tutor reveal rules
preserved). Uses `.cs-time`. Buttons route into Chem Scheduler's student page (`?view=cs`), not an embedded booking.

---

## 11. Copy deck (ux-copy)

Voice: plain, direct, a little warm. Sentence case. No exclamation marks, no emoji, no "oops". Say what happened, why, what to do.
All strings live in `js/views/sis/copy.js` (one object) so they are testable and consistent.

### 11.1 Vocabulary (use exactly these)

| Concept | Staff | Student |
|---|---|---|
| Scored and released | Graded | Graded |
| Not scored yet | Not graded yet | Not graded yet |
| ChemWorks score not released | Not released | (never appears) |
| No score, before due | Not turned in | Not turned in |
| No score, after due | Missing | Missing |
| Not counted, teacher choice | Excused | Excused |
| No category | Needs category | Not counted yet |
| Hand-changed score | Override | (never appears) |
| What-if | (n/a) | Practice mode / What if |
| Attendance | Present · Late · No-show · Cancelled | same |
| Grade | Overall | Your grade |

Never: "Grading Complete", "TRUE/FALSE", "Submit", "Oops", "You're failing", "Error 500", "N/A", "Success".

### 11.2 Strings

| Where | Copy |
|---|---|
| Footer | ChemSIS tutoring view: not an official grade. Your Aeries grade is the one that counts. |
| Needs-category banner | **{n} assignments need a category.** They show up here but don't count toward any grade yet. **Choose categories** |
| Needs-category banner (1) | **1 assignment needs a category.** … |
| Semester not started | **Semester 2 starts Jan 11.** Nothing is due yet. |
| Semester ended | **Semester 1 has ended.** Start a new sheet for Semester 2 (same setup). |
| Home empty | No classes yet. Add classes in ChemWorks, then they'll show up here. **Open ChemWorks** |
| Attention none | Nothing needs attention right now. |
| Grid empty | No assignments in {Semester 1} yet. **Add assignment** |
| Student no grades | Your first grade will show up here after a score is released. |
| Student not counted | Not counted yet. Your teacher hasn't picked a category for this one. |
| Missing cost | Turning this in would raise you to {88.41%} ({B+}). |
| What-if band | Practice mode: nothing here is saved. **Reset** |
| What-if result | Now {88.41%} ({B+}). What if {91.20%} ({A−}), up {2.79} points. |
| Save status | Saved · Saving… · {3} changes waiting · Couldn't save {2} scores. **Try again** |
| Save error toast | Couldn't save {Quiz 4} for {Priya K.}. Check your connection, then try again. |
| Offline | You're offline. Changes save when you're back online. |
| Score invalid | Enter a number, or press E for Excused. |
| Extra credit | {22} of {20} is {110.00%}. It counts as extra credit. |
| Weights ≠ 100 | Weights add up to {95.00%}. Add {5.00%} more to save. / Weights add up to {105.00%}. Take off {5.00%} to save. |
| Weights saved | Gradebook saved. Every class now uses these weights. |
| Semester gap | {Dec 19 – Jan 10} isn't in any semester. Work due then won't count anywhere. |
| Semester overlap | {Semester 1} and {Semester 2} overlap on {Dec 18}. Fix the dates to save. |
| Set category toast | {Quiz 5} now counts as {Quizzes} in every class. Grades updated. **Undo** |
| Revert confirm | **Use the ChemWorks score?** The hand-entered {18} will go back to {17}. The change is saved in the history. **Use ChemWorks score** · Keep my score |
| Delete item confirm | **Delete "{Notebook check 3}"?** Its {34} scores are removed and every class's grade changes. This can't be undone. **Delete assignment** · Keep it |
| Delete category blocked | {Quizzes} is used by {12} assignments. Move them to another category first. |
| Discard confirm | **Discard changes?** You changed {2} things. **Discard** · Keep editing |
| Note placeholder | Add a note. Only tutors and teachers can see notes. |
| Note save | Note saved. |
| Accommodations empty | None on file. |
| Accommodations lock | Only staff can see this. |
| Tutor reveal | Your tutor is shown 1 hour before the session. |
| Tutoring empty (student) | No sessions yet. Book one when you want help. |
| Attendance note | Tutoring attendance isn't part of your grade. |
| Topic info | {7} of {12} assignments have no topics, so they can't appear in this report. |
| Report disabled reason | Choose at least one topic to print. |
| Not allowed | That page is for staff. |
| Load error | Couldn't load your gradebook. Check your connection and **try again**. Showing data from {3:40 PM}. |
| Stale grade | Updated {2 h ago}: {Quiz 4 scored}. |

Numbers in copy use the app's formatter; times use the existing `cs-time` helpers (`js/lib/cs-time.js`). "Percent" and
"%" are never both written in one place.

---

## 12. Motion (one easing, three durations)

`--ease-emphasized` with `--dur-fast` 120 (feedback), `--dur-base` 200 (entering), `--dur-slow` 320 (never used for data).
Only `transform`, `opacity`, `color`, `background-color`, `border-color`. Nothing loops.

| Element | Motion |
|---|---|
| Buttons | press scale 0.98 |
| Inspector, bulk bar, toast, dialog | rise 4 px + fade, 200 ms (existing keyframes) |
| Overall percent after an edit | number tween 200 ms (JS, skipped if reduced) |
| Released-from-ChemWorks cells | one 600 ms background flash to `--selected-bg` |
| `sis-scale` marker | `transform: translateX` 200 ms on change only |
| Tab switch | none (instant) |
| Weight bar | none (instant, so numbers and bar never disagree) |
| Page load | one fade-up of the first section (max 200 ms); no stagger |

`prefers-reduced-motion` and `:root[data-motion="reduce"]` zero all of the above (the duration tokens already do; JS tween
checks `prefersReducedMotion()`).

---

## 13. Accessibility plan (WCAG 2.1 AA, plus 2.2 target-size and focus-not-obscured)

| Area | Requirement | How |
|---|---|---|
| Contrast | 4.5 : 1 text, 3 : 1 UI | §5 table turned into tests, both themes, 7 accents for primary pairs |
| Color alone | Never | Status = icon + word; tints supplement; `prefers-contrast: more` swaps tints for 1 px borders + bold status word |
| Keyboard | Everything operable | §9 map; one tab stop per grid; skip link "Skip to gradebook" (visible on focus) |
| Focus | Visible, not obscured | 2 px outline; `scroll-padding`; inspector open does not steal focus except on explicit Enter, then focus returns on close |
| Names/roles | 4.1.2 | Grid pattern §9.1; totals use `scope`; `sis-grade` and `sis-scale` have text alternatives |
| Live regions | Announce results | `polite` for saves/filter counts, `assertive` only for save failure; debounced |
| Target size | 24 × 24 min (2.5.8); 44 on coarse pointers | Row 40 / 48; icon buttons 40; chips as links ≥ 24 |
| Reflow | 320 CSS px, no 2-D scroll except the grid's own box (and grid is replaced by cards at ≤ 720) | §6.1 |
| Zoom 200 % | No loss | Frozen columns release below 900 (`position: static`) |
| Forced colors | Outlines survive | Focus uses `outline`, not only `box-shadow`; `@media (forced-colors: active)` sets cell borders to `CanvasText` |
| Motion | Respect reduce | §12 |
| Language | Plain | Copy deck; reading level ≤ grade 8 for student pages |
| Errors | 3.3.1/3.3.3 | Message + how to fix, linked by `aria-describedby` |
| Print | Not color dependent | Letter bands as text; footers repeat |
| Touch | No hover-only | Tooltips mirror text in the inspector; coarse pointers show row actions always |

Audit procedure each phase: `axe` via existing `console-axe.mjs` pattern (wcag2a, wcag2aa, wcag22aa), keyboard-only walk, then a
manual VoiceOver/NVDA pass on the grid and the Totals table before Phase 10 sign-off.

---

## 14. Print and reports (`sis-report`)

- **Paper:** US Letter portrait, `@page { margin: 0 }` with the existing `.print-frame` header/footer table pattern
  (`css/print.css`); inner padding 16 mm (matches current). Fonts: `--font-body` 9.5 pt rows, Plex Mono for numbers, titles
  Jakarta 600. Ink only: `--print-ink` on `--print-paper`; tints off; letter band shown as text in the Perc column ("80.00% B−").
- **Header block** (repeats each page via `thead`): three columns — left "Class name · Q2 · Period 3"; center title "Assignments
  by topic: Moles" and the tag description (10 pt); right student name + email and "Printed Dec 11, 2026 4:12 PM" (`.cs-time`
  without tick in print). Logo: mono ChemSIS lockup, 24 px tall, left of the title block on page 1 only.
- **Row table:** columns and widths: # 3 % · Category 13 · Assignment 25 · Assigned 8 · Correct 6 · Of 4 · Points 6 · Max 5 · %
  8 · Turned in 8 · Due 8 · Counts 6. Row height 18 pt; comment line 8.5 pt muted, indented under Assignment; rows
  `break-inside: avoid` (row + comment kept together).
- **Status rows:** "Missing" bold (word, not color); "Not turned in", "Excused" plain; "—" for unmeasurable cells; footnote
  markers `*` for "Draw-a-subset test: Max unknown" and "Partly graded".
- **Totals:** `sis-totals` footer, labelled "Topic total (not the class grade)". Keeps together on one page
  (`break-inside: avoid`); if the table would split it starts on the next page.
- **One topic per page:** `break-before: page` on each topic section; a topic that overflows continues with the header
  repeated and "(continued)" in the title.
- **Class × topic:** page 1 = class summary (one row per student: name, Points, Max, Perc + letter, Missing; alphabetical),
  then one section per student per topic. Student copies show no other names (enforced by the data call, plus the view
  never receives rows for others).
- **Footer on every page** (`tfoot`): "ChemSIS tutoring view: not an official grade." left, "Page 2 of 6" right (CSS counters).
- **Screen preview:** the same markup at 8.5 in width on `--bg-elev` with a hairline page edge; page-break guides as dashed
  hairlines labeled "Page 2" (screen only).
- **CSV:** columns per plan plus `email`, `topic`, `countsReason`; UTF-8 with BOM for Excel; filename
  `chemsis-{class}-{topic}-{term}.csv` (ChemistryWorks full name rule: never mix "ChemWorks" and "ChemistryWorks" in one
  string).
- **Tests:** unit (rows → DOM), e2e with `page.emulateMedia({ media: 'print' })` and `page.pdf()` to count pages = topics (+1
  for class summary), and a check that no element has a non-black computed color in print.

---

## 15. Brand: logo and assets (dtch-dutch-designer)

**Upgraded brief.** Create the ChemSIS mark as a sibling of the ChemWorks flask and the Chem Scheduler clock molecule.
*Keep:* the glass, liquid, neck and bubble placement from `assets/brand/source/chemscheduler-mark.svg` (viewBox `0 -8 100 140`).
*Constraints:* 2 flat colors (navy, teal), no gradients/effects, readable 16–512 px, works in one color, themeable via
`--brand-navy`, `--brand-teal`, `--brand-mark-gap`. *Lever (one only):* the liquid's surface is not a meniscus line but a
**three-step bar** — three rising teal steps cut from the liquid, reading as a gradebook column and as stepped graduation marks;
the three bubbles are dropped (they are the clock's atoms in the sibling and would compete). *Feel:* calm, exact. *Avoid:* bar
charts with axes, checkmarks, graduation caps, gradients, a "SIS" monogram letter in the glass. *Deliver:* mark, dark, mono,
white, small/favicon, app icon, lockup (navy "Chem" + teal "SIS", live text converted to outlines), dark lockup, mono lockup,
PNGs 64/180/512, README with rationale.

Files in `assets/brand/sis/`: `sis-mark.svg`, `sis-mark-dark.svg`, `sis-mark-mono.svg`, `sis-mark-white.svg`, `sis-mark-small.svg`,
`sis-favicon.svg`, `sis-app-icon.svg`, `sis-lockup.svg`, `sis-lockup-dark.svg`, `sis-lockup-mono.svg`, PNG exports, plus a themeable
`assets/brand/source/chemsis-mark.svg` (CSS variables with fallbacks, plain paths). Name in copy: "ChemSIS"; wordmark joined, as in
"ChemWorks". Clear space = flask-neck width (16 % of mark width) on all sides; min sizes 16 px favicon, 24 px small mark, 40 px
mark, 120 px lockup (same rules as Chem Scheduler). Never: recolor outside the files, rotate, flip, stretch, shadow, animate.

**Quality gates (report PASS/FAIL per gate in `assets/brand/sis/README.md`):** focal hierarchy; legibility at 16 px; one-color
survival, both polarities; scale (0.75 in and 16 px); color 75/25 with AA; governance (no raster, no live fonts). A fail means
redraw, not polish.

**Where it appears:** launcher card image (40 × 56, like `app-cs`), student home `.cs-app` card, top bar lockup (mark only under
480), favicon and PWA icon for `?app=sis`, print header (mono), Discord: none (ChemSIS posts nothing).

**Image generation:** not used. The product has no hero imagery (Operate mode), the logo is hand-built SVG per
`dtch-dutch-designer`, and the empty states are type plus one 20 px icon. If the owner later wants a launcher illustration, brief
it through `dtch-ultimate-image-generator` in Logo/Stylized mode and keep it out of the app chrome. `design-taste-frontend`
(company websites) does not apply: there is no marketing page.

---

## 16. Phase-by-phase UI deliverables and acceptance

Each phase keeps the plan's own "Done when" and adds the checks below. Every phase also runs, once after UI edits:
`impeccable detect --json --changed`, `npm test` and the e2e files it touches, at **360, 768, 1366 px × light, dark** (existing
walkers), and fixes what the detector reports before committing.

| Phase | UI work | Added acceptance |
|---|---|---|
| 0 | Tokens (§4.2), contrast fix and tests (§5.2), icons (below), `/styleguide` ChemSIS section (every component in §7 with states, light/dark, all accents), logo files (§15), `copy.js`, `css/sis.css` skeleton | New contrast assertions green; `no-raw-colors` green; `toFixed(` grep test exists; styleguide page renders all components; logo gates reported |
| 1 | No UI | Engine's formatter exported for views (`formatPercent`, `letterFor`, `scaleMarker`) |
| 2 | Chem Scheduler inspector attendance (segmented Present / Late / Absent + **Mark all present**) uses `.seg`, `check`/`clock`/`x` icons + text, 44 px targets; per-student row with name, status | Keyboard: arrow keys move within the segmented control; axe clean; "Absent" shows as "No-show" in ChemSIS only (Chem Scheduler keeps "Absent") |
| 3 | No UI. Provide fixture payloads that match the page specs (36-student classes, edge items) | Fixtures include: missing, excused, override, unreleased, needs category, extra credit, no counted items, long names, 3 accommodations |
| 4 | Launcher card (`app-sis`), student home card, shells (§6.2–6.3), command bar, Home (§8.1), page frame states (§6.4), Students list (§8.5) | Launcher contract test for 3 cards; shell axe; rail drawer at 900; deep-link restore of the class; Home e2e incl. banner count == Assignments badge |
| 5 | `sis-grid` read-only (§7.3–7.4), filter bar, legend, phone cards, `sis-grade`, `sis-scale` | Axe clean; no horizontal page scroll at 360; frozen columns stay frozen; keyboard navigation (no edit yet); grading-period indicator and filter e2e |
| 6 | Editing (§9), inspector (§7.5), Setup (§8.3), `sis-weightbar`, save status, undo, conflict, audit history in inspector | Keyboard e2e: type-to-overwrite, Enter/Tab flow, E/M keys, fill down blanks only, undo; weight meter blocks 95 %; semester gap warning; paste rejection |
| 7 | Assignments (§8.4), bulk bar, manual dialog, scoring view, Tutoring staff (§8.4a) | Plan's e2e chain; category toast with Undo; bulk set category |
| 8 | Staff profile (§8.6), notes, trend, strip | Notes never appear in student responses (unit); trend hidden under 10 items |
| 9 | Student shell tabs, Dashboard (§8.8), Details with totals (§8.9), what-if (§10.2), Tutoring (§8.10), Profile (§8.11) | e2e: own-record only, unreleased absent, what-if never writes (spy on `localStorage` and `fetch`), unreleased/uncategorized states; axe at all sizes |
| 10 | Bell notifications (copy: "New score: Quiz 4 in Chemistry", "{Item} is now missing", "Attendance marked: Present, Dec 9"), Reports (§8.7, §14), polish, full a11y sweep incl. `prefers-contrast: more`, forced colors, reduced motion, 200 % zoom, manual screen-reader pass | Print e2e (pages = topics), CSV columns, all copy deck strings present, VoiceOver/NVDA notes recorded in `docs/` |
| 11 | Docs: `docs/guide.md` ChemSIS section with annotated screenshots (fake data), changelog 9.0.0 includes **Fixed: letter colors for B, C and D are easier to read** | Screenshots contain no real names |

**Icons to add to `ICONS` in `js/ui.js`** (Lucide paths, 24 grid, 2 px stroke; the repo's sprite has `flask, home, flag, lock,
clock, calendar, check, x, left, right, grid, list, logout, sheet, plus, trash, up, down, copy, download, upload, eye, chart, key,
info, alert, refresh, pen, sun, moon, monitor, sort, keyboard, settings, menu, book, play, gamepad, pencil, layers, send, award,
hourglass, inbox, sidebar, panel, user, type, sparkle, minus, external, bell`): add `undo`, `redo`, `filter`, `users`,
`printer`, `eye-off`, `link`, `tag`, `history`, `rotate-ccw` (revert), `minus-circle` (excused), `chevron-down`,
`chevron-up`, `file-text`, `trending-up`. `sparkle` is **not** used anywhere in ChemSIS.

---

## 17. Delegation (dtch-plan-and-delegate)

Work is multi-file and multi-page, so it follows `docs/old/delegation/` conventions. Suggested split per phase (plan files
written at the start of each phase):

| Owner | Work | Why |
|---|---|---|
| **Opus** | Phase 0 token decisions and contrast math; the grid behavior (§9) and its tests; `sis-grade`/`sis-scale` accessibility contracts; the Totals table markup; the logo brief and gate review | Judgment, ambiguity, accessibility |
| **Sonnet** | Page views (§8), `css/sis.css` per component, inspector, setup page, assignments, student pages, print report, e2e per phase | Well-specified, pattern-following; each page has an exclusive file set |
| **Haiku** | Icon path additions, `copy.js` from §11, styleguide entries (copying a finished example), fixtures, CSV column mapping, unit tests copied from an existing pattern | Mechanical; an example exists |

File ownership for parallel Sonnet tasks (no overlaps): `js/views/sis/index.js` + `shell.js` (shell) · `home.js` ·
`gradebook/grid.js` + `gradebook/keys.js` (Opus) + `gradebook/inspector.js` · `setup.js` · `assignments.js` + `scoring.js` ·
`tutoring.js` · `students.js` + `profile.js` · `reports.js` + `report-print.js` · `student/*.js` · `parts/*.js` (grade, scale,
totals, spark, strip, histogram, chips, banner) written **first** (Phase 0/4) so pages import stable components. Shared
CSS is split by prefix inside `css/sis.css` in regions owned per task (`/* grid */`, `/* setup */`, …) to avoid merge
conflicts; if that proves painful, split into `css/sis-grid.css` etc. and add them to each view's `styles` list.

Each task spec pastes: the component's anatomy and states from §7, the tokens from §4, the copy from §11, and the acceptance
commands (`npm test`, the e2e file, `impeccable detect --json --changed`). Verification: Opus re-runs the commands and
looks at screenshots at 360 / 768 / 1366, light and dark, before accepting (deviceScaleFactor 1 for own checks).

---

## 18. Open questions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | Reuse the existing `.grade` plus/minus chips (solid +, ring −) instead of new shades | Yes; it already works and passes "not color alone" |
| 2 | Fix the light-mode B/C/D letter ink across all old screens too | Yes; it's a legibility bug, list under Fixed in 9.0.0 |
| 3 | Tint grid cells by 5 letter families (A–F), not 13 | Yes; 13 tints cannot be told apart and the chip already carries ± |
| 4 | Score cells show points by default with Percent/Both as a view option | Yes (Aeries shows points; percent in tooltip and inspector) |
| 5 | Does the Students page also let staff open a student in Chem Scheduler's at-risk flow | Not in 9.0.0 |
| 6 | Student "Tutor shown 1 hour before" copy: confirm the reveal window in Chem Scheduler §10.3 | Mirror whatever Chem Scheduler uses; do not hard-code |
| 7 | Letter scale read-only in 9.0 (plan) | Keep; show it in Setup so it isn't a mystery |
| 8 | Density toggle in 9.0 | Yes; it's cheap and Mrs. Ponce's 36-row classes benefit |
| 9 | Show tutors' short names to students before reveal | No, per plan |

---

## 19. Final checklist (design review before Phase 11)

- [ ] Every page has loading, empty, error, offline and not-allowed states with copy from §11
- [ ] Percent is truncated everywhere; no `toFixed`/`round` in `js/views/sis/**`
- [ ] Percent text never colored; only the letter chip uses grade ink
- [ ] Every status is icon + word; the grid reads in `prefers-contrast: more` and forced colors
- [ ] No gradient, glow, emoji, side stripe, uppercase label, italic, weight above 600
- [ ] One accent per surface; tints only on counted scores; category chips neutral
- [ ] Grid keyboard map works with the inspector open and closed; focus is never hidden under sticky parts
- [ ] 360 / 768 / 1366, light and dark, no horizontal page scroll
- [ ] Print: one topic per page, footers repeat, black on white, letter bands as text
- [ ] Student views contain no other names, no notes, no unreleased items; what-if writes nothing
- [ ] Template check passed: swapping the product name breaks the screen (scale, "Needs category", tutoring strip)
- [ ] `impeccable detect --json --changed` clean; axe clean; manual screen-reader pass recorded

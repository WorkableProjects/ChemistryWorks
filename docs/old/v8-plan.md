# ChemWorks 8.0.0 — phased plan

Source issues: WorkableProjects/ChemistryWorks#54 (Chem Scheduler UI v2) and #55 (app-wide v2 polish).
Branch: `claude/tender-goodall-s46jq2`. One PR at the end, linked to both issues.

Each phase is sized for one Claude session. Every phase ends with `npm test` (and the e2e files it touches)
green, a commit, and a push, so the next session can pick up from the checklist below. Version stays 7.6.2
until Phase 9; the bump to 8.0.0 + changelog happens once, at the end.

To continue: "Continue v8, Phase N" (see the status column).

| # | Phase | Status |
|---|-------|--------|
| 0 | Shared tokens + components (base.css) | done |
| 1 | Scheduler v2: shell refresh (superseded by R1–R3, kept as base) | done |
| R1 | CS v2 redesign: new frame (rail, command bar, Up-next strip, inspector) + month with spanning banners | done |
| R2 | CS v2 redesign: week/day time grid, Tutor lanes view, quick-add, Ctrl+K command palette | done |
| R3 | CS v2 redesign: phones, keyboard grid nav, roles, states, optimistic updates, e2e | done |
| 4 | App: landing, home, settings, notifications, What's new | done |
| 5 | App: practice runner, question types, tools | done |
| 6 | App: game modes, results, print/export | done |
| 7 | App: admin/teacher tools | done |
| 8 | Platform: loading/errors/offline, PWA, SW, perf, a11y sweep, e2e | done |
| 9 | Release 8.0.0: version, changelog, docs, PR (#54, #55), deploy notes | done (shipped as 8.0.0) |

## Phase 0 — Shared tokens and components (#55 §1, feeds #54)
- `css/base.css`: event pastel tokens (holiday `#FEF3C7/#92400E`, exam `#FEE2E2/#991B1B`, plus info/other) with dark equivalents.
- Tutor accent palette (8 colours) as tokens, AA in both themes; extend `test/unit/contrast-tokens.test.mjs`.
- Ultra-light grid line tokens (`--grid-line` `#E2E8F0`, `--grid-line-soft` `#F1F5F9`) + dark.
- Shared components: `.seg` segmented control (track `#F1F5F9`, white active card), `.toggle-pill`, `.btn--create`,
  `.badge`, `.tooltip`, skeleton variants (block, text line, calendar cell). Focus rings, 44px touch targets.
- `.tnum` utility; apply tabular-nums to scores, timers, XP, leaderboards, tables.
- Primary brand accent stays teal/navy (`--brand-teal-ink` for actions) — one primary action colour app-wide.

## Chem Scheduler v2 redesign (replaces Phases 2–3; user asked for a true v2, not a refresh)

Direction: a scheduler built around *coverage* (who is available when, what is still open) rather than a
Google Calendar copy. Covers every #54 requirement; the extras are the new parts.

Frame
- **Icon rail** (64px) on the left for Calendar / Bookings / Assignments / People (labels on hover + in a
  256px expanded state the user can pin). Replaces the long sidebar; frees width for the calendar.
- **Command bar** header: brand, grouped date controls (Today · ‹ › · Month Year), segmented
  Day / Week / Month / Schedule / **Tutors**, search ("Search students, tutors, or rooms..."), primary
  **+ Create**, settings gear menu.
- **Up-next strip** under the header: the next 3 sessions as cards ("3:00p · Sam Lee with Jayden M. · Rm 12 ·
  in 25 min") plus this week's coverage: open / booked / total hours. Collapsible.
- **Filter + tutor bar**: toggle pills (Open, Booked, Holidays) and tutor chips with accent dot and a
  weekly-hours ring; click to isolate a tutor.
- **Inspector panel** docked right (slides over below 1200px): selecting a slot, booking or event opens its
  details and actions there instead of a floating popover. Keyboard: Esc closes, focus returns.

Calendar
- Month: week rows with **spanning banners** for multi-day events (lane-packed), pastel event colours,
  cream day-off cells, per-day **coverage meter** (open vs booked bar), slot badges `5:00p · Jayden M.`
  (open = dashed + hollow dot, booked = filled + check icon + student/topic), hover `+` quick-add.
- Week/Day: spanning all-day banners, ultra-light grid, open blocks hatched/dashed, booked solid.
- **Tutors view** (new): rows = tutors, columns = days of the week, blocks per slot — a coverage board for
  spotting gaps and double-booking.
- **Command palette** (Ctrl+K or /): jump to date, find a student/tutor, create slot, switch view.

Then return to the original plan for Phases 4–9.

## Phase 1 — Scheduler v2 shell (#54 §2, §3, §4 grid/type)
- Sidebar 256px; no clipping of tutor names/hours; hours as small progress bars, not fractions.
- Primary nav (Calendar / Bookings / Assignments / People) at top of sidebar as a vertical nav.
- Filter checkboxes → toggle pills. `+ Create` → primary button, white plus icon.
- Header: search placeholder "Search students, tutors, or rooms...", wider; Today + prev/next + month grouped;
  Day/Week/Month/Schedule → `.seg`; Apps grid → gear / quick-switch menu in admin mode.
- Grid lines to ultra-light tokens; tabular-nums on mini-calendar, day numbers, times.

## Phase 2 — Scheduler v2 calendar content (#54 §1, §4 hover)
- Multi-day events: lay out as continuous banners per week row (month + week views), lane packing, no per-day repeats.
- Pastel event colours; cream holiday cells kept.
- Open slots: tutor accent, dashed border + hollow dot, `5:00p · Jayden M.`; booked: filled + icon, student + topic.
- Shared `shortName()` (First L.) used everywhere; no truncation (wrap/tooltip instead).
- Hover `+` on empty day cells; admins: add open slot / block off day from the cell.
  (Check whether block-off needs Code.gs; if so, raise BACKEND_VERSION in Phase 9.)

## Phase 3 — Scheduler v2 mobile, a11y, roles, states (#54 §5–§10) + extras
- <900px: sidebar becomes slide-over drawer from a header button; phones default to Schedule view;
  week/month scroll horizontally; 44px targets; banners at narrow widths.
- Keyboard: arrow keys between days, Enter opens, Esc closes; aria-labels on badges ("Open slot, 5:00 PM, Jayden M.").
- Reduced motion; view-change and render transitions; skeleton calendar while loading (no layout shift).
- Empty states with next action; error banner with Retry; optimistic book/cancel with rollback.
- Role views: student "Book" + My sessions; tutor own slots + weekly hours progress; admin quick-add/bulk.
- Extras (to give CS v2 more weight, only if they fit cleanly):
  - "Jump to date" from the month label (mini date picker).
  - Tutor filter: click a tutor in the sidebar to show only their slots.
  - "Add to calendar" (.ics download) for a booked session — client-side only, no backend.
- e2e: banners, filter pills, view switcher, quick-add, keyboard nav, mobile drawer; light/dark screenshots.

## Phase 4 — Landing, Home, Settings, Notifications (#55 §2, §3, §10)
- Sign-in card: clear student / teacher / tutor entry, friendly error messages, version + What's new link.
- Home: "Up next" card with one-click start/resume; calendar widget restyled to match Scheduler v2;
  XP / streak / recent scores / weak tags; empty state for new students.
- Settings sections + search; appearance preview before apply; notifications read/unread + Mark all read;
  What's new view styled to match.

## Phase 5 — Runner, question types, tools (#55 §4, §5, §7)
- Runner chrome trimmed; navigator shows answered / flagged / unanswered (shape + colour).
- Calm timer with last-minutes warning; `?` shortcuts overlay; autosave indicator (Saved / Saving… / Offline).
- Correct/incorrect feedback animation (reduced-motion aware, never colour-only).
- `qt-*` audit: spacing, inputs, feedback colours via tokens; DnD types touch + keyboard; ptable/tables scale;
  formula input sub/superscript preview + hint; one hint/worked-steps panel style.
- Tools: one panel style, remember position/size, don't cover the question on small screens; read-aloud state.

## Phase 6 — Game modes, results, print (#55 §6, §8)
- Shared mode shell, mode-picker cards (description, difficulty, time).
- Shared end-of-round summary (score, accuracy, XP, missed questions to review).
- Results: score summary, per-question review, per-tag chart; teacher comments prominent; print/export cleanup.

## Phase 7 — Admin/teacher tools (#55 §9)
- Admin nav grouped: Classes, Library/Bank, Builder, Grading, Live, Stats, Settings.
- Builder live preview + validation messages; grading keyboard flow + done status;
  stats charts/filters/tnum; projector-friendly Live; undo toasts + clear confirm dialogs for destructive actions.

## Phase 8 — Platform (#55 §11–§14)
- Skeletons everywhere data loads; consistent error banner + retry; offline/sync state, queued submissions.
- PWA icon/splash/offline page; SW update promptness; lazy-load heavy views and qt CSS.
- a11y sweep (axe on main screens, both themes); 44px targets; no horizontal page scroll.
- e2e for sign-in, practice, a game mode, admin builder, grading.

## Phase 9 — Release
- `SITE_VERSION` / package.json → 8.0.0; `changelog/8.0.0.md`; `changelog/index.json`.
- If any phase changed `apps-script/Code.gs`: raise `BACKEND_VERSION` and Code.gs `VERSION`.
- Update docs/old/DESIGN.md and docs/old/chem-scheduler-design-system.md.
- Full `npm run test:all`. Open PR (title per CLAUDE.md), body "Closes #54, Closes #55".
- Report: GAS redeploy needed?, Discord changes?, anything else.

## Log
(Each phase appends: what was done, anything deferred, backend impact.)
- Phase 0: added event pastel, grid-line, segmented-control tokens (light + dark) and `.seg`, `.toggle-pill`,
  `.btn--create`, `.ev-chip`, `.skel`, `.tip`, `.tnum` to css/base.css; contrast tests for the new pairs. No backend impact.
- Phase 1: shell refresh (grouped date controls, segmented views, gear quick-switch menu holding Policies/Feed/All apps,
  nav at top of sidebar, toggle-pill filters, primary Create, tutor rows with hours bars, ultra-light grid lines).
  User then asked for a full redesign: plan rewritten as R1–R3.
- R1: icon rail, command bar (date-jump title, segmented views, search, Create, gear menu), Up-next strip + week stats,
  filter bar (pills + tutor chips with hours rings), docked inspector (testid csa-pop), month with lane-packed spanning
  banners, pastel events, open (dashed) vs booked (filled + check) badges, per-day coverage meter; week all-day banners.
  Next: R2. (The scratch screenshot helper `_shot.mjs` is gone: set `CW_SHOTS_DIR` to save screenshots from `student-layout.test.mjs`, and CI keeps failure screenshots and traces through `captureFailure()` in `test/e2e/helpers.mjs`.)
- Fix: your Google photo now shows in Chem Scheduler (header menu button, menu header, your tutor chip); csListAll
  returns me.picture (**Code.gs change: redeploy + raise BACKEND_VERSION in Phase 9**). Rail widened so "Assignments" fits.
- R2: Tutors view (rows = tutors, columns = days, event banners, hours per tutor, add-slot in empty cells; key U),
  Ctrl+K command palette (views, today, create, dates like "Dec 15", students, tutors; also in the profile menu),
  month quick actions (+ open slot, − block off day), taller week grid (64px/hour), sticky all-day banners,
  hatched open blocks. Next: R3.
- R3: student page v2 ("Open times" / "My sessions" segmented tabs with upcoming count, "Your next session" card,
  **Add to calendar (.ics)** on sessions, spanning event banners, dashed open slots with a Book pill, solid
  "You · topic" blocks, skeleton loading, optimistic cancel with rollback); arrow-key day navigation in month;
  month rows grow instead of hiding badges; new e2e covering banners, pills, palette, Tutors view, arrows, block-off.
  Chem Scheduler v2 is complete. Next: Phase 4.
- Phase 4: sign-in card with Student / Admin tabs, field-level sign-in errors, version + What's new link;
  first-run welcome on Home; home 7-day strip restyled like Scheduler v2; notifications keep read/unread state with
  Mark all read and per-item read; settings popover grouped (Display, Reading, Colour). Testing deferred to the end
  (user request: finish coding, then test everything).
- Phase 5: calm timer (whole minutes until the last 5, then mm:ss + warning); save state always visible
  (Saving… / Saved / Offline — will sync). Audit: runner already had the `?` shortcuts overlay, navigator states with
  labels, and DnD question types already have keyboard/touch paths (move buttons, group menus, pointer drag).
- Phase 6: end-of-round summary adds accuracy and a "Review N missed questions" list; each opens Study at that
  question (runner accepts `index`). Results already had score, per-question review and the By-topic breakdown.
- Phase 7: admin sidebar regrouped (Dashboard · Classes: Classes, Accommodations, At-risk · Library and builder:
  Library, Builder, Question bank, Tags, Import · Grading and live: Grading, Live monitor · Settings); Live monitor
  **Projector mode** (large type, full screen, student emails hidden). Builder preview, grading flow, undo/confirm
  dialogs already existed and were left as they are.
- Phase 8: app-wide offline / back-online notices. Audit: the service worker already updates at once (skipWaiting
  + reload), works offline, and question-type CSS is lazy-loaded; PWA icons are fine (no maskable icon: the logo has
  no safe-zone padding). Full test run happens in Phase 9.
- Follow-up (still 8.0.0): student test page rebuilt as an exam console with a lab-notebook layer (split screen,
  paper prompt side, element-tile number, centred timer with Hide, bottom bar with the question map); builder canvas
  (title bar, foldable setup, rendered question peeks with the key, three-block editor, live Student view, icon-rail
  sidebar); multipart parts as 3A/3B. No backend change.

## 8.1.0 (shipped): the open-issues milestone

One release (minor, backend redeploy required) that closed every open issue. Version `8.1.0`, notes in `changelog/8.1.0.md`,
backend `VERSION` / `BACKEND_VERSION` 8.1.0. Feature backend modules were written as separate `apps-script/<Feature>.gs`
files during development and folded into the single `apps-script/Code.gs` at release, so teachers still paste one file.
New backend pieces: triggers `cspSendReminders` (hourly) and `guardianDigestRun` (daily 07:00), installed by `setup()` /
`setupTriggers()`, and the scope `classroom.guardianlinks.students.readonly`.

| Area | Issues | What shipped |
|---|---|---|
| Chem Scheduler | #57 #58 #65 #67 #76 #93 | Any start and end time, preset locations, polish and edge-case fixes, older-backend notice, then recurring sessions, waitlist, session notes, volunteer hours, reminders, tutor workspace |
| Question types | #82 #83 #84 #85 #86 | Stoichiometry, percent composition and empirical formulas, measurement and lab skills, trends/polarity/IMF, Sketch (11 new types) plus Show your work |
| Test console and builder | #59 #60 #61 #68 #94 | Lab-notebook polish, phone and tablet layout fixes, restored layout tests (`console-layout`, `builder-layout`), accessibility sweep, comfort options |
| Teachers | #72 #73 #89 #90 #88 #75 #77 #74 #81 | Mastery and adaptive practice, item analysis, gradebook, unit planner, command palette, live sessions, guardian updates, lab notebooks, 3D explorer |
| Students | #91 #92 #80 | Study hub, better feedback after tests, portfolio and growth report |
| Design | #64 #66 #87 | Dark mode and accent audit, sign-in tabs check, unified design system (`/styleguide`) |
| CI and docs | #62 #63 #97 #69 | One CI run per push, failure screenshots and traces, sharded e2e, these docs |

Details of each module are in `docs/ARCHITECTURE.md` ("8.1.0 modules"); setup steps for the new triggers are in `DEPLOYMENT.md`.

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
| 1 | Scheduler v2: shell (sidebar, header, nav, filters, Create) | todo |
| 2 | Scheduler v2: calendar content (banners, pastels, slots, quick-add) | todo |
| 3 | Scheduler v2: mobile, a11y, roles, states, extras + e2e | todo |
| 4 | App: landing, home, settings, notifications, What's new | todo |
| 5 | App: practice runner, question types, tools | todo |
| 6 | App: game modes, results, print/export | todo |
| 7 | App: admin/teacher tools | todo |
| 8 | Platform: loading/errors/offline, PWA, SW, perf, a11y sweep, e2e | todo |
| 9 | Release 8.0.0: version, changelog, docs, PR (#54, #55), deploy notes | todo |

## Phase 0 — Shared tokens and components (#55 §1, feeds #54)
- `css/base.css`: event pastel tokens (holiday `#FEF3C7/#92400E`, exam `#FEE2E2/#991B1B`, plus info/other) with dark equivalents.
- Tutor accent palette (8 colours) as tokens, AA in both themes; extend `test/unit/v2-contrast.test.mjs`.
- Ultra-light grid line tokens (`--grid-line` `#E2E8F0`, `--grid-line-soft` `#F1F5F9`) + dark.
- Shared components: `.seg` segmented control (track `#F1F5F9`, white active card), `.toggle-pill`, `.btn--create`,
  `.badge`, `.tooltip`, skeleton variants (block, text line, calendar cell). Focus rings, 44px touch targets.
- `.tnum` utility; apply tabular-nums to scores, timers, XP, leaderboards, tables.
- Primary brand accent stays teal/navy (`--brand-teal-ink` for actions) — one primary action colour app-wide.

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
- Update docs/DESIGN.md and docs/chem-scheduler-design-system.md.
- Full `npm run test:all`. Open PR (title per CLAUDE.md), body "Closes #54, Closes #55".
- Report: GAS redeploy needed?, Discord changes?, anything else.

## Log
(Each phase appends: what was done, anything deferred, backend impact.)
- Phase 0: added event pastel, grid-line, segmented-control tokens (light + dark) and `.seg`, `.toggle-pill`,
  `.btn--create`, `.ev-chip`, `.skel`, `.tip`, `.tnum` to css/base.css; contrast tests for the new pairs. No backend impact.

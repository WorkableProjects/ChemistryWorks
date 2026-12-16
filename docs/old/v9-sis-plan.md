# ChemSIS 9.0.0 — phased plan

ChemSIS is a student information system for the ChemistryWorks family, modelled on Aeries (the district SIS) but
simpler, clearer and built on the ChemWorks / Chem Scheduler design system. It is the **third app** in the teacher
launcher, next to ChemWorks and Chem Scheduler, and a third card on the student home.

ChemSIS is a **tutoring-only view**. Its percent and letter look like Aeries on purpose, so students recognise them,
but nothing in ChemSIS is an official grade and nothing is posted to Aeries or Google Classroom.

Each phase is sized for one Claude session (Opus plans, Sonnet/Haiku subagents code, as in `docs/old/delegation/`).
Every phase ends with `npm test` and the e2e files it touches green, a commit and a push. The version stays 8.0.0
until Phase 11; the bump to 9.0.0 and the changelog happen once, at the end.

To continue: "Continue ChemSIS, Phase N" (see the status column).

| # | Phase | Status |
|---|-------|--------|
| 0 | Data contract, seed data, grade tokens, logo | done |
| 1 | Grade engine (`js/lib/sis/grade.js`) | done |
| 2 | Chem Scheduler attendance (prerequisite) | done |
| 3 | Backend: SIS sheets, adapters, merge, actions, cache | done |
| 4 | Launcher card, routing, `sis` shell, teacher Home | done |
| 5 | Gradebook grid (read) | done |
| 6 | Gradebook editing, Gradebook setup, audit log | done |
| 7 | Assignments page and Tutoring attendance page | done |
| 8 | Student profile (staff view) | done |
| 9 | Student pages: Dashboard, Gradebook details, what-if, tutoring, profile | done |
| 10 | Notifications, Reports/print (incl. topic reports), polish, a11y sweep | done |
| 11 | Release 9.0.0: version, changelog, docs, PR | done |

---

## 1. Decisions (settled with the owner, Dec 10 2026)

| Topic | Decision |
|---|---|
| Placement | Separate third app. Card `app-sis` in `js/views/apps.js` (`?admin=true&app=sis`) and card `app-sis` on the student home (`?view=sis`). Not added to the Bohrified launcher. |
| What the grades are | Tutoring-only. Percent + letter, Aeries style. Never synced anywhere official. |
| Who signs in | Mrs. Ponce and the peer tutors (PTs are admins: full staff access), and students (their own record only). No parents. |
| Classes | Every class in ChemistryWorks (`Classes` sheet). |
| Categories | Mrs. Ponce's real categories (below), weighted. **One set for every class**: same categories, same weights, same assignments. An assignment's category is set once and applies to every class. |
| Uncategorized work | Every assignment shows up in ChemSIS as soon as it exists, but it **counts toward no grade until staff give it a category**. There is no automatic default. |
| ChemistryWorks results | **All** ChemistryWorks assignments flow in. Unreleased scores are visible to staff only and never count. When a tutor releases a score in ChemistryWorks, it appears in ChemSIS **right away** and, once the assignment has a category, moves the assignment, its category and the overall grade. |
| Manual work | Tutors and the teacher can add assignments that aren't in ChemistryWorks (paper worksheets, CERs, notebook checks) and enter scores by hand. |
| Missing work | Counts as 0 once the due date has passed. Before that it is "Not turned in" and does not count; an explicit staff `missing` code shows "Missing" and counts as 0 immediately, even before the due date. |
| Terms | Semesters, from the BUSD 2026–27 calendar (below). One sheet = one semester. |
| Letter scale | A+ through F with the cutoffs below. Letter comes from the **exact** percent; displayed percent is **truncated** to 2 decimals (never rounded). |
| Colors | The existing grade colors in `css/base.css` (`--grade-a` … `--grade-f`) color the **letter only**, never the percent text. Plus/minus letters get new lighter/darker shades. Assignment score cells are tinted by the letter band their percent falls in. |
| Tutoring attendance | Marked in Chem Scheduler: Present, Late, Absent / no-show. Any peer tutor can mark it (not only the session's tutors). Booked students only, no walk-ins. Shown beside the grade, **never** part of it. |
| Student features | What-if calculator; "Next tutoring session" card. |
| Notifications | In-app only (the existing ChemistryWorks bell). No email, Slack or Discord. |
| Student profile | Name, email, classes with period number, accommodations (from the `Accommodations` sheet), tutor-only notes. |
| Topic reports | Printable "Assignments by topic" report in the Aeries Student Assignments layout, one topic per page. A topic is an existing ChemistryWorks question tag. Built only from data ChemistryWorks and ChemSIS already hold: no new fields, no new sheets. |
| Release | 9.0.0 (new app and backend changes). Logo: a new sibling flask mark. |

**Dropped from the first draft** because of these decisions: the term-marks / "post to report card" wizard (nothing
official is posted), the least-privilege tutor role (PTs are admins), parent access, weekly email digest, Discord posts.

### Grading categories

From Mrs. Ponce's syllabus. Weights are on the five leaf categories; the two groups are for display.

| Group | Category | Weight |
|---|---|---|
| Assessments (55%) | Unit Tests | 35% |
| | Quizzes | 20% |
| Labs (30%) | CERs/Projects | 20% |
| | Labs/Activities | 10% |
| — | Notebook/Engagement/Practice | 15% |

**One gradebook setup for all classes.** Every class in ChemistryWorks uses the same categories, weights and
assignments. Staff edit them once in Gradebook setup (which refuses to save unless the five weights total 100%), and
the change applies to every class.

**Category before grade.** A new ChemistryWorks assignment (or a manual one saved without a category) appears in
ChemSIS immediately with a **Needs category** chip. Its scores are visible to staff, but it is left out of every
category and the overall grade, and students see it as "Not counted yet". Once staff pick a category, it counts in
every class at once. Staff Home shows a count of assignments that need a category, and the Assignments page can
filter to them. There is no automatic default category.

**How students see categories.** The Totals table follows the syllabus layout (see §7, Gradebook details): group
headings for Assessments and Labs, the categories under them, and Notebook/Engagement/Practice on its own.

### Semesters (BUSD 2026–27, grades 9–12)

| Semester | Id | Dates |
|---|---|---|
| Semester 1 | `s1` | Aug 6 – Dec 18, 2026 |
| Semester 2 | `s2` | Jan 11 – Jun 3, 2027 |

**One sheet = one semester.** On Dec 18 Semester 1 ends and the teacher moves to a new sheet (same setup) for Semester 2,
so there is no term picker and no "Year" view. The sheet's active term is the `term` setting (`s1`, `s2`, or blank = by
date); by date it is the semester containing today, and in the winter gap (Dec 19 – Jan 10) or after the year it is the
most recent one that has ended. Work counts when its **due date** falls inside the active term (undated work counts).
The command bar shows the term read-only ("Semester 1 · Aug 6 – Dec 18", then Current with days left in the last 14
days, Ended Dec 18, or Starts Jan 11); after the end Home tells staff to start a new sheet. The term list lives in a SIS
setting so next year's calendar is a settings change, not a code change. District holidays already go into Chem
Scheduler's `CalendarEvents`; ChemSIS doesn't need them.

### Letter scale

Half-open ranges on the exact percent:

| Letter | Exact percent |
|---|---|
| A+ | ≥ 100 |
| A | 93 ≤ p < 100 |
| A- | 90 ≤ p < 93 |
| B+ | 87 ≤ p < 90 |
| B | 83 ≤ p < 87 |
| B- | 80 ≤ p < 83 |
| C+ | 77 ≤ p < 80 |
| C | 73 ≤ p < 77 |
| C- | 70 ≤ p < 73 |
| D+ | 67 ≤ p < 70 |
| D | 63 ≤ p < 67 |
| D- | 60 ≤ p < 63 |
| F | < 60 |

Display: `Math.floor(p * 100) / 100` shown with two decimals, so 92.995% shows **92.99%** and earns **A-**; 89.999%
shows 89.99% and earns B+. The percent and the letter therefore always agree. Floating-point care: compute from
integer-scaled sums where possible and add the unit tests listed in Phase 1 (92.995, 89.999, 99.999, 100, 59.999).

---

## 2. Aeries reference (what we copy, what we fix)

From the owner's screenshots and Aeries' own support docs (support.aeries.com) and API v5 docs:

- **Teacher Home**: left nav (Pages / Reports / Favorites, "Filter Navigation"), a widget page whose first widget is
  **Class Summary** (Per, Term, Course, Room, Gradebook, Total Students, Website, Meeting).
- **Gradebook**: students × assignments grid with Perc and Mark columns. Categories have a code, description and
  percentage of grade (must total 100%). Assignments have description, category, date assigned, date due, "# correct
  possible" and points possible, grading-completed and visible-to-parents flags. Codes: NA (not counted, not missing),
  TX (not counted, shown missing); blank on a completed assignment counts as missing; score above max = extra credit.
  Keyboard: Enter/arrows move between students, Tab between assignments. Trend graph needs 10+ assignments.
- **Student Profile** (staff and student): header, tabs, Class Summary row (Per, Course, Room, Gradebook, Mark, Trend,
  Missing Assignment in bold red, Past 5 Days attendance, Website, Meeting, Last Updated).
- **Student Dashboard**: one card per class: course – term, teacher, room, letter + %, missing count, last updated.
- **Gradebook Details**: course/term picker, "Show only missing assignments", Print; table of #, description,
  category, score, # correct, %, comment, completed, due, grading complete; Totals table (category, % of grade,
  points, max, %); score-band color legend.
- **Mobile app**: what-if calculator (edit, drop or add hypothetical scores; nothing saved).

What users complain about (Capterra and App Store reviews, student newspapers): too many clicks, labels like
"Grading Complete TRUE/FALSE" that two district guides read in opposite ways, a "Last Updated" stamp that changes when
nothing did, an app rated about 1.5/5, attendance that needs a separate seating chart, and missing work hidden during
grade lockouts.

ChemSIS answers: everything on one screen per job, plain labels ("Graded", "Not graded yet", "Not released"), a
"Last updated" that names what changed, one responsive layout instead of a separate app, attendance marked in one
place (Chem Scheduler), and missing work always visible.

Aeries doesn't publish its weighted-grade or rounding math, so the rules in §5 are ours.

---

## 3. App, roles and access

**Launcher.** `js/views/apps.js` gets a third `card('sis', …)`: "ChemSIS — Gradebook, students and tutoring
attendance". `js/app.js` adds `sis: () => import('./views/sis/index.js')` for staff and
`sisstudent: () => import('./views/sis/student/index.js')` for students, with `app=sis` and `view=sis` URL handling
next to the existing `app=cs` lines. The student home (`js/views/home/index.js`) gets a second `.cs-app` card in the
`home-apps` nav: "ChemSIS — Your grades and tutoring".

**Roles.**

| Role | Who | Check | Can |
|---|---|---|---|
| Staff | Mrs. Ponce and peer tutors | Admins sheet, **or** Schedulers role `owner` / `tutor` | Everything in ChemSIS |
| Student | Signed-in Google user | Existing student token (`verifyStudent_`) | Read their own record only |

Students reach ChemSIS only through a narrow `sisMyRecord` action on a student allow-list (`SIS_STUDENT_ACTIONS_`, same
pattern as `CS_STUDENT_ACTIONS_`). The reply is built from the token's email; a client-supplied email is ignored.

**Privacy (high level, not legal advice).** Grades are education records. Keep: every score change and override in
`SisAudit` (who, when, old, new, reason); tutor-only notes never in any student reply; no screen that lists other
students' names beside scores in a student view; development and e2e on seeded fake data. Mrs. Ponce decides who is on
the Admins and Schedulers sheets.

---

## 4. Data: three read-only adapters, one merged record

ChemSIS lives in the same Apps Script and Google Sheet as ChemWorks and Chem Scheduler. It adds a `sis*` action family.
It **reads** ChemistryWorks and Chem Scheduler data and **never writes** to their sheets.

```mermaid
flowchart LR
  subgraph CW[ChemistryWorks]
    A1[Assignments and tests]
    A2[Student results]
    A3[Classes and students]
    A4[Accommodations]
  end
  subgraph CS[Chem Scheduler]
    B1[Slots]
    B2[Bookings + attendance]
  end
  subgraph SIS[ChemSIS sheets]
    C1[SisGradebooks]
    C2[SisItems]
    C3[SisScores]
    C4[SisNotes]
    C5[SisAudit]
  end
  A1 & A2 --> AD1[cwAdapter]
  A3 & A4 --> AD3[rosterAdapter]
  B1 & B2 --> AD2[csAdapter]
  AD1 & AD2 & AD3 & C1 & C2 & C3 & C4 --> M[merge by lower-cased email]
  M --> G[grade engine]
  G --> CACHE[(cache per class)]
  CACHE --> T[Staff views]
  CACHE --> S[Student view: own record]
```

**Merge key:** lower-cased, trimmed email, the key the repo already uses for admins, accommodations and bookings.

### What comes from where

| Source | ChemSIS takes | Writes stay with |
|---|---|---|
| ChemistryWorks | The class's assignments (title, dates, linked test) and each student's result and status on each one, using the existing status logic (`getAssignmentStatus_`). Released vs. not released is respected. For topic reports only: the test's question tags (`q.tags`, names from the `Tags` sheet) and each submission's per-question points (`Detailed Responses`, `Grades`). | ChemistryWorks |
| Roster data we already have | Student name, email, photo, classes and period; accommodations | ChemistryWorks |
| Chem Scheduler | Sessions (time, tutor, location, title) and each booking's student, class and attendance | Chem Scheduler |
| ChemSIS itself | One gradebook setup for all classes (categories, weights, semester dates), the category of each assignment (shared by every class), manual assignments and their scores, overrides with reason, special codes, tutor-only notes, audit log | ChemSIS |

The ChemistryWorks mapping is kept deliberately high level here; the exact fields are pinned in Phase 0's data
contract (`docs/ARCHITECTURE.md` → "ChemSIS").

### New sheets (created by `getSheet_`, so older Sheets upgrade on first use)

| Sheet | Columns |
|---|---|
| `SisGradebooks` | One row for all classes: categoriesJson (`[{ id, group, name, weight, order }]`, `group` blank for Notebook/Engagement/Practice), termsJson, term (`s1` / `s2` / blank), missingZero (true), updatedBy, updatedAt |
| `SisItems` | id, title, categoryId (blank = needs category, not counted), pointsPossible, assignedAt, dueAt, source (`manual` / `cw`), cwKey (the ChemistryWorks test the class assignments share), released, createdBy, createdAt. No classId: an item applies to every class |
| `SisScores` | itemId, email, points, code (`excused` / `missing` / blank), comment, isOverride, reason, updatedBy, updatedAt |
| `SisNotes` | email, note, by, at (staff only) |
| `SisAudit` | time, by, action, target, old, new, reason |

A ChemistryWorks assignment gets a `SisItems` row (`source: cw`, blank category) automatically the first time the
adapter sees it. One row covers that assignment in every class (matched on the test it uses), so setting its category
once sets it everywhere. Its scores are **not** copied: they're read live. A staff edit to a linked score writes an override row in `SisScores`; the
cell shows an override marker and **Revert to ChemWorks score**. Regrades in ChemistryWorks keep flowing through unless
an override masks them.

**Released.** A ChemistryWorks score counts and is visible to the student only when it is released in ChemistryWorks
(`Released At` set). Manual items have their own `released` flag (default on). Unreleased scores show to staff with a
"Not released" chip.

### Backend actions

| Action | Who | Reply |
|---|---|---|
| `sisGetClass { classId }` | Staff | Roster, items, scores, category and overall results, attendance per student |
| `sisGetStudent { email, classId? }` | Staff | One student across their classes, plus notes and accommodations |
| `sisMyRecord {idToken}` | Student | Their own classes, released items only, grades, next booked session; no notes |
| `sisTopicReport { classId, tagIds, email? }` | Staff | Topic report rows (§7) for one student, or every student in the class when `email` is left out |
| `sisMyTopicReport { idToken, tagIds }` | Student | Their own topic report rows; released items only, no notes |
| `sisSaveGradebook`, `sisSaveItem`, `sisDeleteItem`, `sisSaveScores` (batch), `sisRevertScore`, `sisSaveNote` | Staff | Locked writes, each logged to `SisAudit` and `Log` |

Add the write actions to the `batch` allow-list so the grid saves in one round trip.

**Cache.** One merged payload per class and term in `CacheService` (120 s like the other lists), keyed with a
version stamp that every write to a source or SIS sheet bumps, so a release in ChemistryWorks shows up "right away"
(on the next load or the grid's 30 s poll while open). Respect the existing ~90,000-character cache guard; split per
student when a class is bigger. Student data is never cached across students. Phase 3 measures real read times on a
seeded 36-student class before the UI depends on them.

---

## 5. Grade rules (`js/lib/sis/grade.js`)

One pure module, used by the staff grid, the student page and the what-if calculator. `Code.gs` carries a mirrored copy
checked against the same JSON fixtures, so all three agree.

1. **Counted items** for a student in the active term: items **with a category** that are released and scored, plus missing
   items with a category whose due date has passed (as 0). Not counted: no category yet, unreleased, not yet due and
   not turned in, `excused`.
2. **Category percent** = earned ÷ possible over counted items in that category. Extra credit: points above possible
   count (an item with 0 possible is pure extra credit).
3. **Overall** = Σ(weight × category %) ÷ Σ(weights of categories that have counted items). An empty category is left
   out and the rest re-weighted, so a term with no labs yet isn't dragged down. The Totals table shows which
   weights are active.
4. **Letter** from the exact overall percent (§1 table). **Displayed percent** truncated to 2 decimals.
5. **Missing cost** (staff and student): the overall the student would have with that item at 100%, e.g. "Turning in
   CER 3 would raise you to 88.41% (B+)". Shown in Gradebook details and the staff views, not on the student
   dashboard.
6. **What-if** (student): edit, drop or add hypothetical scores; same engine; never saved; a banner says so.
7. **Trend** (staff profile only): running overall after each graded item, as a small line.

Phase 1 unit tests must cover: item with no category ignored, empty category, all items excused, extra credit over 100% (A+), missing before and after
due, unreleased item ignored, category weights not totalling 100 (rejected), and the boundary values 100, 99.999,
93, 92.995, 89.999, 60, 59.999.

---

## 6. Chem Scheduler prerequisite: attendance (Phase 2)

Bookings are only `booked` or `cancelled` today (`CS_BOOKING_HEADERS` ends at `cancel_reason`). Add:

- Bookings columns `attendance` (`present` / `late` / `absent` / blank), `attendance_by`, `attendance_at`.
- `csMarkAttendance { bookingId, attendance }` and a bulk form `{ slotId, marks: [{ bookingId, attendance }] }`.
  Allowed for any Schedulers `owner` or `tutor` (any peer tutor, not only the session's tutors). Only for bookings
  that aren't cancelled, and only once the session has started.
- In the Chem Scheduler inspector: each booked student with a three-way segmented control (Present / Late / Absent)
  and **Mark all present**. No walk-ins: only booked students appear.
- "No-show" in ChemSIS = a booking marked `absent`. Cancelled bookings show as "Cancelled", not as attendance.

Chem Scheduler stays the only place attendance is written. Raise `BACKEND_VERSION` and `VERSION` in `Code.gs` at release.

---

## 7. Pages

All pages use one responsive layout (no separate mobile app). Under 720 px the grid becomes a per-student card list,
like `.cs-agenda`.

### Staff (Mrs. Ponce and peer tutors)

| Page | Shows (Aeries equivalent) | ChemSIS does it better by |
|---|---|---|
| **Home** | Class Summary table: Period, Class, Students, Class average (letter colored), Missing, Tutoring this week, Gradebook link (Teacher Home) | An **Assignments need a category** banner with a count and a link to the filtered Assignments page; a **Needs attention** strip above the table: 2+ missing, letter dropped a band in 7 days, Chem Scheduler's existing at-risk rule (`atRiskCount` low scores in the last `atRiskWindow` submissions), 2+ no-shows this semester. No banner, no "Refresh now" |
| **Gradebook** | Students × items, Overall %, letter, per-item class average, legend (Gradebook grid) | Sticky header row and name column; header shows title, due date, points, category chip and source glyph (ChemWorks / manual); cells tinted by letter band with icon+text for Missing, Excused, Not released, Override; spreadsheet keys (arrows, Tab, Enter, type to overwrite, Esc, Ctrl+Z, fill down into blanks only); right-side **inspector** for comment, code, history and "Revert to ChemWorks score"; grading-period indicator; category filter with a visible "Filtered" chip |
| **Gradebook setup** | Gradebook options, categories, marks | One page, shared by every class: categories in their groups with a live weight meter that blocks save off 100%; missing-counts-as-0 switch; semester dates; the letter scale (read-only for 9.0) |
| **Assignments** | Add assignment, Scores by assignment | One list for all classes of ChemWorks and manual items with source badge, category, due date, released state; a **Needs category** filter (on by default when any exist) with a category picker on each row and bulk "Set category"; manual item form (title, category, points, due); per-item scoring view with "Only missing" filter and fill-blanks |
| **Tutoring** | Attendance (by class) | Read-only: sessions × students for a class and the semester, Present / Late / No-show / Cancelled with icon+text, totals; **Mark in Chem Scheduler** deep link |
| **Student profile** | Student Profile + Class Summary row | Header: name, email, photo; classes with period, letter and %; missing list with cost; last 5 tutoring sessions (instead of Aeries' M–F strip); trend line; accommodations; tutor-only notes |
| **Reports** | Reports tab, Student Assignments print | Printable: **assignments by topic** (below), missing-work list per class, grade distribution by letter, tutoring attendance vs. grade; via `css/print.css` and CSV |

### Students (own record only)

| Page | Shows (Aeries equivalent) | Better by |
|---|---|---|
| **Dashboard** | One card per class: class and period, teacher, letter (colored) + %, missing count, "Updated 2h ago: Quiz 4 scored" (Student Dashboard) | Missing count links straight to the filtered list; **Next tutoring session** card with time (`.cs-time`), tutor reveal rules from Chem Scheduler and a **Book a session** button |
| **Gradebook details** | Grading-period indicator, items table, Totals by category, "Only missing", Print (Gradebook Details) | Grouped Totals table in the syllabus layout (below); plain labels instead of Grading Complete TRUE/FALSE; score cells tinted by letter band; missing cost line per missing item; **What-if** mode with a persistent "Practice: nothing is saved" banner and Reset; **Print by topic** (their own topic report, below) |
| **Tutoring** | Attendance page | Their sessions with date, tutor, status; semester totals |
| **Profile** | Student Info | Name, email, classes with period, accommodations (read-only). No tutor notes |

Unreleased ChemistryWorks items never appear in any student reply or page. Items with no category yet appear to
students with a "Not counted yet" label.

### Totals table (Gradebook details, staff student profile, print)

Aeries' Totals table, laid out like the syllabus. The two group headings are **display labels only**: the largest
text in the table, with their combined weight, and no points or grade of their own. Each category sits under its
heading with its percent of grade, then the student's points, max, percent and letter. Notebook/Engagement/Practice has
no heading and sits on its own row at the heading level. The Total row ends the table.

| Category | Perc of grade | Points | Max | Perc | Grade |
|---|---|---|---|---|---|
| **Assessments (55%)** | | | | | |
| &nbsp;&nbsp;Unit Tests | 35.00% | 126.80 | 134 | 94.62% | A |
| &nbsp;&nbsp;Quizzes | 20.00% | 48.00 | 50 | 96.00% | A |
| **Labs (30%)** | | | | | |
| &nbsp;&nbsp;CERs/Projects | 20.00% | 37.00 | 40 | 92.50% | A- |
| &nbsp;&nbsp;Labs/Activities | 10.00% | 30.00 | 30 | 100.00% | A+ |
| Notebook/Engagement/Practice | 15.00% | 85.00 | 100 | 85.00% | B |
| **Total** | | | | **93.56%** | **A** |

(Example numbers.) Group headings use `--font-display` at the largest table size; category names are indented one step
(`--space-4`); every number is IBM Plex Mono with `tabular-nums`, right-aligned, Perc truncated to 2 decimals; the
Grade column is a `sis-grade` letter chip in its grade color. A category with no counted items shows "—" in Points,
Max, Perc and Grade and a "Not counted" note, matching the re-weighting rule in §5. On phones the table stacks into
cards that keep the same grouping. The table is built from `categoriesJson` (`group` and `order`), so a renamed or
regrouped category needs no code change.

### Assignments by topic report

The Aeries **Student Assignments** printout (header, one row per assignment, a comment line under a row, a category
totals table at the bottom), but filtered to one **topic**. A topic is a ChemistryWorks question tag ("Moles",
"Bonding"), the same tags students already see in **By topic** and Skills. Nothing new is stored: every field comes
from ChemistryWorks or the ChemSIS sheets above, and anything Aeries prints that we don't have is left off.

**Who and where.**

| From | Report | Scope |
|---|---|---|
| Staff Reports page | Student × topic | One student, one class (the sheet's semester), one or more topics |
| Staff Reports page | Class × topic | Every student in a class for the chosen topics: a class summary page, then one page per student per topic |
| Staff student profile | Student × topic | **Print by topic** button, class preset |
| Student Gradebook details | Their own | **Print by topic**; released items only |

Pickers: class and a topic multi-select listing only tags used by tests assigned to that class in that
semester (name and color chip on screen; ink only in print). Each chosen topic starts a new printed page.

**Which assignments appear.** A ChemistryWorks assignment for the class whose test has at least one question carrying
the topic (merged tags resolve through `mergedInto`, as in `tags.js`), and whose due date falls in the semester. Manual
ChemSIS items have no questions and no tags, so they never appear (we don't add a topic field to them). Unreleased
items appear on staff copies only, with the "Not released" chip; never on a student copy.

**Header** (Aeries field → ours):

| Aeries | ChemSIS |
|---|---|
| Course – Term – Period | Class name – Semester – Period (`Classes` sheet) |
| Teacher name | Left off (not stored) |
| Report title | "Assignments by topic: Moles" plus the tag description if it has one |
| Student "Last, First" | Student name as stored, and email |
| Grade level | Left off (not stored) |
| Printed date and time | Generated date and time (`.cs-time`) |

**Rows** (same columns and order as the Aeries printout, with plain labels):

| Column | Value |
|---|---|
| # | Running number in the report |
| Category | The item's ChemSIS category, or "Needs category" |
| Assignment | Assignment title |
| Assigned | `opensAt` (or `publishAt`) date |
| Correct | Questions **on this topic** the student got full points on |
| Of | Questions on this topic (in the student's drawn set, for tests that draw a subset) |
| Points | Points earned on this topic's questions (`submissionTagTotals`, teacher grades win over auto points) |
| Max | Points possible on this topic's questions |
| % | Points ÷ Max, truncated to 2 decimals, cell tinted by letter band; blank when Max is 0 |
| Turned in | Submission date, blank if none |
| Due | `dueAt` date |
| Counts | Yes / No: whether the **item** counts toward the ChemSIS grade (§5 rule 1). "No" shows its reason on hover and in CSV: Needs category, Not released, Excused, Not yet due, Closed, Extra attempt |

Status rows use the gradebook's labels with icon + text instead of numbers: **Missing** (past due, not turned in:
Correct and Points 0, Max from the full test; on a draw-a-subset test Max is unknown, so the row shows "—" and is
left out of the totals, with a footnote), **Not turned in** (before due: "—", not totalled), **Excused** ("—", not
totalled). A question still waiting for the teacher is left out of Correct, Of, Points and Max until graded, and the
row gets a "Partly graded" note.

**Comment line** under a row, as in Aeries: the ChemSIS score comment if there is one, else the ChemistryWorks
Teacher Note (student copies: released only). A staff override on a linked score applies to the whole assignment and
has no per-question split, so the row keeps the ChemistryWorks topic points and the comment line says "Override on
whole assignment: 42 / 45 (reason)".

**Totals at the bottom.** The Aeries category table (Category, % of grade, Points earned, Points possible, Perc, Mark)
using the `sis-totals` grouped layout (§7 Totals table), computed by the same grade engine over **only this topic's
rows that count**. The Total row is labelled **"Topic total (not the class grade)"**. A category with no counted rows
on this topic shows "—" and is left out of the weighting, as in §5 rule 3.

Example (fake data, staff copy):

| # | Category | Assignment | Assigned | Correct | Of | Points | Max | % | Turned in | Due | Counts |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Quizzes | Quiz 4: Molar mass | 10/14/26 | 4 | 5 | 8 | 10 | 80.00% | 10/16/26 | 10/16/26 | Yes |
| | *Comment: Check units on #3* | | | | | | | | | | |
| 2 | Labs/Activities | Mole lab check-in | 10/20/26 | 3 | 3 | 6 | 6 | 100.00% | 10/21/26 | 10/22/26 | Yes |
| 3 | Needs category | Moles practice set | 10/27/26 | 7 | 8 | 14 | 16 | 87.50% | 10/28/26 | 10/30/26 | No |
| 4 | Unit Tests | Unit 3 test | 11/02/26 | 0 | 12 | 0 | 30 | Missing | | 11/06/26 | Yes |

**Class summary page** (Class × topic only): one row per student with name, Points, Max, Perc and Mark for the topic
total, and a Missing count; sortable on screen, alphabetical in print. No other student's name ever appears on a
student copy.

**Output.** Print through `css/print.css` (one topic per page, header repeated, no tints: letter band shown as text in
print) and CSV with the same columns plus `email`, `topic`, `countsReason`. Footer on every page: "ChemSIS tutoring
view: not an official grade."

**Build.** `js/lib/sis/topic-report.js` (pure): takes the merged class record, tests and tag store, returns header,
rows, comment lines and topic totals. Reuses `tagIds`, `isReleased` and `submissionTagTotals` from
`js/lib/tag-stats.js` (export `submissionTagTotals`, which is module-private today) and the §5 grade engine for
totals. Code.gs mirrors it for `sisTopicReport` / `sisMyTopicReport`, checked against the same fixtures. Cache per
class, term and topic under the class version stamp; per-question responses are large, so the report reads
`Detailed Responses` only for the class's matching tests and splits per student past the ~90,000-character guard.

---

## 8. Design system

Follow `docs/old/DESIGN.md` and `docs/old/chem-scheduler-design-system.md`: tokens only (no hex outside `base.css` /
`print.css`), Plus Jakarta Sans for the interface, IBM Plex Mono with `tabular-nums` for every score, percent and
date, 4 px grid, light and dark, sentence case, Lucide icons, status always icon + text, no gradients, glows, emoji,
side stripes or uppercase labels. Reuse `.cs-btn`, `.cs-card`, `.cs-table`, `.cs-tag`, `.cs-tabs`, `.cs-empty`,
`.cs-time`, the icon rail and the inspector pattern from Chem Scheduler v2.

**Grade colors.** The letter uses the existing tokens; the percent stays `--text`. Add plus/minus tokens in `base.css`
for light and dark, extend `test/unit/v2-contrast.test.mjs`. Starting values (computed against `--bg-elev`, `--bg`,
`--bg-sunken`):

| Token | Light | Dark |
|---|---|---|
| `--grade-a-plus` / `--grade-a-minus` | `#143797` / `#3260E3` | `#BDD3FF` / `#528DFF` |
| `--grade-b-plus` | `#0F5A2B` | `#8EE4AC` |
| `--grade-c-plus` | `#614A00` | `#F5DD80` |
| `--grade-d-plus` | `#813807` | `#FFC091` |
| `--grade-f-plus` (unused; F has no +/-) | — | — |

Light-theme `--grade-b`, `-c` and `-d` are already at about 4.4:1 on `--bg-sunken`, so there is no room for a lighter
*text* shade. For B-, C- and D- (and dark-theme minus shades) the letter keeps the base ink and the **chip fill** carries
the difference: a lighter `-soft` tint for "−", the standard `-soft` for the base letter, a deeper ink for "+". Phase 0
settles the final values with the contrast test.

**Score-cell tint.** A cell's background is its letter band's `-soft` token; text stays `--text`; status icons sit beside
the number. Never color alone.

**New components (`sis-` prefix).**

| Component | Purpose |
|---|---|
| `sis-grade` | Letter chip (colored) + truncated percent (plain), used everywhere a grade appears |
| `sis-grid` | Sticky gradebook grid, focus cell, edit state, override and source glyphs |
| `sis-score` | Score cell with band tint and icon+text status |
| `sis-weight` | Weight meter in Gradebook setup |
| `sis-totals` | Grouped Totals table (§7): group headings, indented categories, Total row; stacks on phones |
| `sis-spark` | Trend line, SVG with a text alternative |
| `sis-strip` | Last 5 tutoring sessions |
| `sis-inspector` | Right-side score inspector |
| `sis-report` | Printable report page: Aeries-style header, assignment rows with comment lines, `sis-totals` footer, page break per topic |

**Logo.** A sibling of the ChemWorks flask and Chem Scheduler marks: the same glass and liquid, with the liquid line
broken into a three-step bar (a gradebook column) instead of bubbles. Files in `assets/brand/sis/` (mark, dark, mono,
small/favicon, lockup "ChemSIS" with navy "Chem" and teal "SIS"), following the Chem Scheduler logo rules.

---

## 9. Phases

**Phase 0 — Data contract, seed data, tokens, logo.** Write the "ChemSIS" section of `docs/ARCHITECTURE.md` (sheets,
merged-record JSON, action shapes). Seed fixture: 2 classes × 36 fake students, ChemWorks assignments released and
unreleased, manual items, bookings with attendance, tests whose questions carry 3+ tags (one test drawing a subset).
Grade tokens + contrast test. Logo SVGs.
*Done when:* schema and fixture unit tests pass; contrast test covers the new tokens.

**Phase 1 — Grade engine.** `js/lib/sis/grade.js` (+ `scale.js`, `terms.js`): categories, codes, renormalization,
truncation, letters, missing cost, what-if, trend. *Done when:* every case in §5 has a unit test.

**Phase 2 — Chem Scheduler attendance.** §6. *Done when:* backend unit tests for `csMarkAttendance` (roles, cancelled,
before start), e2e for marking in the inspector.

**Phase 3 — Backend.** SIS sheets, the three adapters, merge, `sis*` actions (including `sisTopicReport` and
`sisMyTopicReport`), student allow-list, cache and version
stamp, Code.gs mirror of the grade engine against the shared fixtures. Measure read time on the seeded class.
*Done when:* backend unit tests including "student sees only their own record" and "unreleased never in a student reply".

**Phase 4 — Shell and Home.** Launcher card (`app-sis`), student home card, routes, `sis` shell (rail: Home, Gradebook,
Assignments, Tutoring, Students, Reports, Setup; command bar with the class picker and the grading-period indicator), Home with Class Summary
and Needs attention. *Done when:* launcher contract test updated for three cards; Home e2e.

**Phase 5 — Gradebook (read).** Grid, sticky parts, legend, filters, phone card list. *Done when:* axe scan clean; e2e
for the grading-period indicator and filters.

**Phase 6 — Editing.** Cell entry, inspector, codes, overrides and revert, fill-down, undo, batch save, `SisAudit`;
Gradebook setup page. *Done when:* keyboard e2e; audit unit tests; weight meter blocks a 95% save.

**Phase 7 — Assignments and Tutoring.** Linked + manual list, link picker, item form, per-item scoring; Tutoring page.
*Done when:* e2e: a new ChemWorks assignment appears as "Needs category" and doesn't move any grade; setting its
category once moves the grade in every class; releasing a score in ChemWorks then moves the grade again.

**Phase 8 — Student profile (staff).** Profile, notes, accommodations, trend, missing cost. *Done when:* e2e.

**Phase 9 — Student pages.** Dashboard, Gradebook details, what-if, Tutoring, Profile. *Done when:* e2e for own-record
only, unreleased hidden, what-if never saved.

**Phase 10 — Notifications, reports, polish.** Derived in-app notifications in the existing bell (new score released,
item now missing, attendance marked); Reports and print, including **Assignments by topic** (`topic-report.js`,
`sis-report`, CSV); full a11y sweep at 360 / 768 / 1366 px, light and dark,
`prefers-contrast: more`, reduced motion. *Done when:* full e2e suite green; topic-report unit tests cover: question
with two tags counts in both, merged tag resolves, ungraded question left out, override note, missing on a
draw-a-subset test, manual items never listed, unreleased never on a student copy, totals match the grade engine on
the same rows; e2e prints a Student × topic and a Class × topic report and checks one page per topic.

**Phase 11 — Release 9.0.0.** `SITE_VERSION` and `BACKEND_VERSION` → 9.0.0, `VERSION` in Code.gs, `package.json`,
`changelog/9.0.0.md` (written for teachers, tutors and students; "Backend upgrade required"), front of
`changelog/index.json`, `npm run stamp:version`, `docs/guide.md` ChemSIS section, DEPLOYMENT.md upgrade steps
(redeploy Apps Script, run `setup()`), PR titled `ChemSIS 9.0.0: gradebook, student profiles and tutoring attendance`.

---

## 10. Risks and checks

- **Apps Script read time** on a merged class payload is the biggest unknown; Phase 3 measures it before the UI.
- **Floating point at band edges** (92.995 vs 93): integer-scaled sums plus the boundary tests in Phase 1.
- **"Right away" vs. cache:** the version stamp must be bumped by ChemistryWorks' release paths (`saveGrade` with
  `release`, `releaseAll`) too, or a release waits for the 120 s cache.
- **Tutoring-only, not official:** every page footer and the changelog say ChemSIS grades are for tutoring and may differ
  from Aeries.
- **Topic report read time:** it needs per-question responses, which the class payload leaves out; Phase 3 measures
  `sisTopicReport` on the seeded class too.
- **Untagged tests:** a test with no tagged questions never shows in a topic report. The Reports page says how many
  of the class's assignments have no tags, so staff know what's missing.
- **Next year:** semester dates and the category set are settings; update them each August.

# ChemistryWorks — notes for Claude

## Releases and the changelog (required on every version bump)

Every new version gets its own release notes file. Users read them in **Settings → What's new**.

When you bump the version, do all of these in the same change:

1. Set the version in `js/version.js` (`SITE_VERSION`) and `package.json` (`"version"`). Use semver: patch for fixes, minor for features, major for breaking/backend changes.
2. Create `changelog/<version>.md` (e.g. `changelog/4.2.0.md`) in this format:

   ```md
   # 4.2.0 — YYYY-MM-DD

   Optional one-line summary (e.g. "Backend upgrade required: see DEPLOYMENT.md").

   ## Added
   - ...

   ## Changed
   - ...

   ## Fixed
   - ...
   ```

   Only `#` title, `##` headings, `- ` bullets, paragraphs, `**bold**` and `` `code` `` are rendered. Leave out empty sections. Write for teachers and students, not developers.
3. Add the version to the **front** of `changelog/index.json` (newest first).
4. If the release needs a new `apps-script/Code.gs`, also raise `BACKEND_VERSION` in `js/version.js` and `VERSION` in Code.gs. Otherwise leave them.

`test/unit/changelog.test.mjs` fails if any of this is missing or out of order. If you finish user-facing work without bumping the version, ask whether to bump it.

## Commands

- `npm start` — local server on http://localhost:3000 (`?admin=true`, code `chemadmin`)
- `npm test` — unit tests; `npm run test:e2e` — Playwright browser tests

## Screenshot Suite

When asked for "Screenshot Suite" (ChemSIS screenshots), run `npm run screenshots:sis` (`scripts/sis-screenshots.mjs`). It uses the seed fixture (made-up students, "now" 2026-12-12) at 2x and writes to `docs/screenshots/chemsis-<version>/`:

- `teacher/`: grading (gradebook, inspector with an override reason), mass-grading (Assignments, Grade in bulk dialog), Students list and a student profile.
- `student/`: dashboard grade, Gradebook details, one crop per assignment in `student/assignments/`, and Profile.

Add new screens to the script rather than taking one-off shots. Look at every image before sharing it.

## Pull requests

New PRs are posted to Discord (title plus the start of the body), so make them descriptive:

- Title: version and a plain summary of what changed, e.g. `Chem Scheduler 7.6.0: group sessions, Me too, custom colors, Discord pings`.
- Body: start with a `## What changed` heading, a one-line summary, then bullets that say what teachers, tutors and students will notice, with key terms in **bold**. Put the most important changes first, since Discord cuts the body off.
- Mention if a backend redeploy (`apps-script/Code.gs`) is required.

## GitHub issues

When asked to create issues, make each one ready to implement without more questions:

- **Research first.** Read the relevant code, recent commits, CI runs and open issues before writing. Don't duplicate an open issue; add to it instead.
- **Title:** `(<issue number>) <area>: <plain summary>`, e.g. `(58) Chem Scheduler: preset locations setting for sessions`. The number isn't known until the issue exists, so create it, then rename it with its number right away. Keep the prefix when editing a title. Areas: `Chem Scheduler`, `Test console`, `Builder`, `Backend`, `CI`, `Tests`, `Docs`.
- **Body sections** (leave out ones that don't apply):
  - `## Goal` or `## Problem`: what's wrong or missing, and who notices (teachers, tutors, students).
  - `## Current behavior`: how it works now, with file paths and functions (e.g. `slotForm()` in `js/views/scheduler/admin.js`).
  - `## Proposed changes` / `## To do`: concrete steps as `- [ ]` checkboxes, including edge cases and validation.
  - `## Done when` / `## Acceptance criteria`: testable checks, including which unit/e2e tests to add.
  - Say whether a **backend redeploy** (`apps-script/Code.gs`, `BACKEND_VERSION`) is needed, and the expected version bump (patch, minor or major).
- **Screenshots:** if the user shares screenshots, describe exactly what's wrong in them. Never copy personal details (names, emails) from them into the issue.
- **Labels:** one type label (`Bug`, `Feature`, `Design`, `Task`) plus area labels (`frontend`, `backend`, `ci/testing`, `docs`, `a11y`, `polish`).
- **Milestone:** put polish and fixes in the next release's milestone (e.g. `8.1.0`); big features go in `Roadmap: big features`. Create a milestone if the target release doesn't have one.
- **Big features:** say why it matters, what to build in user terms, which existing code to build on, and guardrails (privacy, teacher approval for anything AI-generated, quotas for Apps Script).
- End every issue with the Claude Code footer. When finished, list the issues to the user with links, grouped by area.

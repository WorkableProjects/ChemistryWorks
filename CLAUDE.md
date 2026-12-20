# ChemistryWorks — notes for Claude

## Agent Routing & Task Check (T3 Code)

At the start of a task, briefly assess its reasoning depth, scope, and workload. For a small, bounded task, keep the check to one line and use the simplest suitable route. For substantial work, recommend a route and ask how I want to proceed before starting or delegating. Never silently switch providers or delegate significant work.

Read efficiently: inspect only applicable instructions, use targeted search to locate relevant files, then read the smallest useful files or ranges and their direct callers/tests. Avoid dumping the repository or reading unrelated, generated, vendor, or lock files. Expand the search only to resolve a concrete gap; keep any handoff to key paths, decisions, and open questions. Prefer one capable agent over multiple agents, and delegate only independent work when parallelism is worth the extra context and coordination.

Choose based on the work, not file count:

- **Claude (Opus / Sonnet / Haiku):** Ambiguous or reasoning-heavy work, architecture, tricky dependencies, and refactors where correctness depends on connecting behavior across files.
- **Antigravity (Gemini 4 Hydrogen):** Breadth and coverage: repo-wide audits, cross-file consistency checks, or visual/UI passes. Use when many independent areas need inspection, not just because a change touches several files.
- **Codex (GPT-6 Luna):** Well-specified, repeatable, high-volume implementation such as scaffolding, boilerplate, migrations, and test generation; split into bounded chunks when that reduces context.
- **Copilot Auto:** Small, bounded changes, quick PR diffs, commit summaries, and second-pass reviews; also a sensible default when the task is straightforward and doesn't need specialized depth or breadth.

When more than one route fits, prefer the least costly route likely to finish correctly; do not assume the largest-context or most powerful agent is best.

## Releases and the changelog (required on every version bump)

Every new version gets its own release notes file. They are **public**: students, families, teachers, tutors and a few developers read them in **Settings → What's new**. Write them for a 9th grader and a parent, not for developers (the commit history and PR are where developer detail goes).

When you bump the version, do all of these in the same change:

1. Set the version in `js/version.js` (`SITE_VERSION`) and `package.json` (`"version"`). Use semver: patch for fixes, minor for features, major for breaking/backend changes.
2. Create `changelog/<version>.md` (e.g. `changelog/4.2.0.md`) in this format:

   ```md
   # 4.2.0 — YYYY-MM-DD

   One or two plain sentences: what this update means for the people using ChemistryWorks.

   ## New
   - **Short name of the feature.** What you can do now, and who it is for.

   ## Improved
   - **Short name.** What got easier, faster or clearer.

   ## Fixed
   - What was going wrong, said the way a user would notice it, and that it works now.

   ## For teachers
   - Only when a teacher has to act (e.g. a one-time Apps Script update, see DEPLOYMENT.md) or a setting only teachers see.
   ```

   Rules:
   - The summary paragraph is required. Use only these four `##` headings, in this order, and leave out empty ones.
   - Only `#` title, `##` headings, `- ` bullets, paragraphs, `**bold**` and `` `code` `` are rendered. Use `code` only for something a person types (a test code, a shortcut).
   - Plain words: no file names, paths, function names, test ids, query-string URLs or jargon (backend, API, cache, service worker, e2e, CI, CSS, refactor, module). Say what people see: "pages open faster", "your choice is remembered on this device". "Apps Script" is fine under **For teachers**.
   - Lead New/Improved bullets with a bold short name. Fold internal-only work (tests, tooling, cleanup) into one **Behind the scenes.** bullet under Improved, or leave it out.
   - Calm and short: usually 3 to 10 bullets of 1 or 2 sentences, no emoji, hype or exclamation marks. Never include real names, emails or student details.
3. Add the version to the **front** of `changelog/index.json` (newest first).
4. If the release needs a new `apps-script/Code.gs`, also raise `BACKEND_VERSION` in `js/version.js` and `VERSION` in Code.gs. Otherwise leave them.

`test/unit/changelog.test.mjs` fails if any of this is missing or out of order, if the summary is missing, if headings are not the four above in order, or if a note uses developer wording (file names, `backend`, `service worker`, `e2e`, query-string links). If you finish user-facing work without bumping the version, ask whether to bump it.

## Commands

- `npm start` — local server on http://localhost:3000 (`?admin=true`, code `chemadmin`)
- `npm test` — unit tests; `npm run test:e2e` — Playwright browser tests

## Updating the Apps Script backend (GAS)

Whenever a change touches `apps-script/*.gs` (and so raises `BACKEND_VERSION` and `VERSION`), end the PR body and your reply to the user with these steps, so the teacher can redeploy. The site warns that the backend is out of date until they do. Fill in what the release adds (new sheets or columns, triggers, permissions, script properties), or say "none".

1. `npm install` (`clasp` is a dev dependency, so it is not a global command).
2. One time per clone: create `.clasp.json` in the repository root (it is gitignored, so a fresh clone never has it). The Script ID is in the Apps Script editor under **Project Settings**:
   ```bash
   printf '{"scriptId":"YOUR_SCRIPT_ID","rootDir":"apps-script"}\n' > .clasp.json
   ```
3. One time per computer: turn on the Apps Script API at script.google.com/home/usersettings, then `npx clasp login`.
4. `npm run gas:push` (pushes every `.gs` file and `appsscript.json`).
5. Deploy a new version on the existing deployment so the `/exec` URL stays the same: in the editor, **Deploy > Manage deployments >** pencil **> Version: New version > Deploy**, or `GAS_DEPLOYMENT_ID=YOUR_DEPLOYMENT_ID npm run gas:deploy`.
6. Check: `<web app URL>?action=ping` answers with the new `version`.

The **Deploy Apps Script** workflow (`.github/workflows/gas-deploy.yml`, run by hand) does steps 4 to 6 when the `CLASPRC_JSON`, `GAS_SCRIPT_ID`, `GAS_DEPLOYMENT_ID` and `GAS_WEB_APP_URL` secrets are set (see DEPLOYMENT.md).

## Screenshot Suite

When asked for "Screenshot Suite" (ChemSIS screenshots), run `npm run screenshots:sis` (`scripts/sis-screenshots.mjs`). It uses the seed fixture (made-up students, "now" 2026-12-12) at 2x and writes to `docs/screenshots/chemsis-<version>/`:

- `teacher/`: grading (gradebook, inspector with an override reason), mass-grading (Assignments, Grade in bulk dialog), Students list and a student profile.
- `student/`: dashboard grade, Gradebook details, one crop per assignment in `student/assignments/`, and Profile.
- `reports/`: the Reports picker, one screen per report type (class reports, extra credit progress and final, student reports for one student, a class and all classes), and one example PDF per report in `reports/pdf/` (print layout, Letter).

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

## Alignment

Controls that sit side by side (header, nav, toolbars, button rows) must line up: the same vertical center and, when they have a visible box, the same height. Size the visible box to match its neighbours and keep a 44 px tap target with an invisible `::before` ring (`inset: -3px`) instead of making one control taller. `test/e2e/alignment.test.mjs` checks the rows it lists; add a row selector there when a new header or toolbar ships, and look at the screenshots for anything it can't see.

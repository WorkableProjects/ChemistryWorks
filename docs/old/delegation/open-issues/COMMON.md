# Rules for every task (read fully before starting)

You are implementing part of the ChemistryWorks 8.1.0 milestone (all open GitHub issues). Several engineers work in
parallel, each in their own git worktree. Your task spec says which issues and files are yours.

## Setup
0. Your worktree may start from an older commit. First run `git merge --no-edit claude/adoring-thompson-iq49xc`
   (the integration branch, available locally) so you have the backend hook and all merged features.
1. `npm ci` in your worktree (Chromium for Playwright is preinstalled; never run `playwright install`).
2. Read `CLAUDE.md`, `docs/ARCHITECTURE.md` (contracts: views, TypeDef, api, backend) and `docs/old/DESIGN.md` (copy and visual rules).
   The full issue text for every issue is in `/home/user/ChemistryWorks/docs/old/delegation/open-issues/issues.md`.

## Stack constraints
- Static site, no build step, native ES modules, plain CSS, no framework, **no new npm runtime dependencies, no CDNs, no outside services**.
  The CSP in `index.html` forbids inline scripts. English only.
- UI helpers: `h()`, `mount()`, `icon()`, `openModal()`, `toast()` from `js/ui.js`. Reuse existing components/tokens in `css/base.css`
  (`.btn`, `.card`, `.pill`, `.seg`, …). Colors only from CSS custom properties (`var(--…)`); **no raw hex colors outside `css/base.css`**.
  Every new screen must work in light and dark mode and with each accent (`data-accent`).
- Copy: plain, short, sentence case, no exclamation marks, no emoji. Written for teachers and students.
- Accessibility: labels on every control, keyboard path for every pointer/drag interaction, focus visible, 44 px touch targets,
  `prefers-reduced-motion` respected, text alternatives for drawings/3D.

## Shared files: how to avoid conflicts
- **Do not bump versions or edit `changelog/`, `js/version.js`, `package.json` version.** Put suggested changelog bullets in your report.
- **Backend:** do not edit `apps-script/Code.gs` (unless your spec says you own a section of it). Put backend code in a new file
  `apps-script/<Feature>.gs`. Code.gs dispatches to any global function named `apiAdmin_<action>(body, auth)` (admin-only; auth
  already checked; `auth.email`, `auth.role`) or `apiPublic_<action>(body)` (public/student; verify the student yourself with
  `var who = studentFromToken_(body); if (who.error) return { result: 'error', error: who.error };` → `who.email`, `who.name`).
  Return `{ result: 'success', ... }` or `{ result: 'error', error: 'code' }`. Use existing helpers (`getSheet_(name, HEADERS)`,
  `findRow_`, `parseJson_`, `num_`, `iso_`, `LockService`). Prefix your globals uniquely (e.g. `GB_…`, `gb…_`) to avoid clashes.
  Keep cells under 50 000 chars. Backend unit tests use `makeGas()` from `test/unit/helpers/gas.mjs` (it loads Code.gs plus
  every other `apps-script/*.gs`); see `test/unit/backend-scheduler.test.mjs` for examples (`g.A({...})` = admin call,
  `g.login(email)` gives a student idToken, `g.post({...})` = public call).
- **API client:** do not edit `js/lib/api.js`; put wrappers in your own module (e.g. `js/lib/gradebook-api.js`) built on the exported
  `adminCall(action, payload, { gasUrl })`, `publicCall(...)` and `csStudentCall(action, payload, { gasUrl })` (student call with
  ID token). All wrappers resolve `{ ok, data | error, unavailable? }` and never throw. Features must degrade gracefully when the
  backend is older (`unknown_action`) or missing (demo/offline): keep working from localStorage where it makes sense.
- **Admin navigation:** add sections with `registerNavItem({ id, label, icon, group, render })` (`js/views/admin/shell.js`), called
  from `js/views/admin.js` (one import + one register line) or your own module imported there.
- **Question types:** follow the TypeDef contract exactly (definition `js/lib/qtypes/<t>.js` + import in `js/lib/qtypes/index.js`;
  UI `js/views/qtypes/<t>.js` + entry in `UI_LOADERS`; editor `js/views/admin/editors/<t>.js` + entry in `EDITOR_LOADERS`;
  `css/qt-<t>.css` + entry in `QT_SHEETS` in `js/lib/qtypes/registry.js`; fixture `test/fixtures/types/<t>.json`; add the type to
  the `TYPES` list in `test/e2e/qtype-conformance.test.mjs`; add it to `typeFamily()` in `js/views/admin/builder/questions.js`
  if it fits a family). Use `js/lib/qtypes/gaslaw.js` (+ its UI/editor) as the reference for multi-step graded types.
- **Generated files:** after adding files, run `npm run build:sw-list` (and `npm run build:catalog` if you touched `data/tests`) and
  commit the result. Conflicts there are regenerated during integration.
- Stay inside the files your spec lists as owned plus small registration lines in the shared files named above. If you must change
  anything else, keep it minimal and list it in your report.

## Quality bar
- Real, working features, not stubs. Where the issue is large, build a solid, coherent core of every bullet you can and say exactly
  what is left in the report (no silent gaps). Do not fake data.
- Unit tests for every pure logic module and backend action; e2e (Playwright, `test/e2e/*.test.mjs`, helpers in
  `test/e2e/helpers.mjs` with a mock backend) for the main user path of each new screen.
- Never weaken or delete existing tests to make them pass. If an existing test breaks because of an intended change, update it
  and explain why in the report.
- Before finishing: `npm test` must be fully green, `npm run validate:tests` green, and the e2e files you added or that touch your
  area must pass (run them by name: `node --test --test-concurrency=1 test/e2e/<file>.test.mjs`). Run `npm run test:smoke` if you
  touched `index.html`, `js/app.js` or an import list.

## Finish
1. Commit everything on your worktree branch (`git add -A && git commit -m "<area>: <summary> (#issue, …)"`). Do not push.
2. Write your report to `docs/old/delegation/open-issues/reports/<TASK>.md` **inside your worktree** and commit it with: Status (DONE / PARTIAL / BLOCKED), branch name and commit hash, files changed, commands run with results,
   what each issue bullet got (done / partial / not done + why), backend actions added (names, sheets, whether Code.gs redeploy is
   needed), suggested changelog bullets (teacher/student language), open questions.
3. Final message: 3-line summary plus your branch name.

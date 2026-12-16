<p align="center">
  <img src="assets/brand/wordmark.png" alt="ChemistryWorks" width="440">
</p>

<p align="center">
  A chemistry assessment platform for teachers and students.
</p>

ChemistryWorks lets teachers create and manage chemistry assessments, review student work, and share feedback. Students can complete assignments online, with support for chemical formulas, diagrams, and other chemistry-specific answers.

## Public website

Signed-out visitors see the public site (`site/`: Home, Services, Staff, Log in), built from `site/_src` with `npm run build:site`. The app stays at the root, so every existing link works. Routes: [docs/public-site-routes.md](docs/public-site-routes.md). Design system: [docs/design-system/chemistryworks-site.md](docs/design-system/chemistryworks-site.md). Staff profiles: DEPLOYMENT.md, section 7.

## Features

### For teachers

- Create assessments with a visual editor or JSON, then preview and publish them.
- Use a broad range of question formats, including auto-graded and teacher-graded questions.
- Review submissions, award partial credit, add comments, and release grades when ready.
- Organize tests with classes, rosters, question banks, and randomized pools.
- Export grades as CSV and reviewed submissions as PDF.
- Use classroom tools such as print versions and activity logs.
- Sync grades to Google Classroom: link a course, import the roster, post assignments and send grades.
- Tag questions by topic and see scores by topic in grading, the tracker and results.
- Run a Class Hub for each class: assignments with due dates, a class stream, missing-work reminders, and a teacher view of what a student sees.

### For students

- Sign in with Google and access assigned assessments from the student dashboard.
- Complete assessments with autosave and chemistry-aware formula rendering.
- Use available study tools such as a calculator, constants, scratchpad, and read-aloud support.
- View released grades and teacher feedback.
- Practise in ten game modes (Classic, Lightning, Survival, Flashcards, Mistake review, Tower, Boss battle, Match-Up, Quiz show, Race, Bingo), with progress and badges on a student home and profile that follow you across devices.
- See upcoming work, due dates and notifications in the Class Hub.
- Install ChemistryWorks like an app and keep working offline; answers send when you're back online.
- Answer new question types: ion formulas, atom and ion builder, average atomic mass, Bohr model, oxidation numbers, solubility rules, heating curves, gas laws and molecule builder.

### Chem Scheduler (tutoring)

- Students book peer-tutoring slots from the home screen, from **Book tutoring** on a failed result, or at the direct link `/ChemistryWorks/Scheduler/`.
- Tutors and the owner manage slots, bookings, a shared calendar with events, class assignments, people and policies in admin → **Chem Scheduler** (`?admin=true&app=cs`; tutors who are not admins use `?view=csadmin`).
- Discord posts for new, changed and cancelled bookings, weekend reminders, and a calendar feed for Google Calendar.
- Setup: [DEPLOYMENT.md → Upgrading to v7](DEPLOYMENT.md#upgrading-to-v7-chem-scheduler). Design: [plan](docs/old/chem-scheduler-plan.md) and [design system](docs/old/chem-scheduler-design-system.md).

The platform also supports light, dark, and system themes, plus an appearance panel for accent colour and text size. See the [teacher guide](docs/guide.md) for detailed instructions and the [architecture notes](docs/ARCHITECTURE.md) for the test schema and module contracts.

## Run locally

Requirements: Node.js 20 or later.

```bash
npm start
```

Open <http://localhost:3000>. The local demo sign-in is enabled until a Google Client ID is configured. To open the admin panel, visit <http://localhost:3000/?admin=true>. With no Google Client ID configured the demo admin opens it directly; once a client ID is set, only Google accounts on the Admins sheet get in.

## Tests and validation

```bash
npm test                 # Unit tests
npm run test:e2e          # Playwright browser tests
npm run validate:tests    # Validate test files in data/tests/
```

The application and unit tests use Node's built-in runner and do not require additional dependencies. End-to-end tests require Playwright and Chromium.

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for setup instructions for Google sign-in, Google Sheets, the Apps Script backend and GitHub Pages. Add the required project settings to `js/config.js` before deployment.

For existing installations, consult the upgrade instructions in [DEPLOYMENT.md](DEPLOYMENT.md#upgrading-to-v7-chem-scheduler).

## Releasing changes (PR and merge)

1. Work on a branch, never on `main`.
2. For user-facing changes, bump the version (see [CLAUDE.md](CLAUDE.md)): `js/version.js`, `package.json`, `changelog/<version>.md` and `changelog/index.json`, then run `npm run stamp:version` (stamps `index.html`, `Scheduler/index.html`, `sw.js` and `sw-list.js`).
3. Run `npm test` and `npm run test:e2e`.
4. Open a pull request into `main`. CI runs both test suites.
5. Merge when CI is green. The **Deploy to GitHub Pages** workflow publishes `main` only after CI passes on it; if CI fails on `main`, nothing deploys and the site stays on the previous version.
6. Within seconds of the deploy, every open copy of the site updates itself and reloads, in any browser, on any device, including browsers that last saw an old version. If `Code.gs` changed, redeploy the Apps Script too (DEPLOYMENT.md, step 5).

## Repository structure

```text
index.html            Application shell
Scheduler/index.html  Chem Scheduler direct link (generated; do not edit)
sw.js, sw-list.js     Service worker: offline shell and automatic updates
changelog/            Release notes shown in Settings → What's new
js/                   JavaScript application modules
css/                  Stylesheets
data/tests/           Bundled test catalog (empty since 9.1) and question images
apps-script/Code.gs   Google Apps Script backend
test/                 Unit and browser tests
```

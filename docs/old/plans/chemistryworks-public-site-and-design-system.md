# ChemistryWorks public website and design-system rollout

**Baseline:** ChemistryWorks 9.2.0, static GitHub Pages site, native JavaScript modules and plain CSS.

**Goal:** Make a polished public-facing ChemistryWorks website the first thing visitors see, reuse the existing sign-in experience to enter the current student/teacher products, and later migrate the full product suite to a cohesive new design system.

**Recommended delivery:** A sequence of small, independently releasable PRs. Keep the existing backend and classroom workflows intact.

## Assumptions and guardrails

- “Log in on any other website” means one ChemistryWorks account should work across first-party products (ChemWorks, Chem SIS and Chem Scheduler). The initial release should keep the existing Google Identity Services login and route users into the current app. The existing session is stored in origin-scoped `sessionStorage`; it does **not** provide cross-domain SSO. If the products live on different origins, define a secure identity/SSO design as a separate project before promising shared sessions. Never move ID tokens through URLs or copy them into `localStorage`.
- The existing Google sign-in and student/teacher role choice are reused in the new `/login/` experience. A successful sign-in continues into existing student, teacher, tutor or SIS routes; do not rebuild authentication or profiles as part of the marketing-site launch.
- “Paid tutoring site” is a quality and positioning goal, not permission to add payments, checkout, subscriptions or pricing claims. Link booking actions to the existing Chem Scheduler. Add prices, testimonials, tutor credentials, availability and staff photos only when the owner supplies or approves them.
- Create a distinct design system, not a reskin of the current landing page. Preserve the ChemistryWorks product identity and existing data/backend behavior. Define accessible tokens and components first; migrate product interfaces incrementally with compatibility aliases rather than replacing `css/base.css` all at once.
- Let the implementing Claude create the visual direction and design system during implementation. This plan deliberately does not prescribe colors, fonts, layouts or a visual concept. Use the `design-taste-frontend` skill to explore and choose a coherent, distinctive direction, then record the chosen system before applying it across the product suite. Keep the system responsive, accessible and grounded in real/approved content; do not fabricate proof points.

## Current-state facts to preserve

- `index.html` currently boots the entire app; signed-out visitors see `js/views/landing.js`, while signed-in students go to the student home.
- `js/lib/auth.js` owns Google sign-in, demo sign-in and the current session. `js/app.js` owns routing, including `?code=`, `?admin=true`, `?view=sis`, `?view=csadmin`, and the `/Scheduler/` direct entry.
- `test/e2e/landing.test.mjs` covers sign-in, role choice, code links, student home/profile, sign-out and tutor/teacher routing. `404.html`, `Scheduler/index.html`, `manifest.webmanifest`, `sw.js` and `.github/workflows/pages.yml` participate in URL compatibility, offline behavior and deployment.
- The app already has shared tokens/components in `css/base.css` and design references in `docs/design-system/`; Chem Scheduler and Chem SIS also have dedicated view/style surfaces. These are implementation references, not a requirement to keep their current visual language.
- The existing 9.2.0 screenshot suite under `docs/screenshots/chemsis-9.2.0/` is the baseline for student and teacher workflows. Do not change grade, roster, booking, test-running or permission semantics during a visual migration.

## Proposed site and experience

**Product hierarchy:**

```text
Main Website
  └── ChemWorks
       ├── Chem Scheduler
       └── Chem SIS
```

The **Main Website** is the public front door: a home page with a hero, plain-language explanations of the platform and its services, and clear paths to the products. Its navigation includes Home, Services, Staff and Log in. After entry, **ChemWorks** is the core product/account hub, with Chem Scheduler and Chem SIS presented as connected parts of the suite. Preserve their current routes and names; Step 1 maps these conceptual destinations to the existing URLs before implementation.

Keep one clear public primary action, such as **Book tutoring**, which opens the existing Chem Scheduler booking experience. Do not add checkout or an unimplemented contact/booking form.

**Home:** Explain who ChemistryWorks serves and what students, teachers and tutors can do; show a real product view or approved tutoring imagery; establish trust with verifiable facts; guide visitors to Services, Staff, booking or Log in.

**Services:** Explain the tutoring offer and the ChemistryWorks, Chem SIS and Chem Scheduler products in plain language. Use only confirmed service details. Keep booking linked to the existing scheduler.

**Staff:** Present approved staff names, roles, biographies and photography. If these materials are not available, block publication of the profile content rather than inventing people or qualifications.

**Log in:** Reuse the current Google sign-in and role tabs. Preserve original destination/query parameters so assignments, class joins, scheduler links and teacher routes resume after sign-in. From authentication, continue to the existing student home or the current teacher/tutor/SIS route.

## Delivery plan

### 1. Lock the route, identity and content contract

**Context:** The root path currently serves the app shell. GitHub Pages has no server-side router, and old links depend on query parameters and `404.html`. Resolve the URL design before moving the root page.

**Work**
- Inventory supported entry URLs and redirects from `js/app.js`, `404.html`, `Scheduler/index.html`, the manifest and the service worker.
- Choose and document the public routes (`/`, `/services/`, `/staff/`, `/login/`) and a stable app entry route (recommended `/app/`). Keep the existing static-host architecture; do not introduce a framework or backend solely for routing.
- Specify compatibility behavior for existing `?code=`, `?admin=true`, `?view=...`, `/test?...` and `/Scheduler/` links, including preserving query/hash data and sign-in return destinations.
- Confirm intended product origins for shared login. For the same GitHub Pages origin, retain the current Google login; for separate domains, record SSO as a later identity decision, not a frontend storage workaround.
- Gather approved staff/service material and identify missing assets or claims before writing production copy.

**Verification / exit criteria**
- A route table covers every route above, direct navigation, reload, sign-in return, sign-out and old bookmarks.
- No published price, review, credential, availability or business claim lacks an owner-approved source.
- No Apps Script schema, endpoint, role or token change is required for the initial site.

**Rollback:** No runtime changes in this step; amend the route/content contract before implementation if a compatibility case is missing.

### 2. Let Claude create the design system and public-site foundation

**Context:** Current styles and tokens are widely shared. Build the new system without unintentionally restyling the existing application.

**Work**
- Have the implementing Claude explore and choose the visual concept, typography, colors, layout language and signature details in the moment; do not inherit a design direction from this plan or simply reskin the current blue/teal landing page.
- Before applying the system, record its rationale, color and type tokens, spacing, layout, radii, elevation, focus, motion/reduced-motion, responsive breakpoints and semantic/status colors in a compact reference.
- Use a marketing-only namespace or isolated stylesheet first. Define components for navigation, buttons, cards, service/staff sections, footer, form states and mobile navigation. Do not alter app-wide tokens yet.
- Add the public-site shell and ensure it renders at 1440, 1024, 768 and 390 px without horizontal overflow or empty visual blocks.

**Likely ownership:** `css/` public-site stylesheet(s), public-site markup/scripts, and a new design-system reference under `docs/design-system/`. Keep `css/base.css` and existing app views unchanged in this PR.

**Verification / exit criteria**
- The design system is a deliberate Claude-created direction documented before broad adoption, with readable contrast, visible keyboard focus and reduced-motion behavior.
- Public shell has semantic landmarks, skip navigation, responsive navigation and no console errors.
- Run `npm test` and focused browser checks for the new public shell.

**Rollback:** Remove the public-only stylesheet/shell and restore the prior entry page; app styles remain untouched.

### 3. Build the public Home, Services and Staff pages

**Context:** Deliver the public site before changing the product experience. Use the `design-taste-frontend` implementation skill and its browser finish gate; follow the actual content available, not invented marketing proof.

**Work**
- Build Home, Services and Staff pages using the new shared public components and consistent navigation.
- Use approved staff images/content and actual product screenshots or product UI. Use cleared/licensed contextual photography only where needed; never imply a stand-in is a real ChemistryWorks tutor or student.
- Provide clear links to `/login/` and existing Chem Scheduler booking. Keep each page focused and avoid adding unapproved pricing, enrollment, payments or testimonials.
- Add page titles/descriptions, canonical paths, social metadata, image alt text and a useful not-found route.

**Verification / exit criteria**
- Each page has a clear audience, offer and next action; links resolve on both local server and GitHub Pages base path.
- Check layout at 1440, 1024, 768 and 390 px; no horizontal scrolling, clipped content or keyboard traps.
- Run `npm test` and focused Playwright/a11y checks; run the website skill's finish gate and resolve all blocking findings.

**Rollback:** Revert the public page assets and restore the previous root document; do not touch auth or product data.

### 4. Reuse the existing login and preserve app entry points

**Context:** Integrate the marketing routes with the current app only after the URL contract is agreed. This step carries the main regression risk.

**Work**
- Add `/login/` as a branded entry to the existing sign-in implementation. Reuse `js/views/landing.js` and `js/lib/auth.js`; do not fork Google/demo auth or duplicate role handling.
- Move or expose the existing app shell at the agreed app route. Update `index.html`, `js/app.js`, `404.html`, `Scheduler/index.html` generation/stamping, `.github/workflows/pages.yml`, manifest and service-worker file lists as needed.
- Redirect legacy root query links into the app while preserving all parameters and fragments. Keep `/Scheduler/` as a direct booking entry and route signed-out users back to the requested destination after signing in.
- Keep PWA scope/offline caching appropriate for the app. Avoid making a marketing-page cache update evict unsaved answers or student data.
- Keep the login design close to the existing experience for this release; only adapt its container to the new site's visual system.

**Likely ownership:** `index.html`, `js/app.js`, `js/views/landing.js`, `404.html`, `Scheduler/index.html`, `scripts/stamp-version.mjs`, `.github/workflows/pages.yml`, `manifest.webmanifest`, `sw.js`, `sw-list.js` and route tests. Confirm the exact set after Step 1.

**Verification / exit criteria**
- Extend `test/e2e/landing.test.mjs` for public-to-login-to-app, student and teacher/admin entry, tutor entry, original `?code=` preservation, `?view=sis`, `/Scheduler/`, sign-out and old URL redirects.
- Run targeted e2e tests for landing, scheduler, SIS entry and PWA/offline behavior; then `npm test`.
- Test direct load and refresh of every public/app path locally and from a Pages-shaped build. Confirm a student can still resume an in-progress attempt.

**Rollback:** Restore the old app shell as the root entry and remove marketing route redirects. Keep saved data and backend contracts unchanged.

### 5. Migrate ChemWorks student experiences

**Context:** The new public system is stable and sign-in still reaches the 9.2.0 student app. Migrate visual shells and components without changing assessment semantics.

**Work**
- Migrate the student app shell, home, profile, class hub, study/practice, runner, results, feedback and supporting views in small reviewable slices.
- Update corresponding styles and shared components to the new token contract. Retain chemistry-specific diagrams, formula rendering, answer controls, saved work and accessibility accommodations.
- Keep a compatibility layer for unmigrated screens; avoid mass selector changes or simultaneous rewrites of business logic.

**Verification / exit criteria**
- Use existing tests in `test/e2e/landing.test.mjs`, `home.test.mjs`, `runner.test.mjs`, `student-tools.test.mjs`, `classroom.test.mjs`, `comfort.test.mjs` and `a11y.test.mjs`, selecting those relevant to each slice.
- Check representative assignment, autosave/resume, grade/feedback, dark mode and reduced-motion flows at phone and desktop sizes.
- Update the ChemistryWorks screenshot suite when the visual release is ready; compare against 9.2.0 behavior, not pixel parity.

**Rollback:** Revert only the migrated view/style slice; keep routes, student data and test logic unchanged.

### 6. Migrate ChemWorks teacher and admin experiences

**Context:** Complete the core ChemWorks design migration after student patterns are proven.

**Work**
- Migrate the teacher/admin shell and highest-use surfaces: dashboard, builder, grading, gradebook, students/profiles, settings and teacher-side class tools.
- Reuse the same design tokens and component states while preserving role/permission gates, keyboard workflows and dense data-table readability.
- Keep Chem Scheduler and SIS surfaces on their current design until their dedicated migration steps.

**Verification / exit criteria**
- Run relevant tests from `test/e2e/admin-shell.test.mjs`, `admin.test.mjs`, `builder-layout.test.mjs`, `grading-ui.test.mjs`, `gradebook.test.mjs`, `sis-shell.test.mjs` only when shared routing is affected, and `a11y.test.mjs`.
- Verify teacher permissions, tutor-only restrictions, student-data visibility and core grade/edit flows remain unchanged.
- Test large tables and dialogs at 390, 768, 1024 and 1440 px, including keyboard-only use.

**Rollback:** Revert teacher/admin view changes independently from student views.

### 7. Migrate Chem SIS and Chem Scheduler

**Context:** These are separate product areas with their own routes, views and CSS. Migrate sequentially to minimize conflicts in shared tokens and avoid changing product behavior.

**Work**
- Migrate Chem SIS staff and student views, then Chem Scheduler student booking and tutor/admin surfaces. Preserve existing SIS and scheduler names, role access, class/roster data, booking details, calendar behavior and direct links.
- Convert existing `sis-*` and `cs-*` styles to the new system a surface at a time. Retire old tokens only after no live view depends on them.
- Preserve distinguishable product identity within one suite through approved marks, product labels and restrained semantic accents; do not duplicate navigation or imply the tools have different accounts.

**Verification / exit criteria**
- Run relevant `test/e2e/sis-*.test.mjs`, `test/e2e/scheduler*.test.mjs` and `test/e2e/scheduler-a11y.test.mjs`.
- Test student/staff/tutor direct links, sign-in return, booking and cancellation, SIS gradebook and profile flows, calendar interaction, mobile layouts and theme settings.
- Confirm no backend redeploy is needed. If a future change does touch `apps-script/*.gs`, pause this visual-only scope and follow the documented backend version/redeploy process.

**Rollback:** Keep each product's migration isolated so SIS or Scheduler can revert without undoing ChemWorks or the public site.

### 8. Suite-wide hardening and release

**Context:** Close the migration only after each audience and product passes behavior, accessibility and offline checks.

**Work**
- Audit public pages, student views, teacher/admin views, Chem SIS and Chem Scheduler for old styles, inconsistent tokens, missing loading/empty/error states and stale navigation.
- Remove compatibility aliases only when repository searches and tests show no remaining consumers. Update `docs/design-system/README.md`, product design references and architecture notes to match the shipped system.
- Refresh the screenshot suite for the final release and document the intended rollout order, support/rollback path and any remaining SSO work.

**Verification / exit criteria**
- Run `npm test`, `npm run test:e2e`, `npm run validate:tests` and the public-site design finish gate.
- Run accessibility/contrast checks in light and dark themes; inspect representative screens at 390, 768, 1024 and 1440 px. Confirm reduced motion, keyboard navigation, readable focus and no horizontal overflow.
- Check the Pages artifact includes every new path and asset; validate direct links, deep links, PWA install/offline behavior and service-worker updates.
- For each user-facing release, update `SITE_VERSION`, `package.json`, changelog and version index as required. Leave `BACKEND_VERSION` at 9.2.0 unless the Apps Script backend actually changes.

**Rollback:** Keep releases additive and route-compatible. Revert the affected PR and redeploy; never delete or migrate user data as part of a design rollback.

## Dependency order and parallelism

`1 → 2 → 3 → 4 → 5 → 6 → 7 → 8`. Keep the auth/route move (Step 4) serialized and separately reviewable. After the design-system contract is accepted, Home/Services/Staff page implementation can proceed in parallel only if each page has exclusive files and uses shared components without changing their contract. Product migrations should remain sequential while they edit shared tokens or navigation.

## Out of scope for this rollout

- Payment collection, checkout, subscriptions, refunds or pricing rules.
- Replacing Google Identity Services, creating a user database, or promising SSO between unrelated domains.
- Changing Apps Script schemas, student records, test answers, grading, SIS permissions or scheduler booking rules.
- Rewriting the app in a framework or performing a big-bang CSS replacement.

## Later: shared sign-in across separate domains

If “any other website” means sites on different origins, first list those exact domains and confirm that all are first-party ChemistryWorks products. Then design and review an identity-provider/broker flow with server-validated tokens, audience and redirect allowlists, expiry/revocation, logout behavior and a safe migration path. The current frontend session (`sessionStorage`) is scoped to an origin and cannot itself deliver cross-domain SSO. Do not implement this by sharing tokens in query strings, local storage, or unrestricted redirects.

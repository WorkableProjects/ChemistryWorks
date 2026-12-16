# Public site and app routes (2027 overhaul, plan steps 1 and 4)

The app shell stays at the site root, so every existing link and bookmark keeps working. The public site lives at `site/`, and a signed-out visitor who opens the bare root is sent there (`js/public-home.js`, before the app loads).

| URL | Who | Goes to |
|---|---|---|
| `/` (no query, no hash) | Signed out | `site/`, the public Home |
| `/` | Signed in (this tab has `cw:user`) | The app: student home, as before |
| `/?code=CHEM101`, `/test?code=…` | Anyone | The app; sign in first, then the test opens |
| `/?admin=true`, `&app=cw/cs/sis`, `/?view=sis`, `/?view=csadmin` | Teachers, tutors, students | The app routes, unchanged |
| `/?signin=1` | Anyone | The app's sign-in (used by the public site's Log in and product links) |
| `/Scheduler/` (any casing, via `404.html`) | Students | Chem Scheduler direct link, unchanged |
| `site/`, `site/services/`, `site/staff/`, `site/login/` | Everyone | Public pages (built from `site/_src` with `npm run build:site`) |
| `site/staff/?mock=1` | Preview only | The staff page with the example profiles |

- **Sign-in is reused, not forked.** The public Log in page links to `?signin=1` (students) and `?admin=true` (teachers) and `?view=csadmin` (tutors); the app's existing Google / demo sign-in and role tabs do the rest. No tokens pass through URLs.
- **Return destinations** are kept: a `?code=` link signs in and then opens the test, as before.
- **Turning it off:** `window.CHEMISTRYWORKS_CONFIG = { PUBLIC_HOME: false }` keeps signed-out visitors in the app (the E2E suite does this; `test/e2e/public-home.test.mjs` tests the redirect).
- **Signed-in greeting:** the public Home reads `cw:user` from the same tab and shows "Good afternoon, Caden." with **Open ChemWorks** in place of Log in.
- **Shared sign-in across other domains** is out of scope (plan, "Later"): the session is per tab and per origin.

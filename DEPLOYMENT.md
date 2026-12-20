# ChemistryWorks Deployment Guide

> Hosted on **GitHub Pages** (https://workableprojects.github.io/ChemistryWorks/). See [docs/github-pages.md](docs/github-pages.md).

This guide takes you from a fresh clone to a live site that signs students in with Google, grades tests in the browser, and records every submission in a Google Sheet. It replaces section 8 of `docs/old/chemistryworks_specification.md`, which has a few inaccuracies (see "Corrections to the original sketch" at the end).

## Overview

```
 Student browser (static site on GitHub Pages)
   |  Google Identity Services sign-in (needs the OAuth Client ID)
   |  grades the test locally (answer key ships with the test)
   |
   +--POST (text/plain JSON, no-cors)--------> Apps Script Web App --> Google Sheet
   |                                            (Submissions + Tests tabs)
   |                                                  ^
                                          (backup) ---+  (deduplicated by submission_id)

 Teacher: /?admin=true --> builds tests, "Publish" --> Apps Script (ADMIN_KEY) --> Tests tab
                       <-- Grading tab reads results from the Submissions tab (ADMIN_KEY)
```

What you need: a Google account, a GitHub repository with Pages turned on. Everything except the Google OAuth client and Apps Script URL works without any setup, so you can start locally.

---

## 1. Run it locally

```bash
npm start            # serves the site at http://localhost:3000 (no install step, no dependencies)
npm test             # unit tests (node --test)
npm run test:e2e     # browser tests (uses the pre-installed playwright package)
```

With no `GOOGLE_CLIENT_ID` configured, the landing page shows a **demo sign-in** (type any name and email). No tests are bundled by default: add your own to `data/tests/` or publish one from the admin panel. Open `http://localhost:3000/?admin=true` to see the admin panel. With no Google client ID set, a demo admin opens it directly.

On `localhost`, Apps Script is skipped until you configure its URL. Submissions are still saved in a local log on the device.

---

## 2. Google Cloud: OAuth client for Google sign-in

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project (for example **ChemistryWorks**).
2. Go to **APIs & Services > OAuth consent screen** (in newer consoles: **Google Auth Platform > Branding / Audience**).
   - If your school uses Google Workspace and only your own students should sign in, choose **Internal**. Nobody outside the domain can sign in, and no verification is needed.
   - Otherwise choose **External**. Sign-in only requests basic profile information (name, email, picture), which does not need Google verification, but you must fill in the app name, support email and developer contact. While the app is in "Testing" status, only listed test users can sign in; click **Publish app** to allow any Google account.
3. Go to **APIs & Services > Credentials > Create credentials > OAuth client ID**.
   - Application type: **Web application**.
   - **Authorized JavaScript origins** (origins only: scheme + host + port, no path, no trailing slash):
     - `https://YOUR-USER.github.io` (and your custom domain if you add one)
     - `http://localhost:3000`
     - `http://127.0.0.1:3000`
   - **Authorized redirect URIs: leave empty.** ChemistryWorks uses the Google Identity Services button/One Tap flow, which returns a credential to JavaScript on the page; it never redirects, so redirect URIs are not used.
4. Copy the **Client ID** (ends in `.apps.googleusercontent.com`). It is public, not a secret.
5. Optional: restrict who can sign in by setting `ALLOWED_EMAIL_DOMAINS: ['myschool.org']` in `js/config.js` (step 4). This is a client-side check; use an **Internal** consent screen if you need it enforced by Google.

New origins can take a few minutes (occasionally longer) to start working.

---

## 3. Google Sheet and Apps Script

1. Create a new Google Sheet, for example **ChemistryWorks Data**.
2. **Extensions > Apps Script**. Delete the placeholder code and paste the contents of `apps-script/Code.gs`.
3. (Optional) To pin the time zone and web-app settings from `apps-script/appsscript.json`: **Project Settings** (gear icon) > tick **Show "appsscript.json" manifest file in editor**, then open `appsscript.json` in the file list and paste the repo version. Skipping this is fine; the deployment dialog sets the same options.
4. Select the `setup` function in the toolbar and click **Run**. Approve the authorization prompts (you may need **Advanced > Go to ... (unsafe)**; this is your own script). `setup` creates the **Submissions** and **Tests** tabs with formatted headers and prints the next steps in the execution log.
5. **Set the admin key.** **Project Settings > Script properties > Add script property**: name `ADMIN_KEY`, value a long random passphrase. Without it, publishing tests and reading results from the admin panel are refused (`admin_key_not_configured`). Student submissions and loading published tests still work.
6. **Deploy > New deployment**, type **Web app**:
   - Description: `ChemistryWorks API`
   - **Execute as: Me**
   - **Who has access: Anyone** (required so students' browsers can post without a Google login prompt)
7. Click **Deploy** and copy the **Web app URL** ending in `/exec`. (The `/dev` URL is a test URL that only works for you; do not use it.)
8. Sanity check: open `YOUR_EXEC_URL?action=ping` in a browser. You should see `{"result":"success","version":"3.0.0"}`.

**Upgrading from 1.0.0 (adds grading):** paste the new `apps-script/Code.gs`, then redeploy as below. The first submission or `getResults` after the upgrade adds the new columns (Status, Final Score, Final Percentage (%), Grades (JSON), Graded At, Teacher Note) to your existing Submissions tab; old rows are kept.

### Which releases need a Code.gs redeploy

Redeploy means: paste the new `apps-script/Code.gs`, then **Deploy > Manage deployments > Edit > Version: New version > Deploy**. The version shown is what `?action=ping` must report (`BACKEND_VERSION` in `js/version.js`). Releases that are not listed change the website only: nothing to do on the Apps Script side. Skipping releases is fine: always paste the **latest** Code.gs, which contains every earlier change.

| Site release | Code.gs version needed | Redeploy | Also run `setup()` | What it adds on the backend |
|---|---|---|---|---|
| 2.0 | 2.0.0 | yes | no | `getSubmissionCounts`, `getFeedback` |
| 3.0 | 3.0.0 | yes | no | verified student identity, one submission per student |
| 4.0 | 4.0.0 | yes | yes (or load the app once) | Admins sheet, Google admin sign-in, version check banner |
| 5.0 | 5.0.0 | yes | yes | Students, Attempts, Class Hub (assignments, stream), batch |
| 6.0 | 6.0.0 | yes | yes | Tags, Google Classroom, triggers `pruneSheets` and `publishDueClassroomWork` |
| 7.0 | 7.0.0 | yes | yes | Chem Scheduler and the hourly `csWeekendReminder` trigger |
| 7.1.1, 7.2.0, 7.3.0 | 7.3.0 | yes | no | Scheduler Discord posts, retry on 429, events and Discord diffs |
| 7.6.0 | 7.6.0 | yes | no | group sessions (several students, up to 10 tutors) |
| 7.6.1, 7.6.2 | 7.6.2 | yes | no | Scheduler fixes |
| 8.0.0 | 8.0.0 | recommended | no | `csListAll` returns your Google photo |
| 8.1.0 | 8.1.0 | **required** for gradebook, portfolio corrections, planner, live sessions, lab notebooks, guardians and the tutor program | **yes** | all 8.1 modules in Code.gs, triggers `cspSendReminders` and `guardianDigestRun`, scope `classroom.guardianlinks.students.readonly` |
| 9.0.0 | 9.0.0 | **required** for ChemSIS and Chem Scheduler attendance | **yes** | new files `Sis.gs` and `SisGrade.gs`, `sis*` actions, `csMarkAttendance`, Sis sheets, Bookings `attendance_by` / `attendance_at` |

### Upgrading to v2

Paste the new `apps-script/Code.gs` over the old one, then redeploy it as a **new version of your existing Web App deployment** (**Deploy > Manage deployments > pencil > Version: New version > Deploy**). The `/exec` URL stays the same, so `js/config.js` needs no change. No manual sheet edits are needed: the headers `Comments (JSON)` and `Released At` are appended to the Submissions tab automatically the first time a submission, grade or result read happens after the upgrade, and existing rows and grades stay valid. Check `YOUR_EXEC_URL?action=ping` reports `"version":"2.0.0"`. Do not choose **New deployment**, which would create a different URL.

v2 adds two backend actions:

- `getSubmissionCounts` (admin key required) powers the submission counts in the test library.
- `getFeedback` is the **student feedback endpoint**. It needs **no admin key**, but the request must carry the submission id and the matching student email, and it returns nothing but "not released" until the teacher releases the grade. It never returns the private teacher note. Because the submission id is stored on the device that submitted, released comments are visible to the student **on the device they submitted from** (the submission list under **Your submitted tests** is kept in that browser).

### Upgrading to v3

v3 verifies who the student is (from their Google sign-in) so it can show released feedback on any device and enforce **One submission per student**. Do these steps **before** deploying the new site (the new site works against a 2.0.0 backend, but falls back to v2.5 behavior):

1. Paste the new `apps-script/Code.gs` over the old one and **Save**.
2. **Project Settings > Script properties > Add script property**: name `GOOGLE_CLIENT_ID`, value = the same OAuth Client ID as `GOOGLE_CLIENT_ID` in `js/config.js` (ends in `.apps.googleusercontent.com`). Without it, the new student actions answer `identity_not_configured` and the app keeps v2.5 behavior (feedback only on the submitting device, no server-side single-submission check on open).
3. Optional script properties:
   - `ALLOWED_DOMAINS`: comma-separated school domains, e.g. `myschool.org`. Makes the domain restriction real on the server.
   - `ALLOW_UNVERIFIED_EMAIL` = `true`: **local/demo only.** Trusts the email the browser sends with no Google token. Leave unset in production.
4. In the editor, select `setup` and click **Run** once. Google asks you to approve a **new permission: "Connect to an external service"** (`script.external_request`). It is used only to call `https://oauth2.googleapis.com/tokeninfo` to check student sign-in tokens. Approve it.
5. **Deploy > Manage deployments > pencil (Edit) > Version: New version > Deploy.** Keep the same deployment so the `/exec` URL does not change.
6. Open `YOUR_EXEC_URL?action=ping`: it must report `"version":"3.0.0"`.

The new column `Retake Allowed At` (column 24) is appended to the Submissions tab automatically. New actions: `getStudentStatus` (student, token-verified), `releaseAll` and `allowRetake` (admin key).

### Upgrading to 4.0 (admin accounts)

4.0 lets admins sign in with Google instead of sharing the `ADMIN_KEY`. The new site works against an older backend (the admin panel shows a banner with these steps when the backend is older than the site), but admin accounts need the 4.0.0 `Code.gs`.

1. Paste the new `apps-script/Code.gs` over the old one and **Save**.
2. **Project Settings > Script properties > Add script property**: name `ADMIN_EMAILS`, value a comma-separated list of admin Google emails, for example `me@myschool.org, colleague@myschool.org`. The **first** email becomes the `owner`. (Optional: you can skip this and type the emails into the `Admins` sheet instead.) `GOOGLE_CLIENT_ID` must already be set (v3 step 2): admin sign-in uses the same token check as students.
3. Run `setup` once from the editor (or just load the app once after deploying; the sheets are created on first use). It creates the **Admins** tab (`Email | Role | Added by | Added at`), seeds it from `ADMIN_EMAILS` when it is empty, and creates the **Log** tab (`Time | Admin | Action | Target | Details`).
4. **Deploy > Manage deployments > pencil (Edit) > Version: New version > Deploy.** Keep the same deployment so the `/exec` URL does not change.
5. Open `YOUR_EXEC_URL?action=ping`: it must report `"version":"4.0.0"`.
6. Turn on admin accounts in `js/config.js` (`FEATURES.adminAccounts: true`) and open `?admin=true`: signed-in listed admins go straight in with no password and no access code.

During the upgrade, `ADMIN_KEY` keeps working for anyone who is not on the list yet (it acts as a plain admin, and as an owner only while the `Admins` sheet has no owner). A listed admin is never asked for it. Once everyone is on the list you can delete the `ADMIN_KEY` script property. If the `Admins` sheet is empty and `ADMIN_EMAILS` is not set, only `ADMIN_KEY` works.

Every admin write (publish, delete, grade, release, allow retake, add/remove admin) is recorded in the **Log** tab and in **Settings > Activity log**. Optionally sharing the Google Sheet with new admins automatically (`addEditor`) is not built; share the Sheet by hand if admins need to open it.

### Upgrading to v4 (everything)

The v4 site works against the 3.0 backend for taking tests, but schedules, classes, accommodations, the bank, live monitor, leaderboard, error reports and release emails need Code.gs **4.0.0**.

1. Paste the new `apps-script/Code.gs` over the old one and **Save**.
2. Script properties (Project Settings): keep `ADMIN_KEY` and `GOOGLE_CLIENT_ID`; add `ADMIN_EMAILS` (first = owner) for admin accounts; optionally `SITE_URL` (your site's address, used in release emails).
3. Run `setup` once (or load the app once). New tabs are created on first use: **Admins, Log, Classes, Bank, Accommodations, Settings, Live, Leaderboard, Errors**. The Submissions sheet gets four new columns (Drawn Questions, Time Limit Applied, Late, Class) automatically.
4. **Release emails only:** the first time you turn them on (Admin → Settings → Platform), run any function from the editor once and approve the new **Send email as you** (MailApp) permission. Gmail allows about 100 emails a day on consumer accounts (1,500 on Workspace).
5. **Deploy > Manage deployments > Edit > Version: New version > Deploy** (same URL).
6. Check `YOUR_EXEC_URL?action=ping` reports `4.0.0`.
7. In `js/config.js`: `FEATURES.adminAccounts: true` once the Admins sheet is filled (the other v4 flags are already on). Push the site to Netlify.
8. Optional: turn on **Error reports** and **Release emails** in Admin → Settings → Platform.

**Rollback:** redeploy the previous Code.gs version (Manage deployments → Edit → pick the older version) and revert the site commit. New sheet tabs and columns are ignored by older versions.

### Upgrading to v5

The v5 site needs Code.gs **5.0.0** (student profiles, saved attempts, the Class Hub and faster reads). The site shows a banner in the admin panel until the backend is upgraded.

1. Paste the new `apps-script/Code.gs` over the old one and **Save**.
2. Run `setup` once from the editor. It creates the new tabs **Students, Attempts, Assignments and Stream**. Existing tabs and rows are kept.
3. **Deploy > Manage deployments > Edit > Version: New version > Deploy** (same URL; do not choose New deployment).
4. Check `YOUR_EXEC_URL?action=ping` reports `5.0.0`.
5. Publish the site. The v5 feature flags in `js/config.js` are already on.

**Rollback:** redeploy the previous Code.gs version and revert the site commit. The new tabs are ignored by older versions.

### Upgrading to v6

The v6 site needs Code.gs **6.0.0**. The admin panel shows a banner until the backend is upgraded.

1. Paste the new `apps-script/Code.gs` and `appsscript.json` over the old ones and **Save** (or run `npm run gas:push`, see below).
2. Run `setup` once from the editor and approve the new Google Classroom permissions. It adds the **Tags** and Classroom tabs; existing tabs and rows are kept. Its return value is a setup checklist.
3. Open **Triggers** and check there is a daily `pruneSheets` and an hourly `publishDueClassroomWork` trigger.
4. **Deploy > Manage deployments > Edit > Version: New version > Deploy**. Redeploy the **existing** deployment so the URL stays the same.
5. Check `YOUR_EXEC_URL?action=ping` reports `6.0.0`.
6. The admin access code is gone. Admins sign in with Google and must be on the **Admins** sheet. The Sheet key (`ADMIN_KEY`) is optional and is entered in admin → Settings.

**Rollback:** redeploy the previous Code.gs version and revert the site commit.

### Upgrading to v7 (Chem Scheduler)

The v7 site needs Code.gs **7.0.0**. The admin panel shows a banner until the backend is upgraded.

1. Paste the new `apps-script/Code.gs` over the old one and **Save** (or run `npm run gas:push`).
2. Run `setup` once from the editor. It adds the **Schedulers**, **TutorAssignments**, **Slots**, **Bookings** and **CalendarEvents** tabs. **Schedulers** is filled from **Admins**: the owner stays `owner` and every other admin becomes `viewer`. After that the two lists are separate. `setup` also installs an hourly `csWeekendReminder` trigger.
3. **Deploy > Manage deployments > Edit > Version: New version > Deploy**. Redeploy the **existing** deployment so the URL stays the same.
4. Check `YOUR_EXEC_URL?action=ping` reports `7.0.0`.
5. In admin → **Chem Scheduler → Tutoring → People**, add each peer tutor (role `tutor`, name, Discord user ID). Then use **Assignments** to give each class a tutor, and **Policies** to set the cancel cutoff, the name reveal time, sessions per week, the at-risk threshold and the reminder hour.
6. Optional script property `SITE_URL` (default `https://workableprojects.github.io/ChemistryWorks/`) sets the base of the "Open in admin" links in Discord.

**Discord webhooks.** Create one webhook per channel: in Discord, **Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL**. Paste each URL into **Apps Script → Project Settings → Script properties**. Never commit them to the repo.

| Channel | Script property | Posts |
|---|---|---|
| `#cs-bookings` | `DISCORD_WEBHOOK_BOOKINGS` | New, moved and cancelled bookings; at-risk alerts (if turned on in Policies) |
| `#cs-schedule-changes` | `DISCORD_WEBHOOK_SCHEDULE` | Holidays, days off, events and tutoring slots added, edited or removed |
| `#reminders` | `DISCORD_WEBHOOK_REMINDERS` | Saturday at the reminder hour (@everyone); Sunday only if no slots are posted |

A missing property just turns that channel off. A failed post is retried once, logged in the **Errors** tab, and never blocks a booking. For the bot avatar, set the webhook's image in Discord to `assets/brand/cs/cs-app-icon-512.png`.

**Calendar feed.** In admin → **Chem Scheduler → Tutoring → Feed link**, copy the link, then in Google Calendar choose **Other calendars → + → From URL** and paste it (or use **Add to Google Calendar**). Anyone with the link can read student names, so share it only with tutors. **Make a new link** (owner) breaks the old one. Google refreshes subscribed feeds on its own schedule, usually every 8 to 24 hours; that cannot be made faster.

**Direct link.** `/ChemistryWorks/Scheduler/` opens Chem Scheduler. `Scheduler/index.html` is generated from `index.html` by `npm run stamp:version`; never edit it by hand.

**Rollback:** redeploy the previous Code.gs version and revert the site commit. The new tabs can stay; v6 ignores them.

### Upgrading to 7.6 (group sessions)

The 7.6 site needs Code.gs **7.6.0**: sessions take any number of students and up to 10 tutors.

1. Paste the new `apps-script/Code.gs` over the old one and **Save** (or run `npm run gas:push`).
2. **Deploy > Manage deployments > Edit > Version: New version > Deploy** (same deployment, same URL).
3. Check `YOUR_EXEC_URL?action=ping` reports `7.6.0`.

No setup run is needed. The **Slots** tab gets `co_tutors`, `color`, `title` and `capacity` columns by itself the first time it's used. For Discord @mentions, give each owner and tutor their **Discord user ID** under **People** (viewers are never pinged). Old slots marked `booked` are treated as open sessions, so more students can join them.

**Rollback:** redeploy the previous Code.gs and revert the site commit. Sessions with more than one student keep all their bookings, but older code shows the slot as open.

### Upgrading to 8.0 (Chem Scheduler 2)

The 8.0 site asks for Code.gs **8.0.0**. The only backend change: `csListAll` returns the signed-in user's Google photo
(`me.picture`), so it shows in Chem Scheduler right away. Everything else in 8.0 is site-only.

1. Paste the new `apps-script/Code.gs` over the old one and **Save** (or run `npm run gas:push`).
2. **Deploy > Manage deployments > Edit > Version: New version > Deploy** (same deployment, same URL).
3. Check `YOUR_EXEC_URL?action=ping` reports `8.0.0`.

No setup run, sheet change or Discord change is needed. Until you redeploy, the admin banner reminds you, and
Chem Scheduler shows initials for tutors whose photo has not been saved yet.

**Rollback:** redeploy the previous Code.gs and revert the site commit.

### Upgrading to 8.1 (gradebook, labs, live sessions, guardians and more)

The 8.1 site needs Code.gs **8.1.0**. The admin panel shows a banner until the backend is upgraded, and says which features need it. The site still works against an older backend: the gradebook and the planner keep their edits in the browser, and everything else that needs the backend says so and stays hidden or read-only.

1. Paste the new `apps-script/Code.gs` **and** `apps-script/appsscript.json` over the old ones and **Save** (or run `npm run gas:push`). Code.gs is one file: the 8.1 feature modules are already folded into it, so there is nothing else to paste.
2. **Run `setup()` once** from the editor. It installs the two new triggers (below), creates nothing destructive and keeps every existing tab. Approve the new permission when Google asks: **Google Classroom guardians (read only)**, used only to import guardian emails.
3. **Deploy > Manage deployments > Edit > Version: New version > Deploy** (same deployment, same URL).
4. Check `YOUR_EXEC_URL?action=ping` reports `8.1.0`.
5. Open **Admin > Platform**: the checklist should show `triggers` ticked.

**New triggers** (installed by `setup()` / `setupTriggers()`, which are safe to run again; check **Triggers** in the editor):

| Handler | Runs | What it does |
|---|---|---|
| `cspSendReminders` | hourly | Chem Scheduler reminder emails a day and an hour before a session, and the waitlist and attendance follow-ups |
| `guardianDigestRun` | daily around 07:00 script time | sends the weekly or every-other-week guardian updates for classes whose turn it is |

The existing triggers `pruneSheets` (daily), `publishDueClassroomWork` (hourly) and `csWeekendReminder` (hourly) stay.

**Email quota (MailApp).** Reminders and guardian digests send through `MailApp` as the deploying account. A consumer Google account can send about 100 recipients a day and a Google Workspace account about 1,500 (Google changes these numbers; check the current limit for your account). One guardian email counts once per recipient. Chem Scheduler reminders stop when fewer than 10 sends are left (a line in the **Errors** sheet says so); the guardian digest sends oldest-due first and stops when the quota runs out, then continues the next day. If a school has more guardians than the quota, send every other week, or deploy from a Workspace account.

**Script properties.** Nothing new to set by hand. `CSP_SECRET` (Chem Scheduler links) and `GUARDIAN_SECRET` (guardian page links) are created automatically the first time they are needed; do not delete them or existing links stop working. Set `SITE_URL` (**Project Settings > Script properties**) to your site address, for example `https://YOUR-USER.github.io/ChemistryWorks/`, so that links in emails point to the right place. `ADMIN_KEY`, `GOOGLE_CLIENT_ID` and `ADMIN_EMAILS` are unchanged.

**New sheets** are created on first use (Gradebook, Corrections, Reflections, TestMeta, Planner, ComfortAccommodations, LiveSessions, LabNotebooks, Guardians, Waitlist, SessionLogs and others; the full list is in `docs/ARCHITECTURE.md`). Existing sheets and rows are kept, and new columns on Slots and Bookings are added by themselves.

**Guardian import from Classroom** works only where the school's Google Workspace allows teachers to see guardians. If it does not, the import answers that guardians are not available and the teacher imports a CSV or types emails instead.

**Rollback:** redeploy the previous Code.gs version and revert the site commit. New sheets stay but are ignored. Remove the two new triggers from **Triggers** if you roll back, so they do not fail every hour.

### Upgrading to 9.2 (extra credit in steps of 0.5)

The 9.2 site needs Apps Script **9.2.0** (`Code.gs`, `Sis.gs`, `SisGrade.gs`). Push and deploy a new version as in CLAUDE.md "Updating the Apps Script backend". Nothing new in the sheet: the step is stored in the existing `ecJson` (a missing step means 0.5). No new triggers, permissions or script properties.

### Upgrading to 9.1 (extra credit)

The 9.1 site needs Apps Script **9.1.0**. Paste the new `Code.gs`, `Sis.gs` and `SisGrade.gs` (or run `npm run gas:push`), then **Deploy > Manage deployments > Edit > New version**. No new triggers or permissions. New columns (`ecJson` on SisGradebooks, `ecSkip` and `classIds` on SisItems) and a `SisEc` sheet are added by themselves on first use. Extra credit stays off until a teacher turns it on in ChemSIS **Setup**.

**Rollback:** redeploy 9.0.0 and revert the site commit; the new column and sheet are ignored.

### Upgrading to 9.0 (ChemSIS)

The 9.0 site needs Apps Script **9.0.0**. Apps Script is now **three files** that share one project: `Code.gs`, `Sis.gs` and `SisGrade.gs`.

1. In the Apps Script editor, paste the new `Code.gs`. Then add two script files with **+ > Script**, named `Sis` and `SisGrade`, and paste `apps-script/Sis.gs` and `apps-script/SisGrade.gs` into them. Save. Or run `npm run gas:push`, which pushes every `.gs` file.
2. **Run `setup()` once.** It adds nothing destructive. There are no new triggers and no new permissions.
3. **Deploy > Manage deployments > Edit > Version: New version > Deploy** (same deployment, same URL).
4. Check that `YOUR_EXEC_URL?action=ping` reports `9.0.0`.
5. Open `?admin=true` and choose **ChemSIS**.
   - In **Setup**, check the categories and weights, and set **This sheet is for** (or leave it on **By date**).
   - In **Assignments**, give every "Needs category" assignment a category.

**New sheets** are created the first time ChemSIS opens: `SisGradebooks`, `SisItems`, `SisScores`, `SisNotes` and `SisAudit`. **Bookings** gains the `attendance_by` and `attendance_at` columns by itself.

**No email, Discord or Slack.** ChemSIS sends nothing. Its notifications appear only in the in-app bell.

**Semester 2.** On Dec 18, copy this deployment to a new spreadsheet, using the same steps as for a second teacher below. From Jan 11 the new sheet shows Semester 2 automatically. To switch it earlier, open **Setup** and set **This sheet is for: Semester 2**.

**Rollback:** redeploy the previous version and revert the site commit. The `Sis*` sheets stay but are ignored.

### Copy this deployment for a second teacher

Make a copy of the Google Sheet (File → Make a copy: it copies the bound Apps Script too), set its script properties, deploy it as a Web App, and point a second copy of the site (`js/config.js` `GAS_WEB_APP_URL`, `SHEET_URL`) at it. Move tests across with **Settings → Platform → Download backup / Restore from backup**.

### Add or remove an admin

Open your Google Sheet and go to the **Admins** tab. To **add** an admin, type their Google email in a new row (`Role`: `owner` or `admin`; leave `Added by` / `Added at` empty if you like). To **remove** one, delete their row. No redeploy is needed: the list is read on every request, emails are trimmed and lower-cased, and blank rows are ignored. Keep at least one `owner`. Owners can also do this in **Settings > Admins** in the admin panel (add by email, change role, remove). You cannot remove yourself or the last owner there.

**Updating the script later without changing the URL:** after editing `Code.gs`, choose **Deploy > Manage deployments**, click the pencil (**Edit**) on your existing deployment, set **Version: New version**, and **Deploy**. The `/exec` URL stays the same. If you instead choose **New deployment**, you get a different URL and must update `js/config.js`. Saving the file alone does not change what `/exec` serves.

---

### Workable Launcher sign-in codes (v10.2.0)

Google sign-in does not work inside the Workable Launcher (macOS app). A signed-in user opens **Settings > Workable Launcher** on the website, makes a one-time code (8 characters, 10 minutes, one use) and types it into the Launcher. Nothing to set up: redeploying creates the `LauncherDevices` sheet on first use. It stores a hash of each device token, never the token.

For the Launcher app (all `POST`, text/plain JSON, to the web app URL):

- `{ "action": "launcherRedeem", "code": "ABCD-EFGH", "device": "Mac name" }` returns `{ token, user: { email, name, picture } }`. The token (`cwl_...`) is then sent as `idToken` on any request, like a Google ID token, for students and admins. It stops working when signed out or after 90 days unused.
- `{ "action": "launcherSignOut", "idToken": "<token>" }` signs that device out. `launcherDevices` lists a user's devices.
- In a page of the site, `window.ChemistryWorks.launcherSignIn({ token, user })` signs the page in with a token the Launcher already has. The site keeps it in `localStorage` (`cw:launcherUser`).

## 4. Configure `js/config.js`

Edit the values at the top of `js/config.js`:

| Key | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | Client ID from step 2 |
| `GAS_WEB_APP_URL` | The `/exec` URL from step 3 |
| `SHEET_URL` | Link to your Google Sheet (shown in the admin panel) |
| `ALLOW_DEMO_SIGNIN` | Set to `false` in production so only Google sign-in is offered |
| `ALLOWED_EMAIL_DOMAINS` | Optional, e.g. `['myschool.org']` |

Commit and push. For quick experiments you can also define `window.CHEMISTRYWORKS_CONFIG = {...}` before `js/app.js` loads, but editing the file is the normal route.

---

## 5. GitHub Pages and optional automatic backend deploys

The site deploys to GitHub Pages from `main` after CI passes (`.github/workflows/pages.yml`). Changes reach `main` only through a pull request: open the PR, wait for CI to pass, then merge. A merge whose CI fails on `main` does not deploy, so check the **Actions** tab after merging. Once deployed, every visitor's browser picks up the new version and reloads by itself (`sw.js`); no hard refresh is needed. Add your Pages domain to the OAuth client's Authorized JavaScript origins (step 2).

Site settings can come from repository variables, which are written to `js/config.local.js` at deploy time, so they don't need to be committed.

**Optional: clasp and `gas-deploy.yml`.** To push `Code.gs` from GitHub instead of pasting it:

1. Copy `apps-script/.clasp.json.example` to `.clasp.json` at the repository root and set your script ID. Locally, `npm run gas:push` pushes the backend.
2. In the repository settings add the secrets `CLASPRC_JSON` (the contents of your `~/.clasprc.json` after `clasp login`), `GAS_SCRIPT_ID` and `GAS_DEPLOYMENT_ID`, and `GAS_WEB_APP_URL` as a secret or variable.
3. Run the **gas-deploy** workflow. It pushes, redeploys the existing deployment and checks that `ping` reports the new version.

The manual paste route above still works.

**Google Classroom.** Grade sync runs as the account that deployed the Apps Script. Each teacher who wants sync uses their own deployment (see "Copy this deployment for a second teacher"). Grades that are graded but not released go to Classroom as draft grades; released grades go as assigned grades.

## 6. Creating tests

Open `https://YOUR-SITE/?admin=true`, sign in with a Google account on the Admins sheet, then:

- **Builder** tab: create a test visually or edit JSON, **Preview**, **Save draft** (stored in this browser only), **Download JSON**.
- **Settings** tab: paste your `ADMIN_KEY` (kept for the browser session only) and use **Ping backend** to verify the connection.
- **Publish** sends the test to the **Tests** tab of your sheet. Students can then open it by code from any device, with no redeploy.

Two ways to ship a test:

| | Bundled JSON | Published |
|---|---|---|
| Where | `data/tests/CODE.json` plus an entry in `data/tests/index.json`, committed to Git | Admin panel "Publish" (stored in the sheet) |
| Needs a redeploy | Yes | No |
| Version history | Git | Overwritten on re-publish (same code) |
| Works if Apps Script is down | Yes | No |

Test JSON reference (short): a test has `code`, `title`, optional settings (`timeLimitMinutes`, `shuffleQuestions`, `shuffleOptions`, `showResults`, `showCorrectAnswers`, `passingPercent`, ...) and a `questions` array. Question types are `mcq`, `multi`, `numeric`, `formula`, `truefalse`, `matching`, `lewis` (Lewis dot diagram) and `short` (teacher graded); chemistry notation uses KaTeX with mhchem, e.g. `$\ce{H2O}$`. The full schema, scoring rules and numeric/formula matching behavior are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). [docs/guide.md](docs/guide.md) is a step-by-step authoring guide you can hand to an AI assistant.

---

## 7. Staff page (public site)

The public Staff page (`/site/staff/`) is built from one file, `data/staff.json`. Photos go in `assets/staff/`. Each card shows the short version; clicking it opens a profile with the longer `details` text. You don't need to rebuild anything or redeploy the backend: once you commit and GitHub Pages publishes (about a minute), the page shows the change.

**Before you add anyone:** get each person's OK for their name, role, bio and photo. For students (tutors), use a first name and last initial, and check your school's rules on student photos. Leave a photo out if you're not sure. The page then shows their initials in a ring instead.

### Add a person

1. Open `data/staff.json` on GitHub and click the pencil icon (**Edit this file**).
2. Add one entry to the `people` list for each person. Put a comma between entries:

   ```json
   {
     "groups": ["Teachers", "Tutors"],
     "people": [
       {
         "name": "Ms. Dana Whitfield",
         "role": "Chemistry teacher",
         "group": "Teachers",
         "bio": "Teaches Chemistry and AP Chemistry.",
         "tags": ["Chemistry", "AP Chemistry"],
         "photo": "dana-whitfield.jpg",
         "details": "Office hours are Tuesdays after school.",
         "book": false
       }
     ]
   }
   ```

   | Field | Required | What it does |
   |---|---|---|
   | `name` | Yes | Shown as the card title. Entries without a name are skipped |
   | `role` | No | One line under the name, e.g. "Peer tutor · Senior" |
   | `group` | No | Which heading the card sits under. Use a name from `groups`; if it's missing the card goes under "Staff" |
   | `bio` | No | One or two short sentences |
   | `tags` | No | A list of short labels (topics, courses) |
   | `photo` | No | A file name in `assets/staff/`. Leave it `""` to show initials |
   | `details` | No | Longer text shown only in the profile that opens when someone clicks the card |
   | `book` | No | `true` adds a **Book a session** button (to Chem Scheduler) in the profile. Use it for tutors |
   | `email` | No | Shown as a mail link in the profile. **Only add it for someone who has agreed to publish it** |
   | `hidden` | No | `true` keeps the entry in the file but off the page |

3. `groups` sets the order of the headings. Add a new name (e.g. `"Lab assistants"`) to create a new section.
4. Click **Commit changes**. GitHub checks nothing for you, so keep the quotes, commas and brackets exactly as in the example. If the file has a mistake, the page shows "Couldn't load staff profiles" with **Try again** instead of the list. Paste the file into any JSON checker (search "JSON validator") to find the error.

### Add a photo

1. Make the photo square, at least 400 × 400 px, as a `.jpg` or `.webp` under 200 KB.
2. Name it with lowercase letters and dashes, e.g. `dana-whitfield.jpg`.
3. On GitHub, open the `assets/staff/` folder, click **Add file > Upload files**, drop the photo in and commit.
4. Put the same file name in that person's `"photo"` field.

### Remove or change a person

Edit or delete their entry in `data/staff.json` and commit. To remove a photo, also delete the file from `assets/staff/`.

### Check it

- Open `<your site>/site/staff/` after GitHub Pages finishes (the **Actions** tab shows a green tick).
- Locally: `npm start`, then open http://localhost:3000/site/staff/.
- `?mock=1` (e.g. `/site/staff/?mock=1`) shows the made-up example profiles from `data/staff.example.json`, to preview the layout. Never copy those into `staff.json`.

### Announcements and open tutoring times (10.3.0)

These come from the Apps Script backend, not from a file, so they need the 10.3.0 backend (redeploy it: see CLAUDE.md "Updating the Apps Script backend" or section 5).

- **Announcements:** in ChemWorks (teacher), open **More → Announcements**. Each needs a title and a **last day**; it stops showing after 11:59 pm Pacific on that day. Unchecked **Show on the homepage** saves a draft. At most 3 show at once (soonest ending first) and 20 are stored. They are saved in a new **Announcements** sheet the backend creates on first save. Never put student names in them.
- **Open tutoring times** on the Services page list this week's bookable Chem Scheduler times and the number of open spots. Tutor names, emails and rooms are never sent to signed-out visitors.
- Both are cached for 2 minutes; saving an announcement clears the cache at once.

## 8. Verify end to end

- [ ] Local: `npm start` works; `npm test` and `npm run test:e2e` pass.
- [ ] `YOUR_EXEC_URL?action=ping` returns `success` and a version.
- [ ] Admin panel > Settings > **Ping backend** shows connected.
- [ ] On the live site, the Google sign-in button appears (not the demo form) and signing in shows your name and email.
- [ ] Take one of your tests: answer, submit, and see the score and review.
- [ ] The **Submissions** tab has a new row with the right name, email, test code, score, percentage and JSON responses.
- [ ] Submit the same attempt's retry (**retry-submit** on the results page, or the webhook if enabled): the sheet still has one row for that attempt.
- [ ] Publish a test from the admin panel; open it by code in a private window from another account.
- [ ] Admin > Grading loads the submissions from the Sheet.
- [ ] Go offline (browser dev tools), submit: the result is queued, and it is delivered on the next visit once you are back online.

---

## 9. Troubleshooting

**Google button missing or "Error 400: origin_mismatch" / "The given origin is not allowed for the given client ID".** The page's exact origin is not in the OAuth client's Authorized JavaScript origins. Origins must match scheme, host and port exactly (`http://localhost:3000` is different from `http://127.0.0.1:3000` and from `https://...`). Fix it in Cloud Console, wait a few minutes, and hard-reload.

**"Access blocked: app has not completed verification" / test users only.** The consent screen is External and in Testing status. Add the user as a test user or publish the app (basic scopes need no verification).

**Submissions do not appear in the sheet, and the browser shows no error.** Posts to Apps Script use `mode: 'no-cors'`, so the browser deliberately cannot read the response: any HTTP result looks like an opaque success, and only a network failure is reported. Open the Apps Script **Executions** page to see whether the request arrived and what error it threw. Common causes: the URL is a `/dev` URL, the deployment access is not **Anyone**, or the script was never authorized (run `setup` once).

**Apps Script "Authorization required" or a Google login page instead of JSON.** The deployment is not set to **Execute as: Me / Anyone**, or you have not run a function and granted permissions. Redeploy with the right settings.

**I changed `Code.gs` but behavior did not change.** The web app serves the deployed *version*, not the editor. **Deploy > Manage deployments > Edit > New version > Deploy** (keeps the URL).

**`admin_key_not_configured` / `unauthorized` in the admin panel.** Set the `ADMIN_KEY` script property (step 3.5), and enter the same value under Admin > Settings. Script property changes apply immediately; no redeploy needed.



**The site still shows an old version number.** Check the **Actions** tab: if CI or **Deploy to GitHub Pages** failed or was skipped for the latest `main` commit, the new version was never published. Since 7.4.0, a deployed release replaces older copies by itself within a few seconds of opening the site. A browser stuck on a release older than 7.4.0 before that deploy: close every tab of the site and reopen it, or DevTools → Application → Service workers → Unregister, then reload.

**A test I published is not found.** Codes are upper-cased (`chem101` opens `CHEM101`). Check the **Tests** tab of the sheet and that the page uses the current `/exec` URL.

**Very large tests.** A Sheets cell holds 50,000 characters. Publishing is refused with `test_too_large` beyond about 49,000 characters of test JSON; split the test or ship it as bundled JSON.

---

## 10. Limitations and security

- **Answer keys are client-side.** Grading happens in the browser, so the correct answers are in the downloaded test file and a determined student can find them with developer tools. Treat ChemistryWorks as a **formative, low/medium-stakes** tool (practice, quizzes, checks for understanding), not a proctored exam.
- **Scores are self-reported by the browser.** A student could forge a submission to the Apps Script URL. Compare against the review responses and use the tab-switch and auto-submit flags only as hints.
- **Admin access is checked by Apps Script.** Admins sign in with Google and the backend checks the Admins sheet. The optional `ADMIN_KEY` script property is a Sheet credential; use a long random value and do not commit it.
- **Student data.** The sheet holds names, emails and answers. Keep it private to the teacher account, and follow your school's data-privacy policy (for example FERPA/COPPA). Anyone can POST submissions to the `/exec` URL and read published tests by code, but cannot read results without `ADMIN_KEY`.
- **Quotas.** Apps Script has daily execution limits and the script serializes writes with a lock; this comfortably handles a class at a time.
- **Domain restriction** via `ALLOWED_EMAIL_DOMAINS` is client-side; set the `ALLOWED_DOMAINS` script property (v3) or use an Internal consent screen for enforcement.
- **Results lookup is token-verified (v3).** Students only get their own released review: the backend checks the Google ID token (audience, expiry, verified email) before reading any row. The teacher note is never returned. When the test has *Show correct answers* off, correct answers are removed from the reply.
- **One submission per student relies on Google sign-in.** A student with two Google accounts can submit once per account (`ALLOWED_DOMAINS` narrows this). A forced duplicate is stored as `Extra attempt` (never lost, not counted). Demo sign-in cannot use these features unless `ALLOW_UNVERIFIED_EMAIL` is on.

---

## Corrections to the original sketch (spec section 8)

- OAuth: only **Authorized JavaScript origins** are needed for the Google Identity Services button flow. Redirect URIs are not used and should be left empty. A `127.0.0.1:3000` origin is added alongside `localhost:3000` because they are distinct origins.
- Apps Script: updating the script requires a **new version** on the existing deployment (Manage deployments > Edit), otherwise the `/exec` URL keeps serving old code; "New deployment" creates a new URL.
- Apps Script access must be **Anyone** (not "Anyone with Google account"), and the Web App URL used by the client must be the `/exec` one.
- Browser posts to Apps Script use `Content-Type: text/plain` with `no-cors`; `application/json` would trigger a CORS preflight that Apps Script does not answer.
- The script now also stores published tests and serves results, protected by `ADMIN_KEY`.

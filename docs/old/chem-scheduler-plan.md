# Chem Scheduler — plan

**Status: built in 7.0.0.** Setup steps: DEPLOYMENT.md, "Upgrading to v7 (Chem Scheduler)". Differences from this plan:
- Other casings of `/Scheduler` are handled by `404.html` only. A separate lowercase `scheduler/` folder would collide with `Scheduler/` on Mac and Windows clones.
- The scheduler admin is its own app. Teachers open `?admin=true` and pick **Chem Scheduler** (or go straight to `?admin=true&app=cs`). Tutors who are not ChemistryWorks admins get it at `?view=csadmin`. Old `?admin=true#scheduler` links (Discord embeds) open it too.
- Students' topic and note are stored together in the booking's `note` column.
- Since 7.6.0 a slot is a group session: any number of students can book it, and it can have up to 10 tutors (`tutor_email` leads, `co_tutors` holds the rest, comma-separated). Slot status is only `open` or `cancelled`; the old `booked` status is read as `open`. Slots also have `color` (preset or `#rrggbb`), `title` and `capacity` (blank = unlimited). Tutors join a session with **Me too** (`csJoinSlot`). Booking posts ping the session's tutors; schedule posts ping every owner and tutor with a Discord ID.

A tutoring scheduler built into ChemistryWorks (CW), replacing Setmore. It runs on the existing Apps Script + Google Sheets backend.

## 1. Decisions so far

| Area | Decision |
|---|---|
| Booking | Instant. The student picks an open time and gets a confirmation. |
| Routing | Every class has an assigned Peer Tutor. Students see **times only**, never tutor names. If several tutors are free at a time, the session goes to the student's own tutor; if not, to whichever tutor is free. |
| Availability | Tutors enter their slots by hand. Each slot has its own date, time, length and location. |
| Reminders | On Saturday and Sunday, Discord pings tutors in a reminders channel: "Fill in your spots!" |
| Calendar feed | One iCal feed with full details. Anyone who has the link can read student names. |
| Discord | Posts new bookings, cancellations and changes, schedule edits (days off and holidays), and the weekend reminders. Messages are embeds, not plain text. |
| Entry points | A failed assignment shows "Book tutoring". After sign-in, the home screen offers both **ChemistryWorks** and **Chem Scheduler**. Direct link: **`/ChemistryWorks/Scheduler`** (§8a). |
| Admin panel | Two sections: **ChemistryWorks** (tests) and **Chem Scheduler** (tutoring). |
| Logo | Same treatment as the CW mark, with "CS" in place of "CW". |

## 2. Roles

A separate `Schedulers` sheet, kept apart from `Admins`.

| Role | Can |
|---|---|
| `owner` (you) | Everything, plus managing the Schedulers list. |
| `tutor` | Add and edit their own slots, cancel or move any booking, add days off. |
| `viewer` | Read-only view of the schedule. This is for the teacher, who stays a CW admin but can't change the schedule. |

- On first setup, the sheet is filled in from `Admins` (everyone imported as `viewer`, owner kept as `owner`). After that the two lists are independent.
- Sign-in works like CW admin today: a Google ID token, checked against this sheet. A CW admin who isn't on `Schedulers` doesn't see the Scheduler admin section.

## 3. Data (new sheets)

| Sheet | Columns |
|---|---|
| `Schedulers` | email, name, role, discord_user_id, added_by, added_at |
| `TutorAssignments` | class_id, tutor_email (links to the existing Classes sheet) |
| `Slots` | id, tutor_email, start, end, location, status (open / booked / cancelled), created_by, updated_at |
| `Bookings` | id, slot_id, student_email, student_name, class_id, test_id (optional), note, status, created_at, cancelled_by, cancel_reason |
| `CalendarEvents` | id, title (e.g. "Thanksgiving Break"), type (holiday / day off / event), start_date, end_date, tutor_email (blank = applies to everyone), note |

A day off blocks booking: slots that fall on it are hidden from students. Any slot that was already booked gets flagged so a tutor can deal with it.

## 4. Student flow

1. On the home screen after sign-in, the student picks **Chem Scheduler**. They can also get there from **Book tutoring** on a failed result, which fills in the class and test.
2. They see a week or month view of open times. Overlapping slots from different tutors merge into one time. Holidays and days off appear as labelled blocks, like a normal calendar.
3. They pick a time and add a topic or note. The server then picks the tutor: their own tutor if free, otherwise the first free tutor. It locks the slot (`LockService`, so two students can't book the same one) and confirms.
4. The confirmation shows the time and location. The student's "My sessions" list shows who the tutor is once the session is booked. **Open question below.**
5. Students can cancel their own booking up to a cutoff. **Open question below.**

## 5. Tutor and owner flow (Admin, Chem Scheduler section)

- **My slots**: add one-off slots or several at once (pick dates, time, length, location), then edit or delete them.
- **Bookings**: a list and a calendar of every booking, with cancel and move actions. The student gets a notification.
- **Calendar**: add, edit or delete holidays, days off and events, each with a name.
- **Assignments** (owner): map each class to a Peer Tutor.
- **People** (owner): manage the Schedulers list and Discord IDs.
- **Feed link**: shows the iCal URL with a Copy button and an "Add to Google Calendar" button.

## 6. iCal feed

- The endpoint is `doGet?action=ical&k=<secret>` and returns `text/calendar` with every booking, open slot (optional), holiday and day off.
- The secret token is stored in Script Properties, and the owner can rotate it, which breaks old links.
- **Limitation:** Google Calendar decides how often to re-fetch a subscribed iCal URL, usually every **8 to 24 hours**. Nothing can make it refresh sooner, so "updates instantly in Google Calendar" can't be done with an iCal link.

## 7. Discord

Discord webhooks are called from Apps Script with `UrlFetchApp`. The URLs live in Script Properties, never in the site code.

| Channel webhook | Posts |
|---|---|
| `#cs-bookings` | 🟢 New booking, 🔴 Cancelled, 🟡 Moved. Each is an embed with student, class or period, test failed (if any), note, time, length, location and tutor, plus a link to the admin view. |
| `#cs-schedule-changes` | Holiday or day off added, edited or removed. |
| `#reminders` | Saturday at 12 pm, @everyone: "Fill in your spots!" with each tutor's slot count. Sunday at 12 pm, repeated only if no slots are posted yet (see §10.7). |

Embed colors match the CW brand. A failed post is logged and retried once, and never blocks a booking.

## 8. Design (design system v2)

Every screen is built from `docs/old/design-system/cs-design-system.css` (moves to `css/` during the build, with its hex values turned into `base.css` tokens per `brand-names.test.mjs`), following the rules in `docs/old/chem-scheduler-design-system.md`, with `docs/old/design-system/chem-scheduler.html` as the reference. No hard-coded colors, sizes or fonts in the Chem Scheduler views. Load the CSS only on Chem Scheduler screens and the shared pieces listed below.

| Screen | Components |
|---|---|
| Home chooser (after sign-in) | `.cs-apps` with two `.cs-app` cards: ChemWorks (`mark.png`) and Chem Scheduler (`cs-mark.svg`). It remembers the last one used. This is the one piece that also appears on the ChemWorks side |
| Failed result / repeated-failure pop-up (ChemWorks) | `.cs-banner` with an icon tile and a **Book tutoring** button. A `.cs-dialog` for the repeated-failure pop-up |
| Student booking | `.cs-tabs` (Week, My sessions). `.cs-week` on desktop and `.cs-agenda` under 720 px. Slots are placed with `--start` and `--dur` from the slot data. Holidays use `.cs-week__col--off` |
| Confirm booking | `.cs-dialog` with the topic `.cs-field`, an optional note, and a primary button worded with the time ("Book 4:00 PM"). The button shows `aria-busy` while the lock is taken |
| After booking | A `.cs-toast` ("Booked for Tue, Dec 9 at 4:00 PM") and an in-app notification. The session card uses `.cs-time`, location, and the tutor name once the reveal time has passed (§10.3) |
| Admin: Chem Scheduler | `.cs-tabs` (Bookings, My slots, Calendar, Assignments, People, Policies, Feed link). Lists use `.cs-table` and statuses use `.cs-tag`. Bookings have an **Email student** ghost button. The calendar reuses `.cs-week` with tutor names shown |
| Admin: ChemWorks, At-risk students | `.cs-table` with recent scores in mono, a `.cs-tag--atrisk` or booked status, and a **Copy link** button |
| Discord | The embed layout and color bars from the design system doc (§ Discord embeds). Bot avatar: `cs-app-icon` exported to PNG |
| Empty, loading and error states | `.cs-empty` ("No open times this week. New times are usually posted by Sunday"), `aria-busy` buttons, `.cs-error` under fields |

- **Logo and icons:** the PWA and Discord avatar use `cs-app-icon.svg`, the browser tab uses `cs-favicon.svg`, and headers use `cs-lockup.svg` / `cs-lockup-dark.svg`. Export PNGs at 64, 180 and 512 px next to the SVGs.
- **Dark theme:** follow the user's ChemWorks appearance setting by setting `data-theme="dark"` on the Chem Scheduler root.
- **Accessibility:** a keyboard-only booking path (Tab to a slot, Enter, then fill the dialog), visible focus rings, and zero axe violations at 375, 768 and 1280 px.
- **Later:** the same token file is the starting point for the `/WorkableProjects` UI refresh. Swap the brand colors, keep everything else.

## 8a. Direct link: `https://workableprojects.github.io/ChemistryWorks/Scheduler`

Chem Scheduler gets its own permanent link, just as ChemistryWorks has `https://workableprojects.github.io/ChemistryWorks/`. It opens straight to the Chem Scheduler main page (the student booking view), not the home chooser.

- **How it works on GitHub Pages:** add a real folder, `Scheduler/index.html`. It loads the same app with the scheduler view selected, so the address bar keeps `/Scheduler`. A real file returns HTTP 200, with no redirect flash, and works when shared in Discord, email or Classroom.
- **Other spellings:** GitHub Pages paths are case-sensitive. `/scheduler` and `/Scheduler/` both have to work, so:
  - Add a small `scheduler/index.html` that redirects to `/Scheduler`.
  - Extend `404.html` so any other casing (e.g. `/SCHEDULER`) goes to `/Scheduler` instead of the ChemistryWorks home.
- **Sign-in:** a student who isn't signed in sees the normal sign-in card. After signing in, they come back to `/Scheduler`, not the ChemistryWorks home.
- **Deep links:** this link is the base for every scheduler link the app or Discord produces:
  - `/Scheduler?from=test&id=<testId>` comes from the "Book tutoring" button and fills in the class and test.
  - `/Scheduler#sessions` opens "My sessions".
  - The **Copy tutoring link** button (at-risk list) copies `/Scheduler`. The **Open in admin** link in Discord embeds uses `?admin=true#scheduler`.
- **Home chooser:** the Chem Scheduler card on the home screen links to `/Scheduler` too, so there's one URL for the scheduler everywhere.
- **App setup:** register `/Scheduler` in the service worker (`sw.js`, `sw-list.js`) so it works offline. Give it its own `<title>` ("Chem Scheduler") and favicon (`cs-favicon.svg`) so the browser tab is clearly the scheduler. The PWA manifest gets a "Chem Scheduler" shortcut pointing to it.
- **Tests:** an e2e test opens `/Scheduler`, `/scheduler`, and `/Scheduler?from=test&id=X` (signed in and signed out), and checks that each lands on the right view.

## 9. Build phases

1. **Backend**: new sheets, `Schedulers` auth, slot, booking and calendar CRUD with locking, routing logic, tests.
2. **Student UI** (built on design system v2, §8): home chooser, week and agenda views, booking flow, "My sessions", the Book tutoring button on failed results.
3. **Admin UI**: split into CW and CS sections, plus slots, bookings, calendar, assignments and people.
4. **Integrations**: iCal endpoint, Discord webhooks (embed spec from §8) and the weekend trigger.
5. **Brand and polish**: export the PNG icons, wire up the favicon and manifest for Chem Scheduler, axe and Playwright checks at three widths, dark theme pass.
6. **Release**: e2e tests (book, double-book race, day-off blocking, permission checks). Major version **7.0.0** (it needs a backend redeploy), a `BACKEND_VERSION` raise, changelog entry, and updated DEPLOYMENT.md (webhook and iCal setup steps).

## 10. Resolved decisions (round 2)

1. **Calendar: iCal link only.** No direct Google Calendar sync. The feed is rebuilt on every create, edit or cancel, so it's always current when Google next fetches it. Google decides how often that is (often hours), and that can't be changed.
2. **Student cancellation:** a setting (on or off, plus a cutoff in hours) on one **Tutoring policies** page that applies to every session. The rest of the settings below live on the same page.
3. **Tutor name:** students see time and location only. The tutor's name appears **N hours before the session** (setting, default 24). If only one tutor has slots that week, the name shows from the start.
4. **Booking window:** a fixed week from **Saturday to the next Saturday**. Students can't book outside the current window. For example, on Friday they can't book the following Sunday. A setting limits how many sessions a student can have booked per window (default 1).
5. **Notifications:** the student gets an in-app confirmation. Because the district blocks Google integration, the app sends no email. Instead, the Discord embed and the admin booking view show a **"Email student"** button (`mailto:` with the details filled in) to remind the tutor to reach out. The iCal link is the student-facing calendar option.
6. **Tutoring suggestion:** shown when the score is below the test's pass mark **or** in the F to D+ range (below 70%, using the scale in `js/views/admin/stats.js`). D grades count as at-risk. The scale is shared from one place so the two never drift apart.
7. **Weekend reminder:** Saturday 12:00 pm in `#reminders` with **@everyone**. Sunday 12:00 pm again, with @everyone, **only if no slots have been posted** for the next window. The time and channel are settings.

## 11. Repeated-failure alert (new)

Applies when a student has **2 or more at-risk scores (F to D+, or below pass mark) within their last 5 assignments**. Both numbers are settings on the Tutoring policies page.

- **Student (ChemistryWorks):** a pop-up at sign-in or after a result: "You've struggled on a few assignments. A tutoring session could help." It has a **Book tutoring** button that opens Chem Scheduler. It shows once per new at-risk result (not every visit) and can be dismissed.
- **Teacher and tutors (admin):** an "At-risk students" list in the ChemistryWorks admin section, showing the recent failed tests and whether the student has booked. Each row has a **Copy tutoring link** button so they can send it to the student.
- **Discord (optional, setting):** a post to `#cs-bookings` when a student first crosses the threshold.

## 12. Discord setup (done at the end of the build)

| Channel | Used for | Script Property |
|---|---|---|
| `#cs-bookings` | New bookings, cancellations, moves, at-risk alerts | `DISCORD_WEBHOOK_BOOKINGS` |
| `#cs-schedule-changes` | Holidays, days off, slot changes | `DISCORD_WEBHOOK_SCHEDULE` |
| `#reminders` | Saturday and Sunday 12 pm @everyone reminders | `DISCORD_WEBHOOK_REMINDERS` |

When the build is done, the agent must tell the owner to:
1. In each channel: **Edit Channel → Integrations → Webhooks → New Webhook → Copy URL**.
2. Paste each URL into Apps Script → Project Settings → Script Properties under the names above. These URLs are never committed to the repo.
3. Run `setup` once to install the weekend triggers.
4. Copy the iCal link from Admin → Chem Scheduler → Feed link into Google Calendar (**Other calendars → From URL**).

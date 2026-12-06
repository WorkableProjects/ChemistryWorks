# Chem Scheduler — plan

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
| Entry points | A failed assignment shows "Book tutoring". After sign-in, the home screen offers both **ChemistryWorks** and **Chem Scheduler**. |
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
  - **If you need it instantly:** Apps Script can also write each event straight into a real Google Calendar (via `CalendarApp`) that you own and share. That updates within seconds. I recommend doing both: the iCal link for anyone, plus the shared Google Calendar for staff who need to see changes right away. **Decision needed.**

## 7. Discord

Discord webhooks are called from Apps Script with `UrlFetchApp`. The URLs live in Script Properties, never in the site code.

| Channel webhook | Posts |
|---|---|
| `#tutoring-bookings` | 🟢 New booking, 🔴 Cancelled, 🟡 Moved. Each is an embed with student, class or period, test failed (if any), note, time, length, location and tutor, plus a link to the admin view. |
| `#tutoring-schedule` | Holiday or day off added, edited or removed. |
| `#tutor-reminders` | Saturday and Sunday (time-driven trigger): "Fill in your spots for next week!" It @-mentions each tutor (by `discord_user_id`) and lists how many slots each has for next week. |

Embed colors match the CW brand. A failed post is logged and retried once, and never blocks a booking.

## 8. Home screen and logo

- After sign-in, a chooser with two cards: **ChemistryWorks** (Tests) and **Chem Scheduler** (Tutoring). Both are always visible. The last one used is remembered.
- The Scheduler logo uses the same shape, type and colors as the CW mark, with "CS" in place of "CW". Files: `assets/brand/cs-*.svg` and PNG icon sizes.

## 9. Build phases

1. **Backend**: new sheets, `Schedulers` auth, slot, booking and calendar CRUD with locking, routing logic, tests.
2. **Student UI**: home chooser, scheduler calendar view, booking flow, "My sessions", the Book tutoring button on failed results.
3. **Admin UI**: split into CW and CS sections, plus slots, bookings, calendar, assignments and people.
4. **Integrations**: iCal endpoint, Discord webhooks and weekend trigger, and the optional Google Calendar sync.
5. **Brand**: CS logo, icons, home cards.
6. **Release**: e2e tests (book, double-book race, day-off blocking, permission checks). Major version **7.0.0** (it needs a backend redeploy), a `BACKEND_VERSION` raise, changelog entry, and updated DEPLOYMENT.md (webhook and iCal setup steps).

## 10. Open questions

1. **Instant Google Calendar updates:** do you also want the direct Google Calendar sync (§6)?
2. **Student cancellation:** can students cancel their own bookings, and up to how long before the session (e.g. 2 hours)?
3. **Tutor name after booking:** should the student see who their tutor is once booked, or only the time and location?
4. **Booking limits:** should there be a maximum number of upcoming sessions per student (e.g. 1)? Should booking only be allowed after a fail, or at any time?
5. **Student notifications:** should students also get an email confirmation, or just the in-app notification?
6. **"Fail" threshold:** what score counts as failing for the recommendation? Is it the test's existing pass mark?
7. **Reminder time:** what time on Saturday and Sunday should the reminder go out? Should it repeat until a tutor posts slots?

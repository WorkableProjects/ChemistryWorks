# ChemSIS guide (9.0.0)

ChemSIS is the tutoring gradebook in the ChemistryWorks family. Its grades look like Aeries but are **not official**; your Aeries grade is the one that counts. The screenshots in `docs/old/screenshots/v9-wave3/` use made-up students.

## Teachers and peer tutors

Open `?admin=true` and choose **ChemSIS**. The class picker is at the top, next to the grading period ("Semester 1 · Aug 6 – Dec 18").

- **Home**: each class's average, missing work, tutoring this week, and **Needs attention** (missing work, under 70%, two or more no-shows).
- **Gradebook**:
  - Click a cell, or use the arrow keys, and type a score. Enter saves and moves down; Tab moves right.
  - **E** marks Excused, which doesn't count. **M** marks Missing, which counts as 0 right away.
  - Ctrl+D fills blanks down; Ctrl+Z undoes.
  - The panel on the right shows the ChemWorks score and the history. Changing a ChemWorks score needs a reason.
  - The people icon in a column header opens **Grade in bulk**.
- **Assignments**:
  - Every ChemWorks assignment appears by itself as **Needs category** and counts toward nothing until you pick one. A category applies to every class.
  - **Add assignment** creates paper work.
  - **Import from ChemWorks** brings in any published ChemWorks test, even one not assigned to a class, for the classes you pick.
  - **Link to ChemWorks** merges a hand-made assignment into a ChemWorks test and keeps the scores you typed.
  - **Score** opens one assignment for the whole class.
- **Tutoring**: sessions and attendance. Mark attendance in Chem Scheduler (Present, Late, Absent, or **Mark all present**).
- **Students**: search, then open a profile with classes and periods, accommodations, notes only tutors see, the trend chart, and the cost of each missing assignment.
- **Reports**: Assignments by topic, Missing work, Grade distribution and Tutoring vs. grade. Each one prints or downloads as CSV.
- **Setup**:
  - Categories and weights, which must add to exactly 100%.
  - The missing-work rule.
  - The letter scale.
  - **This sheet is for**: Semester 1, Semester 2 or By date.

**Extra credit (9.1):** turn on **Calculate extra credit** in **Setup**. Every assignment worth points counts automatically; to leave one out, edit it on **Assignments** and turn off **Counts toward extra credit**. Of the first R assignments by due date (default 8), each one where the student finished at least 70% **and** earned at least 70% of the points adds 2.00 ÷ R points (0.25), up to 2.00. R, the threshold and the cap are in Setup. A student's profile shows it, with **Exclude from extra credit**, a **Manual** amount, and **Add or take away extra credit** (+/− points on top of what was earned); the last two need a reason. **Reports → Extra credit** prints a Progress or Final report; the Setup switch **Show extra credit status at the bottom of reports** adds it to the other reports. Extra credit is added once, as percentage points, on top of the course grade. Since 9.2 the total counts in steps of 0.5, rounded down (0, 0.5, 1.0, 1.5, 2.0; change the step in Setup), and the Extra credit report has a **Minimum**: students under it count as 0 in that report.

**New semester:** each semester has its own spreadsheet. After Dec 18, set up a copy for Semester 2 (see DEPLOYMENT.md, "Upgrading to 9.0"). It switches to Semester 2 by itself on Jan 11.

## Students

Open the **ChemSIS** card on your home page. You see only your own grades.

- **Dashboard**: your grade on a scale, missing work, and your next tutoring session.
- **Gradebook details**:
  - Every assignment, plus totals by category.
  - **What if?** tries practice scores and saves nothing.
  - **Print by topic** prints the Assignments by topic report for you.
- **Tutoring**: your sessions and attendance. Book or cancel in Chem Scheduler.
- **Profile**: your classes and periods, and your accommodations.
- **The bell** tells you about new scores, work that just became missing, and attendance being marked.

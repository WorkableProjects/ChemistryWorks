# ChemSIS accessibility notes (9.0.0)

ChemSIS targets WCAG 2.1 AA, plus 2.2 target size (24 px minimum, 44 px on touch) and focus not obscured. See `docs/old/v9-sis-ui-plan.md` §13 and §19.

## Checked automatically (e2e, CI)

- **axe** (wcag2a, wcag2aa, wcag21aa, wcag22aa, best-practice) on every ChemSIS page, at 360, 768 and 1366 px, in light and dark.
  - Staff pages: Home, Gradebook (read and edit, with the inspector open), Setup, Assignments (and its dialogs), Tutoring, Students, profile, Reports.
  - Student pages: Dashboard, Gradebook details, what-if, Tutoring, Profile.
- **Contrast:** grade letter chips, score-cell tints, the missing cell, hover tint and what-if colours are asserted in `test/unit/contrast-tokens.test.mjs`. The light-mode B, C and D letter colours were fixed (4.89, 5.06 and 4.75 : 1).
- **Keyboard:**
  - The gradebook grid has one tab stop, arrow keys, Enter/Tab while editing, and E, M, fill-down and undo.
  - Attendance controls in Chem Scheduler use arrow keys.
  - Dialogs trap focus and return it when they close.
- **No sideways page scroll** at 360 px; the grid scrolls inside its own box.
- **Grades are never shown by colour alone:**
  - Every status is an icon plus a word (Missing, Excused, Not released).
  - Letters are text.
  - A percent is never coloured.

## CSS safety nets (`css/sis.css`, end of file)

- **Reduced motion** (`prefers-reduced-motion` or the app's Motion setting): every ChemSIS transition and animation is off.
- **More contrast** (`prefers-contrast: more`): muted text becomes body text, and hairlines become full borders.
- **Forced colours** (Windows High Contrast):
  - Focus and the selected cell use `Highlight`.
  - Missing, conflict and failed cells get a solid outline; excused and not-released cells get a dashed one.
  - The scale and weight bars draw in `CanvasText`.
- **200 % zoom** (683 px on a 1366 px screen) uses the tablet layout; long names and titles wrap.

## Manual pass still to do before release sign-off

Not yet done: a real screen-reader run, which no one has performed. Run it once on a school Chromebook (ChromeVox) and once on a Mac (VoiceOver), then note the result here.

1. **Gradebook:** arrow through a row. Each cell should read as "student, assignment, 8 of 10, B band", or as "Missing", "Excused" or "Not released". Press Enter to type a score and Esc to cancel.
2. **Grades:** a grade chip should read "B plus, 88.41 percent", never "B dash".
3. **Grade scale:** it should read as one image with its label, e.g. "88.41 percent. B plus is 87 to under 90 …".
4. **What-if:** turn it on and change a score. The live region should announce the new percent, and nothing should be saved.
5. **Setup:** at 95 % the Save button should explain why it is blocked.
6. **Notifications:** the bell should read its count, and each item should read as one sentence.
7. **Printing:** in a printed report, letter bands should appear as text.

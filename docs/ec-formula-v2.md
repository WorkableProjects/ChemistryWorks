# ChemSIS extra credit formula v2

Built in 10.0.0: `js/lib/sis/ec.js`, mirrored in `apps-script/SisGrade.gs` (`test/unit/backend-sis-ec.test.mjs` runs both). Settings: **Setup > Extra credit**.

```
EC = Max × ( 70% × Quality + 30% × Participation )
```

Quality and Participation each run from 0 to 1, so EC runs from 0 to Max (default 2 percentage points). Every weight and threshold below is a setting; the defaults are shown.

## Which assignments count

- Only assignments ticked **Counts toward extra credit**. New and imported assignments are ticked automatically.
- All of them in the semester. Excused assignments are left out.

## Quality (70%)

For each turned-in, graded extra credit assignment:

```
Assignment Quality = 30% × Completion Credit + 70% × Score Credit
```

- **Completion** = questions answered ÷ questions on the test. A manual assignment is 100% once scored.
- **Score** = points ÷ points possible, capped at 100%.
- **Credit** for each one climbs evenly from 0 at 50% to full at 90% (70% earns 0.5, 80% earns 0.75). There's no pass/fail cliff.
- **Under 70% complete:** that assignment's Quality is **0**.
- **No late factor.** The due date is the end of the semester.

**Quality = the average Assignment Quality.** An assignment that scores 0 is one entry in the average: it lowers Quality but never cancels it. Quality and Participation are averaged first and then added by weight; nothing is multiplied together.

Missing work isn't averaged into Quality (Participation covers it). Work waiting for teacher grading joins Quality once it's graded. Until anything is graded, Participation carries the whole formula.

## Participation (30%)

```
Participation = extra credit assignments turned in ÷ all extra credit assignments in the semester
```

## Effort

Effort isn't part of the formula. A teacher rewards effort (tutoring, for example) with the student's **+/- adjustment**, which needs a reason.

## Teacher controls

- **+/- adjustment:** added after the formula; never below 0.
- **Manual amount:** replaces the formula for that student.
- **Exclude:** no extra credit for that student.
- **Minimum participation** (off by default): below it, the formula gives 0.

## Rounding

Normal rounding to the nearest **0.5** (a setting): 1.24 counts as 1.0, 1.25 as 1.5, 1.75 as 2.0.

**Final grade = course grade + EC**, added once, as percentage points.

## Settings

| Setting | Default |
|---|---|
| Most extra credit | 2 |
| Round to the nearest | 0.5 (0 = no rounding) |
| Quality % / Participation % | 70 / 30 (must add up to 100) |
| Completion % / Score %, inside each assignment | 30 / 70 (must add up to 100) |
| Counts as 0 below (% complete) | 70 |
| Starts earning at / Full credit at | 50% / 90% |
| Minimum participation | 0 (off) |
| Show on reports | On |

Older settings migrate automatically: on/off, the cap and reports carry over. A v1 threshold becomes the middle of the earning range.

## Worked example

Max 2. Eight extra credit assignments; six turned in.

| # | Completion | Score | Completion credit | Score credit | Assignment Quality |
|---|---|---|---|---|---|
| 1 | 100% | 92% | 1 | 1 | 1.000 |
| 2 | 100% | 80% | 1 | 0.75 | 0.825 |
| 3 | 90% | 70% | 1 | 0.50 | 0.650 |
| 4 | 60% | 55% | under 70% complete | | 0.000 |
| 5 | 100% | 95% | 1 | 1 | 1.000 |
| 6 | 100% | 85% | 1 | 0.875 | 0.9125 |
| 7, 8 | Missing | | | | (Participation only) |

- Quality = 4.3875 ÷ 6 = **0.731**
- Participation = 6 ÷ 8 = **0.75**
- EC = 2 × (0.7 × 0.731 + 0.3 × 0.75) = **1.47**, which rounds to **1.5**

# ChemSIS extra credit formula v2 (brainstorm, not built yet)

Status: proposal for review. Nothing in the app has changed. Building it needs the same change in `js/lib/sis/ec.js` and `apps-script/SisGrade.gs` (the parity test runs both), so it needs a **backend redeploy** and a minor version bump.

## What's wrong with v1

`EC = min(max, max × qualifying ÷ R)`: each of the first R assignments (by due date) is pass/fail. It passes only if completion ≥ 70% **and** score ≥ 70%.

- **A cliff:** 69% on both earns nothing; 70% earns full credit for that assignment.
- **It only counts passes.** It ignores how much a student did beyond the bar, lateness, and effort like tutoring.
- **It only reads the first R assignments**, so work after the 8th never counts.
- **Fuzzy scope:** every assignment counts unless unticked, instead of the ones the teacher marks for extra credit.

## v2 in one line

```
EC = max × ( wP × Participation  +  wQ × Quality  +  wE × Effort )
```

The weights wP + wQ + wE add up to 100%. The result is capped at `max`, the teacher's +/- adjustment is added, and then it's rounded to `step`. Manual override and the "exclude student" switch stay as they are.

### 1. Participation: did they do the EC assignments?

```
Participation = turned in ÷ EC assignments due so far
```

- The **denominator** is the assignments marked for extra credit whose due date has passed. EC grows fairly during the term instead of starting at a penalty. Assignments that aren't due yet don't count against anyone.
- **Excused** assignments are left out of both the top and the bottom.
- **Turned in** means anything scored, including work still waiting for teacher grading.

### 2. Quality: how well did they do the ones they turned in?

The average of one quality value per turned-in, graded EC assignment:

```
qᵢ = ( wC × ramp(Completionᵢ) + wS × ramp(Scoreᵢ) ) × Timingᵢ
Quality = average of qᵢ
```

- **Completionᵢ** = questions answered ÷ questions on the student's test (ChemWorks-linked). For a manual assignment it's 100% once scored.
- **Scoreᵢ** = points ÷ points possible, capped at 100% so bonus points don't inflate it.
- **ramp(x)** replaces the 70% cliff with a slope. It's 0 below the *start* (default 50%), 1 at or above *full credit* (default 90%), and climbs evenly in between. 70% earns half, 80% earns three quarters.
- **Timingᵢ:** 1.0 on time; the *late multiplier* (default 0.75) if late.
- **Weights inside an assignment:** completion 40%, score 60% (defaults).
- Assignments still waiting for teacher grading count for Participation, not Quality, until they're graded.

Missing work isn't averaged into Quality as a zero; Participation already accounts for it. That way a student who skipped one assignment isn't penalised twice.

### 3. Effort (optional): more factors

The teacher turns on any of these. Each gives a value from 0 to 1; Effort is the average of the ones turned on. With none on, wE is 0.

| Factor | Value | Data it uses |
|---|---|---|
| **Tutoring** | Sessions attended ÷ target (e.g. 4 a term), capped at 1. "Late" counts as attended | Chem Scheduler attendance (already synced to ChemSIS) |
| **Improvement** | How much the average score of the second half of the EC assignments beat the first half, scaled so +20 points = 1. 0 if it didn't improve | The same scores |
| **On-time streak** | The share of EC assignments turned in on time | Late flag, due dates |
| **Full completion** | The share of turned-in EC assignments with every question answered | Completion |

### Optional gate

**Minimum participation** (off by default, e.g. 50%): below it, the formula gives 0. This stops one great assignment out of ten from earning much.

## Settings (the page holds only the formula)

| Setting | Default | Notes |
|---|---|---|
| Extra credit on | Off | As now |
| Maximum | 2.0 percentage points | As now |
| Which assignments count | **Only ones marked "Counts toward extra credit"** | Opt in, replacing v1's opt out. Option: "Every assignment worth points" |
| Weights | Participation 40%, Quality 60%, Effort 0% | Three sliders locked to a 100% total |
| Inside an assignment | Completion 40%, Score 60% | One slider |
| Ramp | Starts at 50%, full credit at 90% | Replaces the single 70% threshold |
| Late multiplier | 0.75 | 1.0 = lateness doesn't matter |
| Effort factors | None on | Tutoring target, improvement, on-time, full completion |
| Minimum participation | Off | Optional gate |
| Rounding | Down to 0.25 | v1 rounds down to 0.5. Options: 0.25, 0.5, none, or **nearest** instead of down |
| Show on reports | On | As now |

A **live preview** on the settings page shows the formula with the current values and three example students (strong, average, struggling) with their EC, so the teacher sees what a change does before saving.

## Worked example

The defaults with max 2.0. Eight EC assignments are due; the student turned in six.

| # | Completion | Score | On time | ramp(C) | ramp(S) | qᵢ |
|---|---|---|---|---|---|---|
| 1 | 100% | 92% | Yes | 1 | 1 | 1.000 |
| 2 | 100% | 80% | Yes | 1 | 0.75 | 0.850 |
| 3 | 90% | 70% | Late | 1 | 0.50 | 0.700 × 0.75 = 0.525 |
| 4 | 60% | 55% | Yes | 0.25 | 0.125 | 0.175 |
| 5 | 100% | 95% | Yes | 1 | 1 | 1.000 |
| 6 | 100% | 85% | Yes | 1 | 0.875 | 0.925 |
| 7, 8 | Missing | | | | | (Participation only) |

- Participation = 6 ÷ 8 = **0.75**
- Quality = (1 + 0.85 + 0.525 + 0.175 + 1 + 0.925) ÷ 6 = **0.746**
- EC = 2 × (0.4 × 0.75 + 0.6 × 0.746) = 2 × 0.7475 = **1.495**, rounded down to 0.25 = **1.25 points**

v1 for the same student: five assignments pass the 70/70 bar, so 5 ÷ 8 × 2 = 1.25, rounded down to 0.5 = **1.0**. v1 gives no credit for assignment 4 and no penalty for the late one. v2 gives partial credit for both.

## Student view

Instead of "3 more needed", the student sees a short breakdown with the same numbers the teacher sees:

- Participation 6 of 8 · Quality 75% · Effort (if on)
- **What would raise it:** "Turn in the 2 missing assignments: +0.30" (computed by running the formula again with them at the class median)

## Migration

- Existing `settings.ec` values map onto v2: `max` and `step` carry over, the old threshold becomes the middle of the ramp (start = threshold − 20, full = threshold + 20), and `required` is dropped.
- Classes keep v1 until the teacher opens EC settings and saves v2. A "Formula version" flag avoids grades jumping mid-term without warning.
- The +/- adjustment, manual override and exclusion carry over unchanged.

## Open decisions

1. Opt in (only marked assignments) or keep opt out (every assignment unless unticked)?
2. Denominator: assignments **due so far** (fair during the term), or **all EC assignments in the term** (a student sees the whole target from day one)?
3. Rounding: down to 0.25, down to 0.5 (as now), or to the nearest?
4. Which effort factors to build first. Tutoring attendance is the most meaningful; improvement is the most motivating.
5. Turn v2 on for every class at once, or per class with the version flag?

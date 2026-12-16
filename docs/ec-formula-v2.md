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
EC = max × ( 50% × Quality  +  20% × Participation  +  30% × Effort )
```

Each part is a number from 0 to 1, so EC runs from 0 to `max`. The teacher's +/- adjustment is added, then the total is rounded to `step`. Manual override and "exclude student" stay as they are. The three weights are settings (defaults 50/20/30) and always add up to 100%.

### 1. Quality (50%): how well they did the EC assignments they turned in

The average of one value per turned-in, graded EC assignment:

```
qᵢ = ( 40% × ramp(Completionᵢ) + 60% × ramp(Scoreᵢ) ) × Timingᵢ
```

- **Completionᵢ** = questions answered ÷ questions on the student's test (ChemWorks-linked). For a manual assignment it's 100% once scored.
- **Scoreᵢ** = points ÷ points possible, capped at 100%.
- **ramp(x):** 0 below 50%, 1 at or above 90%, climbing evenly in between. No 70% cliff.
- **Timingᵢ:** 1.0 on time, 0.75 late (setting).
- Missing work isn't averaged in as a zero (Participation covers it). Work still waiting for teacher grading joins Quality once graded.

### 2. Participation (20%): did they do them

```
Participation = turned in ÷ EC assignments due so far
```

Excused work is left out of both the top and the bottom. Assignments not yet due don't count against anyone.

### 3. Effort (30%): the most detailed part

Effort is built from **5 pillars and 14 factors**, all from data ChemistryWorks already records. Each factor gives a value from 0 to 1. Within a pillar the factors are averaged; the pillars are then combined with their weights.

```
Effort = Σ pillar weight × average(factors in the pillar that apply to this class)
```

#### Pillar A: Getting help (30% of Effort)

| # | Factor | Value from 0 to 1 | Data |
|---|---|---|---|
| A1 | **Tutoring attended** | Sessions attended ÷ target for the term (default 4), capped at 1. A late arrival counts 0.75 | Chem Scheduler attendance |
| A2 | **Reliability** | 1 − no-shows ÷ sessions booked. No bookings: the factor is skipped, not scored 0 | Bookings, no-shows |
| A3 | **Came back** | Share of weeks with a low EC score (below the ramp's full-credit point) that were followed by a tutoring session within 7 days | Scores, due dates and attendance together |

#### Pillar B: Learning from mistakes (25%)

| # | Factor | Value from 0 to 1 | Data |
|---|---|---|---|
| B1 | **Test corrections** | Corrections submitted ÷ corrections possible on EC tests that allow them, weighted by approval: an approved correction counts 1, a pending one 0.5, a rejected one 0.25 | Corrections sheet |
| B2 | **Reflections** | Reflections written ÷ target (default 2 a term) | Portfolio reflections |
| B3 | **Retake growth** | On retaken EC tests: (new score − old score) ÷ (100% − old score), average. No retakes: skipped | Submissions (attempts) |

#### Pillar C: Practice (15%)

| # | Factor | Value from 0 to 1 | Data |
|---|---|---|---|
| C1 | **Practice coverage** | EC tests the student also practised in Game mode ÷ EC tests with Game mode on | Leaderboard |
| C2 | **Practice depth** | Average of (best game score ÷ that game's cap) on the tests practised | Leaderboard |

#### Pillar D: Work habits (20%)

| # | Factor | Value from 0 to 1 | Data |
|---|---|---|---|
| D1 | **On time** | Share of turned-in EC assignments that weren't late | Late flag |
| D2 | **Early** | Share turned in at least 24 hours before the due time | Submitted at, due date |
| D3 | **Finished in full** | Share with every question answered | Completion |
| D4 | **Time on task** | Average of min(1, time spent ÷ (60% of the class median time on that test)). It rewards not rushing and never punishes taking longer. Extended-time accommodations are applied first | Duration, accommodations |

#### Pillar E: Growth (10%)

| # | Factor | Value from 0 to 1 | Data |
|---|---|---|---|
| E1 | **Improvement** | The trend line of the student's EC scores across the term (least squares). +20 percentage points over the term = 1, flat or falling = 0. Needs at least 4 graded EC assignments; otherwise skipped | Scores, due dates |
| E2 | **Beat your average** | Share of EC assignments scored above the student's own running average up to that point | Scores |

#### Rules that keep Effort fair

- **Skipped, not zero:** a factor that doesn't apply (the class never uses corrections, Game mode is off, no retakes) is left out, and its weight is shared among the rest of its pillar. A pillar with no factors that apply hands its weight to the other pillars. Nobody loses points for a feature their class doesn't use.
- **Accommodations first:** extended time adjusts D4, and excused assignments drop out of every factor.
- **No integrity signals:** tab switches and auto-submit are recorded but **never** used for extra credit. They belong to integrity review, not effort.
- **Capped targets:** count factors stop at their target, so a student can't farm one factor (ten tutoring sessions don't outweigh everything else).
- **Every pillar and factor can be turned off,** and its target changed, in settings.
- **Explainable:** every factor value is shown to the teacher and the student, with the numbers behind it.

### Optional gate

**Minimum participation** (off by default, e.g. 50%): below it, the formula gives 0.

## Settings (the page holds only the formula)

| Setting | Default | Notes |
|---|---|---|
| Extra credit on | Off | As now |
| Maximum | 2.0 percentage points | As now |
| Which assignments count | **Only ones marked "Counts toward extra credit"** | Opt in, replacing v1's opt out. Option: "Every assignment worth points" |
| Weights | Quality 50%, Participation 20%, Effort 30% | Three sliders locked to a 100% total |
| Inside an assignment | Completion 40%, Score 60% | One slider |
| Ramp | Starts at 50%, full credit at 90% | Replaces the single 70% threshold |
| Late multiplier | 0.75 | 1.0 = lateness doesn't matter |
| Effort pillars | A 30%, B 25%, C 15%, D 20%, E 10% | Sliders locked to 100%; each pillar and factor on or off |
| Effort targets | Tutoring 4, reflections 2 a term | Per factor |
| Minimum participation | Off | Optional gate |
| Rounding | Down to 0.25 | v1 rounds down to 0.5. Options: 0.25, 0.5, none, or **nearest** instead of down |
| Show on reports | On | As now |

A **live preview** on the settings page shows the formula with the current values and three example students (strong, average, struggling) with their EC, so the teacher sees what a change does before saving.

## Worked example

Defaults, max 2.0. Eight EC assignments are due; the student turned in six.

**Quality.** The per-assignment values are 1.000, 0.850, 0.525 (late), 0.175, 1.000 and 0.925. Average **0.746**.

**Participation.** 6 ÷ 8 = **0.750**.

**Effort.**

| Pillar (weight) | Factors | Pillar value |
|---|---|---|
| A Getting help (30%) | A1 3 of 4 sessions = 0.75 · A2 1 no-show in 4 bookings = 0.75 · A3 came back after 1 of 2 low weeks = 0.50 | 0.667 |
| B Mistakes (25%) | B1 2 of 3 corrections approved = 0.667 · B2 1 of 2 reflections = 0.50 · B3 no retakes, skipped | 0.583 |
| C Practice (15%) | C1 practised 4 of 8 = 0.50 · C2 average best score 70% of cap = 0.70 | 0.600 |
| D Habits (20%) | D1 5 of 6 on time = 0.833 · D2 2 of 6 early = 0.333 · D3 5 of 6 finished = 0.833 · D4 time on task = 0.90 | 0.725 |
| E Growth (10%) | E1 trend +8 points = 0.40 · E2 above own average on 3 of 6 = 0.50 | 0.450 |

Effort = 0.3 × 0.667 + 0.25 × 0.583 + 0.15 × 0.600 + 0.2 × 0.725 + 0.1 × 0.450 = **0.626**

**EC** = 2 × (0.5 × 0.746 + 0.2 × 0.750 + 0.3 × 0.626) = 2 × 0.7108 = **1.42**, rounded down to 0.25 = **1.25 points**.

v1 for the same student gives **1.0**. It sees only "5 assignments passed 70/70".

## Student view

Instead of "3 more needed", the student sees a short breakdown with the same numbers the teacher sees:

- Quality 75% · Participation 6 of 8 · Effort 63%, with each pillar shown as a bar and its factors listed underneath
- **What would raise it:** the three changes worth the most, each computed by running the formula again, e.g. "Turn in the 2 missing assignments: +0.30", "1 more tutoring session: +0.05", "Submit a correction for Unit 3: +0.04"

## Migration

- Existing `settings.ec` values map onto v2: `max` and `step` carry over, the old threshold becomes the middle of the ramp (start = threshold − 20, full = threshold + 20), and `required` is dropped.
- Backend cost: Effort reads seven more sheets. They're read once per class request and cached with the class record (the same cache `sisGetClass` uses), so the gradebook doesn't get slower.
- Classes keep v1 until the teacher opens EC settings and saves v2. A "Formula version" flag avoids grades jumping mid-term without warning.
- The +/- adjustment, manual override and exclusion carry over unchanged.

## Open decisions

1. Opt in (only marked assignments) or keep opt out (every assignment unless unticked)?
2. Denominator: assignments **due so far** (fair during the term), or **all EC assignments in the term** (a student sees the whole target from day one)?
3. Rounding: down to 0.25, down to 0.5 (as now), or to the nearest?
4. Build all 14 Effort factors at once, or in waves? Suggested: wave 1 is A, D and E (data ChemSIS already reads), wave 2 is B and C (new reads from the Corrections, Reflections and Leaderboard sheets).
5. Turn v2 on for every class at once, or per class with the version flag?

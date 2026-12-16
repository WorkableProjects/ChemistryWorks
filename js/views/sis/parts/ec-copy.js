// Extra credit (EC) words and plain helpers (no DOM, so report builders and tests can use them in Node). Views use ./ec.js.
import { formatPercent } from '../../../lib/sis/scale.js';

const plural = (n, one, many) => (n === 1 ? one : many);

export const EC = Object.freeze({
  title: 'Extra credit',
  creditEarned: 'Credit Earned (%)',
  qualifyingCol: '# Qualifying / R',
  qualifying: (q, r) => `${q} / ${r}`,
  qualifyingLong: (q, r) => `${q} of ${r} required ${plural(r, 'assignment', 'assignments')} show real effort`,
  manual: 'Manual',
  adjusted: 'Adjusted',
  adjustLine: (earned, adj, total) => `Earned ${earned} ${adj < 0 ? '−' : '+'} ${String(Math.abs(adj))} teacher adjustment = ${total}`,
  stepLine: (total, counts, step) => `${total} counts as ${counts} (extra credit counts in steps of ${step}, rounded down).`,
  belowMin: (min) => `Below the ${min} minimum`,
  manualLong: 'Set by the teacher (manual)',
  excluded: 'Excluded',
  excludedLong: "Excluded from extra credit. It isn't calculated for this student.",
  rule: (pct, max, r) => `An assignment counts when at least ${pct} of it is finished and at least ${pct} of the points are earned. Each one is worth ${max} ÷ ${r}; extra credit tops out at ${max}.`,
  stillNeeded: (n) => (n === 0 ? 'Nothing more needed: the most extra credit is earned.' : `${n} more qualifying ${plural(n, 'assignment', 'assignments')} for the full amount.`),
  stillNeededCol: 'Still needed',
  course: 'Course grade',
  final: 'With extra credit',
  finalLine: (course, ec, fin, letter) => `${course} + ${ec} extra credit = ${fin} ${letter}`,
  cols: Object.freeze({ assignment: 'Assignment', completion: 'Completion %', correct: 'Correct %', counts: 'Counts' }),
  yes: 'Yes',
  no: 'No',
  notGraded: 'Not graded yet',
  status: Object.freeze({ pending: 'Not graded yet', missing: 'Missing', notTurnedIn: 'Not turned in', excused: 'Excused', notReleased: 'Not released' }),
  none: 'No EC-eligible assignments in this semester yet.',
  dash: '—',
  pts: (x) => `${x} points`,
});

/** "70%" from a 0..1 threshold. */
export const thresholdText = (t) => formatPercent(t * 100).replace(/\.00%$/, '%');
/** "2" / "1.5" from the cap (points, no % sign). */
export const maxText = (m) => formatPercent(m).replace(/%$/, '').replace(/\.?0+$/, '');
export const ratioText = (x) => (x === null || x === undefined ? EC.dash : formatPercent(x * 100));

/** The plain rule sentence for a config. */
export const ruleText = (res) => EC.rule(thresholdText(res.threshold), maxText(res.max), res.required);

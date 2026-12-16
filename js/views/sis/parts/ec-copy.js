// Extra credit (EC) words and plain helpers (no DOM, so report builders and tests can use them in Node). Views use ./ec.js.
import { formatPercent } from '../../../lib/sis/scale.js';

const plural = (n, one, many) => (n === 1 ? one : many);
const pct0 = (x) => formatPercent(x * 100).replace(/\.\d+%$/, '%');

export const EC = Object.freeze({
  title: 'Extra credit',
  creditEarned: 'Credit Earned (%)',
  qualifyingCol: 'Turned in / Total',
  qualifying: (q, r) => `${q} / ${r}`,
  qualifyingLong: (q, r) => `${q} of ${r} extra credit ${plural(r, 'assignment', 'assignments')} turned in`,
  manual: 'Manual',
  adjusted: 'Adjusted',
  adjustLine: (earned, adj, total) => `Earned ${earned} ${adj < 0 ? '−' : '+'} ${String(Math.abs(adj))} teacher adjustment = ${total}`,
  stepLine: (total, counts, step) => `${total} counts as ${counts} (extra credit counts in steps of ${step}, rounding up from .80).`,
  belowMin: (min) => `Below the ${min} minimum`,
  manualLong: 'Set by the teacher (manual)',
  excluded: 'Excluded',
  excludedLong: "Excluded from extra credit. It isn't calculated for this student.",
  rule: (max, q, pt, e, start, full) => `Extra credit tops out at ${max} points: ${q} for how well the extra credit assignments went, ${pt} for how many were turned in, and ${e} for effort such as tutoring. An assignment starts earning at ${start} and earns in full at ${full}. The total rounds to whole points, up from .80.`,
  stillNeeded: (n) => (n === 0 ? 'Every extra credit assignment is turned in.' : `${n} extra credit ${plural(n, 'assignment', 'assignments')} not turned in yet.`),
  stillNeededCol: 'Not turned in',
  course: 'Course grade',
  final: 'With extra credit',
  finalLine: (course, ec, fin, letter) => `${course} + ${ec} extra credit = ${fin} ${letter}`,
  cols: Object.freeze({ assignment: 'Assignment', completion: 'Completion %', correct: 'Correct %', counts: 'Quality' }),
  lateMark: '(late)',
  partsLine: (res) => [
    `Quality ${res.parts.quality === null ? '—' : pct0(res.parts.quality)}`,
    `Participation ${res.qualifying} of ${res.required}`,
    `Effort ${res.parts.effort === null ? 'not used' : pct0(res.parts.effort)}`,
  ].join(' · ') + (res.gated ? ' · below the minimum participation' : ''),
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

const pctOf = (x) => formatPercent(x * 100).replace(/\.00%$/, '%');
/** The plain rule sentence for a v2 config or result (weights as set, before the taper). */
export const ruleText = (res) => {
  const w = (res && res.weights) || { quality: 0.5, participation: 0.2, effort: 0.3 };
  const start = res && typeof res.rampStart === 'number' ? res.rampStart : 0.5;
  const full = res && typeof res.rampFull === 'number' ? res.rampFull : (res && typeof res.threshold === 'number' ? res.threshold : 0.9);
  return EC.rule(maxText((res && res.max) || 2), pctOf(w.quality), pctOf(w.participation), pctOf(w.effort), thresholdText(start), thresholdText(full));
};

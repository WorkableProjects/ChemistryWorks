// ChemSIS bulk grading copy (docs/old/v9-sis-ui-plan.md sections 8.4 and 11). Kept here so js/views/sis/copy.js stays the shell file.
// Voice: plain, direct, sentence case, no exclamation marks. Numbers arrive as the caller formats them (nothing here rounds).
const plural = (n, one, many) => (n === 1 ? one : many);
const students = (n) => `${n} ${plural(n, 'student', 'students')}`;

export const BULK = Object.freeze({
  action: 'Grade in bulk',
  actionFor: (title) => `Grade ${title} in bulk`,
  title: (item) => `Grade "${item}" in bulk`,
  intro: 'Give one grade to a group of students at once. You can undo it right after.',
  whoLegend: 'Who gets this grade',
  targets: Object.freeze({
    notturnedin: 'Not turned in',
    missing: 'Missing',
    blank: 'Blank (no score)',
    all: 'All students',
    pick: 'Pick students',
  }),
  targetCount: (label, n) => `${label} (${n})`,
  applies: (n) => `Applies to ${students(n)}`,
  appliesNone: 'Applies to 0 students. Pick another group.',
  pickLegend: 'Students',
  pickAll: 'Select all',
  pickNone: 'Clear selection',
  gradeLegend: 'Grade',
  kinds: Object.freeze({
    points: 'Points',
    excused: 'Excused',
    missing: 'Missing',
    clear: 'Clear score',
  }),
  kindHint: Object.freeze({
    excused: "Doesn't count toward the grade.",
    missing: 'No score. Counts as 0 once the due date has passed.',
    clear: 'Back to blank, as if nothing was entered.',
  }),
  pointsLabel: 'Points',
  outOf: (max) => `out of ${max}`,
  extraCreditItem: 'Extra credit item: any score from 0 up is fine.',
  pointsError: Object.freeze({
    empty: 'Enter the points to give.',
    nan: 'Enter a number, or choose Excused.',
    negative: "Points can't be below 0.",
    too_big: 'That number is too large.',
    too_high: (max) => `Enter 0 to ${max}. This assignment doesn't take extra credit.`,
  }),
  reasonLabel: 'Why change the ChemWorks score?',
  reasonHint: 'Linked scores come from ChemWorks. Your reason is saved in the history.',
  reasonError: 'Add a reason to change ChemWorks scores.',
  previewTitle: 'Preview',
  previewMore: (n) => `and ${n} more`,
  previewRow: (name, from, to) => `${name}: ${from} to ${to}`,
  from: Object.freeze({ scored: 'Scored', missing: 'Missing', notturnedin: 'Not turned in', excused: 'Excused', unreleased: 'Not released' }),
  to: Object.freeze({ excused: 'Excused', missing: 'Missing', clear: 'Blank' }),
  apply: 'Apply grade',
  applying: 'Saving…',
  cancel: 'Cancel',
  close: 'Close',
  loading: 'Loading students…',
  loadFailed: "Couldn't load this assignment. Check your connection, then try again.",
  itemGone: "That assignment isn't in this class any more.",
  saveFailed: "Couldn't save the grades. Check your connection, then try again.",
  savePartial: (saved, total) => `Saved ${saved} of ${total}. The rest were not changed. Try again.`,
  forbidden: "You can't change scores in this class.",
  tooMany: 'That is more scores than one save can take. Try a smaller group.',
  done: (kind, n, points) => {
    const who = students(n);
    if (kind === 'points') return `Gave ${who} ${points} ${plural(Number(points), 'point', 'points')}.`;
    if (kind === 'excused') return `Marked ${who} Excused.`;
    if (kind === 'missing') return `Marked ${who} Missing.`;
    return `Cleared the score for ${who}.`;
  },
  nothingChanged: 'Nothing changed. Those students already had this grade.',
  undo: 'Undo',
  undone: (n) => `Put ${students(n)} back as they were.`,
  undoFailed: "Couldn't undo. Check the gradebook.",
  undoConflicts: (n) => `${n} ${plural(n, 'score changed', 'scores changed')} since, so ${plural(n, 'it was', 'they were')} left alone.`,
  conflictLead: (n) => `${n} ${plural(n, 'score changed', 'scores changed')} while you were here. ${plural(n, 'It was', 'They were')} not overwritten.`,
  conflictNow: (name, now) => `${name}: now ${now}`,
  conflictKeep: 'Keep my grade for these',
  conflictLeave: 'Leave them as they are',
  savedSome: (n) => `Saved ${students(n)}.`,
  // Assignments page
  page: Object.freeze({
    title: 'Assignments',
    meta: (n) => `${n} ${plural(n, 'assignment', 'assignments')}`,
    empty: { title: 'No assignments yet', body: 'Tests assigned in ChemWorks show up here on their own.' },
    cols: Object.freeze({ title: 'Assignment', category: 'Category', due: 'Due', points: 'Points', source: 'Source', counts: 'Scores', actions: 'Bulk' }),
    linked: 'From ChemWorks',
    manual: 'Added by hand',
    needsCategory: 'Needs category',
    notReleased: 'Not released',
    noEc: 'No extra credit',
    noDue: 'No due date',
    counts: Object.freeze({ scored: 'Scored', missing: 'Missing', notturnedin: 'Not turned in', excused: 'Excused' }),
    countsLabel: (c) => `${c.scored} scored, ${c.missing} missing, ${c.notturnedin} not turned in, ${c.excused} excused`,
    extraCredit: 'Extra credit',
  }),
});

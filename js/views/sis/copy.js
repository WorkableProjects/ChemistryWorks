// ChemSIS copy deck (docs/v9-sis-ui-plan.md section 11). Every user-facing string lives here so it is testable and consistent.
// Voice: plain, direct, a little warm. Sentence case. No exclamation marks, no emoji. Numbers arrive pre-formatted by the caller
// (the app's formatter); this file never rounds or formats numbers. Templated strings are functions.

const plural = (n, one, many) => (n === 1 ? one : many);

/** 11.1 Vocabulary: use exactly these words. */
export const VOCAB = Object.freeze({
  graded: 'Graded',
  notGradedYet: 'Not graded yet',
  notReleased: 'Not released', // staff only
  notTurnedIn: 'Not turned in',
  missing: 'Missing',
  excused: 'Excused',
  needsCategory: 'Needs category', // staff
  notCountedYet: 'Not counted yet', // student
  override: 'Override', // staff only
  practiceMode: 'Practice mode', // student
  whatIf: 'What if',
  attendance: Object.freeze({ present: 'Present', late: 'Late', noShow: 'No-show', cancelled: 'Cancelled' }),
  overall: 'Overall', // staff
  yourGrade: 'Your grade', // student
});

/** Words and phrases the UI must never use. Used by tests. */
export const NEVER = Object.freeze(['Grading Complete', 'TRUE', 'FALSE', 'Submit', 'Oops', "You're failing", 'Error 500', 'N/A', 'Success']);

/** 11.2 Strings. */
export const COPY = Object.freeze({
  footer: 'ChemSIS tutoring view: not an official grade. Your Aeries grade is the one that counts.',
  needsCategoryBanner: (n) => ({
    lead: n === 1 ? '1 assignment needs a category.' : `${n} assignments need a category.`,
    body: "They show up here but don't count toward any grade yet.",
    action: 'Choose categories',
  }),
  quarterNotStarted: (quarter, date, otherQuarter) => ({
    lead: `${quarter} starts ${date}.`,
    body: 'Nothing is due yet.',
    action: `Look at ${otherQuarter}`,
  }),
  homeEmpty: { body: "No classes yet. Add classes in ChemWorks, then they'll show up here.", action: 'Open ChemWorks' },
  attentionNone: 'Nothing needs attention right now.',
  gridEmpty: (quarter) => ({ body: `No assignments in ${quarter} yet.`, action: 'Add assignment', alt: 'Look at another quarter' }),
  studentNoGrades: 'Your first grade will show up here after a score is released.',
  studentNotCounted: "Not counted yet. Your teacher hasn't picked a category for this one.",
  missingCost: (percent, letter) => `Turning this in would raise you to ${percent} (${letter}).`,
  whatIfBand: { body: 'Practice mode: nothing here is saved.', action: 'Reset' },
  whatIfResult: (percent, letter, whatIfPercent, whatIfLetter, delta) =>
    `Now ${percent} (${letter}). What if ${whatIfPercent} (${whatIfLetter}), up ${delta} points.`,
  save: Object.freeze({
    saved: 'Saved',
    saving: 'Saving…',
    waiting: (n) => `${n} ${plural(n, 'change', 'changes')} waiting`,
    failed: (n) => `Couldn't save ${n} ${plural(n, 'score', 'scores')}.`,
    retry: 'Try again',
  }),
  saveErrorToast: (item, student) => `Couldn't save ${item} for ${student}. Check your connection, then try again.`,
  offline: "You're offline. Changes save when you're back online.",
  scoreInvalid: 'Enter a number, or press E for Excused.',
  extraCredit: (score, possible, percent) => `${score} of ${possible} is ${percent}. It counts as extra credit.`,
  weightsShort: (total, diff) => `Weights add up to ${total}. Add ${diff} more to save.`,
  weightsOver: (total, diff) => `Weights add up to ${total}. Take off ${diff} to save.`,
  weightsSaved: 'Gradebook saved. Every class now uses these weights.',
  quarterGap: (range) => `${range} isn't in any quarter. Work due then won't count anywhere.`,
  quarterOverlap: (a, b, date) => `${a} and ${b} overlap on ${date}. Fix the dates to save.`,
  setCategoryToast: (item, category) => ({ body: `${item} now counts as ${category} in every class. Grades updated.`, action: 'Undo' }),
  revertConfirm: (hand, chemworks) => ({
    title: 'Use the ChemWorks score?',
    body: `The hand-entered ${hand} will go back to ${chemworks}. The change is saved in the history.`,
    confirm: 'Use ChemWorks score',
    cancel: 'Keep my score',
  }),
  deleteItemConfirm: (item, scores) => ({
    title: `Delete "${item}"?`,
    body: `Its ${scores} scores are removed and every class's grade changes. This can't be undone.`,
    confirm: 'Delete assignment',
    cancel: 'Keep it',
  }),
  deleteCategoryBlocked: (category, n) => `${category} is used by ${n} assignments. Move them to another category first.`,
  discardConfirm: (n) => ({ title: 'Discard changes?', body: `You changed ${n} ${plural(n, 'thing', 'things')}.`, confirm: 'Discard', cancel: 'Keep editing' }),
  notePlaceholder: 'Add a note. Only tutors and teachers can see notes.',
  noteSaved: 'Note saved.',
  accommodationsEmpty: 'None on file.',
  accommodationsLock: 'Only staff can see this.',
  tutorReveal: 'Your tutor is shown 1 hour before the session.',
  tutoringEmptyStudent: 'No sessions yet. Book one when you want help.',
  attendanceNote: "Tutoring attendance isn't part of your grade.",
  topicInfo: (missing, total) => `${missing} of ${total} assignments have no topics, so they can't appear in this report.`,
  reportDisabledReason: 'Choose at least one topic to print.',
  notAllowed: 'That page is for staff.',
  loadError: (time) => ({ lead: "Couldn't load your gradebook.", body: 'Check your connection and', action: 'try again', stale: `Showing data from ${time}.` }),
  staleGrade: (ago, what) => `Updated ${ago}: ${what}.`,
});

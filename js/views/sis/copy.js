// ChemSIS copy deck (docs/old/v9-sis-ui-plan.md section 11). Every user-facing string lives here so it is testable and consistent.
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
  termNotStarted: (term, date) => ({ lead: `${term} starts ${date}.`, body: 'Nothing is due yet.' }),
  termEnded: (term, next) => ({
    lead: `${term} has ended.`,
    body: next ? `Start a new sheet for ${next} (same setup).` : 'Start a new sheet for the next semester (same setup).',
  }),
  homeEmpty: { body: "No classes yet. Add classes in ChemWorks, then they'll show up here.", action: 'Open ChemWorks' },
  attentionNone: 'Nothing needs attention right now.',
  gridEmpty: (term) => ({ body: `No assignments in ${term} yet.`, action: 'Add assignment' }),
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
  termGap: (range) => `${range} isn't in any semester. Work due then won't count anywhere.`,
  termOverlap: (a, b, date) => `${a} and ${b} overlap on ${date}. Fix the dates to save.`,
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

/** Phase 4: shell, page frame, Home and Students strings. Numbers and dates arrive pre-formatted by the caller. */
export const SHELL = Object.freeze({
  appName: 'ChemSIS',
  apps: 'Apps',
  appCardStaff: 'Gradebook, students and tutoring attendance',
  appCardStudent: 'Your grades and tutoring',
  pages: Object.freeze({
    home: 'Home', gradebook: 'Gradebook', assignments: 'Assignments', tutoring: 'Tutoring', students: 'Students', reports: 'Reports', setup: 'Setup',
  }),
  student: Object.freeze({ dashboard: 'Dashboard', gradebook: 'Gradebook', tutoring: 'Tutoring', profile: 'Profile' }),
  railLabel: 'ChemSIS pages',
  openMenu: 'Show pages',
  classAndTerm: 'Class and grading period',
  classLabel: 'Class',
  termLabel: 'Grading period',
  allClasses: 'All classes',
  skipToContent: 'Skip to page content',
  needsCategoryBadge: (n) => `${n} ${n === 1 ? 'assignment needs' : 'assignments need'} a category`,
  loading: 'Loading',
  tryAgain: 'Try again',
  showingDataFrom: (time) => `Showing data from ${time}.`,
  loadFailed: "Couldn't load this page.",
  loadFailedBody: 'Check your connection and try again.',
  denied: { title: 'That page is for staff.', body: 'Your own grades are in the student view.', action: 'Open my grades' },
  noClasses: { title: 'No classes yet.', body: "Add classes in ChemWorks, then they'll show up here.", action: 'Open ChemWorks' },
  comingSoon: Object.freeze({
    title: 'Coming soon',
    assignments: 'Every ChemWorks and hand-made assignment will be listed here, with the category each one counts toward.',
    tutoring: 'Tutoring attendance for each class and semester will show here, read-only.',
    reports: 'Printable reports will live here: assignments by topic, missing work and grade distribution.',
    setup: 'Categories, weights and semester dates for every class will be set here.',
    gradebook: 'The gradebook grid is on its way.',
    studentDashboard: 'One card per class with your grade and what is missing.',
    studentGradebook: 'Your scores, totals by category and a what-if tool.',
    studentTutoring: 'Your tutoring sessions and attendance.',
    studentProfile: 'Your name, email, classes and accommodations.',
    action: 'Back to Home',
    studentAction: 'Back to Dashboard',
  }),
  /** The read-only grading-period indicator: visible text and its accessible name. */
  term: Object.freeze({
    text: (t, range) => `${t.label} · ${range}`,
    status: (t, day) => (t.status === 'ended' ? `Ended ${day(t.end)}` : t.status === 'upcoming' ? `Starts ${day(t.start)}`
      : t.daysLeft != null && t.daysLeft <= 14 ? (t.daysLeft === 0 ? 'Current · last day' : `Current · ${t.daysLeft} ${t.daysLeft === 1 ? 'day' : 'days'} left`) : 'Current'),
    aria: (t, from, to, status) => `Grading period: ${t.label}, ${from} to ${to}, ${status}`,
  }),
});

export const HOME = Object.freeze({
  title: 'Home',
  attentionTitle: 'Needs attention',
  attentionSeeAll: (n) => `See all ${n}`,
  attentionDialogTitle: 'Needs attention',
  attentionClose: 'Close',
  summaryTitle: 'Class summary',
  openGradebook: 'Open gradebook',
  openGradebookFor: (cls) => `Open gradebook for ${cls}`,
  cols: Object.freeze({ period: 'Period', cls: 'Class', students: 'Students', average: 'Class average', missing: 'Missing', tutoring: 'Tutoring this week', action: 'Gradebook' }),
  none: 'None',
  missingCount: (n) => `${n} missing`,
  periodLabel: (p) => `Period ${p}`,
  attentionMissing: (who, n, cls) => `${who} has ${n} missing assignments in ${cls}.`,
  attentionLow: (who, cls) => `${who} is under 70% in ${cls}.`,
  attentionNoShows: (who, n) => `${who} had ${n} no-shows this semester.`,
  attentionAlso: (list) => `Also: ${list}`,
  reasonLabel: Object.freeze({ missing_work: 'missing work', low_grade: 'under 70%', no_shows: 'no-shows' }),
  meta: (term, range) => `${term} · ${range}`,
  noAverage: 'No grades yet',
  studentsCount: (n) => `${n} ${n === 1 ? 'student' : 'students'}`,
});

export const STUDENTS = Object.freeze({
  title: 'Students',
  search: 'Search students',
  classLabel: 'Class',
  attentionOnly: 'Needs attention',
  sort: 'Sort',
  sortName: 'Name',
  sortLowest: 'Lowest grade first',
  sortMissing: 'Most missing first',
  count: (shown, total) => `${shown} of ${total} students`,
  none: 'No students match.',
  noneHint: 'Try a different name or clear the filters.',
  cols: Object.freeze({ student: 'Student', classes: 'Classes', lowest: 'Lowest overall', missing: 'Missing', tutoring: 'Tutoring' }),
  moreClasses: (n) => `+${n}`,
  noShows: (n) => (n === 0 ? 'None' : `${n} ${n === 1 ? 'no-show' : 'no-shows'}`),
  profileSoon: 'Student profiles are coming soon.',
  profileBack: 'Back to students',
  openStudent: (name) => `Open ${name}`,
});

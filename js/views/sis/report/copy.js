// Strings for the Assignments by topic report and its Reports page (docs/v9-sis-ui-plan.md sections 8.7, 11 and 14).
// Voice and vocabulary follow js/views/sis/copy.js. Numbers and dates arrive pre-formatted; nothing here rounds or formats a number.
import { VOCAB } from '../copy.js';

const plural = (n, one, many) => (n === 1 ? one : many);

export const REPORT = Object.freeze({
  name: 'Assignments by topic',
  title: (topic) => `Assignments by topic: ${topic}`,
  footer: 'ChemSIS tutoring view: not an official grade.',
  printed: (when) => `Printed ${when}`,
  brand: 'ChemSIS',
  pageLabel: (title, who) => (who ? `${title}, ${who}` : title),
  continued: '(continued)',
  noPeriod: 'No period',
  period: (p) => `Period ${p}`,
  needsCategory: VOCAB.needsCategory,
  notCountedYet: VOCAB.notCountedYet,
  notReleased: VOCAB.notReleased,
  // Row columns, in the printout's order, with plain labels.
  cols: Object.freeze({
    n: '#', category: 'Category', assignment: 'Assignment', assigned: 'Assigned', correct: 'Correct', of: 'Of', points: 'Points', max: 'Max',
    percent: '%', turnedIn: 'Turned in', due: 'Due', counts: 'Counts',
  }),
  yes: 'Yes',
  no: 'No',
  dash: '—',
  // Status rows use words, not numbers.
  status: Object.freeze({ missing: VOCAB.missing, notTurnedIn: VOCAB.notTurnedIn, excused: VOCAB.excused }),
  countsReason: (reason) => `Doesn't count: ${reason}`,
  noteSubset: '* Draw-a-subset test: Max is unknown, so this row is left out of the totals.',
  notePartly: '† Partly graded: questions still waiting for the teacher are left out until they are graded.',
  empty: 'No assignments on this topic in this semester.',
  // Totals (sis-totals layout).
  totals: Object.freeze({
    caption: 'Totals by category for this topic',
    cols: Object.freeze({ category: 'Category', weight: 'Perc of grade', points: 'Points', max: 'Max', percent: 'Perc', mark: 'Mark' }),
    total: 'Topic total (not the class grade)',
    notCounted: 'Not counted',
  }),
  // Class summary page.
  summary: Object.freeze({
    title: (topic) => `Class summary: ${topic}`,
    caption: (topic) => `Class summary for ${topic}`,
    cols: Object.freeze({ student: 'Student', points: 'Points', max: 'Max', percent: 'Perc', mark: 'Mark', missing: 'Missing' }),
    sortBy: (col) => `Sort by ${col}`,
    none: 'No students in this class.',
  }),
  // Page.
  page: Object.freeze({
    help: 'Pick what to include. The preview is the page that prints.',
    scope: 'Report for',
    scopeStudent: 'Student × topic',
    scopeClass: 'Class × topic',
    classLabel: 'Class',
    studentLabel: 'Student',
    topicsLegend: 'Topics',
    topicsHint: (n, max) => `Choose up to ${max}. ${n} chosen.`,
    topicsEmpty: "None of this class's tests have topics. Tag questions in ChemWorks to use this report.",
    topicsLoading: 'Finding topics used in this class…',
    topicsFailed: "Couldn't load the topic list.",
    topicsFailedBody: 'Check your connection and try again.',
    noStudents: 'This class has no students yet.',
    print: 'Print',
    csv: 'Download CSV',
    previewTitle: 'Preview',
    pagesLabel: 'Report pages',
    previewEmpty: 'Choose a topic to see the report.',
    previewLoading: 'Building the report…',
    previewFailed: "Couldn't build the report.",
    retry: 'Try again',
    summary: (pages, topics) => `${pages} ${plural(pages, 'page', 'pages')} for ${topics} ${plural(topics, 'topic', 'topics')}`,
    printHint: 'Each topic starts on a new page.',
    classPrintHint: 'A class summary page for each topic, then one page per student per topic.',
    untagged: (missing, total) => `${missing} of ${total} assignments have no topics, so they can't appear in this report.`,
    allTagged: 'Every assignment in this class has a topic.',
    maxTopics: (max) => `You can pick up to ${max} topics.`,
    csvDone: 'CSV downloaded.',
    printStarted: 'Opening the print dialog.',
    semester: (label) => `Semester: ${label}`,
    metaFor: (cls, term) => `${cls} · ${term}`,
  }),
  csvHeaders: Object.freeze(['Student', 'Email', 'Topic', '#', 'Category', 'Assignment', 'Assigned', 'Correct', 'Of', 'Points', 'Max', 'Percent', 'Turned in', 'Due', 'Counts', 'Counts reason', 'Comment']),
});

/** Short slug for a file name: "Chemistry (fixture) P2" -> "chemistry-fixture-p2". */
export const slug = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// The report picker and the three class reports (Missing work, Grade distribution, Tutoring vs. grade), docs/v9-sis-ui-plan.md 8.7 and 14.
export const REPORTS = Object.freeze({
  pickerLabel: 'Reports',
  list: Object.freeze([
    Object.freeze({ id: 'topic', label: 'Assignments by topic' }),
    Object.freeze({ id: 'missing', label: 'Missing work' }),
    Object.freeze({ id: 'distribution', label: 'Grade distribution' }),
    Object.freeze({ id: 'tutoring', label: 'Tutoring vs. grade' }),
  ]),
  allClasses: 'All classes',
  scope: (name) => `Class: ${name}. Change it in the bar above.`,
  noClasses: Object.freeze({ title: 'No classes yet.', body: "Add classes in ChemWorks, then they'll show up here." }),
  summary: (pages) => `${pages} ${plural(pages, 'page', 'pages')}, one per class`,
  printHint: 'Each class starts on a new page.',
  empty: Object.freeze({ title: 'Nothing to show.', body: 'These classes have no students yet.' }),
  pageLabel: (title, cls) => `${title}, ${cls}`,
  missing: Object.freeze({
    name: 'Missing work',
    help: 'Every past-due, blank assignment that counts toward the grade, by student. Excused work is left out.',
    title: 'Missing work',
    cols: Object.freeze({ student: 'Student', assignment: 'Assignment', category: 'Category', due: 'Due', max: 'Max', days: 'Days overdue' }),
    none: 'No missing work in this class.',
    total: (items, students) => `${items} missing ${plural(items, 'assignment', 'assignments')} for ${students} ${plural(students, 'student', 'students')}`,
    csv: Object.freeze(['Class', 'Period', 'Student', 'Email', 'Assignment', 'Category', 'Due', 'Max', 'Days overdue']),
    slug: 'missing-work',
  }),
  distribution: Object.freeze({
    name: 'Grade distribution',
    help: 'How many students are in each letter band. Plus and minus grades count with their letter.',
    title: 'Grade distribution',
    cols: Object.freeze({ band: 'Letter', range: 'Percent range', students: 'Students', bar: 'Bar' }),
    noGrade: 'No grade yet',
    noGradeRange: 'Nothing counted yet',
    up: (min) => `${min}% and up`,
    between: (min, max) => `${min}% to under ${max}%`,
    under: (max) => `Under ${max}%`,
    total: (n) => `${n} ${plural(n, 'student', 'students')} in this class`,
    caption: 'Students in each letter band',
    csv: Object.freeze(['Class', 'Period', 'Letter', 'Percent range', 'Students']),
    slug: 'grade-distribution',
  }),
  tutoring: Object.freeze({
    name: 'Tutoring vs. grade',
    help: 'Tutoring attendance beside each grade. The two are never combined.',
    title: 'Tutoring attendance vs. grade',
    cols: Object.freeze({ student: 'Student', grade: 'Grade', present: 'Present', late: 'Late', absent: 'Absent', cancelled: 'Cancelled' }),
    note: 'Attendance and grade are shown side by side. ChemSIS does not combine them.',
    none: 'No students in this class.',
    total: (n) => `${n} ${plural(n, 'student', 'students')}`,
    csv: Object.freeze(['Class', 'Period', 'Student', 'Email', 'Percent', 'Letter', 'Present', 'Late', 'Absent', 'Cancelled']),
    slug: 'tutoring-vs-grade',
  }),
});

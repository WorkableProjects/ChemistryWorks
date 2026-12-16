// ChemSIS staff Tutoring page copy (docs/old/v9-sis-ui-plan.md section 8.4a). Attendance is read-only here: Chem Scheduler is the only place it is marked.
const plural = (n, one, many) => (n === 1 ? one : many);

export const TUTORING = Object.freeze({
  title: 'Tutoring',
  meta: (where, term) => [where, term].filter(Boolean).join(' · '),
  scheduler: 'Mark in Chem Scheduler',
  schedulerHref: '?admin=true&app=cs',
  note: "Attendance isn't part of the grade. Mark it in Chem Scheduler.",
  empty: Object.freeze({ title: 'No tutoring sessions booked this semester', body: 'When students book a session in Chem Scheduler, it shows here.', action: 'Open Chem Scheduler' }),
  matrixLabel: (cls) => `Tutoring attendance for ${cls}`,
  cols: Object.freeze({ student: 'Student', overall: 'Overall', totals: 'Totals' }),
  cell: Object.freeze({ present: 'Present', late: 'Late', absent: 'No-show', cancelled: 'Cancelled', booked: 'Booked', none: '—' }),
  cellNone: 'Not booked',
  totals: (t) => `Present ${t.present} · Late ${t.late} · No-show ${t.absent}`,
  totalsLabel: (name, t) => `${name}: ${t.present} present, ${t.late} late, ${t.absent} no-show`,
  legendLabel: 'Key',
  sessionLabel: (when, tutor, where) => [when, tutor, where].filter(Boolean).join(', '),
  noLocation: '',
  sessions: (n) => `${n} ${plural(n, 'session', 'sessions')}`,
  students: (n) => `${n} ${plural(n, 'student', 'students')}`,
  cardNoSessions: 'No sessions booked.',
  cardSessions: 'Sessions',
});

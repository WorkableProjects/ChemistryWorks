// Bell sentences for the derived ChemSIS notifications (docs/old/v9-sis-ui-plan.md section 16, phase 10 row; reply of `sisMyNotifications`).
// The backend sends facts (kind, item, class, attendance, session day); the words live here. No number is formatted: a session day
// arrives as "yyyy-MM-dd" and is shown as "Dec 9".
export const NOTIFY = Object.freeze({
  label: 'ChemSIS',
  score: (item, cls) => (cls ? `New score: ${item} in ${cls}` : `New score: ${item}`),
  missing: (item) => `${item} is now missing`,
  attendanceWord: Object.freeze({ present: 'Present', late: 'Late', absent: 'Absent' }),
  attendance: (word, day) => (day ? `Attendance marked: ${word}, ${day}` : `Attendance marked: ${word}`),
});

/** "2026-12-09" -> "Dec 9" (calendar day as written; no time zone shift). Empty when unusable. */
export function dayText(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** One reply item -> a bell item { id, type, title, createdAt, read: false }; null for an unknown kind. */
export function toBellItem(n) {
  if (!n || !n.id) return null;
  let title = '';
  if (n.kind === 'score') title = NOTIFY.score(n.itemTitle || 'An assignment', n.className || '');
  else if (n.kind === 'missing') title = NOTIFY.missing(n.itemTitle || 'An assignment');
  else if (n.kind === 'attendance') title = NOTIFY.attendance(NOTIFY.attendanceWord[n.attendance] || '', dayText(n.sessionDate));
  else return null;
  if (n.kind === 'attendance' && !NOTIFY.attendanceWord[n.attendance]) return null;
  return { id: String(n.id), type: `sis_${n.kind}`, title, createdAt: n.at, read: false };
}

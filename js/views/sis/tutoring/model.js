// ChemSIS staff Tutoring, pure model: the attendance matrix from a sisGetClass reply. No DOM, no network.
// rec: { slots: [{ id, tutorEmail, start, end, location, title }], bookings: [{ slotId, email, status: booked|cancelled, attendance: ''|present|late|absent }],
//        students: [{ email, name, picture }], attendanceTotals: { <email>: { present, late, absent, cancelled } }, results: { <email>: { overall: { percent } } } }

export const CELL_KINDS = Object.freeze(['present', 'late', 'absent', 'cancelled', 'booked']);

/** "tutor.a@x.org" -> "Tutor A" (the class record carries the tutor's email, not a display name). */
export function tutorLabel(email) {
  const local = String(email || '').split('@')[0];
  return local.split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** What one booking shows: present | late | absent | cancelled | booked (not marked yet). */
export function cellKind(b) {
  if (!b) return null;
  if (b.status === 'cancelled') return 'cancelled';
  return ['present', 'late', 'absent'].includes(b.attendance) ? b.attendance : 'booked';
}

/** Sessions that have at least one booking, oldest first (newest ends up on the right). */
export function sessionsOf(rec) {
  const used = new Set(((rec && rec.bookings) || []).map((b) => b.slotId));
  return ((rec && rec.slots) || []).filter((s) => used.has(s.id)).slice().sort((a, b) => String(a.start).localeCompare(String(b.start)) || String(a.id).localeCompare(String(b.id)));
}

/** { sessions, students: [{ email, name, picture, percent, cells: { <slotId>: kind }, totals }] } for the roster in name order. */
export function buildMatrix(rec) {
  const sessions = sessionsOf(rec);
  const by = new Map();
  for (const b of (rec && rec.bookings) || []) {
    const k = `${b.email}|${b.slotId}`;
    const prev = by.get(k);
    if (!prev || (prev.status === 'cancelled' && b.status !== 'cancelled')) by.set(k, b); // a live booking beats a cancelled one for the same slot
  }
  const students = ((rec && rec.students) || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.email).localeCompare(String(b.email))).map((s) => {
    const cells = {};
    const totals = { present: 0, late: 0, absent: 0, cancelled: 0 };
    for (const sess of sessions) {
      const kind = cellKind(by.get(`${s.email}|${sess.id}`));
      if (kind) { cells[sess.id] = kind; if (kind in totals) totals[kind]++; }
    }
    const given = rec.attendanceTotals && rec.attendanceTotals[s.email];
    const overall = rec.results && rec.results[s.email] && rec.results[s.email].overall;
    return { email: s.email, name: s.name || s.email, picture: s.picture, percent: overall && overall.percent != null ? overall.percent : null, cells, totals: given ? { present: given.present || 0, late: given.late || 0, absent: given.absent || 0, cancelled: given.cancelled || 0 } : totals };
  });
  return { sessions, students };
}

// Searchable items for the command palettes, built from data the app already holds. Pure, no DOM, no network.
//
// An item is { id, label, kind, icon?, sub?, keywords?, target } where `target` says what to do ({ type: 'section', id } ...);
// the palette view turns a target into an action. Ids are stable ("test:CHEM101") so pins and recents survive reloads.
//
//   buildAdminIndex(data, { navItems })  -> items for the teacher palette
//   buildStudentIndex(data)              -> items for the student palette
//   addRecent / togglePin / arrangeDefault   recent and pinned lists (ids)

export const MAX_RECENT = 8;
export const SETTINGS_SECTIONS = [
  { id: 'appearance', label: 'Appearance', testid: 'admin-appearance', keywords: ['theme', 'dark mode', 'accent'] },
  { id: 'adminkey', label: 'Sheet key', testid: 'admin-key-input', keywords: ['admin key', 'backend', 'password'] },
  { id: 'checklist', label: 'Setup checklist', testid: 'setup-checklist', keywords: ['backend', 'deploy'] },
  { id: 'accounts', label: 'Admin accounts', testid: 'admin-accounts', keywords: ['admins', 'owners', 'access'] },
];

const lc = (s) => String(s == null ? '' : s).trim().toLowerCase();
const clean = (s, n = 90) => String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/\$+/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const arr = (x) => (Array.isArray(x) ? x : []);

/** Settings is not a nav entry per section, so each section gets its own item. */
export function settingsItems(sections = SETTINGS_SECTIONS) {
  return sections.map((s) => ({ id: `settings:${s.id}`, label: `Settings: ${s.label}`, kind: 'Setting', icon: 'key', keywords: s.keywords || [], target: { type: 'settings', testid: s.testid } }));
}

/** One item per sidebar entry that can open. `isAvailable(item)` comes from the admin shell. */
export function sectionItems(navItems = [], { isAvailable = () => true } = {}) {
  return arr(navItems).filter((n) => n && n.id && !n.hidden && isAvailable(n)).map((n) => ({
    id: `section:${n.id}`, label: n.label || n.id, kind: 'Section', icon: n.icon || 'right', target: { type: 'section', id: n.id },
  }));
}

/** Tests from the bundled catalog and the published list. A published test replaces a bundled one with the same code. */
export function testItems({ catalog = [], published = [] } = {}) {
  const byCode = new Map();
  for (const c of [...arr(catalog), ...arr(published)]) {
    const code = String(c && c.code || '').trim().toUpperCase();
    if (!code) continue;
    byCode.set(code, { code, title: clean(c.title || (byCode.get(code) || {}).title || '') });
  }
  return [...byCode.values()].map((t) => ({
    id: `test:${t.code}`, label: `${t.code} ${t.title}`.trim(), kind: 'Test', icon: 'flask', keywords: [t.title], target: { type: 'test', code: t.code },
  }));
}

/** Question bank items: the question text is the label, tags are search words. */
export function bankItems(bank = []) {
  return arr(bank).filter((b) => b && b.question).map((b, i) => {
    const text = clean(b.question.text || b.question.prompt || '', 80) || `Question ${i + 1}`;
    const tags = Object.values(b.tags || {}).map((v) => clean(v)).filter(Boolean);
    return { id: `bank:${b.id != null ? b.id : i}`, label: text, kind: 'Question', icon: 'layers', keywords: [...tags, b.question.type || ''], target: { type: 'bank', query: clean(b.question.text || '', 40) } };
  });
}

export function classItems(classes = []) {
  return arr(classes).filter((c) => c && c.id).map((c) => ({
    id: `class:${c.id}`, label: c.name || c.id, kind: 'Class', icon: 'user', sub: c.period ? `Period ${c.period}` : '', keywords: [c.period ? `period ${c.period}` : ''], target: { type: 'class', id: c.id },
  }));
}

/**
 * People from class rosters and submissions. Names come from submissions; a roster-only student is shown by email.
 * rows: [{ student_email, student_name }]
 */
export function studentItems(classes = [], rows = []) {
  const people = new Map();
  const touch = (email) => { const e = lc(email); if (!e) return null; if (!people.has(e)) people.set(e, { email: e, name: '', classes: new Set() }); return people.get(e); };
  for (const c of arr(classes)) for (const e of arr(c && c.emails)) { const p = touch(e); if (p && c.name) p.classes.add(c.name); }
  for (const r of arr(rows)) { const p = touch(r && r.student_email); if (p && r.student_name && !p.name) p.name = String(r.student_name).trim(); }
  return [...people.values()].map((p) => ({
    id: `student:${p.email}`, label: p.name || p.email, kind: 'Student', icon: 'user', sub: p.name ? p.email : '', keywords: [p.email, ...p.classes],
    target: { type: 'student', email: p.email, name: p.name },
  }));
}

/** Assignments: opening one goes to grading for its test. */
export function assignmentItems(assignments = [], classes = []) {
  const names = new Map(arr(classes).map((c) => [c.id, c.name]));
  return arr(assignments).filter((a) => a && a.id).map((a) => ({
    id: `assignment:${a.id}`, label: a.title || a.testCode || a.id, kind: 'Assignment', icon: 'list', sub: names.get(a.classId) || '',
    keywords: [a.testCode, names.get(a.classId)], target: { type: 'assignment', code: String(a.testCode || '').toUpperCase(), id: a.id },
  }));
}

/** Actions: New test, plus Grade and Release grades for each test code. */
export function actionItems(tests = []) {
  const out = [{ id: 'action:new-test', label: 'New test', kind: 'Action', icon: 'plus', keywords: ['create', 'builder'], target: { type: 'newTest' } }];
  for (const t of arr(tests)) {
    const code = t && t.target && t.target.code;
    if (!code) continue;
    out.push({ id: `action:grade:${code}`, label: `Grade ${code}`, kind: 'Action', icon: 'pen', keywords: [t.keywords && t.keywords[0], 'submissions'], target: { type: 'grade', code } });
    out.push({ id: `action:release:${code}`, label: `Release grades for ${code}`, kind: 'Action', icon: 'send', keywords: [t.keywords && t.keywords[0]], target: { type: 'release', code },
      confirm: { title: `Release all graded submissions for ${code}?`, body: 'Students then see their score, answers and your comments. Submissions that still need grading are not released.', label: 'Release grades' } });
  }
  return out;
}

/**
 * Everything the teacher palette can search. data: { catalog, published, bank, classes, rows, assignments }.
 * Students also get "Open <name>'s results" as an action.
 */
export function buildAdminIndex(data = {}, { navItems = [], isAvailable } = {}) {
  const tests = testItems(data);
  const students = studentItems(data.classes, data.rows);
  const studentActions = students.map((s) => ({ id: `action:results:${s.target.email}`, label: `Open ${s.target.name || s.target.email}'s results`, kind: 'Action', icon: 'chart', keywords: [s.target.email], target: s.target }));
  return [
    ...actionItems(tests),
    ...sectionItems(navItems, { isAvailable }),
    ...settingsItems(),
    ...tests,
    ...classItems(data.classes),
    ...students,
    ...studentActions,
    ...assignmentItems(data.assignments, data.classes),
    ...bankItems(data.bank),
  ];
}

/**
 * The student palette. data: { assignments: [{ id, title, testCode, classId, dueAt }], classes: [{ id, name }],
 * skills: [{ tag, name }], games: [{ mode, label, code, title }] }.
 */
export function buildStudentIndex(data = {}) {
  const items = [
    { id: 'go:home', label: 'Home', kind: 'Go to', icon: 'home', keywords: ['my work', 'up next'], target: { type: 'view', view: 'landing' } },
    { id: 'go:study', label: 'Study hub', kind: 'Go to', icon: 'book', keywords: ['plan', 'review'], target: { type: 'view', view: 'study' } },
    { id: 'go:portfolio', label: 'Portfolio', kind: 'Go to', icon: 'inbox', keywords: ['corrections', 'work'], target: { type: 'view', view: 'portfolio' } },
    { id: 'go:skills', label: 'My skills', kind: 'Go to', icon: 'chart', keywords: ['mastery', 'topics'], target: { type: 'view', view: 'skills' } },
    { id: 'go:explorer', label: 'Explorer', kind: 'Go to', icon: 'flask', keywords: ['periodic table', 'molecules', 'elements'], target: { type: 'view', view: 'explorer' } },
    { id: 'go:scheduler', label: 'Book tutoring', kind: 'Go to', icon: 'calendar', keywords: ['tutor', 'chem scheduler', 'session'], target: { type: 'view', view: 'scheduler' } },
    { id: 'go:join', label: 'Join a live session', kind: 'Go to', icon: 'monitor', keywords: ['live', 'class code'], target: { type: 'view', view: 'join' } },
    { id: 'go:profile', label: 'My profile', kind: 'Go to', icon: 'user', keywords: ['settings', 'appearance'], target: { type: 'view', view: 'profile' } },
    { id: 'practise:mixed', label: 'Mixed practice on my weakest skills', kind: 'Practise', icon: 'sparkle', keywords: ['adaptive', 'practice'], target: { type: 'practise', tag: '' } },
  ];
  for (const a of arr(data.assignments)) {
    if (!a || !a.testCode) continue;
    items.push({ id: `assignment:${a.id || a.testCode}`, label: `Open ${a.title || a.testCode}`, kind: 'Assignment', icon: 'list', keywords: [a.testCode], target: { type: 'test', code: String(a.testCode).toUpperCase(), modes: a.modes, mode: a.lastMode || (a.modes && a.modes[0]) || null } });
  }
  for (const c of arr(data.classes)) {
    if (c && c.id) items.push({ id: `class:${c.id}`, label: `Open ${c.name || 'my class'}`, kind: 'Class', icon: 'user', keywords: ['assignments', 'stream'], target: { type: 'class', id: c.id } });
  }
  for (const s of arr(data.skills)) {
    if (s && s.tag) items.push({ id: `practise:${s.tag}`, label: `Practise ${s.name || s.tag}`, kind: 'Practise', icon: 'sparkle', keywords: ['adaptive', 'skill', 'topic'], target: { type: 'practise', tag: s.tag } });
  }
  for (const g of arr(data.games)) {
    if (g && g.mode && g.code) items.push({ id: `game:${g.mode}:${g.code}`, label: `Play ${g.label} on ${g.title || g.code}`, kind: 'Game', icon: 'gamepad', keywords: [g.code, 'game', 'mode'], target: { type: 'game', mode: g.mode, code: String(g.code).toUpperCase() } });
  }
  return items;
}

/* ---- recent and pinned (lists of item ids) ---- */

/** Put an id first, drop repeats, keep at most `max`. */
export function addRecent(list, id, max = MAX_RECENT) {
  if (!id) return arr(list).slice(0, max);
  return [id, ...arr(list).filter((x) => x !== id)].slice(0, max);
}

/** Add the id to the pins, or remove it when it is pinned. */
export function togglePin(list, id) {
  const l = arr(list);
  return l.includes(id) ? l.filter((x) => x !== id) : [...l, id];
}

/**
 * Items to show before anything is typed: pinned first, then recent, then the rest in their order.
 * Each returned item carries `group` ('Pinned', 'Recent', or '') and `pinned`.
 */
export function arrangeDefault(items, { pins = [], recents = [] } = {}) {
  const byId = new Map(arr(items).map((i) => [i.id, i]));
  const used = new Set();
  const out = [];
  const add = (id, group) => { const it = byId.get(id); if (it && !used.has(id)) { used.add(id); out.push({ ...it, group, pinned: pins.includes(id) }); } };
  for (const id of pins) add(id, 'Pinned');
  for (const id of recents) add(id, 'Recent');
  for (const it of arr(items)) if (!used.has(it.id)) { used.add(it.id); out.push({ ...it, group: '', pinned: false }); }
  return out;
}

/** Mark pinned items in a ranked list (while typing) without changing the order. */
export function markPinned(items, pins = []) {
  return arr(items).map((i) => ({ ...i, pinned: pins.includes(i.id), group: '' }));
}

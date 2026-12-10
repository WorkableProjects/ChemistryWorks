import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sectionItems, testItems, bankItems, classItems, studentItems, assignmentItems, actionItems, settingsItems, buildAdminIndex, buildStudentIndex,
  addRecent, togglePin, arrangeDefault, markPinned, MAX_RECENT,
} from '../../js/lib/palette-index.js';
import { rankItems } from '../../js/lib/fuzzy.js';

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: 'home' },
  { id: 'gradebook', label: 'Gradebook', icon: 'sheet', render: () => {} },
  { id: 'labs', label: 'Lab notebooks', icon: 'flask', render: () => {} },
  { id: 'student', label: 'Student', hidden: true },
  { id: 'later', label: 'Not built' },
];
const isAvailable = (n) => !!n.render || n.id === 'dashboard';

test('sections come from the nav items: available and visible ones only', () => {
  const items = sectionItems(NAV, { isAvailable });
  assert.deepEqual(items.map((i) => i.target.id), ['dashboard', 'gradebook', 'labs']);
  assert.equal(items[1].kind, 'Section');
  assert.equal(items[1].id, 'section:gradebook');
});

test('tests: published replaces bundled with the same code, codes are upper-cased', () => {
  const items = testItems({ catalog: [{ code: 'chem101', title: 'Old' }, { code: 'CHEM102', title: 'Bonding' }], published: [{ code: 'CHEM101', title: 'Moles' }, { code: '' }] });
  assert.deepEqual(items.map((i) => i.label), ['CHEM101 Moles', 'CHEM102 Bonding']);
  assert.equal(items[0].target.code, 'CHEM101');
});

test('bank items use the question text and tags', () => {
  const [a, b] = bankItems([{ id: 'b1', question: { type: 'mcq', text: '<b>What</b> is a mole of $H_2O$?' }, tags: { topic: 'Moles', ngss: 'HS-PS1' } }, { question: { type: 'mcq' } }, { id: 'x' }]);
  assert.equal(a.label, 'What is a mole of H_2O ?'.replace(' ?', '?'));
  assert.ok(a.keywords.includes('Moles'));
  assert.equal(b.label, 'Question 2');
  assert.equal(rankItems([a], 'ngss hs-ps1').length, 0, 'kind and keywords are searched, field names are not');
  assert.equal(rankItems([a], 'moles').length, 1);
});

test('classes and students', () => {
  const classes = [{ id: 'c1', name: 'Period 3', period: '3', emails: ['Ada@x.org', 'ben@x.org'] }, { id: 'c2', name: 'Period 5', emails: ['ada@x.org'] }];
  const rows = [{ student_email: 'ada@x.org', student_name: 'Ada Lovelace' }, { student_email: 'cy@x.org', student_name: 'Cy Young' }, { student_email: 'ada@x.org', student_name: 'Duplicate' }];
  assert.deepEqual(classItems(classes).map((i) => i.label), ['Period 3', 'Period 5']);
  const s = studentItems(classes, rows);
  assert.deepEqual(s.map((i) => i.label), ['Ada Lovelace', 'ben@x.org', 'Cy Young']);
  assert.deepEqual(s[0].keywords.slice(1), ['Period 3', 'Period 5']);
  assert.equal(s[0].target.email, 'ada@x.org');
  assert.equal(rankItems(s, 'lovelace')[0].id, 'student:ada@x.org');
  assert.equal(rankItems(s, 'period 5')[0].id, 'student:ada@x.org', 'class names are search words');
});

test('assignments name their class and open grading for the test', () => {
  const [a] = assignmentItems([{ id: 'a1', classId: 'c1', testCode: 'chem101', title: 'Quiz' }, { title: 'no id' }], [{ id: 'c1', name: 'Period 3' }]);
  assert.equal(a.sub, 'Period 3');
  assert.deepEqual(a.target, { type: 'assignment', code: 'CHEM101', id: 'a1' });
});

test('actions: New test, then Grade and Release grades per test, release asks first', () => {
  const tests = testItems({ catalog: [{ code: 'CHEM101', title: 'Moles' }] });
  const a = actionItems(tests);
  assert.deepEqual(a.map((i) => i.label), ['New test', 'Grade CHEM101', 'Release grades for CHEM101']);
  assert.ok(a[2].confirm && /Release/.test(a[2].confirm.label));
  assert.equal(a[1].confirm, undefined);
});

test('settings sections are items too', () => {
  const s = settingsItems();
  assert.ok(s.some((i) => i.label === 'Settings: Appearance'));
  assert.ok(s.every((i) => i.target.type === 'settings' && i.target.testid));
});

test('the admin index finds a test, a student, the new sections and the actions', () => {
  const data = {
    catalog: [{ code: 'CHEM101', title: 'Moles' }], classes: [{ id: 'c1', name: 'Period 3', emails: ['ada@x.org'] }],
    rows: [{ student_email: 'ada@x.org', student_name: 'Ada Lovelace' }], assignments: [{ id: 'a1', classId: 'c1', testCode: 'CHEM101', title: 'Moles quiz' }], bank: [],
  };
  const index = buildAdminIndex(data, { navItems: NAV, isAvailable });
  const labels = (q) => rankItems(index, q).map((i) => i.label);
  assert.ok(labels('moles').includes('CHEM101 Moles'));
  assert.ok(labels('lovelace').includes('Ada Lovelace'));
  assert.ok(labels('lovelace').includes("Open Ada Lovelace's results"));
  assert.ok(labels('lab').includes('Lab notebooks'), 'a section registered later appears with no change here');
  assert.ok(labels('release chem101').includes('Release grades for CHEM101'));
  assert.equal(new Set(index.map((i) => i.id)).size, index.length, 'ids are unique');
});

test('the student index', () => {
  const idx = buildStudentIndex({
    assignments: [{ id: 'a1', title: 'Moles quiz', testCode: 'chem101', modes: ['lightning'] }, { id: 'a2', title: 'No code' }],
    classes: [{ id: 'c1', name: 'Period 3' }], skills: [{ tag: 't1', name: 'Mole conversions' }],
    games: [{ mode: 'lightning', label: 'Lightning', code: 'chem101', title: 'Moles' }],
  });
  const find = (q) => rankItems(idx, q).map((i) => i.label);
  assert.ok(find('study hub').includes('Study hub'));
  assert.ok(find('portfolio').includes('Portfolio'));
  assert.ok(find('skills').includes('My skills'));
  assert.ok(find('explorer').includes('Explorer'));
  assert.ok(find('tutoring').includes('Book tutoring'));
  assert.ok(find('practise mole').includes('Practise Mole conversions'));
  assert.ok(find('lightning').includes('Play Lightning on Moles'));
  const a = idx.find((i) => i.id === 'assignment:a1');
  assert.equal(a.target.code, 'CHEM101');
  assert.equal(a.target.mode, 'lightning');
  assert.ok(!idx.some((i) => i.id === 'assignment:a2'));
});

test('recent: newest first, no repeats, at most 8', () => {
  let r = [];
  for (let i = 0; i < 12; i++) r = addRecent(r, `x${i}`);
  assert.equal(r.length, MAX_RECENT);
  assert.equal(r[0], 'x11');
  r = addRecent(r, 'x8');
  assert.deepEqual(r.slice(0, 2), ['x8', 'x11']);
  assert.equal(r.length, MAX_RECENT);
  assert.deepEqual(addRecent(null, ''), []);
});

test('pin toggles', () => {
  assert.deepEqual(togglePin([], 'a'), ['a']);
  assert.deepEqual(togglePin(['a', 'b'], 'a'), ['b']);
});

test('default order: pinned, recent, the rest; unknown ids are ignored', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id }));
  const out = arrangeDefault(items, { pins: ['c', 'gone'], recents: ['d', 'c', 'b'] });
  assert.deepEqual(out.map((i) => `${i.id}:${i.group}`), ['c:Pinned', 'd:Recent', 'b:Recent', 'a:']);
  assert.equal(out[0].pinned, true);
  assert.equal(out[1].pinned, false);
  assert.deepEqual(markPinned(items, ['b']).map((i) => i.pinned), [false, true, false, false]);
});

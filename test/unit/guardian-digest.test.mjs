import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digestModel, digestText, emailSubject, formatDay, firstName, parseGuardianCsv } from '../../js/lib/guardian-digest.js';

const base = {
  studentName: 'Sam Student', className: 'Period 1', language: 'en', sections: { grades: true, missing: true, upcoming: true, tutoring: true, skills: true },
  grades: [{ title: 'Ionic quiz', percent: 84.6, day: '2026-11-13' }], missing: [{ title: 'Lab report', day: '2026-11-16' }, { title: 'Undated' }],
  upcoming: [{ title: 'Gas laws test', day: '2026-11-21' }], sessions: [{ day: '2026-11-16' }], skills: { improving: ['Ionic formulas'], needsWork: ['Naming', 'Moles'] },
};

test('formatDay and firstName', () => {
  assert.equal(formatDay('2026-11-05'), 'Nov 5');
  assert.equal(formatDay('2026-01-31', 'es'), '31 ene');
  assert.equal(formatDay('soon'), 'soon');
  assert.equal(firstName('  Sam  Student '), 'Sam');
  assert.equal(firstName(''), 'your student');
});

test('digest text in English lists every included section in a fixed order', () => {
  const t = digestText(base);
  assert.match(t, /^Progress update for Sam\nHere is a short look at how Sam is doing in Period 1\./);
  assert.ok(t.indexOf('New grades') < t.indexOf('Work to hand in') && t.indexOf('Work to hand in') < t.indexOf('Coming up') && t.indexOf('Coming up') < t.indexOf('Tutoring') && t.indexOf('Tutoring') < t.indexOf('Skills'));
  assert.match(t, /- Ionic quiz: 85% \(released Nov 13\)/);
  assert.match(t, /- Lab report \(was due Nov 16\)\n- Undated\n/);
  assert.match(t, /- Getting stronger: Ionic formulas\n- Needs more practice: Naming, Moles/);
  assert.doesNotMatch(t, /!/);
});

test('sections can be left out and empty ones get a sentence', () => {
  const m = digestModel({ ...base, sections: { grades: true, missing: false, upcoming: false, tutoring: false, skills: false }, grades: [] });
  assert.deepEqual(m.sections.map((s) => s.id), ['grades']);
  assert.equal(m.sections[0].empty, 'No new grades this time.');
  assert.match(digestText({ ...base, grades: [] }), /No new grades this time\./);
});

test('Spanish fixed strings, dynamic parts unchanged', () => {
  const t = digestText({ ...base, language: 'es', links: { view: 'https://x.test/a', unsubscribe: 'https://x.test/b' } });
  assert.match(t, /^Informe de progreso de Sam/);
  assert.match(t, /Calificaciones nuevas/);
  assert.match(t, /Ionic quiz: 85% \(publicada el 13 nov\)/);
  assert.match(t, /Ver el resumen completo: https:\/\/x\.test\/a/);
  assert.equal(emailSubject({ ...base, language: 'es' }), 'Informe de progreso de Sam: Period 1');
  assert.equal(emailSubject(base), 'Progress update for Sam: Period 1');
});

test('CSV parsing: header optional, quotes, semicolons, language, errors with line numbers', () => {
  const r = parseGuardianCsv('studentEmail,guardianEmail,name,language\nS1@x.org,A@x.org,"Lopez, Ana",ES\nbad,a@x.org,X\ns2@x.org,nope,Y\ns3@x.org\n\n');
  assert.deepEqual(r.rows, [{ studentEmail: 's1@x.org', guardianEmail: 'a@x.org', name: 'Lopez, Ana', language: 'es' }]);
  assert.deepEqual(r.errors, [{ line: 3, error: 'bad_student_email' }, { line: 4, error: 'bad_guardian_email' }, { line: 5, error: 'missing_columns' }]);
  assert.equal(parseGuardianCsv('s1@x.org;a@x.org;Ann').rows[0].guardianEmail, 'a@x.org');
  assert.deepEqual(parseGuardianCsv('guardianEmail,name\na@x.org,Ann').errors, [{ line: 2, error: 'missing_columns' }]);
  assert.deepEqual(parseGuardianCsv(''), { rows: [], errors: [] });
});

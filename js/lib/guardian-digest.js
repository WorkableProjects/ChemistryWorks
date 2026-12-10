// Guardian progress updates: the plain-language digest shared by the email preview, the read-only guardian page and the backend.
// apps-script/Guardians.gs mirrors digestModel() and the CSV parser; test/unit/backend-guardians.test.mjs checks both give the same result.
//
// A summary (what the backend sends, the same for the email and the guardian page):
//   { studentName, className, language: 'en' | 'es', sections: { grades, missing, upcoming, tutoring, skills },
//     grades: [{ title, percent, day }], missing: [{ title, day }], upcoming: [{ title, day }],
//     sessions: [{ day }], skills: { improving: [name], needsWork: [name] }, links?: { view, unsubscribe } }
// Days are 'YYYY-MM-DD' strings. Titles and skill names stay as the teacher wrote them; only the fixed words are translated.

export const SECTION_IDS = ['grades', 'missing', 'upcoming', 'tutoring', 'skills'];
export const LANGUAGES = [{ id: 'en', label: 'English' }, { id: 'es', label: 'Spanish' }];
export const SECTION_LABELS = {
  grades: 'New grades', missing: 'Missing work', upcoming: 'Due in the next two weeks', tutoring: 'Tutoring sessions attended', skills: 'Skills',
};
export const FREQUENCIES = [{ id: 'weekly', label: 'Every week' }, { id: 'biweekly', label: 'Every two weeks' }];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
};

const STR = {
  en: {
    title: (n) => `Progress update for ${n}`,
    intro: (n, c) => `Here is a short look at how ${n} is doing in ${c}.`,
    subject: (n, c) => `Progress update for ${n}: ${c}`,
    heads: { grades: 'New grades', missing: 'Work to hand in', upcoming: 'Coming up in the next two weeks', tutoring: 'Tutoring sessions attended', skills: 'Skills' },
    empty: {
      grades: 'No new grades this time.', missing: 'Nothing is missing.', upcoming: 'Nothing is due in the next two weeks.',
      tutoring: 'No tutoring sessions this time.', skills: 'There is not enough graded work yet to show skills.',
    },
    grade: (t, p, d) => `${t}: ${p}% (released ${d})`,
    missing: (t, d) => (d ? `${t} (was due ${d})` : t),
    upcoming: (t, d) => `${t} (due ${d})`,
    session: (d) => `Session on ${d}`,
    improving: 'Getting stronger', needsWork: 'Needs more practice',
    view: 'See the full summary', unsubscribe: 'Stop these emails',
  },
  es: {
    title: (n) => `Informe de progreso de ${n}`,
    intro: (n, c) => `Un resumen breve de cómo le va a ${n} en ${c}.`,
    subject: (n, c) => `Informe de progreso de ${n}: ${c}`,
    heads: { grades: 'Calificaciones nuevas', missing: 'Trabajo pendiente', upcoming: 'Próximas entregas (dos semanas)', tutoring: 'Sesiones de tutoría a las que asistió', skills: 'Habilidades' },
    empty: {
      grades: 'No hay calificaciones nuevas esta vez.', missing: 'No falta ninguna entrega.', upcoming: 'No hay entregas en las próximas dos semanas.',
      tutoring: 'No hubo sesiones de tutoría esta vez.', skills: 'Todavía no hay suficiente trabajo calificado para mostrar habilidades.',
    },
    grade: (t, p, d) => `${t}: ${p}% (publicada el ${d})`,
    missing: (t, d) => (d ? `${t} (vencía el ${d})` : t),
    upcoming: (t, d) => `${t} (vence el ${d})`,
    session: (d) => `Sesión del ${d}`,
    improving: 'Mejorando', needsWork: 'Necesita más práctica',
    view: 'Ver el resumen completo', unsubscribe: 'Dejar de recibir estos correos',
  },
};

const lang = (l) => (l === 'es' ? 'es' : 'en');
const clean = (v, max = 200) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);

/** 'Nov 20' (English) or '20 nov' (Spanish) from 'YYYY-MM-DD'. Anything else comes back as written. */
export function formatDay(day, language = 'en') {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(day || ''));
  if (!m) return clean(day, 20);
  const mon = MONTHS[lang(language)][+m[2] - 1];
  if (!mon) return clean(day, 20);
  return lang(language) === 'es' ? `${+m[3]} ${mon}` : `${mon} ${+m[3]}`;
}

/** First name for greetings: the first word of the student's name. */
export function firstName(name) {
  const w = clean(name, 80).split(/\s+/)[0];
  return w || 'your student';
}

export function emailSubject(summary) {
  const s = STR[lang(summary && summary.language)];
  return s.subject(firstName(summary && summary.studentName), clean(summary && summary.className, 80) || 'class');
}

/**
 * The digest as data: { language, title, intro, sections: [{ id, heading, items: [text], empty }], links }.
 * Only sections the teacher included appear, in a fixed order. `empty` is the sentence to show when `items` is empty.
 */
export function digestModel(summary) {
  const sm = summary || {};
  const language = lang(sm.language);
  const s = STR[language];
  const on = sm.sections || {};
  const name = firstName(sm.studentName);
  const sections = [];
  for (const id of SECTION_IDS) {
    if (on[id] === false) continue;
    let items = [];
    if (id === 'grades') items = (sm.grades || []).map((g) => s.grade(clean(g.title), Math.round(Number(g.percent) || 0), formatDay(g.day, language)));
    if (id === 'missing') items = (sm.missing || []).map((g) => s.missing(clean(g.title), g.day ? formatDay(g.day, language) : ''));
    if (id === 'upcoming') items = (sm.upcoming || []).map((g) => s.upcoming(clean(g.title), formatDay(g.day, language)));
    if (id === 'tutoring') items = (sm.sessions || []).map((g) => s.session(formatDay(g.day, language)));
    if (id === 'skills') {
      const k = sm.skills || {};
      const up = (k.improving || []).map((x) => clean(x, 80)).filter(Boolean);
      const down = (k.needsWork || []).map((x) => clean(x, 80)).filter(Boolean);
      if (up.length) items.push(`${s.improving}: ${up.join(', ')}`);
      if (down.length) items.push(`${s.needsWork}: ${down.join(', ')}`);
    }
    sections.push({ id, heading: s.heads[id], items, empty: s.empty[id] });
  }
  return {
    language, title: s.title(name), intro: s.intro(name, clean(sm.className, 80) || 'class'), sections,
    links: sm.links ? { view: String(sm.links.view || ''), unsubscribe: String(sm.links.unsubscribe || ''), viewLabel: s.view, unsubscribeLabel: s.unsubscribe } : null,
  };
}

/** The plain-text email body (also the text part of the HTML email). */
export function digestText(summary) {
  const m = digestModel(summary);
  const out = [m.title, m.intro, ''];
  for (const sec of m.sections) {
    out.push(sec.heading);
    if (sec.items.length) sec.items.forEach((i) => out.push(`- ${i}`));
    else out.push(sec.empty);
    out.push('');
  }
  if (m.links) {
    if (m.links.view) out.push(`${m.links.viewLabel}: ${m.links.view}`);
    if (m.links.unsubscribe) out.push(`${m.links.unsubscribeLabel}: ${m.links.unsubscribe}`);
  }
  return out.join('\n').replace(/\n+$/, '\n');
}

/* ------------------------------------------------------------------ roster CSV */

const EMAIL_RE = /^[A-Za-z0-9_][^\s@,;'"<>=]*@[^\s@,;'"<>=]+\.[^\s@,;'"<>=]+$/;
export const isEmail = (v) => EMAIL_RE.test(String(v || '').trim());

function splitCsvLine(line, delim) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/**
 * Roster CSV with columns studentEmail, guardianEmail, name (and optionally language). A header row is optional.
 * -> { rows: [{ studentEmail, guardianEmail, name, language }], errors: [{ line, error }] }
 * Errors: 'bad_student_email', 'bad_guardian_email', 'missing_columns'. Blank lines are skipped.
 */
export function parseGuardianCsv(text) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
  const rows = [];
  const errors = [];
  let col = { studentEmail: 0, guardianEmail: 1, name: 2, language: 3 };
  let first = true;
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const delim = raw.includes('\t') && !raw.includes(',') ? '\t' : (raw.includes(';') && !raw.includes(',') ? ';' : ',');
    const cells = splitCsvLine(raw, delim);
    if (first) {
      first = false;
      const head = cells.map((c) => c.toLowerCase().replace(/[^a-z]/g, ''));
      if (head.includes('studentemail') || head.includes('guardianemail')) {
        col = { studentEmail: head.indexOf('studentemail'), guardianEmail: head.indexOf('guardianemail'), name: head.indexOf('name'), language: head.indexOf('language') };
        return;
      }
    }
    if (col.studentEmail < 0 || col.guardianEmail < 0 || cells.length < 2) { errors.push({ line: i + 1, error: 'missing_columns' }); return; }
    const studentEmail = (cells[col.studentEmail] || '').toLowerCase();
    const guardianEmail = (cells[col.guardianEmail] || '').toLowerCase();
    if (!isEmail(studentEmail)) { errors.push({ line: i + 1, error: 'bad_student_email' }); return; }
    if (!isEmail(guardianEmail)) { errors.push({ line: i + 1, error: 'bad_guardian_email' }); return; }
    const langCell = col.language >= 0 ? (cells[col.language] || '').toLowerCase() : '';
    rows.push({ studentEmail, guardianEmail, name: clean(col.name >= 0 ? cells[col.name] : '', 120), language: langCell === 'es' ? 'es' : 'en' });
  });
  return { rows, errors };
}

export const CSV_ERRORS = {
  bad_student_email: 'The student email is not valid.',
  bad_guardian_email: 'The guardian email is not valid.',
  missing_columns: 'Add the student email and guardian email, separated by a comma.',
};

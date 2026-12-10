// Student portfolio (?view=portfolio): the whole year in one place. Test scores over time (accessible chart plus a table, and growth
// by unit), reflections after each test, test corrections with the teacher's credit, skills, badges and game bests, study time,
// tutoring sessions, and a printable end-of-semester report for conferences.
// Contract testids: portfolio, pf-totals, pf-stat-<name>, pf-chart, pf-chart-table, pf-units, pf-tests, pf-test-<CODE>-<i>,
// pf-reflect-<CODE>, pf-reflect-save-<CODE>, pf-reflect-status-<CODE>, pf-correct-<CODE>, pf-corr-status-<CODE>, pf-correction,
// pf-corr-item-<key>, pf-corr-text-<key>, pf-corr-send, pf-corr-error, pf-skills, pf-badges, pf-bests, pf-study, pf-sessions,
// pf-report, pf-report-from, pf-report-to, pf-report-print, pf-report-doc.

import { h, mount, icon, toast, openModal, renderMath } from '../ui.js';
import { getUser, getIdToken, getFreshIdToken } from '../lib/auth.js';
import { loadProfile, subscribeProfile } from '../lib/profile.js';
import { getSyncState } from '../lib/sync.js';
import { getLocalResults } from '../lib/submit.js';
import { fetchFeedback } from '../lib/api.js';
import { LEVEL_LABELS } from '../lib/mastery.js';
import { refreshStudentMastery, studentSnapshot, loadTestOnce } from '../lib/mastery-api.js';
import {
  growthSeries, byUnit, isStalled, correctionSettings, validateCorrection, portfolioTotals, semesterStart, inPeriod, MIN_EXPLANATION,
} from '../lib/portfolio.js';
import { mistakesFromResults, goalProgress, studyStreak } from '../lib/study-plan.js';
import {
  readStudy, readNotebook, readReflections, saveReflection, readDrafts, saveDraft, submitCorrection, loadPortfolioData, loadTutoringSessions,
} from '../lib/portfolio-api.js';
import { badgeShelf, syncChip } from './home/parts.js';
import { levelChip } from './skills.js';
import { printDocument } from './study.js';
import { formatDate } from '../lib/dates.js';

/** Stylesheets this view needs; app.js loads them before the first render (js/lib/css-loader.js). */
export const styles = ['home', 'skills', 'study', 'portfolio'];

const SVG = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, String(v));
  for (const k of kids) if (k) el.append(k);
  return el;
};
const MATCH_WINDOW = 5 * 60 * 1000;
const when = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; };
const fmt = (v) => formatDate(v, { fallback: '', time: false });
const ERRORS = {
  corrections_off: 'Your teacher has not turned on corrections for this test.', not_released: 'Corrections open once your teacher releases this result.',
  already_reviewed: 'Your teacher already reviewed these corrections.', explanation_required: `Explain each answer in at least ${MIN_EXPLANATION} characters.`,
  not_a_missed_question: 'One of these questions was not marked wrong. Reload and try again.', invalid_token: 'Sign in with Google again to send corrections.',
  unauthorized: 'Sign in with Google to send corrections.', not_authorized: 'This result belongs to another account.',
};
const errorText = (r) => ERRORS[r.error] || (r.unavailable ? 'Could not reach the server. Your explanations are saved on this device. Try again when you are online.' : 'Could not send corrections. Try again.');

/**
 * The growth chart: test scores in date order, one point per test, a dashed line at the pass mark. Drawn as SVG with a text
 * alternative; the table under it (growthTable) has every number.
 */
export function growthChart(series, { passing = DEFAULT_PASSING } = {}) {
  const W = 640; const H = 260; const L = 44; const R = 16; const T = 16; const B = 36;
  const n = series.length;
  const x = (i) => (n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const y = (v) => T + (1 - Math.min(100, Math.max(0, v)) / 100) * (H - T - B);
  const first = series[0]; const last = series[n - 1];
  const svg = svgEl('svg', { class: 'pf-chart__svg', viewBox: `0 0 ${W} ${H}`, role: 'img', focusable: 'false',
    'aria-label': `Line chart of ${n} test ${n === 1 ? 'score' : 'scores'}${n > 1 ? `, from ${Math.round(first.pct)}% to ${Math.round(last.pct)}%` : `: ${Math.round(first.pct)}%`}. The table below lists every score.` });
  for (const g of [0, 25, 50, 75, 100]) {
    svg.append(svgEl('line', { class: 'pf-chart__grid', x1: L, x2: W - R, y1: y(g), y2: y(g) }));
    const t = svgEl('text', { class: 'pf-chart__tick', x: L - 8, y: y(g) + 4, 'text-anchor': 'end' }); t.textContent = `${g}%`; svg.append(t);
  }
  svg.append(svgEl('line', { class: 'pf-chart__pass', x1: L, x2: W - R, y1: y(passing), y2: y(passing) }));
  const pl = svgEl('text', { class: 'pf-chart__passlabel', x: W - R, y: y(passing) - 5, 'text-anchor': 'end' }); pl.textContent = `Pass ${passing}%`; svg.append(pl);
  if (n > 1) svg.append(svgEl('polyline', { class: 'pf-chart__line', fill: 'none', points: series.map((p, i) => `${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ') }));
  series.forEach((p, i) => {
    const dot = svgEl('circle', { class: ['pf-chart__dot', p.pct < p.passing ? 'is-below' : ''].join(' ').trim(), cx: x(i).toFixed(1), cy: y(p.pct).toFixed(1), r: 5 });
    const tip = svgEl('title'); tip.textContent = `${p.title}: ${Math.round(p.pct)}%`; dot.append(tip);
    svg.append(dot);
    const lab = svgEl('text', { class: 'pf-chart__tick', x: x(i).toFixed(1), y: H - 12, 'text-anchor': 'middle' }); lab.textContent = String(i + 1); svg.append(lab);
  });
  return svg;
}

function growthTable(series) {
  return h('div', { class: 'adm-table-wrap' }, h('table', { class: 'pf-table', dataset: { testid: 'pf-chart-table' } },
    h('caption', { class: 'sr-only' }, 'Test scores in date order'),
    h('thead', {}, h('tr', {}, ['#', 'Test', 'Unit', 'Date', 'Score'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, series.map((p, i) => h('tr', { class: p.pct < p.passing ? 'is-below' : '' }, h('td', {}, String(i + 1)), h('td', {}, p.title), h('td', {}, p.unit), h('td', {}, fmt(p.at)), h('td', {}, `${Math.round(p.pct)}%`))))));
}

function unitTable(units) {
  return h('div', { class: 'adm-table-wrap' }, h('table', { class: 'pf-table', dataset: { testid: 'pf-units' } },
    h('caption', { class: 'sr-only' }, 'Growth by unit'),
    h('thead', {}, h('tr', {}, ['Unit', 'Tests', 'First', 'Latest', 'Change'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, units.map((u) => h('tr', {}, h('td', {}, u.unit), h('td', {}, String(u.tests)), h('td', {}, `${Math.round(u.first)}%`), h('td', {}, `${Math.round(u.latest)}%`),
      h('td', {}, u.tests < 2 ? 'One test so far' : u.change > 0 ? `Up ${Math.round(u.change)} points` : u.change < 0 ? `Down ${Math.round(-u.change)} points` : 'No change'))))));
}

export function render(root, ctx) {
  const user = getUser();
  if (!user) { ctx.navigate('landing'); return undefined; }
  const email = String(user.email || '').toLowerCase();
  const gasUrl = ctx.config && ctx.config.GAS_WEB_APP_URL;
  const idTokenNow = () => (user.provider === 'google' ? getIdToken() : null);
  let alive = true;
  const chip = syncChip(getSyncState());
  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const body = h('div', { class: 'pf-body' }, h('p', { class: 'skills-note', 'aria-busy': 'true' }, 'Collecting your year'));
  const main = h('main', { class: 'home pf', dataset: { testid: 'portfolio' } },
    h('div', { class: 'home-topbar' }, h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'portfolio-back' }, on: { click: () => ctx.navigate('landing') } }, icon('left', { size: 16 }), 'Home'), chip),
    body, live);
  mount(root, main);

  const state = { profile: null, tests: new Map(), server: { corrections: [], reflections: [], settings: {}, synced: false }, sessions: [], snap: studentSnapshot(email), from: semesterStart(), to: '' };

  /* ------------------------------------------------------------ corrections dialog */
  async function openCorrections(r, test, mine) {
    const settings = correctionSettings(test);
    const token = idTokenNow() || (user.provider === 'google' ? await getFreshIdToken().catch(() => null) : null);
    let grades = {};
    if (token && gasUrl && mine.submission_id) {
      const fb = await fetchFeedback({ gasUrl, submissionId: mine.submission_id, idToken: token });
      if (fb.ok && fb.released) grades = fb.grades || {};
    }
    if (!alive) return;
    // A question the teacher already reviewed is closed; one still waiting can be edited.
    const reviewed = new Set(state.server.corrections.filter((c) => c.submissionId === mine.submission_id && c.status !== 'pending').map((c) => c.questionId));
    const missed = mistakesFromResults([{ ...mine, grades }], { [r.code]: test }, { showCorrect: () => false }).filter((m) => !reviewed.has(m.qid));
    if (!missed.length) { toast('There are no missed questions left to correct on this test.', { type: 'info' }); return; }
    const drafts = readDrafts(email)[mine.submission_id] || {};
    const pending = Object.fromEntries(state.server.corrections.filter((c) => c.submissionId === mine.submission_id && c.status === 'pending').map((c) => [c.questionId, c.explanation]));
    const err = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'pf-corr-error' } });
    const boxes = new Map();
    const items = missed.map((m) => {
      const ta = h('textarea', { class: 'textarea', rows: 3, maxlength: 1000, 'aria-label': `What went wrong on question ${m.qid}, and how do you fix it`, placeholder: 'What went wrong, and how do you fix it?', dataset: { testid: `pf-corr-text-${m.key}` } });
      ta.value = drafts[m.qid] || pending[m.qid] || '';
      ta.addEventListener('input', () => { saveDraft(email, mine.submission_id, Object.fromEntries([...boxes].map(([q, el]) => [q, el.value]).filter(([, v]) => v.trim()))); });
      boxes.set(m.qid, ta);
      return h('li', { class: 'nb-item', dataset: { testid: `pf-corr-item-${m.key}` } },
        h('div', { class: 'nb-item__q' }, m.text || 'Question'), h('p', { class: 'nb-item__src' }, `Your answer: ${m.given || 'No answer'} · ${m.earned} of ${m.possible} points`),
        h('label', { class: 'study-field' }, h('span', { class: 'field__label' }, 'Your correction'), ta));
    });
    const send = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'pf-corr-send' } }, 'Send corrections');
    const m = openModal({ title: `Corrections: ${r.title}`, wide: true, testid: 'pf-correction',
      body: h('div', { class: 'stack' },
        h('p', { class: 'skills-note' }, `Explain what went wrong on each question you want to correct. Your teacher can give back up to ${settings.maxCreditBack}% of the points you missed on those questions.`),
        h('ul', { class: 'nb-list' }, items), err, h('div', { class: 'row' }, send)),
      actions: [{ label: 'Close', variant: 'ghost', onClick: (close) => close() }] });
    renderMath(m.el);
    send.addEventListener('click', async () => {
      const filled = missed.map((x) => ({ key: x.qid, questionId: x.qid, explanation: boxes.get(x.qid).value })).filter((x) => x.explanation.trim());
      const problems = validateCorrection(filled);
      if (problems.length) { err.textContent = problems[0].key ? `${problems[0].message} (question ${problems[0].key}).` : problems[0].message; return; }
      err.textContent = ''; send.disabled = true; send.setAttribute('aria-busy', 'true');
      const res = await submitCorrection({ gasUrl, idToken: token || undefined, submissionId: mine.submission_id, items: filled.map(({ questionId, explanation }) => ({ questionId, explanation })) });
      send.disabled = false; send.removeAttribute('aria-busy');
      if (!res.ok) { err.textContent = errorText(res); return; }
      saveDraft(email, mine.submission_id, null);
      m.close();
      toast('Corrections sent to your teacher', { type: 'success' });
      live.textContent = 'Corrections sent';
      state.server = await loadPortfolioData(user, { gasUrl, idToken: token || undefined });
      if (alive) paint();
    });
  }

  /* ------------------------------------------------------------ painting */
  function localFor(r) {
    return getLocalResults().find((l) => l && l.submission_id && String(l.student_email || '').toLowerCase() === email && String(l.test_code) === r.code && Math.abs(when(l.submitted_at) - when(r.submittedAt)) <= MATCH_WINDOW) || null;
  }

  function testRow(r, i) {
    const test = state.tests.get(r.code) || null;
    const settings = correctionSettings(test);
    const mine = localFor(r);
    const refl = readReflections(email)[r.code] || (state.server.reflections.find((x) => x.testCode === r.code) && { text: state.server.reflections.find((x) => x.testCode === r.code).text }) || null;
    const corr = state.server.corrections.filter((c) => c.testCode === r.code);
    const ta = h('textarea', { class: 'textarea', rows: 3, maxlength: 1000, 'aria-label': `What will you do differently after ${r.title}`, placeholder: 'What will you do differently next time?', dataset: { testid: `pf-reflect-${r.code}` } });
    ta.value = (refl && refl.text) || '';
    const status = h('p', { class: 'skills-note', role: 'status', dataset: { testid: `pf-reflect-status-${r.code}` } }, refl ? 'Saved' : '');
    const save = h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: `pf-reflect-save-${r.code}` }, on: { click: async () => {
      if (!ta.value.trim()) { status.textContent = 'Write a sentence first'; return; }
      save.disabled = true;
      const res = await saveReflection(user, r.code, ta.value, { gasUrl, idToken: idTokenNow() || undefined });
      save.disabled = false;
      status.textContent = res.ok ? (res.synced ? 'Saved. Your teacher can read this' : 'Saved on this device. It will reach your teacher after you sign in with Google online') : 'Could not save';
    } } }, 'Save reflection');
    const canCorrect = r.released && settings.enabled && !!mine;
    const correctBtn = canCorrect ? h('button', { type: 'button', class: 'btn btn--primary btn--sm', dataset: { testid: `pf-correct-${r.code}` }, on: { click: () => openCorrections(r, test, mine) } }, icon('pen', { size: 16 }), 'Correct my mistakes') : null;
    const corrLines = corr.length ? h('ul', { class: 'pf-corr-list', dataset: { testid: `pf-corr-status-${r.code}` } }, corr.map((c) => h('li', { class: `pf-corr is-${c.status}` },
      h('strong', {}, `Question ${c.questionId}: `), c.status === 'approved' ? `approved, +${c.creditPoints} ${c.creditPoints === 1 ? 'point' : 'points'} back` : c.status === 'rejected' ? 'not accepted' : 'waiting for your teacher',
      c.teacherNote ? h('span', { class: 'study-muted' }, ` · ${c.teacherNote}`) : null))) : null;
    return h('li', { class: 'pf-test', dataset: { testid: `pf-test-${r.code}-${i}`, code: r.code } },
      h('div', { class: 'pf-test__head' },
        h('div', { class: 'row__main' }, h('span', { class: 'row__title' }, r.title), h('span', { class: 'row__meta' }, [r.code, fmt(r.submittedAt)].filter(Boolean).join(' · '))),
        r.released && r.percentage != null ? h('span', { class: 'row__score' }, `${Math.round(r.percentage)}%`) : h('span', { class: 'chip' }, 'Waiting for grading')),
      corrLines,
      correctBtn ? h('div', { class: 'row row--wrap' }, correctBtn, settings.enabled ? h('span', { class: 'study-muted' }, `Up to ${settings.maxCreditBack}% of missed points back`) : null) : (settings.enabled && r.released && !mine ? h('p', { class: 'skills-note' }, 'Corrections need your answers from this device. Open the portfolio where you took the test.') : null),
      r.released ? h('details', { class: 'pf-reflect' }, h('summary', {}, 'What will you do differently?'), h('div', { class: 'stack' }, ta, h('div', { class: 'row row--wrap' }, save), status)) : null);
  }

  function reportDoc(p, series, totals, units) {
    const from = state.from; const to = state.to;
    const sSeries = inPeriod(series, from, to);
    const sUnits = byUnit(sSeries);
    const sTotals = portfolioTotals({ results: inPeriod(p.results, from, to, (x) => x.submittedAt), series: sSeries, skills: state.snap.mastery, corrections: inPeriod(state.server.corrections, from, to, (x) => x.submittedAt), sessions: inPeriod(state.sessions, from, to, (x) => x.start), badges: p.badges });
    const stall = isStalled(sSeries);
    const row = (a, b) => h('tr', {}, h('th', { scope: 'row' }, a), h('td', {}, b));
    const skills = Object.entries(state.snap.mastery).map(([tag, e]) => ({ name: (state.snap.names[tag] && state.snap.names[tag].name) || 'Unknown tag', ...e })).sort((a, b) => a.name.localeCompare(b.name));
    const refl = state.server.reflections.length ? state.server.reflections : Object.entries(readReflections(email)).map(([testCode, v]) => ({ testCode, text: v.text, updatedAt: new Date(v.at).toISOString() }));
    return h('div', { class: 'export-doc pf-print', dataset: { testid: 'pf-report-doc' } },
      h('div', { class: 'export-brand' }, 'ChemistryWorks'),
      h('h1', { class: 'export-title' }, 'Student report'),
      h('p', { class: 'export-student' }, `${p.name || email} · ${email}`),
      h('p', { class: 'export-student' }, `${from ? fmt(from) : 'Start'} to ${to ? fmt(to) : 'today'} · Printed ${new Date().toLocaleDateString()}`),
      h('hr', { class: 'export-rule' }),
      h('h2', { class: 'export-section' }, 'Summary'),
      h('table', { class: 'pf-table' }, h('tbody', {},
        row('Tests with a score', String(sTotals.scored)), row('Average score', sTotals.average == null ? 'None yet' : `${Math.round(sTotals.average)}%`),
        row('Best and latest', sTotals.best == null ? 'None yet' : `${Math.round(sTotals.best)}% and ${Math.round(sTotals.latest)}%`),
        row('Skills mastered or proficient', `${sTotals.mastered + sTotals.proficient} of ${sTotals.mastered + sTotals.proficient + sTotals.developing}`),
        row('Tutoring sessions', String(sTotals.sessions)), row('Test corrections approved', `${sTotals.correctionsApproved} of ${sTotals.correctionsSent}, ${sTotals.creditBack} points given back`),
        row('Growth', stall.stalled ? 'Recent scores are flat or falling and below the pass mark' : sSeries.length >= 4 ? 'Recent scores are holding or rising' : 'Too few scores to tell yet'))),
      h('h2', { class: 'export-section' }, 'Scores'),
      sSeries.length ? growthTable(sSeries) : h('p', { class: 'export-empty' }, 'No released scores in this period.'),
      sUnits.length ? [h('h2', { class: 'export-section' }, 'Growth by unit'), unitTable(sUnits)] : null,
      h('h2', { class: 'export-section' }, 'Skills'),
      skills.length ? h('ul', {}, skills.map((s) => h('li', {}, `${s.name}: ${LEVEL_LABELS[s.level] || s.level}, ${Math.round(s.score * 100)}%`))) : h('p', { class: 'export-empty' }, 'No skills yet.'),
      h('h2', { class: 'export-section' }, 'Reflections'),
      refl.length ? h('ul', {}, refl.map((x) => h('li', {}, h('strong', {}, `${x.testCode}: `), x.text))) : h('p', { class: 'export-empty' }, 'No reflections yet.'),
      state.sessions.length ? [h('h2', { class: 'export-section' }, 'Tutoring sessions'), h('ul', {}, inPeriod(state.sessions, from, to, (x) => x.start).map((s) => h('li', {}, `${fmt(s.start)}${s.status && s.status !== 'booked' ? ` (${s.status})` : ''}${s.note ? `: ${s.note}` : ''}`)))] : null,
      h('p', { class: 'export-empty' }, 'Scores are the released scores from ChemistryWorks. Skills come from the questions the student answered.'));
  }

  function paint() {
    const p = state.profile;
    if (!p) return;
    const tests = Object.fromEntries(state.tests);
    const series = growthSeries(p.results, tests);
    const units = byUnit(series);
    const study = readStudy(email);
    const goal = goalProgress(study.log, study.goal);
    const totals = portfolioTotals({ results: p.results, series, skills: state.snap.mastery, corrections: state.server.corrections, sessions: state.sessions, badges: p.badges });
    const stall = isStalled(series);
    const nbOpen = Object.values(readNotebook(email)).filter((i) => !i.fixed).length;
    const stat = (label, value, key) => h('div', { class: 'stat', dataset: { testid: `pf-stat-${key}` } }, h('dt', { class: 'stat__label' }, label), h('dd', { class: 'stat__value' }, value));
    const skills = Object.entries(state.snap.mastery).map(([tag, e]) => ({ tag, ...e, name: (state.snap.names[tag] && state.snap.names[tag].name) || 'Unknown tag' })).sort((a, b) => a.name.localeCompare(b.name));
    const from = h('input', { class: 'input', type: 'date', value: state.from, 'aria-label': 'Report from', dataset: { testid: 'pf-report-from' }, on: { change: () => { state.from = from.value; } } });
    const to = h('input', { class: 'input', type: 'date', value: state.to, 'aria-label': 'Report to', dataset: { testid: 'pf-report-to' }, on: { change: () => { state.to = to.value; } } });
    const section = (title, testid, ...kids) => h('section', { class: 'home-section', 'aria-label': title, dataset: { testid } }, h('h2', { class: 'home-section__title' }, title), ...kids);

    mount(body,
      h('header', { class: 'skills-head' }, h('h1', { class: 'skills-title' }, 'My portfolio'),
        h('p', { class: 'skills-lead' }, 'Your tests, practice, skills and growth this year in one place.')),
      h('dl', { class: 'stats', dataset: { testid: 'pf-totals' } },
        stat('Tests', String(totals.tests), 'tests'), stat('Average', totals.average == null ? 'None yet' : `${Math.round(totals.average)}%`, 'average'),
        stat('Skills mastered', String(totals.mastered), 'mastered'), stat('Badges', String(totals.badges), 'badges'),
        stat('Correction credit', `${totals.creditBack} pts`, 'credit')),
      section('Growth', 'pf-growth',
        series.length ? [h('div', { class: 'pf-chart', dataset: { testid: 'pf-chart' } }, growthChart(series, { passing: series[series.length - 1].passing })),
          stall.stalled ? h('p', { class: 'pf-stall', role: 'note', dataset: { testid: 'pf-stall' } }, icon('alert', { size: 16 }), ' Your last four scores have stayed flat or dropped and are below the pass mark. Study hub and tutoring can help.') : null,
          growthTable(series), h('h3', { class: 'home-sub' }, 'By unit'), unitTable(units)]
          : h('p', { class: 'skills-note', dataset: { testid: 'pf-chart' } }, 'Scores appear here once your teacher releases them.')),
      section('Tests, reflections and corrections', 'pf-tests-section',
        p.results.length ? h('ul', { class: 'pf-tests', dataset: { testid: 'pf-tests' } }, p.results.map(testRow)) : h('p', { class: 'skills-note', dataset: { testid: 'pf-tests' } }, 'No tests yet.')),
      section('Skills', 'pf-skills',
        skills.length ? h('ul', { class: 'skills-list' }, skills.map((s) => h('li', { class: 'skill-row', dataset: { testid: `pf-skill-${s.tag}` } }, h('div', { class: 'skill-row__main' }, h('span', { class: 'skill-row__name' }, s.name), h('span', { class: 'skill-row__meta' }, `${Math.round(s.score * 100)}% from ${s.n} ${s.n === 1 ? 'question' : 'questions'}`)), levelChip(s.level))))
          : h('p', { class: 'skills-note' }, 'Skills show up after you answer tagged questions.'),
        h('a', { href: '?view=skills', class: 'btn btn--ghost btn--sm', on: { click: (e) => { e.preventDefault(); ctx.navigate('skills'); } } }, 'Open My skills')),
      section('Practice, games and study time', 'pf-study',
        h('p', { class: 'skills-note' }, `${goal.minutes} of ${goal.goal} study minutes this week${studyStreak(study.log) ? ` · ${studyStreak(study.log)}-day study streak` : ''}${nbOpen ? ` · ${nbOpen} ${nbOpen === 1 ? 'question' : 'questions'} in your mistake notebook` : ''}`),
        p.bests.length ? h('ul', { class: 'bests', dataset: { testid: 'pf-bests' } }, p.bests.map((b) => h('li', { class: 'bests__row' }, h('span', {}, `${b.game || 'Game'} on ${b.code}`), h('span', { class: 'mono' }, b.score.toLocaleString())))) : null,
        badgeShelf(p.badges, { testid: 'pf-badges' }),
        h('a', { href: '?view=study', class: 'btn btn--ghost btn--sm', on: { click: (e) => { e.preventDefault(); ctx.navigate('study'); } } }, 'Open Study hub')),
      state.sessions.length ? section('Tutoring sessions', 'pf-sessions', h('ul', { class: 'skills-list' }, state.sessions.slice(-8).reverse().map((s) => h('li', { class: 'skill-row' }, h('div', { class: 'skill-row__main' }, h('span', { class: 'skill-row__name' }, fmt(s.start)), h('span', { class: 'skill-row__meta' }, s.note || s.title || '')), h('span', { class: 'chip' }, s.status === 'booked' ? 'Booked' : s.status || ''))))) : null,
      section('Report for conferences', 'pf-report',
        h('p', { class: 'skills-note' }, 'A printable report with your scores, growth, skills, reflections and tutoring. Choose the dates it should cover.'),
        h('div', { class: 'study-controls' }, h('label', { class: 'study-field' }, h('span', { class: 'field__label' }, 'From'), from), h('label', { class: 'study-field' }, h('span', { class: 'field__label' }, 'To'), to)),
        h('div', { class: 'row row--wrap' }, h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'pf-report-print' }, on: { click: () => {
          const doc = reportDoc(p, series, totals, units);
          printDocument(doc, `ChemistryWorks - Student report - ${p.name || email}`);
        } } }, icon('download', { size: 16 }), 'Print report'))));
    renderMath(body);
  }

  /* ------------------------------------------------------------ load */
  async function loadAll(p) {
    const codes = [...new Set(p.results.map((r) => r.code))];
    const token = idTokenNow() || undefined;
    await Promise.all(codes.map(async (c) => { const t = await loadTestOnce(c, { config: ctx.config, idToken: token || null }); if (t) state.tests.set(c, t); }));
    const [server, sessions, snap] = await Promise.all([
      loadPortfolioData(user, { gasUrl, idToken: token }),
      loadTutoringSessions(user, { gasUrl, idToken: token }),
      refreshStudentMastery(user, { config: ctx.config }).then((r) => r.snapshot).catch(() => state.snap),
    ]);
    if (!alive) return;
    state.server = server; state.sessions = sessions; state.snap = snap || state.snap;
    paint();
  }

  const { profile: local, done } = loadProfile(user, { gasUrl });
  state.profile = local;
  paint();
  loadAll(local).catch(() => {});
  done.then((p) => { if (alive && p) { state.profile = p; loadAll(p).catch(() => {}); } }).catch(() => {});
  const off = subscribeProfile(user, (p) => { if (alive && state.profile && JSON.stringify(p.results) !== JSON.stringify(state.profile.results)) { state.profile = p; paint(); } });
  return () => { alive = false; off(); };
}

// Study hub (?view=study, optional &code=<TEST>): a plan for each upcoming test, the skills on it, a printable review sheet,
// a timed practice test (never sent to the teacher), the mistake notebook, a weekly minutes goal and tutoring links.
// Reads what this device holds (js/lib/mastery-api.js, js/lib/portfolio-api.js) and the Class Hub data of the student home.
// Contract testids: study, study-list, study-card-<CODE>, study-plan-<CODE>, study-code, study-date-input, study-plan-go,
// study-detail, study-topics, study-topic-<tag>, study-days, study-day-<n>, study-task-<id>, study-tick-<id>, study-progress,
// study-date, study-minutes, study-sheet-open, study-sheet, study-sheet-print, study-practice-test, study-review-mistakes,
// study-goal, study-goal-bar, study-streak, notebook, notebook-item-<key>, notebook-note-<key>, notebook-fixed-<key>,
// pt (practice test console), pt-timer, pt-nav-<n>, pt-prev, pt-next, pt-finish, pt-result, pt-review-<n>, pt-back.

import { h, mount, icon, toast, openModal, richText, renderMath } from '../ui.js';
import { getUser, getIdToken } from '../lib/auth.js';
import { loadProfile } from '../lib/profile.js';
import { instantiateTest } from '../lib/instantiate.js';
import {
  refreshStudentMastery, studentSnapshot, buildAdaptiveTest, loadTestOnce, recordPractice, purgeAdaptiveRecords,
} from '../lib/mastery-api.js';
import {
  buildPlan, planProgress, pickPracticeQuestions, practiceMinutes, notebookItems, setNote, markFixed, reviewSheet, TASK_LABELS, goalProgress, studyStreak,
  toDay,
} from '../lib/study-plan.js';
import {
  readNotebook, refreshNotebook, updateNotebook, addToNotebook, readStudy, patchStudy, setStudyDate, studyDateFor, setTaskDone, logStudy,
} from '../lib/portfolio-api.js';
import { studentTag, recalledTagIndex } from '../lib/tag-stats.js';
import { gradeQuestion, formatAnswer, correctAnswerText, isAnswered } from '../lib/grading.js';
import { isManual } from '../lib/modes/common.js';
import { upcomingAssignments, dueOf, dueText, assignmentChip, chipEl } from './home/upnext.js';
import { preloadQuestionTypes } from '../lib/qtypes/registry.js';
import { buildWidget } from './runner/widgets.js';
import { qSplit } from './q-split.js';
import { withQuestionImage } from './question-image.js';
import { levelChip } from './skills.js';

/** Stylesheets this view needs; app.js loads them before the first render (js/lib/css-loader.js). */
export const styles = ['home', 'skills', 'study', 'qtypes', 'tools', 'references', 'diagrams'];

const pad = (n) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' in the device's calendar. */
export const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtDay = (s) => { const t = toDay(s); return t == null ? '' : new Date(t * 86400000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }); };
const daysText = (n) => (n == null ? '' : n < 0 ? 'Test date has passed' : n === 0 ? 'Test is today' : n === 1 ? '1 day left' : `${n} days left`);
const MINUTE_CHOICES = [15, 30, 45, 60, 90];
const GOAL_CHOICES = [60, 120, 180, 240, 300];

/** Print a document element through #print-root (the export pattern of js/views/admin/item-analysis.js). */
export function printDocument(doc, title) {
  let root = document.getElementById('print-root');
  if (!root || root.parentElement !== document.body) { root?.remove(); root = h('div', { id: 'print-root' }); document.body.appendChild(root); }
  root.replaceChildren(doc);
  renderMath(root);
  const oldTitle = document.title;
  document.title = title;
  document.body.classList.add('is-printing');
  const finish = () => { window.removeEventListener('afterprint', finish); document.body.classList.remove('is-printing'); document.title = oldTitle; };
  window.addEventListener('afterprint', finish);
  window.print();
}

export function render(root, ctx, params = {}) {
  const user = getUser();
  if (!user) { ctx.navigate('landing'); return undefined; }
  const email = String(user.email || '').toLowerCase();
  const gasUrl = ctx.config && ctx.config.GAS_WEB_APP_URL;
  const code = String(params.code || '').trim().toUpperCase();
  let alive = true;
  let timer = null;
  let profile = null;
  const stop = () => { alive = false; if (timer) clearInterval(timer); };

  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const body = h('div', { class: 'study-body' }, h('p', { class: 'skills-note', 'aria-busy': 'true' }, 'Getting your study plan ready'));
  const back = h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'study-back' },
    on: { click: () => (code ? ctx.navigate('study', {}) : ctx.navigate('landing')) } }, icon('left', { size: 16 }), code ? 'Study hub' : 'Home');
  const main = h('main', { class: 'home study', dataset: { testid: 'study' } }, h('div', { class: 'home-topbar' }, back), body, live);
  mount(root, main);
  purgeAdaptiveRecords(user.email);

  const hub = () => (profile && profile.hub) || null;
  const assignmentFor = (c) => upcomingAssignments(hub()).find((a) => String(a.testCode).toUpperCase() === c) || null;
  const nameOf = (tag, snap, c) => (snap.names[tag] && snap.names[tag].name) || studentTag(tag, recalledTagIndex(c)).name;

  /* ------------------------------------------------------------ launching practice */
  async function startAdaptive(tag, gameId = 'adaptive', btn) {
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    live.textContent = 'Building your practice set';
    const r = await buildAdaptiveTest(user, { tag, config: ctx.config });
    if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    if (!alive) return;
    if (!r.test) { live.textContent = r.reason; toast(r.reason, { type: 'warning' }); return; }
    ctx.navigate('game', { test: r.test, source: 'adaptive', gameId, cleared: true });
  }

  async function reviewMistakes(c) {
    const raw = await loadTestOnce(c, { config: ctx.config, idToken: user.provider === 'google' ? getIdToken() : null });
    if (!alive) return;
    if (!raw) { toast('Could not open this test to review it.', { type: 'warning' }); return; }
    let test = raw;
    try { test = instantiateTest(raw, { email }); } catch { test = raw; }
    ctx.navigate('game', { test, source: 'published', gameId: 'mistakes', studyBlocked: true, cleared: true });
  }

  function bookTutoring(name) { ctx.navigate('scheduler', { topic: `Help with ${name}` }); }

  /* ------------------------------------------------------------ list */
  function paintList() {
    const items = upcomingAssignments(hub()).filter((a) => dueOf(a) != null).slice(0, 8);
    const snap = studentSnapshot(email);
    const study = readStudy(email);

    const cards = items.map((a) => {
      const c = String(a.testCode).toUpperCase();
      const slot = h('div', { class: 'study-chips', 'aria-label': 'Topics on this test' });
      loadTestOnce(c, { config: ctx.config, idToken: user.provider === 'google' ? getIdToken() : null }).then((t) => {
        if (!alive || !t) return;
        const tags = [...new Set((t.questions || []).flatMap((q) => (Array.isArray(q.tags) ? q.tags : [])))];
        slot.replaceChildren(...tags.slice(0, 6).map((tag) => h('span', { class: 'pill' }, nameOf(tag, snap, c))));
      });
      const days = toDay(dueOf(a)) - toDay(Date.now());
      return h('li', { class: 'study-card', dataset: { testid: `study-card-${c}` } },
        h('div', { class: 'study-card__main' },
          h('span', { class: 'row__title' }, a.title || c),
          h('span', { class: 'row__meta' }, `${dueText(a)} · ${daysText(days)}`),
          chipEl(assignmentChip(a), `study-card-chip-${c}`), slot),
        h('button', { type: 'button', class: 'btn btn--primary btn--sm', dataset: { testid: `study-plan-${c}` }, on: { click: () => ctx.navigate('study', { code: c }) } }, 'Plan my study', icon('right', { size: 14 })));
    });

    const codeIn = h('input', { class: 'input', name: 'code', placeholder: 'Test code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Test code', dataset: { testid: 'study-code' } });
    const dateIn = h('input', { class: 'input', type: 'date', 'aria-label': 'Test date', dataset: { testid: 'study-date-input' } });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const form = h('form', { class: 'study-form', on: { submit: (e) => {
      e.preventDefault();
      const c = codeIn.value.trim().toUpperCase();
      if (!c) { err.textContent = 'Enter a test code'; codeIn.focus(); return; }
      if (dateIn.value) setStudyDate(email, c, dateIn.value);
      ctx.navigate('study', { code: c });
    } } },
    h('label', { class: 'study-field' }, h('span', { class: 'field__label' }, 'Test code'), codeIn),
    h('label', { class: 'study-field' }, h('span', { class: 'field__label' }, 'Test date'), dateIn),
    h('button', { type: 'submit', class: 'btn btn--ghost', dataset: { testid: 'study-plan-go' } }, 'Make a plan'), err);

    mount(body,
      h('header', { class: 'skills-head' },
        h('h1', { class: 'skills-title' }, 'Study hub'),
        h('p', { class: 'skills-lead' }, 'Pick a test to see what it covers, how you are doing on each topic, and a day-by-day plan.')),
      goalCard(study),
      h('section', { class: 'home-section', 'aria-label': 'Upcoming tests' }, h('h2', { class: 'home-section__title' }, 'Upcoming tests'),
        cards.length ? h('ul', { class: 'study-cards', dataset: { testid: 'study-list' } }, cards)
          : h('p', { class: 'skills-note', dataset: { testid: 'study-list' } }, 'No tests with a due date yet. You can still make a plan for any test below.')),
      h('section', { class: 'home-section', 'aria-label': 'Plan for another test' }, h('h2', { class: 'home-section__title' }, 'Plan for another test'), form),
      notebookSection(null));
  }

  /* ------------------------------------------------------------ goals */
  function goalCard(study) {
    const g = goalProgress(study.log, study.goal);
    const streak = studyStreak(study.log);
    const sel = h('select', { class: 'select', 'aria-label': 'Weekly minutes goal', dataset: { testid: 'study-goal-select' },
      on: { change: () => { patchStudy(email, { goal: Number(sel.value) }); rerender(); } } },
    (GOAL_CHOICES.includes(study.goal) ? GOAL_CHOICES : [...GOAL_CHOICES, study.goal].sort((a, b) => a - b)).map((n) => h('option', { value: n, selected: n === study.goal }, `${n} minutes a week`)));
    return h('section', { class: 'home-section study-goal', 'aria-label': 'Weekly goal', dataset: { testid: 'study-goal' } },
      h('h2', { class: 'home-section__title' }, 'This week'),
      h('div', { class: 'study-goal__row' },
        h('span', { class: 'study-goal__text', dataset: { testid: 'study-goal-text' } }, `${g.minutes} of ${g.goal} minutes studied${g.met ? '. Goal reached' : ''}`),
        sel),
      h('span', { class: 'skill-meter', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': g.pct, 'aria-label': 'Minutes studied this week', dataset: { testid: 'study-goal-bar' } },
        h('span', { class: 'skill-meter__fill', style: { width: `${g.pct}%` } })),
      streak > 0 ? h('span', { class: 'pill', dataset: { testid: 'study-streak' } }, `${streak}-day study streak`) : h('p', { class: 'skills-note' }, 'Tick off a study task to start a streak. Each task earns XP once.'));
  }

  /* ------------------------------------------------------------ mistake notebook */
  function notebookSection(c) {
    const nb = readNotebook(email);
    const items = notebookItems(nb, { code: c || '' });
    const open = notebookItems(nb, { code: c || '' });
    const fixedCount = notebookItems(nb, { code: c || '', includeFixed: true }).length - open.length;
    const row = (it) => {
      const note = h('textarea', { class: 'textarea', rows: 2, maxlength: 1000, 'aria-label': `Your note for ${it.title} question`, placeholder: 'What will you do next time?', dataset: { testid: `notebook-note-${it.key}` } });
      note.value = it.note || '';
      note.addEventListener('change', () => { updateNotebook(email, (nb2) => setNote(nb2, it.key, note.value)); });
      const fixed = h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: `notebook-fixed-${it.key}` },
        on: { click: () => { updateNotebook(email, (nb2) => setNote(markFixed(nb2, it.key, true), it.key, note.value)); rerender(); } } }, icon('check', { size: 16 }), 'I can do this now');
      return h('li', { class: 'nb-item', dataset: { testid: `notebook-item-${it.key}`, code: it.code } },
        h('p', { class: 'nb-item__src' }, `${it.title}`, it.tags && it.tags.length ? h('span', { class: 'study-muted' }, ` · ${it.tags.map((t) => nameOf(t, studentSnapshot(email), it.code)).join(', ')}`) : null),
        richText(it.text || 'Question', 'div', 'nb-item__q'),
        h('dl', { class: 'nb-item__ans' },
          h('div', {}, h('dt', {}, 'Your answer'), h('dd', {}, it.given || 'No answer')),
          it.correct ? h('div', {}, h('dt', {}, 'Right answer'), h('dd', {}, richText(it.correct, 'span'))) : null),
        h('label', { class: 'study-field' }, h('span', { class: 'field__label' }, 'Your note'), note),
        h('div', { class: 'row row--wrap' }, fixed));
    };
    const codes = [...new Set(items.map((i) => i.code))];
    const reviewBtns = codes.map((cc) => h('button', { type: 'button', class: 'btn btn--primary btn--sm', dataset: { testid: `study-review-mistakes${c ? '' : `-${cc}`}` }, on: { click: () => reviewMistakes(cc) } },
      icon('refresh', { size: 16 }), c ? 'Review mistakes' : `Review mistakes in ${(items.find((i) => i.code === cc) || {}).title || cc}`));
    const sec = h('section', { class: 'home-section', 'aria-label': 'Mistake notebook', dataset: { testid: 'notebook' } },
      h('h2', { class: 'home-section__title' }, 'Mistake notebook'),
      h('p', { class: 'skills-note' }, items.length ? `${items.length} ${items.length === 1 ? 'question' : 'questions'} to work on${fixedCount ? `, ${fixedCount} marked as fixed` : ''}. Add a note to each one in your own words.`
        : fixedCount ? 'Every missed question is marked as fixed. Nice work.' : 'Questions you miss on a test are saved here with the right answer, so you can learn from them.'),
      reviewBtns.length ? h('div', { class: 'row row--wrap' }, reviewBtns) : null,
      items.length ? h('ul', { class: 'nb-list' }, items.slice(0, 40).map(row)) : null);
    refreshNotebook(user, { config: ctx.config }).then((fresh) => {
      if (!alive) return;
      const n = notebookItems(fresh, { code: c || '' }).length;
      if (n !== items.length) rerender();
    }).catch(() => {});
    renderMath(sec);
    return sec;
  }

  /* ------------------------------------------------------------ detail */
  let detailToken = 0;
  async function paintDetail() {
    const token = ++detailToken;
    const a = assignmentFor(code);
    const idToken = user.provider === 'google' ? getIdToken() : null;
    const first = studentSnapshot(email);
    const [test, fresh] = await Promise.all([
      loadTestOnce(code, { config: ctx.config, idToken }),
      refreshStudentMastery(user, { config: ctx.config }).then((r) => r.snapshot).catch(() => first),
    ]);
    if (!alive || token !== detailToken) return;
    const snap = fresh || first;
    const study = readStudy(email);
    const dateStr = studyDateFor(email, code) || (a && dueOf(a) != null ? localDay(dueOf(a)) : '');
    const title = (test && test.title) || (a && a.title) || code;
    let tags = test ? [...new Set((test.questions || []).flatMap((q) => (Array.isArray(q.tags) ? q.tags : [])))] : [];
    let topicNote = '';
    if (!tags.length) {
      tags = (snap.next || []).map((e) => e.tag).slice(0, 4);
      topicNote = test ? 'This test has no tagged questions, so the plan uses the skills you most need to work on.' : 'This test could not be opened yet, so the plan uses the skills you most need to work on.';
    }
    const topics = tags.map((tag) => ({ tag, name: nameOf(tag, snap, code) }));
    const plan = buildPlan({ topics, mastery: snap.mastery, today: Date.now(), testDate: dateStr, minutesPerDay: study.minutesPerDay });
    const prog = planProgress(plan, study.done);

    const dateIn = h('input', { class: 'input', type: 'date', value: dateStr, 'aria-label': 'Test date', dataset: { testid: 'study-date' },
      on: { change: () => { setStudyDate(email, code, dateIn.value); rerender(); } } });
    const minSel = h('select', { class: 'select', 'aria-label': 'Minutes a day', dataset: { testid: 'study-minutes' },
      on: { change: () => { patchStudy(email, { minutesPerDay: Number(minSel.value) }); rerender(); } } },
    (MINUTE_CHOICES.includes(study.minutesPerDay) ? MINUTE_CHOICES : [...MINUTE_CHOICES, study.minutesPerDay].sort((x, y) => x - y)).map((n) => h('option', { value: n, selected: n === study.minutesPerDay }, `${n} minutes a day`)));

    const notebookCount = notebookItems(readNotebook(email), { code }).length;
    const actions = h('div', { class: 'row row--wrap study-actions' },
      h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'study-practice-test' }, on: { click: (e) => startPracticeTest({ title, tags, snap, btn: e.currentTarget }) } }, icon('clock', { size: 16 }), 'Take a practice test'),
      h('button', { type: 'button', class: 'btn btn--ghost', dataset: { testid: 'study-sheet-open' }, on: { click: () => openSheet({ test, title, topics, snap }) } }, icon('sheet', { size: 16 }), 'Review sheet'),
      h('button', { type: 'button', class: 'btn btn--ghost', disabled: !notebookCount, dataset: { testid: 'study-review-mistakes' }, on: { click: () => reviewMistakes(code) } }, icon('refresh', { size: 16 }), `Review mistakes${notebookCount ? ` (${notebookCount})` : ''}`));

    const topicRows = topics.map((t) => {
      const e = snap.mastery[t.tag];
      const level = e ? e.level : 'none';
      const pct = e ? Math.round(e.score * 100) : null;
      const weak = !e || e.level === 'developing' || e.level === 'none';
      return h('li', { class: 'skill-row', dataset: { testid: `study-topic-${t.tag}`, level } },
        h('div', { class: 'skill-row__main' }, h('span', { class: 'skill-row__name' }, t.name),
          h('span', { class: 'skill-row__meta' }, pct == null ? 'No answers yet' : `${pct}% from ${e.n} ${e.n === 1 ? 'question' : 'questions'}`)),
        levelChip(level),
        h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: `study-topic-practise-${t.tag}` }, 'aria-label': `Practise ${t.name}`, on: { click: (ev) => startAdaptive(t.tag, 'adaptive', ev.currentTarget) } }, icon('sparkle', { size: 16 }), 'Practise'),
        weak ? h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: `study-topic-tutoring-${t.tag}` }, 'aria-label': `Book tutoring for ${t.name}`, on: { click: () => bookTutoring(t.name) } }, icon('calendar', { size: 16 }), 'Book tutoring') : null);
    });

    const taskRow = (task) => {
      const done = !!study.done[task.id];
      const tick = h('input', { type: 'checkbox', checked: done, 'aria-label': `${done ? 'Done' : 'Mark done'}: ${TASK_LABELS[task.type]}${task.name && task.type !== 'practice-test' ? ` on ${task.name}` : ''}`, dataset: { testid: `study-tick-${task.id}` },
        on: { change: () => {
          const r = setTaskDone(user, task, tick.checked, { code });
          if (r.gained) toast(`+${r.gained} XP for studying`, { type: 'success' });
          live.textContent = tick.checked ? 'Task marked done' : 'Task unmarked';
          rerender();
        } } });
      const go = h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: `study-go-${task.id}` }, on: { click: (ev) => {
        if (task.type === 'practice-test') startPracticeTest({ title, tags, snap, btn: ev.currentTarget });
        else if (task.type === 'flashcards') startAdaptive(task.tag, 'flashcards', ev.currentTarget);
        else if (task.type === 'review' && notebookItems(readNotebook(email), { code, tag: task.tag }).length) reviewMistakes(code);
        else startAdaptive(task.tag, 'adaptive', ev.currentTarget);
      } } }, 'Start');
      return h('li', { class: ['study-task', done && 'is-done'], dataset: { testid: `study-task-${task.id}`, type: task.type } },
        h('label', { class: 'study-task__label' }, tick, h('span', {}, h('strong', {}, TASK_LABELS[task.type]), task.type === 'practice-test' ? ' on everything above' : task.name ? ` · ${task.name}` : '')),
        h('span', { class: 'study-task__min' }, `${task.minutes} min`), go);
    };
    const dayEl = (d, i) => h('li', { class: ['study-day', d.offset === 0 && 'is-today'], dataset: { testid: `study-day-${i}`, date: d.date, kind: d.kind } },
      h('h3', { class: 'study-day__title' }, d.offset === 0 ? 'Today' : d.offset === 1 ? 'Tomorrow' : fmtDay(d.date), d.kind === 'practice-test' ? h('span', { class: 'pill' }, 'Practice test') : null,
        h('span', { class: 'study-muted' }, ` ${d.minutes} min`)),
      h('ul', { class: 'study-tasks' }, d.tasks.map(taskRow)));

    const planBody = plan.reason === 'no_date'
      ? h('p', { class: 'skills-note', dataset: { testid: 'study-no-date' } }, 'Choose the test date above to get a day-by-day plan.')
      : plan.reason === 'past' ? h('p', { class: 'skills-note', dataset: { testid: 'study-no-date' } }, 'This test date has passed. Choose a new date to plan again.')
        : h('ol', { class: 'study-days', dataset: { testid: 'study-days' } }, plan.days.map(dayEl));

    mount(body,
      h('div', { dataset: { testid: 'study-detail' } },
        h('header', { class: 'skills-head' },
          h('h1', { class: 'skills-title' }, title),
          h('p', { class: 'skills-lead', dataset: { testid: 'study-daysleft' } }, [code, plan.daysLeft != null ? daysText(plan.daysLeft) : 'Add the test date to get a plan'].filter(Boolean).join(' · '))),
        h('div', { class: 'study-controls' },
          h('label', { class: 'study-field' }, h('span', { class: 'field__label' }, 'Test date'), dateIn),
          h('label', { class: 'study-field' }, h('span', { class: 'field__label' }, 'Study time'), minSel)),
        actions,
        topicNote ? h('p', { class: 'skills-note', dataset: { testid: 'study-topic-note' } }, topicNote) : null,
        h('section', { class: 'home-section', 'aria-label': 'Topics' }, h('h2', { class: 'home-section__title' }, 'Topics on this test'),
          topicRows.length ? h('ul', { class: 'skills-list', dataset: { testid: 'study-topics' } }, topicRows) : h('p', { class: 'skills-note', dataset: { testid: 'study-topics' } }, 'No topics yet. Finish a tagged test or practice first.')),
        h('section', { class: 'home-section', 'aria-label': 'Study plan' },
          h('h2', { class: 'home-section__title' }, 'Study plan'),
          plan.days.length ? h('p', { class: 'skills-note', dataset: { testid: 'study-progress' } }, `${prog.done} of ${prog.total} tasks done${plan.startsLate ? `. The plan starts ${fmtDay(plan.days[0].date)}, 14 days before the test` : ''}`) : null,
          planBody),
        goalCard(study),
        notebookSection(code)));
    renderMath(body);
  }

  /* ------------------------------------------------------------ review sheet */
  function sheetDoc(sheet, { test, title }) {
    const when = new Date().toLocaleDateString();
    return h('div', { class: 'export-doc study-sheet', dataset: { testid: 'study-sheet' } },
      h('div', { class: 'export-brand' }, 'ChemistryWorks'),
      h('h1', { class: 'export-title' }, `Review sheet: ${title}`),
      h('p', { class: 'export-student' }, `${user.name || email} · ${when}`),
      h('hr', { class: 'export-rule' }),
      sheet.notes.length ? h('section', {}, h('h2', { class: 'export-section' }, 'From your teacher'),
        ...sheet.notes.map((n) => h('div', { class: 'export-item' }, h('div', { class: 'export-item__head' }, h('span', {}, n.title)), richText(n.text, 'div', 'export-prompt')))) : null,
      sheet.topics.length ? h('section', {}, h('h2', { class: 'export-section' }, 'Topics'),
        h('ul', { class: 'study-sheet__topics' }, sheet.topics.map((t) => h('li', {}, `${t.name}: ${t.started ? `${t.score}%` : 'not started'}`)))) : null,
      h('section', {}, h('h2', { class: 'export-section' }, 'Questions to review'),
        sheet.items.length ? sheet.items.map((it, i) => h('div', { class: 'export-item' },
          h('div', { class: 'export-item__head' }, h('span', {}, `${i + 1}. ${it.title}`)),
          richText(it.text || 'Question', 'div', 'export-prompt'),
          h('p', {}, h('span', { class: 'export-label' }, 'Your answer'), it.given || 'No answer'),
          it.correct ? h('p', {}, h('span', { class: 'export-label' }, 'Right answer'), richText(it.correct, 'span')) : h('p', { class: 'export-empty' }, 'The right answer is not shown for this test.'),
          it.note ? h('p', {}, h('span', { class: 'export-label' }, 'Your note'), it.note) : null))
          : h('p', { class: 'export-empty' }, 'No missed questions saved for this test yet.')));
  }
  function openSheet({ test, title, topics, snap }) {
    const items = notebookItems(readNotebook(email), { code, includeFixed: true });
    const sheet = reviewSheet({ test: test || { code, title }, items, topics, mastery: snap.mastery });
    const doc = sheetDoc(sheet, { test, title });
    const print = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'study-sheet-print' }, on: { click: () => printDocument(sheetDoc(sheet, { test, title }), `ChemistryWorks - ${code} - Review sheet`) } }, icon('download', { size: 16 }), 'Print');
    const m = openModal({ title: 'Review sheet', wide: true, testid: 'study-sheet-modal', body: h('div', { class: 'stack' }, doc, h('div', { class: 'row' }, print)), actions: [{ label: 'Close', variant: 'ghost', onClick: (close) => close() }] });
    renderMath(doc);
    return m;
  }

  /* ------------------------------------------------------------ practice test */
  async function startPracticeTest({ title, tags, snap, btn }) {
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    live.textContent = 'Building your practice test';
    const idToken = user.provider === 'google' ? getIdToken() : null;
    const codes = new Set(Object.entries(snap.codes || {}).filter(([, c2]) => c2.submitted || !c2.single).map(([k]) => k));
    const own = await loadTestOnce(code, { config: ctx.config, idToken });
    if (own && own.singleSubmission !== true) codes.add(code);
    const pool = [];
    for (const c of codes) {
      const raw = c === code && own ? own : await loadTestOnce(c, { config: ctx.config, idToken });
      if (!raw) continue;
      let inst = raw;
      try { inst = instantiateTest(raw, { email }); } catch { inst = raw; }
      for (const q of inst.questions || []) {
        if (isManual(q) || !Array.isArray(q.tags) || !q.tags.length) continue;
        const { section, ...rest } = q;
        pool.push({ ...rest, id: `${c}~${q.id}`, _code: c, _qid: String(q.id), _title: raw.title || c });
      }
    }
    const chosen = pickPracticeQuestions(pool, tags, { size: 10, mastery: snap.mastery });
    if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    if (!alive) return;
    if (chosen.length < 3) {
      const msg = 'There are not enough questions on these topics yet. Finish a test or practice first.';
      live.textContent = msg; toast(msg, { type: 'warning' }); return;
    }
    await preloadQuestionTypes(chosen);
    if (!alive) return;
    runPractice({ title, questions: chosen, snap });
  }

  function runPractice({ title, questions, snap }) {
    const total = questions.length;
    const limitMs = practiceMinutes(total) * 60000;
    const startedAt = Date.now();
    const answers = {};
    let index = 0;
    let finished = false;
    const warned = { one: false };

    const timerEl = h('span', { class: 'pt-timer', role: 'timer', dataset: { testid: 'pt-timer' } });
    const warn = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    const stage = h('div', { class: 'pt-stage', dataset: { testid: 'pt-stage' } });
    const nav = h('ol', { class: 'pt-nav', 'aria-label': 'Questions' });
    const prev = h('button', { type: 'button', class: 'btn btn--ghost', dataset: { testid: 'pt-prev' }, on: { click: () => go(index - 1) } }, icon('left', { size: 16 }), 'Previous');
    const next = h('button', { type: 'button', class: 'btn btn--ghost', dataset: { testid: 'pt-next' }, on: { click: () => go(index + 1) } }, 'Next', icon('right', { size: 16 }));
    const finish = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'pt-finish' }, on: { click: () => confirmFinish() } }, 'Finish');

    const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
    const tick = () => {
      const left = limitMs - (Date.now() - startedAt);
      timerEl.textContent = `Time left ${fmt(left)}`;
      if (left <= 60000 && !warned.one) { warned.one = true; warn.textContent = 'One minute left'; }
      if (left <= 0) endNow();
    };
    timer = setInterval(tick, 1000);

    function paintNav() {
      nav.replaceChildren(...questions.map((q, i) => h('li', {}, h('button', { type: 'button',
        class: ['pt-nav__btn', i === index && 'is-current', isAnswered(q, answers[q.id]) && 'is-answered'], dataset: { testid: `pt-nav-${i + 1}` },
        'aria-label': `Question ${i + 1}, ${isAnswered(q, answers[q.id]) ? 'answered' : 'not answered'}`, 'aria-current': i === index ? 'step' : null, on: { click: () => go(i) } }, String(i + 1)))));
      prev.disabled = index === 0; next.disabled = index === total - 1;
    }
    function widgetFor(q) {
      let widget = null;
      const api = { get: (id) => answers[id], set: (id, val) => { answers[id] = val; widget?.refresh(answers[id]); paintNav(); } };
      widget = buildWidget(q, api);
      const el = h('div', { class: 'mode-widget', dataset: { testid: 'pt-widget', type: q.type } },
        qSplit(q, withQuestionImage(q.type === 'hotspot' ? { ...q, image: undefined } : q, widget.textEl || richText(q.text, 'div', 'q-text')), widget.el));
      queueMicrotask(() => { widget.refresh(answers[q.id]); renderMath(el); });
      return el;
    }
    function go(i) {
      if (finished) return;
      index = Math.min(total - 1, Math.max(0, i));
      const q = questions[index];
      stage.replaceChildren(h('section', { class: 'pt-q', dataset: { testid: 'pt-question', questionId: q.id } }, h('p', { class: 'mode-q__num' }, `Question ${index + 1} of ${total}`), widgetFor(q)));
      paintNav();
    }
    function confirmFinish() {
      const left = questions.filter((q) => !isAnswered(q, answers[q.id])).length;
      openModal({ title: 'Finish the practice test?', testid: 'pt-confirm',
        body: h('p', {}, left ? `${left} ${left === 1 ? 'question has' : 'questions have'} no answer yet.` : 'You have answered every question.'),
        actions: [{ label: 'Keep going', variant: 'ghost', onClick: (close) => close() }, { label: 'Finish', variant: 'primary', testid: 'pt-confirm-finish', onClick: (close) => { close(); endNow(); } }] });
    }
    function endNow() {
      if (finished) return;
      finished = true;
      clearInterval(timer); timer = null;
      showResult();
    }

    function showResult() {
      const usedMs = Math.min(Date.now() - startedAt, limitMs);
      const graded = questions.map((q) => ({ q, g: gradeQuestion(q, answers[q.id]) }));
      const earned = graded.reduce((n, x) => n + x.g.pointsEarned, 0);
      const possible = graded.reduce((n, x) => n + x.g.pointsPossible, 0);
      const pct = possible > 0 ? Math.round((earned / possible) * 100) : 0;
      // Practice evidence feeds My skills; missed questions go to the notebook; minutes count toward the weekly goal. Nothing is sent to the teacher.
      const items = graded.flatMap(({ q, g }) => (q.tags || []).map((tag) => ({ tag, correct: g.isCorrect ? 1 : 0, q: `${q._code}:${q._qid}` })));
      recordPractice(email, items, { source: 'practice' });
      addToNotebook(email, graded.filter((x) => !x.g.isCorrect).map(({ q, g }) => ({
        key: `${q._code}:${q._qid}`, code: q._code, title: q._title, qid: q._qid, text: String(q.text || '').slice(0, 600), given: isAnswered(q, answers[q.id]) ? String(formatAnswer(q, answers[q.id])).slice(0, 300) : '',
        correct: String(correctAnswerText(q)).slice(0, 300), tags: q.tags || [], at: Date.now(), possible: g.pointsPossible, earned: g.pointsEarned,
      })));
      const xp = logStudy(user, { minutes: Math.max(1, Math.round(usedMs / 60000)), code, task: `pt:${code}:${startedAt}` });

      const review = graded.map(({ q, g }, i) => h('li', { class: ['pt-review', g.isCorrect ? 'is-right' : 'is-wrong'], dataset: { testid: `pt-review-${i + 1}`, outcome: g.isCorrect ? 'right' : isAnswered(q, answers[q.id]) ? 'wrong' : 'blank' } },
        h('p', { class: 'pt-review__head' }, icon(g.isCorrect ? 'check' : 'x', { size: 16 }), h('strong', {}, `Question ${i + 1}: ${g.isCorrect ? 'Right' : isAnswered(q, answers[q.id]) ? 'Not quite' : 'No answer'}`), h('span', { class: 'study-muted' }, ` ${g.pointsEarned} of ${g.pointsPossible}`)),
        richText(q.text, 'div', 'pt-review__q'),
        h('dl', { class: 'nb-item__ans' },
          h('div', {}, h('dt', {}, 'Your answer'), h('dd', {}, isAnswered(q, answers[q.id]) ? richText(String(formatAnswer(q, answers[q.id])), 'span') : 'No answer')),
          h('div', {}, h('dt', {}, 'Right answer'), h('dd', {}, richText(String(correctAnswerText(q)), 'span')))),
        q.explanation ? richText(q.explanation, 'p', 'pt-review__why') : null));
      mount(body, h('section', { class: 'pt-result', dataset: { testid: 'pt-result' } },
        h('h1', { class: 'skills-title', tabindex: '-1' }, 'Practice test finished'),
        h('p', { class: 'skills-lead', dataset: { testid: 'pt-score' } }, `${pct}% (${Math.round(earned * 100) / 100} of ${Math.round(possible * 100) / 100} points) in ${fmt(usedMs)}`),
        h('p', { class: 'skills-note' }, `Practice only: this was not sent to your teacher.${xp.gained ? ` +${xp.gained} XP for studying.` : ''} Missed questions are in your mistake notebook.`),
        h('div', { class: 'row row--wrap' }, h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'pt-back' }, on: { click: () => ctx.navigate('study', { code }) } }, 'Back to study plan')),
        h('ol', { class: 'pt-reviews', 'aria-label': 'Review of every question' }, review)));
      body.querySelector('h1')?.focus();
      renderMath(body);
    }

    mount(body, h('div', { class: 'pt', dataset: { testid: 'pt' } },
      h('header', { class: 'pt-bar' },
        h('div', {}, h('h1', { class: 'pt-title' }, `Practice test: ${title}`), h('p', { class: 'skills-note' }, `${total} questions · ${practiceMinutes(total)} minutes · practice only, not sent to your teacher`)),
        timerEl),
      h('div', { class: 'pt-layout' }, h('aside', { class: 'pt-side' }, nav), h('div', { class: 'pt-main' }, stage, h('div', { class: 'pt-actions' }, prev, next, h('span', { class: 'spacer' }), finish))), warn));
    tick();
    go(0);
    body.querySelector('h1')?.setAttribute('tabindex', '-1');
    body.querySelector('h1')?.focus();
  }

  /* ------------------------------------------------------------ boot */
  function rerender() {
    if (!alive) return;
    const y = window.scrollY;
    if (code) paintDetail().then(() => window.scrollTo({ top: y })); else { paintList(); window.scrollTo({ top: y }); }
  }

  const { profile: local, done } = loadProfile(user, { gasUrl });
  profile = local;
  if (code) paintDetail(); else paintList();
  done.then((p) => { if (!alive || !p) return; const had = !!hub(); profile = p; if (!!hub() !== had || (hub() && !code)) rerender(); }).catch(() => {});
  return stop;
}

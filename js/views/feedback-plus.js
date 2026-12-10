// After-test help (#92): a tip for the wrong answer, a worked solution, "Try one like this" and "Mistakes by skill".
// Shared by the results view (right after submit) and the feedback view (released grades).
//
//   helpBlock({ q, r, test, ctx, released, seed, pools, source })      -> Node | null   one per missed question
//   mistakesBySkill({ test, rows, ctx, released, seed, pools, tagIndex }) -> Node | null
//   missedRows(rows)                                                   rows the student missed (graded, below full points)
//   openPracticeRound({ questions, title, tips, solutions })           ungraded practice in a dialog; never touches the submission
//
// Practice answers live only in this dialog: nothing is saved, graded or sent.
import { h, mount, icon, richText, renderMath, openModal, toast } from '../ui.js';
import { gradeQuestion, correctAnswerText } from '../lib/grading.js';
import { feedbackTip, partVisible, timingOf } from '../lib/feedback-rules.js';
import { hasSolution, solutionText } from '../lib/solutions.js';
import { isAlgorithmic, newVariant, pickSimilar, canRetry } from '../lib/retry-similar.js';
import { tagIds, studentTag, recalledTagIndex } from '../lib/tag-stats.js';
import { loadTest } from '../lib/tests.js';
import { buildWidget } from './runner/widgets.js';
import { withQuestionImage } from './question-image.js';
import { preloadQuestionTypes } from './qtypes/registry.js';

/** A graded row the student did not get full points on (teacher-graded rows still waiting are left out). */
export const isMissed = (r) => !!r && !r.needsGrading && Number(r.pointsEarned) < Number(r.pointsPossible);
export const missedRows = (rows) => (Array.isArray(rows) ? rows : []).filter(isMissed);

const pristineCache = new Map(); // test code -> Promise<test | null>

/** The question as authored (not drawn), for making a fresh variant. Falls back to the question itself when it was never drawn. */
async function pristineQuestion(test, q, ctx, preview) {
  if (!q.drawn) return q;
  const code = test?.code;
  if (!code) return null;
  if (!pristineCache.has(code)) {
    pristineCache.set(code, loadTest(code, { config: ctx?.config, includeDrafts: !!preview }).then((x) => x.test).catch(() => null));
  }
  const t = await pristineCache.get(code);
  if (!t) pristineCache.delete(code);
  return t?.questions?.find((x) => x.id === q.id) || null;
}

let nonce = 0;

/** Practice questions for a missed one: a new variant when it draws its own numbers, else another question with the same tag. */
async function similarFor(q, test, ctx, pools, preview) {
  nonce += 1;
  const stamp = `${Date.now().toString(36)}${nonce}`;
  if (isAlgorithmic(q)) {
    const base = await pristineQuestion(test, q, ctx, preview);
    return base ? newVariant(base, stamp) : null;
  }
  return pickSimilar(q, pools, { nonce, exclude: [q.id] });
}

/* ---------------------------------------------------------------- practice dialog */

export function openPracticeRound({ questions, title = 'Practice', tips = true, solutions = true, seed = '' }) {
  const list = (questions || []).filter(Boolean);
  if (!list.length) return null;
  let i = 0;
  const host = h('div', { class: 'fbp-round', dataset: { testid: 'practice-round' } });
  const modal = openModal({ title, body: host, wide: true, testid: 'practice-dialog', actions: [{ label: 'Close', variant: 'ghost', testid: 'practice-close' }] });

  function step() {
    const q = list[i];
    let answer;
    const api = { get: () => answer, set: (_id, v) => { answer = v; widget?.refresh(v); } };
    let widget = buildWidget(q, api);
    const textEl = widget.textEl || richText(q.text || '', 'div', 'q-text');
    const out = h('div', { class: 'fbp-round__out', 'aria-live': 'polite' });
    const check = h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'practice-check' } }, 'Check answer');
    check.addEventListener('click', () => {
      const g = gradeQuestion(q, answer);
      if (!g.answered) { toast('Answer the question first.', { type: 'error' }); return; }
      check.hidden = true;
      const ok = g.isCorrect;
      const tip = !ok && tips ? feedbackTip(q, answer) : null;
      const sol = solutions && hasSolution(q) ? solutionText(q, { seed }) : '';
      const last = i >= list.length - 1;
      mount(out,
        h('div', { class: ['notice', ok ? 'notice--success' : 'notice--warning'], role: 'status', dataset: { testid: 'practice-result', outcome: ok ? 'correct' : 'wrong' } },
          icon(ok ? 'check' : 'x'), h('span', {}, ok ? 'Correct' : 'Not quite')),
        !ok ? h('p', { class: 'fbp-round__answer' }, 'Correct answer: ', richText(correctAnswerText(q), 'strong')) : null,
        tip ? h('p', { class: 'fbp-tip', dataset: { testid: 'practice-tip' } }, icon('info', { size: 16 }), h('span', {}, tip.message)) : null,
        sol ? solutionDetails(sol) : null,
        q.explanation ? richText(q.explanation, 'p', 'results-explanation') : null,
        h('div', { class: 'fbp-round__nav' }, last
          ? h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'practice-done' }, on: { click: () => modal.close() } }, 'Done')
          : h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'practice-next' }, on: { click: () => { i += 1; step(); } } }, 'Next question')));
      renderMath(out);
      out.querySelector('button')?.focus();
    });
    mount(host,
      h('p', { class: 'faint fbp-round__note' }, list.length > 1 ? `Question ${i + 1} of ${list.length}. ` : '', 'Practice only: this is not graded and is not sent to your teacher.'),
      withQuestionImage(q.type === 'hotspot' ? { ...q, image: undefined } : q, textEl),
      widget.el, h('div', { class: 'fbp-round__actions' }, check), out);
    queueMicrotask(() => { widget.refresh(answer); renderMath(host); });
  }
  Promise.resolve(preloadQuestionTypes(list)).catch(() => {}).then(step);
  return modal;
}

function solutionDetails(text) {
  const d = h('details', { class: 'fbp-solution', dataset: { testid: 'worked-solution' } },
    h('summary', {}, 'Show worked solution'),
    richText(text, 'div', 'fbp-solution__body'));
  d.addEventListener('toggle', () => { if (d.open) renderMath(d); });
  return d;
}

/* ---------------------------------------------------------------- one missed question */

export function helpBlock({ q, r, test, ctx, released = false, seed = '', pools = [], preview = false }) {
  if (!q || !r || !isMissed(r)) return null;
  const parts = [];
  const tip = r.answered && partVisible(test, 'wrongAnswerTips', { released }) ? feedbackTip(q, r.givenAnswer) : null;
  if (tip) {
    parts.push(h('p', { class: 'fbp-tip', dataset: { testid: 'wrong-answer-tip', tipId: tip.id } }, icon('info', { size: 16 }), h('span', {}, tip.message)));
  }
  if (hasSolution(q) && partVisible(test, 'solutions', { released })) parts.push(solutionDetails(solutionText(q, { seed })));
  if (partVisible(test, 'retrySimilar', { released }) && canRetry(q, pools)) {
    const btn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: `try-similar-${q.id}` } }, icon('refresh', { size: 14 }), 'Try one like this');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const next = await similarFor(q, test, ctx, pools, preview);
      btn.disabled = false;
      if (!next) { toast('Could not make a new question like this one.', { type: 'error' }); return; }
      const t = timingOf(test);
      openPracticeRound({ questions: [next], title: 'Try one like this', tips: t.wrongAnswerTips !== 'never', solutions: t.solutions !== 'never' && test.showCorrectAnswers !== false, seed });
    });
    parts.push(h('div', { class: 'fbp-actions' }, btn));
  }
  return parts.length ? h('div', { class: 'fbp-help', dataset: { testid: `help-${q.id}` } }, parts) : null;
}

/* ---------------------------------------------------------------- mistakes by skill */

/** [{ id, name, color, questions: [q], rows: [r] }] for the missed questions that carry tags, most missed first. */
export function skillGroups(test, rows, tagIndex = {}) {
  const byQ = tagIds(test);
  const qs = new Map((test?.questions || []).map((q) => [String(q.id), q]));
  const groups = new Map();
  for (const r of missedRows(rows)) {
    const q = qs.get(String(r.questionId));
    for (const id of byQ.get(String(r.questionId)) || []) {
      const g = groups.get(id) || { id, ...studentTag(id, tagIndex), questions: [], rows: [] };
      if (q) g.questions.push(q);
      g.rows.push(r);
      groups.set(id, g);
    }
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
}

export function mistakesBySkill({ test, rows, ctx, released = false, seed = '', pools = [], tagIndex = null, preview = false }) {
  if (!partVisible(test, 'retrySimilar', { released })) return null;
  const index = { ...recalledTagIndex(test?.code), ...(tagIndex || {}) };
  const groups = skillGroups(test, rows, index);
  if (!groups.length) return null;
  const t = timingOf(test);
  return h('section', { class: 'fbp-skills card', 'aria-label': 'Mistakes by skill', dataset: { testid: 'mistakes-by-skill' } },
    h('h2', { class: 'tag-sum__title' }, 'Mistakes by skill'),
    h('ul', { class: 'fbp-skills__list' }, groups.map((g) => {
      const btn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-label': `Practise ${g.name}`, dataset: { testid: `practise-skill-${g.id}` } }, 'Practise this skill');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const qs = [];
        for (const q of g.questions) {
          if (isAlgorithmic(q)) { const v = await similarFor(q, test, ctx, pools, preview); if (v) qs.push(v); } else qs.push(JSON.parse(JSON.stringify(q)));
        }
        btn.disabled = false;
        if (!qs.length) { toast('No practice questions for this skill yet.', { type: 'error' }); return; }
        openPracticeRound({ questions: qs, title: `Practise: ${g.name}`, tips: t.wrongAnswerTips !== 'never', solutions: t.solutions !== 'never' && test.showCorrectAnswers !== false, seed });
      });
      return h('li', { class: 'fbp-skills__row', dataset: { testid: 'skill-row', tagId: g.id } },
        h('span', { class: 'fbp-skills__name' }, g.name),
        h('span', { class: 'faint' }, `${g.rows.length} missed`),
        btn);
    })));
}

/** One card for the feedback view: every missed question with its help. */
export function missedHelpCard({ test, rows, ctx, released = true, seed = '', pools = [], preview = false }) {
  const qs = new Map((test?.questions || []).map((q) => [String(q.id), q]));
  const items = [];
  missedRows(rows).forEach((r) => {
    const q = qs.get(String(r.questionId));
    const block = q ? helpBlock({ q, r, test, ctx, released, seed, pools, preview }) : null;
    if (!block) return;
    const n = (test.questions || []).findIndex((x) => x.id === q.id) + 1;
    items.push(h('li', { class: 'fbp-missed__item', dataset: { testid: `missed-${q.id}` } },
      h('div', { class: 'fbp-missed__q' }, h('span', { class: 'results-item__num' }, `Q${n}`), richText(r.questionText || q.text || '', 'span', 'fbp-missed__text')),
      block));
  });
  if (!items.length) return null;
  return h('section', { class: 'card fbp-missed', 'aria-label': 'Fix your mistakes', dataset: { testid: 'feedback-help' } },
    h('h2', { class: 'tag-sum__title' }, 'Fix your mistakes'),
    h('ul', { class: 'fbp-missed__list' }, items));
}

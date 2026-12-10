// "By question" grading: pick a test and a question, then grade that one question for every student in a
// column. Saves through the same saveGrade action as the per-student view, always sending the student's FULL
// grades object with only this question's points changed (mergeGrade), so nothing else is touched.
import { h, mount, icon, richText, renderMath, toast } from '../../ui.js';
import { load, save as saveLocal } from '../../lib/storage.js';
import { saveGrade } from '../../lib/api.js';
import { TYPE_LABELS, MANUAL_TYPES } from '../../lib/schema.js';
import { cleanComment, MAX_COMMENT_CHARS } from '../../lib/comments.js';
import { withQuestionImage } from '../question-image.js';
import { orbitalDiagram } from '../orbital-view.js';
import { structureDiagram } from '../structure-view.js';
import { lewisDiagram } from '../lewis-view.js';
import { hotspotDiagram } from '../widgets/hotspot-stage.js';
import { typeUI, preloadQuestionTypes } from '../qtypes/registry.js';
import { gradeQuestion, formatAnswer, correctAnswerText, displayQuestionText, isAnswered } from '../../lib/grading.js';
import { partLabel } from '../../lib/qtypes/multipart.js';
import { commentBankPicker } from '../comment-view.js';
import { emptyState, fmtDate, round2 } from './common.js';
import { sortRows, validatePoints, mergeGrade, mergeComment, pendingAfter, stepIndex, STATUS } from './stats.js';
import { unverifiedMark } from './identity-mark.js';
import { adminTagOptions, adminTagStats, tagIds } from '../../lib/tag-stats.js';
import { tagSummary } from '../tag-summary.js';
import { studentHref } from './hub/data.js';
import { sketchImage } from '../widgets/sketch-canvas.js';
import { readAnnotation, withAnnotation, decodeAnnotation, rubricTotal } from '../../lib/sketch-strokes.js';

/** Diagram of a student's drawing-type answer (orbital / Lewis structure / Lewis dots / hotspot), or null. */
export function answerDiagram(q, res, size = 'sm') {
  if (!q || !res || !res.answered || res.givenAnswer == null) return null;
  try {
    if (res.type === 'orbital') return orbitalDiagram(q, res.givenAnswer, { size });
    if (res.type === 'structure') return structureDiagram(q, res.givenAnswer, { size });
    if (res.type === 'lewis') return lewisDiagram(q.element, res.givenAnswer);
    if (res.type === 'hotspot') return hotspotDiagram(q, res.givenAnswer, { size, marks: true, showTargets: true });
    if (typeUI(res.type)?.review) return typeUI(res.type).review(q, res.givenAnswer, { key: false, size });
  } catch { /* fall back to text */ }
  return null;
}

/** Split stored "(a) x; (b) y" text into one string per label, or null when it doesn't line up. */
function splitByLabels(text, labels) {
  const s = String(text || '');
  const starts = [];
  let from = 0;
  for (const l of labels) {
    const at = s.indexOf(`(${l}) `, from);
    if (at < 0) return null;
    starts.push(at);
    from = at + l.length + 3;
  }
  return starts.map((at, i) => s.slice(at + labels[i].length + 3, i + 1 < starts.length ? starts[i + 1] : s.length).replace(/;\s*$/, '').trim());
}

const hasVariables = (q) => !!(q && (q.variables || (q.parts || []).some((p) => p && (p.variables || p.answerFormula))));

/**
 * Every part of a multi-part answer for grading: stem, then for each part its label, question, the student's answer
 * (with a diagram where the type draws one), the correct answer and the part's points. Returns null when the test
 * definition isn't available. For randomized (algorithmic) questions the answers and key come from what was stored
 * with the submission, and per-part points are left out (the drawn values aren't stored).
 */
export function multipartReview(q, res, { partControl } = {}) {
  const parts = q && q.type === 'multipart' && Array.isArray(q.parts) ? q.parts.filter((p) => p && typeof p === 'object') : [];
  if (!parts.length || !res) return null;
  const labels = parts.map((p, i) => partLabel(p, i));
  const given = res.answered && res.givenAnswer && typeof res.givenAnswer === 'object' ? res.givenAnswer : {};
  const algo = hasVariables(q);
  const storedGiven = splitByLabels(res.givenAnswerText, labels);
  const storedKey = splitByLabels(res.correctAnswerText, labels);
  return h('div', { class: 'adm-mp', dataset: { testid: 'grade-multipart' } },
    q.stem ? richText(q.stem, 'div', 'adm-mp__stem') : null,
    algo ? h('p', { class: 'faint adm-mp__note' }, 'Numbers in this question were randomized for each student; the answers below are this student’s.') : null,
    h('ol', { class: 'adm-mp__parts' }, parts.map((p, i) => {
      const ans = given[p.id];
      const answered = isAnswered(p, ans);
      const g = algo ? null : gradeQuestion(p, ans);
      const tone = !g || !answered ? '' : g.isCorrect ? 'pill--success' : g.pointsEarned > 0 ? 'pill--warning' : 'pill--danger';
      const ptsText = g ? `${round2(g.pointsEarned)} / ${round2(g.pointsPossible)} pt${round2(g.pointsPossible) === 1 ? '' : 's'}` : `${round2(Number(p.points) || 0)} pt${Number(p.points) === 1 ? '' : 's'}`;
      const studentText = storedGiven && algo ? storedGiven[i] : formatAnswer(p, ans);
      const keyText = storedKey && algo ? storedKey[i] : correctAnswerText(p);
      const diagram = answered ? answerDiagram(p, { type: p.type, answered: true, givenAnswer: ans }, 'sm') : null;
      return h('li', { class: 'adm-mp__part', dataset: { testid: `grade-part-${p.id}` } },
        h('div', { class: 'adm-mp__head' },
          h('span', { class: 'adm-mp__label' }, `(${labels[i]})`),
          h('span', { class: 'faint' }, TYPE_LABELS[p.type] || p.type || ''),
          h('span', { class: ['pill', tone] }, partControl ? (g ? `Auto: ${round2(g.pointsEarned)} / ${round2(g.pointsPossible)}` : answered ? 'Answered' : 'Not answered') : answered ? ptsText : `Not answered · ${ptsText}`),
          partControl ? partControl(p, labels[i], g && answered ? g.pointsEarned : g ? 0 : null) : null),
        richText(displayQuestionText(p), 'div', 'adm-resp__q'),
        h('dl', { class: 'adm-resp__ans' },
          h('dt', {}, 'Student'), h('dd', {}, answered ? [diagram ? h('div', { class: 'adm-grade__diagram' }, diagram) : null, h('div', {}, studentText || '—')] : h('span', { class: 'faint' }, 'Not answered')),
          keyText && keyText !== '—' ? [h('dt', {}, 'Correct'), h('dd', {}, keyText)] : null));
    })));
}

const isManual = (res) => (typeof res.manual === 'boolean' ? res.manual : MANUAL_TYPES.includes(res.type));
const findRes = (row, qid) => (row.auto_responses || []).find((x) => x && String(x.questionId) === String(qid));

/** Questions of a test found in its rows' responses: [{ id, number, text, type, manual }] in first-seen order. */
export function questionsOf(rows) {
  const out = new Map();
  for (const r of rows) for (const res of r.auto_responses || []) {
    if (!res || res.questionId == null || out.has(String(res.questionId))) continue;
    out.set(String(res.questionId), { id: String(res.questionId), number: out.size + 1, text: res.questionText || '', type: res.type || '', manual: isManual(res) });
  }
  return [...out.values()];
}

const state = { testCode: '', questionId: '', onlyPending: true, tag: '', view: 'list', focusSub: '' };

/**
 * ctx: { gasUrl, adminKey(), getRows() -> normalized rows, getTest(code) -> Promise<test|null>, onSaved(id, patch),
 *        modeToggle: Element, onRefresh() }.  Returns a cleanup function.
 */
export function renderGradeByQuestion(root, { gasUrl, adminKey, getRows, getTest, onSaved, modeToggle, onRefresh }) {
  let alive = true;
  let seq = 0;
  const cleanups = [];
  const host = h('div', { class: 'stack adm-gbq', dataset: { testid: 'grade-by-question' } });
  mount(root, host);

  const rowsFor = (code) => getRows().filter((r) => r.test_code === code && r.status !== STATUS.EXTRA);

  async function draw() {
    if (!alive) return;
    const mine = ++seq;
    const all = getRows().filter((r) => r.status !== STATUS.EXTRA);
    const codes = [...new Set(all.map((r) => r.test_code).filter(Boolean))].sort();
    if (!codes.includes(state.testCode)) { state.testCode = codes[0] || ''; state.questionId = ''; }
    const test = state.testCode ? await getTest(state.testCode) : null;
    if (test) await preloadQuestionTypes(test.questions); // drawing views
    if (!alive || mine !== seq) return;
    const rows = rowsFor(state.testCode);
    const tagOptions = adminTagOptions(test ? [test] : []);
    if (state.tag && !tagOptions.some((o) => o.id === state.tag)) state.tag = '';
    const tagMap = tagIds(test);
    const questions = questionsOf(rows).filter((x) => !state.tag || (tagMap.get(x.id) || []).includes(state.tag));
    if (!questions.some((q) => q.id === state.questionId)) state.questionId = (questions.find((q) => q.manual) || questions[0] || {}).id || '';
    const q = questions.find((x) => x.id === state.questionId) || null;
    const qDef = test && q ? (test.questions || []).find((x) => String(x.id) === q.id) || null : null;

    const testSel = h('select', { class: 'select adm-select-sm', 'aria-label': 'Test', dataset: { testid: 'gbq-test' }, on: { change: () => { state.testCode = testSel.value; state.questionId = ''; draw(); } } },
      codes.map((c) => h('option', { value: c }, c)));
    testSel.value = state.testCode;
    const qSel = h('select', { class: 'select adm-select-sm adm-gbq__qsel', 'aria-label': 'Question', dataset: { testid: 'gbq-question' }, on: { change: () => { state.questionId = qSel.value; draw(); } } },
      questions.map((x) => h('option', { value: x.id }, `Q${x.number} · ${TYPE_LABELS[x.type] || x.type}${x.manual ? ' · by hand' : ''} · ${x.text.replace(/\s+/g, ' ').slice(0, 50)}`)));
    qSel.value = state.questionId;
    const tagSel = tagOptions.length ? h('select', { class: 'select adm-select-sm', 'aria-label': 'Filter questions by tag', dataset: { testid: 'gbq-tag-filter' }, on: { change: () => { state.tag = tagSel.value; state.questionId = ''; draw(); } } },
      h('option', { value: '' }, 'All tags'), tagOptions.map((o) => h('option', { value: o.id }, o.name))) : null;
    if (tagSel) tagSel.value = state.tag;
    const tagStatsEl = tagSummary(adminTagStats(rows, () => test), { title: 'By tag', testid: 'gbq-tag-stats', tag: 'h4', hint: 'Average points per tag for this test, graded answers only.' });
    const pendingBox = h('input', { type: 'checkbox', checked: state.onlyPending, dataset: { testid: 'gbq-only-pending' }, on: { change: () => { state.onlyPending = pendingBox.checked; draw(); } } });

    const toolbar = h('div', { class: 'adm-toolbar adm-toolbar--wrap' },
      modeToggle,
      h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Test'), testSel),
      tagSel ? h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Tag'), tagSel) : null,
      h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Question'), qSel),
      h('label', { class: 'adm-inline' }, pendingBox, h('span', {}, 'Only answers that need grading')),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'gbq-refresh' }, on: { click: () => onRefresh?.() } }, icon('refresh', { size: 16 }), 'Refresh'));

    if (!q) {
      mount(host, toolbar, tagStatsEl, h('div', { class: 'card' }, emptyState('pen', 'Nothing to grade here', 'No submissions with per-question answers were found.', 'gbq-empty')));
      return;
    }

    let list = sortRows(rows, 'timestamp', 'asc').map((r) => ({ r, res: findRes(r, q.id) })).filter((x) => x.res);
    const totalCount = list.length;
    if (state.onlyPending) list = list.filter(({ r, res }) => res.needsGrading && !(r.grades && Object.prototype.hasOwnProperty.call(r.grades, q.id)));
    const possible = Number((list[0] || { res: {} }).res.pointsPossible) || Number((rowsFor(state.testCode)[0] && findRes(rowsFor(state.testCode)[0], q.id) || {}).pointsPossible) || 0;

    // Drawing questions can also be shown as a grid of everyone's drawings, click one to grade it.
    const drawing = !!(qDef && typeUI(qDef.type)?.annotate);
    if (!drawing) state.view = 'list';
    const viewToggle = drawing ? h('div', { class: 'adm-seg', role: 'tablist', 'aria-label': 'Show answers as', dataset: { testid: 'gbq-view' } },
      [['list', 'List'], ['grid', 'Grid of drawings']].map(([v, label]) => h('button', {
        class: 'adm-seg__btn', type: 'button', role: 'tab', 'aria-selected': String(state.view === v), dataset: { testid: `gbq-view-${v}` },
        on: { click: () => { if (state.view !== v) { state.view = v; draw(); } } },
      }, label))) : null;
    const gridEl = drawing && state.view === 'grid' ? h('ul', { class: 'sk-grid', dataset: { testid: 'gbq-grid' } }, list.map(({ r, res }) => {
      const who = r.student_name || r.student_email || 'Student';
      const pic = res.answered ? typeUI(qDef.type).review(qDef, res.givenAnswer, { key: false, size: 'sm', annotation: decodeAnnotation(readAnnotation(r.comments, q.id)) }) : null;
      return h('li', { class: 'sk-grid__item', dataset: { testid: 'gbq-grid-item', submission: r.submission_id } },
        h('span', { class: 'sk-grid__name' }, who),
        pic ? h('button', { class: 'sk-grid__open', type: 'button', 'aria-label': `Open ${who}'s drawing to grade it`, dataset: { testid: 'gbq-grid-open' },
          on: { click: () => { state.view = 'list'; state.focusSub = r.submission_id; draw(); } } }, pic) : h('span', { class: 'faint' }, 'Not answered'),
        res.needsGrading && !(r.grades && Object.prototype.hasOwnProperty.call(r.grades, q.id)) ? h('span', { class: 'pill pill--warning' }, 'To grade') : h('span', { class: 'pill pill--success' }, 'Graded'));
    })) : null;
    const cards = gridEl ? [] : list.map(({ r, res }, i) => buildCard(r, res, i));
    const cardEls = cards.map((c) => c.el);
    const focusCard = (i) => { const c = cards[stepIndex(i, 0, cards.length)]; if (c) { c.el.focus(); c.el.scrollIntoView({ block: 'nearest' }); } };

    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const idx = cardEls.findIndex((el) => el === e.target || el.contains(e.target));
      if (idx < 0) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (typing) {
        if (e.key === 'Enter' && e.target.dataset.testid === 'gbq-points' && !e.shiftKey) { e.preventDefault(); cards[idx].save().then((ok) => { if (ok) focusCard(idx + 1); }); }
        return;
      }
      if (e.target.tagName === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return;
      if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') { e.preventDefault(); focusCard(idx + 1); }
      else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') { e.preventDefault(); focusCard(idx - 1); }
      else if (/^[0-9]$/.test(e.key)) { e.preventDefault(); cards[idx].setPoints(Math.min(Number(e.key), cards[idx].possible)); }
      else if (e.key === 'Enter') { e.preventDefault(); cards[idx].save().then((ok) => { if (ok) focusCard(idx + 1); }); }
    };

    const legend = h('p', { class: 'field__hint', dataset: { testid: 'gbq-hint' } },
      'Keys: J / K or arrow keys move between students, 0-9 set points, Enter saves and moves on. Points can never exceed the question maximum.');
    mount(host, toolbar, tagStatsEl,
      h('section', { class: 'card stack', 'aria-label': `Question ${q.number}` },
        h('div', { class: 'adm-toolbar adm-toolbar--wrap' },
          h('h3', { class: 'adm-h3' }, `Q${q.number}`),
          h('span', { class: 'faint' }, TYPE_LABELS[q.type] || q.type),
          h('span', { class: 'pill' }, `${round2(possible)} pt${round2(possible) === 1 ? '' : 's'}`),
          h('span', { class: 'spacer' }), viewToggle, h('span', { class: 'faint', dataset: { testid: 'gbq-count' } }, `${list.length} of ${totalCount} shown`)),
        withQuestionImage(qDef, richText(q.text, 'div', 'adm-resp__q')),
        legend),
      list.length
        ? (gridEl || h('ol', { class: 'adm-resps adm-gbq__list', dataset: { testid: 'gbq-list' }, on: { keydown: onKey } }, cardEls))
        : h('div', { class: 'card' }, emptyState('check', 'All caught up', state.onlyPending ? 'No ungraded answers for this question. Untick the box above to see every student.' : 'No answers.', 'gbq-empty')));
    renderMath(host);
    if (cards[0]) cards[0].el.tabIndex = 0;
    if (state.focusSub) {
      const target = cardEls.find((el) => el.dataset.submission === state.focusSub);
      state.focusSub = '';
      if (target) { target.tabIndex = 0; target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'start' }); }
    }

    function buildCard(r0, res0, i) {
      const possibleQ = Number(res0.pointsPossible) || 0;
      const qid = q.id;
      let row = r0;
      const has = r0.grades && Object.prototype.hasOwnProperty.call(r0.grades, qid);
      const initial = has ? r0.grades[qid] : res0.needsGrading ? '' : res0.pointsEarned;
      const errorEl = h('span', { class: 'adm-points__error', role: 'alert' });
      const input = h('input', { class: 'input adm-points', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: initial === '' ? '' : String(initial),
        'aria-label': `Points for ${r0.student_name || r0.student_email} (out of ${possibleQ})`, dataset: { testid: 'gbq-points' }, on: { input: () => validate() } });
      const ta = h('textarea', { class: 'textarea', rows: 2, maxlength: String(MAX_COMMENT_CHARS), placeholder: 'Optional comment the student will see after release',
        'aria-label': `Comment for ${r0.student_name || r0.student_email}`, dataset: { testid: 'gbq-comment' } });
      ta.value = typeof r0.comments?.[qid] === 'string' ? r0.comments[qid] : '';
      let ink = readAnnotation(r0.comments, qid); // the teacher's red marks on a drawing, kept in the comments as "<qid>::ink<n>"
      const status = h('span', { class: 'pill', hidden: true, dataset: { testid: 'gbq-saved' } }, 'Saved');
      const warn = h('span', { class: 'faint', dataset: { testid: 'gbq-warn' } });
      const saveBtn = h('button', { class: 'btn btn--primary btn--sm', type: 'button', dataset: { testid: 'gbq-save' }, on: { click: () => save() } }, icon('check', { size: 14 }), 'Save');
      const validate = () => {
        const v = validatePoints(input.value, possibleQ);
        input.classList.toggle('is-invalid', !v.ok);
        if (!v.ok) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
        errorEl.textContent = v.ok ? '' : v.error;
        status.hidden = true;
        return v;
      };
      const setPoints = (n) => { input.value = String(round2(n)); validate(); };
      const quick = (name, val, text) => h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: `gbq-${name}` }, on: { click: () => setPoints(val) } }, text);

      async function save() {
        const v = validate();
        if (!v.ok) { input.focus(); return false; }
        if (v.value == null) { toast('Enter points first.', { type: 'warning' }); input.focus(); return false; }
        const fresh = getRows().find((x) => x.submission_id === r0.submission_id) || row;
        row = fresh;
        const grades = mergeGrade(fresh.grades, qid, v.value);
        const plain = mergeComment(fresh.comments, qid, cleanComment(ta.value));
        const comments = marker ? withAnnotation(plain, qid, ink) : plain;
        const left = pendingAfter(fresh, grades);
        const gradedBy = load('gradedBy', '') || fresh.graded_by || '';
        saveBtn.disabled = true; saveBtn.classList.add('is-loading');
        const out = await saveGrade({ gasUrl, adminKey: adminKey(), submissionId: fresh.submission_id, grades, note: fresh.teacher_note || '', comments, ...(gradedBy ? { gradedBy } : {}) });
        if (!alive) return false;
        saveBtn.disabled = false; saveBtn.classList.remove('is-loading');
        if (!out.ok) { toast(`Could not save: ${out.error}`, { type: 'error', timeout: 5000 }); return false; }
        if (out.warning) toast(out.warning, { type: 'warning', timeout: 12000 });
        if (gradedBy) saveLocal('gradedBy', gradedBy);
        const gr = out.grade || {};
        onSaved(fresh.submission_id, {
          status: STATUS.GRADED, grades: gr.grades || grades, final_score: gr.final_score ?? null, final_percentage: gr.final_percentage ?? null,
          graded_at: gr.graded_at || new Date().toISOString(), teacher_note: fresh.teacher_note || '',
          comments: gr.comments && typeof gr.comments === 'object' ? gr.comments : comments,
          ...(gr.graded_by !== undefined ? { graded_by: gr.graded_by } : gradedBy ? { graded_by: gradedBy } : {}),
        });
        status.hidden = false;
        warn.textContent = left ? `${left} other open-ended answer${left === 1 ? '' : 's'} for this student still need${left === 1 ? 's' : ''} points.` : '';
        el.classList.remove('is-pending');
        el.classList.add('is-saved');
        return true;
      }

      const marker = res0.answered && typeUI(res0.type)?.annotate
        ? typeUI(res0.type).annotate(qDef || {}, res0.givenAnswer, { annotation: ink, onChange: (text) => { ink = text; status.hidden = true; } }) : null;
      const diagram = marker ? null : answerDiagram(qDef, res0, 'sm');
      const manual = isManual(res0);
      // Rubric criteria (drawing and open answers): ticking them fills in the points, which can still be typed over.
      const rubric = Array.isArray(res0.rubric) && res0.rubric.length ? res0.rubric : null;
      const rubricBoxes = rubric ? rubric.map((r, k) => h('input', { type: 'checkbox', dataset: { testid: `gbq-rubric-${k}` },
        on: { change: () => setPoints(Math.min(possibleQ, rubricTotal(rubric, rubricBoxes.flatMap((b, j) => (b.checked ? [j] : []))))) } })) : [];
      const rubricEl = rubric ? h('div', { class: 'adm-rubric' }, h('span', { class: 'field__label' }, 'Rubric'),
        h('ul', {}, rubric.map((r, k) => h('li', {}, h('label', { class: 'adm-rubric__item' }, rubricBoxes[k], richText(r.text, 'span'), h('span', { class: 'pill' }, `${r.points} pt${Number(r.points) === 1 ? '' : 's'}`)))))) : null;
      const workEl = res0.work ? h('div', { class: 'sk-work', dataset: { testid: 'gbq-work' } }, h('span', { class: 'field__label' }, 'Student’s work (not graded)'),
        sketchImage(res0.work, { background: 'grid' }, { label: 'Student work', maxWidth: 640 })) : null;
      const el = h('li', { class: ['adm-resp', 'adm-gbq__row', res0.needsGrading && 'is-pending'], tabindex: i === 0 ? '0' : '-1', 'aria-label': `${r0.student_name || r0.student_email}, student ${i + 1}`, dataset: { testid: 'gbq-row', submission: r0.submission_id } },
        h('div', { class: 'adm-resp__head' },
          h('strong', {}, r0.student_email ? h('a', { class: 'hub-link', href: studentHref(r0.student_email), dataset: { testid: 'gbq-student-link' } }, r0.student_name || r0.student_email) : (r0.student_name || 'Student')), h('span', { class: 'faint' }, r0.student_name ? r0.student_email : ''), unverifiedMark(r0),
          h('span', { class: 'faint' }, fmtDate(r0.timestamp)), status),
        res0.answered && multipartReview(qDef, res0) ? h('div', { dataset: { testid: 'gbq-answer' } }, multipartReview(qDef, res0))
        : res0.answered
          ? [marker ? h('div', { class: 'sk-grade', dataset: { testid: 'gbq-annotator' } }, h('span', { class: 'sk-grade__title' }, 'Mark on the drawing in red. Your marks are saved with the grade.'), marker.el) : null,
            diagram ? h('div', { class: 'adm-grade__diagram' }, diagram) : null, h('div', { class: manual ? 'adm-pre' : '', dataset: { testid: 'gbq-answer' } }, res0.givenAnswerText || '—')]
          : h('span', { class: 'faint', dataset: { testid: 'gbq-answer' } }, 'Not answered'),
        workEl, rubricEl,
        h('div', { class: 'adm-grade__pts' },
          h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Points'), input, h('span', { class: 'muted' }, `/ ${possibleQ}`)),
          quick('full', possibleQ, 'Full'), quick('half', round2(possibleQ / 2), 'Half'), quick('zero', 0, 'Zero'),
          !manual && !res0.needsGrading ? h('span', { class: 'faint' }, `Auto: ${round2(res0.pointsEarned)}`) : null, saveBtn),
        errorEl, warn,
        h('div', { class: 'adm-comment' }, ta,
          commentBankPicker({ testCode: state.testCode, questionId: qid, getText: () => ta.value, setText: (t) => { ta.value = t; status.hidden = true; }, onRubricPoints: setPoints })));
      return { el, save, setPoints, possible: possibleQ };
    }
  }

  draw();
  return () => { alive = false; cleanups.forEach((fn) => fn()); };
}

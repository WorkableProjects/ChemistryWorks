// Question cards: header, widget, hint and confidence extras, flag with note, marks and scratchpad.

import { withQuestionImage } from '../question-image.js';
import { qSplit } from '../q-split.js';
import { h, icon, richText } from '../../ui.js';
import { isAnswered } from '../../lib/grading.js';
import { TYPE_LABELS, isRequired } from '../../lib/schema.js';
import { CONFIDENCE_LEVELS, hintButtonText } from '../../lib/extras.js';
import { marksBar } from '../tools/marks.js';
import { scratchpad } from '../tools/scratchpad.js';
import { normalizeScratch, isEmptyScratch } from '../tools/scratch-model.js';
import { readAloudButton } from '../tools/readaloud.js';
import { questionSpeech } from '../tools/speech.js';
import { buildWidget, pointsLabel } from './widgets.js';
import { attachShowWork } from './show-work.js';

/** "Part A: Bonding" -> "Part A"; titles without a colon are shown whole (shortened when very long). */
function sectionPillText(title) {
  const t = String(title || '').trim();
  const head = t.includes(':') ? t.slice(0, t.indexOf(':')).trim() : t;
  return head.length > 24 ? `${head.slice(0, 23)}…` : head;
}

function sectionHeader({ section, points }) {
  return h('header', { class: 'q-section', dataset: { testid: 'section-header', sectionId: section.id } },
    h('p', { class: 'q-section__title' }, section.title),
    section.instructions ? richText(section.instructions, 'div', 'q-section__instr') : null,
    h('span', { class: 'q-section__pts' }, `${points} pts`));
}

/** Per-question extras: a point-costing hint and the "How sure are you?" row. Both are off unless the question asks. */
function buildExtras(rt, q) {
  const { state } = rt;
  if (!q.hint && !q.confidence) return { el: null, refresh() {} };
  let hintBtn = null; let hintBox = null; let confRow = null; let confBtns = [];
  if (q.hint) {
    const hintId = `hint-${q.id}`;
    hintBox = h('div', { class: 'q-hintbox', id: hintId, role: 'note', hidden: true, dataset: { testid: 'hint-text' } },
      h('span', { class: 'q-hintbox__label' }, 'Hint'), richText(q.hint.text, 'div', 'q-hintbox__text'));
    hintBtn = h('button', {
      type: 'button', class: 'btn btn--ghost btn--sm q-hintbtn', 'aria-controls': hintId, dataset: { testid: 'hint-btn' },
      on: { click: () => {
        if (state.done || state.submitting) return;
        state.hints.add(q.id);
        rt.refreshQuestion(q.id);
        hintBox.focus({ preventScroll: true });
      } },
    }, hintButtonText(q));
    hintBox.tabIndex = -1;
  }
  if (q.confidence) {
    confBtns = CONFIDENCE_LEVELS.map((l) => h('button', {
      type: 'button', class: 'q-conf__btn', role: 'radio', 'aria-checked': 'false', dataset: { testid: `confidence-${l.value}` },
      on: { click: () => { if (state.done || state.submitting) return; state.confidence[q.id] = l.value; rt.refreshQuestion(q.id); } },
    }, l.label));
    confRow = h('div', { class: 'q-conf', hidden: true, dataset: { testid: 'confidence-row' } },
      h('span', { class: 'q-conf__label', id: `conf-${q.id}` }, 'How sure are you?'),
      h('div', { class: 'q-conf__opts', role: 'radiogroup', 'aria-labelledby': `conf-${q.id}` }, confBtns));
  }
  return {
    el: h('div', { class: 'q-extras' }, hintBtn, hintBox, confRow),
    refresh(answered) {
      if (hintBtn) {
        const used = state.hints.has(q.id);
        hintBtn.hidden = used;
        hintBox.hidden = !used;
      }
      if (confRow) {
        confRow.hidden = !answered;
        confBtns.forEach((b, k) => {
          const on = state.confidence[q.id] === CONFIDENCE_LEVELS[k].value;
          b.setAttribute('aria-checked', String(on));
          b.classList.toggle('is-selected', on);
        });
      }
    },
  };
}

function buildCard(rt, api, q, i) {
  const { test, state, tools, total, headerFor, sectionOfQ } = rt;
  const widget = buildWidget(q, api);
  const flagBtn = h('button', {
    type: 'button', class: 'q-flag', 'aria-pressed': 'false', title: 'Flag for review (G)',
    dataset: { testid: 'flag-btn' }, on: { click: () => rt.toggleFlag(q.id, { focusNote: true }) },
  }, icon('flag', { size: 16 }), h('span', { class: 'q-flag__label' }, 'Mark for review'));
  const clearBtn = h('button', {
    type: 'button', class: 'q-clear', dataset: { testid: 'clear-answer' },
    on: { click: () => { delete state.answers[q.id]; delete state.confidence[q.id]; rt.refreshQuestion(q.id); card.el.focus({ preventScroll: true }); } },
  }, 'Clear answer');
  const clearSlot = h('div', { class: 'q-clear-slot' });
  // Reading and tab order match what is on screen: the answer first, then Mark for review and Clear answer, then the optional note.
  const footRow = h('div', { class: 'q-answerfoot' }, flagBtn, clearSlot);
  const extras = buildExtras(rt, q);
  // Optional note to the teacher that goes with the flag.
  const noteInput = h('input', {
    class: 'input q-flagnote__input', type: 'text', maxlength: '200', 'aria-label': 'Note for your teacher (optional)',
    placeholder: 'Note for your teacher (optional)', dataset: { testid: 'flag-note' },
    on: {
      input: () => { state.flagNotes[q.id] = noteInput.value; rt.persist(true); },
      keydown: (e) => e.stopPropagation(), // typing here must not trigger runner shortcuts or Enter -> next question
    },
  });
  const noteRow = h('div', { class: 'q-flagnote', hidden: true, dataset: { testid: 'flag-note-row' } }, noteInput);
  const readAloud = readAloudButton({ getText: () => questionSpeech(q), getRate: () => rt.speechRate || 1 }); // shown only while the tool is on
  const el = h('section', {
    class: 'q-card', tabindex: '-1', 'aria-label': `Question ${i + 1} of ${total}`,
    dataset: { testid: 'question-card', questionId: q.id },
  },
    headerFor.has(q.id) ? sectionHeader(sectionOfQ(q)) : null,
    // Exam console: the prompt side carries the question number (an element-style tile) and the prompt;
    // the answer side holds the answer, then Mark for review (and its optional note).
    qSplit(q,
      h('div', { class: 'q-prompt' },
        h('div', { class: 'q-card__head' },
          h('span', { class: 'q-card__badge', 'aria-hidden': 'true' }, h('small', {}, 'Q'), String(i + 1)),
          h('div', { class: 'q-card__titles' },
            h('h2', { class: 'q-card__num' }, h('span', { class: 'q-card__n' }, `Question ${i + 1}`), h('span', { class: 'q-card__of' }, ` of ${total}`)),
            h('div', { class: 'q-card__sub' },
              h('span', { class: 'q-card__meta' }, `${TYPE_LABELS[q.type] || q.type} · ${pointsLabel(q.points ?? 1)}`),
              isRequired(test, q) ? h('span', { class: 'pill q-required-pill', dataset: { testid: 'required-pill' } }, 'Required') : null,
              sectionOfQ(q) ? h('span', { class: 'pill q-section-pill', title: sectionOfQ(q).section.title, dataset: { testid: 'section-pill' } }, sectionPillText(sectionOfQ(q).section.title)) : null))),
        // a hotspot's image is the diagram inside the widget, so it is not repeated beside the question text
        withQuestionImage(q.type === 'hotspot' ? { ...q, image: undefined } : q, widget.textEl || richText(q.text, 'div', 'q-text'))),
      h('div', { class: 'q-answerbar' }, h('span', { class: 'q-answerbar__label' }, 'Your answer'), h('span', { class: 'spacer' }), readAloud?.el),
      widget.el, extras.el, footRow, noteRow),
  );
  el.querySelector('.q-text').id = `qt-${q.id}`;
  // Multipart parts are separate items numbered like the question: 3A, 3B, …
  el.querySelectorAll('.mp-part__label').forEach((lab, k) => { lab.textContent = `${i + 1}${String(lab.dataset.letter || String.fromCharCode(97 + k)).toUpperCase()}`; });
  // The marks bar is always built; it hides itself unless the highlighter or the eliminator is on for this student.
  const marks = marksBar({
    card: el, qid: q.id, getStruck: () => state.struck[q.id] || [],
    setStruck: (ids) => { if (ids.length) state.struck[q.id] = ids; else delete state.struck[q.id]; rt.persist(true); },
    getHighlights: () => state.highlights[q.id] || [],
    setHighlights: (list) => { if (list.length) state.highlights[q.id] = list; else delete state.highlights[q.id]; rt.persist(true); },
    features: () => ({ highlight: !!tools.highlighter, eliminate: !!tools.eliminator }),
  });
  widget.el.before(marks.el);
  const pad = tools.scratchpad ? scratchpad({
    qid: q.id, get: () => state.scratch[q.id],
    set: (v) => { const n = normalizeScratch(v); if (isEmptyScratch(n)) delete state.scratch[q.id]; else state.scratch[q.id] = n; rt.persist(true); },
  }) : null;
  if (pad) footRow.before(pad.el);
  attachShowWork(rt, q, widget.el); // optional "Show your work" drawing area (js/views/runner/show-work.js)
  const card = {
    q, i, el, widget, marks,
    refresh() {
      const ans = state.answers[q.id];
      widget.refresh(ans);
      const answered = isAnswered(q, ans);
      extras.refresh(answered);
      if (answered && !clearBtn.isConnected) clearSlot.appendChild(clearBtn);
      else if (!answered) clearBtn.remove();
      const flagged = state.flagged.has(q.id);
      flagBtn.setAttribute('aria-pressed', String(flagged));
      flagBtn.classList.toggle('is-flagged', flagged);
      noteRow.hidden = !flagged;
      if (noteInput.value !== (state.flagNotes[q.id] || '')) noteInput.value = state.flagNotes[q.id] || '';
      marks.refresh();
      if (readAloud) readAloud.el.hidden = !tools.readAloud;
      pad?.refresh();
    },
  };
  return card;
}

/** Builds one card per question. Returns { cards, cardById }. */
export function createCards(rt) {
  const api = {
    get: (id) => rt.state.answers[id],
    set: (id, val, opts) => rt.setAnswer(id, val, opts),
  };
  const cards = rt.ordered.map((q, i) => buildCard(rt, api, q, i));
  return { cards, cardById: new Map(cards.map((c) => [c.q.id, c])) };
}

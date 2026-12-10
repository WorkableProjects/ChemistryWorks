// Admin "Item analysis" report for one test: difficulty, discrimination, distractors, common wrong answers,
// reliability and flags, with one-click fixes (fix the key, drop a question, give everyone credit) and exports.
// Pure statistics live in js/lib/item-analysis.js.
import { h, mount, icon, toast, openModal } from '../../ui.js';
import { adminCall } from '../../lib/api.js';
import { loadTest } from '../../lib/tests.js';
import { regradeRow } from '../../lib/regrade.js';
import { CONFIG } from '../../config.js';
import { analyzeTest, toItemAnalysisCsv, bulkQuestionUpdates, flagLabel } from '../../lib/item-analysis.js';
import { TYPE_LABELS } from '../../lib/schema.js';
import { downloadFile, emptyState } from './common.js';
import { ensureCss } from '../../lib/css-loader.js';

const pct = (p) => (p === null || p === undefined ? '—' : `${Math.round(p * 100)}%`);
const num = (x) => (x === null || x === undefined ? '—' : x.toFixed(2));
const FLAG_HELP = {
  'too-easy': 'Almost everyone gets it right, so it tells you little about who understands.',
  'too-hard': 'Very few students get it right. Check the wording and the key.',
  'keyed-wrong': 'Strong students do worse on it than weak students, or most strong students give the same different answer. The answer key may be wrong.',
  'low-discrimination': 'Students who do well on the rest of the test are not more likely to get this right.',
  'time-sink': 'Students spend much longer on this question than on the typical one.',
};
const trim = (s, n = 90) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const pill = (id) => h('span', { class: 'pill pill--warning ia__flag', title: FLAG_HELP[id] || '', dataset: { testid: `ia-flag-${id}` } }, flagLabel(id));

/** The plain-words explanation of every statistic. */
function explanation() {
  const row = (term, text) => [h('dt', {}, term), h('dd', {}, text)];
  return h('details', { class: 'ia__help', dataset: { testid: 'ia-help' } },
    h('summary', {}, 'What do these mean?'),
    h('dl', {},
      row('Difficulty', 'The share of points students earned on the question. Higher means easier. Aim for roughly 30% to 90% on most questions.'),
      row('Discrimination', 'How well the question separates students who understand from those who do not: the correlation between the question score and the rest of the test. Above 0.30 is good, below 0.15 is weak, and a negative number means strong students miss it more often.'),
      row('Upper–lower', 'The share correct in the top 27% of students (by total score) minus the share correct in the bottom 27%. Larger is better.'),
      row('Option counts', 'How many students chose each option, and how many of the top and bottom groups did. An option nobody picks is not doing any work. An option strong students prefer may be a second right answer.'),
      row('Common wrong answers', 'The most frequent incorrect answers, grouped so that spacing and capital letters do not split them. Numbers are compared to 3 significant figures.'),
      row('Reliability', 'How consistently the whole test measures students (KR-20 for right or wrong scoring, Cronbach’s alpha when there is partial credit). 0.8 or more is good, 0.7 to 0.8 is acceptable, below 0.7 is low. Short tests score lower.'),
      row('Flags', 'Flags only appear with at least 10 submissions. They are prompts to look at a question, not verdicts.')));
}

function distractorTable(q) {
  if (!q.distractors) return null;
  return h('div', { class: 'ia__sub' },
    h('h4', {}, 'Option counts'),
    h('div', { class: 'ia__scroll', tabindex: '0', role: 'region', 'aria-label': `Option counts for question ${q.number}` },
      h('table', { class: 'adm-table ia__table', dataset: { testid: 'ia-distractors' } },
        h('thead', {}, h('tr', {}, ['Option', 'Chosen', 'Top group', 'Bottom group', 'Notes'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, q.distractors.map((d) => h('tr', { dataset: { testid: 'ia-distractor' } },
          h('th', { scope: 'row' }, d.label, d.correct ? h('span', { class: 'pill pill--success ia__key' }, 'Correct') : null),
          h('td', {}, `${d.count} (${pct(d.pct)})`), h('td', {}, String(d.top)), h('td', {}, String(d.bottom)),
          h('td', {}, d.flags.map((f) => h('span', { class: 'pill pill--warning ia__flag' }, f)))))))));
}

function wrongTable(q) {
  if (!q.commonWrong) return null;
  return h('div', { class: 'ia__sub' },
    h('h4', {}, 'Common wrong answers'),
    q.commonWrong.length
      ? h('ol', { class: 'ia__wrong', dataset: { testid: 'ia-wrong' } }, q.commonWrong.map((w) => h('li', {}, h('code', {}, trim(w.answer, 60)), ` × ${w.count}`)))
      : h('p', { class: 'faint' }, 'No wrong answers to group.'));
}

/**
 * Render the report into `host`. Returns a cleanup function.
 * opts: { test, rows, gasUrl, onBack(), onEditQuestion(questionId), onChanged() }
 */
export function renderItemAnalysis(host, { test, rows, gasUrl = CONFIG.GAS_WEB_APP_URL, onBack, onEditQuestion, onChanged } = {}) {
  let alive = true;
  ensureCss('item-analysis');
  const analysis = analyzeTest(test, rows);
  const open = new Set();
  const testRows = () => (rows || []).filter((r) => String(r.test_code || '').toUpperCase() === String(test.code || '').toUpperCase());

  const exportCsv = () => {
    downloadFile(`item-analysis-${test.code || 'test'}.csv`, toItemAnalysisCsv(analysis), 'text/csv');
    toast('Exported item analysis', { type: 'success' });
  };
  const printReport = () => {
    let root = document.getElementById('print-root');
    if (!root || root.parentElement !== document.body) { root?.remove(); root = h('div', { id: 'print-root' }); document.body.appendChild(root); }
    root.replaceChildren(printDocument());
    const oldTitle = document.title;
    document.title = `ChemistryWorks - ${test.code} - Item analysis`;
    document.body.classList.add('is-printing');
    const finish = () => { window.removeEventListener('afterprint', finish); document.body.classList.remove('is-printing'); document.title = oldTitle; };
    window.addEventListener('afterprint', finish);
    window.print();
  };
  function printDocument() {
    const rel = analysis.reliability;
    return h('div', { class: 'export-doc ia-print', dataset: { testid: 'ia-print' } },
      h('div', { class: 'export-brand' }, 'ChemistryWorks'),
      h('h1', { class: 'export-title' }, `Item analysis: ${test.title || test.code}`),
      h('p', { class: 'export-student' }, `${test.code} · ${analysis.n} submission${analysis.n === 1 ? '' : 's'}${analysis.meanPct !== null ? ` · average ${analysis.meanPct}%` : ''} · Reliability ${rel.value === null ? '—' : num(rel.value)} (${rel.label})`),
      h('hr', { class: 'export-rule' }),
      h('table', { class: 'ia-print__table' },
        h('thead', {}, h('tr', {}, ['#', 'Question', 'Difficulty', 'Discrimination', 'Upper–lower', 'Flags'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, analysis.questions.map((q) => h('tr', {},
          h('td', {}, String(q.number)), h('td', {}, trim(q.text, 120)), h('td', {}, pct(q.p)), h('td', {}, num(q.discrimination)),
          h('td', {}, q.upperLower ? num(q.upperLower.index) : '—'), h('td', {}, q.flags.map(flagLabel).join(', ') || '—'))))),
      ...analysis.questions.filter((q) => q.flags.length).map((q) => h('div', { class: 'export-item' },
        h('div', { class: 'export-item__head' }, h('span', {}, `Question ${q.number}`), h('span', { class: 'export-item__pts' }, q.flags.map(flagLabel).join(', '))),
        h('span', { class: 'export-prompt' }, trim(q.text, 200)),
        q.distractors ? h('p', {}, q.distractors.map((d) => `${d.label}${d.correct ? ' (correct)' : ''}: ${d.count}`).join('; ')) : null,
        q.commonWrong && q.commonWrong.length ? h('p', {}, `Common wrong answers: ${q.commonWrong.map((w) => `${trim(w.answer, 40)} (${w.count})`).join('; ')}`) : null)));
  }

  /* ---- fixes ---- */
  function confirmBulk(q, mode) {
    const affected = bulkQuestionUpdates(testRows(), q.id, mode);
    const credit = mode === 'credit';
    openModal({
      title: credit ? `Give everyone credit for question ${q.number}?` : `Drop question ${q.number}?`, testid: 'ia-confirm-modal',
      body: credit
        ? `${affected.length} submission${affected.length === 1 ? '' : 's'} will get full points for this question. Points you gave by hand are kept as they are. This changes saved scores.`
        : `${affected.length} submission${affected.length === 1 ? '' : 's'} will be rescored without this question: it no longer counts for or against anyone. Their answers are kept. Also delete it from the test, or students who take it later will still see it. This changes saved scores.`,
      actions: [
        { label: 'Cancel', variant: 'ghost', autofocus: true },
        { label: credit ? 'Give credit' : 'Drop question', variant: 'primary', testid: 'ia-confirm', onClick: async (close) => {
          close();
          if (!affected.length) { toast('No submissions to change.', { type: 'info' }); return; }
          const res = await adminCall('applyRegrade', { testCode: test.code, updates: affected }, { gasUrl });
          toast(res.ok ? `Updated ${res.data.regraded ?? affected.length} submission(s)` : `Could not update: ${res.error}`, { type: res.ok ? 'success' : 'error', timeout: 5000 });
          if (res.ok) onChanged?.();
        } },
      ],
    });
  }

  function regradeNow() {
    openModal({
      title: `Regrade ${test.code} with the current key?`, testid: 'ia-regrade-modal',
      body: 'Publish your fixed test first. Every submission is graded again with the saved key. Points you gave by hand and dropped questions are kept.',
      actions: [
        { label: 'Cancel', variant: 'ghost', autofocus: true },
        { label: 'Regrade', variant: 'primary', testid: 'ia-confirm-regrade', onClick: async (close) => {
          close();
          let fresh;
          try { fresh = (await loadTest(test.code, { config: CONFIG, includeDrafts: true })).test; } catch (e) { toast(e.message, { type: 'error' }); return; }
          const updates = testRows().map((r) => ({ r, res: regradeRow(fresh, r) })).filter((x) => x.res && x.res.changed)
            .map(({ r, res }) => ({ submissionId: r.submission_id, responses: res.responses, scoreAchieved: res.scoreAchieved, scoreTotal: res.scoreTotal, percentage: res.percentage }));
          if (!updates.length) { toast('Nothing changed: every score already matches the current key.', { type: 'info' }); return; }
          const res = await adminCall('applyRegrade', { testCode: test.code, updates }, { gasUrl });
          toast(res.ok ? `Regraded ${res.data.regraded} submission(s)` : `Could not regrade: ${res.error}`, { type: res.ok ? 'success' : 'error', timeout: 5000 });
          if (res.ok) onChanged?.();
        } },
      ],
    });
  }

  /* ---- layout ---- */
  const body = h('div', { class: 'stack' });
  const rel = analysis.reliability;

  function details(q) {
    const actions = h('div', { class: 'ia__actions', role: 'group', 'aria-label': `Fix question ${q.number}` },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'ia-fix-key' }, on: { click: () => { onEditQuestion?.(q.id); } } }, icon('pencil', { size: 14 }), 'Fix key and regrade'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'ia-credit' }, on: { click: () => confirmBulk(q, 'credit') } }, icon('check', { size: 14 }), 'Give everyone credit'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'ia-drop' }, on: { click: () => confirmBulk(q, 'drop') } }, icon('trash', { size: 14 }), 'Drop question'));
    return h('div', { class: 'ia__detail' },
      h('p', { class: 'ia__qtext' }, q.text),
      q.upperLower ? h('p', { class: 'faint' }, `Top group ${pct(q.upperLower.upper)} correct, bottom group ${pct(q.upperLower.lower)} correct (${q.upperLower.groupSize} students each).`) : null,
      q.flags.length ? h('ul', { class: 'ia__why' }, q.flags.map((f) => h('li', {}, h('strong', {}, flagLabel(f)), `: ${FLAG_HELP[f]}`))) : null,
      distractorTable(q), wrongTable(q), actions);
  }

  function draw() {
    if (!alive) return;
    const rows2 = [];
    for (const q of analysis.questions) {
      const isOpen = open.has(q.id);
      const btn = h('button', { class: 'btn btn--subtle btn--sm', type: 'button', 'aria-expanded': String(isOpen), 'aria-controls': `ia-d-${q.number}`, 'aria-label': `${isOpen ? 'Hide' : 'Show'} details for question ${q.number}`, dataset: { testid: `ia-toggle-${q.id}` },
        on: { click: () => { if (open.has(q.id)) open.delete(q.id); else open.add(q.id); draw(); } } }, isOpen ? 'Hide' : 'Details');
      rows2.push(h('tr', { dataset: { testid: 'ia-row', qid: q.id } },
        h('th', { scope: 'row' }, String(q.number)),
        h('td', { class: 'ia__text' }, trim(q.text), h('span', { class: 'faint ia__type' }, ` ${TYPE_LABELS[q.type] || q.type}`)),
        h('td', { dataset: { testid: 'ia-n' } }, String(q.n)),
        h('td', { dataset: { testid: 'ia-p' } }, pct(q.p)),
        h('td', { dataset: { testid: 'ia-disc' } }, num(q.discrimination)),
        h('td', { dataset: { testid: 'ia-flags' } }, q.flags.length ? q.flags.map(pill) : h('span', { class: 'faint' }, '—')),
        h('td', {}, btn)));
      if (isOpen) rows2.push(h('tr', { class: 'ia__detailrow' }, h('td', { colspan: 7, id: `ia-d-${q.number}`, dataset: { testid: 'ia-detail' } }, details(q))));
    }
    mount(body,
      h('div', { class: 'ia__summary' },
        h('div', { class: 'card ia__stat' }, h('span', { class: 'ia__stat-v', dataset: { testid: 'ia-n-total' } }, String(analysis.n)), h('span', { class: 'faint' }, 'Submissions counted')),
        h('div', { class: 'card ia__stat' }, h('span', { class: 'ia__stat-v' }, analysis.meanPct === null ? '—' : `${analysis.meanPct}%`), h('span', { class: 'faint' }, 'Average score')),
        h('div', { class: 'card ia__stat', dataset: { testid: 'ia-reliability' } }, h('span', { class: 'ia__stat-v' }, rel.value === null ? '—' : num(rel.value)),
          h('span', { class: 'faint' }, `Reliability (${rel.kind}): ${rel.label}`))),
      analysis.enough ? null : h('p', { class: 'ia__note', role: 'status', dataset: { testid: 'ia-small' } }, `Only ${analysis.n} submission${analysis.n === 1 ? '' : 's'} so far. Flags and reliability need at least ${analysis.minN}.`),
      analysis.timeAvailable ? null : h('p', { class: 'faint', dataset: { testid: 'ia-no-time' } }, 'Time on each question is not recorded yet, so the Time sink flag is not shown.'),
      explanation(),
      h('div', { class: 'ia__scroll', tabindex: '0', role: 'region', 'aria-label': 'Question statistics' },
        h('table', { class: 'adm-table ia__table', dataset: { testid: 'ia-table' } },
          h('caption', { class: 'sr-only' }, `Item analysis for ${test.code}: one row per question`),
          h('thead', {}, h('tr', {}, ['#', 'Question', 'Responses', 'Difficulty', 'Discrimination', 'Flags', 'Details'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, rows2))));
  }

  const empty = !analysis.n;
  mount(host, h('div', { class: 'stack ia', dataset: { testid: 'item-analysis' } },
    h('div', { class: 'adm-toolbar adm-toolbar--wrap' },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'ia-back' }, on: { click: () => onBack?.() } }, icon('left', { size: 16 }), 'Back to submissions'),
      h('h3', { class: 'adm-h3' }, `Item analysis: ${test.title || test.code}`),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'ia-regrade' }, on: { click: regradeNow } }, icon('refresh', { size: 16 }), 'Regrade with current key'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'ia-export-csv' }, disabled: empty, on: { click: exportCsv } }, icon('download', { size: 16 }), 'Export CSV'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'ia-print-btn' }, disabled: empty, on: { click: printReport } }, icon('sheet', { size: 16 }), 'Print or save as PDF')),
    empty ? h('div', { class: 'card' }, emptyState('chart', 'No graded submissions yet', 'Item analysis needs submissions that are graded. Answers still waiting for a teacher grade are left out until they are graded.', 'ia-empty')) : body));
  if (!empty) draw();
  return () => { alive = false; };
}

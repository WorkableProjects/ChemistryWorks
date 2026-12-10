// Item analysis and test-quality report. Pure functions, no DOM.
//   analyzeTest(test, rows)       -> { n, meanPct, reliability, timeAvailable, questions: [...] }
//   toItemAnalysisCsv(analysis)   -> CSV text, one row per question
//   bulkQuestionUpdates(rows, qid, 'credit' | 'drop') -> updates for the `applyRegrade` backend action
// `rows` are graded submissions as returned by normalizeRow() in js/views/admin/stats.js.
import { normalizeFormula } from './formula.js';
import { parseNumber, displayQuestionText } from './grading.js';
import { isManualQuestion } from './schema.js';
import { csvField, STATUS } from '../views/admin/stats.js';

/** Fewer submissions than this and the group-based statistics and flags are too noisy to trust. */
export const MIN_SUBMISSIONS = 10;
/** Share of students in the top and bottom groups. */
export const GROUP_SHARE = 0.27;
export const FLAG_LABELS = {
  'too-easy': 'Too easy',
  'too-hard': 'Too hard',
  'keyed-wrong': 'May be keyed wrong',
  'low-discrimination': 'Low discrimination',
  'time-sink': 'Time sink',
};
export const THRESHOLDS = { tooEasy: 0.95, tooHard: 0.25, lowDiscrimination: 0.15, timeSink: 2 };

const CHOICE_TYPES = ['mcq', 'multi', 'truefalse', 'matching', 'dropdown', 'imagechoice'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const round = (x, d = 3) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const variance = (a) => { const m = mean(a); return mean(a.map((x) => (x - m) ** 2)); }; // population variance
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** Pearson correlation of two equal-length lists (the point-biserial when `x` is 0/1). null when either has no spread. */
export function pearson(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 2) return null;
  const mx = mean(x.slice(0, n)); const my = mean(y.slice(0, n));
  let sxy = 0; let sxx = 0; let syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** Size of the top / bottom group for `n` students: 27 % rounded, at least 1, never more than half. */
export function groupSize(n) {
  if (n < 2) return 0;
  return Math.max(1, Math.min(Math.floor(n / 2), Math.round(GROUP_SHARE * n)));
}

/**
 * KR-20 when every item score is 0 or 1, otherwise Cronbach's alpha. `matrix` is one row per student, one column
 * per item (scores as fractions 0..1). Both use the population variance, so they agree on 0/1 data.
 * Returns { value, kind } with value null when it cannot be computed (fewer than 2 items or students, or no spread).
 */
export function reliability(matrix) {
  const n = matrix.length;
  const k = n ? matrix[0].length : 0;
  const dichotomous = matrix.every((row) => row.every((v) => v === 0 || v === 1));
  const kind = dichotomous ? 'KR-20' : 'Cronbach’s alpha';
  if (n < 2 || k < 2) return { value: null, kind };
  const totals = matrix.map((row) => row.reduce((s, v) => s + v, 0));
  const vt = variance(totals);
  if (vt === 0) return { value: null, kind };
  let sum = 0;
  for (let j = 0; j < k; j++) sum += variance(matrix.map((row) => row[j]));
  return { value: (k / (k - 1)) * (1 - sum / vt), kind };
}

/** Plain-language label for a reliability value. */
export function reliabilityLabel(value) {
  if (value === null || value === undefined) return 'Not enough variation to tell';
  if (value >= 0.8) return 'Good';
  if (value >= 0.7) return 'Acceptable';
  return 'Low';
}

/** Group key for a wrong answer: formulas by normalizeFormula, numbers to 3 significant figures, everything else lowercased and trimmed. */
export function normalizeWrongAnswer(q, text) {
  const s = String(text ?? '').trim();
  if (!s || s === '—') return '';
  if (q && q.type === 'formula') return normalizeFormula(s);
  const x = parseNumber(s, { unit: q && q.unit ? q.unit : '' });
  if (Number.isFinite(x)) return String(Number(x.toPrecision(3)));
  return s.toLowerCase().replace(/\s+/g, ' ');
}

/* ---- choice questions: which options exist and which were picked ---- */
const optText = (o) => String(o && (o.text || (o.image && o.image.alt) || o.id) || '');

/** { options: [{ key, label, correct }], picks(answer) -> [key] } for a choice-type question, or null. */
export function choiceModel(q) {
  if (!q || !CHOICE_TYPES.includes(q.type)) return null;
  if (q.type === 'mcq' || q.type === 'imagechoice' || q.type === 'multi') {
    const key = new Set((Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer]).map(String));
    const options = (Array.isArray(q.options) ? q.options : []).filter(isObj)
      .map((o) => ({ key: String(o.id), label: optText(o), correct: key.has(String(o.id)) }));
    return { options, picks: (a) => (Array.isArray(a) ? a : a === undefined || a === null || a === '' ? [] : [a]).map(String) };
  }
  if (q.type === 'truefalse') {
    return {
      options: [{ key: 'true', label: 'True', correct: q.correctAnswer === true }, { key: 'false', label: 'False', correct: q.correctAnswer === false }],
      picks: (a) => (typeof a === 'boolean' ? [String(a)] : []),
    };
  }
  if (q.type === 'matching') {
    const left = (Array.isArray(q.left) ? q.left : []).filter(isObj);
    const right = (Array.isArray(q.right) ? q.right : []).filter(isObj);
    const key = isObj(q.correctAnswer) ? q.correctAnswer : {};
    const options = [];
    for (const l of left) for (const r of right) options.push({ key: `${l.id}|${r.id}`, label: `${optText(l)} → ${optText(r)}`, correct: String(key[l.id]) === String(r.id) });
    return { options, picks: (a) => (isObj(a) ? Object.entries(a).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([l, r]) => `${l}|${r}`) : []) };
  }
  // dropdown: one menu per blank
  const blanks = (Array.isArray(q.blanks) ? q.blanks : []).filter(isObj);
  const options = [];
  blanks.forEach((b, i) => (Array.isArray(b.options) ? b.options : []).forEach((o) => options.push({ key: `${b.id}|${o}`, label: `(${i + 1}) ${o}`, correct: String(b.answer) === String(o) })));
  return { options, picks: (a) => (isObj(a) ? Object.entries(a).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([b, v]) => `${b}|${v}`) : []) };
}

const timeOf = (res) => {
  const v = res && (res.timeSeconds ?? res.seconds ?? res.timeSec ?? (res.timeMs != null ? Number(res.timeMs) / 1000 : undefined));
  const n = Number(v);
  return v !== undefined && v !== null && v !== '' && Number.isFinite(n) && n >= 0 ? n : null;
};

/** The submissions that count: this test, not extra attempts, nothing still waiting for grading, latest per student. */
export function usableRows(test, rows) {
  const code = String(test && test.code || '').toUpperCase();
  const latest = new Map();
  const list = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || String(r.test_code || '').toUpperCase() !== code || r.status === STATUS.EXTRA) continue;
    const res = Array.isArray(r.responses) ? r.responses : [];
    if (!res.length || res.some((x) => x && x.needsGrading)) continue;
    const email = String(r.student_email || '').trim().toLowerCase();
    if (email) {
      const prev = latest.get(email);
      if (prev && String(prev.timestamp) > String(r.timestamp)) continue;
      latest.set(email, r);
    } else list.push(r);
  }
  return [...latest.values(), ...list];
}

/**
 * Analyse one test. Statistics need at least 2 submissions; flags and reliability need MIN_SUBMISSIONS.
 * Per question: n, p (mean fraction of points, 0..1), discrimination (corrected point-biserial: item score vs the total of all
 * other questions), upperLower (top 27 % minus bottom 27 %, ranked on the full total), distractors, commonWrong, flags.
 */
export function analyzeTest(test, rows, { minN = MIN_SUBMISSIONS } = {}) {
  const questions = (test && Array.isArray(test.questions) ? test.questions : []).filter((q) => q && q.id != null);
  const ids = new Set(questions.map((q) => String(q.id)));
  const used = usableRows(test, rows).map((r) => {
    const byId = new Map();
    for (const res of r.responses) if (res && res.questionId != null && ids.has(String(res.questionId)) && Number(res.pointsPossible) > 0) byId.set(String(res.questionId), res);
    return { row: r, byId, total: [...byId.values()].reduce((s, x) => s + (Number(x.pointsEarned) || 0), 0) };
  }).filter((x) => x.byId.size);
  const n = used.length;
  const enough = n >= minN;
  const k = groupSize(n);
  const ranked = used.map((u, i) => ({ u, i })).sort((a, b) => b.u.total - a.u.total || a.i - b.i).map((x) => x.u);
  const top = new Set(ranked.slice(0, k));
  const bottom = new Set(ranked.slice(n - k));
  const frac = (res) => Math.min(1, Math.max(0, (Number(res.pointsEarned) || 0) / Number(res.pointsPossible)));

  // Time on question (only when the submissions record it).
  const timesById = new Map();
  let timedResponses = 0; let allResponses = 0;
  for (const u of used) for (const [id, res] of u.byId) { allResponses++; const t = timeOf(res); if (t !== null) { timedResponses++; (timesById.get(id) || timesById.set(id, []).get(id)).push(t); } }
  const timeAvailable = allResponses > 0 && timedResponses >= allResponses / 2;
  const medians = timeAvailable ? questions.map((q) => median(timesById.get(String(q.id)) || [])).filter((m) => m !== null) : [];
  const testMedian = median(medians);

  const out = [];
  questions.forEach((q, index) => {
    const id = String(q.id);
    const people = used.filter((u) => u.byId.has(id));
    const qn = people.length;
    const base = { id, number: index + 1, type: q.type, text: displayQuestionText(q), points: Number(q.points) || 0, n: qn };
    if (!qn) { out.push({ ...base, p: null, discrimination: null, upperLower: null, distractors: null, commonWrong: null, flags: [] }); return; }
    const item = people.map((u) => frac(u.byId.get(id)));
    const rest = people.map((u) => u.total - (Number(u.byId.get(id).pointsEarned) || 0));
    const p = mean(item);
    const disc = pearson(item, rest);
    const topP = people.filter((u) => top.has(u)); const botP = people.filter((u) => bottom.has(u));
    const topMean = topP.length ? mean(topP.map((u) => frac(u.byId.get(id)))) : null;
    const botMean = botP.length ? mean(botP.map((u) => frac(u.byId.get(id)))) : null;
    const upperLower = k && topMean !== null && botMean !== null ? { index: round(topMean - botMean), upper: round(topMean), lower: round(botMean), groupSize: k } : null;

    // Distractors for choice questions.
    let distractors = null;
    let modalTopIsWrong = false;
    const model = choiceModel(q);
    if (model && model.options.length) {
      const stat = new Map(model.options.map((o) => [o.key, { ...o, count: 0, top: 0, bottom: 0, flags: [] }]));
      let none = 0; let noneTop = 0; let noneBottom = 0;
      for (const u of people) {
        const res = u.byId.get(id);
        const picked = res.answered === false ? [] : model.picks(res.givenAnswer);
        if (!picked.length) { none++; if (top.has(u)) noneTop++; if (bottom.has(u)) noneBottom++; continue; }
        for (const key of new Set(picked)) {
          const s = stat.get(key);
          if (!s) continue;
          s.count++; if (top.has(u)) s.top++; if (bottom.has(u)) s.bottom++;
        }
      }
      distractors = [...stat.values()].map((s) => {
        const flags = [];
        if (!s.correct && enough) {
          if (s.count === 0) flags.push('Nobody picks this');
          if (k && s.top >= 2 && s.top / k > s.bottom / k) flags.push('Strong students pick this');
        }
        return { key: s.key, label: s.label, correct: s.correct, count: s.count, pct: round(s.count / qn), top: s.top, bottom: s.bottom, flags };
      });
      if (none) distractors.push({ key: '', label: 'No answer', correct: false, count: none, pct: round(none / qn), top: noneTop, bottom: noneBottom, flags: [] });
      const best = [...distractors].filter((d) => d.key !== '').sort((a, b) => b.top - a.top)[0];
      modalTopIsWrong = !!best && best.top >= 2 && !best.correct;
    }

    // Common wrong answers for typed questions.
    let commonWrong = null;
    if (!model && !isManualQuestion(q)) {
      const groups = new Map();
      const topGroups = new Map();
      for (const u of people) {
        const res = u.byId.get(id);
        if (res.answered === false) continue;
        const key = normalizeWrongAnswer(q, res.givenAnswerText);
        if (!key) continue;
        const f = frac(res);
        const g = groups.get(key) || groups.set(key, { answer: String(res.givenAnswerText).trim(), count: 0, wrong: 0 }).get(key);
        g.count++; if (f < 1) g.wrong++;
        if (top.has(u)) { const t = topGroups.get(key) || topGroups.set(key, { count: 0, sum: 0 }).get(key); t.count++; t.sum += f; }
      }
      commonWrong = [...groups.values()].filter((g) => g.wrong > 0).map((g) => ({ answer: g.answer, count: g.wrong }))
        .sort((a, b) => b.count - a.count || a.answer.localeCompare(b.answer)).slice(0, 5);
      const bestTop = [...topGroups.values()].sort((a, b) => b.count - a.count)[0];
      modalTopIsWrong = !!bestTop && bestTop.count >= 2 && bestTop.sum / bestTop.count < 0.5;
    }

    // Flags.
    const flags = [];
    if (enough) {
      if (p >= THRESHOLDS.tooEasy) flags.push('too-easy');
      if (p <= THRESHOLDS.tooHard) flags.push('too-hard');
      if ((topMean !== null && botMean !== null && topMean < botMean) || modalTopIsWrong) flags.push('keyed-wrong');
      if (disc !== null && disc < THRESHOLDS.lowDiscrimination) flags.push('low-discrimination');
      if (timeAvailable && testMedian) {
        const m = median(timesById.get(id) || []);
        if (m !== null && m >= THRESHOLDS.timeSink * testMedian) flags.push('time-sink');
      }
    }
    out.push({ ...base, p: round(p), discrimination: round(disc), upperLower, distractors, commonWrong, flags, medianSeconds: timeAvailable ? round(median(timesById.get(id) || []), 1) : null });
  });

  // Reliability over submissions that answered every analysed question.
  const scored = out.filter((x) => x.n > 0);
  const complete = used.filter((u) => scored.every((x) => u.byId.has(x.id)));
  const rel = enough && scored.length >= 2 && complete.length >= minN
    ? reliability(complete.map((u) => scored.map((x) => frac(u.byId.get(x.id)))))
    : { value: null, kind: 'KR-20' };
  return {
    code: test && test.code || '', n, enough, minN, groupSize: k,
    meanPct: n ? round((mean(used.map((u) => { const t = [...u.byId.values()]; const pos = t.reduce((s, x) => s + Number(x.pointsPossible), 0); return pos ? (u.total / pos) * 100 : 0; }))), 1) : null,
    reliability: { value: round(rel.value), kind: rel.kind, label: enough ? reliabilityLabel(rel.value) : `Needs at least ${minN} submissions` },
    timeAvailable, questions: out,
  };
}

/** Gate messages and one-line explanation of a flag, for the UI. */
export function flagLabel(id) { return FLAG_LABELS[id] || id; }

/** CSV: one row per question. */
export function toItemAnalysisCsv(analysis) {
  const head = ['Question', 'Id', 'Type', 'Text', 'Points', 'Responses', 'Difficulty (% correct)', 'Discrimination', 'Upper-lower index', 'Flags', 'Option counts (all / top / bottom)', 'Common wrong answers'];
  const lines = [head.map(csvField).join(',')];
  for (const q of analysis.questions || []) {
    const opts = (q.distractors || []).map((d) => `${d.label}${d.correct ? ' (key)' : ''}: ${d.count} / ${d.top} / ${d.bottom}`).join('; ');
    const wrong = (q.commonWrong || []).map((w) => `${w.answer} (${w.count})`).join('; ');
    lines.push([
      q.number, q.id, q.type, q.text, q.points, q.n,
      q.p === null ? '' : Math.round(q.p * 1000) / 10, q.discrimination === null ? '' : q.discrimination,
      q.upperLower ? q.upperLower.index : '', (q.flags || []).map(flagLabel).join('; '), opts, wrong,
    ].map(csvField).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Updates for the `applyRegrade` backend action that change ONE question for everyone:
 *   'credit': full points for every student (an unfair or wrongly keyed question)
 *   'drop':   the question no longer counts (points possible and earned become 0; the answer is kept, marked `dropped`)
 * Built from each submission's auto-graded responses (teacher points are re-applied by the backend).
 */
export function bulkQuestionUpdates(rows, questionId, mode) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const base = Array.isArray(r.auto_responses) && r.auto_responses.length ? r.auto_responses : r.responses;
    if (!Array.isArray(base)) continue;
    let hit = false;
    const responses = base.map((res) => {
      if (!res || String(res.questionId) !== String(questionId)) return res;
      hit = true;
      if (mode === 'drop') return { ...res, pointsEarned: 0, pointsPossible: 0, isCorrect: false, partial: false, needsGrading: false, dropped: true };
      return { ...res, pointsEarned: Number(res.pointsPossible) || 0, isCorrect: true, partial: false, needsGrading: false };
    });
    if (!hit) continue;
    const r2 = (x) => Math.round(x * 100) / 100;
    const achieved = r2(responses.reduce((s, x) => s + (Number(x && x.pointsEarned) || 0), 0));
    const total = r2(responses.reduce((s, x) => s + (Number(x && x.pointsPossible) || 0), 0));
    out.push({ submissionId: r.submission_id, responses, scoreAchieved: achieved, scoreTotal: total, percentage: total > 0 ? r2((achieved / total) * 100) : 0 });
  }
  return out;
}

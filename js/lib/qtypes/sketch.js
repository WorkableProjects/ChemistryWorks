// `sketch` type: the student draws the answer (structures, diagrams, graphs, hand-worked maths). Teacher graded.
// Answer: { v: 1, w, h, strokes: '<encoded>', texts: [{ x, y, s, c }], alt? }, see js/lib/sketch-strokes.js.
// Question: { background: 'blank'|'grid'|'axes'|'image', backgroundImage?: { url, alt }, axes?: { xLabel, yLabel, xMax, yMax },
//             tools?: ['pen', ...], rubric?: [{ text, points }], sampleNote? }.
// (The question's own `image` is the picture beside the prompt, so the drawing background picture is `backgroundImage`.)
import { registerType } from './registry.js';
import { str, isObj, isNum, nonEmptyStr, DASH } from './shared.js';
import { rubricText } from './open.js';
import { safeImageUrl } from '../sections.js';
import { answerHasContent, describeAnswer, TOOL_IDS } from '../sketch-strokes.js';

export const BACKGROUNDS = ['blank', 'grid', 'axes', 'image'];

export const def = {
  type: 'sketch',
  label: 'Drawing (teacher graded)',
  shortLabel: 'Drawing',
  group: 'Diagrams & graphs',
  manual: true,
  layout: 'wide',

  normalize(q) {
    q.background = BACKGROUNDS.includes(q.background) ? q.background : 'blank';
    if (isObj(q.backgroundImage) && str(q.backgroundImage.url).trim()) q.backgroundImage = { url: str(q.backgroundImage.url).trim(), alt: str(q.backgroundImage.alt) };
    else delete q.backgroundImage;
    const ax = isObj(q.axes) ? q.axes : {};
    q.axes = { xLabel: str(ax.xLabel, 'x'), yLabel: str(ax.yLabel, 'y'), xMax: Number.isFinite(Number(ax.xMax)) && Number(ax.xMax) > 0 ? Number(ax.xMax) : 10, yMax: Number.isFinite(Number(ax.yMax)) && Number(ax.yMax) > 0 ? Number(ax.yMax) : 10 };
    const tools = Array.isArray(q.tools) ? q.tools.map(String).filter((t) => TOOL_IDS.includes(t)) : [];
    q.tools = tools.length ? [...new Set(tools)] : [...TOOL_IDS];
    q.rubric = Array.isArray(q.rubric) ? q.rubric.map((r) => (isObj(r) ? { ...r, text: str(r.text), points: Number(r.points) } : { text: str(r), points: NaN })) : [];
    q.sampleNote = str(q.sampleNote);
  },

  validate(q, where, errors) {
    if (q.background !== undefined && !BACKGROUNDS.includes(q.background)) errors.push(`${where}: background must be blank, grid, axes or image.`);
    if (q.background === 'image') {
      const img = q.backgroundImage;
      if (!isObj(img) || !nonEmptyStr(img.url)) errors.push(`${where}: a drawing on a picture needs the picture's address.`);
      else {
        if (!safeImageUrl(img.url)) errors.push(`${where}: the background picture address must start with https:// or be a file in this site.`);
        if (!nonEmptyStr(img.alt)) errors.push(`${where}: the background picture needs a text description (alt text).`);
      }
    }
    if (q.axes !== undefined) {
      if (!isObj(q.axes)) errors.push(`${where}: axes must be { xLabel, yLabel, xMax, yMax }.`);
      else for (const k of ['xMax', 'yMax']) if (q.axes[k] !== undefined && (!isNum(q.axes[k]) || q.axes[k] <= 0)) errors.push(`${where}: axes ${k} must be a number greater than 0.`);
    }
    if (q.tools !== undefined) {
      if (!Array.isArray(q.tools) || !q.tools.length || q.tools.some((t) => !TOOL_IDS.includes(t))) errors.push(`${where}: tools must be a list of ${TOOL_IDS.join(', ')}.`);
    }
    const rubric = q.rubric === undefined ? [] : q.rubric;
    if (!Array.isArray(rubric)) { errors.push(`${where}: rubric must be a list of { text, points }.`); return; }
    rubric.forEach((r, i) => {
      if (!isObj(r) || !nonEmptyStr(r.text)) errors.push(`${where}: rubric item ${i + 1} needs text.`);
      else if (!isNum(r.points) || r.points <= 0) errors.push(`${where}: rubric item ${i + 1} points must be a number greater than 0.`);
    });
    if (rubric.length && rubric.every((r) => isObj(r) && isNum(r.points)) && isNum(q.points)) {
      const sum = Math.round(rubric.reduce((s, r) => s + r.points, 0) * 100) / 100;
      if (sum !== q.points) errors.push(`${where}: rubric points add up to ${sum} but the question is worth ${q.points}.`);
    }
  },

  blank: (base) => ({
    ...base, points: 4, text: 'Draw the particle diagram for a solid, a liquid and a gas of the same substance.', background: 'blank',
    axes: { xLabel: 'x', yLabel: 'y', xMax: 10, yMax: 10 }, tools: [...TOOL_IDS], sampleNote: '',
    rubric: [{ text: 'Solid particles are close together in a regular pattern', points: 2 }, { text: 'Liquid and gas spacing are drawn correctly', points: 2 }],
  }),

  isAnswered: (q, answer) => answerHasContent(answer),

  grade: () => ({ fraction: 0, full: false }),

  format: (q, answer) => describeAnswer(answer),

  keyText(q) {
    const parts = [q.sampleNote ? String(q.sampleNote) : '', q.rubric && q.rubric.length ? `Rubric:\n${rubricText(q.rubric)}` : ''].filter(Boolean);
    return parts.length ? parts.join('\n\n') : DASH;
  },

  correctAnswer: () => null,

  resultExtras: (q) => (Array.isArray(q.rubric) && q.rubric.length ? { rubric: q.rubric.map((r) => ({ text: r.text, points: r.points })) } : {}),
};

registerType(def);
export default def;

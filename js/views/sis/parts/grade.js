// sis-grade: letter chip plus percent, as an HTML string. All values arrive already computed and formatted by the engine
// (no math, no number formatting here). Styles: css/sis.css `/* grade */`. Plan: docs/old/v9-sis-ui-plan.md section 7.1.
import { escapeHtml as esc } from '../../../lib/html.js';

const SIZES = new Set(['sm', 'lg']);

/** "B+" -> "b-plus", "A-" -> "a-minus", "F" -> "f" (the .grade--* modifier from css/base.css). */
function letterClass(letter) {
  const m = /^([A-Fa-f])([+-−])?$/.exec(String(letter ?? '').trim());
  if (!m) return '';
  const sign = m[2] === '+' ? '-plus' : m[2] ? '-minus' : '';
  return `grade--${m[1].toLowerCase()}${sign}`;
}

/**
 * @param {{letter?: string, percentText?: string, ariaLabel?: string, size?: 'sm'|'lg'|'', empty?: boolean, emptyLabel?: string}} g
 *   letter "B+"; percentText "88.41%" (formatted by the engine); ariaLabel "B plus, 88.41 percent".
 *   No letter, or empty: shows a dash and "No grades yet".
 */
export function sisGrade({ letter = '', percentText = '', ariaLabel = '', size = '', empty = false, emptyLabel = 'No grades yet' } = {}) {
  const sz = SIZES.has(size) ? ` sis-grade--${size}` : '';
  if (empty || !letter) {
    return `<span class="sis-grade sis-grade--empty${sz}" role="group" aria-label="${esc(emptyLabel)}"><span class="sis-grade__dash" aria-hidden="true">—</span><span class="sis-grade__note">${esc(emptyLabel)}</span></span>`;
  }
  const label = ariaLabel || `${letter}, ${percentText}`;
  return `<span class="sis-grade${sz}" role="group" aria-label="${esc(label)}"><span class="grade ${letterClass(letter)} sis-grade__chip" data-grade="${esc(letter)}" aria-hidden="true"></span><span class="sis-grade__pct" aria-hidden="true">${esc(percentText)}</span></span>`;
}

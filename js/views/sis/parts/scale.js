// sis-scale: neutral 50 to 100 percent ruler with a marker, as an HTML string. The engine supplies positions (0 to 100 along
// the ruler, already clamped) and the ARIA sentence; this helper does no math. Styles: css/sis.css `/* scale */`.
// Plan: docs/old/v9-sis-ui-plan.md section 7.2.
import { escapeHtml as esc } from '../../../lib/html.js';

const SIZES = new Set(['sm', 'lg']);
// Ruler ticks at 60, 70, 80, 90, 100 are fixed positions along a 50 to 100 ruler; labels under 60/70/80/90 only.
const TICKS = [[20, '60'], [40, '70'], [60, '80'], [80, '90'], [100, '']];
const FLIP_AT = 84; // position of 92 %: the number moves left of the marker so it never clips
const pos = (v) => esc(String(v));

/**
 * @param {{position: number|string, percentText?: string, ariaLabel: string, size?: 'sm'|'lg'|'',
 *   whatIfPosition?: number|string|null, whatIfText?: string, belowNote?: string}} s
 *   position: 0..100 along the ruler (below 50 percent is 0). whatIfPosition adds the hollow marker and bridge.
 */
export function sisScale({ position, percentText = '', ariaLabel, size = '', whatIfPosition = null, whatIfText = '', belowNote = '' } = {}) {
  const sz = SIZES.has(size) ? ` sis-scale--${size}` : '';
  const hasWhatIf = whatIfPosition != null && whatIfPosition !== '';
  const flip = (p) => (Number(p) >= FLIP_AT ? ' sis-scale__marker--flip' : '');
  const ticks = TICKS.map(([p]) => `<span class="sis-scale__tick" style="--pos:${p}"></span>`).join('');
  const labels = TICKS.filter(([, t]) => t).map(([p, t]) => `<span class="sis-scale__label" style="--pos:${p}">${t}</span>`).join('');
  const bridge = hasWhatIf ? `<span class="sis-scale__bridge" style="--pos:${pos(position)};--pos2:${pos(whatIfPosition)}"></span>` : '';
  const now = `<span class="sis-scale__marker${flip(position)}" style="--pos:${pos(position)}"><span class="sis-scale__bar"></span><span class="sis-scale__cap"></span><span class="sis-scale__value">${esc(percentText)}</span></span>`;
  const what = hasWhatIf ? `<span class="sis-scale__marker sis-scale__marker--whatif${flip(whatIfPosition)}" style="--pos:${pos(whatIfPosition)}"><span class="sis-scale__bar"></span></span>` : '';
  const readout = hasWhatIf ? `<p class="sis-scale__readout">Now ${esc(percentText)} <span class="sis-scale__arrow" aria-hidden="true">→</span> What if ${esc(whatIfText)}</p>` : '';
  const note = belowNote ? `<p class="sis-scale__note">${esc(belowNote)}</p>` : '';
  return `<div class="sis-scale${sz}${hasWhatIf ? ' sis-scale--whatif' : ''}" role="img" aria-label="${esc(ariaLabel)}"><div class="sis-scale__track">${ticks}${bridge}${now}${what}</div><div class="sis-scale__labels" aria-hidden="true">${labels}</div>${readout}${note}</div>`;
}

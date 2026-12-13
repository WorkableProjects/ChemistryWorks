// Small shared pieces for the staff pages: a student's short name, avatar, and the grade + scale cell.
import { h, icon } from '../../../ui.js';
import { formatPercent, letterFor, scaleMarker } from '../../../lib/sis/grade.js';
import { percentDigits } from '../../../lib/sis/scale.js';
import { spokenLetter } from '../../../lib/sis/scale.js';
import { sisGrade } from './grade.js';
import { sisScale } from './scale.js';

/** "Jordan Patel" -> "Jordan P."; one-word names stay as they are. */
export function shortName(name) {
  const parts = String(name || '').replace(/\s*\([^)]*\)\s*$/, '').trim().split(/\s+/).filter(Boolean); // a trailing "(note)" is not part of the name
  if (parts.length < 2) return parts[0] || '';
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

const initialsOf = (name) => String(name || '?').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

/** Photo (Google picture) or initials. `size` 24 or 32; decorative, the name always sits beside it. */
export function avatar(student, size = 24) {
  const cls = ['sis-avatar', `sis-avatar--${size}`];
  if (student && student.picture) return h('img', { class: cls, src: student.picture, alt: '', width: size, height: size, referrerpolicy: 'no-referrer' });
  return h('span', { class: [...cls, 'sis-avatar--initials'], 'aria-hidden': 'true' }, initialsOf(student && student.name));
}

/** Letter chip + percent for an exact percent (null = nothing counted yet). Percent text always comes from the engine formatter. */
export function gradeNode(percent, size = 'sm') {
  if (percent == null) return h('span', { html: sisGrade({ empty: true, size, emptyLabel: 'No grades yet' }) });
  const letter = letterFor(percent);
  return h('span', { html: sisGrade({ letter, percentText: formatPercent(percent), ariaLabel: `${spokenLetter(letter)}, ${percentDigits(percent)} percent`, size }) });
}

/** The grade scale ruler for an exact percent, or nothing. */
export function scaleNode(percent, size = 'sm') {
  if (percent == null) return null;
  const m = scaleMarker(percent);
  return h('div', { html: sisScale({ position: m.position * 100, percentText: formatPercent(percent), ariaLabel: m.ariaLabel, size }) });
}

export const alertIcon = () => icon('alert', { size: 16 });

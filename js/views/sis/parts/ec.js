// Extra credit (EC): the words and the small pieces every ChemSIS page shows it with (staff profile, student profile, reports).
// The numbers come from js/lib/sis/ec.js (or the backend mirror); nothing here computes or rounds a number.
import { h } from '../../../ui.js';
import { EC, ratioText, ruleText, thresholdText, maxText } from './ec-copy.js';

export { EC, ratioText, ruleText, thresholdText, maxText };

/** Badge for a manual or excluded result, else null. */
export function ecBadge(res) {
  if (!res || !res.enabled) return null;
  if (res.excluded) return h('span', { class: 'cs-tag sis-ec__badge sis-ec__badge--excluded', title: EC.excludedLong, dataset: { testid: 'sis-ec-excluded' } }, EC.excluded);
  const tags = [];
  if (res.manual) tags.push(h('span', { class: 'cs-tag sis-ec__badge sis-ec__badge--manual', title: EC.manualLong, dataset: { testid: 'sis-ec-manual' } }, EC.manual));
  if (res.adjust) tags.push(h('span', { class: 'cs-tag sis-ec__badge', dataset: { testid: 'sis-ec-adjusted' } }, EC.adjusted));
  return tags.length ? h('span', { class: 'sis-ec__badges' }, ...tags) : null;
}

/** Headline: the EC value, "6 / 8", the badge, and the course + EC = final line. */
export function ecHeadline(res, { course = null, final = null } = {}) {
  const rows = [
    h('p', { class: 'sis-ec__value' }, h('span', { class: 'sis-ec__num cs-num', dataset: { testid: 'sis-ec-value' } }, res.display), ' ', ecBadge(res)),
    h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-qualifying' } }, EC.qualifyingLong(res.qualifying, res.required)),
  ];
  if (res.parts && !res.excluded) rows.push(h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-parts' } }, EC.partsLine(res)));
  if (!res.excluded && res.adjust) rows.push(h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-adjust-line' } }, EC.adjustLine(res.earnedDisplay, res.adjust, res.unroundedDisplay || res.display)));
  if (!res.excluded && res.unroundedDisplay && res.unroundedDisplay !== res.display) rows.push(h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-step-line' } }, EC.stepLine(res.unroundedDisplay, res.display, maxText(res.step))));
  if (res.excluded) rows.push(h('p', { class: 'cs-meta' }, EC.excludedLong));
  else if (!res.manual) rows.push(h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-needed' } }, EC.stillNeeded(res.stillNeeded)));
  if (course && final) rows.push(h('p', { class: 'sis-ec__final', dataset: { testid: 'sis-ec-final' } }, EC.finalLine(course.display, res.display, final.display, final.letter)));
  return h('div', { class: 'sis-ec__head' }, ...rows);
}

/** The extra credit assignments, with Completion %, Correct % and each one's Quality (under the completion minimum marked). */
export function ecItemsTable(res, { caption = EC.title } = {}) {
  if (!res.items || !res.items.length) return h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-none' } }, EC.none);
  const C = EC.cols;
  return h('div', { class: 'sis-profile__scroll', tabindex: '0', role: 'region', 'aria-label': caption },
    h('table', { class: 'cs-table sis-table sis-ec__table', dataset: { testid: 'sis-ec-items' } }, h('caption', { class: 'sr-only' }, caption),
      h('thead', {}, h('tr', {}, ...['assignment', 'completion', 'correct', 'counts'].map((k) => h('th', { scope: 'col', class: k === 'assignment' ? '' : 'cs-num' }, C[k])))),
      h('tbody', {}, ...res.items.map((i) => h('tr', { dataset: { testid: 'sis-ec-item', itemId: i.itemId, qualifies: String(!!i.qualifies) } },
        h('th', { scope: 'row' }, i.title),
        h('td', { class: 'cs-num' }, i.graded ? ratioText(i.completion) : EC.dash),
        h('td', { class: 'cs-num' }, i.graded ? ratioText(i.correct) : EC.dash),
        h('td', { class: 'cs-num' }, typeof i.q === 'number' ? h('strong', {}, ratioText(i.q), i.belowMin ? ` ${EC.belowMinMark}` : '') : i.qualifies ? EC.notGraded : EC.status[i.status] || EC.notGraded))))));
}


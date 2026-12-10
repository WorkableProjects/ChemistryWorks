// `imf` question type: intermolecular forces. Pure definition, no DOM.
//   { type: 'imf', mode: 'strongest' | 'rank', substances: [{ formula: 'CH3OH', name?: 'methanol', imf?: 'hbond', bp?: 65 }, ...] }
//   The key is decided by rules (see imfOf): ionic compound in water -> ion-dipole; H bonded to N, O or F -> hydrogen bonding;
//   polar molecule -> dipole-dipole; anything else -> London dispersion. Polarity and hydrogen bonding come from the substance
//   table in js/lib/chemdata-trends.js. A substance not in that table, or one the rules get wrong, gets its `imf` (and `bp`, in
//   degrees Celsius) from the editor.
//   strongest: name the strongest force in each substance. Answer: { imf: ['hbond', 'london'] } (one id per substance).
//     Score: share of substances right.
//   rank:      order the substances from lowest to highest boiling point and say why.
//     Answer: { order: ['1', '0', '2'], reason: 'type' } (ids are positions in `substances`). Score: order 0.7 + reason 0.3.
import { registerType } from './registry.js';
import { substanceInfo, isIonicFormula, normalizeFormulaKey } from '../chemdata-trends.js';
import { str, isObj, DASH } from './shared.js';

export const MODES = ['strongest', 'rank'];
export const IMFS = { london: 'London dispersion', dipole: 'Dipole–dipole', hbond: 'Hydrogen bonding', iondipole: 'Ion–dipole' };
export const IMF_IDS = Object.keys(IMFS);
export const imfLabel = (id) => IMFS[id] || DASH;
/** Strength order of the four forces for the same size of particle, weakest first. */
export const IMF_STRENGTH = ['london', 'dipole', 'hbond', 'iondipole'];

export const REASONS = {
  type: 'A stronger type of intermolecular force',
  size: 'More electrons, so stronger London forces',
  covalent: 'Stronger covalent bonds inside the molecules',
};
export const REASON_IDS = Object.keys(REASONS);
export const reasonLabel = (id) => REASONS[id] || DASH;
export const ORDER_WEIGHT = 0.7;
export const REASON_WEIGHT = 0.3;
export const MAX_SUBSTANCES = 8;

/** The strongest force of a substance, by the rules; '' when the substance is not in the table and has no override. */
export function imfOf(sub) {
  if (!isObj(sub)) return '';
  if (IMF_IDS.includes(sub.imf)) return sub.imf;
  if (isIonicFormula(sub.formula)) return 'iondipole';
  const info = substanceInfo(sub.formula);
  if (!info) return '';
  if (info.hbond) return 'hbond';
  if (info.polar) return 'dipole';
  return 'london';
}

/** Why the rules give that force, in one sentence. */
export function whyImf(sub) {
  const id = imfOf(sub);
  if (IMF_IDS.includes(sub.imf)) return `${imfLabel(id)} is the strongest force acting between these particles.`;
  if (id === 'iondipole') return 'In water, the ions are attracted to the polar water molecules: ion–dipole forces.';
  if (id === 'hbond') return 'Hydrogen is bonded to nitrogen, oxygen or fluorine, so the molecules form hydrogen bonds.';
  if (id === 'dipole') return 'The molecule is polar, so molecules attract through dipole–dipole forces.';
  if (id === 'london') return 'The molecule is nonpolar, so only London dispersion forces act between molecules.';
  return '';
}

/** Boiling point in °C: the override, else the table, else null. */
export function bpOf(sub) {
  if (!isObj(sub)) return null;
  if (sub.bp !== undefined && sub.bp !== null && sub.bp !== '' && Number.isFinite(Number(sub.bp))) return Number(sub.bp);
  const info = substanceInfo(sub.formula);
  return info ? info.bp : null;
}

/** "CH3OH (methanol)": the formula with its name, from the question or the table. */
export function substanceName(sub) {
  const info = substanceInfo(sub.formula);
  return str(sub.name).trim() || (info ? info.name : '');
}
export function substanceLabel(sub) {
  const name = substanceName(sub);
  return name ? `${sub.formula} (${name})` : str(sub.formula);
}

/** Ids ('0', '1', ...) of the substances from lowest to highest boiling point, or null when a value is missing or two tie. */
export function rankKey(q) {
  const subs = q.substances || [];
  const bps = subs.map(bpOf);
  if (subs.length < 2 || bps.some((v) => v === null) || new Set(bps).size !== bps.length) return null;
  return subs.map((s, i) => i).sort((a, b) => bps[a] - bps[b]).map(String);
}

/** The correct reason for a rank question: all substances share one force -> size, otherwise the type of force. */
export function reasonKey(q) {
  const kinds = (q.substances || []).map(imfOf);
  return new Set(kinds).size === 1 ? 'size' : 'type';
}

const hasH = (formula) => /H/.test(normalizeFormulaKey(formula).replace(/[A-Z][a-z]/g, ''));

export function feedbackFor(q, answer) {
  const a = isObj(answer) ? answer : {};
  const parts = [];
  if (q.mode === 'rank') {
    const key = rankKey(q);
    const order = Array.isArray(a.order) ? a.order : [];
    if (key && order.length && order.some((x, i) => x !== key[i])) {
      parts.push('A stronger attraction between molecules means a higher boiling point: more energy is needed to pull them apart.');
    }
    if (a.reason && a.reason !== reasonKey(q)) {
      if (a.reason === 'covalent') parts.push('Boiling does not break the bonds inside molecules. It overcomes the forces between them.');
      else if (a.reason === 'size') parts.push('These substances have different kinds of forces, so compare the types first: hydrogen bonding beats dipole–dipole, which beats London.');
      else parts.push('These substances have the same kind of force, so the larger one, with more electrons, has stronger London forces.');
    }
    return parts.join(' ');
  }
  const given = Array.isArray(a.imf) ? a.imf : [];
  (q.substances || []).forEach((s, i) => {
    const key = imfOf(s);
    if (!given[i] || given[i] === key) return;
    let why = whyImf(s);
    if (given[i] === 'hbond' && key !== 'hbond' && hasH(s.formula)) why = 'Hydrogen bonding needs hydrogen bonded directly to nitrogen, oxygen or fluorine. ' + why;
    else if (given[i] === 'london' && key !== 'london') why = 'London forces act in every substance, but here a stronger force is present. ' + why;
    parts.push(`${s.formula}: ${why}`);
  });
  return parts.join(' ');
}

export const def = {
  type: 'imf',
  label: 'Intermolecular forces',
  shortLabel: 'Intermolecular forces',
  group: 'Chemistry',
  manual: false,
  layout: 'wide',

  normalize(q) {
    q.mode = MODES.includes(q.mode) ? q.mode : 'strongest';
    const list = Array.isArray(q.substances) ? q.substances : [];
    q.substances = list.map((s) => {
      const src = isObj(s) ? s : { formula: s };
      const out = { formula: str(src.formula).trim() };
      if (str(src.name).trim()) out.name = str(src.name).trim();
      if (IMF_IDS.includes(src.imf)) out.imf = src.imf;
      if (src.bp !== undefined && src.bp !== null && src.bp !== '' && Number.isFinite(Number(src.bp))) out.bp = Number(src.bp);
      return out;
    });
  },

  validate(q, where, errors) {
    const subs = q.substances;
    if (subs.length < (q.mode === 'rank' ? 2 : 1)) { errors.push(`${where}: list at least ${q.mode === 'rank' ? 2 : 1} substance${q.mode === 'rank' ? 's' : ''}.`); return; }
    if (subs.length > MAX_SUBSTANCES) errors.push(`${where}: use at most ${MAX_SUBSTANCES} substances.`);
    subs.forEach((s, i) => {
      if (!s.formula) { errors.push(`${where}: substance ${i + 1} needs a formula.`); return; }
      if (!imfOf(s)) errors.push(`${where}: ${s.formula} is not in the substance table. Choose its strongest force in the editor.`);
      if (q.mode === 'rank' && bpOf(s) === null) errors.push(`${where}: ${s.formula} needs a boiling point in the editor.`);
    });
    if (q.mode === 'rank' && subs.every((s) => bpOf(s) !== null) && !rankKey(q)) errors.push(`${where}: two substances have the same boiling point, so their order is not clear.`);
  },

  blank(base) {
    return { ...base, text: 'What is the strongest intermolecular force in each substance?', mode: 'strongest', substances: [{ formula: 'CH4' }, { formula: 'HCl' }, { formula: 'CH3OH' }] };
  },

  isAnswered(q, a) {
    if (!isObj(a)) return false;
    if (q.mode === 'rank') return (Array.isArray(a.order) && a.order.length > 0) || !!a.reason;
    return Array.isArray(a.imf) && a.imf.some(Boolean);
  },

  grade(q, a) {
    const x = isObj(a) ? a : {};
    if (q.mode === 'rank') {
      const key = rankKey(q);
      if (!key) return { fraction: 0, full: false };
      const order = Array.isArray(x.order) ? x.order : [];
      const share = key.filter((id, i) => order[i] === id).length / key.length;
      const reasonOk = x.reason === reasonKey(q);
      const full = share === 1 && order.length === key.length && reasonOk;
      return { fraction: full ? 1 : Math.min(ORDER_WEIGHT * share + (reasonOk ? REASON_WEIGHT : 0), 0.99), full };
    }
    const subs = q.substances;
    if (!subs.length) return { fraction: 0, full: false };
    const given = Array.isArray(x.imf) ? x.imf : [];
    const right = subs.filter((s, i) => given[i] === imfOf(s)).length;
    return { fraction: right / subs.length, full: right === subs.length };
  },

  format(q, a) {
    const x = isObj(a) ? a : {};
    if (q.mode === 'rank') {
      const order = Array.isArray(x.order) && x.order.length ? x.order.map((id) => (q.substances[Number(id)] ? q.substances[Number(id)].formula : id)).join(' → ') : DASH;
      return `${order}; because: ${x.reason ? reasonLabel(x.reason).toLowerCase() : DASH}`;
    }
    const given = Array.isArray(x.imf) ? x.imf : [];
    return q.substances.map((s, i) => `${s.formula}: ${given[i] ? imfLabel(given[i]).toLowerCase() : DASH}`).join('; ');
  },

  keyText(q) {
    if (q.mode === 'rank') {
      const key = rankKey(q);
      return key ? `${key.map((id) => q.substances[Number(id)].formula).join(' → ')}; because: ${reasonLabel(reasonKey(q)).toLowerCase()}` : DASH;
    }
    return q.substances.map((s) => `${s.formula}: ${imfOf(s) ? imfLabel(imfOf(s)).toLowerCase() : DASH}`).join('; ');
  },

  correctAnswer(q) {
    if (q.mode === 'rank') return { order: rankKey(q) || [], reason: reasonKey(q) };
    return { imf: q.substances.map(imfOf) };
  },
};

registerType(def);
export default def;

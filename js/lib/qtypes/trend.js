// `trend` question type: periodic trends. Pure definition, no DOM.
//   { type: 'trend', mode: 'rank' | 'arrows', property: 'radius' | 'ionization' | 'electronegativity' | 'ionicRadius',
//     items: ['Na', 'Mg', 'Cl'], direction: 'increasing' | 'decreasing', reasons: true }
//   rank:   the student orders the items (smallest first when direction is "increasing") and, when `reasons` is on, picks why.
//           Answer: { order: ['Cl', 'Mg', 'Na'], reason: 'protons' }. The key is computed from js/lib/chemdata-trends.js and the
//           correct reason is decided by code: same period -> protons, same group -> shells, isoelectronic ions -> isoelectronic.
//           Score: order 0.7 (share of positions right) + reason 0.3; without reasons the order is the whole score.
//   arrows: the student says in which direction the property increases across a period and down a group.
//           Answer: { across: 'left' | 'right', down: 'up' | 'down' }. Each arrow is half the score.
import { registerType } from './registry.js';
import { PROPERTIES, PROPERTY_IDS, elementInfo, normalizeItem, parseIon, propertyValue } from '../chemdata-trends.js';
import { str, bool, isObj, DASH } from './shared.js';

export const MODES = ['rank', 'arrows'];
export const DIRECTIONS = ['increasing', 'decreasing'];
export const MAX_ITEMS = 8;
export const ORDER_WEIGHT = 0.7;
export const REASON_WEIGHT = 0.3;

export const REASONS = {
  protons: 'More protons pull the same shell closer',
  shells: 'More electron shells',
  shielding: 'More shielding by inner electrons',
  isoelectronic: 'Same number of electrons but more protons',
};
export const REASON_IDS = Object.keys(REASONS);
export const reasonLabel = (id) => REASONS[id] || DASH;

/** Which way each property increases: across a period (toward 'left' or 'right') and down a group ('up' or 'down'). */
export const ARROW_KEY = {
  radius: { across: 'left', down: 'down' },
  ionization: { across: 'right', down: 'up' },
  electronegativity: { across: 'right', down: 'up' },
};
export const ARROW_PROPERTIES = Object.keys(ARROW_KEY);

export const propertyLabel = (id) => (PROPERTIES[id] ? PROPERTIES[id].label : DASH);

/** The items as typed, cleaned up, e.g. "Na+, Mg2+" or ["Na", " Mg"]. */
export function parseItems(value) {
  const list = Array.isArray(value) ? value : str(value).split(/[,;\n]+/);
  return list.map((x) => normalizeItem(x)).filter(Boolean);
}

/** The values for each item of the question, in the order of q.items. */
export const valuesOf = (q) => (Array.isArray(q.items) ? q.items : []).map((item) => propertyValue(q.property, item));

/** The items in the correct order for the question's direction, or null when an item has no data or two items tie. */
export function rankKey(q) {
  const items = Array.isArray(q.items) ? q.items : [];
  const values = valuesOf(q);
  if (items.length < 2 || values.some((v) => v === null) || new Set(values).size !== values.length) return null;
  const sorted = items.map((item, i) => ({ item, value: values[i] })).sort((a, b) => a.value - b.value);
  if (q.direction === 'decreasing') sorted.reverse();
  return sorted.map((x) => x.item);
}

/**
 * How the items relate, which decides the reason: 'period' (same period), 'group' (same group, or ions of one charge in one
 * group), 'isoelectronic' (ions with the same number of electrons), or '' when no single reason fits.
 */
export function relation(q) {
  const items = Array.isArray(q.items) ? q.items : [];
  if (items.length < 2) return '';
  if (q.property === 'ionicRadius') {
    const ions = items.map(parseIon);
    if (ions.some((x) => !x)) return '';
    if (new Set(ions.map((x) => x.electrons)).size === 1 && new Set(ions.map((x) => x.z)).size === ions.length) return 'isoelectronic';
    const groups = ions.map((x) => elementInfo(x.symbol).group);
    if (new Set(ions.map((x) => x.charge)).size === 1 && new Set(groups).size === 1 && groups[0] !== null) return 'group';
    return '';
  }
  const els = items.map((s) => elementInfo(s));
  if (els.some((e) => !e) || new Set(items).size !== items.length) return '';
  if (new Set(els.map((e) => e.period)).size === 1) return 'period';
  if (new Set(els.map((e) => e.group)).size === 1 && els[0].group !== null) return 'group';
  return '';
}

const REASON_FOR = { period: 'protons', group: 'shells', isoelectronic: 'isoelectronic' };
/** The correct reason id for a rank question, decided by code from how the items relate; '' when none fits. */
export const reasonKey = (q) => REASON_FOR[relation(q)] || '';

/** One sentence that names the idea behind the right answer. */
export function explainTrend(q) {
  const rel = relation(q);
  const prop = q.property;
  if (prop === 'ionicRadius') {
    if (rel === 'isoelectronic') return 'With the same number of electrons, more protons pull them in harder, so the ion gets smaller as the nuclear charge grows.';
    if (rel === 'group') return 'Ionic radius increases down a group: each period adds an electron shell.';
    return '';
  }
  const text = {
    radius: {
      period: 'Radius decreases across a period: more protons pull the same shell closer.',
      group: 'Radius increases down a group: each period adds an electron shell.',
    },
    ionization: {
      period: 'Ionization energy increases across a period: more protons hold the outer electrons more tightly.',
      group: 'Ionization energy decreases down a group: the outer electron is in a bigger shell, farther out and shielded by the inner electrons.',
    },
    electronegativity: {
      period: 'Electronegativity increases across a period: more protons pull the bonding electrons harder.',
      group: 'Electronegativity decreases down a group: the bonding electrons are farther from the nucleus and shielded by more inner shells.',
    },
  };
  return (text[prop] && text[prop][rel]) || '';
}

/** Feedback for a wrong answer that names the misconception, or '' when the answer is right or there is nothing to add. */
export function feedbackFor(q, answer) {
  const a = isObj(answer) ? answer : {};
  if (q.mode === 'arrows') {
    const key = ARROW_KEY[q.property];
    if (!key) return '';
    const parts = [];
    if (a.across && a.across !== key.across) parts.push(explainTrend({ property: q.property, items: ['Na', 'Mg'] }));
    if (a.down && a.down !== key.down) parts.push(explainTrend({ property: q.property, items: ['Li', 'Na'] }));
    return parts.join(' ');
  }
  const key = rankKey(q);
  if (!key) return '';
  const parts = [];
  const order = Array.isArray(a.order) ? a.order : [];
  if (order.length && order.some((x, i) => x !== key[i])) parts.push(explainTrend(q));
  if (q.reasons !== false && a.reason && a.reason !== reasonKey(q)) {
    const rel = relation(q);
    if (a.reason === 'shells' && rel === 'period') parts.push('Electrons are added to the same shell across a period, not to a new one.');
    else if (a.reason === 'shielding' && rel === 'period') parts.push('Shielding stays about the same across a period, because the new electrons go into the same shell.');
    else if (a.reason === 'protons' && rel === 'group') parts.push('The number of protons grows down a group, but the extra shells matter more.');
    else if (a.reason === 'protons' && rel === 'isoelectronic') parts.push('The shell is the same here, so compare the protons: the same electrons feel a stronger pull.');
    else parts.push(`The reason here is: ${reasonLabel(reasonKey(q)).toLowerCase()}.`);
  }
  return parts.filter(Boolean).join(' ');
}

/** Share of positions the answer gets right, 0 to 1. */
export function orderShare(q, order) {
  const key = rankKey(q);
  if (!key || !Array.isArray(order)) return 0;
  const right = key.filter((item, i) => order[i] === item).length;
  return right / key.length;
}
const orderFull = (q, order) => { const key = rankKey(q); return !!key && Array.isArray(order) && order.length === key.length && key.every((x, i) => order[i] === x); };

const arrowText = { left: 'toward the left', right: 'toward the right', up: 'going up', down: 'going down' };
export const arrowLabel = (id) => arrowText[id] || DASH;

export const def = {
  type: 'trend',
  label: 'Periodic trend',
  shortLabel: 'Periodic trend',
  group: 'Chemistry',
  manual: false,
  layout: 'wide',

  normalize(q) {
    q.mode = MODES.includes(q.mode) ? q.mode : 'rank';
    q.property = PROPERTY_IDS.includes(q.property) ? q.property : 'radius';
    q.direction = DIRECTIONS.includes(q.direction) ? q.direction : 'increasing';
    q.reasons = bool(q.reasons, true);
    q.items = parseItems(q.items);
  },

  validate(q, where, errors) {
    if (q.mode === 'arrows') {
      if (!ARROW_PROPERTIES.includes(q.property)) errors.push(`${where}: the arrows version works for atomic radius, ionization energy and electronegativity.`);
      return;
    }
    if (q.items.length < 2) { errors.push(`${where}: list at least 2 items to rank.`); return; }
    if (q.items.length > MAX_ITEMS) errors.push(`${where}: rank at most ${MAX_ITEMS} items.`);
    if (new Set(q.items).size !== q.items.length) errors.push(`${where}: an item is listed twice.`);
    const missing = q.items.filter((x) => propertyValue(q.property, x) === null);
    if (missing.length) { errors.push(`${where}: no ${propertyLabel(q.property).toLowerCase()} value for ${missing.join(', ')}.`); return; }
    if (!rankKey(q)) errors.push(`${where}: two items have the same ${propertyLabel(q.property).toLowerCase()}, so their order is not clear. Choose other items.`);
    else if (q.reasons && !reasonKey(q)) errors.push(`${where}: for a reason, choose items from one period, from one group, or isoelectronic ions. Or turn reasons off.`);
  },

  blank(base) {
    return { ...base, text: 'Rank these elements from smallest to largest atomic radius, then say why.', mode: 'rank', property: 'radius', direction: 'increasing', reasons: true, items: ['Na', 'Mg', 'Cl'] };
  },

  isAnswered(q, a) {
    if (!isObj(a)) return false;
    if (q.mode === 'arrows') return !!(a.across || a.down);
    return (Array.isArray(a.order) && a.order.length > 0) || !!a.reason;
  },

  grade(q, a) {
    const x = isObj(a) ? a : {};
    if (q.mode === 'arrows') {
      const key = ARROW_KEY[q.property];
      if (!key) return { fraction: 0, full: false };
      const right = (x.across === key.across ? 1 : 0) + (x.down === key.down ? 1 : 0);
      return { fraction: right / 2, full: right === 2 };
    }
    const key = rankKey(q);
    if (!key) return { fraction: 0, full: false };
    const share = orderShare(q, x.order);
    if (q.reasons === false) return { fraction: share, full: orderFull(q, x.order) };
    const reasonOk = x.reason !== undefined && x.reason === reasonKey(q);
    const full = orderFull(q, x.order) && reasonOk;
    return { fraction: full ? 1 : Math.min(ORDER_WEIGHT * share + (reasonOk ? REASON_WEIGHT : 0), 0.99), full };
  },

  format(q, a) {
    const x = isObj(a) ? a : {};
    if (q.mode === 'arrows') return `Across a period: ${x.across ? `increases ${arrowLabel(x.across)}` : DASH}; down a group: ${x.down ? `increases ${arrowLabel(x.down)}` : DASH}`;
    const order = Array.isArray(x.order) && x.order.length ? x.order.join(' → ') : DASH;
    return q.reasons === false ? order : `${order}; because: ${x.reason ? reasonLabel(x.reason).toLowerCase() : DASH}`;
  },

  keyText(q) {
    if (q.mode === 'arrows') {
      const key = ARROW_KEY[q.property];
      return key ? `Across a period: increases ${arrowLabel(key.across)}; down a group: increases ${arrowLabel(key.down)}` : DASH;
    }
    const key = rankKey(q);
    if (!key) return DASH;
    const order = key.join(' → ');
    return q.reasons === false || !reasonKey(q) ? order : `${order}; because: ${reasonLabel(reasonKey(q)).toLowerCase()}`;
  },

  correctAnswer(q) {
    if (q.mode === 'arrows') return ARROW_KEY[q.property] ? { ...ARROW_KEY[q.property] } : {};
    const out = { order: rankKey(q) || [] };
    if (q.reasons !== false && reasonKey(q)) out.reason = reasonKey(q);
    return out;
  },
};

registerType(def);
export default def;

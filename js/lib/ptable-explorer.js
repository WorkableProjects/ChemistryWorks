// Periodic table explorer logic: trend scales for the heat map and element details. Pure functions, no DOM.
//   trendScale('electronegativity')      -> { id, label, unit, min, max, count }
//   trendFraction(prop, 'Fe')            -> 0..1 position on the scale, or null when there is no value
//   legendStops(prop, 5)                 -> [{ value, fraction }]   numbers printed on the legend
//   elementDetails('Fe')                 -> { configuration, shortConfiguration, shells, ions, examples, trends, ... }
import { ELEMENTS, formatMass } from './elements.js';
import { PROPERTIES, propertyValue } from './chemdata-trends.js';

/* ------------------------------------------------------------------ trends */

export const TREND_IDS = ['electronegativity', 'radius', 'ionization'];
export const TREND_INFO = {
  electronegativity: { short: 'EN', across: 'increases', down: 'decreases', note: 'Pauling scale. Noble gases He, Ne and Ar have no value.' },
  radius: { short: 'radius', across: 'decreases', down: 'increases', note: 'Calculated atomic radius.' },
  ionization: { short: 'IE', across: 'increases', down: 'decreases', note: 'First ionization energy.' },
};

/** Map of the elements that have a value for the property: symbol -> number. */
function valuesOf(property) {
  const out = new Map();
  for (const e of ELEMENTS) {
    const v = propertyValue(property, e.symbol);
    if (v !== null && v !== undefined && Number.isFinite(v)) out.set(e.symbol, v);
  }
  return out;
}

const scaleCache = new Map();
/** Label, unit and the smallest and largest value of a trend; null for an unknown property. */
export function trendScale(property) {
  if (!TREND_IDS.includes(property)) return null;
  if (!scaleCache.has(property)) {
    const vals = [...valuesOf(property).values()];
    const p = PROPERTIES[property];
    scaleCache.set(property, { id: property, label: p.label, unit: p.unit, min: Math.min(...vals), max: Math.max(...vals), count: vals.length, ...TREND_INFO[property] });
  }
  return scaleCache.get(property);
}

/** The value for an element, or null when the table has none. */
export function trendValue(property, symbol) {
  if (!TREND_IDS.includes(property)) return null;
  return propertyValue(property, symbol);
}

/** Position on the scale from 0 (lowest value) to 1 (highest), or null when the element has no value. */
export function trendFraction(property, symbol) {
  const s = trendScale(property);
  const v = trendValue(property, symbol);
  if (!s || v === null || v === undefined) return null;
  return s.max === s.min ? 0 : (v - s.min) / (s.max - s.min);
}

/** `steps` evenly spaced values from the smallest to the largest, for the legend. Values are rounded for display. */
export function legendStops(property, steps = 5) {
  const s = trendScale(property);
  if (!s) return [];
  const n = Math.max(2, steps);
  return Array.from({ length: n }, (_, i) => {
    const fraction = i / (n - 1);
    const raw = s.min + (s.max - s.min) * fraction;
    return { fraction, value: property === 'electronegativity' ? Math.round(raw * 100) / 100 : Math.round(raw) };
  });
}

/** "2.20", "53 pm", "1312 kJ/mol" for display; "No data" when missing. */
export function formatTrend(property, symbol) {
  const v = trendValue(property, symbol);
  if (v === null || v === undefined) return 'No data';
  const s = trendScale(property);
  const text = property === 'electronegativity' ? v.toFixed(2) : String(v);
  return s.unit ? `${text} ${s.unit}` : text;
}

/** Rows for the accessible table view: every element in order with its value. */
export function trendRows(property) {
  return ELEMENTS.map((e) => ({ number: e.number, symbol: e.symbol, name: e.name, value: trendValue(property, e.symbol), text: formatTrend(property, e.symbol) }));
}

/** Plain sentence that says which way the property changes. */
export function trendSentence(property) {
  const s = trendScale(property);
  if (!s) return '';
  return `${s.label} ${s.across} across a period (left to right) and ${s.down} down a group.`;
}

/* ------------------------------------------------------------------ electron configuration */

const CAP = { s: 2, p: 6, d: 10, f: 14 };
const MADELUNG = ['1s', '2s', '2p', '3s', '3p', '4s', '3d', '4p', '5s', '4d', '5p', '6s', '4f', '5d', '6p', '7s', '5f', '6d', '7p'];
// Ground states that differ from the Madelung filling order (changed orbitals only), for Z up to 103.
const EXCEPTIONS = {
  24: { '4s': 1, '3d': 5 }, 29: { '4s': 1, '3d': 10 },
  41: { '5s': 1, '4d': 4 }, 42: { '5s': 1, '4d': 5 }, 44: { '5s': 1, '4d': 7 }, 45: { '5s': 1, '4d': 8 }, 46: { '5s': 0, '4d': 10 }, 47: { '5s': 1, '4d': 10 },
  57: { '4f': 0, '5d': 1 }, 58: { '4f': 1, '5d': 1 }, 64: { '4f': 7, '5d': 1 },
  78: { '6s': 1, '5d': 9 }, 79: { '6s': 1, '5d': 10 },
  89: { '5f': 0, '6d': 1 }, 90: { '5f': 0, '6d': 2 }, 91: { '5f': 2, '6d': 1 }, 92: { '5f': 3, '6d': 1 }, 93: { '5f': 4, '6d': 1 }, 96: { '5f': 7, '6d': 1 },
  103: { '6d': 0, '7p': 1 },
};
const NOBLE = [[2, 'He'], [10, 'Ne'], [18, 'Ar'], [36, 'Kr'], [54, 'Xe'], [86, 'Rn']];
const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const sup = (n) => [...String(n)].map((c) => SUPERSCRIPT[Number(c)]).join('');

/** Ground-state configuration of atomic number z as [{ orbital: '3d', count: 5 }] in filling (Madelung) order; empty orbitals left out. */
export function configurationFor(z) {
  const filled = new Map();
  let left = z;
  for (const orb of MADELUNG) {
    if (left <= 0) break;
    const take = Math.min(CAP[orb[1]], left);
    filled.set(orb, take);
    left -= take;
  }
  const ex = EXCEPTIONS[z];
  if (ex) for (const [orb, count] of Object.entries(ex)) filled.set(orb, count);
  return MADELUNG.filter((o) => filled.get(o)).map((o) => ({ orbital: o, count: filled.get(o) }));
}

/** "1s2 2s2 2p6 3s1" (plain digits, the form the `econfig` question type reads). */
export const configText = (cfg) => cfg.map((c) => `${c.orbital}${c.count}`).join(' ');
/** "1s² 2s² 2p⁶ 3s¹" */
export const configPretty = (cfg) => cfg.map((c) => `${c.orbital}${sup(c.count)}`).join(' ');

/** Noble-gas shorthand as { core: 'Ne' | null, rest: [...] }, e.g. Fe -> { core: 'Ar', rest: [4s2, 3d6] }. */
export function shortConfiguration(z) {
  const full = configurationFor(z);
  let core = null;
  for (const [cz, sym] of NOBLE) if (cz < z) core = [cz, sym];
  if (!core) return { core: null, rest: full };
  const coreMap = new Map(configurationFor(core[0]).map((c) => [c.orbital, c.count]));
  const rest = full.map((c) => ({ orbital: c.orbital, count: c.count - (coreMap.get(c.orbital) || 0) })).filter((c) => c.count > 0);
  return { core: core[1], rest };
}
export const shortConfigPretty = (z) => {
  const s = shortConfiguration(z);
  return `${s.core ? `[${s.core}] ` : ''}${configPretty(s.rest)}`.trim();
};

/** Electrons per shell, innermost first: Fe -> [2, 8, 14, 2]. Used for the Bohr model. */
export function shellsOf(z) {
  const shells = [];
  for (const c of configurationFor(z)) {
    const n = Number(c.orbital[0]);
    shells[n - 1] = (shells[n - 1] || 0) + c.count;
  }
  return Array.from(shells, (v) => v || 0);
}

/** Electrons in the outermost shell. */
export const outerElectrons = (z) => { const s = shellsOf(z); return s[s.length - 1] || 0; };

/* ------------------------------------------------------------------ ions and compounds */

const TRANSITION_IONS = {
  Sc: [3], Ti: [4, 3], V: [5, 3, 2], Cr: [3, 2], Mn: [2, 4, 7], Fe: [2, 3], Co: [2, 3], Ni: [2], Cu: [1, 2], Zn: [2],
  Y: [3], Zr: [4], Ag: [1], Cd: [2], Sn: [2, 4], Sb: [3, 5], Pt: [2, 4], Au: [1, 3], Hg: [2, 1], Pb: [2, 4], Bi: [3], Tl: [1, 3], La: [3],
  Ce: [3, 4], U: [4, 6],
};

/** Common ion charges, most common first (e.g. Fe -> [2, 3], O -> [-2], Ne -> []). */
export function commonCharges(symbol) {
  const e = ELEMENTS.find((x) => x.symbol === symbol);
  if (!e) return [];
  if (symbol === 'H') return [1, -1];
  if (Object.hasOwn(TRANSITION_IONS, symbol)) return TRANSITION_IONS[symbol].slice();
  if (!e.group) return [3]; // lanthanides and actinides
  if (e.group === 1 || e.group === 2) return [e.group];
  if (e.group === 13) return ['B', 'Al', 'Ga', 'In'].includes(symbol) ? [3] : [];
  if (e.group === 15) return ['N', 'P', 'As'].includes(symbol) ? [-3] : [];
  if (e.group === 16) return ['O', 'S', 'Se', 'Te'].includes(symbol) ? [-2] : [];
  if (e.group === 17) return ['F', 'Cl', 'Br', 'I', 'At'].includes(symbol) ? [-1] : [];
  return [];
}

const CHARGE_SUP = { '+': '⁺', '-': '⁻' };
/** "Fe³⁺", "O²⁻", "Na⁺" */
export function ionText(symbol, charge) {
  const mag = Math.abs(charge);
  return `${symbol}${mag > 1 ? sup(mag) : ''}${CHARGE_SUP[charge > 0 ? '+' : '-']}`;
}
/** Ion text a person would type: "Fe3+", "O2-" (same as the periodic-trends question type). */
export const ionPlain = (symbol, charge) => `${symbol}${Math.abs(charge) > 1 ? Math.abs(charge) : ''}${charge > 0 ? '+' : '-'}`;

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Formula of the neutral ionic compound of a cation and an anion given as symbols and charges: (Al, 3, O, -2) -> "Al2O3". */
export function ionicFormula(cation, cCharge, anion, aCharge) {
  const a = Math.abs(aCharge);
  const g = gcd(cCharge, a);
  const nc = a / g;
  const na = cCharge / g;
  return `${cation}${nc > 1 ? nc : ''}${anion}${na > 1 ? na : ''}`;
}

const NAMED = {
  H: ['H2O', 'HCl', 'CH4'], He: [], Ne: [], Ar: [], Kr: ['KrF2'], Xe: ['XeF4'], Rn: [],
  C: ['CO2', 'CH4', 'C6H12O6'], N: ['NH3', 'N2O', 'NO2'], O: ['H2O', 'CO2', 'Fe2O3'], P: ['PCl3', 'P4O10', 'Ca3(PO4)2'],
  S: ['SO2', 'H2SO4', 'FeS'], Si: ['SiO2', 'SiC'], B: ['BF3', 'B2O3'], F: ['HF', 'NaF', 'CaF2'], Cl: ['NaCl', 'HCl', 'CaCl2'],
  Na: ['NaCl', 'NaOH', 'NaHCO3'], Ca: ['CaCO3', 'CaCl2', 'CaO'], Fe: ['Fe2O3', 'FeCl3', 'FeS'], Cu: ['CuSO4', 'CuO', 'Cu2O'],
  Mg: ['MgO', 'MgCl2', 'MgSO4'], Al: ['Al2O3', 'AlCl3'], K: ['KCl', 'KOH', 'KNO3'], Zn: ['ZnO', 'ZnCl2'], Ag: ['AgCl', 'AgNO3'],
  Au: ['AuCl3'], Pb: ['PbO', 'PbI2'], Hg: ['HgO', 'HgCl2'], Li: ['LiCl', 'Li2O'], Ba: ['BaSO4', 'BaCl2'], I: ['KI', 'HI', 'AgI'],
  Br: ['NaBr', 'HBr', 'AgBr'], Sn: ['SnCl2', 'SnO2'], Ni: ['NiCl2', 'NiO'], Mn: ['MnO2', 'MnCl2'], Cr: ['Cr2O3', 'CrCl3'], Ti: ['TiO2'],
};

/** Example compounds: a short curated list for common elements, otherwise ionic formulas built from the common ions. */
export function exampleCompounds(symbol) {
  if (Object.hasOwn(NAMED, symbol)) return NAMED[symbol].slice();
  const out = [];
  for (const c of commonCharges(symbol).slice(0, 3)) {
    if (c > 0) out.push(ionicFormula(symbol, c, 'Cl', -1));
    else out.push(ionicFormula('Na', 1, symbol, c));
  }
  return [...new Set(out)];
}

/* ------------------------------------------------------------------ details */

const BY_SYMBOL = new Map(ELEMENTS.map((e) => [e.symbol, e]));
export const elementBySymbol = (symbol) => BY_SYMBOL.get(symbol) || null;
/** Element for a symbol, name or atomic number typed any way ("fe", "Iron", 26), or null. */
export function findElement(text) {
  const t = String(text ?? '').trim().toLowerCase();
  if (!t) return null;
  return ELEMENTS.find((e) => e.symbol.toLowerCase() === t || e.name.toLowerCase() === t || String(e.number) === t) || null;
}

/** Everything the details panel shows for an element, or null for an unknown symbol. */
export function elementDetails(symbol) {
  const e = BY_SYMBOL.get(symbol);
  if (!e) return null;
  const configuration = configurationFor(e.number);
  const charges = commonCharges(symbol);
  return {
    number: e.number, symbol: e.symbol, name: e.name, mass: formatMass(e.mass), group: e.group, period: e.period,
    configuration, configText: configText(configuration), configPretty: configPretty(configuration),
    shortConfiguration: shortConfigPretty(e.number),
    shells: shellsOf(e.number), outer: outerElectrons(e.number),
    ions: charges.map((c) => ({ charge: c, text: ionText(symbol, c), plain: ionPlain(symbol, c) })),
    examples: exampleCompounds(symbol),
    trends: Object.fromEntries(TREND_IDS.map((p) => [p, { value: trendValue(p, symbol), text: formatTrend(p, symbol) }])),
  };
}

/** One-sentence text alternative for the Bohr model: "Iron: 26 electrons in 4 shells: 2, 8, 14, 2." */
export function bohrDescription(symbol) {
  const e = BY_SYMBOL.get(symbol);
  if (!e) return '';
  const shells = shellsOf(e.number);
  return `${e.name}: ${e.number} ${e.number === 1 ? 'electron' : 'electrons'} in ${shells.length} ${shells.length === 1 ? 'shell' : 'shells'}: ${shells.join(', ')}.`;
}

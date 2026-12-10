// Reference data for the periodic-trends, bond-polarity and intermolecular-force question types. Pure data and lookups, no DOM.
//
// Sources (values rounded as printed in the standard tables; every value within one property is distinct for the
// elements and ions listed, so a ranking question never has a tie between two of them):
//   Electronegativity     Pauling scale, as in the CRC Handbook of Chemistry and Physics, "Electronegativity" table.
//   Atomic radius         Calculated (orbital) radii of Clementi, Raimondi and Reinhardt, J. Chem. Phys. 47, 1300 (1967), in pm.
//                         They fall steadily across each period and rise down each group. Pb is not in that set, so its value
//                         is the empirical radius of Slater (1964).
//   First ionization      CRC Handbook of Chemistry and Physics, "Ionization energies of atoms and atomic ions", kJ/mol.
//   Ionic radius          Shannon, Acta Cryst. A32, 751 (1976), effective ionic radii for six-coordinate ions, in pm.
//   Boiling point         CRC Handbook, "Physical constants of organic compounds" and "Physical constants of inorganic
//                         compounds", in degrees Celsius at 1 atm.
import { ELEMENTS } from './elements.js';
import { parseFormulaCounts } from './chemfuncs.js';

const table = (rows) => Object.fromEntries(rows.split('|').map((r) => r.trim().split(' ')).map(([k, v]) => [k, Number(v)]));

/** Pauling electronegativity. Noble gases He, Ne and Ar have no value. */
export const ELECTRONEGATIVITY = table(`H 2.20|Li 0.98|Be 1.57|B 2.04|C 2.55|N 3.04|O 3.44|F 3.98|Na 0.93|Mg 1.31|Al 1.61|Si 1.90|P 2.19|S 2.58|Cl 3.16|
K 0.82|Ca 1.00|Sc 1.36|Ti 1.54|V 1.63|Cr 1.66|Mn 1.55|Fe 1.83|Co 1.88|Ni 1.91|Cu 1.90|Zn 1.65|Ga 1.81|Ge 2.01|As 2.18|Se 2.55|Br 2.96|Kr 3.00|
Rb 0.82|Sr 0.95|Ag 1.93|Cd 1.69|In 1.78|Sn 1.96|Sb 2.05|Te 2.10|I 2.66|Xe 2.60|Cs 0.79|Ba 0.89|Pb 2.33`);

/** Atomic radius in pm. */
export const ATOMIC_RADIUS = table(`H 53|He 31|Li 167|Be 112|B 87|C 67|N 56|O 48|F 42|Ne 38|Na 190|Mg 145|Al 118|Si 111|P 98|S 88|Cl 79|Ar 71|
K 243|Ca 194|Sc 184|Ti 176|V 171|Cr 166|Mn 161|Fe 156|Co 152|Ni 149|Cu 145|Zn 142|Ga 136|Ge 125|As 114|Se 103|Br 94|Kr 88|
Rb 265|Sr 219|Ag 165|Cd 161|In 156|Sn 145|Sb 133|Te 123|I 115|Xe 108|Cs 298|Ba 253|Pb 180`);

/** First ionization energy in kJ/mol. */
export const IONIZATION_ENERGY = table(`H 1312|He 2372|Li 520|Be 900|B 801|C 1086|N 1402|O 1314|F 1681|Ne 2081|Na 496|Mg 738|Al 578|Si 786|P 1012|S 1000|Cl 1251|Ar 1521|
K 419|Ca 590|Sc 633|Ti 659|V 651|Cr 653|Mn 717|Fe 763|Co 760|Ni 737|Cu 745|Zn 906|Ga 579|Ge 762|As 947|Se 941|Br 1140|Kr 1351|
Rb 403|Sr 550|Ag 731|Cd 868|In 558|Sn 709|Sb 834|Te 869|I 1008|Xe 1170|Cs 376|Ba 503|Pb 716`);

/** Ionic radius in pm for common ions, keyed by the ion as written: "Na+", "Mg2+", "O2-". */
export const IONIC_RADIUS = table(`Li+ 76|Na+ 102|K+ 138|Rb+ 152|Cs+ 167|Ag+ 115|Be2+ 45|Mg2+ 72|Ca2+ 100|Sr2+ 118|Ba2+ 135|Zn2+ 74|Cu2+ 73|Pb2+ 119|
Al3+ 54|Ga3+ 62|Fe3+ 65|N3- 146|P3- 212|O2- 140|S2- 184|Se2- 198|F- 133|Cl- 181|Br- 196|I- 220`);

export const PROPERTIES = {
  radius: { label: 'Atomic radius', unit: 'pm', data: ATOMIC_RADIUS },
  ionization: { label: 'First ionization energy', unit: 'kJ/mol', data: IONIZATION_ENERGY },
  electronegativity: { label: 'Electronegativity', unit: '', data: ELECTRONEGATIVITY },
  ionicRadius: { label: 'Ionic radius', unit: 'pm', data: IONIC_RADIUS },
};
export const PROPERTY_IDS = Object.keys(PROPERTIES);

const BY_SYMBOL = new Map(ELEMENTS.map((e) => [e.symbol, e]));
export const elementInfo = (symbol) => BY_SYMBOL.get(symbol) || null;
/** Pauling electronegativity of an element symbol, or null when the table has none. */
export const electronegativity = (symbol) => (Object.hasOwn(ELECTRONEGATIVITY, symbol) ? ELECTRONEGATIVITY[symbol] : null);

const SUPER = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-', '−': '-', '–': '-' };
/** An ion typed any way ("Na⁺", "O²⁻", "O2−", "Mg^2+") as the table key ("Na+", "O2-"); other text is only trimmed. */
export function normalizeItem(text) {
  const s = String(text ?? '').trim().replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻−–]/g, (c) => SUPER[c]).replace(/\^/g, '').replace(/\s+/g, '');
  return s;
}

/** { symbol, charge, electrons, z } for an ion such as "Mg2+", or null. */
export function parseIon(text) {
  const m = /^([A-Z][a-z]?)(\d?)([+-])$/.exec(normalizeItem(text));
  const el = m && BY_SYMBOL.get(m[1]);
  if (!el) return null;
  const charge = (m[3] === '+' ? 1 : -1) * (m[2] ? Number(m[2]) : 1);
  return { symbol: m[1], charge, z: el.number, electrons: el.number - charge };
}

/** The value of `property` for an item (an element symbol, or an ion for ionicRadius), or null when there is no data. */
export function propertyValue(property, item) {
  const p = PROPERTIES[property];
  if (!p) return null;
  const key = normalizeItem(item);
  return Object.hasOwn(p.data, key) ? p.data[key] : null;
}

/** Items of the question as { item, value } sorted by value, smallest first. */
export function sortedByProperty(property, items) {
  return items.map((item) => ({ item, value: propertyValue(property, item) })).sort((a, b) => a.value - b.value);
}

/* ------------------------------------------------------------------ boiling points and intermolecular forces */

// formula | name | boiling point (°C) | polar (permanent dipole) | hydrogen bonding (H on N, O or F)
const SUBSTANCE_ROWS = `He|helium|-269|0|0
Ne|neon|-246|0|0
Ar|argon|-186|0|0
Kr|krypton|-153|0|0
Xe|xenon|-108|0|0
H2|hydrogen|-253|0|0
N2|nitrogen|-196|0|0
O2|oxygen|-183|0|0
F2|fluorine|-188|0|0
Cl2|chlorine|-34|0|0
Br2|bromine|59|0|0
I2|iodine|184|0|0
CH4|methane|-162|0|0
C2H6|ethane|-89|0|0
C3H8|propane|-42|0|0
C4H10|butane|-1|0|0
C5H12|pentane|36|0|0
C6H14|hexane|69|0|0
C8H18|octane|126|0|0
CO2|carbon dioxide|-78|0|0
CCl4|carbon tetrachloride|77|0|0
CO|carbon monoxide|-192|1|0
HF|hydrogen fluoride|20|1|1
HCl|hydrogen chloride|-85|1|0
HBr|hydrogen bromide|-67|1|0
HI|hydrogen iodide|-35|1|0
H2O|water|100|1|1
H2O2|hydrogen peroxide|150|1|1
NH3|ammonia|-33|1|1
H2S|hydrogen sulfide|-60|1|0
PH3|phosphine|-88|1|0
SO2|sulfur dioxide|-10|1|0
CH3Cl|chloromethane|-24|1|0
CH2Cl2|dichloromethane|40|1|0
CHCl3|chloroform|61|1|0
CH3OH|methanol|65|1|1
C2H5OH|ethanol|78|1|1
CH3COOH|acetic acid|118|1|1
C3H6O|acetone|56|1|0
CH3OCH3|dimethyl ether|-24|1|0
BF3|boron trifluoride|-100|0|0
PCl3|phosphorus trichloride|76|1|0
ICl|iodine monochloride|97|1|0`;

/** Known substances by formula: { formula, name, bp (°C), polar, hbond }. */
export const SUBSTANCES = Object.fromEntries(SUBSTANCE_ROWS.split('\n').map((row) => {
  const [formula, name, bp, polar, hbond] = row.split('|');
  return [formula, { formula, name, bp: Number(bp), polar: polar === '1', hbond: hbond === '1' }];
}));

/** Formula as the table key: subscript digits and spaces removed ("H₂O" -> "H2O"). */
export function normalizeFormulaKey(text) {
  return String(text ?? '').trim().replace(/\s+/g, '').replace(/[₀-₉]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x2080 + 48));
}
export const substanceInfo = (formula) => SUBSTANCES[normalizeFormulaKey(formula)] || null;

const METAL_GROUPS = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
const OTHER_METALS = new Set(['Al', 'Ga', 'In', 'Sn', 'Tl', 'Pb', 'Bi']);
/** True for a metal element symbol (groups 1 and 2 except H, the d block, and the metals of groups 13 to 15). */
export function isMetal(symbol) {
  const el = BY_SYMBOL.get(symbol);
  if (!el || symbol === 'H') return false;
  return el.group === null || METAL_GROUPS.has(el.group) || OTHER_METALS.has(symbol);
}

/** True when the formula has a metal and a nonmetal (NaCl, CaCl2, Mg(OH)2), or starts with ammonium: it is an ionic compound. */
export function isIonicFormula(formula) {
  const key = normalizeFormulaKey(formula);
  if (/^\(?NH4\)?\d*[A-Z(]/.test(key)) return true;
  const counts = parseFormulaCounts(key);
  if (!counts) return false;
  const symbols = Object.keys(counts);
  return symbols.some(isMetal) && symbols.some((s) => !isMetal(s));
}

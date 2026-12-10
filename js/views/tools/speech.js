// Read-aloud text preparation. Pure: speakableText(text) turns question text into something a speech
// engine says sensibly ("H2O" -> "H two O"); questionSpeech(q) builds the full utterance for a question.

import { ELEMENTS } from '../../lib/elements.js';

const SYMBOLS = new Set(ELEMENTS.map((e) => e.symbol));
const DIGIT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const SUB = { '₀': 0, '₁': 1, '₂': 2, '₃': 3, '₄': 4, '₅': 5, '₆': 6, '₇': 7, '₈': 8, '₉': 9 };
const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-' };

function sayNumber(n) {
  return n.split('').map((d) => DIGIT_WORDS[Number(d)]).join(' ').replace(/^one zero$/, 'ten');
}

function sayCharge(s) {
  const m = /^(\d*)([+-])$/.exec(s.trim());
  if (!m) return s;
  const word = m[2] === '+' ? 'plus' : 'minus';
  return m[1] && m[1] !== '1' ? `${sayNumber(m[1])} ${word}` : word;
}

const STATES = { aq: 'aqueous', s: 'solid', l: 'liquid', g: 'gas' };

// A formula word: optional coefficient, element symbols with subscripts, bracketed groups, optional charge and state:
// "2H2O", "Mg(OH)2", "Ca2+", "NH4+", "NaCl(aq)".
const FORMULA = /(?<![A-Za-z0-9])(\d*)((?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*)+)(\d*[+-]|[+-])?(?:\s?\((aq|s|l|g)\))?(?![A-Za-z0-9])/g;

function sayBody(body, chargeDigits) {
  const parts = [];
  const re = /([A-Z][a-z]?)(\d*)|\)(\d*)/g;
  let m;
  while ((m = re.exec(body))) {
    if (m[1] !== undefined) {
      if (!SYMBOLS.has(m[1])) return null;
      parts.push(m[1].toUpperCase().split('').join(' '));
      if (m[2]) parts.push(sayNumber(m[2]));
    } else if (m[3]) parts.push(sayNumber(m[3]));
  }
  void chargeDigits;
  return parts.join(' ');
}

function sayFormulaMatch(all, coef, body, charge, state) {
  let ch = charge || '';
  let b = body;
  // "Ca2+": a lone element followed by digits and a sign is an ion charge, not a subscript.
  const lone = /^([A-Z][a-z]?)(\d+)$/.exec(b);
  if (ch && lone && /^[+-]$/.test(ch)) { b = lone[1]; ch = lone[2] + ch; }
  const caps = (b.match(/[A-Z]/g) || []).length;
  if (caps < 2 && !/\d/.test(b) && !ch && !coef) return all; // plain words and single letters: "He", "In", "A"
  const spoken = sayBody(b);
  if (spoken === null) return all;
  return ` ${[coef ? sayNumber(coef) : '', spoken, ch ? sayCharge(ch) : '', state ? STATES[state] : ''].filter(Boolean).join(' ')} `;
}

function formulasIn(text) {
  return text.replace(FORMULA, sayFormulaMatch);
}

function carets(t) {
  return t.replace(/\^\{?\s*(-?[\d.]*[+-]?)\s*\}?/g, (m, p) => {
    if (/^\d*[+-]$/.test(p)) return ` ${sayCharge(p)} `;
    return ` to the ${p.replace(/^-/, 'minus ')} `;
  });
}

function mathToSpeech(src) {
  let t = String(src);
  t = t.replace(/\\ce\{([^}]*)\}/g, (_, inner) => ` ${inner} `);
  t = t.replace(/\\(?:rightarrow|longrightarrow|to)\b|->|→/g, ' yields ');
  t = t.replace(/\\(?:rightleftharpoons|leftrightarrow)\b|<=>|⇌/g, ' is in equilibrium with ');
  t = t.replace(/\\times|\\cdot/g, ' times ').replace(/\\div/g, ' divided by ').replace(/\\pm/g, ' plus or minus ');
  t = t.replace(/\\Delta\b|Δ/g, ' delta ').replace(/\\degree|°/g, ' degrees ');
  t = t.replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, ' $1 over $2 ');
  t = t.replace(/\\sqrt\{([^}]*)\}/g, ' square root of $1 ');
  t = carets(t);
  t = t.replace(/_\{?([A-Za-z0-9]+)\}?/g, ' $1');
  t = t.replace(/\\[a-zA-Z]+/g, ' ').replace(/[{}]/g, '');
  return t;
}

export function speakableText(input) {
  let t = String(input ?? '');
  // $...$ and $$...$$ math: drop delimiters, speak the content.
  t = t.replace(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g, (_, a, b) => ` ${mathToSpeech(a ?? b)} `);
  t = t.replace(/<=>|⇌|⇄/g, ' is in equilibrium with ').replace(/-->|->|→|⟶/g, ' yields ');
  t = t.replace(/<[^>]+>/g, ' ').replace(/\*\*|__|`/g, '');
  t = t.replace(/[₀-₉]/g, (c) => ` ${DIGIT_WORDS[SUB[c]]} `);
  t = t.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)/g, (m) => {
    const s = m.split('').map((c) => SUP[c]).join('');
    return /^\d*[+-]$/.test(s) ? ` ${sayCharge(s)} ` : ` to the ${sayNumber(s.replace('-', ''))} `;
  });
  t = carets(t);
  t = t.replace(/(\w)\/(\w)/g, '$1 per $2');
  t = t.replace(/·|\u2022/g, ' dot ').replace(/×/g, ' times ').replace(/Δ/g, ' delta ').replace(/°/g, ' degrees ');
  t = formulasIn(t);
  t = t.replace(/\s=\s/g, ' equals ');
  return t.replace(/\s+([,.;:?!])/g, '$1').replace(/\s+/g, ' ').trim();
}

/** Everything a student needs to hear for one question: the prompt, then lettered choices where there are any. */
export function questionSpeech(q) {
  if (!q) return '';
  const parts = [speakableText(q.text || '')];
  const letter = (i) => String.fromCharCode(65 + i);
  const list = Array.isArray(q.options) ? q.options : (q.type === 'ordering' && Array.isArray(q.items) ? q.items : null);
  if (list && list.length) {
    list.forEach((o, i) => { if (o && String(o.text || '').trim()) parts.push(`Option ${letter(i)}. ${speakableText(o.text)}.`); });
  } else if (q.type === 'truefalse') parts.push('True or false.');
  return parts.filter(Boolean).join(' ');
}

// Fuzzy matching and ranking for the command palettes. Pure, no DOM.
//
//   fuzzyScore(query, text)           -> number >= 0 (0 = no match). Every word of the query must match.
//   rankItems(items, query, options)  -> items that match, best first (ties keep the input order)
//
// A word matches as a substring (best: whole text, start of text, start of a word) or, failing that, as letters in order
// ("gdbk" finds "Gradebook"). Substrings always outrank scattered letters.

const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const isBoundary = (text, i) => i === 0 || /[^a-z0-9]/.test(text[i - 1]);

/** Score one word against text; 0 when it does not match. */
function wordScore(word, text) {
  const at = text.indexOf(word);
  if (at >= 0) {
    let s = 100;
    if (text === word) s += 100;
    else if (at === 0) s += 50;
    else if (isBoundary(text, at)) s += 30;
    return s - Math.min(20, Math.floor(text.length / 8)); // shorter text is a closer match
  }
  if (word.length < 2) return 0;
  // Letters in order: reward runs and word starts, charge for gaps.
  let ti = 0;
  let s = 10;
  let run = 0;
  let last = -2;
  for (const ch of word) {
    const found = text.indexOf(ch, ti);
    if (found < 0) return 0;
    run = found === last + 1 ? run + 1 : 0;
    s += 2 + run * 3 + (isBoundary(text, found) ? 6 : 0) - Math.min(3, found - ti);
    last = found;
    ti = found + 1;
  }
  return Math.max(1, Math.min(60, s));
}

/** Words of a query, lower-cased and without accents. */
export const queryWords = (query) => norm(query).split(/\s+/).filter(Boolean);

/** How well `text` matches `query`: 0 = no match, higher = better. An empty query matches everything with score 1. */
export function fuzzyScore(query, text) {
  const words = queryWords(query);
  if (!words.length) return 1;
  const t = norm(text);
  let total = 0;
  for (const w of words) {
    const s = wordScore(w, t);
    if (!s) return 0;
    total += s;
  }
  return total;
}

const DEFAULT_FIELDS = (i) => [i.label, i.kind, ...(Array.isArray(i.keywords) ? i.keywords : [i.keywords])];

/**
 * Rank items for a query. `fields(item)` returns the strings to search, most important first (default: label, kind, keywords).
 * Each word may match in a different field; the first field counts fully, later fields 60 percent.
 * Options: { fields, limit }. An empty query returns the items unchanged (up to limit).
 */
export function rankItems(items, query, { fields = DEFAULT_FIELDS, limit = Infinity } = {}) {
  const list = Array.isArray(items) ? items : [];
  const words = queryWords(query);
  if (!words.length) return list.slice(0, limit);
  const scored = [];
  list.forEach((item, index) => {
    const texts = fields(item).filter((x) => x != null && x !== '').map(norm);
    let total = 0;
    for (const w of words) {
      let best = 0;
      texts.forEach((t, k) => { const s = wordScore(w, t) * (k === 0 ? 1 : 0.6); if (s > best) best = s; });
      if (!best) return;
      total += best;
    }
    scored.push({ item, index, score: total });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((x) => x.item);
}

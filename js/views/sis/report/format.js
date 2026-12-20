// Small formatting helpers shared by the report markup files (kept apart so markup.js, extra.js and suite-html.js never import each other).
import { escapeHtml as esc } from '../../../lib/html.js';

/** "Dec 12, 2026, 12:00 PM" in the viewer's locale. Empty when the date is unusable. */
export function printedText(iso) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return '';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}


/** The metadata block under a report title: Scope, Dates, Filters, Sort as a definition list (empty when the report has none). */
export function metaBlockHtml(meta) {
  const lines = (meta || []).filter((l) => l && l.text && l.key !== 'generated');
  if (!lines.length) return '';
  return `<dl class="sis-rs-meta" data-testid="sis-report-meta">${lines.map((l) => `<div class="sis-rs-meta__row" data-key="${esc(l.key)}"><dt>${esc(l.label)}</dt><dd>${esc(l.text)}</dd></div>`).join('')}</dl>`;
}

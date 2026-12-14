// Browser side of the report: print through #print-root (the export pattern of js/views/admin/item-analysis.js) and CSV download.
import { reportHtml } from './markup.js';

/** Put the print version of the report (alphabetical class summary, no sort buttons) in #print-root and open the print dialog. */
export function printReport(report, { title = '' } = {}) {
  let root = document.getElementById('print-root');
  if (!root || root.parentElement !== document.body) { root?.remove(); root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
  root.innerHTML = reportHtml(report);
  const oldTitle = document.title;
  if (title) document.title = title;
  document.body.classList.add('is-printing');
  const finish = () => {
    window.removeEventListener('afterprint', finish);
    document.body.classList.remove('is-printing');
    document.title = oldTitle;
    root.replaceChildren();
  };
  window.addEventListener('afterprint', finish);
  window.print();
  return root;
}

/** Save text as a file (UTF-8). */
export function downloadText(text, filename, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

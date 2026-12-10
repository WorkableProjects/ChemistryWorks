// Shared by the console e2e tests: run axe-core on the page as it is and return serious / critical violations as readable lines.
import fs from 'node:fs';
import { createRequire } from 'node:module';

const requireFromHere = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(requireFromHere.resolve('axe-core/axe.min.js'), 'utf8');

export async function scan(page, label) {
  await page.evaluate(AXE_SOURCE);
  const res = await page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ['violations'] });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => {
        const d = (n.any || []).map((c) => c.data).find((x) => x && x.contrastRatio);
        return n.target.join(' ') + (d ? ` [${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}, needs ${d.expectedContrastRatio}]` : '');
      }) }));
  });
  return res.map((v) => `${label}: ${v.id} (${v.impact}) ${v.nodes.join(' | ')}`);
}

// Student command palette (Ctrl/Cmd K): open an assignment or class, practise a topic, start a game mode, book tutoring, and
// jump to the study hub, portfolio, skills or explorer. Everything comes from what this device already holds (the saved
// profile, the skills log and tests it has opened), so nothing is fetched while typing.
// app.js loads this file on the first Ctrl/Cmd+K, so it costs nothing at start-up.

import { openCommandPalette } from './widgets/command-palette.js';
import { toast } from '../ui.js';
import { getUser } from '../lib/auth.js';
import { buildLocalProfile } from '../lib/profile.js';
import { upcomingAssignments } from './home/upnext.js';
import { studentSnapshot, skillName, buildAdaptiveTest, loadTestOnce, ADAPTIVE_PREFIX } from '../lib/mastery-api.js';
import { modesForTest } from '../lib/modes/index.js';
import { buildStudentIndex } from '../lib/palette-index.js';
import { MOD_LABEL } from '../lib/shortcuts.js';

export const STUDENT_PALETTE_KEY = 'palette:student';
const MAX_GAME_TESTS = 3;

/** Pure: game items for tests this student has opened: [{ mode, label, code, title }] (not Study, not mixed practice). */
export function gameChoices(tests) {
  const out = [];
  for (const t of tests) {
    if (!t || t.gameMode !== true) continue;
    for (const row of modesForTest(t)) {
      if (!row.available || row.mode.id === 'study' || row.mode.id === 'adaptive') continue;
      out.push({ mode: row.mode.id, label: row.mode.title || row.mode.id, code: t.code, title: t.title });
    }
  }
  return out;
}

function localData(user) {
  const profile = buildLocalProfile(user) || {};
  const hub = profile.hub || null;
  const snap = studentSnapshot(user.email);
  const skills = Object.entries(snap.mastery || {}).map(([tag]) => ({ tag, name: skillName(tag, snap.names) })).filter((s) => s.name !== 'Unknown tag').sort((a, b) => a.name.localeCompare(b.name));
  return {
    assignments: upcomingAssignments(hub).slice(0, 20),
    classes: hub && Array.isArray(hub.classes) ? hub.classes : [],
    skills,
    codes: Object.keys(snap.codes || {}).filter((c) => !c.startsWith(ADAPTIVE_PREFIX)).slice(0, MAX_GAME_TESTS),
  };
}

let handle = null;

/** Open the palette, or close it when it is open. `ctx` is the app context (navigate, openTest, config). */
export async function toggleStudentPalette(ctx) {
  if (handle && handle.isOpen()) { handle.close(); return; }
  const user = getUser();
  if (!user) return;

  const run = (t) => {
    switch (t.type) {
      case 'view': return () => ctx.navigate(t.view);
      case 'class': return () => ctx.navigate('class', { id: t.id });
      case 'test': return () => ctx.openTest(t.code, { modes: t.modes, mode: t.mode || null });
      case 'game': return () => ctx.openTest(t.code, { mode: t.mode });
      case 'practise': return async () => {
        const r = await buildAdaptiveTest(user, { tag: t.tag, config: ctx.config });
        if (!r.test) { toast(r.reason || 'Nothing to practise yet', { type: 'warning' }); return; }
        ctx.navigate('game', { test: r.test, source: 'adaptive', gameId: 'adaptive', cleared: true });
      };
      default: return () => {};
    }
  };

  const data = localData(user);
  let games = [];
  const items = () => buildStudentIndex({ ...data, games }).map((i) => ({ ...i, run: run(i.target) }));
  const mine = openCommandPalette({
    label: 'Search your work and tools', placeholder: 'Search assignments, topics, games and pages', hint: `${MOD_LABEL}+K to open and close`,
    storageKey: STUDENT_PALETTE_KEY, idPrefix: 'cmdk-s', getItems: items, onClose: () => { if (handle === mine) handle = null; },
    testids: { dialog: 'student-palette', input: 'student-palette-input', item: 'student-palette-item', empty: 'student-palette-empty', pin: 'student-palette-pin' },
  });
  if (!mine) return;
  handle = mine;
  // Tests this device has opened are cached; load them once to list the game modes each one offers.
  const tests = (await Promise.all(data.codes.map((c) => loadTestOnce(c, { config: ctx.config }).catch(() => null)))).filter(Boolean);
  games = gameChoices(tests);
  mine.refresh();
}

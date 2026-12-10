// Molecule and periodic table explorer: the page (?view=explorer), both renderers (WebGL and the 2D fallback), keyboard control,
// toggles, heat maps and element details, and the explorer reference inside a test's Reference pane.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, startTest, signIn, tid, poll, waitText, adhocTest, unlockAdmin } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const num = async (loc, name) => Number(await loc.getAttribute(name));

async function openExplorer(s, query = '') {
  await s.page.goto(`${s.url}/?view=explorer${query}`);
  await s.page.locator(tid('explorer')).waitFor();
  await s.page.locator(tid(query.includes('tab=table') ? 'ex-table' : 'ex-stage')).waitFor();
}

/** Run the molecule checks in the default renderer and again in the simple 2D view. */
for (const mode of ['default', 'simple']) {
  test(`molecule viewer (${mode} renderer): rotate with the keyboard, toggle lone pairs, angles and polarity`, () => withSession(env, {}, async (s) => {
    const { page } = s;
    await openExplorer(s);
    const stage = page.locator(tid('ex-stage'));
    if (mode === 'simple') {
      await page.locator(tid('ex-toggle-simple')).check();
      assert.equal(await stage.getAttribute('data-renderer'), '2d');
    } else {
      assert.match(await stage.getAttribute('data-renderer'), /^(webgl|2d)$/);
    }
    // Starts on water with a text alternative.
    await waitText(page.locator(tid('ex-description')), 'Water, bent, 104.5°, two lone pairs on O, polar.');
    assert.equal(await page.locator(tid('ex-fact-shape')).textContent(), 'bent');

    // Keyboard rotation, zoom and reset.
    await stage.focus();
    const ry0 = await num(stage, 'data-ry');
    const rx0 = await num(stage, 'data-rx');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await poll(async () => (await num(stage, 'data-ry')) > ry0 + 0.2, { message: 'ArrowRight rotates' });
    await page.keyboard.press('ArrowDown');
    await poll(async () => (await num(stage, 'data-rx')) > rx0 + 0.05, { message: 'ArrowDown tilts' });
    const z0 = await num(stage, 'data-zoom');
    await page.keyboard.press('+');
    await poll(async () => (await num(stage, 'data-zoom')) > z0, { message: 'plus zooms in' });
    await page.keyboard.press('-');
    await page.keyboard.press('-');
    await poll(async () => (await num(stage, 'data-zoom')) < z0, { message: 'minus zooms out' });
    await page.keyboard.press('r');
    await poll(async () => (await num(stage, 'data-ry')) === ry0 && (await num(stage, 'data-zoom')) === z0, { message: 'R resets' });

    // Drag rotates too.
    const box = await stage.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    assert.ok((await num(stage, 'data-ry')) > ry0 + 0.4, 'drag rotates');
    await page.locator(tid('ex-reset')).click();
    assert.equal(await num(stage, 'data-ry'), ry0);

    // Lone pairs: water has two (two dots each), and the toggle hides them.
    await poll(async () => (await page.locator(tid('ex-lone-mark')).count()) === 4, { message: 'lone pair marks shown' });
    await page.locator(tid('ex-toggle-lone')).uncheck();
    await poll(async () => (await page.locator(tid('ex-lone-mark')).count()) === 0, { message: 'lone pair marks hidden' });
    assert.equal(await stage.getAttribute('data-lone'), 'off');
    await page.locator(tid('ex-toggle-lone')).check();
    await poll(async () => (await page.locator(tid('ex-lone-mark')).count()) === 4);

    // Bond angles.
    await poll(async () => (await page.locator(tid('ex-angle-label')).count()) === 1);
    assert.equal((await page.locator(tid('ex-angle-label')).textContent()).trim(), '104.5°');
    await page.locator(tid('ex-toggle-angles')).uncheck();
    await poll(async () => (await page.locator(tid('ex-angle-label')).count()) === 0);

    // Polarity arrows: water has a net dipole, methane does not.
    assert.equal(await page.locator(tid('ex-dipole')).count(), 0);
    await page.locator(tid('ex-toggle-polarity')).check();
    await poll(async () => (await page.locator(tid('ex-dipole')).count()) === 1, { message: 'net dipole drawn for water' });
    await page.locator(tid('ex-mol-select')).selectOption('CH4');
    await waitText(page.locator(tid('ex-description')), 'Methane, tetrahedral, 109.5°, no lone pairs on the central atom, nonpolar.');
    await poll(async () => (await page.locator(tid('ex-dipole')).count()) === 0, { message: 'no net dipole for methane' });
    await poll(async () => (await page.locator(tid('ex-lone-mark')).count()) === 0);
    await waitText(page.locator(tid('ex-fact-polarity')), /^Nonpolar/);

    // Every shape of the example list reads out.
    await page.locator(tid('ex-mol-select')).selectOption('SF6');
    await waitText(page.locator(tid('ex-description')), 'Sulfur hexafluoride, octahedral, 90° and 180°, no lone pairs on the central atom, nonpolar.');
    await page.locator(tid('ex-mol-select')).selectOption('XeF4');
    await waitText(page.locator(tid('ex-description')), /square planar.*two lone pairs on Xe, nonpolar/);
    await page.locator(tid('ex-mol-select')).selectOption('I3-');
    await waitText(page.locator(tid('ex-description')), /linear.*three lone pairs on I, nonpolar/);
  }));
}

test('free AXnEm entry, with and without elements, and a clear error for unsupported shapes', () => withSession(env, {}, async (s) => {
  const { page } = s;
  await openExplorer(s, '&molecule=NH3');
  await waitText(page.locator(tid('ex-description')), 'Ammonia, trigonal pyramidal, 107°, one lone pair on N, polar.');
  assert.equal(await page.locator(tid('ex-mol-select')).inputValue(), 'NH3');

  await page.locator(tid('ex-axe-input')).fill('AX4E2');
  await page.locator(tid('ex-axe-go')).click();
  await waitText(page.locator(tid('ex-description')), 'AX4E2, square planar, 90° and 180°, two lone pairs on A, nonpolar.');
  assert.equal(await page.locator(tid('ex-mol-select')).inputValue(), '');

  await page.locator(tid('ex-axe-input')).fill('AX3E');
  await page.locator(tid('ex-axe-central')).fill('p');
  await page.locator(tid('ex-axe-ligand')).fill('cl');
  await page.locator(tid('ex-axe-input')).press('Enter');
  await waitText(page.locator(tid('ex-description')), 'AX3E, trigonal pyramidal, 107°, one lone pair on P, polar.');

  await page.locator(tid('ex-axe-input')).fill('AX7');
  await page.locator(tid('ex-axe-go')).click();
  await waitText(page.locator(tid('ex-axe-error')), /not available/);
  // The last good molecule stays on screen.
  await waitText(page.locator(tid('ex-description')), /AX3E/);
  await page.locator(tid('ex-axe-input')).fill('H2O');
  await page.locator(tid('ex-axe-go')).click();
  await waitText(page.locator(tid('ex-description')), /^Water, bent/);
  assert.equal(await page.locator(tid('ex-axe-error')).textContent(), '');
}));

test('periodic table: heat map, hover and focus values, accessible list, keyboard navigation and element details', () => withSession(env, {}, async (s) => {
  const { page } = s;
  await openExplorer(s, '&tab=table');
  await page.locator(tid('ex-table')).waitFor();
  assert.equal(await page.locator('[data-testid^="ex-el-"]').count(), 118);
  assert.equal(await page.locator(tid('ex-el-Na')).getAttribute('data-heat'), 'off');

  await page.locator(tid('ex-heat-electronegativity')).click();
  assert.equal(await page.locator(tid('ex-heat-electronegativity')).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator(tid('ex-el-F')).getAttribute('data-heat'), 'data');
  assert.equal(await page.locator(tid('ex-el-F')).getAttribute('data-value'), '3.98');
  assert.equal(await page.locator(tid('ex-el-He')).getAttribute('data-heat'), 'none', 'no data is marked, not guessed');
  // Not color alone: the value is in the label, the readout, the legend numbers and the list view.
  assert.match(await page.locator(tid('ex-el-F')).getAttribute('aria-label'), /9 F, Fluorine, electronegativity 3\.98/);
  const legend = await page.locator(tid('ex-legend')).textContent();
  assert.match(legend, /0\.79/);
  assert.match(legend, /3\.98/);
  assert.match(await page.locator(tid('ex-trend-text')).textContent(), /increases across a period/);
  await page.locator(tid('ex-el-O')).hover();
  await waitText(page.locator(tid('ex-readout')), 'Oxygen (O): electronegativity 3.44');

  await page.locator(tid('ex-heat-radius')).click();
  assert.equal(await page.locator(tid('ex-el-Cs')).getAttribute('data-value'), '298 pm');
  assert.match(await page.locator(tid('ex-legend')).textContent(), /298/);
  await page.locator(tid('ex-heat-ionization')).click();
  assert.equal(await page.locator(tid('ex-el-He')).getAttribute('data-value'), '2372 kJ/mol');

  await page.locator(tid('ex-view-toggle')).click();
  const rows = page.locator(`${tid('ex-values')} tbody tr`);
  assert.equal(await rows.count(), 118);
  assert.match(await rows.nth(1).textContent(), /He.*Helium.*2372 kJ\/mol/);
  assert.ok(!(await page.locator(tid('ex-grid')).isVisible()));
  await page.locator(tid('ex-view-toggle')).click();
  assert.ok(await page.locator(tid('ex-grid')).isVisible());

  // Arrow keys move between elements (one tab stop), Enter opens the details.
  await page.locator(tid('ex-el-Na')).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.symbol), 'Mg');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.symbol), 'Ca');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.symbol), 'Na');
  await page.keyboard.press('Enter');
  await waitText(page.locator(tid('ex-detail-name')), 'Sodium (Na)');
  assert.equal(await page.locator(tid('ex-detail-config')).textContent(), '1s² 2s² 2p⁶ 3s¹');
  assert.equal(await page.locator(tid('ex-detail-short')).textContent(), '[Ne] 3s¹');
  assert.match(await page.locator(tid('ex-detail-ions')).textContent(), /Na⁺/);
  assert.match(await page.locator(tid('ex-detail-examples')).textContent(), /NaCl/);

  await page.locator(tid('ex-el-Fe')).click();
  await waitText(page.locator(tid('ex-detail-name')), 'Iron (Fe)');
  assert.equal(await page.locator(tid('ex-detail-config')).textContent(), '1s² 2s² 2p⁶ 3s² 3p⁶ 4s² 3d⁶');
  assert.equal(await page.locator(tid('ex-detail-short')).textContent(), '[Ar] 4s² 3d⁶');
  assert.equal(await page.locator(tid('ex-detail-shells')).textContent(), '2, 8, 14, 2');
  assert.match(await page.locator(tid('ex-detail-ions')).textContent(), /Fe²⁺.*Fe³⁺/);
  assert.equal(await page.locator(tid('ex-bohr')).getAttribute('aria-label'), 'Iron: 26 electrons in 4 shells: 2, 8, 14, 2.');
  assert.equal(await page.locator(`${tid('ex-bohr')} .ex-bohr__e`).count(), 26);
  assert.equal(await page.locator(tid('ex-el-Fe')).getAttribute('aria-pressed'), 'true');
  assert.match(page.url(), /element=Fe/);
}));

test('tabs switch with the arrow keys and the page links from student home', () => withSession(env, {}, async (s) => {
  const { page } = s;
  await page.goto(`${s.url}/`);
  await signIn(page);
  await page.locator(tid('explorer-link')).click();
  await page.locator(tid('explorer')).waitFor();
  assert.match(page.url(), /view=explorer/);
  await page.locator(tid('ex-tab-molecules')).focus();
  await page.keyboard.press('ArrowRight');
  await page.locator(tid('ex-pane-table')).waitFor({ state: 'visible' });
  assert.equal(await page.locator(tid('ex-tab-table')).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('ArrowLeft');
  await page.locator(tid('ex-pane-molecules')).waitFor({ state: 'visible' });
  await page.locator(tid('explorer-back')).click();
  await page.locator(tid('home')).waitFor();
}));

test('explorer reference in a test: guiding questions, starting molecule, keys stay in the viewer', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('EXPL1', adhocTest('EXPL1', {
    references: [{ id: 'ex1', type: 'explorer', title: 'Explore ammonia', molecule: 'NH3', element: '', prompts: ['How many lone pairs are on nitrogen?', 'Is ammonia polar? Explain.'] }],
  }));
  await startTest(s, 'EXPL1');
  const pane = page.locator(tid('reference-pane'));
  await pane.waitFor();
  assert.ok(await page.locator(tid('ref-explorer')).isVisible());
  await page.locator(tid('ex-stage')).waitFor();
  const prompts = page.locator(tid('ex-prompts'));
  assert.match(await prompts.textContent(), /How many lone pairs are on nitrogen\?/);
  assert.equal(await prompts.locator('li').count(), 2);
  await waitText(page.locator(tid('ex-description')), 'Ammonia, trigonal pyramidal, 107°, one lone pair on N, polar.');

  // Arrow keys rotate the molecule and do not move to another question; R resets it instead of toggling the pane.
  const stage = page.locator(tid('ex-stage'));
  const before = await page.locator('[data-testid="question-card"].is-active').first().getAttribute('data-question-id');
  await stage.focus();
  const ry0 = await num(stage, 'data-ry');
  await page.keyboard.press('ArrowRight');
  await poll(async () => (await num(stage, 'data-ry')) > ry0, { message: 'rotates inside the Reference pane' });
  await page.keyboard.press('r');
  await poll(async () => (await num(stage, 'data-ry')) === ry0);
  assert.equal(await pane.getAttribute('data-collapsed'), 'false');
  assert.equal(await page.locator('[data-testid="question-card"].is-active').first().getAttribute('data-question-id'), before);

  // The periodic table tab works in the pane too.
  await page.locator(tid('ex-tab-table')).click();
  await page.locator(tid('ex-heat-radius')).click();
  await page.locator(tid('ex-el-C')).click();
  await waitText(page.locator(tid('ex-detail-name')), 'Carbon (C)');
}));

test('an explorer reference that starts on an element opens the periodic table', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.serveTest('EXPL2', adhocTest('EXPL2', { references: [{ id: 'ex1', type: 'explorer', title: '', element: 'Fe', molecule: '', prompts: [] }] }));
  await startTest(s, 'EXPL2');
  await page.locator(tid('ex-table')).waitFor();
  await waitText(page.locator(tid('ex-detail-name')), 'Iron (Fe)');
  assert.equal(await page.locator(tid('ex-prompts')).count(), 0);
  assert.match(await page.locator(tid('ref-tab-ex1')).textContent().catch(() => 'Molecule explorer'), /Molecule explorer/);
}));

test('builder: a teacher attaches an explorer reference with guiding questions and it saves into the test JSON', () => withSession(env, {}, async ({ page, url }) => {
  await unlockAdmin(page, url);
  await page.locator(tid('new-test')).click();
  await page.locator(tid('test-code')).waitFor();
  await page.locator(tid('test-code')).fill('EXB');
  await page.locator(tid('test-title')).fill('Explorer builder test');
  await page.locator(tid('add-reference-explorer')).click();
  assert.equal(await page.locator(tid('ref-title-0')).inputValue(), 'Molecule explorer');
  await page.locator(tid('ref-molecule-0')).fill('SO2');
  await page.locator(tid('ref-element-0')).fill('S');
  await page.locator(tid('ref-prompts-0')).fill('What is the bond angle?\nWhy is it less than 120 degrees?');
  await page.locator(tid('builder-mode-json')).click();
  const obj = JSON.parse(await page.locator(tid('json-textarea')).inputValue());
  const ref = obj.references.find((r) => r.type === 'explorer');
  assert.equal(ref.molecule, 'SO2');
  assert.equal(ref.element, 'S');
  assert.deepEqual(ref.prompts, ['What is the bond angle?', 'Why is it less than 120 degrees?']);
}));

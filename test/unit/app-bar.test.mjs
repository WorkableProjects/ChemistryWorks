// Shared app bar (issue #131 section 6.5): every app header is built with appBar(), not a hand-made <header>.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const HEADERS = {
  'js/views/admin/shell.js': 'ash-top', 'js/views/sis/index.js': 'sis-top', 'js/views/scheduler/admin.js': 'csa-top', 'js/views/scheduler/index.js': 'cs-page__top',
  'js/views/home/topbar.js': 'home-bar', 'js/views/apps.js': 'home-topbar', 'js/ui.js': 'app-header',
};

test('each app header calls appBar() with its own class', () => {
  for (const [file, cls] of Object.entries(HEADERS)) {
    const src = fs.readFileSync(file, 'utf8');
    assert.match(src, /appBar\(/, `${file} builds its header with appBar()`);
    assert.ok(src.includes(cls), `${file} keeps its ${cls} class`);
    assert.ok(!new RegExp(`h\\('(header|div)', \\{ class: '${cls}'`).test(src), `${file} no longer builds ${cls} by hand`);
  }
});

test('the app switcher is only placed through appBarActions (one control order) or the page-specific tools slot', () => {
  for (const file of ['js/views/admin/shell.js', 'js/views/sis/index.js', 'js/views/home/topbar.js', 'js/views/scheduler/index.js', 'js/views/apps.js']) {
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(!/appSwitcher\(/.test(src), `${file} uses appBarActions instead of calling appSwitcher directly`);
  }
});

test('the shared stylesheet defines the three slots and the 44 px tap ring', () => {
  const css = fs.readFileSync('css/base.css', 'utf8');
  for (const sel of ['.app-bar {', '.app-bar__actions {', '.app-bar .theme-ctl__btn::before']) assert.ok(css.includes(sel), `${sel} is in css/base.css`);
});

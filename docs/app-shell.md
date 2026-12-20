# App shell contract (issue #131 section 6.5)

Every app header is built with `appBar({ brand, nav, actions })` from `js/ui.js`, styled by the `.app-bar` rules in `css/base.css`.

| Slot | Class | What goes in it |
| --- | --- | --- |
| brand | `.app-bar__brand` | menu button, logo, current-app title |
| nav | `.app-bar__nav` | breadcrumbs, command bar or page links (a `<nav>` when `navLabel` is given) |
| actions | `.app-bar__actions` | controls, pushed to the right edge |

`appBarActions({ tools, current, role, navigate, account })` fills the actions slot in one order everywhere: **page tools, app switcher, Settings (theme), account**.
An app keeps its own look through `className`, `brandClass`, `navClass` and `actionsClass` (`ash-top`, `sis-top`, `csa-top`, `home-bar`, `app-header`). `flat: 'nav' | 'brand' | true` makes a slot wrapper layout-transparent for headers whose own rules place the children directly.

Rules: header controls are 38 to 40 px boxes with an invisible ring that brings the tap target to 44 px (`--tap-ring`); side-by-side controls share a centre line (`test/e2e/alignment.test.mjs` lists the rows); the switcher opens with Enter, moves with the arrow keys, and Escape returns focus to its button (`test/e2e/app-bar.test.mjs`).

Headers on the contract: ChemWorks (student home bar, teacher top bar, teacher launcher, student and runner `appHeader`), Chem Scheduler (student page, teacher calendar), ChemSIS (teacher, student). The public Homepage is static HTML from `scripts/build-site.mjs` and loads no app JavaScript, so it shares the layout rules but not the function.

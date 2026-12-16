# ChemistryWorks design system

One token set and one component library for the student app, the test console, the admin panel and Chem Scheduler.

- **Tokens** live in `css/base.css`: colours (light, dark and each `data-accent`), spacing (`--space-1..8`), radius (`--radius-*`),
  shadows (`--shadow-*`), type scale (`--fs-*`, `--fw-*`), motion (`--dur-*`, `--ease-*`) and the icon stroke (`--icon-stroke`).
- **Chem Scheduler** keeps its `--cs-*` names, but they are aliases of the shared tokens (only its calendar palette and neutral ramp
  are its own). New code should use the shared names. `docs/old/design-system/cs-design-system.css` and `chem-scheduler.html` are the
  original standalone reference.
- **Components** are in `css/base.css`: `.btn` (variants and sizes), `.card`, `.pill`, `.seg`, `.dialog` (`.modal`), `.sheet`
  (`.modal--drawer`), `.toast`, `.empty-state`, `.table`, `.field`, `.input`, `.select`, `.textarea`, `.check`, `.switch`, `.notice`,
  and the question-type building blocks `.choice`, `.tile` and `.slot`.
- **Style guide:** admins open `?view=styleguide` (also linked from admin Settings). It shows every component and token, with a
  light/dark switch and an accent switcher.
- **No raw colours:** `test/unit/no-raw-colors.test.mjs` fails on a hex, `rgb()` or `hsl()` literal in any `css/*.css` other than
  `base.css`, and in `js/**/*.js` outside a short, justified allow-list. Use `var(--token)`; for tints use `color-mix()`.
- **Contrast:** `test/unit/contrast-tokens.test.mjs` checks the tokens; `test/e2e/theme-audit.test.mjs` runs axe `color-contrast`
  on the main screens in light and dark with each of the seven accents.

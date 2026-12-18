# ChemistryWorks docs

## Current reference

| File | What it is |
|---|---|
| [guide.md](guide.md) | Test-authoring guide (JSON format, every question type). **Keep this path:** the builder's "Copy guide" button fetches `docs/guide.md`. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Data shapes, module contracts, backend actions, storage keys, `data-testid`s. |
| [design-system/chemistryworks-site.md](design-system/chemistryworks-site.md) | The Night Lab design system (10.0.0): tokens, type, components, motion. Live page: `design-system/chemistryworks-site.html`. |
| [public-site-routes.md](public-site-routes.md) | Public site and app routes. |
| [ec-formula-v2.md](ec-formula-v2.md) | ChemSIS extra credit formula. |
| [chemsis-guide.md](chemsis-guide.md) | ChemSIS guide. |
| [sis-a11y.md](sis-a11y.md) | ChemSIS accessibility notes. |
| [hosting/github-pages.md](hosting/github-pages.md) | Hosting on GitHub Pages. |
| [v10.1-plan.md](v10.1-plan.md) | Phased implementation plan based on open v10.1 issues. |

Setup and upgrades: [../DEPLOYMENT.md](../DEPLOYMENT.md). Release notes: [../changelog/](../changelog/).

## Old files

Everything superseded lives in [old/](old/): earlier plans (v3 to v9, Chem Scheduler, the 2027 overhaul plan), the original specification, the V4 design system (`old/DESIGN.md`), the Chem Scheduler v2 design system, older screenshot sets, old reports and agent delegation notes. They are history, not current instructions.

## Conventions

- When a plan ships or a doc is replaced, move it into `docs/old/` and update references.

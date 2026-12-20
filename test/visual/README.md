# Visual regression (issue #131 section 10)

Screenshots of the app headers and the public site top at 375, 768 and 1280 px in light and dark (`VISUAL_WIDTHS=all` adds 390, 1024 and 1440). Fixture data only (made-up students, "Ada Lovelace"), time frozen at 2026-12-12, fonts blocked so the system font is used.

- `npm run test:visual` compares against `test/visual/baselines/<platform>/`. A pixel differs when a colour channel moves by more than 12; an image fails above 0.2% differing pixels (`VISUAL_MAX_RATIO`) or when its size changes (a layout shift). Failures write `test-results/visual/<name>.actual.png` and `.diff.png`.
- `npm run test:visual:update` rewrites the baselines. Do it only for an intended change and say why in the PR. `VISUAL_ONLY=<regex>` limits the run.
- Baselines are per platform (`darwin` is committed). A platform with none skips with a hint. Opt-in: it is not part of `npm test` or `npm run test:e2e`.
- Add a screen in `surfaces.mjs` (`open(s)` returns the selector to photograph).

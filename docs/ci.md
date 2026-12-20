# CI and browser checks

The unit and validation checks run before browser tests. Pull requests and pushes to `main` run the four browser shards against the generated Pages output in `_site`; local `npm run test:e2e` keeps serving the source tree.

Browser test files run one at a time inside each shard. Each file starts an isolated browser and local server, so local parallel runs are also safe:

- `npm run test:e2e` is the serial compatibility mode.
- `npm run test:e2e:fast` runs test files with four-way file concurrency.

Shard assignment uses `test/e2e/durations.json`. The assignment is deterministic: it places slow files first and gives the least-loaded shard the next file. Missing files use the median measured duration.

Documentation-only changes skip browser shards. The `CI summary` check still runs and passes, so branch protection has one stable status.

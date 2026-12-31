# Browser test tiers

`npm run test:browser:replay` is the pull-request render and interaction tier.
It boots only the Next frontend, stubs the small backend surface the shell reads
during startup, and runs the provider-free cap fixture, `?replay=generative`
chat artifact checks, computed-style accessibility assertions, and workflow
request-draft proof from `frontend/e2e/tests/replay`. The replay fixture never calls a
model provider, warehouse, or backend write path.

`npm run test:browser:integration` is the pull-request backend contract tier.
It boots the analyst backend against a synthetic warehouse and the Next
frontend. Tests in `frontend/e2e/tests/integration` cover cap persistence,
read-only shares and the project workflow from a contract upload through
dashboard edits, source updates, notebook restore and offline exports.
No model key is required.

`npm run test:browser:regression` is the nightly warehouse-backed real-data
tier. It runs replay, integration, and the warehouse regression specs against a
downloaded warehouse. `npm run test:browser:live` additionally includes the
provider-spending live spec and remains an operator tier rather than CI.

The browser runners use `next dev` because the replay and cap fixture entry
points are development-only product surfaces. Production `next build && next
start` is therefore not feasible for these fixture tiers without changing the
product fixture gates. The replay tier avoids the backend, Python dependencies,
warehouse downloads, secrets, and paid provider traffic, so the pull-request
render proof runs in minutes rather than paying the full backend-booting smoke
cost for every cap, chat, and workflow interaction.

Screenshot comparisons are platform-specific. Linux CI either uses checked-in
Linux baselines or sets `DIME_BROWSER_SKIP_SCREENSHOTS=1`; it must never create
missing snapshots during a CI run. Evidence screenshots and Playwright failure
artifacts are still written under `frontend/e2e/artifacts/<tier>`.

A lane that intentionally changes a replay-covered surface must regenerate its
goldens in the same PR (`npm run test:browser:replay -- --update-snapshots`),
review the pixel diff, and bless only intended deltas.

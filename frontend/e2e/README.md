# Browser test tiers

`npm run test:browser` boots the analyst backend and the Next frontend, then runs
the local smoke tier. Regression and live tiers need warehouse assets and, for
live tests, provider credentials; they remain local/operator tiers rather than
pull-request CI.

`npm run test:browser:replay` is the CI smoke tier. It boots only the Next dev
server, stubs the small backend surface the shell reads during startup, and runs
the provider-free `?replay=generative` artifact smoke plus computed-style
accessibility assertions. The replay fixture never calls a model provider.

CI uses the replay tier because it exercises real Chromium rendering in seconds
without warehouse downloads, backend Python dependencies, secrets, or paid
provider traffic. Screenshot comparisons are disabled in that tier because the
repository currently carries only Windows baselines; evidence screenshots and
Playwright failure artifacts are still written under `e2e/artifacts/replay-ci`.

# Working on Dime

Branch from current `origin/dev`; target `dev`, not `main`. Keep PRs focused,
coordinate shared-file ownership before editing the shell or global tokens, and
never overwrite another session's work. Main is a promotion branch: promotion
requires green CI, clean review, UI checks, and no regression in the nightly DAB
eval.

## Architecture boundaries

The active backend is the Node/Pi host in `backend/analyst`. Do not recreate the
removed FastAPI `backend/v2` architecture. Python domain tools live under
`backend/analyst/tools` and shared data modules; preserve input validation,
source rows, declared units, errors, and provenance. Never modify or fork
`@earendil-works/pi-*`; improve Dime's tools, skills, prompts, domain code, and
Pi configuration instead.

An API change includes runtime validation, public contracts/OpenAPI, callers,
and tests. Regenerate the asset manifest for the actual revision before running
the host. Never tune on the held-out benchmark split or spend paid-provider
quota on broad evals without explicit approval. Never commit secrets, generated
warehouses, local state, `.env`, or unrelated screenshots.

## UI work

For UI edits, follow `frontend/AGENTS.md` and the relevant parts of `DESIGN.md`;
`/design-system` is the live reference. Generative answers use Dime's
allowlisted artifact catalog, never generated JSX, HTML, or a second chat
runtime. Keep the artifact input schema, frontend payload/parser, visual-artifacts
skill, and tests aligned. Use `?replay=generative` in development for provider-free
card, chart, and table checks; example data must remain explicitly fictional.

## Verification and finishing

Inspect each package's scripts before choosing commands. Node 22.19+ is required
for the analyst host. Use targeted suites while iterating, then the applicable CI
scope. For UI changes, exercise desktop and narrow widths, light and dark themes,
keyboard and focus-visible behavior, touch targets, overflow, loading, error,
empty, long-content, and reduced-motion states. Use an approved testing-agent
handoff for recorded UI testing and disclose untested paths.

Inspect the diff for unintended files, dead styles, duplicate components, and
contract drift. Open a PR into `dev`, address CI and review findings, and preserve
evidence plus remaining limitations in the description. Merge only under the
requester's grant and repository gates. Never force-push shared branches or merge
directly into `main` as a shortcut.

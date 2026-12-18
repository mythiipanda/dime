# Contributing to Dime

Dime is open source under the MIT license and contributions are welcome. This guide is the human-facing path; [AGENTS.md](AGENTS.md) is the operating manual for AI-agent contributors and carries the architecture-boundary rules both audiences share.

## Ways to contribute

- **Bug reports** — open an issue with the reproduction, what you expected, and what happened. Screenshots help for UI issues; the exact question text helps for answer-quality issues.
- **Feature requests** — open an issue describing the analyst workflow first, the feature second. Dime's bar is evidence-grounded answers, so requests land best when they name the decision the feature supports.
- **Pull requests** — target the `dev` branch, never `main`. `main` is a promotion branch updated from `dev` after CI, review, and the nightly eval.

## Local development

Prerequisites: Node 22.19+, Python 3.11+, and [uv](https://docs.astral.sh/uv/). The full quickstart — warehouse download included — is in the [README](README.md#quickstart). The warehouse is currently invite-only while Dime is in beta; without it you can still iterate on most of the frontend, because the cap sheet, trade machine, draft board, notebooks, and chat replay fixtures run without the warehouse or a model provider:

```bash
cd frontend
npm ci
npm run dev
```

Then open http://localhost:3000 with the provider-free fixtures:

- `http://localhost:3000/?replay=generative` — chat with a recorded generative answer (tables, charts, citations)
- `http://localhost:3000/cap?fixture=cap` — cap sheet against fixture data

## Testing

Run the suite nearest to your change first, then the CI scope before opening the PR.

| Area | Command |
| --- | --- |
| Frontend unit tests | `cd frontend && npm test` |
| Frontend typecheck | `cd frontend && npx tsc --noEmit` |
| Browser replay tier (no backend, no providers) | `cd frontend && npm run test:browser:replay` |
| Analyst host tests | `cd backend/analyst && npm test` (needs the Python venv on `PATH`) |
| Python domain tests | `pytest backend/tests` |

Browser screenshot comparisons are platform-specific; see `frontend/e2e/README.md` before regenerating goldens. Intentionally changing a replay-covered surface requires regenerating its goldens in the same PR.

## Conventions that CI enforces

- Zero comments in product code — naming carries the explanation.
- UI work extends `frontend/components/ds` and the design system in [DESIGN.md](DESIGN.md); the running app's `/design-system` route is the live reference. `frontend/AGENTS.md` lists the design-skill gates that run before UI PRs.
- Never modify or fork the vendored `@earendil-works/pi-*` runtime — fix at the Dime layer.
- Never commit secrets, generated warehouses, `.env`, or local state.
- Python code is linted with ruff and type-checked with mypy; both hard-fail CI when missing rather than vacuously passing.

## Where things live

| Path | What it is |
| --- | --- |
| `frontend/` | Next.js 16 application — shell, surfaces, design system |
| `frontend/components/ds/` | The design-system components everything extends |
| `backend/analyst/` | TypeScript host: HTTP, model policy, agent runtime integration |
| `backend/analyst/tools/` | Python domain tools exposed to the analyst |
| `backend/shared/` | Shared Python compute modules |
| `backend/tests/` | Python domain tests |
| `scripts/` | Data fetch and repository hygiene scripts |
| `infra/` | Azure Container Apps deployment |
| `site/` | The landing page published to GitHub Pages |

## Answer-quality changes

Changes to the analyst's prompts, tools, or audit loop affect answer quality and are gated on the DAB evaluation harness (in the private `dime-internal` repository). If your change touches `backend/analyst` behavior, say so in the PR description so the eval gate can be run before merge.

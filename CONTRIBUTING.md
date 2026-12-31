# Contributing to Dime

Dime is open source under the MIT license and contributions are welcome. This guide is the human-facing path; [AGENTS.md](AGENTS.md) is the operating manual for AI-agent contributors and carries the architecture-boundary rules both audiences share.

## Ways to contribute

- **Bug reports** — open an issue with the reproduction, what you expected, and what happened. Screenshots help for UI issues; the exact question text helps for answer-quality issues.
- **Feature requests** — open an issue describing the analyst workflow first, the feature second. Dime's bar is evidence-grounded answers, so requests land best when they name the decision the feature supports.
- **Pull requests** — target the `dev` branch, never `main`. `main` is a promotion branch updated from `dev` after CI, review, and the nightly eval.

## Local development

Follow the [quickstart](README.md#quickstart) to run the full local workspace with imported data. Add your own provider for model calls. The maintained NBA warehouse is a separate, optional download.

To work only on the frontend, use a current patch of Node.js 22 or 24 LTS and npm.

```bash
cd frontend
npm ci
npm run dev
```

Then open http://localhost:3000 with the provider-free fixtures:

- `http://localhost:3000/ask?replay=generative` — chat with a recorded generative answer (tables, charts, citations)
- `http://localhost:3000/cap?fixture=cap` — cap sheet against fixture data

## Testing

Run the suite nearest to your change first, then the relevant CI checks. From the repository root after running the launcher, stop the servers and install the test dependencies.

```bash
source backend/.venv/bin/activate
uv pip install -r backend/requirements-test.txt
(cd frontend && npx playwright install chromium)
```

Run each command from the repository root.

| Area | Command |
| --- | --- |
| Launcher and desktop session | `node --test scripts/start.test.mjs desktop/test/session.test.mjs` |
| Local sources, trade math and desktop packaging | `python -m pytest -q desktop/test backend/tests/test_imports_only.py backend/tests/test_project_sql.py backend/tests/test_trade_math_contracts.py backend/tests/test_contract_trade_math_properties.py` |
| Frontend unit tests | `cd frontend && npm test` |
| Frontend typecheck | `cd frontend && npx tsc --noEmit` |
| Browser replay tier (no backend, no providers) | `cd frontend && npm run test:browser:replay` |
| Browser integration with synthetic data | `cd frontend && npm run test:browser:integration` |
| Analyst host tests | `cd backend/analyst && npm run build && npm test` |
| All Python domain tests with an authorized warehouse | `python -m pytest backend/tests` |
| Mac build, native profile and app smoke tests | [Mac build guide](desktop/README.md) |

The full Python suite reads the private NBA warehouse even when you exclude the `canonical_warehouse` marker. Use the local checks above without a warehouse. On macOS, run `cd frontend && DIME_BROWSER_SKIP_SCREENSHOTS=1 npm run test:browser:replay` for interaction checks. Use Linux for the CI screenshot comparison. The repository has Linux and Windows baselines only. See [browser tests](frontend/e2e/README.md) before regenerating goldens. Intentionally changing a replay-covered surface requires regenerating its goldens in the same PR.

## Conventions that CI enforces

- Zero comments in product code — naming carries the explanation.
- UI work extends `frontend/components/ds` and the design system in [DESIGN.md](DESIGN.md); the running app's `/design-system` route is the live reference. `frontend/AGENTS.md` lists the design-skill gates that run before UI PRs.
- Never modify or fork the vendored `@earendil-works/pi-*` runtime — fix at the Dime layer.
- Never commit secrets, generated warehouses, `.env`, or local state.
- Python code is linted with ruff and type-checked with mypy; both hard-fail CI when missing rather than vacuously passing.

## Where things live

| Path | What it is |
| --- | --- |
| `desktop/` | macOS shell, local service launcher, workspace transfer and disk image builder |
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

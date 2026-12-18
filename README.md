<div align="center">

<h1>Dime</h1>

<p><strong>The open-source AI analyst and front-office workspace for the NBA.</strong></p>

<p>
  <a href="https://github.com/mythiipanda/dime/actions/workflows/repo-quality.yml"><img src="https://github.com/mythiipanda/dime/actions/workflows/repo-quality.yml/badge.svg?branch=dev" alt="repo-quality"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="license: MIT"></a>
</p>

<p>
  <a href="ARCHITECTURE.md">Architecture</a>&nbsp;&nbsp;&nbsp;
  <a href="CONTRIBUTING.md">Contributing</a>&nbsp;&nbsp;&nbsp;
  <a href="DESIGN.md">Design</a>&nbsp;&nbsp;&nbsp;
  <a href="GLOSSARY.md">Glossary</a>&nbsp;&nbsp;&nbsp;
  <a href="SURFACES.md">Surfaces</a>
</p>

<img src="assets/readme/clips/ask-cap-space.webp" alt="Dime streaming a cited answer to a cap-space question" width="100%">

</div>

Dime answers basketball questions in plain English from a local DuckDB warehouse. The evidence stays inspectable in the same workspace as source rows, tables, charts, boards, notebooks, cap sheets, trades, and scenario plans. The current dataset and workspace are set in the 2026-27 NBA season.

Dime is self-hosted and in beta. Chat is bring-your-own-key; the trade, cap, draft, notebook, and data views run without a model provider.

## Features

### Ask

Ask questions in plain English and get streamed answers grounded in warehouse rows, with citations and inline tables, charts, player cards, and shot maps when they help answer the question.

### Trade

Build trades directly from team rosters and check salary matching, apron status, hard-cap consequences, payroll changes, and outgoing salary limits; the verdict names the rules outside the evaluation.

<img src="assets/readme/clips/trade.webp" alt="Dime trade machine evaluating a Mavericks-Knicks trade" width="100%">

### Cap

Inspect multi-year cap sheets by team, including payroll, cap room, apron room, tax status, contract options, dead money, and signing scenarios.

<img src="assets/readme/clips/cap.webp" alt="Dime cap sheet switching from Boston to Dallas" width="100%">

### Draft

Work through a prospect big board with college or international statistics, physical measurements, missing-data flags, fit-team context, comparisons, and ranked-board creation.

<img src="assets/readme/clips/draft.webp" alt="Dime draft board and free-agency fit view" width="100%">

### Matchup prep

Review game cards with team ratings, pace, shooting splits, recent form, injury context, and a direct handoff into chat for deeper preparation.

<img src="assets/readme/clips/matchups.webp" alt="Dime matchup prep card with four-factors evidence" width="100%">

### Plan

Chain trades, signings, extensions, and waivers in the scenario simulator, then inspect the resulting payroll breakdown and cap position before saving or sharing the sequence.

<img src="assets/readme/clips/scenario.webp" alt="Dime scenario simulator evaluating a White-for-Jokic trade with CBA violation detail" width="100%">

### Workflows

Run repeatable analyst workflows — game prep, roster evaluation, player evaluation, cap planning, draft research — with structured inputs and a consistent deliverable shape, or author your own: analysts define the fields, sections, and instructions once and reuse them across teams, players, and seasons. Parameter presets save as shareable templates in the library.

### And the rest of the front office

Head-to-head player **Compare** with shooting profiles and impact metrics, opponent **Scout** reports, the league-wide **cap explorer**, **History** career arcs and era-adjusted comparisons, live **awards** races, **boards** for your own metric tables, SQL **notebooks** with an AI assistant, a **data explorer** over every warehouse table, and a morning **briefing** page — every surface deep-links, so any view can be shared or bookmarked by URL.

## Data coverage

The warehouse covers the 2026-27 season, player and team seasons back to 1946-47, draft history back to 1947, salaries back to 1984-85, game logs, shots, possessions, lineups and standings back to 2009-10, and play-by-play back to 2020-21. Answers state coverage gaps instead of filling them from model memory.

## Quickstart

Prerequisites: Node 22.19+, Python 3.11+, and [uv](https://docs.astral.sh/uv/).

The warehouse is distributed as the private Hugging Face dataset `mythiix/dime-warehouse`. Beta access is invite-only; export the read token supplied with the invite as `HF_TOKEN` before running the fetch script.

```bash
git clone --branch dev https://github.com/mythiipanda/dime.git
cd dime
export HF_TOKEN=hf_your_read_token
./scripts/fetch-data.sh
cd backend
uv venv --python 3.11
uv pip install -r requirements.txt
cp .env.example .env
cd analyst
npm ci --ignore-scripts
npm run build
cd ..
node --env-file=.env analyst/dist/host.js manifest manifest/expected_asset_manifest.json
DIME_EXPECTED_ASSET_MANIFEST=$PWD/manifest/expected_asset_manifest.json \
  PORT=8010 node --env-file=.env analyst/dist/host.js
```

Add at least one chat provider key to `backend/.env` before asking questions. `.env.example` lists the supported providers and OpenAI-compatible endpoint configuration.

In a second terminal:

```bash
cd frontend
npm ci
NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:8010 npm run dev
```

Open http://localhost:3000 and ask: “Which teams have the most cap space this summer?”

The warehouse download is about 1.5 GB and is checksum-verified. Budget roughly 4 GB of disk for the warehouse, dependencies, and Python environment. The backend requires the generated asset manifest at startup; the commands above create it before launching the server.

## Architecture

- `frontend/` — Next.js 16, React 19, Tailwind 4, and Recharts; consumes streaming answers over SSE.
- `backend/analyst/` — Node 22 TypeScript host embedding the Pi agent runtime, owning HTTP, model policy, conversation state, workspaces, and source artifacts.
- `backend/analyst/tools/` and `backend/shared/` — Python domain tools and compute engine over a read-only DuckDB warehouse.
- `infra/` — Azure Container Apps deployment configuration.

The analyst can use 114 curated NBA tools plus read-only SQL and isolated Python execution. [ARCHITECTURE.md](ARCHITECTURE.md) documents the request path and ownership boundaries.

## Evaluation

Answer-quality evaluation uses the DAB harness in the private `dime-internal` repository, which drives a live backend and archives deterministic paired runs.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, test commands, and pull-request process. UI work starts with [DESIGN.md](DESIGN.md) and the running app's `/design-system` reference. Pull requests target `dev`.

## License

[MIT](LICENSE)

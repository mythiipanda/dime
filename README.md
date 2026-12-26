# Dime

Ask an NBA question, check the numbers behind the answer, and try a roster move in the same workspace.

[Explore Dime](https://mythiipanda.github.io/dime/) · [Quickstart](#quickstart) · [Data coverage](#data-coverage) · [Architecture](ARCHITECTURE.md) · [Design](DESIGN.md)

<img src="assets/readme/agent.png" alt="Dime answers who led the NBA in assists per game in 2025–26. Two warehouse lookups, a cited answer and the underlying player row appear in the conversation." width="100%">

Dime is an open-source, self-hosted NBA analyst. In the example above, Nikola Jokić averaged **10.7 assists per game** over 65 games. The answer includes the qualification threshold. Select a number to see its source row, or expand the activity list to inspect the queries.

The code is public. The DuckDB warehouse is currently invite-only. Chat uses your own model key. With the warehouse installed, the cap, trade, draft, notebook and data tools work without a model.

## Features

### Ask

Start a chat or bring a comparison, trade or scouting question into one. Dime streams its progress and renders the answer with citations, tables, charts and player cards. Search past chats, pin a thread or pick up an analysis from the library. When a figure fails verification, check the warning and the underlying data before using it.

### Test a roster decision

Try **Kyrie Irving for Jalen Brunson** in the trade machine. Inspect the payroll change for each team and the rule that blocks the deal. Open a cap sheet to see the next few seasons, or use Scenarios to combine trades, signings, extensions and waivers.

<img src="site/public/media/crop-trades.png" alt="The trade machine shows each roster, the selected contracts and why the proposed exchange fails." width="100%">

### Research a player or team

- **Compare and Scout** put shooting, impact, matchup and lineup context beside the players.
- **Draft and History** connect prospect measurements, season records and career comparisons.
- **Boards and Workflows** save a shortlist or repeat a research process with new inputs.
- **Data and Notebooks** let you inspect warehouse coverage, run read-only SQL and save a result with its query.

<details>
<summary>See the SQL notebook and scouting report</summary>

<img src="site/public/media/crop-notebooks.png" alt="SQL notebook showing a query and its five scoring leaders for 2025–26." width="100%">

<img src="site/public/media/crop-scout.png" alt="Opponent scouting report with matchup evidence." width="100%">

</details>

## Data coverage

The warehouse covers the 2026-27 season, player and team seasons back to 1946-47, draft history back to 1947, salaries back to 1984-85, game logs, shots, possessions, lineups and standings back to 2009-10, and play-by-play back to 2020-21. Coverage varies by table. Inspect the available seasons in Data before comparing eras.

## Quickstart

### Try the interface without a key

With Node 22.19 or newer, start the development server in a local checkout.

```bash
git clone https://github.com/mythiipanda/dime.git
cd dime/frontend
npm ci
npm run dev
```

Open [the example conversation](http://localhost:3000/ask?replay=generative) or [the example cap sheet](http://localhost:3000/cap?fixture=cap). These development fixtures use illustrative data. They do not call a model.

### Run against the warehouse

Start in the repository root with Node 22.19+, Python 3.11+ and [uv](https://docs.astral.sh/uv/).

The warehouse is distributed as the private Hugging Face dataset `mythiix/dime-warehouse`. Beta access is invite-only; export the read token supplied with the invite as `HF_TOKEN` before running the fetch script.

```bash
./scripts/fetch-data.sh
cd backend
uv venv --python 3.11
uv pip install -r requirements.txt
cp -n .env.example .env
cd analyst
npm ci --ignore-scripts
npm run build
cd ..
node --env-file=.env analyst/dist/host.js manifest manifest/expected_asset_manifest.json
DIME_EXPECTED_ASSET_MANIFEST=$PWD/manifest/expected_asset_manifest.json \
  PORT=8010 node --env-file=.env analyst/dist/host.js
```

Add at least one chat provider key to `backend/.env` before asking questions. `.env.example` lists the supported providers and OpenAI-compatible endpoint configuration.

Start the frontend from the repository root in a second terminal. Stop the example server first if it still occupies port 3000.

```bash
cd frontend
npm ci
NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:8010 npm run dev
```

Open [Dime](http://localhost:3000/ask) and try “Who led the NBA in assists per game in 2025-26?”

The warehouse download is about 1.5 GB and is checksum-verified. Budget roughly 4 GB of disk for the warehouse, dependencies, and Python environment. The backend requires the generated asset manifest at startup; the commands above create it before launching the server.

## Architecture

The [Next.js client](frontend/) sends a question and thread context to `POST /api/v2/chat/stream`. Server-sent events carry tool activity, partial answers, sources and artifacts back to the same conversation.

The [TypeScript host](backend/analyst/) embeds the Pi agent runtime. It selects from [18 on-demand skills](backend/analyst/skills/) for tasks such as scouting, trade analysis and evidence checking. The analyst can call [114 Python tools](backend/analyst/tool-manifest.generated.ts), including read-only SQL over DuckDB. It can also run isolated Python calculations.

Before submission, the host checks numerical claims and requested outputs against successful tool results. A failed check can send the draft back for repair. If the repair budget runs out, the answer can include unresolved figures. The UI surfaces those warnings alongside the source rows.

See [Architecture](ARCHITECTURE.md) for component boundaries and [Surfaces](SURFACES.md) for the workspace routes.

## Evaluation

The frontend has provider-free replay tests for streaming, keyboard navigation, citations and artifacts. A separate integration suite runs the host against a synthetic warehouse to test persistence and sharing. See the [browser test guide](frontend/e2e/README.md).

We use the private DAB evaluation harness to compare agent revisions on the same NBA questions. The evaluation checks completed answers separately from the quality of their evidence. Held-out tasks stay outside development.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, test commands, and pull-request process. UI work starts with [DESIGN.md](DESIGN.md) and the running app's `/design-system` reference. Pull requests target `dev`.

## License

[MIT](LICENSE)

# Dime

Ask NBA questions in plain English. Dime plans the query, runs it
against its own data warehouse, and shows its work.

Website: [mythiipanda.github.io/dime-site](https://mythiipanda.github.io/dime-site/)

Live demo: [dime-fawn.vercel.app](https://dime-fawn.vercel.app)

<video src="assets/readme/dime-motion-demo.mp4" controls muted loop playsinline width="100%"></video>

Ask → streamed answer with sources:

<video src="assets/readme/dime-ask-demo.mp4" controls muted loop playsinline width="100%"></video>

Trade check → salary resolution, apron rules, pin to board:

<video src="assets/readme/dime-trade-demo.mp4" controls muted loop playsinline width="100%"></video>

![Dime chat in the dark theme](assets/readme/chat-dark.png)

![Dime data explorer](assets/readme/explore.png)

![Dime tracing an answer back to the data](assets/readme/analyst-answer.png)

## What it does

- Answers with numbers, not vibes. Every stat comes out of the
  warehouse and the reply shows the tables, charts, and shot maps
  behind it.
- Current season (2026-27): scoring, efficiency, true shooting,
  four factors, on/off splits, clutch numbers, shot zones,
  lineups, rest advantage, game predictions, head-to-heads.
  Trade checks against the 2026-27 cap ledger, award races,
  and draft history back to 1947.
- History: player and team seasons back to 1946-47, game
  logs, shots, possessions, lineups, and standings for
  2009-10 through 2025-26, play-by-play for 2020-21
  through 2024-25, and RAPTOR back to 1976-77. Injuries,
  salaries back to 1984-85, cap and apron history,
  draft-combine measurements, Synergy play types, hustle
  stats, coach staffs, officials, G League seasons, and
  player bios.
- Fixed answers come from code, not recall. Records, four
  factors, Finals results, and rankings are computed from
  warehouse rows. Outside the coverage window, the answer
  says so instead of guessing.
- Read-only SQL and warehouse schema over a local DuckDB
  warehouse. Chat runs on configured providers behind one
  interface.
- Streams tokens and live tool activity over SSE, in dark
  and light themes.

![Dime in the light theme](assets/readme/chat-light.png)

## How it works

```
frontend/   Next.js 16, React 19, Tailwind 4, Recharts.
            Streams tokens and live tool activity over SSE; dark and light themes.
backend/    TypeScript host with a Python data engine over a local
            DuckDB warehouse.
infra/      Azure Container Apps, scale-to-zero.
```

You type a question. The analyst picks from a 118-tool manifest —
named tools for the common asks, `sql_exec` and `run_python` for the
rest — runs them against the warehouse, and streams back the answer
with the source data attached. Tool arguments are canonicalized at
the boundary; a miss returns the closest real names instead of a
bare error.

The chat route is the Pi analyst path. `DIME_RUNTIME_V2` accepts
`on`, `action_loop`, `shadow` and `off`; unset means `on`. Only `on`
and `action_loop` enable the chat, project, branch and run-source
endpoints. Workspaces mount separately and are not behind this flag.

See the [current architecture](ARCHITECTURE.md),
[domain glossary](GLOSSARY.md), and
[analyst module](backend/analyst/README.md).

## Quickstart

Prerequisites: Node 22.19+, Python 3.12, and [uv](https://docs.astral.sh/uv/) (`curl -LsSf https://astral.sh/uv/install.sh | sh`).

For the stable beta, clone the tagged release rather than the moving
branches: `git clone --branch v1.0-beta --depth 1 https://github.com/mythiipanda/dime.git`
(the tag lands with the beta release this week — until then the
default clone tracks the stable main branch).

The warehouse lives in the private Hugging Face dataset `mythiix/dime-warehouse`.
Beta access is invite-only: your invite includes a Hugging Face read token
from the project maintainer. Export it as `HF_TOKEN` before fetching;
without one the fetch fails with a 401.

Backend:

```bash
# warehouse: fetch the Hugging Face dataset (verifies checksum, writes backend/data/warehouse.duckdb)
# needs HF_TOKEN in the environment — a read token for the private mythiix/dime-warehouse dataset
export HF_TOKEN=hf_...
./scripts/fetch-data.sh
cd backend
uv venv --python 3.12
uv pip install -r requirements.txt
cp .env.example .env   # add your LLM keys for chat; the server boots without them
cd analyst
npm ci --ignore-scripts
npm run build
cd ..
node --env-file=.env analyst/dist/host.js manifest manifest/expected_asset_manifest.json
DIME_EXPECTED_ASSET_MANIFEST=$PWD/manifest/expected_asset_manifest.json \
  PORT=8010 node --env-file=.env analyst/dist/host.js
```

The manifest step is required. Without
`DIME_EXPECTED_ASSET_MANIFEST`, the server exits at startup
with a startup configuration failure.

### What a fresh install needs (measured 2026-12-02, clean clone, Linux)

Verified end-to-end from a fresh `git clone` with no inherited
caches: the documented path above works as written and produces a
real cited answer.

| Requirement | Detail |
| --- | --- |
| `HF_TOKEN` | Read access to the private `mythiix/dime-warehouse` dataset, issued with your beta invite. Without it `fetch-data.sh` fails with a 401. The warehouse download is **1.54 GB** (checksum-verified on fetch). |
| One chat provider key | Chat is bring-your-own-key: answers need at least one provider you configure yourself. `NVIDIA_NIM`, `GEMINI`, `MISTRAL`, `OPENROUTER`, `INCEPTION`, `REFLECTION` and `TYPESAFE` keys are read from `.env` — `.env.example` lists each with a key-acquisition link. Several providers have free tiers. |
| Node | 22.19+ per the prerequisites; verified working on Node 24.22. |
| Python / uv | Python 3.12 with `uv` for the virtualenv. Cold-cache `uv venv` + `uv pip install` takes ~25 s. |
| Disk | Budget ~4 GB: warehouse 1.54 GB, backend+frontend `node_modules`, the Python venv. |
| OS | Verified on Linux. macOS is expected to work the same way; nothing in the install path is Linux-specific. |

What happens with **no provider keys**: the server boots healthy
(`/api/health` 200) and every warehouse surface — trades, cap sheet,
draft board, notebooks, data explorer — works fully, but zero models
are available, so the Ask surface shows its honest "No models are
configured" empty state instead of answers.

Measured timings on a clean install: warehouse fetch ~90 s,
analyst `npm ci` + build ~8 s (warm npm cache; expect 1–2 min cold),
frontend `npm install` ~6 s warm, manifest generation ~10 s,
backend boot-to-healthy ~15 s, frontend dev server ~15 s. Serial
time from clone to a running app is roughly 3–5 minutes dominated
by the warehouse download. Time to first answer once running:
first streaming activity within ~3 s of submitting "What are the
Thunder's four factors this season?", a complete multi-tool cited
answer in roughly 2–4 minutes on the free NVIDIA flash lane
(measured twice on clean installs: 2 min and 3.8 min — the free
lane's queue depth dominates; larger or paid models answer faster
or slower depending on the provider).

### Answer latency: what to expect

**Answers on the free lanes take minutes, not seconds.** This is
inherent, not a misconfiguration: the free-tier models
(`minimax-m3.1-flash`, the nemotron family) run on shared free-tier
capacity that is queued behind everyone else's traffic. Measured on
2026-12-02 across ordinary GM questions on both free NVIDIA lanes:
first activity within seconds, complete cited answers in roughly
2–4 minutes when the lane is healthy — and longer, or a timeout
after the 6-minute server cap, when the lane is saturated (the
backend retries stalled generations; you will see tool activity
pause and resume). Multi-part questions ("compare these players
and build a notebook") take longer than single-fact ones, so simple
first questions answer fastest.

Configure your own provider key in `backend/.env` — any of
the providers below works; paid or low-latency tiers answer faster.
Verified against the runtime
(`backend/analyst/providers.ts`):

| Provider key env var | Notes |
| --- | --- |
| `NVIDIA_NIM_API_KEY` | Free tier available; `NVIDIA_NIM_MODEL` picks the model |
| `GEMINI_API_KEY` | Gemini flash-family models |
| `MISTRAL_API_KEY` | mistral ministral |
| `OPENROUTER_API_KEY` | OpenRouter free-family routes |
| `CEREBRAS_API_KEY` | Cerebras — inference-optimized, low-latency hardware |
| `AMD_API_KEY` | AMD DeepSeek/GLM flash models |

Twelve more providers (groq, agnes, zai, reflection, inception,
novapis, numes, coarena, packet, kilo, seek100m, uvarc) are
supported behind opt-in flags: set the provider key plus
`DIME_ENABLE_<PROVIDER>=true` (e.g. `GROQ_API_KEY` +
`DIME_ENABLE_GROQ=true`). Every provider accepts a
`<PROVIDER>_MODEL` override; the model picker in the composer
switches per conversation. Whichever lane you use, the cited-rows
contract is the same — check the evidence behind any number.

Frontend:

```bash
cd frontend
npm install
NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:8010 npm run dev
```

Open http://localhost:3000 and ask: "What are the Thunder's
four factors this season?"

Ports are explicit environment/CLI configuration. For parallel local
instances, choose a backend `PORT` and a matching frontend backend URL,
and pass the frontend port to Next:

```bash
PORT=8910 CORS_ALLOWED_ORIGINS=http://localhost:3173,http://127.0.0.1:3173 \
  node --env-file=.env analyst/dist/host.js
NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:8910 npm run dev -- --port 3173
```

Frontend contributors: read the [Dime design system](DESIGN.md).
The live component reference is available at `/design-system`.

## Data

The warehouse is a DuckDB file hosted as the private Hugging Face
dataset `mythiix/dime-warehouse`. On backend changes, CI downloads
`warehouse.duckdb` from that dataset, verifies its checksum, and
builds derived tables at image time before pushing
`ghcr.io/mythiipanda/dime-backend:latest`. For local dev,
`./scripts/fetch-data.sh` fetches the current dataset file
(checksum-verified) and exits 1 on failure. Publish an updated
warehouse with `backend/scripts/publish_warehouse.py` after ingest.
The warehouse is the primary source at answer time; on misses, some datasets fall back to live sources (nba_stats, ESPN) where configured, and that fallback can fail or time out.

The current dataset holds 74 tables. A fresh backfill covers
2015-16 through 2024-25 with 330,485 boxscore rows and 40,000
lineup rows. The dataset also carries the historical tables:
RAPTOR, RAPM, shots, advanced stats, on/off splits, clutch
splits, leaders, salaries, zone splits, transactions, and
the `hist_*` tables — player seasons, team seasons and drafts
back to 1946-47, game logs to 1996-97, and shots to 2009-10,
all through 2025-26 where the source reaches. Derived tables
(four factors, draft capital, injury entries, team season
summaries) are rebuilt by `backend/scripts/refresh_warehouse.py`
and published with `backend/scripts/publish_warehouse.py`.

Free-agent planning rows are planning-grade estimates rather than
official future numbers. `backend/scripts/seed_free_agents.py` uses the
official 2026-27 cap and exception amounts as its base and projects the
2027-28 cap season by multiplying each amount by a fixed 1.10 (10%)
growth assumption, then truncating to whole dollars. Those rows carry
`ESTIMATED` and name the target `CAP_SEASON`. Signing validation treats
2026-27 published exception amounts as the fixed values for that season.
For a projected season it prefers the matching warehouse exception
estimates exactly; when they are unavailable it derives an exact rational
cap-growth estimate without nearest-thousand rounding and labels the
result as a non-official projection. Future minimum-salary projections chain
year over year from the published 2023-24 scale through actual caps where
known; intermediate projected caps use the seeded 2027-28 cap and 7% annual
growth thereafter. Each scale entry is rounded half-up to whole dollars before
the next season's adjustment. Half-up rounding is a disclosed projection
convention because the CBA text does not specify half-dollar tie rounding.

## Worktrees

One command creates a ready-to-run worktree at `~/dime-<name>-wt`:

```bash
./scripts/bootstrap_worktree.sh <name> [base-ref] [--skip-npm] [--port N]
```

It copies `backend/.env` and the warehouse files as real copies (symlinked
duckdb files break concurrent hosts), symlinks `backend/.venv` from the main
checkout, builds the analyst host, and preflight-verifies the result. `--port N`
fails fast when the port is occupied; `--skip-npm` skips the Node build.

## Evals and tests

The benchmark pack lives in the private dime-internal repo
at `evals/benchmark-pack/`. It runs 35 scenarios against a
live backend with expected-answer assertions. From a
dime-internal checkout:

```bash
python evals/benchmark-pack/runner.py --url http://127.0.0.1:8010 --out reports/run.json
```

The pytest suite (`backend/tests/`, 218 test files) covers
routing, the pinned lanes, warehouse contracts, and
streaming:

```bash
cd backend
pytest tests/ -q
```

## Contributing

Push backend changes on `dev` and CI builds the backend
image with the warehouse baked in. Run `pytest tests/ -q`
from `backend/` before you open a PR. Deployments go
through `infra/deploy.sh`, which needs `az login` and the
LLM keys in `backend/.env` (pushed as Container App
secrets, never committed).

## License

No license file ships with the repo yet.

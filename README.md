# Dime

Ask NBA questions in plain English. Dime answers from its own basketball
data warehouse — every figure comes out of warehouse rows, the answer
cites them, and you can open the citations to inspect the data yourself.

**Status: beta, actively maintained.** Self-hosted, invite-only while in
beta. Chat is bring-your-own-key: you configure your own LLM provider.

![Dime answering a question with a cited evidence table](assets/readme/analyst-answer.png)

## Why not just ask ChatGPT?

Generic chat models answer NBA questions from memory. The numbers sound
right and are often invented, there are no citations to check, and nothing
computes collective-bargaining-agreement trade legality at all.

Dime is the opposite shape:

- **Every figure is computed, not recalled.** Salaries, cap room, shot
  zones, lineups and on/off splits come out of warehouse rows at answer
  time. Outside the coverage window the answer says so instead of guessing.
- **Every claim is cited.** Citations open the actual source rows behind
  each number.
- **Trade checks are real CBA evaluation.** Salary matching, apron
  restrictions, trade exceptions and hard-cap consequences are computed
  against the 2026-27 rules, not described in generalities.

Proprietary analytics tools have the data but no natural-language
interface; general chat has the interface but no verified data. Dime is
both halves.

## Quickstart

Prerequisites: Node 22.19+, Python 3.12, and [uv](https://docs.astral.sh/uv/) (`curl -LsSf https://astral.sh/uv/install.sh | sh`).

The warehouse lives in the private Hugging Face dataset `mythiix/dime-warehouse`.
Beta access is invite-only: your invite includes a Hugging Face read token
from the project maintainer. Export it as `HF_TOKEN` before fetching;
without one the fetch fails with a 401.

```bash
git clone --depth 1 https://github.com/mythiipanda/dime.git
cd dime
export HF_TOKEN=hf_...   # the read token issued with your beta invite
./scripts/fetch-data.sh
cd backend
uv venv --python 3.12
uv pip install -r requirements.txt
cp .env.example .env     # add at least one LLM provider key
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

Frontend, in a second terminal:

```bash
cd frontend
npm install
NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:8010 npm run dev
```

Open http://localhost:3000 and ask: "Which teams have the most cap
space this summer?"

### What a fresh install needs

Verified end-to-end from a clean clone: the documented path above works
as written and produces a real cited answer.

| Requirement | Detail |
| --- | --- |
| `HF_TOKEN` | Read access to the private `mythiix/dime-warehouse` dataset, issued with your beta invite. The warehouse download is **1.54 GB**, checksum-verified on fetch. |
| One chat provider key | Chat answers need at least one provider you configure yourself. `NVIDIA_NIM`, `GEMINI`, `MISTRAL`, `OPENROUTER`, `INCEPTION`, `REFLECTION` and `TYPESAFE` keys are read from `.env` — `.env.example` lists each with a key-acquisition link. Several providers have free tiers. Gated providers appear in the picker only when both the key and their `DIME_ENABLE_<NAME>=true` flag are set, and any OpenAI-compatible endpoint can join the picker through `DIME_CUSTOM_ENDPOINTS` (see `.env.example`). Key changes apply after restarting the analyst backend. |
| Node | 22.19+; verified working on Node 24. |
| Python / uv | Python 3.12 with `uv` for the virtualenv. |
| Disk | Budget ~4 GB: warehouse 1.54 GB, backend and frontend `node_modules`, the Python venv. |
| OS | Verified on Linux. macOS is expected to work the same way; nothing in the install path is Linux-specific. |

With **no provider keys** the server still boots healthy and every
warehouse surface — trades, cap sheet, draft board, notebooks, data
explorer — works fully; only chat answers need a model.

## What it does

- **Chat that answers with numbers, not vibes.** Ask in plain English;
  the reply streams in with the tables, charts and shot maps behind it,
  each claim cited to source rows.
- **Trade machine and cap tools.** Build trades and check them against
  the 2026-27 apron rules — salary matching, exceptions, hard-cap
  consequences. Walk any team's cap ledger year by year.
- **Current season coverage:** scoring, efficiency, true shooting,
  four factors, on/off splits, clutch numbers, shot zones, lineups,
  rest advantage, head-to-heads, award races.
- **History:** player and team seasons back to 1946-47, game logs,
  shots, possessions, lineups and standings for 2009-10 through 2025-26,
  play-by-play for 2020-21 through 2024-25, RAPTOR back to 1976-77,
  salaries back to 1984-85, draft history back to 1947.
- **Boards, notebooks and sharing.** Pin evidence to boards, build
  notebooks from answers, and share links that render the captured
  artifacts read-only.

## How it works

```
frontend/   Next.js, React, Tailwind. Streams tokens and live tool
            activity over SSE; dark and light themes.
backend/    TypeScript analyst host with a Python data engine over a
            local DuckDB warehouse.
infra/      Azure Container Apps deployment, scale-to-zero.
```

You type a question. The analyst picks its tools, runs them against the
warehouse, and streams back the answer with the source data attached.
Read-only SQL and warehouse schema are the only data access; nothing
writes to the warehouse at answer time. Architecture detail lives in
[ARCHITECTURE.md](ARCHITECTURE.md), the domain glossary in
[GLOSSARY.md](GLOSSARY.md).

## Data

The warehouse is a versioned DuckDB file — 88 tables covering the
current season plus the historical tables listed above, hosted as the
private Hugging Face dataset `mythiix/dime-warehouse`. Derived tables
(four factors, draft capital, injury entries, team season summaries)
are rebuilt and published as new revisions. On misses, some datasets
fall back to live sources where configured; that fallback can fail or
time out, and the answer says when it did.

## What Dime is not

- Not a betting or projection product. Predictions are descriptive
  warehouse reads, not a model you should bet on.
- Not a hosted service. You run it yourself; there is no account system,
  no cloud sync, nothing leaves your machine except the LLM calls you
  configured.
- Not real-time. Data refreshes when a new warehouse revision is
  published, not continuously.

## Development

Contributing guide: [AGENTS.md](AGENTS.md). The design system reference
runs at `/design-system` on a running frontend. Frontend work starts
with [DESIGN.md](DESIGN.md) and [frontend/DESIGN_SYSTEM.md](frontend/DESIGN_SYSTEM.md).

## License

[MIT](LICENSE).

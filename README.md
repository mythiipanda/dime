# Dime

Dime is an open-source NBA analysis workspace for one analyst. Ask the agent to investigate a player, scout a matchup or compare roster moves. Keep the sources, calculations and conclusions in an editable project.

[Watch the agent · 25s](https://mythiipanda.github.io/dime/#harness) · [Review a roster move · 42s](https://mythiipanda.github.io/dime/#walkthrough) · [Run locally](#quickstart) · [Connect a model](#connect-a-model) · [Integrations](INTEGRATIONS.md) · [Architecture](ARCHITECTURE.md)

## Ask the agent

> How much would it cost Boston to pick up all three team options? Show each salary and the total.

[![Gemini 3.8 Flash in Dime returning the three salaries, a $7,818,189 total and four source links. Watch the 25-second recording.](site/public/media/boston-options.png)](https://mythiipanda.github.io/dime/#harness)

Dime queried the included December 2, 2026 contracts with Gemini 3.8 Flash. Baylor Scheierman ($2,744,040), Neemias Queta ($2,667,944) and Jordan Walsh ($2,406,205) add up to **$7,818,189**. Select any of the four amounts in Dime to inspect its row and source revision.

The [recording](https://mythiipanda.github.io/dime/media/boston-options.mp4) skips the wait in a 59-second run and reopens the saved answer. To try the same question, [connect a model](#connect-a-model), create the Boston payroll example below and choose **Boston contracts** in the prompt bar.

## Try a roster decision

**What changes if Boston picks up Jordan Walsh’s team option?** The [dashboard walkthrough](https://mythiipanda.github.io/dime/#walkthrough) uses the same contracts. Changing one option to a signed contract raises listed payroll by **$2,406,205** and reduces the gap to the example tax line by the same amount. These are listed salaries. A final tax calculation requires additional adjustments.

1. Open **Project → Try Boston payroll**. Use the example tax line or set your own spending limit.
2. Choose **Create dashboard**. Open **Notebook** to inspect the SQL behind each result.
3. In **Sources**, open the contracts and choose **Download CSV**. Change Jordan Walsh’s status from `Option` to `Signed` and use **Refresh** to load your edited file. On the dashboard, choose **Review updates**. Compare the saved numbers with the proposed changes before saving them together.
4. **History** restores an earlier version. **Dashboard actions → Download offline snapshot** saves a standalone HTML file that opens without Dime.

<details>
<summary>See the dashboard, notebook and four affected results</summary>

<img src="site/public/media/payroll-workspace.png" alt="Boston's signed salaries, room below the example tax line, largest contracts and three pending options" width="100%">

<img src="assets/readme/notebook.png" alt="The underlying notebook with editable payroll calculations and references to version 2 of the source" width="100%">

<img src="site/public/media/review-updates.png" alt="Dime compares both versions down to the dollar and identifies which results stayed the same" width="100%">

</details>

## Quickstart

Use macOS, Linux or WSL with Node.js 22.19 or newer, npm, [uv](https://docs.astral.sh/uv/) and curl. The launcher prepares Python 3.11 and installs the dependencies on the first run.

```bash
git clone https://github.com/mythiipanda/dime.git
cd dime
./scripts/start.sh
```

Open [your project](http://127.0.0.1:3000/project). The app and analyst host run on your machine. You can import your own files, write SQL, save dashboards and run the Boston example without an account, a model key or the private warehouse.

Stop both processes with Ctrl+C. To change the ports, set `DIME_WEB_PORT` and `DIME_API_PORT` when starting the app. Use the same browser profile and address to reopen saved work. Dime stores the workspace identity in the browser and the project data on the host. See [Security](SECURITY.md) before connecting a model or exposing either server.

### Connect a model

Copy [backend/.env.example](backend/.env.example) to `backend/.env` if you don’t already have one. Set one provider key such as `GEMINI_API_KEY` or `NVIDIA_NIM_API_KEY`, or configure `DIME_CUSTOM_ENDPOINTS` for an OpenAI-compatible endpoint. Restart the launcher, then choose a model in the composer. Provider usage may incur charges.

Ask **“Which contracts account for half the payroll? Show the supporting rows.”** Dime can search your projects, read saved sources and use the current tool selection. It can update notebooks and dashboard pins with version history. You can remove the attached selection before sending. Removing it leaves the underlying project available to the agent.

<details>
<summary>See the assistant beside a dashboard and inspect a salary</summary>

<img src="assets/readme/context.png" alt="A dashboard beside Ask Dime with questions about the active calculations and a removable context attachment" width="100%">

Opening Jordan Walsh’s salary highlights row three of the result from version one of the contract sheet.

<img src="assets/readme/agent.png" alt="Jordan Walsh’s $2,406,205 salary highlighted in the evidence panel with the source name and version" width="100%">

For a warehouse example, see [a previous run answering who led the NBA in assists per game](https://github.com/mythiipanda/dime/blob/a80992e5b106c65d55224d62fa96ca71fc74d64c/assets/readme/agent.png).

</details>

### Run against the warehouse

The maintained [NBA warehouse](https://huggingface.co/datasets/mythiix/dime-warehouse) is private. If you have dataset access, set `HF_TOKEN` in your shell to a Hugging Face read token, stop the local app and run the following from the repository root.

```bash
./scripts/fetch-data.sh
unset HF_TOKEN
./scripts/start.sh --warehouse
```

The download script verifies the published checksum before installing the file. If you already have a compatible DuckDB warehouse, use `DIME_WAREHOUSE=/path/to/warehouse.duckdb ./scripts/start.sh --warehouse`.

## What you can do

| Workflow | With your files | With the NBA warehouse |
| --- | --- | --- |
| Research | Query CSV, TSV and Excel snapshots. Compare results across versions. | Compare players and seasons, inspect shot zones and build metric boards. |
| Scouting | Save notes, selected PDF pages and film links with timecodes. | Review player profiles, lineups, matchup context and draft measurements. |
| Roster moves | Model payroll from a contract sheet and test a spending limit. | Compare the current roster with two trade proposals. Check picks, payroll and rule checks, then save the evidence in a notebook. |

Choose individual sources from Google Sheets, Drive, Slack or Notion. Outbound writes require separate credentials and a confirmation of the destination and content. The [integration guide](INTEGRATIONS.md) covers file limits, refreshes, connection scopes and the local MCP server.

## Data coverage

The maintained warehouse includes 2026–27 data. Player and team seasons go back to 1946–47, draft history to 1947 and salary records to 1984–85. Game logs, shots, possessions, lineups and standings go back to 2009–10, and play-by-play to 2020–21. Coverage varies by table. Use **Tools → Data** to check the seasons in your copy.

## Architecture

The [Next.js client](frontend/) streams questions to the [TypeScript analyst host](backend/analyst/) over `POST /api/v2/chat/stream`. The host runs a Pi agent session with [18 on-demand basketball skills](backend/analyst/skills/), [114 Python tools](backend/analyst/tool-manifest.generated.ts) and project tools for reading evidence, querying sources and editing notebooks.

DuckDB executes read-only queries. The host checks numerical claims against successful tool results and can send unsupported claims back for repair. Unresolved figures stay visible as warnings. See [Architecture](ARCHITECTURE.md), [Surfaces](SURFACES.md) and the [API contract](backend/analyst/http-assets/openapi.json).

## Evaluation and development

[Browser tests](frontend/e2e/README.md) cover streaming, keyboard navigation, source updates, persistence, revision recovery and offline exports. The integration suite runs a real host with a synthetic warehouse. The separate private DAB evaluation harness compares answer quality and supporting evidence on held-out basketball questions.

Read [Contributing](CONTRIBUTING.md) and the [design system](DESIGN.md) before making changes. Pull requests target `dev`.

[MIT license](LICENSE)

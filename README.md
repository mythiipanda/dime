# Dime

Dime is an open-source NBA workspace for analysts and serious fans. Ask a question, check the rows behind the answer and turn the work into a notebook or dashboard. Run it locally in a browser or as a [Mac app](desktop/README.md).

[Watch the agent · 25s](https://mythiipanda.github.io/dime/#harness) · [Model a roster move · 41s](https://mythiipanda.github.io/dime/#walkthrough) · [Web setup](#quickstart) · [Mac build](desktop/README.md) · [Integrations](INTEGRATIONS.md) · [Architecture](ARCHITECTURE.md)

## Ask the agent

> How much would it cost Boston to pick up all three team options? Show each salary and the total.

[![Gemini 3.8 Flash in Dime returning the three salaries, a $7,818,189 total and four source links. Watch the 25-second recording.](site/public/media/boston-options.png)](https://mythiipanda.github.io/dime/#harness)

Dime queried the included December 2, 2026 contracts with Gemini 3.8 Flash. Baylor Scheierman ($2,744,040), Neemias Queta ($2,667,944) and Jordan Walsh ($2,406,205) add up to **$7,818,189**. Select any of the four amounts in Dime to inspect its row and source revision.

The [recording](https://mythiipanda.github.io/dime/media/boston-options.mp4) condenses a 59-second run and reopens the saved answer. On an empty project, **View agent answer** opens that example locally. To ask your own question, [connect a model](#connect-a-model) and choose **Boston contracts** in the prompt bar after trying Payroll.

## Try a roster decision

**What changes if Boston picks up Jordan Walsh’s team option?** The [payroll walkthrough](https://mythiipanda.github.io/dime/#walkthrough) starts from the same contract sheet. You can follow it without a model key or a warehouse.

1. Open **Payroll → Use Boston contracts**. Choose **Options (3)** and include Jordan Walsh.
2. Listed payroll rises from **$190,904,217 to $193,310,422**. That leaves $7,117,578 under the example’s $200,428,000 limit. The calculation covers the salaries you selected. Actual tax charges can also depend on holds, guarantees and other adjustments.
3. Choose **Save dashboard**, name the plan and save. **Reopen plan** returns to the selected contracts. **Notebook** shows the queries behind the results.
4. Choose **Export → This device**. Under **File format**, choose **Excel workbook** for editable tables or **Offline snapshot** for a standalone HTML dashboard.

<details>
<summary>See the plan, notebook and source update review</summary>

<img src="site/public/media/payroll-workspace.png" alt="Payroll planner with Jordan Walsh included and $7,117,578 remaining below the spending limit" width="100%">

<img src="assets/readme/notebook.png" alt="The saved notebook with payroll queries and source versions" width="100%">

To check a revised contract sheet, open its entry in **Sources**, download the CSV, edit it and choose **Refresh**. On the dashboard, **Review updates** compares the affected results before you save them together. **History** keeps the earlier version.

<img src="site/public/media/review-updates.png" alt="The proposed dashboard update shows the exact change in each affected result" width="100%">

</details>

## Study a game

Open **Research → Use Finals box score** to rank the ten starters from Boston vs. Dallas in Game 5 of the 2024 Finals. Switch to **Film notes → Preview Finals plays** to study three plays from the same [NBA game book](https://statsdmz.nba.com/pdfs/20240617/20240617_DALBOS_book.pdf). Choose the plays you want and import them. The titles show the game clock. Each video link opens a separate NBA clip.

<details>
<summary>See the scouting workspace</summary>

<img src="assets/readme/scouting.png" alt="Three plays from the 2024 Finals selected for a scouting notebook, with a source, game clock and video link on the active play" width="100%">

Select plays across searches and choose **Save to notebook**. Each note keeps its source version and video reference. For your own film, use **Open local video** or [import a play log](INTEGRATIONS.md#study-film). For a local video, download the selected notes as timed subtitles.

</details>

## Quickstart

Use macOS, Linux or WSL with a current Node.js 22 or 24 LTS patch, npm, [uv](https://docs.astral.sh/uv/) and curl. The launcher prepares Python 3.11 and installs packages on first use. For a standalone Apple silicon app, follow the [Mac build guide](desktop/README.md).

```bash
git clone https://github.com/mythiipanda/dime.git
cd dime
./scripts/start.sh
```

Open [your project](http://127.0.0.1:3000/project) when the launcher prints the address. The app and analyst host run on your machine. One analyst can import files, query them with SQL and save work without an account. The examples above use this setup.

Stop both processes with Ctrl+C. To change the ports, set `DIME_WEB_PORT` and `DIME_API_PORT` when starting the app. Reopen Dime at the same address in the same browser profile. The host stores projects and source versions. The browser keeps your workspace identity, drafts and some board settings. Export important work before clearing site data. Clearing it can disconnect you from your projects. See [Security](SECURITY.md) before connecting a model or exposing either server.

### Connect a model

Copy [backend/.env.example](backend/.env.example) to `backend/.env` if you don’t already have one. Set one provider key such as `GEMINI_API_KEY` or `NVIDIA_NIM_API_KEY`, or configure `DIME_CUSTOM_ENDPOINTS` for an OpenAI-compatible endpoint. Restart the launcher, then choose a model in the composer. Provider usage may incur charges.

Ask **“Which contracts account for half the payroll? Show the supporting rows.”** Dime can search your projects, read saved sources and use the current tool selection. It can update notebooks and dashboard pins with version history. You can remove the attached selection before sending. Saved project work remains searchable. You can leave a running question and return to its chat. **Stop** cancels a pending turn. Completed edits remain in History.

<details>
<summary>See the assistant beside a dashboard and inspect a salary</summary>

<img src="assets/readme/context.png" alt="A dashboard beside Ask Dime with questions about the active calculations and a removable context attachment" width="100%">

Opening Jordan Walsh’s salary highlights row three of the result from version one of the contract sheet.

<img src="assets/readme/agent.png" alt="Jordan Walsh’s $2,406,205 salary highlighted in the evidence panel with the source name and version" width="100%">

For a warehouse example, see [a previous run answering who led the NBA in assists per game](https://github.com/mythiipanda/dime/blob/a80992e5b106c65d55224d62fa96ca71fc74d64c/assets/readme/agent.png).

</details>

### Run against the warehouse

If you already have a compatible DuckDB warehouse, run `DIME_WAREHOUSE=/path/to/warehouse.duckdb ./scripts/start.sh --warehouse`. You can skip the download.

The maintained [NBA warehouse](https://huggingface.co/datasets/mythiix/dime-warehouse) is private. With access, set `HF_TOKEN` in your shell to a Hugging Face read token, stop the local app and run the following from the repository root.

```bash
./scripts/fetch-data.sh
unset HF_TOKEN DIME_WAREHOUSE
./scripts/start.sh --warehouse
```

The download script checks the published checksum. It always installs into `backend/data/`, regardless of `DIME_WAREHOUSE`. If either existing file differs, it stops before replacing anything. To upgrade, back up `warehouse.duckdb` and `warehouse-runtime.duckdb`, then use `./scripts/fetch-data.sh --replace` in the download step.

## What you can do

| Workflow | With your files | With the NBA warehouse |
| --- | --- | --- |
| Research | Rank, filter and compare rows from CSV, TSV and Excel snapshots. Save the view and review source updates. | Compare players and seasons, inspect shot zones and build metric boards. |
| Scouting | Log local video or links, import plays, select clips and export subtitles. | Review player profiles, lineups, matchup context and draft measurements. |
| Roster moves | Select contracts, test options and save a spending plan. | Compare trade proposals, find salary matches and reorder moves to check the payroll after each step. |

To send only the dashboard, export an offline HTML snapshot. To share the full notebook with someone on the same Dime server, choose **Share full notebook**. The link stays on the version you select until you update it or stop sharing. For reusable queries and layouts without saved results, [download a template](INTEGRATIONS.md#review-an-export).

Choose individual sources from Google Sheets, Drive, Slack or Notion. Outbound writes require separate credentials and a confirmation of the destination and content. The [integration guide](INTEGRATIONS.md) covers file limits, refreshes, connection scopes and the local MCP server.

## Data coverage

The maintained warehouse includes 2026–27 data. Player and team seasons go back to 1946–47, draft history to 1947 and salary records to 1984–85. Game logs, shots, possessions, lineups and standings go back to 2009–10, and play-by-play to 2020–21. Coverage varies by table. Use **NBA tools → Data** to check the seasons in your copy.

## Architecture

The [Next.js client](frontend/) streams questions to the [TypeScript analyst host](backend/analyst/) over `POST /api/v2/chat/stream`. The host runs a Pi agent session with [18 on-demand basketball skills](backend/analyst/skills/), [114 Python tools](backend/analyst/tool-manifest.generated.ts) and project tools for reading evidence, querying sources and editing notebooks.

DuckDB executes read-only analysis queries. The host checks numerical claims against tool results, asks the model to repair unsupported figures and withholds answers that require evidence when no usable result came back. Follow the cited rows and coverage notes when reviewing a decision. See [Architecture](ARCHITECTURE.md), [Surfaces](SURFACES.md) and the [API contract](backend/analyst/http-assets/openapi.json).

## Evaluation and development

[Browser tests](frontend/e2e/README.md) cover streaming, keyboard navigation, source updates, persistence, revision recovery and offline exports. The integration suite runs a real host with a synthetic warehouse. The separate private DAB evaluation harness compares answer quality and supporting evidence on held-out basketball questions.

Read [Contributing](CONTRIBUTING.md) and the [design system](DESIGN.md) before making changes. Pull requests target `dev`.

[MIT license](LICENSE)

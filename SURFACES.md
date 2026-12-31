# Surfaces

The product shell exposes the surfaces below. The navigation registry is `frontend/lib/shell-navigation.ts`; views live in `frontend/components/dime/views/`. Every surface renders at its own dedicated path; team-scoped surfaces carry a `team` URL parameter.

## Project

`/project` opens the active project. Switch projects from the title, start a question, resume a recent item or choose Research, Scouting or Roster moves. With no warehouse, start with a file or the Boston payroll example. Work saved in other projects remains searchable by the assistant.

## Ask

`/ask` streams the response, tool activity, evidence and follow-ups. On a tool page, open Ask beside the current selection. Expanding the conversation keeps its draft and attached selection. Removing an attachment excludes it from the next message. The agent can still look up saved project work.

## Sources

`/sources` keeps [imports and refreshes](INTEGRATIONS.md) with a link back to the original when available. Inspect a revision, copy its pinned table name for SQL or open it in a notebook. Use the latest table name only if a query should follow refreshes automatically.

## Compare

Head-to-head player comparison across seasons, with pinned player-season slots, metric tables, shot-zone breakdowns, and a verdict section. Route `/compare`; selection serializes into the `players` parameter. Implementation: `CompareView.tsx` plus the `compare-*` modules.

## Scout

Prospect and player scouting: factor breakdowns, impact measurements, and edge-scale context for evaluation questions. Route `/scout`; implementation: `ScoutView.tsx` plus the `scout-*` modules.

## Trades

`/trades` compares the current roster with two proposals. Check player and pick terms, payroll, rule outcomes and unresolved inputs. Carry a proposal to Cap or save the comparison in a notebook. `TradesView.tsx` and the `trades/` modules own the editor.

## Cap

One team's cap sheet: the payroll matrix across seasons, holds, exceptions, and apron state, with scenario editing. Route `/cap`; implementation: `CapSheetView.tsx` plus the `cap-*` modules.

## League cap

The league-wide view of team cap positions for a season: payroll, cap space, and apron standing across all thirty teams. Route `/league`; implementation: `LeagueCapView.tsx`.

## Planner

Multi-year roster and cap planning for one team, backed by the cap draft state in `lib/cap-draft`. Route `/planner`; implementation: `PlannerView.tsx` plus the `planner-*` modules.

## Scenarios

The scenario simulator: chained transactions and roster moves evaluated step by step, with payroll and projection panels per step. Route `/scenarios`; implementation: `ScenarioSimulatorView.tsx` plus the `scenario-*` modules.

## Draft

Draft board and prospect evaluation, including draft-night pick tracking. Route `/draft`; implementation: `DraftView.tsx` and `DraftBoardPanel.tsx`.

## Matchups

Opponent preparation: matchup dossiers per team pair, availability context, and game evidence panels. Route `/matchups`; implementation: `MatchupsView.tsx` plus the `Matchup*` modules; dossier state serializes into the `md` parameter.

## History

Historical career exploration: player trajectories across eras, era-adjusted comparisons, leaderboards, and season shape charts. Route `/history`; implementation: `HistoryView.tsx` plus the `history-*` modules; player, season, and pin state serialize into URL parameters.

## Awards

Award race standings and historical winners, sourced from the warehouse awards tables. Route `/awards`; implementation: `AwardsView.tsx` plus the `awards-*` modules.

## Workflows

Repeatable analytical pipelines. Built-in workflow templates ship with the product, and analyst-authored custom workflows can be created, edited, run, and deleted alongside them. Route `/workflows`; implementation: `WorkflowsPanel.tsx`, `WorkflowEditor.tsx`, and `WorkflowTemplates.tsx`.

## Boards

Curated metric boards: ranked player tables with pins, saved per owner and shareable. Route `/boards`; implementation: `BoardsPanel.tsx`, `ComparisonBoards.tsx`, and `SavedBoards.tsx`.

## Notebooks

`/notebooks` combines notes, SQL, Ask and evidence from the other tools. Pin a result to the dashboard. Choose History to inspect or restore an earlier version. A failed calculation keeps the error visible and excludes the old value from the current answer.

## Dashboards

`/dashboards?nb=<id>` shows the selected notebook’s pinned metrics, charts and tables. Open the notebook to edit a calculation. When an imported source changes, review the affected results before saving them in one revision. Download a standalone HTML snapshot or export a table as CSV.

## Data

The warehouse browser: the table catalog, per-table provenance, and direct row inspection. Route `/data`; implementation: `WarehouseView.tsx` plus the `warehouse/` modules.

## Home under Tools

The morning page shows the day's games, recent results, and standings context for a followed team. Route `/today`; implementation: `MorningPage.tsx`, backed by the `/morning` endpoint.

## Library

`/library` brings together chats, notebooks, sources, analyses and boards. Filter by type or find an archived item. Opening an item returns to its original project.

## Shared views

`/s/` opens read-only shares. Only selected evidence belongs in a share. Keep workspace identifiers, private source rows and raw tool payloads out of the recipient’s view. Sharing requires a reachable host. Use an offline snapshot to send a dashboard without exposing a server.

## Mobile shell

The shell adapts to narrow widths through `components/shell/useMobileNavigation.ts` and `DimeShell.tsx`: navigation collapses into a mobile pattern, and surfaces keep their functionality at phone widths.

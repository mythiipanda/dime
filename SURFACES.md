# Surfaces

The product shell exposes the surfaces below. The navigation registry is `frontend/lib/shell-navigation.ts`; views live in `frontend/components/dime/views/`. Every surface renders at its own dedicated path; team-scoped surfaces carry a `team` URL parameter.

## Project

`/project` opens the active project. Switch projects from the title, start a question, resume a recent item or choose Research, Scouting or Roster moves. Without a warehouse, try the Finals box score, a set of three linked plays or the Boston payroll example. An empty project also offers the recorded agent answer. Work saved in other projects remains searchable by the assistant.

## Ask

`/ask` streams the response, tool activity, evidence and follow-ups. On a tool page, open Ask beside the current selection. Expanding the conversation keeps its draft and attached selection. Removing an attachment excludes it from the next message. The agent can still look up saved project work. Leave a conversation while the agent runs and return to read the result. Use Stop to cancel a pending run.

## Sources

`/sources` keeps [imports and refreshes](INTEGRATIONS.md) with a link back to the original when available. Inspect a revision, copy its pinned table name for SQL or open it in a notebook. Use the latest table name only if a query should follow refreshes automatically.

## Compare

Research (`/compare`) ranks and filters spreadsheet rows, compares selected players and saves the view to a dashboard. `SpreadsheetWorkspace.tsx` opens a versioned source. With NBA data, `CompareView.tsx` adds player-season slots, metric tables and shot zones. The `players` parameter preserves the selection.

## Scout

Film notes (`/scout`) pair observations with linked or local video. `FilmRoom.tsx` handles play logs, selected clips and notebook capture. `FilmPlayer.tsx` handles playback and timed subtitles. With NBA data, `ScoutView.tsx` adds player and prospect evaluation. See [Study film](INTEGRATIONS.md#study-film).

## Trades

`/trades` compares the current roster with two proposals. Check player and pick terms, payroll, rule outcomes and unresolved inputs. Salary matches preview the entire outgoing package. Review what changes before applying a replacement. Carry a proposal to Cap or save the comparison in a notebook. `TradesView.tsx` and the `trades/` modules own the editor.

## Cap

Payroll (`/cap`) maps contract columns and salary units, lets the analyst select contracts, and compares the total with a spending limit. Reopen a saved plan from its dashboard. With the warehouse, `CapSheetView.tsx` models a team’s multi-season payroll, holds, exceptions and apron state.

## League cap

The league-wide view of team cap positions for a season: payroll, cap space, and apron standing across all thirty teams. Route `/league`; implementation: `LeagueCapView.tsx`.

## Planner

Multi-year roster and cap planning for one team, backed by the cap draft state in `lib/cap-draft`. Route `/planner`; implementation: `PlannerView.tsx` plus the `planner-*` modules.

## Scenarios

`/scenarios` evaluates a sequence of roster moves. Edit or reorder a step to check its effect on the remaining roster, payroll and projections. `ScenarioSimulatorView.tsx` keeps the draft and `scenario-trajectory.tsx` presents the results.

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

`/dashboards?nb=<id>` shows the selected notebook’s pinned metrics, charts and tables. Open the notebook to edit a calculation. When an imported source changes, review the affected results before saving them in one revision. Export a standalone HTML snapshot, Excel workbook or Markdown file. Use CSV for an individual table.

## Data

The warehouse browser: the table catalog, per-table provenance, and direct row inspection. Route `/data`; implementation: `WarehouseView.tsx` plus the `warehouse/` modules.

## Home under Tools

The morning page shows the day's games, recent results, and standings context for a followed team. Route `/today`; implementation: `MorningPage.tsx`, backed by the `/morning` endpoint.

## Library

`/library` brings together chats, notebooks, sources, analyses and boards. Filter by type or find an archived item. Opening an item returns to its original project.

## Shared views

`/s/` opens read-only snapshots. A notebook link shows the pinned dashboard first, then the remaining cells. A reader can copy that version. An owner duplicating the notebook gets the latest saved edits. Original files and local source links stay in the owner’s project.

To publish a notebook, send its `expected_revision` and `expected_shared_version_seq` (null for a new link) to `POST /api/objects/{object_id}/pin-share`. A read token alone cannot open a private notebook. To retire the link, use `DELETE` on the same route with `expected_shared_version_seq` in the query. Use an offline export for a dashboard-only copy or when the recipient cannot reach Dime.

## Mobile shell

The shell adapts to narrow widths through `components/shell/useMobileNavigation.ts` and `DimeShell.tsx`: navigation collapses into a mobile pattern, and surfaces keep their functionality at phone widths.

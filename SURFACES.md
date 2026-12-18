# Surfaces

The product shell exposes the surfaces below. The navigation registry is `frontend/lib/shell-navigation.ts`; views live in `frontend/components/dime/views/`. Every surface renders at its own dedicated path; team-scoped surfaces carry a `team` URL parameter.

## Ask

The conversational analyst. Each question runs against the warehouse through the domain platform layer, and answers stream back with structured artifacts and source rows. Route `/ask`; thread state keys the conversation.

## Compare

Head-to-head player comparison across seasons, with pinned player-season slots, metric tables, shot-zone breakdowns, and a verdict section. Route `/compare`; selection serializes into the `players` parameter. Implementation: `CompareView.tsx` plus the `compare-*` modules.

## Scout

Prospect and player scouting: factor breakdowns, impact measurements, and edge-scale context for evaluation questions. Route `/scout`; implementation: `ScoutView.tsx` plus the `scout-*` modules.

## Trades

The trade machine. Multi-team constructions validate against CBA salary-matching rules and hand off to the cap surface through `lib/cap-handoff`. Route `/trades`; implementation: `TradesView.tsx` plus the `trades/` modules.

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

Multi-cell analysis notebooks mixing SQL execution with analyst assistance, saved and shareable. Route `/notebooks`; implementation: `NotebooksPanel.tsx`.

## Data

The warehouse browser: the table catalog, per-table provenance, and direct row inspection. Route `/data`; implementation: `WarehouseView.tsx` plus the `warehouse/` modules.

## Home

The morning page: the day's games, recent results, and standings context for a followed team. Route `/today`; implementation: `MorningPage.tsx`, backed by the `/morning` endpoint.

## Library

Saved briefs and reports generated from ask threads, organized per owner. Route `/library`; implementation: the `briefs` tab of the shell.

## Shared views

Every shareable artifact surface has a read-only shared counterpart (`Shared*View.tsx`) rendered under `/s/`, so recipients without the owner token see the same content.

## Mobile shell

The shell adapts to narrow widths through `components/shell/useMobileNavigation.ts` and `DimeShell.tsx`: navigation collapses into a mobile pattern, and surfaces keep their functionality at phone widths.

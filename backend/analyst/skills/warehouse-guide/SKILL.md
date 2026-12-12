---
name: warehouse-guide
description: What each warehouse table can and cannot answer — cap/salary, injuries, combine, tracking, hustle, PBP, on-off, draft, standings and schedule — so coverage gaps route to the right table instead of retries or fabricated numbers.
---

# Warehouse Table Guide

Use this guide when a coverage gap, usage error, or schema question arises: find the table that actually holds the answer, check its grain and coverage below, then `warehouse_schema` for exact columns before `sql_exec`. If a table is listed as missing or thin, say the data is unavailable — do not substitute a different season or invent the figure.

A requested metric or dataset may not exist in the warehouse at all (for example a proprietary tracking metric the warehouse never ingested). The correct answer then is the verdict itself: state that the metric does not exist in the warehouse, and back the verdict with the verification evidence — the tables and columns you checked via `warehouse_schema`/`sql_exec`, and the closest related tables that do exist. That verdict, with its evidence, is a complete honest answer. Never substitute proxies (nearest boxscore stats, invented composites) and never narrate the submission instead of writing the verdict.

## Canonical spelling and grain

- `_season` is the season string (`'2025-26'`) on most `silver_*` tables; `silver_hist_*` uses `_season` too but some legacy columns use a start-year int. Confirm on the table itself via `warehouse_schema`.
- `_source`/`_fetched_at`/`_entity` are provenance columns — ignore them in analysis; check `_source` only when diagnosing stale data.
- Two row-encodings recur: uppercase-sport columns (`PLAYER_NAME`, `TEAM_ABBREVIATION`) on API-shaped tables vs lowercase snake_case on curated tables. Never assume one spelling.
- Identity-row SQL should select the entity ids beside display labels whenever the table carries them: `player_id`/`PLAYER_ID` beside `player_name`/`PLAYER`, and `team_id`/`TEAM_ID` beside team names or abbreviations. Keep those id columns in the final result even when prose does not mention them; table renderers use them for player headshots and team color dots. Do not invent or join-fill ids for people or teams the source table does not identify.

## Season alignment — the wrong-column trap

The in-world current season is 2026-27, and analyst asks routinely name a forward season (2027-28, 2028-29). Salary and cap tables carry the forward data as separate season-tagged columns or rows, so the season is a column/row choice inside one table — not a filter the table applies for you. When the question names a season, the query must select the column or row for THAT season, and the answer must come from it.

The measured failure pattern: asked "Booker's 2027-28 salary", the query selects `SALARY_2026_27` (or no season-tagged column at all) and the answer reports the current-season figure for a forward-season question. The correct value was in the warehouse the whole time — the wrong column was picked. The same shape hits cap lines: asked the "projected 2027-28 second apron", the answer cites the 2026-27 apron_2 from `silver_cap_history`, which never carries future seasons. Before finalizing, compare the season in the question against the season of every figure in the answer; a mismatch must be deliberate and disclosed in the prose, never silent.

## Cap, contracts & roster

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_cap_room` | Projected room, committed salary, holds, and projected cap/tax/apron1/apron2 per `CAP_SEASON`. Coverage is the forward projection season (currently only `CAP_SEASON='2027-28'`) — this is THE source for any forward-season cap/tax/apron line or committed-salary figure, and `PROJECTED_APRON1`/`PROJECTED_APRON2` here are the only warehoused forward apron values. Current-season lines are not here — those are `silver_cap_history`. | Exact live cap-sheet minutiae (trade exceptions, stretch math). |
| `silver_cap_players` | Per-player team salary, contract type, options, guaranteed — cap-sheet rows only, narrower coverage than silver_salaries. | Historical salary; league-average contract distributions. |
| `silver_salaries` | The complete player-salary table — one row per player with TEAM and season-tagged columns `SALARY_2025_26` through `SALARY_2031_32`, each season paired with an `OPTION_<season>` flag column (`OPTION_2027_28` marks player/team option years). 2026-27 is the current season, so `SALARY_2026_27` is this year and `SALARY_2027_28` onward are the forward years. This is the table for trade matching-band math, salary lookups, and any current-or-forward salary figure. SEASON-COLUMN TRAP: a question naming 2027-28 is answered by selecting `SALARY_2027_28` verbatim — never by the nearer `SALARY_2026_27` column, and when the ask mentions an option year, select the matching `OPTION_<season>` column in the same query. | Contract-type/option detail (use silver_cap_players/silver_contracts); historical salaries before 2022 (use silver_hist_salaries). |
| `silver_contracts` | Contract rows: options, qualifying offers, two-way flags. | Dead-cap after waives; extension rule checks. |
| `silver_free_agents` | FA pool by year with type, prior salary, hold estimate. | Bird-rights details; market predictions beyond hold anchor. |
| `silver_rosters` | Current roster membership. | Historical rosters (use `silver_boxscores`/`silver_hist_gamelogs` for who played). |
| `silver_transactions` | Executed moves with dates. | Rumors, agreed-but-unofficial deals. |

| `silver_hist_salaries` | Historical player salaries 1984-85 through 2020-21: PLAYER_NAME/PLAYER_ID, TEAM_ABBREVIATION, SALARY in dollars per season year, one row per player-team-season. SEASON_YEAR is the season start year integer and `_season` the per-row season label — either filters. Coverage ends 2020-21 — later salaries live in `silver_salaries`. | Current/recent contracts (use `silver_salaries`); cap-hold or exception detail. |

## Injuries & availability

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_injury_entries` | Per-entry injury reports: status, injury, return estimate, report date. | Games actually missed (join to boxscores/gamelogs for that). |
| `silver_injuries` | Player-level injury payloads by person. | Team-level inactive lists per game — use `silver_playoff_inactive` or boxscore DNPs. |

## Draft & prospects

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_draft_boards` | Stored board orders (ESPN, etc.) with measurements per prospect; `_season` is the draft class year ('2027'), not a YYYY-YY season label. | "Consensus" beyond the boards actually ingested. |
| `silver_prospect_stats` | Recent-class counting stats; `_season` is the class year ('2027'), not a YYYY-YY season label. The table's ENTIRE column set is PLAYER_NAME, TEAM, GP, PTS, REB, AST, TS_PCT, USG — there are no fg_pct/three_p_pct/ft_pct/min/stl/blk columns and no school or draft_class aliases: write the query against exactly these uppercase names on the first attempt. | Full historical college data; defense/film traits. |
| `silver_combine` | ~72-column anthropometrics, one row per measured prospect per `_season` — which here is the combine class year ('2025'), not a YYYY-YY season label. Key columns: PLAYER_NAME, POSITION, HEIGHT_WO_SHOES, HEIGHT_W_SHOES, WINGSPAN, STANDING_REACH, BODY_FAT_PCT, HAND_LENGTH, HAND_WIDTH. | Shooting drills context; position-group percentiles need computing in SQL. |
| `silver_future_picks` | Traded picks: owner, protection, conditional status, summary text. | Pick odds before standings resolve; swap-conveyance needs scenario logic. |
| `silver_draft_value_curve` | Expected value by slot for trade math. | Class-depth adjustment — pair with `silver_hist_draft` outcomes. |
| `silver_hist_draft` | Historical draft results by pick — one row per pick, `_season` IS the draft season, covering drafts 1996-97 through the most recent completed draft. `ORGANIZATION_TYPE` carries the pre-draft pipeline bucket (College/University, Other Team/Club, High School, blank). | Prospect-level college profiles; drafts after 2023-24 — the window ends there, disclose the boundary rather than completing recent drafts from memory. |

## Player tracking & hustle

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_tracking_pt_stats` | Player-tracking aggregates: catch-shoot, pull-up, drives, touches, passes by player. | Possession-level sequencing (use `silver_hist_possessions`/`silver_hist_pbp`). |
| `silver_tracking_pt_shot` | Defender-distance shot splits (tight/open/wide-open) per player. | Shot-maker quality vs shot difficulty fully decomposed. |
| `silver_tracking_pt_defend` | Closest-defender rows: defended FGA, D_FG%, normal FG%, +/- diff. | Scheme attribution; help rotations. |
| `silver_hustle_player` / `silver_hustle_team` | Deflections, charges, contested shots, loose balls, screen assists. | Non-hustle defensive value (pair with impact tables). |
| `silver_hist_hustle` | Multi-season hustle rows at player-season grain. | Playoff hustle (coverage is regular-season rows). |

## Play-by-play, stints & on/off

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_hist_pbp` | Event-level plays: clock, action, shooter, shot result/distance, coordinates. | Lineups on floor per event — join `silver_hist_possessions`/`silver_stints`. |
| `silver_hist_possessions` | One row per possession 2009-10 through the latest completed season: `offense_team_id`/`defense_team_id`, `points` scored on the possession, `possession_start_type`, lineup columns `off_player_1..5`/`def_player_1..5` (player ids of the five on floor). Traps: `count_as_possession` is TEXT `'true'`/`'false'`, never boolean — filter `count_as_possession='true'`; garbage time is the integer flag `garbage` (0/1, there is no is_garbage_time column) — clean possessions are `garbage=0 AND count_as_possession='true'`; `season` is the integer end-year while `_season` is the label. Team ratings: `100.0*SUM(points)/COUNT(*)` grouped by offense_team_id (defense ratings the same on defense_team_id) — join `silver_team_ratings` only for team names. Player on/off and WOWY splits test membership with `<id> IN (off_player_1,off_player_2,off_player_3,off_player_4,off_player_5)` (or def_) per possession — never approximate from minutes; OFF states mean the id appears in NEITHER lineup column set. | Shot-by-shot detail (join `silver_hist_pbp`). |
| `silver_stints` | Lineup stints per game: in/out clock, duration, player ids in `home_player_1..5`/`away_player_1..5`, score in/out, `poss_start`/`poss_end` counters — the source for multi-player on/off splits the pre-aggregated tables don't carry. Season filtering uses the `_season` STRING LABEL verbatim (`WHERE _season='2024-25'`) — there is no bare `season` column and `_season` is never an integer year. Methodology: one row per TEAM per stint (UNION ALL home and away perspectives), team points are the score swing from that team's side, membership tests run against the five player columns of the team's own side, and a four-way split is a GROUP BY over two membership booleans. Possession scale: `poss_home`/`poss_away` count the team's OWN possessions within the stint — the correct per-100 denominator is `poss_home` on home rows and `poss_away` on away rows. Bare `poss_end - poss_start` counts GAME possessions (both teams) and yields half-scale numbers that are NOT conventional per-100 ratings — never use it as the denominator. | Single-player on/off ratings — use `silver_on_off_derived`/`silver_wowy_derived`; five-man lineup ratings — use `silver_hist_lineups`. |
| `silver_on_off` | Raw pivot-schema single-player split surface: one row per Stat per `_entity` — `_season`, `_entity='player:<id>'`, `Stat`, and quoted `'On'`/`'Off'`/`'On-Off'` columns. Prefer `silver_on_off_derived` when the needed team-performance rate exists there; query this raw pivot only for pivot-only stats such as TS%, eFG%, and assist share. | Multi-player or four-way splits (use silver_stints/silver_wowy_derived); league-wide leaderboards. |
| `silver_on_off_derived` | Canonical typed on/off surface: one row per player-season-team (player_id, team) with ~89 team-performance stats as `<slug>_on` / `<slug>_off` / `<slug>_diff` DOUBLE triples — pts_per_100_possessions_diff is the on/off net-rating swing, `_def`-suffixed slugs are defensive. Rates only — no minutes columns; join silver_wowy_derived on (_season, player_id) for on_minutes context. | Raw counting stats and minutes splits (use silver_wowy_derived); per-game granularity. |
| `silver_wowy_derived` | Canonical pre-aggregated WOWY/on-off surface: one row per player-season (`_season`, player_id, player_name, team_id) with games_on, games_played, on_minutes, on_net_per48, off_net_per48, and wowy_diff_per48 (team net per 48 with the player on minus off — positive is good). Covers 2009-10 through 2025-26; current-season 2026-27 is absent because stint coverage lags — that is a coverage lag, not missing data to retry. Use this table for any WOWY/on-off ask; always filter on on_minutes — tiny-minute players produce extreme noise values. | Anything per-game or per-stint granularity (use `silver_stints`); 2026-27 rows. |
| `silver_wowy` | Raw unparsed JSON blobs — do not use; query `silver_wowy_derived` instead. | Everything — superseded by `silver_wowy_derived`. |
| `silver_hist_lineups` | Five-man unit season aggregates — MULTIPLICATIVE GRAIN TRAP: each lineup appears once per `measure_type` (usage/advanced/scoring/defense/opponent/misc) × `per_mode` (pergame/totals) combination, so unfiltered aggregation inflates minutes and counting stats up to ~7-12x (verified: BOS 2025-26 naive 3816 min vs true 545). The canonical counting slice is `measure_type='advanced' AND per_mode='totals'` — filter both plus `season_type='regular-season'` before aggregating, and count lineups with `COUNT(DISTINCT group_id)`. Lowercase columns: group_id/group_name, team_abbreviation, min/poss, net_rating/def_rating. | Per-game lineup minutes (use `silver_stints`). |
| `silver_lineups` | Lineup dashboard rows 2015-16 through 2026-27: MULTIPLEXED by `GROUP_SET` (lineup sizes and groupings share one table — always filter GROUP_SET, and within it the player-count variant you want, or rows mix units). Uppercase columns: GROUP_ID/GROUP_NAME, TEAM_ABBREVIATION, GP/W/L/W_PCT, MIN, counting stats. | Season-aggregate five-man analysis without GROUP_SET noise — use `silver_hist_lineups`; per-game granularity — `silver_stints`. |

## Shots, zones & playtypes

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_shots` / `silver_hist_shots` | Player shot events, one row per attempt: `shot_result` Made/Missed, `shot_value` 2/3, `shot_distance` feet, `x_legacy`/`y_legacy` court geometry in tenths of feet, `sub_type` carries the shot-type detail (Jump Shot, Driving Layup Shot, Alley Oop Dunk Shot… — `action_type` is only the generic Made/Missed Shot), `_season` label, game_id prefixes 002 regular season / 004 playoffs. Filter regular season with `SUBSTR(game_id,1,3)='002'`. Rim rate traps: some 3PT rows carry bogus small distances, so rim attempts are `shot_value=2 AND shot_distance<=4`, never distance alone. `silver_shots` (current season, uppercase NBA columns) carries DUPLICATE shot-event rows for some players/games — dedupe by `(GAME_ID, GAME_EVENT_ID)` before any aggregation or counting stats double (verified: LeBron 2025-26 raw 1838 rows vs 919 unique). Position-pool shot cuts join `silver_boxscores` for position (game-level rows — pool semantics per the position note below) and aggregate `SUM` per player. | Playtype tags (spot-up, P&R ball-handler) — use playtype tables. |
| `silver_zone_splits` | Player/team shooting by the five warehouse zones (0-3ft, 3-10ft, 10-16ft, 16ft-3P, 3P). Columns: PLAYER_ID, ZONE, FGA, FGM, FGA_PCT (the zone's attempt share), FG_PCT — one row per player-season-zone. | Below-zone distance detail (query shots). |
| Playtype PPP/frequency (spot-up, P&R ball-handler) | Route playtype asks to the named tool `get_playtype_profile` — it reads `silver_playtypes` (Synergy rows keyed by `_season`/`subject_kind`/`side`/`subject_id`: `poss_pct` frequency share, `ppp`, `percentile`, `gp`, `poss` per play type) when the table is seeded and falls back internally to the possession-start-type proxy for team offense; probe the table directly with sql_exec for population-wide cuts. If the table is absent or the subject returns no rows, the sanctioned proxy — PPP splits by `possession_start_type` in `silver_hist_possessions` (per team: `1.0*SUM(points)/COUNT(*)` grouped by start type, regular season `SUBSTR(game_id,1,3)='002'`). `OffMadeShot` is the halfcourt proxy (possessions beginning after an opponent make), `OffLiveBallTurnover`/`OffMissedShot` are the transition-ish proxies. Never stop at the bare unavailability verdict when the proxy answers the basketball question underneath. | `silver_playtype_profile` does not exist as a table either — it is a named tool, not a table. |
| `silver_clutch` | Clutch-window stats — filter `GROUP_SET='Players'` for player rows (the table multiplexes group sets; without the filter the player pool reads near-empty). | Custom time-window filters (compute from `silver_hist_pbp`/`silver_stints`). |

## Impact, ratings & four factors

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_rapm` | Raw regularized plus-minus: one row per player (player_id, name, rapm, possessions) for the latest possessions-covered season only. | Prior seasons; blended priors (use `silver_rapm_prior`). |
| `silver_impact` | BPM, OBPM, DBPM, VORP, WS/WS48 per player-season (uppercase PLAYER_NAME/TEAM columns), 2021-22 through 2024-25. | Current seasons — use `silver_player_impact` for Floorprint impact. |
| `silver_player_impact` | Floorprint player impact: one row per player-season keyed by lowercase `player_id` + `_season`. `floorprint`, `floorprint_offense`, `floorprint_defense`, `floorprint_box` and `floorprint_lineup` are points per 100 possessions versus an average player; positive defense is good. `lineup_reliability` is 0-1 shrinkage reliability, `minutes`/`possessions` are sample context, and `lineup_component_source` distinguishes `possession_rapm` from the noisier current-season `onoff_proxy`; caveat low reliability or few minutes instead of treating the estimate as settled. | Official plus-minus, award outcomes, or precise low-minute claims without the reliability caveat. |
| `silver_raptor_player` / `silver_raptor_team` | Historical RAPTOR/PREDATOR ratings and WAR per player — the season column is `SEASON` as a start-year integer (1977 through 2022), not `_season`. | Current seasons — ingest ends at start-year 2022. |
| `silver_four_factors_team` | Team four-factors per season: EFG_PCT, TOV_PCT, ORB_PCT, FT_RATE plus opponent counterparts, keyed by TEAM + `_season`, 2025-26 and 2026-27. | Historical four-factors before 2025-26. |
| `silver_four_factors` | Per-player on/off four-factor results at player grain (rows keyed by `_entity` = 'player:<id>'), the warehouse cache backing `get_four_factors` — coverage grows lazily as the tool is called, so a missing player means not-yet-cached, not absent data. | Team-level season four-factors — that is `silver_four_factors_team`, a different grain answering different questions. |

## Game logs & team games

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_player_gamelogs` | Per-player game lines (MIN, PTS, REB, AST, PLUS_MINUS, uppercase columns) for 2024-25 onward. | Older game logs — use `silver_hist_gamelogs`. |
| `silver_hist_gamelogs` | TEAM-game rows, one per team per game, 1996-97 through current: `wl` (W/L), full counting stats (`fgm`/`fga`/`fg3m`/`fta`/`tov`/`oreb`/`reb`/`ast`/`stl`/`blk`/`pts`, lowercase), `matchup`, `season_type`. THE source for team-level win/loss diagnostics, pooled shooting/turnover splits by outcome, and any team game log before 2021-22. Filter regular season with `SUBSTR(game_id,1,3)='002'`; group by `wl` for outcome splits. Never reconstruct team games from `silver_boxscores` — those are player rows and pooling them miscounts games. | Player-level lines (use `silver_player_gamelogs`); playoff rows — filter `season_type` or game_id prefix. |
| `silver_playoff_gamelogs` | Per-player playoff game lines, 2010-11 through 2025-26: uppercase NBA columns (`Player_ID`, `Game_ID`, `MIN`, `PTS`, `FGM`, `FGA`, `FG3M`, `FG3A`, `FTM`, `FTA`, `REB`, `AST`), one row per player per playoff game, `_season` labels the playoff season. Playoff-series or playoff-run totals are aggregations: `SUM(PTS)/COUNT(DISTINCT Game_ID)` for per-game, `SUM(FTM)`-style for counting stats — compose in ONE grouped query; do not probe column names one at a time, they are the standard uppercase NBA boxscore set. | Regular-season games. |
| `silver_playoffs` | Team-level playoff game results (TEAM_ID, GAME_ID, MATCHUP, PTS, plus/minus) for 2025-26. | Player lines — use `silver_playoff_gamelogs`. |
| `silver_bbref_gamelogs_2024_25` | Basketball-Reference per-player game lines for the 2024-25 season only (uppercase NBA columns: Player_ID, Game_ID, MIN, FGM/FGA/FG3M/FTM/FTA counting stats, WL) — the bbref cross-check source for reconciliation asks about that season. Single-season table; `_season` is always '2024-25'. | Any other season (use `silver_hist_gamelogs`/`silver_player_gamelogs`). |
| `silver_team_games` | Team game results with shooting splits, 2021-22 onward. | Player-level lines (use `silver_player_gamelogs`). |
| `silver_boxscores` | Per-player-per-game boxscores for 2015-16 through the in-progress season; recent seasons accrue incrementally, so verify game counts before season-total analysis. THE source for player-game availability/appearance analysis: which games a player appeared in, per-game `minutes`/`points` (camelCase columns: `teamTricode`, `minutes`, `fieldGoalsMade`, `points`; `PLAYER_ID`/`GAME_ID`/`TEAM_ID` uppercase). Win-rate-with/without-player analysis: aggregate team points per game for outcomes, player appearances for with/without splits. Also carries the game-level `position` column (G/F/C, lowercase) — the warehouse's only position listing. Never derive game outcomes from pbp score text — boxscores already carry every game's points. | Current-season rows; the advanced ADV_ columns (use `silver_boxscores_ext`). |
| `silver_boxscores_ext` | Extended per-player-per-game boxscores including ADV_ advanced columns (offensive/defensive rating, pace, pie) covering 2015-16 through the in-progress season — large table, always filter by season/game. | Anything needing playtype tags or possession context. |

## Cap history & league financials

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_cap_history` | League cap/tax/apron lines by season: season, season_label, salary_cap, luxury_tax, apron_1, apron_2, max-salary tier percentages, cba_era — one row per season at league grain; `_season` is the per-row season label and filters normally. Coverage ends at the current season 2026-27 — there are no forward-season rows here, so a "projected 2027-28 cap/tax/apron" ask resolves in `silver_cap_room` (`PROJECTED_CAP`/`PROJECTED_TAX`/`PROJECTED_APRON1`/`PROJECTED_APRON2` at `CAP_SEASON='2027-28'`), never by substituting the 2026-27 line. | Team-level cap positions (use `silver_cap_room`/`silver_cap_players`). |

| `silver_rapm_prior` | Player RAPM prior values by season 2021-22 through 2024-25: lowercase `player_id`/`name`/`rapm`/`possessions`, one row per player-season — a prior input for lineup/impact modeling, not a current-rating surface. | Anything current-season (ends 2024-25); per-game impact. |

## Award voting & category leaderboards

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_bbref_awards` | Historical award voting: SEASON, AWARD, RANK, PLAYER, POINTS_WON, AWARD_SHARE, VOTES_FIRST — 1976-77 onward. | Winners before 1976-77; current-season projections. |
| `silver_leaders_pts` / `silver_leaders_reb` / `silver_leaders_ast` / `silver_leaders_stl` / `silver_leaders_blk` / `silver_leaders_dreb` / `silver_leaders_fg_pct` / `silver_leaders_ft_pct` / `silver_leaders_fta` | Per-category season leaderboards: one row per player per season, uppercase columns (RANK, PLAYER, TEAM, GP, MIN plus the category stat), seasons as `_season` labels. Coverage is irregular per category and per season — pts carries 2019-20..2022-23 plus 2024-25+ but 2023-24 is absent, reb/ast/stl/blk start 2024-25, dreb and fg_pct narrower still, and coverage shifts as the warehouse refreshes. Never assume a season exists: check `SELECT DISTINCT _season` first, and when the season is absent pivot to `silver_hist_player_seasons` (per-game rates, full history) rather than surrendering or answering from memory — the leaders tables are conveniences, not the canonical source. ft_pct/fta carry only the current season. | Custom per-game floors or blends — compute from `silver_hist_player_seasons` instead. |
| `silver_hist_player_seasons` | Per-player-per-season shooting/counting lines for historical seasons — IMPORTANT GRAIN: counting stats (fg3m/fg3a/fgm/fga/ftm/fta) are PER-GAME rates, not season totals, so a season-volume threshold like "FG3A >= 40" means `fg3a * gp >= 40` and season totals are `rate * gp`; keyed by player_id + `_season` with lowercase columns. | Per-possession or playtype detail — use the shot/pbp tables. |

## Seasons, standings & schedule

| Table | Can answer | Cannot answer |
|---|---|---|
| `silver_player_season` | Current/recent-season per-game counting lines: PPG/RPG/APG/SPG/BPG, MPG, GP/GS, AGE, TEAM, FG_PCT/FG3_PCT/FT_PCT/TS_PCT, keyed by PLAYER_ID + `_season`. TS-only current scoring-efficiency screens (PPG with TS_PCT cutoffs, ranks, percentiles, comparisons) are one aggregate query over this table. | Usage and impact columns — USG_PCT/ratings/other advanced-only columns are not here; use `silver_advanced` when the screen needs them. |
| `silver_advanced` | Season usage/impact metrics per player: USG_PCT, OFF/DEF/NET_RATING, AST_PCT, REB_PCT, EFG_PCT — join to `silver_player_season` on PLAYER_ID + `_season` (same-season rows only) when a screen mixes those columns with production or TS_PCT. Mixed efficiency+usage/ratings screens are ALWAYS this join, one grouped query. | Shot locations, playtypes, salary — those live in their own tables. |
| `silver_team_ratings` | Team-season advanced ratings 2015-16 through 2026-27 including current: uppercase columns (TEAM_ID, GP, W/L/W_PCT, OFF_RATING/DEF_RATING/NET_RATING plus E_-prefixed estimated variants, pace and four factors), one row per team per season, `_season` label. For multi-season league-wide correlation use `silver_hist_team_seasons` instead (longer coverage, lowercase). | Player-level ratings (use `silver_advanced`); pre-2015 history. |
| `silver_hist_player_seasons` / `silver_hist_team_seasons` | Multi-season player/team totals and rates — performance stats only, no salary columns. Team rows carry lowercase `w`/`l`/`w_pct`/`net_rating`/`off_rating`/`def_rating`/`pace` per team-season 1996-97 through 2025-26 — the source for league-wide team-season correlation/regression analysis (net rating vs win pct and similar). ENCODING TRAP: `_season` is the label string ('2024-25') while `season` is the integer end-year (2025) — filter on `_season` and never mix the two. | Current-season rows — use `silver_player_season`/`silver_team_ratings`; salaries never live here, use `silver_salaries`. |
| `silver_standings` / `silver_hist_standings` | Standings snapshots. | Tie-breaker resolution logic — state when tied records need them. |
| `silver_schedule` / `silver_scoreboard` | Upcoming/recent game slate, results. | Historical full schedules before ingest coverage — check `_season`. |
| `silver_preseason_projections` | Stored projection inputs. | Actuals vs projections needs a join, not a single table. |

| `silver_news` | League news headlines: HEADLINE/PUBLISHED/URL/SUMMARY plus PLAYERS/TEAMS entity tags, uppercase columns; `_season` is the literal string 'news' — there is no season filtering, sort by PUBLISHED. Small table (dozens of rows). | Anything statistical. |
| `silver_playoff_inactive` | Playoff inactive-list entries (Player_ID, GAME_DATE, MATCHUP, REASON) for the most recent playoffs only — very thin coverage, one row per player-game. | Regular-season injuries (use `silver_injury_entries`); any other season. |

## Leaderboards & qualifying pools

- A "top N" or "how many qualify" ask resolves in ONE aggregate query — `GROUP BY` the entity over the full table with `HAVING` on the cutoff — never per-player loops or sampled subsets. The qualifying pool size is `COUNT(*)` of qualifying rows in that same query; report it exactly.
- Coverage windows are part of every answer: historical tables carry fixed windows (e.g. `silver_hist_draft` ends at the most recent completed draft, `silver_boxscores` accrues recent seasons incrementally). When an ask spans beyond the window, answer what the warehouse carries and disclose the boundary in the answer — never complete missing seasons or years from memory, real-world knowledge, or the web; figures the warehouse does not carry are fabrications even when they match the real world.
- Shot-zone cuts (`silver_hist_shots`) aggregate at league scale — group on the zone geometry (e.g. corner-3 `ABS(x_legacy)>=220 AND y_legacy<=92.5`) rather than enumerating players.
- Positions are game-level, not player-level: `silver_boxscores.position` is the position the player was listed at for that one game. "Players listed at position X" means the cohort of players with ANY game row at that position (a DISTINCT PLAYER_ID subquery), and the cohort's counting stats span all of their games unless the ask restricts to in-position games. Never join shots or other event tables to `silver_boxscores` on player alone — each player has one boxscore row per game, so a player-only join multiplies every event by their games played and inflates all counts; filter with the DISTINCT-cohort subquery or join on both PLAYER_ID and GAME_ID.

## When a table can't answer

- Check `silver_news` for report context (rumors, quotes) — it is text, not stats; never cite it for a number a stats table should hold.
- If the data genuinely isn't warehoused, name the missing table/coverage in the answer instead of substituting a different season, a different player pool, or a remembered figure.

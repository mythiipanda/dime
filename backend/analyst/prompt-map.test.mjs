import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const runtimeSource = readFileSync(join(__dirname, "runtime.ts"), "utf8");
const warehouseGuide = readFileSync(join(__dirname, "skills", "warehouse-guide", "SKILL.md"), "utf8");
const routingDetail = readFileSync(join(__dirname, "skills", "tool-routing-detail", "SKILL.md"), "utf8");

test("canonical tool map scopes silver_cap_room to projected audits and current payroll to the salary ledger", () => {
  assert.match(runtimeSource, /projected cap-room scans/);
  assert.match(runtimeSource, /sql_exec over silver_cap_room with CAP_SEASON selected and reported/);
  assert.match(runtimeSource, /current-season cap\/payroll position -> get_cap_ledger \/ get_cap_table/);
  assert.match(runtimeSource, /silver_salaries against exact silver_cap_history lines/);
  assert.match(routingDetail, /named projected CAP_SEASON/);
  assert.match(routingDetail, /do not answer from get_cap_table or get_cap_ledger output even when they return rows/);
  assert.match(routingDetail, /COMMITTED_SALARY plus the projected cap\/tax\/apron lines/);
});

test("canonical tool map has no rebase conflict debris", () => {
  assert.ok(!runtimeSource.includes("|||||||"));
  assert.ok(!runtimeSource.includes("<<<<<<<"));
  assert.ok(!runtimeSource.includes(">>>>>>>"));
});

test("canonical tool map steers per-game leaderboards to the rate categories, not totals", () => {
  assert.match(runtimeSource, /PPG\/RPG\/APG\/SPG\/BPG\/TS_PCT/);
  assert.match(routingDetail, /season-totals boards/);
});

test("canonical tool map steers raw impact metrics and salary-value mismatch audits to the impact tables", () => {
  assert.match(routingDetail, /silver_rapm \(one row per player-season: name, rapm, possessions, _season\)/);
  assert.match(routingDetail, /silver_impact \(BPM, VORP per player-season\)/);
  assert.match(routingDetail, /neither substitutes for the raw impact tables/);
});

test("canonical tool map bars web_search for warehouse-covered facts", () => {
  assert.match(routingDetail, /web results reflect the real world, not this warehouse/);
  assert.match(routingDetail, /web_search can never resolve a player's team, stats, salary, contract, trade/);
});

test("load_skill and run_status teaching uses plain direct calls, not the tools. prefix fiction", () => {
  assert.ok(!/await tools\.load_skill/.test(runtimeSource));
  assert.ok(!/await tools\.run_status/.test(runtimeSource));
  assert.match(runtimeSource, /every load_skill call below is a plain direct tool call/);
  assert.match(runtimeSource, /a direct run_status call reports elapsed_ms/);
});

test("canonical tool map steers cap-history and max-contract asks to silver_cap_history with end-year season semantics", () => {
  assert.match(routingDetail, /never get_cap_table or\s+get_cap_ledger even when they return rows \(those carry only the current-season position/);
  assert.match(routingDetail, /2026 means the 2025-26 season/);
  assert.match(routingDetail, /never relabel a season from the integer/);
});
test("canonical tool map steers five-zone frequency distributions to silver_zone_splits, not the hist_shots zone tools", () => {
  assert.match(runtimeSource, /sql_exec over silver_zone_splits/);
  assert.match(warehouseGuide, /FGA_PCT \(the zone's attempt share\)/);
  assert.match(routingDetail, /different zone binning/);
});
test("canonical tool map routes lineup history asks to label-keyed silver_lineups for 2015-16 onward, hist only pre-2015 with end-year encoding stated", () => {
  assert.match(routingDetail, /any season from 2015-16 onward, completed or running/);
  assert.match(routingDetail, /_season = the season label exactly as the ask phrases it/);
  assert.match(routingDetail, /silver_lineups covers 2015-16 through the running season/);
  assert.match(routingDetail, /only seasons before 2015-16 -> sql_exec over silver_hist_lineups/);
  assert.match(routingDetail, /season=2025 means 2024-25 — never the label string/);
  assert.match(routingDetail, /season_type='regular-season' AND measure_type='advanced' AND per_mode='totals'/);
  assert.match(routingDetail, /Never answer minutes-or-rating lineup asks from get_lineup_stats/);
});

test("canonical tool map steers combine-measurement asks to silver_combine, column detail reachable in warehouse-guide", () => {
  assert.match(runtimeSource, /sql_exec over silver_combine/);
  assert.match(warehouseGuide, /HEIGHT_WO_SHOES/);
  assert.match(warehouseGuide, /WINGSPAN/);
});

test("canonical tool map steers player-vs-player per-game comparisons to silver_hist_player_seasons", () => {
  assert.match(runtimeSource, /player-vs-player per-game comparison/);
});

test("canonical tool map steers spec-shaped asks to inline JSON emission with the ask's exact kind string", () => {
  assert.match(runtimeSource, /spec-shaped ask|structured JSON (chart )?(payload|spec)/);
  assert.match(runtimeSource, /embed the spec as a JSON code block/);
  assert.match(runtimeSource, /copy(ing)? the exact kind string/);
});

test("canonical tool map states the invocation form for named tools up front", () => {
  assert.match(runtimeSource, /named tools are not direct tool calls/);
  assert.match(runtimeSource, /await tools\.[A-Za-z]/);
});

test("canonical tool map steers multi-season team rating trends to one sql_exec, never standings/hub fanout", () => {
  assert.match(routingDetail, /rating trend across several seasons/);
  assert.match(runtimeSource, /never a per-season fanout of get_standings, get_team_hub or get_playoff_team_ratings/);
});

test("correlation/statistical-relationship asks route to two-column sql_exec over the pool tables, never leaderboard fanout or literature citations", () => {
    assert.match(runtimeSource, /correlation|CORR\(/);
    assert.match(runtimeSource, /never (cite|substitute)[^.]{0,80}(literature|research|study|studies|estimate)/i);
});

test("single-player on/off split asks route to silver_on_off, not tracking or shot-zone tools", () => {
  assert.match(runtimeSource, /silver_on_off/);
  assert.match(runtimeSource, /on\/off[^.]{0,200}silver_on_off|silver_on_off[^.]{0,200}on\/off/i);
});

test("multi-player impact comparisons route to one sql_exec over silver_impact, never per-player get_impact_rank fanout", () => {
  assert.match(runtimeSource, /silver_impact[^.]{0,300}(comparison|compare|combined|multi)/i);
});

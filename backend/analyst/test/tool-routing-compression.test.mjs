import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../runtime.ts", import.meta.url), "utf8");

function routingBullet(text) {
    const line = text.split("\n").find(l => l.trim().startsWith('"- Invocation forms'));
    return line ?? "";
}

test("routing bullet compression preserves every critical token", () => {
    const bullet = routingBullet(src);
    const required = [
        "get_wowy", "get_lineups", "get_lineup_stats", "get_lineup_leaders", "get_playtype_profile",
        "get_shot_zones", "get_zone_deltas", "get_team_shot_zones", "get_shot_zone_leaders", "get_scout_pack",
        "get_opponent_scout", "get_cap_ledger", "get_free_agents", "get_fa_plan", "get_cap_scenario",
        "compile_report", "get_salary_history", "get_trade_check", "get_trade_legality", "get_trade_value",
        "get_on_off_leaders", "get_lineup_on_off", "get_availability_impact", "get_rapm_prior",
        "get_impact_rank", "get_leaders", "get_award_race", "get_award_results", "get_standings",
        "get_injuries", "get_rest_advantage", "get_matchup_preview", "get_draft_board", "get_prospect",
        "get_draft_model", "get_pick_value", "get_raptor_history", "get_cap_table",
        "silver_zone_splits", "silver_hist_shots", "silver_hist_possessions", "silver_team_ratings",
        "silver_hist_team_seasons", "silver_cap_history", "silver_cap_room", "silver_salaries",
        "silver_on_off", "silver_stints", "silver_boxscores", "silver_rapm", "silver_impact",
        "silver_hist_player_seasons", "silver_lineups", "silver_hist_lineups", "silver_draft_value_curve",
        "silver_bbref_gamelogs", "sql_exec", "run_python", "warehouse_schema",
        "measure_type", "per_mode", "season_type", "MEASURE", "_season", "COMMITTED_SALARY",
        "season_label", "salary_cap", "luxury_tax", "apron_1", "apron_2",
        "$164.961M", "$200.428M", "$209.015M", "$221.686M", "$8.846M", "$35.384M",
        "200% plus $250k", "125% plus $250k", "25%/30%/35%", "group_name", "allowed_in", "match_rule",
    ];
    const missing = required.filter(token => !bullet.includes(token));
    assert.deepEqual(missing, [], `compressed bullet dropped required tokens: ${missing.join(", ")}`);
});

test("routing bullet stays under the compressed size ceiling", () => {
    const bullet = routingBullet(src);
    assert.ok(bullet.length <= 15600, `routing bullet re-inflated to ${bullet.length} chars`);
});

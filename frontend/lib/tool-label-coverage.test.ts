import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toolLabelFor, TOOL_NARRATION } from "./stream/labels";

const CANONICAL_TOOLS = [
    "sql_exec", "run_python", "submit_answer", "verify_answer_numbers", "warehouse_schema", "load_skill", "run_status", "compile_report", "read_source",
    "get_wowy", "get_lineups", "get_lineup_stats", "get_lineup_leaders", "get_playtype_profile", "get_shot_zones", "get_zone_deltas", "get_team_shot_zones",
    "get_shot_zone_leaders", "get_scout_pack", "get_opponent_scout", "get_cap_ledger", "get_free_agents", "get_fa_plan", "get_cap_scenario", "get_cap_table",
    "get_salary_history", "get_trade_check", "get_trade_legality", "get_trade_value", "get_on_off_leaders", "get_lineup_on_off", "get_availability_impact",
    "get_rapm_prior", "get_rapm", "get_impact_rank", "get_leaders", "get_award_race", "get_award_results", "get_standings", "get_injuries",
    "get_rest_advantage", "get_matchup_preview", "get_draft_board", "get_prospect", "get_draft_model", "get_pick_value", "get_draft_capital",
    "get_contract_value", "get_value_contracts", "get_shot_chart",
];

test("every canonical tool produces a human-readable label, never the generic fallback", () => {
    for (const name of CANONICAL_TOOLS) {
        for (const status of ["running", "ok"] as const) {
            const label = toolLabelFor(name, status);
            assert.ok(label !== TOOL_NARRATION.tool[status === "ok" ? "done" : "running"], `${name} (${status}) falls through to the generic label`);
            assert.ok(label.length > 8, `${name} (${status}) label is substantive`);
        }
    }
});

test("runtime.ts canonical-map tool names all carry labels", () => {
    const runtime = readFileSync(new URL("../../backend/analyst/runtime.ts", import.meta.url), "utf8");
    const named = new Set([...runtime.matchAll(/\b(get_[a-z_]+)\b/g)].map(m => m[1]));
    const missing = [...named].filter(name => !(name in TOOL_NARRATION));
    assert.deepEqual(missing, [], `tools in the canonical map without labels: ${missing.join(", ")}`);
});

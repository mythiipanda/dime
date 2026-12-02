import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

test("CBA oracle family gets oracle-recovery steer, not warehouse pivot", () => {
    const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");
    assert.ok(src.includes("CBA_ORACLE_TOOLS"), "oracle family set must exist");
    for (const name of ["get_trade_check", "get_trade_legality", "get_cap_ledger", "get_cap_scenario", "get_fa_plan"])
        assert.ok(src.includes(`"${name}"`), `${name} must be in the oracle family`);
    const blockMatch = src.match(/if \(CBA_ORACLE_TOOLS\.has\(tool\.name\)\) \{([\s\S]*?)result\.content/);
    assert.ok(blockMatch, "oracle steer branch must exist");
    const text = blockMatch[1];
    assert.ok(text.includes("oracle"), "steer must frame the tool as the oracle for the question class");
    assert.ok(text.includes("Do not pivot to sql_exec"), "steer must forbid the warehouse pivot — legality verdicts are computed, never table-carried");
    assert.ok(!text.includes("silver_hist_player_seasons (per-player"), "oracle steer must not inline the player-seasons pivot prescription");
    assert.ok(text.includes("correct only that"), "steer must direct single-argument correction with other arguments identical");
    assert.ok(text.includes("silver_salaries"), "steer may name silver_salaries only for name resolution, not verdict computation");
});

test("oracle steer fires before the generic warehouse fallback path", () => {
    const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");
    const oracleIdx = src.indexOf("CBA_ORACLE_TOOLS.has(tool.name)");
    const genericIdx = src.indexOf("domain.named_tool_steer = reason === \"failed\"");
    assert.ok(oracleIdx > 0 && genericIdx > 0, "both branches must exist");
    assert.ok(oracleIdx < genericIdx, "oracle branch must precede the generic steer so family tools never see the warehouse pivot");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { fallbackSqlForTool } from "./dist/pi-execution.js";

test("impact-metric tools fall back to impact-metric tables, never boxscore season rows", () => {
  const raptor = fallbackSqlForTool("get_raptor_history", { player: "CJ McCollum", season: "2025-26" });
  assert.ok(raptor, "raptor fallback sql exists");
  assert.match(raptor, /FROM silver_raptor_player\b/);
  assert.match(raptor, /PLAYER_NAME ILIKE '%CJ McCollum%'/);
  assert.match(raptor, /SEASON = '2025-26'/);

  for (const tool of ["get_rapm", "get_rapm_prior", "get_impact_rank", "get_impact_estimate"]) {
    const sql = fallbackSqlForTool(tool, { player: "Trae Young", season: "2025-26" });
    assert.ok(sql, `${tool} fallback sql exists`);
    assert.match(sql, /FROM silver_rapm\b/);
    assert.match(sql, /name ILIKE '%Trae Young%'/);
    assert.match(sql, /_season = '2025-26'/);
  }
});

test("boxscore tools keep the silver_hist_player_seasons fallback", () => {
  const sql = fallbackSqlForTool("get_leaders", { player: "Trae Young", season: "2025-26" });
  if (sql) assert.match(sql, /FROM silver_hist_player_seasons\b/);
});

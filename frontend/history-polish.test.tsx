import test from "node:test";
import assert from "node:assert/strict";
import { uniqueCareerRows } from "./components/dime/views/HistoryView";
import type { ArcSeason } from "./components/dime/views/history-shared";

function row(over: Partial<ArcSeason>): ArcSeason {
  return { season: "2024-25", end_year: 2025, pts: 10, reb: 5, ast: 3, fg_pct: 0.5, fg3_pct: 0.35, min: 30, gp: 70, raptor: null, ...over };
}

test("history careers collapse duplicate seasons while preferring the current row", () => {
  const rows = uniqueCareerRows([
    row({ season: "2023-24", end_year: 2024, pts: 8, source: "hist" }),
    row({ season: "2024-25", pts: 10, source: "hist" }),
    row({ season: "2024-25", pts: 12, source: "current" }),
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows.filter(value => value.season === "2024-25").length, 1);
  assert.equal(rows.find(value => value.season === "2024-25")?.pts, 12);
});

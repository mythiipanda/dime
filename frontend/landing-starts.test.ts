import test from "node:test";
import assert from "node:assert/strict";
import { landingStarts } from "./lib/landing-starts";
import type { HomeSnapshot } from "./lib/warehouse";

function snapshot(overrides: Partial<HomeSnapshot> = {}): HomeSnapshot {
  return {
    date: "2026-03-12",
    schedule: { available: true, table: "schedule_cache", games: [{ HOME_TEAM_ABBREVIATION: "BOS", VISITOR_TEAM_ABBREVIATION: "NYK", GAME_STATUS_TEXT: "7:30 pm ET" }], next_date: null, seasons: ["2025-26"], last_fetch: "2026-03-12T00:00:00Z" },
    snapshot: { table: "team_ratings", season: "2025-26", rows: [{ TEAM_NAME: "Boston Celtics", GP: 64, NET_RATING: 9.24 }], last_fetch: "2026-03-12T00:00:00Z" },
    ...overrides,
  };
}

test("landing starts derive warehouse-backed matchup and team deep links", () => {
  const starts = landingStarts(snapshot());
  assert.equal(starts.length, 3);
  assert.deepEqual(starts.map(start => start.tab), ["matchups", "cap", "data"]);
  assert.equal(starts[0].team, "BOS");
  assert.equal(starts[1].team, "BOS");
  assert.match(starts[0].detail, /schedule_cache/);
  assert.match(starts[1].detail, /\+9\.2 net rating/);
});

test("landing starts omit invalid rows without substituting sample data", () => {
  const starts = landingStarts(snapshot({
    schedule: { available: false, table: "schedule_cache", games: [{ HOME_TEAM_ABBREVIATION: "BAD", VISITOR_TEAM_ABBREVIATION: "NYK" }], next_date: null, seasons: [], last_fetch: null },
    snapshot: { table: "team_ratings", season: null, rows: [{ TEAM_NAME: " fictional ", GP: 0, NET_RATING: null }], last_fetch: null },
  }));
  assert.deepEqual(starts.map(start => start.id), ["warehouse-evidence"]);
});

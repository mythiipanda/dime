import test from "node:test";
import assert from "node:assert/strict";
import { validRankedBoardPayload, moveEntry } from "./ranked-board-client";

test("valid payloads pass with entries tiers and population", () => {
  const payload = {
    population: "draft",
    season: "2026",
    entries: [{ name: "Ace", tier: 1 }, { name: "Second", tier: 2, note: "rising" }],
    tiers: [{ label: "franchise" }],
  };
  assert.deepEqual(validRankedBoardPayload(payload), payload);
});

test("unknown populations and malformed entries reject", () => {
  assert.equal(validRankedBoardPayload({ population: "mock", season: "2026", entries: [{ name: "x", tier: 1 }] }), null);
  assert.equal(validRankedBoardPayload({ population: "draft", season: "2026", entries: [] }), null);
  assert.equal(validRankedBoardPayload({ population: "draft", season: "2026", entries: [{ tier: 1 }] }), null);
  assert.equal(validRankedBoardPayload(null), null);
});

test("moveEntry swaps neighbors and clamps at the edges", () => {
  const entries = [{ name: "a", tier: 1 }, { name: "b", tier: 1 }, { name: "c", tier: 1 }];
  assert.deepEqual(moveEntry(entries, 1, -1).map((e) => e.name), ["b", "a", "c"]);
  assert.deepEqual(moveEntry(entries, 1, 1).map((e) => e.name), ["a", "c", "b"]);
  assert.deepEqual(moveEntry(entries, 0, -1).map((e) => e.name), ["a", "b", "c"]);
  assert.deepEqual(moveEntry(entries, 2, 1).map((e) => e.name), ["a", "b", "c"]);
});

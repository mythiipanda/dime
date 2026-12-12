import test from "node:test";
import assert from "node:assert/strict";
import { displayUnit, formatHeadlineMetric } from "./metric-format";

test("displayUnit singularizes bare count nouns for exact-1 values", () => {
  assert.equal(displayUnit("games", 1), "game");
  assert.equal(displayUnit("points", 1), "point");
  assert.equal(displayUnit("games", 2), "games");
  assert.equal(displayUnit("games", 0), "games");
});

test("displayUnit never touches non-count or non-bare units", () => {
  assert.equal(displayUnit("plus-minus", 1), "plus-minus");
  assert.equal(displayUnit("points/game", 1), "points/game");
  assert.equal(displayUnit("per 100", 1), "per 100");
  assert.equal(displayUnit("%", 1), "%");
  assert.equal(displayUnit("status", 1), "status");
});

test("displayUnit keeps the undeclared fallback", () => {
  assert.equal(displayUnit(undefined, 1), "Unit not declared");
});

test("formatHeadlineMetric renders floorprint units signed with one decimal", () => {
  assert.equal(formatHeadlineMetric(4.429065293338363, "points_per_100_vs_average"), "+4.4");
  assert.equal(formatHeadlineMetric(0.6753330049445044, "points_per_100_vs_average"), "+0.7");
  assert.equal(formatHeadlineMetric(-1.26, "points_per_100_vs_average"), "−1.3");
  assert.equal(formatHeadlineMetric(0, "points_per_100_vs_average"), "0.0");
  assert.equal(formatHeadlineMetric(null, "points_per_100_vs_average"), "-");
});

test("formatHeadlineMetric leaves non-floorprint per-100 units unsigned", () => {
  assert.equal(formatHeadlineMetric(4.429065293338363, "points_per_100_possessions"), "4.429065293338363");
});

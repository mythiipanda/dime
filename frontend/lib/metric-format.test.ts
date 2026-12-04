import test from "node:test";
import assert from "node:assert/strict";
import { displayUnit } from "./metric-format";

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

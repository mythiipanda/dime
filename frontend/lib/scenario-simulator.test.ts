import test from "node:test";
import assert from "node:assert/strict";
import { scenarioUnits, tradeSides, thresholdDelta, validScenarioPayload } from "./scenario-simulator";
import type { ScenarioMove } from "./capsheet-fixture";

test("scenario units keep contiguous trade legs atomic and preserve sequence count", () => {
  const moves: ScenarioMove[] = [
    { kind: "trade_out", player: "Outgoing", group: "g1" },
    { kind: "trade_in", player: "Incoming", group: "g1" },
    { kind: "signing", player: "Free Agent" },
    { kind: "extend", player: "Extension" },
  ];
  assert.equal(scenarioUnits(moves).length, 3);
  assert.deepEqual(scenarioUnits(moves).map(unit => unit.length), [2, 1, 1]);
});

test("ungrouped adjacent trade legs remain separate ordered moves", () => {
  const moves: ScenarioMove[] = [
    { kind: "trade_out", player: "Outgoing" },
    { kind: "trade_in", player: "Incoming" },
  ];
  assert.equal(scenarioUnits(moves).length, 2);
});

test("trade participants come from the move rows, including names with punctuation and one-sided entries", () => {
  const moves: ScenarioMove[] = [
    { kind: "trade_out", player: "Person, Jr." },
    { kind: "trade_out", player: "Teammate" },
  ];
  assert.deepEqual(tradeSides(moves), { outgoing: ["Person, Jr.", "Teammate"], incoming: [] });
});

test("scenario payload validation requires durable object essentials", () => {
  assert.equal(validScenarioPayload({ team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example" }] }), true);
  assert.equal(validScenarioPayload({ team: "BOS", season: "2026-27", moves: [{ player: "Example" }] }), false);
  assert.equal(validScenarioPayload({ team: "BOS", moves: [] }), false);
  assert.equal(validScenarioPayload({ team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example" }], evaluation_date: "2026-12-15" }), true);
  assert.equal(validScenarioPayload({ team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example" }], evaluation_date: "2024-02-29" }), true);
  assert.equal(validScenarioPayload({ team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example" }], evaluation_date: "12/15/2026" }), false);
  assert.equal(validScenarioPayload({ team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example" }], evaluation_date: "2026-02-31" }), false);
  assert.equal(validScenarioPayload({ team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example" }], evaluation_date: "2026-13-01" }), false);
  assert.equal(validScenarioPayload({ team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example" }], evaluation_date: "2026-02-29" }), false);
});

test("threshold deltas report positive room below and negative room above", () => {
  assert.equal(thresholdDelta(180_000_000, 200_000_000), 20_000_000);
  assert.equal(thresholdDelta(210_000_000, 200_000_000), -10_000_000);
  assert.equal(thresholdDelta(210_000_000, null), null);
});

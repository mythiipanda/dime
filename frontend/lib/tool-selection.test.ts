import assert from "node:assert/strict";
import test from "node:test";
import { boundedViewContext, serializeViewContext } from "./view-context";

test("sidebar context excludes private tokens at every level and preserves active terms", () => {
  const result = boundedViewContext({
    kind: "cap_scenario", summary: "A test scenario", refs: { read_token: "private" },
    entities: { team: "BOS", moves: [{ player: "Alex Example", read_token: "private", ownerToken: "private" }], owner_token: "private" },
  });
  assert.deepEqual(result.entities, { team: "BOS", moves: [{ player: "Alex Example" }] });
  assert.doesNotMatch(serializeViewContext(result, ""), /private/);
});

test("oversized selections keep whole moves ahead of warnings and disclose omitted terms", () => {
  const common = { kind: "cap_scenario", summary: "An extended scenario" };
  const moves = [{ kind: "waive", player: "Alex Example" }];
  const result = boundedViewContext({ ...common, entities: { team: "BOS", moves, issues: ["x".repeat(9000)] } });
  assert.deepEqual(result.entities, { team: "BOS", moves, issues_omitted: 1 });
  const large = boundedViewContext({ ...common, entities: { team: "BOS", moves: Array(400).fill(moves[0]) } });
  assert.deepEqual(large.entities, { team: "BOS", moves_omitted: 400 });
  assert.ok(serializeViewContext(large, "").length <= 8192);
});

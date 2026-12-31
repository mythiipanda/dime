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
test("a large generated query yields to the selected contracts and pinned source", () => {
  const team = Array.from({ length: 120 }, (_, i) => "Contract " + i);
  const pinned = { source_id: "a".repeat(32), revision: 4, analysis: "payroll_plan", rows: team };
  const sized = (query: string) => boundedViewContext({
    kind: "source", summary: "Payroll", entities: { ...pinned, selection_sql: query },
  });
  const query = "SELECT " + "1 + ".repeat(2100) + "0";
  assert.deepEqual(sized(query).entities, { ...pinned, selection_sql_omitted: true });
  assert.deepEqual(sized("SELECT 1").entities, { ...pinned, selection_sql: "SELECT 1" });
});

import test from "node:test";
import assert from "node:assert/strict";
import { comparisonBoardUrlSegment, comparisonObjectIdFromSegment, emptyComparisonBoard, isComparisonBoardPayload } from "./comparison-boards";
import { formatComparisonValue } from "../components/dime/views/ComparisonTable";

test("comparison board payloads validate matching entity kinds", () => {
  const payload = emptyComparisonBoard("player");
  assert.equal(isComparisonBoardPayload(payload), true);
  assert.equal(isComparisonBoardPayload({ ...payload, entities: [{ id: "p1", kind: "player", player_id: 1628369 }] }), true);
  assert.equal(isComparisonBoardPayload({ ...payload, entities: [{ id: "l1", kind: "lineup", group_id: "x" }] }), false);
  assert.equal(isComparisonBoardPayload({ entity_type: "trade", season: "2025-26", entities: [{ id: "t1", kind: "trade", legs: [] }] }), true);
});

test("comparison board shell segments round trip without invalid characters", () => {
  const segment = comparisonBoardUrlSegment("obj-abc123_DEF");
  assert.equal(segment, "cmp-abc123_DEF");
  assert.equal(comparisonObjectIdFromSegment(segment), "obj-abc123_DEF");
  assert.equal(comparisonObjectIdFromSegment("cmp-bad:value"), null);
});

test("comparison values format declared units without zero-filling missing data", () => {
  assert.equal(formatComparisonValue({ value: null }, "decimal1"), null);
  assert.equal(formatComparisonValue({ value: 0.616 }, "percent"), "61.6%");
  assert.equal(formatComparisonValue({ value: 7.9 }, "signed1"), "+7.9");
  assert.equal(formatComparisonValue({ value: 25400000 }, "money"), "$25.4M");
  assert.equal(formatComparisonValue({ value: 1502 }, "integer"), "1,502");
  assert.equal(formatComparisonValue({ value: "Legal" }, "text"), "Legal");
});

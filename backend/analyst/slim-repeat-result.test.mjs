import test from "node:test";
import assert from "node:assert/strict";
import { slimRepeatResult } from "./dist/pi-execution.js";

function sqlPrior(rows) {
  return {
    ref: "abc123",
    callId: "call_1",
    tool: "sql_exec",
    args: { sql: "select * from silver_shots" },
    response: {
      isError: false,
      structuredContent: { ok: true, rows, row_count: rows.length },
      content: [{ type: "text", text: JSON.stringify({ ok: true, rows }) }]
    }
  };
}

test("repeat interception replays the cached rows into content — compaction-forced refetches resolve as cache hits", () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ player: `p${i}`, pts: i }));
  const prior = sqlPrior(rows);
  const notice = "reused result of abc123 — do not send it again";
  const slim = slimRepeatResult(prior, notice);
  assert.equal(slim.structuredContent.result, notice);
  assert.equal(slim.structuredContent.ref, "abc123");
  assert.ok(!("rows" in slim.structuredContent));
  assert.ok(slim.content[0].text.includes("p199"), "cached rows reach the model again");
  assert.ok(slim.content[0].text.startsWith(notice), "notice first");
});

test("slim repeat result carries the notice as visible text content", () => {
  const prior = sqlPrior([{ a: 1 }]);
  const notice = "reused result of abc123";
  const slim = slimRepeatResult(prior, notice);
  assert.equal(slim.content.length, 1);
  assert.equal(slim.content[0].type, "text");
  assert.ok(slim.content[0].text.startsWith(notice));
});

test("slim repeat result preserves the evidence card of the prior record", () => {
  const prior = sqlPrior([{ a: 1 }, { a: 2 }]);
  const slim = slimRepeatResult(prior, "notice");
  assert.ok(slim.structuredContent.evidence);
  assert.equal(slim.structuredContent.evidence.ref, "abc123");
});

test("slim repeat result falls back when the prior result has no structured content", () => {
  const prior = {
    ref: "xyz",
    callId: "call_2",
    tool: "sql_exec",
    response: { isError: false, content: [] }
  };
  const slim = slimRepeatResult(prior, "notice");
  assert.equal(slim.structuredContent.result, "notice");
  assert.equal(slim.structuredContent.ref, "xyz");
});

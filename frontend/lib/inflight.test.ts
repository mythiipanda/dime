import test from "node:test";
import assert from "node:assert/strict";
import { runIsInFlight } from "./chat-persistence";

const snap = (failed: { kind: string; message: string } | null) => ({
  text: "", thinking: [], tools: [], artifacts: [], suggestions: [], carry: null, failed, done: !failed,
} as never);

test("runIsInFlight treats recent connection-failed cached runs as in flight", () => {
  const run = { created_at: new Date().toISOString(), answer: "", snapshot: snap({ kind: "connection", message: "x" }) };
  assert.equal(runIsInFlight(run), true);
});

test("runIsInFlight rejects answered, old, and non-connection failures", () => {
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "done answer", snapshot: snap({ kind: "connection", message: "x" }) }), false);
  assert.equal(runIsInFlight({ created_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(), answer: "", snapshot: snap({ kind: "connection", message: "x" }) }), false);
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "", snapshot: snap({ kind: "timeout", message: "x" }) }), false);
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "" }), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import { runIsInFlight } from "./chat-persistence";

const snap = (failed: { kind: string; message: string } | null) => ({
  text: "", thinking: [], tools: [], artifacts: [], suggestions: [], carry: null, failed, done: !failed,
} as never);

test("runIsInFlight treats recent server-surviving cached runs as in flight, partial text included", () => {
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "", snapshot: snap({ kind: "interrupted", message: "x" }) }), true);
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "partial streamed text", snapshot: snap({ kind: "interrupted", message: "x" }) }), true);
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "", snapshot: snap({ kind: "timeout", message: "x" }) }), true);
});

test("runIsInFlight rejects startup-failure, old, and non-recoverable failures", () => {
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "", snapshot: snap({ kind: "connection", message: "x" }) }), false);
  assert.equal(runIsInFlight({ created_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(), answer: "", snapshot: snap({ kind: "interrupted", message: "x" }) }), false);
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "", snapshot: snap({ kind: "startup", message: "x" }) }), false);
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "" }), false);
});

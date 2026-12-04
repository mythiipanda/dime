import test from "node:test";
import assert from "node:assert/strict";
import { createRunLifecycle } from "./dist/pi-execution.js";

test("counts tool calls and provider retry events", () => {
  const lifecycle = createRunLifecycle();
  lifecycle.observe({ type: "tool_call", name: "sql_exec" });
  lifecycle.observe({ type: "tool_call", name: "provider_retry" });
  lifecycle.observe({ type: "tool_result", name: "provider_retry", status: "fail" });
  lifecycle.observe({ type: "tool_result", name: "provider_retry", status: "ok" });
  lifecycle.observe({ type: "tool_call", name: "run_python" });
  assert.deepEqual(lifecycle.counts, { tool_calls: 3, provider_retries: 1, provider_retry_failures: 1 });
});

test("non-tool events and non-retry results do not affect retry counters", () => {
  const lifecycle = createRunLifecycle();
  lifecycle.observe({ type: "answer", text: "x" });
  lifecycle.observe({ type: "tool_result", name: "sql_exec", status: "fail" });
  assert.deepEqual(lifecycle.counts, { tool_calls: 0, provider_retries: 0, provider_retry_failures: 0 });
});

import test from "node:test";
import assert from "node:assert/strict";

process.env.UVARC_STALL_CB_THRESHOLD = "3";
process.env.UVARC_STALL_CB_COOLDOWN_MS = "60000";
process.env.RETRY_BACKOFF_BASE_MS = "50";
process.env.UVARC_STALL_MS = "5000";

const {
  uvarcGuardedFetch,
  uvarcLaneCircuitState,
  recordUvarcStall,
  recordUvarcSuccess,
  uvarcCircuitOpen,
} = await import("../dist/pi-context.js");

const UVARC_BASE = "https://luke-patrick-explained-odds.trycloudflare.com/v1";
const jsonHeaders = { "content-type": "application/json" };
const hungBody = () => new ReadableStream({ start() {} });
const okBody = () => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); c.close(); } });

function resetCircuit() {
  recordUvarcSuccess();
}

test("a cancelled first read does not consume retries or count against other runs", async () => {
  resetCircuit();
  const cancelled = new DOMException("Response stopped", "AbortError");
  let calls = 0;
  const guarded = uvarcGuardedFetch(UVARC_BASE, async () => {
    calls++;
    return new Response(new ReadableStream({ start(controller) { controller.error(cancelled); } }));
  });
  await assert.rejects(guarded(UVARC_BASE + "/chat/completions"), error => error === cancelled);
  assert.equal(calls, 1);
  assert.equal(uvarcLaneCircuitState().consecutiveStalls, 0);
});

test("a dropped stream is reported to its caller without declaring a provider stall", async t => {
  resetCircuit();
  const log = t.mock.method(console, "error", () => {});
  let source;
  const dropped = new Error("Connection reset");
  const guarded = uvarcGuardedFetch(UVARC_BASE, async () => new Response(new ReadableStream({
    start(controller) {
      source = controller;
      source.enqueue(new Uint8Array([65]));
    },
  })));
  const response = await guarded(UVARC_BASE + "/chat/completions");
  const body = response.text();
  source.error(dropped);
  await assert.rejects(body, error => error === dropped);
  assert.equal(uvarcLaneCircuitState().consecutiveStalls, 0);
  assert.equal(log.mock.callCount(), 0);
});

test("unit: circuit opens exactly at the stall threshold and resets on success", () => {
  resetCircuit();
  assert.equal(uvarcCircuitOpen(1000), false);
  recordUvarcStall(1000);
  recordUvarcStall(1000);
  assert.equal(uvarcCircuitOpen(1000), false, "two stalls below threshold of three must not open");
  recordUvarcStall(1000);
  assert.equal(uvarcCircuitOpen(1000), true, "third consecutive stall opens the circuit");
  assert.equal(uvarcCircuitOpen(1000 + 59999), true, "still open inside cooldown");
  assert.equal(uvarcCircuitOpen(1000 + 60000), false, "cooldown expiry closes the circuit for a probe");
});

test("unit: success resets consecutive stalls and closes the circuit immediately", () => {
  resetCircuit();
  recordUvarcStall(5000);
  recordUvarcStall(5000);
  recordUvarcStall(5000);
  assert.equal(uvarcCircuitOpen(5000), true);
  recordUvarcSuccess();
  assert.equal(uvarcCircuitOpen(5000), false);
  assert.equal(uvarcLaneCircuitState().consecutiveStalls, 0);
});

test("unit: stalls below threshold never accumulate across a success", () => {
  resetCircuit();
  recordUvarcStall(1000);
  recordUvarcStall(1000);
  recordUvarcSuccess();
  recordUvarcStall(2000);
  recordUvarcStall(2000);
  assert.equal(uvarcCircuitOpen(2000), false, "2+2 split by a success must not reach threshold 3");
});

test("unit: threshold env validation falls back for degenerate values", async () => {
  const { uvarcStallCbThreshold, uvarcStallCbCooldownMs } = await import("../dist/pi-context.js");
  assert.equal(uvarcStallCbThreshold(), 3);
  assert.equal(uvarcStallCbCooldownMs(), 60000);
});

test("e2e: stalled lane opens the circuit and later generations fail fast instead of burning budget", async (t) => {
  resetCircuit();
  const fakeFetch = async () => new Response(hungBody(), { status: 200, headers: jsonHeaders });
  const guarded = uvarcGuardedFetch(UVARC_BASE, fakeFetch);
  const stallWindowMs = 5000;

  const t0 = Date.now();
  const first = await guarded(UVARC_BASE + "/chat/completions", { method: "POST", body: "{}" });
  const firstElapsed = Date.now() - t0;
  assert.equal(first.status, 503, "generation hitting the opened circuit returns 503 infra response");
  assert.ok(firstElapsed < stallWindowMs * 3 + 15000, `first generation burned ${firstElapsed}ms — exceeds bounded probe cost`);
  assert.ok(uvarcLaneCircuitState().consecutiveStalls >= 3, "circuit must be open after repeated first-byte stalls");

  const t1 = Date.now();
  const second = await guarded(UVARC_BASE + "/chat/completions", { method: "POST", body: "{}" });
  const secondElapsed = Date.now() - t1;
  assert.equal(second.status, 503);
  const body = JSON.parse(await second.text());
  assert.ok(body.error.message.includes("lane circuit open"), `unexpected body: ${body.error.message}`);
  assert.ok(secondElapsed < 1000, `circuit-open generation burned ${secondElapsed}ms — must fail in milliseconds, not the 75s stall window`);
}, { timeout: 120000 });

test("e2e: healthy responses keep the circuit closed and stream bytes through", async () => {
  resetCircuit();
  const fakeFetch = async () => new Response(okBody(), { status: 200, headers: jsonHeaders });
  const guarded = uvarcGuardedFetch(UVARC_BASE, fakeFetch);
  const res = await guarded(UVARC_BASE + "/chat/completions", { method: "POST", body: "{}" });
  assert.equal(res.status, 200);
  const bytes = await res.arrayBuffer();
  assert.ok(bytes.byteLength > 0, "healthy stream must pass bytes through");
  assert.equal(uvarcLaneCircuitState().consecutiveStalls, 0);
  assert.equal(uvarcCircuitOpen(Date.now()), false);
});

test("e2e: only terminal SSE success resets the stall circuit", async () => {
  resetCircuit();
  recordUvarcStall(Date.now());
  recordUvarcStall(Date.now());
  const truncated = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("data: {}\n\n")); c.close(); } }), { status: 200, headers: jsonHeaders });
  const guardedTruncated = uvarcGuardedFetch(UVARC_BASE, truncated);
  await (await guardedTruncated(UVARC_BASE + "/chat/completions", { method: "POST", body: "{}" })).arrayBuffer();
  assert.equal(uvarcLaneCircuitState().consecutiveStalls, 2);
  const guardedHealthy = uvarcGuardedFetch(UVARC_BASE, async () => new Response(okBody(), { status: 200, headers: jsonHeaders }));
  await (await guardedHealthy(UVARC_BASE + "/chat/completions", { method: "POST", body: "{}" })).arrayBuffer();
  assert.equal(uvarcLaneCircuitState().consecutiveStalls, 0);
});

resetCircuit();

import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

process.env.NIM_LANE_GATE_MAX_IN_FLIGHT = "1";
process.env.RETRY_BACKOFF_BASE_MS = "60";
process.env.NIM_RETRY_WINDOW_MS = "1000";

const { nimGuardedFetch } = await import("../dist/pi-context.js");
const { LaneGate } = await import("../dist/lane-gate.js");

const NIM_BASE = "https://integrate.api.nvidia.com/v1";
const jsonHeaders = { "content-type": "application/json" };

test("prop: a task in backoff never holds the slot — inFlight drops to zero while the backoff clock runs", async () => {
  const { nimLaneGate } = await import("../dist/pi-context.js");
  let first429Served = false;
  let retryFired = false;
  const slowFetch = async () => {
    if (!first429Served) {
      first429Served = true;
      return new Response("rate limited", { status: 429, headers: { "retry-after": "1" } });
    }
    retryFired = true;
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: jsonHeaders });
  };
  const guarded = nimGuardedFetch(NIM_BASE, slowFetch);
  const retrying = guarded(NIM_BASE + "/chat/completions", { method: "POST", body: "{}" });
  const samples = [];
  while (!retryFired) {
    samples.push(nimLaneGate ? nimLaneGate.activeInFlight : -1);
    if (samples.length > 400)
      break;
    await new Promise(r => setTimeout(r, 10));
  }
  const res = await retrying;
  assert.equal(res.status, 200);
  const heldDuringBackoff = samples.filter(v => v > 0).length;
  const freeSamples = samples.filter(v => v === 0).length;
  assert.ok(freeSamples > 10, `slot never observed free during backoff — samples ${samples.slice(0, 30)}`);
  assert.ok(heldDuringBackoff <= 2, `slot held through backoff: ${heldDuringBackoff} of ${samples.length} samples inFlight>0`);
});

test("prop: Retry-After is honored — the retry never fires earlier than the header demands", async () => {
  let calls = 0;
  const timestamps = [];
  const fetch429Once = async () => {
    timestamps.push(Date.now());
    calls += 1;
    if (calls === 1)
      return new Response("rate limited", { status: 429, headers: { "retry-after": "1" } });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: jsonHeaders });
  };
  const guarded = nimGuardedFetch(NIM_BASE, fetch429Once);
  const res = await guarded(NIM_BASE + "/x", { method: "POST", body: "{}" });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  assert.ok(timestamps[1] - timestamps[0] >= 1000, `retry after ${timestamps[1] - timestamps[0]}ms, header demanded 1000ms`);
});

test("prop: Retry-After is capped by the cumulative window — oversized headers never extend past the deadline", async () => {
  const alwaysLimited = async () => new Response("rate limited", { status: 429, headers: { "retry-after": "30" } });
  const guarded = nimGuardedFetch(NIM_BASE, alwaysLimited);
  const start = Date.now();
  const res = await guarded(NIM_BASE + "/x", { method: "POST", body: "{}" });
  const elapsed = Date.now() - start;
  assert.equal(res.status, 429);
  const body = await res.text();
  assert.ok(body.includes("saturated lane"), body.slice(0, 120));
  assert.ok(elapsed < 30000, `retry loop ran ${elapsed}ms — Retry-After 30s should have been capped by the window`);
});

test("prop: slots never exceed capacity under concurrent retries", async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 4 }), fc.integer({ min: 2, max: 8 }), async (cap, workers) => {
    const gate = new LaneGate({ maxInFlight: cap });
    let peak = 0;
    let violations = 0;
    const track = () => {
      peak = Math.max(peak, gate.activeInFlight);
      if (gate.activeInFlight > cap)
        violations += 1;
    };
    const worker = async () => {
      for (let i = 0; i < 4; i++) {
        await gate.acquire();
        track();
        if (i % 2 === 0) {
          gate.release();
          await new Promise(r => setTimeout(r, 2));
          await gate.acquire();
          track();
        }
        await new Promise(r => setTimeout(r, 1));
        gate.release();
      }
    };
    await Promise.all(Array.from({ length: workers }, worker));
    assert.equal(violations, 0, `inFlight exceeded capacity ${cap}`);
    assert.ok(peak <= cap, `peak ${peak} over capacity ${cap}`);
  }), { numRuns: 8 });
});

test("prop: deterministic lane state under a fake clock — same outcomes, same spacing and target", () => {
  fc.assert(fc.property(
    fc.array(fc.constantFrom(200, 200, 429, 503, 200), { minLength: 1, maxLength: 40 }),
    outcomes => {
      const run = () => {
        let t = 1000;
        const gate = new LaneGate({ maxInFlight: 4, now: () => t });
        for (const status of outcomes) {
          t += 100;
          gate.recordOutcome(status);
        }
        return { spacing: gate.sendSpacingMs, target: gate.concurrencyTarget, fraction: gate.throttleFraction };
      };
      assert.deepEqual(run(), run());
    }
  ));
});

test("prop: every waiter eventually acquires — no deadlock under churn", async () => {
  const gate = new LaneGate({ maxInFlight: 1 });
  const acquired = [];
  const worker = async (id) => {
    await gate.acquire();
    acquired.push(id);
    await new Promise(r => setTimeout(r, 3));
    gate.release();
  };
  await Promise.race([
    Promise.all([worker("a"), worker("b"), worker("c"), worker("d")]),
    new Promise((_, reject) => setTimeout(() => reject(new Error("deadlock — waiters never acquired")), 3000))
  ]);
  assert.deepEqual([...acquired].sort(), ["a", "b", "c", "d"]);
});

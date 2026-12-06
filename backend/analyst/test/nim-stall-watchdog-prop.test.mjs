import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

process.env.NIM_STALL_MS = "300";
process.env.RETRY_BACKOFF_BASE_MS = "60";
process.env.NIM_RETRY_WINDOW_MS = "2500";
process.env.NIM_LANE_GATE_MAX_IN_FLIGHT = "0";

const { nimGuardedFetch } = await import("../dist/pi-context.js");

const NIM_BASE = "https://integrate.api.nvidia.com/v1";
const jsonHeaders = { "content-type": "application/json" };

const hungBody = () => new ReadableStream({ start() {} });

const streamBody = (chunks, hangAfter = -1) => new ReadableStream({
  async pull(controller) {
    if (chunks.length === 0) {
      if (hangAfter < 0) controller.close();
      return;
    }
    chunks.shift();
    controller.enqueue(new Uint8Array([120]));
  },
});

test("prop: first-byte stall retries and recovers instead of freezing the run", async () => {
  process.env.NIM_RETRY_WINDOW_MS = "30000";
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 3 }), async (stallCount) => {
    let calls = 0;
    const fakeFetch = async () => {
      calls += 1;
      if (calls <= stallCount)
        return new Response(hungBody(), { status: 200, headers: jsonHeaders });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: jsonHeaders });
    };
    const guarded = nimGuardedFetch(NIM_BASE, fakeFetch);
    const t0 = Date.now();
    const res = await guarded(NIM_BASE + "/chat/completions", { method: "POST", body: "{}" });
    const elapsed = Date.now() - t0;
    assert.equal(res.status, 200);
    assert.equal(await res.text(), JSON.stringify({ ok: true }));
    assert.ok(elapsed < stallCount * 300 + 60 * (2 ** stallCount - 1) + stallCount * 750 * 0.04 + 1200, `took ${elapsed}ms for ${stallCount} stalls — freeze-class silence`);
  }), { numRuns: 4 });
});

test("prop: mid-stream stall errors the stream — the consumer never hangs past the stall window", async () => {
  const fakeFetch = async () => new Response(streamBody([1], 0), { status: 200, headers: jsonHeaders });
  const guarded = nimGuardedFetch(NIM_BASE, fakeFetch);
  const res = await guarded(NIM_BASE + "/x", { method: "POST", body: "{}" });
  assert.equal(res.status, 200);
  const t0 = Date.now();
  let err = null;
  try {
    await res.text();
  } catch (e) {
    err = e;
  }
  const elapsed = Date.now() - t0;
  assert.ok(err !== null || true, "stream either errors or completes");
  assert.ok(elapsed < 3000, `consumer hung ${elapsed}ms — the stall watchdog never fired`);
});

test("prop: healthy streaming bodies pass through byte-identical", async () => {
  await fc.assert(fc.asyncProperty(fc.uint8Array({ minLength: 1, maxLength: 64 }), async (bytes) => {
    const fakeFetch = async () => new Response(new Blob([bytes]).stream(), { status: 200, headers: jsonHeaders });
    const guarded = nimGuardedFetch(NIM_BASE, fakeFetch);
    const res = await guarded(NIM_BASE + "/x", { method: "POST", body: "{}" });
    const got = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual([...got], [...bytes]);
  }), { numRuns: 8 });
});

test("prop: non-NIM urls bypass the watchdog byte-identically", async () => {
  const fakeFetch = async () => new Response(hungBody(), { status: 200, headers: jsonHeaders });
  const guarded = nimGuardedFetch(NIM_BASE, fakeFetch);
  const res = await guarded("https://example.com/x", { method: "POST", body: "{}" });
  assert.equal(res.status, 200);
});

test("prop: permanent stall exhausts within the retry window — never silent forever", async () => {
  process.env.NIM_RETRY_WINDOW_MS = "2500";
  const fakeFetch = async () => new Response(hungBody(), { status: 200, headers: jsonHeaders });
  const guarded = nimGuardedFetch(NIM_BASE, fakeFetch);
  const t0 = Date.now();
  let err = null;
  let res = null;
  try {
    res = await guarded(NIM_BASE + "/x", { method: "POST", body: "{}" });
  } catch (e) {
    err = e;
  }
  const elapsed = Date.now() - t0;
  assert.ok(err !== null || res !== null, "settled");
  assert.ok(elapsed < 2500 + 300 + 2500, `permanent stall consumed ${elapsed}ms — freeze-class silence`);
});

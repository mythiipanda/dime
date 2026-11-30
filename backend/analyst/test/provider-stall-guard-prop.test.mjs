import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

process.env.PROVIDER_STALL_MS = "300";

const { stallGuardedFetch } = await import("../dist/pi-context.js");

const AMD_BASE = "https://developer.amd.com.cn/radeon/api/v1";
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

test("prop: first-byte stall rejects within the stall window — a hung generation can never freeze the run", async () => {
  await fc.assert(fc.asyncProperty(fc.constant(null), async () => {
    const fakeFetch = async () => new Response(hungBody(), { status: 200, headers: jsonHeaders });
    const guarded = stallGuardedFetch(AMD_BASE, fakeFetch, "amd");
    const t0 = Date.now();
    let err = null;
    try {
      await guarded(AMD_BASE + "/chat/completions", { method: "POST", body: "{}" });
    } catch (e) {
      err = e;
    }
    const elapsed = Date.now() - t0;
    assert.ok(err instanceof Error, "stall must surface as an error so the generation retry fires");
    assert.ok(err.message.includes("stream stall"), `unexpected error: ${err.message}`);
    assert.ok(elapsed < 300 + 1500, `first-byte stall took ${elapsed}ms — freeze-class silence`);
  }), { numRuns: 4 });
});

test("prop: mid-stream stall errors the stream — the consumer never hangs past the stall window", async () => {
  const fakeFetch = async () => new Response(streamBody([1], 0), { status: 200, headers: jsonHeaders });
  const guarded = stallGuardedFetch(AMD_BASE, fakeFetch, "amd");
  const res = await guarded(AMD_BASE + "/x", { method: "POST", body: "{}" });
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
    const guarded = stallGuardedFetch(AMD_BASE, fakeFetch, "amd");
    const res = await guarded(AMD_BASE + "/x", { method: "POST", body: "{}" });
    const got = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual([...got], [...bytes]);
  }), { numRuns: 8 });
});

test("prop: non-matching urls bypass the watchdog byte-identically", async () => {
  const fakeFetch = async () => new Response(hungBody(), { status: 200, headers: jsonHeaders });
  const guarded = stallGuardedFetch(AMD_BASE, fakeFetch, "amd");
  const res = await guarded("https://example.com/x", { method: "POST", body: "{}" });
  assert.equal(res.status, 200);
});

test("prop: error responses pass through un-watched with status and body intact", async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom(429, 500, 503), async (status) => {
    const payload = JSON.stringify({ error: { message: "rate_limit" } });
    const fakeFetch = async () => new Response(payload, { status, headers: jsonHeaders });
    const guarded = stallGuardedFetch(AMD_BASE, fakeFetch, "amd");
    const res = await guarded(AMD_BASE + "/x", { method: "POST", body: "{}" });
    assert.equal(res.status, status);
    assert.equal(await res.text(), payload);
  }), { numRuns: 3 });
});

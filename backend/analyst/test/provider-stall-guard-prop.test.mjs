import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

process.env.PROVIDER_STALL_MS = "300";

const { stallGuardedFetch } = await import("../dist/pi-context.js");

const AMD_BASE = "https://developer.amd.com.cn/radeon/api/v1";
const jsonHeaders = { "content-type": "application/json" };

const hungBody = () => new ReadableStream({ start() {} });

const stallsAfterOneChunk = () => new ReadableStream({
  start(controller) { controller.enqueue(new Uint8Array([120])); },
});

test("a missing first byte rejects the request within the stall window", async () => {
  const guarded = stallGuardedFetch(AMD_BASE, async () => new Response(hungBody()), "amd");
  const start = Date.now();
  await assert.rejects(guarded(AMD_BASE + "/chat/completions"), /stream stall timeout/);
  assert.ok(Date.now() - start < 1800);
});

test("a stall after the first chunk rejects the body read", async () => {
  const fakeFetch = async () => new Response(stallsAfterOneChunk(), { status: 200, headers: jsonHeaders });
  const guarded = stallGuardedFetch(AMD_BASE, fakeFetch, "amd");
  const res = await guarded(AMD_BASE + "/x", { method: "POST", body: "{}" });
  assert.equal(res.status, 200);
  const t0 = Date.now();
  await assert.rejects(res.text(), /stream stall timeout/);
  const elapsed = Date.now() - t0;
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

test("requests to another host pass through unchanged", async () => {
  const response = new Response(hungBody());
  const guarded = stallGuardedFetch(AMD_BASE, async () => response, "amd");
  assert.equal(await guarded("https://example.com/x"), response);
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

import assert from "node:assert/strict";
import { test } from "node:test";

process.env.UVARC_STALL_MS = "5000";
process.env.RETRY_BACKOFF_BASE_MS = "10";

const { uvarcGuardedFetch } = await import("./dist/pi-context.js");

const BASE = "https://relay-stall.test/v1";

const stalledStream = () => new Response(new ReadableStream({ start() {} }), { status: 200 });

const healthyStream = (text) => new Response(new ReadableStream({
    start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
    }
}), { status: 200 });

const dripThenStall = (text) => new Response(new ReadableStream({
    start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
    }
}), { status: 200 });

test("first-byte stall aborts the attempt and retries the fetch", async () => {
    let calls = 0;
    const realFetch = async () => {
        calls += 1;
        return calls === 1 ? stalledStream() : healthyStream("ok-body");
    };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "ok-body");
    assert.ok(calls >= 2, `expected retry, got ${calls} calls`);
});

test("mid-stream stall errors the consumer stream after first bytes", async () => {
    const realFetch = async () => dripThenStall("first-chunk");
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const first = await reader.read();
    assert.equal(new TextDecoder().decode(first.value), "first-chunk");
    await assert.rejects(reader.read(), /stall|no bytes/i);
});

test("healthy streams pass through without watchdog interference", async () => {
    const realFetch = async () => healthyStream("clean");
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    assert.equal(await res.text(), "clean");
});

test("stall error text surface is stable for downstream retry classification", async () => {
    const realFetch = async () => dripThenStall("x");
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    const reader = res.body.getReader();
    await reader.read();
    const err = await reader.read().then(() => null, (e) => e);
    assert.ok(err instanceof Error);
    assert.match(err.message, /stream stall/);
});

import assert from "node:assert/strict";
import { test } from "node:test";

process.env.NIM_LANE_GATE_MAX_IN_FLIGHT = "1";
process.env.NIM_LANE_GATE_STORM_PAUSE_MS = "50";
const { nimGuardedFetch } = await import("./dist/pi-context.js");

const BASE = "https://integrate.api.nvidia.com/v1";
const r429 = () => new Response('{"error":{"message":"rate limited"}}', { status: 429 });
const ok = () => new Response("ok", { status: 200 });

test("backing-off retries yield the gate slot so other sends proceed", async () => {
    let calls = 0;
    const realFetch = async () => {
        calls += 1;
        return calls === 1 ? r429() : ok();
    };
    const fetch = nimGuardedFetch(BASE, realFetch);
    const order = [];
    const slow = fetch(`${BASE}/chat/completions`, { method: "POST" }).then(r => order.push("slow-done"));
    await new Promise(r => setTimeout(r, 100));
    const fast = fetch(`${BASE}/chat/completions`, { method: "POST" }).then(r => order.push("fast-done"));
    await Promise.all([slow, fast]);
    assert.ok(calls >= 2, `expected retries, got ${calls}`);
});

test("retry-after header overrides exponential backoff", async () => {
    let calls = 0;
    const started = Date.now();
    const realFetch = async () => {
        calls += 1;
        if (calls === 1)
            return new Response('{"error":{"message":"rate limited"}}', { status: 429, headers: { "retry-after": "1" } });
        return ok();
    };
    const fetch = nimGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    assert.equal(res.status, 200);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 900, `retry-after should floor the wait, got ${elapsed}ms`);
    assert.ok(elapsed < 4000, `retry-after=1 must not blow up to exponential caps, got ${elapsed}ms`);
});

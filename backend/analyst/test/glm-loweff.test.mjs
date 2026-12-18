import test from "node:test";
import assert from "node:assert/strict";

process.env.PROVIDER_STALL_MS = "300";

const { stallGuardedFetch } = await import("../dist/pi-context.js");

const AMD_BASE = "https://developer.amd.com.cn/radeon/api/v1";
const jsonHeaders = { "content-type": "application/json" };
const okStream = () => new Response(new ReadableStream({ start(c) { c.close(); } }), { status: 200, headers: jsonHeaders });

const captureFetch = () => {
    const bodies = [];
    const fake = async (_input, init) => {
        bodies.push(typeof init?.body === "string" ? JSON.parse(init.body) : null);
        return okStream();
    };
    return { fake, bodies };
};

test("amd lane injects reasoning_effort low on GLM payloads", async () => {
    const { fake, bodies } = captureFetch();
    const guarded = stallGuardedFetch(AMD_BASE, fake, "amd");
    await guarded(AMD_BASE + "/chat/completions", { method: "POST", body: JSON.stringify({ model: "GLM-5.3-Flash", messages: [] }) });
    assert.equal(bodies[0].reasoning_effort, "low");
});

test("amd lane leaves DeepSeek payloads untouched", async () => {
    const { fake, bodies } = captureFetch();
    const guarded = stallGuardedFetch(AMD_BASE, fake, "amd");
    await guarded(AMD_BASE + "/chat/completions", { method: "POST", body: JSON.stringify({ model: "DeepSeek-V4-Flash", messages: [] }) });
    assert.equal(bodies[0].reasoning_effort, undefined);
});

test("an explicit reasoning_effort is never overridden", async () => {
    const { fake, bodies } = captureFetch();
    const guarded = stallGuardedFetch(AMD_BASE, fake, "amd");
    await guarded(AMD_BASE + "/chat/completions", { method: "POST", body: JSON.stringify({ model: "GLM-5.3-Flash", reasoning_effort: "high", messages: [] }) });
    assert.equal(bodies[0].reasoning_effort, "high");
});

test("non-amd lanes never inject reasoning_effort", async () => {
    const { fake, bodies } = captureFetch();
    const guarded = stallGuardedFetch("https://example.com/v1", fake, "example");
    await guarded("https://example.com/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "GLM-5.3-Flash", messages: [] }) });
    assert.equal(bodies[0].reasoning_effort, undefined);
});

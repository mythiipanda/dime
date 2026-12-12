import assert from "node:assert/strict";
import { test } from "node:test";
import { uvarcGuardedFetch } from "./dist/pi-context.js";

const BASE = "https://relay.test/v1";
const res400 = (body) => new Response(body, { status: 400 });
const ok = () => new Response("data: [DONE]\n\n", { status: 200 });

test("retries the relay 'messages' bug 400 and passes the response through", async () => {
    let calls = 0;
    const realFetch = async () => { calls += 1; return calls < 3 ? res400(`{"detail":"'messages'"}`) : ok(); };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    assert.equal(res.status, 200);
    assert.equal(calls, 3);
});

test("does not retry a real 400", async () => {
    let calls = 0;
    const realFetch = async () => { calls += 1; return res400(`{"detail":"bad request"}`); };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    assert.equal(res.status, 400);
    assert.equal(calls, 1);
});

test("non-matching urls pass straight through", async () => {
    let calls = 0;
    const realFetch = async () => { calls += 1; return res400(`{"detail":"'messages'"}`); };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    await fetch("https://other.test/v1/chat/completions", { method: "POST" });
    assert.equal(calls, 1);
});

test("null message content is rewritten to an empty string before sending", async () => {
    const bodies = [];
    const realFetch = async (_url, init) => { bodies.push(init.body); return ok(); };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const payload = { model: "m", messages: [
        { role: "user", content: null },
        { role: "assistant", content: [null, { type: "text", text: "kept" }] },
        { role: "user", content: "fine" },
    ] };
    await fetch(`${BASE}/chat/completions`, { method: "POST", body: JSON.stringify(payload) });
    const sent = JSON.parse(bodies[0]);
    assert.equal(sent.messages[0].content, "");
    assert.deepEqual(sent.messages[1].content, [{ type: "text", text: "kept" }]);
    assert.equal(sent.messages[2].content, "fine");
});

test("clean payloads pass through with only reasoning_effort injected", async () => {
    const bodies = [];
    const realFetch = async (_url, init) => { bodies.push(init.body); return ok(); };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const body = JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }] });
    await fetch(`${BASE}/chat/completions`, { method: "POST", body });
    const sent = JSON.parse(bodies[0]);
    assert.equal(sent.reasoning_effort, "low");
    assert.deepEqual(sent.messages, [{ role: "user", content: "hi" }]);
    assert.equal(sent.model, "m");
});

test("persistent 'messages' 400s exhaust into infra-labeled saturated-lane 429s", async () => {
    process.env.UVARC_RETRY_WINDOW_MS = "1000";
    let calls = 0;
    const realFetch = async () => { calls += 1; return res400(`{"detail":"'messages'"}`); };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    const body = await res.text();
    assert.equal(res.status, 429);
    assert.match(body, /saturated lane/i);
    assert.match(body, /429/);
    delete process.env.UVARC_RETRY_WINDOW_MS;
});

test("persistent 503s exhaust into infra-labeled saturated-lane 429s", async () => {
    process.env.UVARC_RETRY_WINDOW_MS = "1000";
    const realFetch = async () => new Response("upstream unavailable", { status: 503 });
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    const body = await res.text();
    assert.equal(res.status, 429);
    assert.match(body, /saturated lane/i);
    delete process.env.UVARC_RETRY_WINDOW_MS;
});

test("token-overflow 400s are rewritten into overflow-recognizable errors without retries", async () => {
    let calls = 0;
    const overflow = `{"error":{"message":"You passed 65521 input tokens and requested 16 output tokens. However, the model's context length is only 65536"}}`;
    const realFetch = async () => { calls += 1; return res400(overflow); };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    const body = await res.text();
    assert.equal(calls, 1);
    assert.match(body, /prompt is too long/i);
});

test("unrelated 400s pass through untouched", async () => {
    const realFetch = async () => res400(`{"detail":"bad request"}`);
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const res = await fetch(`${BASE}/chat/completions`, { method: "POST" });
    assert.equal(await res.text(), `{"detail":"bad request"}`);
});

test("caps active streams at four until a stream settles", async () => {
    let started = 0;
    const realFetch = async () => {
        started += 1;
        return new Response(new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode("x"));
            }
        }), { status: 200 });
    };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const responses = await Promise.all(Array.from({ length: 4 }, () => fetch(`${BASE}/chat/completions`, { method: "POST" })));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(started, 4);
    const fifthPromise = fetch(`${BASE}/chat/completions`, { method: "POST" });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(started, 4);
    await responses[0].body.cancel();
    const fifth = await fifthPromise;
    assert.equal(started, 5);
    await Promise.all([...responses.slice(1), fifth].map(res => res.body.cancel()));
});

test("load_skill results survive elision while data results truncate", async () => {
    const bodies = [];
    const realFetch = async (_url, init) => { bodies.push(init.body); return ok(); };
    const fetch = uvarcGuardedFetch(BASE, realFetch);
    const big = (n) => "x".repeat(n);
    const messages = [{ role: "user", content: "go" }];
    for (let i = 0; i < 12; i += 1) {
        messages.push({ role: "assistant", content: `step ${i}` });
        messages.push({ role: "tool", name: i === 1 ? "load_skill" : "sql_exec", content: big(2000) });
    }
    await fetch(`${BASE}/chat/completions`, { method: "POST", body: JSON.stringify({ model: "m", messages }) });
    const sent = JSON.parse(bodies[0]);
    const tools = sent.messages.filter((m) => m.role === "tool");
    const skill = tools.find((m) => m.name === "load_skill");
    const sqls = tools.filter((m) => m.name === "sql_exec");
    assert.equal(skill.content.length, 2000);
    const elided = sqls.filter((m) => m.content.includes("[elided"));
    assert.ok(elided.length > 0, "data results still elide");
});

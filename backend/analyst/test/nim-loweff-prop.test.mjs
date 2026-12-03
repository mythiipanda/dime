import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { withLowReasoningEffort, nimGuardedFetch } from "../dist/pi-context.js";
process.env.RETRY_BACKOFF_BASE_MS = "60";

const NIM_BASE = "https://integrate.api.nvidia.com/v1";

const payloadArb = fc.record({
  model: fc.string({ minLength: 1, maxLength: 40 }),
  messages: fc.array(fc.record({ role: fc.constantFrom("user", "assistant", "system"), content: fc.string({ maxLength: 80 }) }), { maxLength: 5 }),
  stream: fc.boolean(),
  max_tokens: fc.integer({ min: 1, max: 8000 }),
  temperature: fc.double({ min: 0, max: 2, noNaN: true })
});

function mockFetch() {
  const calls = [];
  const fn = async (input, init) => {
    calls.push({ input, init });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  return { calls, fn };
}

test("prop: payloads without reasoning_effort gain exactly reasoning_effort low, everything else identical", () => {
  fc.assert(fc.property(payloadArb, payload => {
    const body = JSON.stringify(payload);
    const init = { method: "POST", body, headers: { "content-type": "application/json" } };
    const out = withLowReasoningEffort(init);
    assert.notEqual(out, init);
    const parsed = JSON.parse(out.body);
    assert.equal(parsed.reasoning_effort, "low");
    const { reasoning_effort, ...rest } = parsed;
    assert.deepEqual(JSON.parse(JSON.stringify(rest)), JSON.parse(JSON.stringify(payload)));
    assert.equal(out.method, init.method);
    assert.deepEqual(out.headers, init.headers);
  }));
});

test("prop: an explicit reasoning_effort is never overridden, whatever its value", () => {
  fc.assert(fc.property(payloadArb, fc.oneof(fc.string({ maxLength: 20 }), fc.integer(), fc.boolean(), fc.constant(null)), (payload, effort) => {
    const withEffort = { ...payload, reasoning_effort: effort };
    const init = { body: JSON.stringify(withEffort) };
    const out = withLowReasoningEffort(init);
    assert.equal(out, init);
    assert.equal(JSON.parse(out.body).reasoning_effort, effort);
  }));
});

test("prop: non-json, non-string and missing bodies pass through by reference", () => {
  fc.assert(fc.property(
    fc.oneof(
      fc.constant(undefined),
      fc.constant(null),
      fc.string({ maxLength: 20 }).filter(s => { try { JSON.parse(s); return false; } catch { return true; } }),
      fc.integer()
    ),
    body => {
      const init = body === undefined ? undefined : { body };
      const out = withLowReasoningEffort(init);
      assert.equal(out, init);
    }
  ));
});

test("prop: nimGuardedFetch leaves non-NIM urls byte-identical — same init reference reaches realFetch", async () => {
  const otherHosts = ["https://api.openai.com/v1", "https://api.anthropic.com/v1", "https://keys-train-restricted-continuous.trycloudflare.com", "http://localhost:8000"];
  for (const host of otherHosts) {
    const { calls, fn } = mockFetch();
    const guarded = nimGuardedFetch(NIM_BASE, fn);
    const init = { body: JSON.stringify({ model: "m", messages: [] }) };
    await guarded(`${host}/chat/completions`, init);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init, init, `${host} mutated a non-NIM request`);
  }
});

test("prop: NIM urls get injected while every other field survives", async () => {
  const { calls, fn } = mockFetch();
  const guarded = nimGuardedFetch(NIM_BASE, fn);
  await fc.assert(fc.asyncProperty(payloadArb, async payload => {
    calls.length = 0;
    const init = { body: JSON.stringify(payload) };
    await guarded(`${NIM_BASE}/chat/completions`, init);
    assert.equal(calls.length, 1);
    const sent = JSON.parse(calls[0].init.body);
    assert.equal(sent.reasoning_effort, "low");
    const { reasoning_effort, ...rest } = sent;
    assert.deepEqual(JSON.parse(JSON.stringify(rest)), JSON.parse(JSON.stringify(payload)));
    assert.notEqual(calls[0].init, init);
  }), { numRuns: 15 });
});

test("prop: NIM urls carrying explicit effort pass through untouched", async () => {
  const { calls, fn } = mockFetch();
  const guarded = nimGuardedFetch(NIM_BASE, fn);
  await fc.assert(fc.asyncProperty(payloadArb, fc.constantFrom("low", "medium", "high", "none"), async (payload, effort) => {
    calls.length = 0;
    const init = { body: JSON.stringify({ ...payload, reasoning_effort: effort }) };
    await guarded(`${NIM_BASE}/chat/completions`, init);
    assert.equal(JSON.parse(calls[0].init.body).reasoning_effort, effort);
  }), { numRuns: 15 });
});

test("prop: injection never drops or reorders-lossy any key — key set is exactly payload keys plus reasoning_effort", () => {
  fc.assert(fc.property(payloadArb, fc.dictionary(fc.string({ minLength: 1, maxLength: 12 }).filter(k => k !== "reasoning_effort"), fc.integer(), { maxKeys: 5 }), (payload, extras) => {
    const merged = { ...payload, ...extras };
    const init = { body: JSON.stringify(merged) };
    const out = JSON.parse(withLowReasoningEffort(init).body);
    assert.deepEqual(new Set(Object.keys(out)), new Set([...Object.keys(merged), "reasoning_effort"]));
  }));
});

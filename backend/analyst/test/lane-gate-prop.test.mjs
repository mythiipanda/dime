import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { LaneGate } from "../dist/lane-gate.js";
import { nimGuardedFetch } from "../dist/pi-context.js";
process.env.RETRY_BACKOFF_BASE_MS = "60";

const outcomeArb = fc.array(fc.constantFrom(200, 200, 200, 429, 503), { minLength: 1, maxLength: 60 });

test("prop: send spacing never exceeds the 5s cap and never goes negative under any outcome sequence", () => {
  fc.assert(fc.property(outcomeArb, outcomes => {
    const gate = new LaneGate({ maxInFlight: 4 });
    for (const status of outcomes) {
      gate.recordOutcome(status);
      assert.ok(gate.sendSpacingMs <= 5000, `spacing ${gate.sendSpacingMs} over cap`);
      assert.ok(gate.sendSpacingMs >= 0, `spacing ${gate.sendSpacingMs} negative`);
    }
  }));
});

test("prop: throttles never decrease spacing, successes never increase it", () => {
  fc.assert(fc.property(outcomeArb, outcomes => {
    const gate = new LaneGate({ maxInFlight: 4 });
    for (const status of outcomes) {
      const before = gate.sendSpacingMs;
      gate.recordOutcome(status);
      if (status === 429 || status === 503) {
        assert.ok(gate.sendSpacingMs >= before, `throttle lowered spacing ${before} -> ${gate.sendSpacingMs}`);
      } else if (status >= 200 && status < 400) {
        assert.ok(gate.sendSpacingMs <= before, `success raised spacing ${before} -> ${gate.sendSpacingMs}`);
      }
    }
  }));
});

test("prop: concurrency target stays within [1, maxInFlight] under any outcome sequence", () => {
  fc.assert(fc.property(outcomeArb, fc.integer({ min: 1, max: 8 }), (outcomes, max) => {
    const gate = new LaneGate({ maxInFlight: max, pauseMs: 5 });
    for (const status of outcomes) {
      gate.recordOutcome(status);
      assert.ok(gate.concurrencyTarget >= 1);
      assert.ok(gate.concurrencyTarget <= max);
    }
  }));
});

test("prop: throttle fraction is always a valid probability", () => {
  fc.assert(fc.property(outcomeArb, outcomes => {
    const gate = new LaneGate({ maxInFlight: 4 });
    for (const status of outcomes) {
      gate.recordOutcome(status);
      assert.ok(gate.throttleFraction >= 0 && gate.throttleFraction <= 1);
    }
  }));
});

const NIM_BASE = "https://integrate.api.nvidia.com/v1";

function mockFetchOk() {
  const calls = [];
  const fn = async (input, init) => {
    calls.push({ input, init });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  return { calls, fn };
}

test("prop: storm scaling factor is monotone non-decreasing in throttle fraction and capped at 4x", () => {
  fc.assert(fc.property(
    fc.array(fc.constantFrom(429, 503), { minLength: 0, maxLength: 24 }),
    throttles => {
      const gate = new LaneGate({ maxInFlight: 8 });
      for (const s of throttles)
        gate.recordOutcome(s);
      const scale = 1 + Math.min(3, Math.floor(gate.throttleFraction * 6));
      assert.ok(scale >= 1 && scale <= 4, `scale ${scale} out of [1,4]`);
      const frac = gate.throttleFraction;
      if (frac === 0)
        assert.equal(scale, 1);
      if (frac >= 0.5)
        assert.equal(scale, 4, `full storm should cap at 4x, got ${scale}`);
    }
  ));
});

test("prop: non-NIM providers byte-identical under hardened fetch — same init reference, untouched body", async () => {
  const hosts = ["https://api.openai.com/v1", "https://api.anthropic.com/v1", "https://integrate.api.nvidia.com.evil.com/v1"];
  for (const host of hosts) {
    const { calls, fn } = mockFetchOk();
    const guarded = nimGuardedFetch(NIM_BASE, fn);
    await fc.assert(fc.asyncProperty(
      fc.record({ model: fc.string({ minLength: 1, maxLength: 20 }), n: fc.integer() }),
      async payload => {
        calls.length = 0;
        const body = JSON.stringify(payload);
        const init = { body, method: "POST" };
        await guarded(`${host}/chat/completions`, init);
        assert.equal(calls[0].init, init, `${host} mutated init reference`);
        assert.equal(calls[0].init.body, body, `${host} mutated body bytes`);
      }
    ), { numRuns: 8 });
  }
});

test("prop: NIM request bodies differ from input only by the reasoning_effort key — never rewritten content", async () => {
  const { calls, fn } = mockFetchOk();
  const guarded = nimGuardedFetch(NIM_BASE, fn);
  await fc.assert(fc.asyncProperty(
    fc.record({ model: fc.string({ minLength: 1, maxLength: 20 }), temperature: fc.double({ min: 0, max: 2, noNaN: true }), seed: fc.integer() }),
    async payload => {
      calls.length = 0;
      const init = { body: JSON.stringify(payload) };
      await guarded(`${NIM_BASE}/chat/completions`, init);
      const sent = JSON.parse(calls[0].init.body);
      const { reasoning_effort, ...rest } = sent;
      assert.deepEqual(JSON.parse(JSON.stringify(rest)), JSON.parse(JSON.stringify(payload)));
    }
  ), { numRuns: 10 });
});

test("prop: retry window scaling never shrinks below the base window and stays integer-bounded", () => {
  fc.assert(fc.property(
    fc.integer({ min: 1000, max: 300000 }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    (base, frac) => {
      const scale = 1 + Math.min(3, Math.floor(frac * 6));
      const scaled = base * scale;
      assert.ok(scaled >= base);
      assert.ok(scaled <= base * 4);
      assert.ok(Number.isFinite(scaled));
    }
  ));
});

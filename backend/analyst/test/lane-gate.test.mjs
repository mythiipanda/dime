import assert from "node:assert/strict";
import { test } from "node:test";
import { LaneGate, laneGateFromEnv } from "../dist/lane-gate.js";

test("gate caps concurrent acquisitions at the initial target", async () => {
    const gate = new LaneGate({ maxInFlight: 2, pauseMs: 20 });
    let active = 0;
    let peak = 0;
    const worker = async () => {
        await gate.acquire();
        active += 1;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, 25));
        active -= 1;
        gate.release();
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker()]);
    assert.equal(peak, 2);
});

test("storm outcomes halve the concurrency target down to a floor of one", () => {
    const events = [];
    const gate = new LaneGate({ maxInFlight: 8, windowSize: 8, stormFraction: 0.5, pauseMs: 20, onEvent: msg => events.push(msg) });
    assert.equal(gate.concurrencyTarget, 8);
    for (let i = 0; i < 8; i += 1)
        gate.recordOutcome(429);
    assert.equal(gate.concurrencyTarget, 4);
    gate.recordOutcome(429);
    assert.equal(gate.concurrencyTarget, 2);
    gate.recordOutcome(429);
    assert.equal(gate.concurrencyTarget, 1);
    for (let i = 0; i < 6; i += 1)
        gate.recordOutcome(503);
    assert.equal(gate.concurrencyTarget, 1);
    assert.ok(events.some(msg => msg.includes("storm detected")));
});

test("mixed outcomes below the storm fraction leave the target unchanged", () => {
    const gate = new LaneGate({ maxInFlight: 8, windowSize: 10, stormFraction: 0.5, pauseMs: 20 });
    for (let i = 0; i < 10; i += 1)
        gate.recordOutcome(i % 3 === 0 ? 429 : 200);
    assert.equal(gate.concurrencyTarget, 8);
});

test("a throttled response pauses new acquisitions for the cooldown", async () => {
    const gate = new LaneGate({ maxInFlight: 4, pauseMs: 60 });
    gate.recordOutcome(429);
    const started = Date.now();
    await gate.acquire();
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 40, `acquire returned after ${elapsed}ms, expected the storm cooldown`);
    gate.release();
});

test("consecutive successes recover the target one step at a time", () => {
    const events = [];
    const gate = new LaneGate({ maxInFlight: 8, windowSize: 8, stormFraction: 0.5, pauseMs: 20, recoverAfter: 4, onEvent: msg => events.push(msg) });
    for (let i = 0; i < 8; i += 1)
        gate.recordOutcome(429);
    const depressed = gate.concurrencyTarget;
    assert.ok(depressed < 8);
    for (let i = 0; i < 4; i += 1)
        gate.recordOutcome(200);
    assert.equal(gate.concurrencyTarget, depressed + 1);
    for (let round = 0; round < 20; round += 1)
        for (let i = 0; i < 4; i += 1)
            gate.recordOutcome(200);
    assert.equal(gate.concurrencyTarget, 8);
    assert.ok(events.some(msg => msg.includes("lane recovered")));
});

test("one throttled response resets the recovery streak", () => {
    const gate = new LaneGate({ maxInFlight: 8, windowSize: 8, stormFraction: 0.9, pauseMs: 20, recoverAfter: 4 });
    for (let i = 0; i < 8; i += 1)
        gate.recordOutcome(429);
    const depressed = gate.concurrencyTarget;
    for (let i = 0; i < 3; i += 1)
        gate.recordOutcome(200);
    gate.recordOutcome(429);
    for (let i = 0; i < 3; i += 1)
        gate.recordOutcome(200);
    assert.equal(gate.concurrencyTarget, depressed);
    gate.recordOutcome(200);
    assert.equal(gate.concurrencyTarget, depressed + 1);
});

test("release wakes a queued acquisition once a slot frees", async () => {
    const gate = new LaneGate({ maxInFlight: 1, pauseMs: 20 });
    await gate.acquire();
    let woke = false;
    const waiting = gate.acquire().then(() => { woke = true; });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(woke, false);
    gate.release();
    await waiting;
    assert.equal(woke, true);
    gate.release();
});

test("laneGateFromEnv returns null when the ceiling is zero or negative", () => {
    process.env.NIM_TEST_GATE_MAX_IN_FLIGHT = "0";
    assert.equal(laneGateFromEnv("NIM_TEST_GATE"), null);
    process.env.NIM_TEST_GATE_MAX_IN_FLIGHT = "-2";
    assert.equal(laneGateFromEnv("NIM_TEST_GATE"), null);
    delete process.env.NIM_TEST_GATE_MAX_IN_FLIGHT;
});

test("laneGateFromEnv defaults to a ceiling of eight and honours overrides", () => {
    delete process.env.NIM_TEST_GATE2_MAX_IN_FLIGHT;
    const gate = laneGateFromEnv("NIM_TEST_GATE2");
    assert.ok(gate instanceof LaneGate);
    assert.equal(gate.concurrencyTarget, 8);
    process.env.NIM_TEST_GATE2_MAX_IN_FLIGHT = "3";
    assert.equal(laneGateFromEnv("NIM_TEST_GATE2").concurrencyTarget, 3);
    delete process.env.NIM_TEST_GATE2_MAX_IN_FLIGHT;
});

test("throttles widen send spacing and successes decay it back", async () => {
    const gate = new LaneGate({ maxInFlight: 2, pauseMs: 5 });
    assert.equal(gate.sendSpacingMs, 0);
    for (let i = 0; i < 4; i += 1)
        gate.recordOutcome(429);
    assert.ok(gate.sendSpacingMs >= 2000, `spacing ${gate.sendSpacingMs}`);
    for (let i = 0; i < 8; i += 1)
        gate.recordOutcome(429);
    assert.equal(gate.sendSpacingMs, 5000, "spacing caps at 5s");
    for (let i = 0; i < 20; i += 1)
        gate.recordOutcome(200);
    assert.ok(gate.sendSpacingMs < 5000, "spacing decays on success");
});

test("acquire enforces the adapted spacing between send starts", async () => {
    const gate = new LaneGate({ maxInFlight: 4, pauseMs: 5 });
    gate.recordOutcome(429);
    const spacing = gate.sendSpacingMs;
    assert.equal(spacing, 500);
    await gate.acquire();
    gate.release();
    const t0 = Date.now();
    await gate.acquire();
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= spacing - 25, `second acquire not spaced: ${elapsed}ms < ${spacing}ms`);
    gate.release();
});

test("throttleFraction reflects the rolling outcome window", () => {
    const gate = new LaneGate({ maxInFlight: 2 });
    assert.equal(gate.throttleFraction, 0);
    gate.recordOutcome(429);
    gate.recordOutcome(200);
    assert.ok(Math.abs(gate.throttleFraction - 0.5) < 0.01);
    gate.recordOutcome(200);
    gate.recordOutcome(200);
    assert.ok(gate.throttleFraction < 0.3);
});

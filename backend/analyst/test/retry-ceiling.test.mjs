import test from "node:test";
import assert from "node:assert/strict";
import { createProviderRetryStormGuard, retryHardCeilingMs } from "../dist/pi-execution.js";

function makeGuard(events = {}) {
    const fired = { budget: [], ceiling: [], stopped: [] };
    const guard = createProviderRetryStormGuard(
        () => {},
        reason => fired.stopped.push(reason),
        burned => fired.budget.push(burned),
        90_000,
        burned => fired.ceiling.push(burned),
        300_000
    );
    return { guard, fired };
}

test("hard ceiling fires exactly once when cumulative retry delay crosses it", () => {
    const { guard, fired } = makeGuard();
    for (let i = 0; i < 7; i++)
        guard({ type: "auto_retry_start", delayMs: 50_000 });
    assert.equal(fired.ceiling.length, 1);
    assert.equal(fired.ceiling[0] >= 300_000, true);
});

test("hard ceiling does not fire below the threshold", () => {
    const { guard, fired } = makeGuard();
    for (let i = 0; i < 5; i++)
        guard({ type: "auto_retry_start", delayMs: 50_000 });
    assert.equal(fired.ceiling.length, 0);
    assert.equal(fired.budget.length, 1);
});

test("ceiling scales down for short run budgets", () => {
    assert.equal(retryHardCeilingMs(1_500_000), 300_000);
    assert.equal(retryHardCeilingMs(600_000), 240_000);
    assert.equal(retryHardCeilingMs(undefined), 300_000);
});

test("silence watchdog defaults and override", async () => {
    const { silenceWatchdogMs } = await import("../dist/pi-execution.js");
    assert.equal(silenceWatchdogMs(undefined), 300_000);
    assert.equal(silenceWatchdogMs(120_000), 120_000);
});

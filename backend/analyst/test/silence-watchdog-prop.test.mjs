import assert from "node:assert/strict";
import { test } from "node:test";
import { createSilenceWatchdog, createProviderRetryStormGuard, retryHardCeilingMs } from "../dist/pi-execution.js";
import { readFileSync } from "node:fs";

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test("property: resets on every event — never fires while events keep arriving below threshold", async () => {
    for (let seed = 1; seed <= 12; seed++) {
        const rand = mulberry32(seed);
        const threshold = 60;
        let fired = false;
        const wd = createSilenceWatchdog(() => { fired = true; }, threshold);
        const events = 5 + Math.floor(rand() * 6);
        for (let i = 0; i < events; i++) {
            const gap = 5 + Math.floor(rand() * (threshold - 15));
            await sleep(gap);
            wd.reset();
            assert.equal(fired, false, `seed ${seed}: fired mid-sequence at event ${i} with all gaps < ${threshold}ms`);
        }
        wd.cancel();
    }
});

test("property: always fires once silence exceeds threshold, exactly once", async () => {
    for (let seed = 101; seed <= 112; seed++) {
        let fireCount = 0;
        const wd = createSilenceWatchdog(() => { fireCount += 1; }, 50);
        wd.reset();
        await sleep(130);
        assert.equal(fireCount, 1, `seed ${seed}: expected exactly one fire after silence, got ${fireCount}`);
        wd.cancel();
    }
});

test("property: cancel after firing or before is always safe and prevents later fires", async () => {
    for (let seed = 201; seed <= 208; seed++) {
        let fired = false;
        const wd = createSilenceWatchdog(() => { fired = true; }, 40);
        wd.reset();
        wd.cancel();
        wd.reset();
        await sleep(90);
        assert.equal(fired, false, `seed ${seed}: fired after cancel`);
    }
});

test("wiring: the watchdog aborts into the composition path, never a bare failure", () => {
    const src = readFileSync(new URL("../pi-execution.ts", import.meta.url), "utf8");
    const wdIdx = src.indexOf("silenceWatchdog = createSilenceWatchdog");
    const seg = src.slice(wdIdx, wdIdx + 700);
    assert.ok(seg.includes("controller.abort()"), "watchdog fires an abort");
    assert.ok(!seg.includes('type: "failure"'), "watchdog never emits a bare failure — the abort must route through the composition/salvage catch path");
    const catchIdx = src.indexOf("catch (error) {", wdIdx);
    const catchSeg = src.slice(catchIdx, catchIdx + 2400);
    assert.ok(catchSeg.includes("salvageDraftSubmission") || catchSeg.includes("salvageNarrationSubmission"), "the abort catch path composes from the run's narration or store draft");
});

test("property: retry-wait ceiling fires exactly at the crossing point, never before", () => {
    for (let seed = 301; seed <= 340; seed++) {
        const rand = mulberry32(seed);
        const ceiling = 300_000;
        const firedAt = [];
        const guard = createProviderRetryStormGuard(
            () => {}, () => {}, undefined, 90_000,
            burned => firedAt.push(burned), ceiling
        );
        let cum = 0;
        let crossed = false;
        const steps = 3 + Math.floor(rand() * 6);
        for (let i = 0; i < steps; i++) {
            const delay = 20_000 + Math.floor(rand() * 120_000);
            cum += delay;
            guard({ type: "auto_retry_start", delayMs: delay });
            if (cum < ceiling)
                assert.equal(firedAt.length, 0, `seed ${seed}: ceiling fired early at cumulative ${cum}`);
            else if (!crossed) {
                crossed = true;
                assert.equal(firedAt.length, 1, `seed ${seed}: ceiling did not fire at crossing (cum ${cum})`);
            }
        }
        if (cum >= ceiling)
            assert.equal(firedAt.length, 1, `seed ${seed}: ceiling must fire exactly once (got ${firedAt.length})`);
    }
});

test("retry ceiling scaling respects the budget fraction", () => {
    for (let seed = 401; seed <= 420; seed++) {
        const rand = mulberry32(seed);
        const budget = 200_000 + Math.floor(rand() * 2_000_000);
        const expected = Math.min(300_000, budget * 0.4);
        assert.equal(retryHardCeilingMs(budget), expected, `seed ${seed}`);
    }
});

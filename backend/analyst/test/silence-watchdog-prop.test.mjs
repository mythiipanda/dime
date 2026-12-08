import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSilenceWatchdog, createProviderRetryStormGuard, retryHardCeilingMs, createPiExecution } from "../dist/pi-execution.js";

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

test("property: resets on every event — never fires while events keep arriving below threshold", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (let seed = 1; seed <= 12; seed++) {
        const rand = mulberry32(seed);
        const threshold = 60;
        let fired = false;
        const wd = createSilenceWatchdog(() => { fired = true; }, threshold);
        const events = 5 + Math.floor(rand() * 6);
        for (let i = 0; i < events; i++) {
            const gap = 1 + Math.floor(rand() * (threshold - 1));
            t.mock.timers.tick(gap);
            wd.reset();
            assert.equal(fired, false, `seed ${seed}: fired mid-sequence at event ${i} with all gaps < ${threshold}ms`);
        }
        wd.cancel();
    }
});

test("boundary: fires exactly at the threshold crossing, never one millisecond before", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let fireCount = 0;
    const wd = createSilenceWatchdog(() => { fireCount += 1; }, 100);
    wd.reset();
    t.mock.timers.tick(99);
    assert.equal(fireCount, 0, "fired before the threshold elapsed");
    t.mock.timers.tick(1);
    assert.equal(fireCount, 1, "must fire exactly when silence reaches the threshold");
    t.mock.timers.tick(1000);
    assert.equal(fireCount, 1, "must fire exactly once no matter how long the silence continues");
    wd.cancel();
});

test("property: always fires once silence exceeds threshold, exactly once", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (let seed = 101; seed <= 112; seed++) {
        let fireCount = 0;
        const wd = createSilenceWatchdog(() => { fireCount += 1; }, 50);
        wd.reset();
        t.mock.timers.tick(50);
        assert.equal(fireCount, 1, `seed ${seed}: expected exactly one fire after silence, got ${fireCount}`);
        wd.cancel();
    }
});

test("property: cancel after firing or before is always safe and prevents later fires", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (let seed = 201; seed <= 208; seed++) {
        let fired = false;
        const wd = createSilenceWatchdog(() => { fired = true; }, 40);
        wd.reset();
        wd.cancel();
        wd.reset();
        t.mock.timers.tick(500);
        assert.equal(fired, false, `seed ${seed}: fired after cancel`);
    }
});

function assistantMessage(text = "") {
    return {
        role: "assistant",
        content: text ? [{ type: "text", text }] : [],
        stopReason: "stop"
    };
}

function validContext(cwd) {
    return {
        q: "How many points per game did the Miami Heat average in 2025-26?",
        history: [],
        model: { provider: "fixture", model: "fixture", apiKey: "synthetic" },
        sources: [],
        cwd,
        agentDir: join(cwd, "agent"),
        bridge: { python: "python", cwd, env: { DIME_WAREHOUSE: join(cwd, "warehouse.duckdb") } }
    };
}

function makeBridge() {
    const results = new Map();
    const sqlExec = {
        name: "sql_exec",
        async execute(callId) {
            const ref = `sql_${callId}`;
            const structuredContent = {
                ref,
                tool: "sql_exec",
                result: { ok: true, rows: [{ pts: 112.4, efg: 54.1, season: "2025-26" }], row_count: 1 },
                evidence: { ref, tool: "sql_exec", ok: true, row_count: 1 },
                isError: false
            };
            results.set(ref, { ref, callId, tool: "sql_exec", args: {}, response: { content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent, isError: false } });
            return { content: [{ type: "text", text: JSON.stringify(structuredContent.result) }], structuredContent };
        }
    };
    return { tools: [sqlExec], results, close: async () => {} };
}

const SALVAGEABLE_NARRATION = "The synthetic fixture shows the Miami Heat averaged 112.4 points per game in 2025-26 with a 54.1 effective field goal percentage across the sample, figures this narration carries in full because the run went silent before submit_answer completed.";

function makeHangingSessionFactory() {
    return async options => {
        const rejecters = [];
        const session = {
            messages: [],
            agent: { state: { messages: [] }, steer() {} },
            sessionManager: {
                appendMessage() {},
                appendCustomEntry() {},
                getBranch() { return []; }
            },
            subscribe() {},
            async prompt() {
                if (!session.messages.some(message => message.role === "assistant")) {
                    const sql = options.tools.find(tool => tool.name === "sql_exec");
                    await sql.execute("watchdog-evidence", { sql: "select 112.4" });
                    session.messages.push({ role: "toolResult", name: "sql_exec", content: [{ type: "text", text: JSON.stringify({ ok: true, rows: [{ pts: 112.4 }] }) }] });
                    session.messages.push(assistantMessage(SALVAGEABLE_NARRATION));
                }
                return new Promise((_resolve, reject) => { rejecters.push(reject); });
            },
            async abort() {
                for (const reject of rejecters.splice(0))
                    reject(new Error("aborted"));
            },
            dispose() {}
        };
        return session;
    };
}

test("wiring: a silence abort mid-run terminates through the composition path with a salvaged answer, never a bare failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "dime-watchdog-wiring-"));
    const eventLoopKeepalive = setTimeout(() => {}, 4000);
    try {
        const execution = createPiExecution({
            resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
            connectTools: async () => makeBridge(),
            createSession: makeHangingSessionFactory(),
            abortGraceMs: 30,
            silenceWatchdogMs: 50
        });
        const collected = (async () => {
            const events = [];
            for await (const event of execution.stream(validContext(root)))
                events.push(event);
            return events;
        })();
        const neverClosed = new Promise((_, reject) => {
            const timer = setTimeout(() => reject(new Error("stream never closed — the silence watchdog did not unwind the hung run through the abort path")), 5000);
            timer.unref();
        });
        const events = await Promise.race([collected, neverClosed]);
        const watchdogEvents = events.filter(event => event.type === "tool_call" && event.name === "silence_watchdog");
        assert.equal(watchdogEvents.length, 1, "the watchdog fires exactly once");
        const terminals = events.filter(event => event.type === "answer" || event.type === "failure" || event.type === "client_abort");
        assert.equal(terminals.length, 1, JSON.stringify(events));
        assert.equal(terminals[0].type, "answer", "the abort must route through the composition/salvage catch path — a bare failure means the watchdog bypassed composition");
        assert.equal(terminals[0].path, "narration_salvage", "the terminal answer is composed from the run's narration");
        assert.ok(terminals[0].text.includes("112.4"), "the salvaged answer carries the narrated figures");
        assert.equal(events.filter(event => event.type === "closed").length, 1, "the run closes after the terminal outcome — the abort unwound the hung prompt");
    }
    finally {
        clearTimeout(eventLoopKeepalive);
        rmSync(root, { recursive: true, force: true });
    }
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

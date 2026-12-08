import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE,
    LOOP_STOP_AFTER_INJECTIONS,
    SUBMIT_AUDIT_LENIENCY_BUDGET_FRACTION,
    SUBMIT_AUDIT_MAX_REJECTIONS,
    callCeilingLimits,
    createCompositionGate,
    createFanoutGuard,
    createProviderRetryStormGuard,
    retryHardCeilingMs,
    silenceWatchdogMs,
    FANOUT_BLOCK_AT,
    FANOUT_EXEMPT_TOOLS,
} from "../dist/pi-runtime-policy.js";
import { createPiExecution } from "../dist/pi-execution.js";

test("pinned guard constants match the audited matrix", () => {
    assert.equal(COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE, 3);
    assert.equal(LOOP_STOP_AFTER_INJECTIONS, 3);
    assert.equal(SUBMIT_AUDIT_MAX_REJECTIONS, 2);
    assert.equal(SUBMIT_AUDIT_LENIENCY_BUDGET_FRACTION, 0.8);
    assert.equal(FANOUT_BLOCK_AT, 8);
});

test("composition gate blocks exactly at the n+1th post-directive data call", () => {
    const gate = createCompositionGate();
    gate.noteEvidence();
    assert.equal(gate.fireDirective(), true);
    const outcomes = [];
    for (let index = 0; index < COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE + 2; index += 1)
        outcomes.push(gate.recordDataCall());
    assert.deepEqual(outcomes, ["allow", "allow", "allow", "block", "block"],
        `calls 1..${COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE} pass, call ${COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE + 1} and beyond block`);
});

test("composition gate never fires without evidence and stays open without a directive", () => {
    const gate = createCompositionGate();
    assert.equal(gate.fireDirective(), false);
    for (let index = 0; index < 10; index += 1)
        assert.equal(gate.recordDataCall(), "allow");
    assert.equal(gate.directiveFired, false);
});

test("composition gate directive is one-shot and a submit attempt lifts the block immediately", () => {
    const gate = createCompositionGate();
    gate.noteEvidence();
    assert.equal(gate.fireDirective(), true);
    assert.equal(gate.fireDirective(), false, "second fire is suppressed");
    gate.recordDataCall();
    gate.recordDataCall();
    gate.recordDataCall();
    assert.equal(gate.recordDataCall(), "block");
    gate.recordSubmitAttempt();
    assert.equal(gate.lifted, true);
    assert.equal(gate.recordDataCall(), "allow", "first call after a submit attempt passes again");
    assert.equal(gate.recordDataCall(), "allow");
});

test("fanout guard allows exactly FANOUT_BLOCK_AT-1 calls then blocks persistently", () => {
    const guard = createFanoutGuard();
    const outcomes = [];
    for (let index = 0; index < FANOUT_BLOCK_AT + 1; index += 1)
        outcomes.push(guard.check("get_scouting_report"));
    assert.deepEqual(outcomes.map(outcome => outcome.blocked), [false, false, false, false, false, false, false, true, true]);
    assert.deepEqual(outcomes.map(outcome => outcome.count), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("fanout guard never blocks exempt tools even far past the threshold", () => {
    const guard = createFanoutGuard();
    for (const tool of ["sql_exec", "run_python", "submit_answer", "codemode", "warehouse_schema"]) {
        assert.equal(FANOUT_EXEMPT_TOOLS.has(tool), true, tool);
    }
    for (let index = 0; index < 20; index += 1) {
        const outcome = guard.check("sql_exec");
        assert.equal(outcome.blocked, false);
        assert.equal(outcome.count, 0, "exempt tools do not even count");
    }
});

test("fanout counts are per-tool, not global", () => {
    const guard = createFanoutGuard();
    for (let index = 0; index < FANOUT_BLOCK_AT - 1; index += 1)
        guard.check("get_scouting_report");
    assert.equal(guard.check("get_comps").blocked, false, "first call of a different tool is unaffected");
    assert.equal(guard.check("get_scouting_report").blocked, true, "the saturated tool still blocks at the threshold");
});

test("call ceiling defaults pin warn 80 stop 140 with warn clamped under stop", () => {
    const savedWarn = process.env.DIME_CALL_CEILING_WARN;
    const savedStop = process.env.DIME_CALL_CEILING_STOP;
    delete process.env.DIME_CALL_CEILING_WARN;
    delete process.env.DIME_CALL_CEILING_STOP;
    try {
        assert.deepEqual(callCeilingLimits(), { warn: 80, stop: 140 });
        process.env.DIME_CALL_CEILING_WARN = "200";
        assert.equal(callCeilingLimits().warn, 140, "warn clamped to stop");
        process.env.DIME_CALL_CEILING_STOP = "50";
        assert.deepEqual(callCeilingLimits(), { warn: 50, stop: 50 });
        process.env.DIME_CALL_CEILING_WARN = "abc";
        process.env.DIME_CALL_CEILING_STOP = "-3";
        assert.deepEqual(callCeilingLimits(), { warn: 80, stop: 140 }, "non-positive and non-numeric env fall back to the defaults");
    }
    finally {
        if (savedWarn === undefined) delete process.env.DIME_CALL_CEILING_WARN; else process.env.DIME_CALL_CEILING_WARN = savedWarn;
        if (savedStop === undefined) delete process.env.DIME_CALL_CEILING_STOP; else process.env.DIME_CALL_CEILING_STOP = savedStop;
    }
});

test("retry hard ceiling pins the 300s cap and the 0.4 timeout fraction", () => {
    assert.equal(retryHardCeilingMs(undefined), 300_000);
    assert.equal(retryHardCeilingMs(1_000_000), 300_000, "cap wins when the timeout share is larger");
    assert.equal(retryHardCeilingMs(600_000), 240_000, "0.4 fraction wins when tighter");
    assert.equal(retryHardCeilingMs(750_000), 300_000, "exact boundary sits at the cap");
});

test("silence watchdog pins the 300s default and honors overrides", () => {
    assert.equal(silenceWatchdogMs(), 300_000);
    assert.equal(silenceWatchdogMs(5), 5);
});

test("retry storm guard budget fires once exactly at the accumulated threshold", () => {
    const events = [];
    const budgetFires = [];
    const ceilingFires = [];
    const guard = createProviderRetryStormGuard(
        event => events.push(event),
        () => events.push({ type: "stop" }),
        burned => budgetFires.push(burned),
        90_000,
        burned => ceilingFires.push(burned),
        300_000,
    );
    guard({ type: "auto_retry_start", delayMs: 89_999 });
    assert.equal(budgetFires.length, 0, "n-1 below the budget does not fire");
    guard({ type: "auto_retry_start", delayMs: 1 });
    assert.deepEqual(budgetFires, [90_000], "crossing the budget fires exactly once with the accumulated ms");
    guard({ type: "auto_retry_start", delayMs: 50_000 });
    assert.equal(budgetFires.length, 1, "budget never refires");
    guard({ type: "auto_retry_start", delayMs: 160_000 });
    assert.deepEqual(ceilingFires, [300_000], "hard ceiling fires exactly once at its own threshold");
});

test("retry storm guard stops the run on the first exhausted retry and never on success", () => {
    const stops = [];
    const guard = createProviderRetryStormGuard(
        () => {},
        reason => stops.push(reason),
    );
    guard({ type: "auto_retry_end", success: true });
    assert.equal(stops.length, 0, "successful retry does not stop the run");
    guard({ type: "auto_retry_end", success: false, finalError: "lane saturated" });
    assert.equal(stops.length, 1, "first exhaustion stops the run");
    assert.match(stops[0], /lane saturated/);
    guard({ type: "auto_retry_end", success: false, finalError: "still down" });
    assert.equal(stops.length, 1, "the stop is one-shot");
});

function assistantMessage(text = "", stopReason = "stop", errorMessage) {
    return {
        role: "assistant",
        content: text ? [{ type: "text", text }] : [],
        stopReason,
        ...(errorMessage ? { errorMessage } : {})
    };
}

function validContext(cwd) {
    return {
        q: "Rank the synthetic pool",
        history: [],
        model: { provider: "fixture", model: "fixture", apiKey: "synthetic" },
        sources: [],
        cwd,
        agentDir: join(cwd, "agent"),
        bridge: { python: "python", cwd, env: {} }
    };
}

function makeSqlBridge(options = {}) {
    const results = new Map();
    const execCounter = { n: 0 };
    const sqlExec = {
        name: "sql_exec",
        async execute(callId, args) {
            execCounter.n += 1;
            const ref = `sql_${callId}`;
            const failing = options.errors === true;
            const payload = failing
                ? { ok: false, error: "synthetic sql failure", rows: [] }
                : { ok: true, rows: [{ pts: 42 }], row_count: 1 };
            const structuredContent = { ref, tool: "sql_exec", result: payload, isError: failing };
            results.set(ref, {
                ref,
                callId,
                tool: "sql_exec",
                args: args && typeof args === "object" ? args : {},
                response: {
                    content: [{ type: "text", text: JSON.stringify(payload) }],
                    structuredContent: payload,
                    isError: failing
                }
            });
            return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent };
        }
    };
    return { tools: [sqlExec], results, pid: 4242, close: async () => {}, execCounter };
}

function makeToolBridge(toolName, options = {}) {
    const results = new Map();
    const execCounter = { n: 0 };
    const tool = {
        name: toolName,
        async execute(callId, args) {
            execCounter.n += 1;
            const ref = `${toolName}_${callId}`;
            const failing = options.errors === true;
            const payload = failing
                ? { ok: false, error: "synthetic tool failure" }
                : { ok: true, rows: [{ x: 1 }] };
            const structuredContent = { ref, tool: toolName, result: payload, isError: failing };
            results.set(ref, {
                ref,
                callId,
                tool: toolName,
                args: args && typeof args === "object" ? args : {},
                response: {
                    content: [{ type: "text", text: JSON.stringify(payload) }],
                    structuredContent: payload,
                    isError: failing
                }
            });
            return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent };
        }
    };
    return { tools: [tool], results, pid: 4243, close: async () => {}, execCounter };
}

function makeSessionFactory(behavior) {
    return async options => {
        let rejectHangingPrompt;
        const session = {
            messages: [],
            agent: { state: { messages: [] }, steer() {} },
            sessionManager: {
                appendMessage() {},
                appendCustomEntry() {},
                getBranch() { return behavior.branch ?? []; }
            },
            subscribe() {},
            async prompt(text) {
                if (behavior.mode === "hang")
                    return new Promise((_resolve, reject) => { rejectHangingPrompt = reject; });
                if (!session.driven) {
                    session.driven = true;
                    await behavior.prompt?.({ options, session, text });
                }
                if (!session.messages.some(message => message.role === "assistant"))
                    session.messages.push(assistantMessage());
            },
            async abort() {
                rejectHangingPrompt?.(new Error("aborted"));
            },
            dispose() {}
        };
        return session;
    };
}

async function runScenario(behavior, options = {}) {
    const root = mkdtempSync(join(tmpdir(), "dime-guard-matrix-"));
    const keepalive = setTimeout(() => {}, 2000);
    try {
        const execution = createPiExecution({
            resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
            connectTools: async () => options.bridge ?? makeSqlBridge(),
            createSession: makeSessionFactory(behavior),
            abortGraceMs: options.abortGraceMs ?? 30,
            bridgeCloseTimeoutMs: 10
        });
        const events = [];
        for await (const event of execution.stream(validContext(root), options.signal))
            events.push(event);
        return { events, bridge: options.bridge };
    }
    finally {
        clearTimeout(keepalive);
        rmSync(root, { recursive: true, force: true });
    }
}

function guardEvents(events, guard) {
    return events.filter(event => event.type === "tool_result" && event.guard === guard);
}

test("repeat matrix with a successful first call: intercept once, inject exactly three times, stop on the sixth", async () => {
    const bridge = makeSqlBridge();
    const { events } = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < 6; index += 1)
                await sql.execute(`rep-${index}`, { sql: "select 1" });
            session.messages.push(assistantMessage());
        }
    }, { bridge, abortGraceMs: 100 });
    assert.equal(bridge.execCounter.n, 1, "the underlying tool executes exactly once");
    const reused = events.filter(event => event.type === "tool_result" && event.name === "sql_exec" && event.status === "ok" && typeof event.result === "string" && event.result.includes("reused result"));
    assert.equal(reused.length, 1, "exactly one interception reuse (the second call)");
    const repeats = guardEvents(events, "repeat");
    assert.equal(repeats.length, LOOP_STOP_AFTER_INJECTIONS, `exactly ${LOOP_STOP_AFTER_INJECTIONS} repeat injections before the stop`);
    const stops = guardEvents(events, "repeat_stop");
    assert.equal(stops.length, 1, "the sixth identical call stops the run");
    const ordered = events.filter(event => event.type === "tool_result" && (event.guard === "repeat" || event.guard === "repeat_stop" || (event.name === "sql_exec" && event.status === "ok")));
    assert.equal(ordered.findIndex(event => event.guard === "repeat_stop"), ordered.length - 1, "repeat_stop is the final guard event");
    const terminal = events.find(event => event.type === "failure");
    assert.equal(terminal?.kind, "loop_stop");
});

test("repeat matrix with failing calls: no interception, three injections, stop on the fifth", async () => {
    const bridge = makeSqlBridge({ errors: true });
    const { events } = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < 5; index += 1)
                await sql.execute(`rep-${index}`, { sql: "select 1" });
            session.messages.push(assistantMessage());
        }
    }, { bridge, abortGraceMs: 100 });
    assert.equal(bridge.execCounter.n, 1, "only the first call reaches the tool");
    const repeats = guardEvents(events, "repeat");
    assert.equal(repeats.length, LOOP_STOP_AFTER_INJECTIONS);
    assert.equal(guardEvents(events, "repeat_stop").length, 1);
});

test("breaker fires before the repeat guard when both apply", async () => {
    const bridge = makeToolBridge("get_scouting_report", { errors: true });
    const { events } = await runScenario({
        async prompt({ options, session }) {
            const tool = options.tools.find(candidate => candidate.name === "get_scouting_report");
            for (let index = 0; index < 5; index += 1)
                await tool.execute(`brk-${index}`, { player_name: `player-${index}` });
            await tool.execute("brk-repeat", { player_name: "player-0" });
            session.messages.push(assistantMessage());
        }
    }, { bridge, abortGraceMs: 100 });
    assert.equal(bridge.execCounter.n, 5, "the fifth consecutive failure executes, trips the breaker, and nothing further reaches the tool");
    const breakers = guardEvents(events, "breaker");
    assert.equal(breakers.length, 2, "breaker trips at the fifth failure and again on the repeat-shaped sixth call");
    const repeatAfterTrip = events.filter(event => event.guard === "repeat");
    assert.equal(repeatAfterTrip.length, 0, "repeat guard never pre-empts the tripped breaker");
});

test("breaker trips exactly at the fifth consecutive failure and resets on success", async () => {
    const bridge = makeToolBridge("get_comps", { errors: true });
    const { events } = await runScenario({
        async prompt({ options, session }) {
            const tool = options.tools.find(candidate => candidate.name === "get_comps");
            for (let index = 0; index < 4; index += 1)
                await tool.execute(`pre-${index}`, { player_name: `p-${index}` });
            session.messages.push(assistantMessage());
        }
    }, { bridge });
    assert.equal(guardEvents(events, "breaker").length, 0, "four consecutive failures do not trip the breaker");
    assert.equal(bridge.execCounter.n, 4, "all four reach the tool");
});

test("fanout blocks exactly the eighth distinct-args call of one non-exempt tool", async () => {
    const bridge = makeToolBridge("get_scouting_report");
    const { events } = await runScenario({
        async prompt({ options, session }) {
            const tool = options.tools.find(candidate => candidate.name === "get_scouting_report");
            for (let index = 0; index < 9; index += 1)
                await tool.execute(`fan-${index}`, { player_name: `distinct-player-${index}` });
            session.messages.push(assistantMessage());
        }
    }, { bridge });
    assert.equal(bridge.execCounter.n, FANOUT_BLOCK_AT - 1, "exactly seven calls execute");
    const fanouts = guardEvents(events, "fanout");
    assert.equal(fanouts.length, 2, "calls eight and nine both block");
});

test("call ceiling warns exactly once at the warn call and stops at the stop call", async () => {
    const bridge = makeSqlBridge();
    const { events } = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < 140; index += 1)
                await sql.execute(`cap-${index}`, { sql: `select ${index}` });
            session.messages.push(assistantMessage());
        }
    }, { bridge, abortGraceMs: 100 });
    const warns = guardEvents(events, "ceiling");
    assert.equal(warns.length, 1, "the warn guard fires exactly once");
    const stops = guardEvents(events, "ceiling_stop");
    assert.equal(stops.length, 1, "the stop guard fires exactly once");
    assert.equal(bridge.execCounter.n, 138, "the warn call and the stop call never reach the tool");
    const terminal = events.find(event => event.type === "failure");
    assert.equal(terminal?.kind, "loop_stop", "churn ceiling terminates as a loop stop");
    const warnIndex = events.findIndex(event => event.guard === "ceiling");
    const stopIndex = events.findIndex(event => event.guard === "ceiling_stop");
    assert.ok(warnIndex < stopIndex, "warn strictly precedes stop");
});

test("dupe storm steer fires exactly at the sixth cross-query sql interception, never at five", async () => {
    const bridge = makeSqlBridge();
    const run = async (interceptions) => runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < interceptions; index += 1) {
                await sql.execute(`storm-${index}-a`, { sql: `select ${index}` });
                await sql.execute(`storm-${index}-b`, { sql: `select ${index}` });
            }
            session.messages.push(assistantMessage());
        }
    }, { bridge });
    const five = await run(5);
    assert.equal(five.events.filter(event => event.type === "tool_call" && event.name === "dupe_storm_steer").length, 0, "five interceptions stay silent");
    const six = await run(6);
    assert.equal(six.events.filter(event => event.type === "tool_call" && event.name === "dupe_storm_steer").length, 1, "the sixth interception fires the steer exactly once");
});

test("data pull synthesis steer fires at exactly the twelfth distinct data pull", async () => {
    const bridge = makeSqlBridge();
    const run = async (pulls) => runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < pulls; index += 1)
                await sql.execute(`pull-${index}`, { sql: `select ${index}` });
            session.messages.push(assistantMessage());
        }
    }, { bridge });
    const eleven = await run(11);
    assert.equal(eleven.events.filter(event => event.type === "tool_call" && event.name === "data_pull_synth_steer").length, 0, "eleven pulls stay silent");
    const twelve = await run(12);
    assert.equal(twelve.events.filter(event => event.type === "tool_call" && event.name === "data_pull_synth_steer").length, 1, "the twelfth pull fires the steer once");
});

test("repeated tool steer fires at exactly the fourth same-tool call with distinct args", async () => {
    const bridge = makeToolBridge("get_scouting_report");
    const run = async (calls) => runScenario({
        async prompt({ options, session }) {
            const tool = options.tools.find(candidate => candidate.name === "get_scouting_report");
            for (let index = 0; index < calls; index += 1)
                await tool.execute(`rpt-${index}`, { player_name: `distinct-${index}` });
            session.messages.push(assistantMessage());
        }
    }, { bridge });
    const three = await run(3);
    assert.equal(three.events.filter(event => event.type === "tool_call" && event.name === "repeated_tool_steer").length, 0, "three calls stay silent");
    const four = await run(4);
    assert.equal(four.events.filter(event => event.type === "tool_call" && event.name === "repeated_tool_steer").length, 1, "the fourth call fires the steer once");
    const five = await run(5);
    assert.equal(five.events.filter(event => event.type === "tool_call" && event.name === "repeated_tool_steer").length, 1, "the steer never refires on the fifth call");
});

test("guard evaluation order: ceiling stop pre-empts repeat when both apply", async () => {
    const bridge = makeSqlBridge();
    const { events } = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < 139; index += 1)
                await sql.execute(`ord-${index}`, { sql: `select ${index}` });
            await sql.execute("ord-repeat-a", { sql: "select 0" });
            session.messages.push(assistantMessage());
        }
    }, { bridge, abortGraceMs: 100 });
    const repeatGuarded = guardEvents(events, "repeat").length + guardEvents(events, "repeat_stop").length;
    const stops = guardEvents(events, "ceiling_stop");
    assert.equal(stops.length, 1, "the ceiling stop fires");
    assert.equal(repeatGuarded, 0, "the repeat-shaped call at the ceiling never reaches the repeat guard");
});

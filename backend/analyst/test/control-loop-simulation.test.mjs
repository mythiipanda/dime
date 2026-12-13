import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalArgsKey, createPiExecution } from "../dist/pi-execution.js";
import { RunJournal, RunTraceRecorder } from "../dist/run-journal.js";

const INVARIANT = {
    terminalUnique: "terminal-outcome-uniqueness",
    closeOnce: "close-exactly-once",
    terminalBeforeClose: "terminal-precedes-close",
    noPostCloseEvents: "no-events-after-close",
    provenance: "provenance-continuity",
    cache: "cache-coherence",
};

const TERMINAL_TYPES = new Set(["answer", "failure", "client_abort"]);

function assistantMessage(text = "", stopReason = "stop", errorMessage, extraContent = []) {
    const content = [...extraContent];
    if (text)
        content.push({ type: "text", text });
    return {
        role: "assistant",
        content,
        stopReason,
        ...(errorMessage ? { errorMessage } : {})
    };
}

function validContext(cwd, extra = {}) {
    return {
        q: "Say hello",
        history: [],
        model: { provider: "fixture", model: "fixture", apiKey: "synthetic" },
        sources: [],
        cwd,
        agentDir: join(cwd, "agent"),
        bridge: { python: "python", cwd, env: { DIME_WAREHOUSE: join(cwd, "warehouse.duckdb") } },
        ...extra
    };
}

function sourceResultFixture(ref, callId, args, isError, rows = [{ pts: 42 }], meta = {}) {
    const structuredContent = {
        ref,
        tool: "sql_exec",
        result: isError ? { ok: false, error: "synthetic sql failure", rows: [] } : { ok: true, rows, row_count: rows.length, meta },
        evidence: { ref, tool: "sql_exec", ok: !isError, row_count: isError ? 0 : rows.length },
        isError
    };
    return {
        record: {
            ref,
            callId,
            tool: "sql_exec",
            args,
            response: {
                content: [{ type: "text", text: JSON.stringify(structuredContent.result) }],
                isError
            }
        },
        output: {
            content: [{ type: "text", text: JSON.stringify(structuredContent.result) }],
            structuredContent
        }
    };
}

function makeBridge(options = {}) {
    const results = new Map();
    const executions = [];
    const sqlExec = {
        name: "sql_exec",
        async execute(callId, args) {
            executions.push({ callId, args });
            const ref = `sql_${callId}`;
            const cleanArgs = args && typeof args === "object" && !Array.isArray(args) ? args : {};
            const schemaMeta = options.gdrSchema === true
                ? { gdr_schema: { fingerprint: "a".repeat(64), tables: ["silver_player_season"] }, tables: ["silver_player_season"] }
                : {};
            const { record, output } = sourceResultFixture(ref, callId, cleanArgs, options.errors === true, options.rows, schemaMeta);
            results.set(ref, record);
            return output;
        }
    };
    return {
        tools: [sqlExec],
        results,
        executions,
        pid: undefined,
        closeCalls: 0,
        async close() { this.closeCalls += 1; }
    };
}

function scriptedSessionFactory(steps, probe) {
    return async options => {
        let rejectHangingPrompt;
        let sequence = 0;
        const session = {
            messages: [],
            agent: { state: { messages: [] }, steer() {} },
            sessionManager: {
                appendMessage() {},
                appendCustomEntry() {},
                getBranch() { return []; }
            },
            subscribe() {},
            async prompt(text) {
                probe.prompts.push(text);
                const step = steps.shift();
                if (!step) {
                    session.messages.push(assistantMessage());
                    return;
                }
                if (step.hang)
                    return new Promise((_resolve, reject) => { rejectHangingPrompt = reject; });
                const toolCallBlocks = [];
                const toolResults = [];
                for (const call of step.calls ?? []) {
                    const tool = options.tools.find(candidate => candidate.name === call.tool);
                    assert.ok(tool, `scripted tool ${call.tool} must exist in the production tool list`);
                    const callId = call.id ?? `sim-${sequence}`;
                    sequence += 1;
                    toolCallBlocks.push({ type: "toolCall", id: callId, name: call.tool, arguments: call.args });
                    let resultText;
                    try {
                        const output = await tool.execute(callId, call.args, undefined, undefined, undefined);
                        resultText = output?.content?.[0]?.text ?? JSON.stringify(output?.structuredContent ?? null);
                        if (call.expect)
                            assert.match(String(resultText), call.expect);
                    }
                    catch (error) {
                        resultText = error instanceof Error ? error.message : String(error);
                    }
                    toolResults.push({
                        role: "toolResult",
                        toolCallId: callId,
                        name: call.tool,
                        content: [{ type: "text", text: String(resultText ?? "") }]
                    });
                }
                if (toolCallBlocks.length > 0)
                    session.messages.push({ role: "assistant", stopReason: "toolUse", content: toolCallBlocks });
                session.messages.push(...toolResults);
                session.messages.push(assistantMessage(step.text ?? "", step.error ? "error" : "stop", step.error));
                if (step.after)
                    step.after({ session, options });
            },
            async abort() {
                rejectHangingPrompt?.(new Error("aborted"));
            },
            dispose() {}
        };
        return session;
    };
}

function makeRuntime(overrides = {}) {
    return {
        resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
        connectTools: async () => overrides.bridge,
        createSession: overrides.createSession,
        abortGraceMs: overrides.abortGraceMs ?? 30,
        ...(overrides.silenceWatchdogMs !== undefined ? { silenceWatchdogMs: overrides.silenceWatchdogMs } : {}),
        ...(overrides.executionFactory ? { executionFactory: overrides.executionFactory } : {})
    };
}

async function simulate(script, options = {}) {
    const root = mkdtempSync(join(tmpdir(), "dime-control-loop-sim-"));
    const keepalive = setTimeout(() => {}, 2000);
    try {
        writeFileSync(join(root, "warehouse.duckdb"), "deterministic-synthetic-warehouse-bytes");
        const bridge = options.bridge ?? makeBridge();
        const probe = { prompts: [], bridge };
        const deps = {
            resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
            connectTools: async () => bridge,
            createSession: options.scripted === false ? undefined : scriptedSessionFactory(Array.isArray(script) ? [...script] : script, probe),
            abortGraceMs: options.abortGraceMs ?? 30,
            ...(options.silenceWatchdogMs !== undefined ? { silenceWatchdogMs: options.silenceWatchdogMs } : {})
        };
        if (options.deps)
            Object.assign(deps, options.deps);
        const execution = (options.executionFactory ?? createPiExecution)(deps);
        const journal = new RunJournal(join(root, "journal"));
        const runId = "run-" + "d".repeat(32);
        const recorder = new RunTraceRecorder(journal, runId);
        const context = validContext(root, options.context ?? {});
        recorder.start({ q: context.q, model: context.model });
        const events = [];
        for await (const event of execution.stream(context, options.signal)) {
            recorder.observe(event);
            events.push(event);
        }
        const terminal = events.find(event => TERMINAL_TYPES.has(event.type));
        recorder.finish(terminal?.type === "answer" ? "completed" : terminal?.type === "client_abort" ? "aborted" : "failed", {});
        await journal.flush(runId);
        const trace = await journal.trace(runId);
        return { events, rows: trace?.events ?? [], journal, runId, probe, bridge, root, recorder };
    }
    finally {
        clearTimeout(keepalive);
    }
}

function cleanup(sim) {
    rmSync(sim.root, { recursive: true, force: true });
}

function submissionRefs(submission) {
    const refs = new Set();
    for (const block of submission?.blocks ?? [])
        for (const anchor of block.anchors ?? [])
            if (typeof anchor?.ref === "string")
                refs.add(anchor.ref);
    for (const artifact of submission?.artifacts ?? [])
        for (const source of artifact?.sources ?? [])
            if (typeof source?.ref === "string")
                refs.add(source.ref);
    return refs;
}

function canonicalKey(name, args) {
    return `${name}:${canonicalArgsKey(args ?? {})}`;
}

function classifyToolOutcome(toolResult) {
    if (!toolResult)
        return "missing";
    if (toolResult.guard)
        return "interception";
    if (typeof toolResult.result === "string" && toolResult.result.includes("evidence cache hit"))
        return "cache-hit";
    if (typeof toolResult.result === "string" && toolResult.result.startsWith("reused result of"))
        return "repeat-reuse";
    return toolResult.status === "ok" ? "fresh" : "fresh-failure";
}

function checkInvariants(events, rows) {
    const violations = [];
    const terminals = events.filter(event => TERMINAL_TYPES.has(event.type));
    if (terminals.length !== 1)
        violations.push({ invariant: INVARIANT.terminalUnique, detail: `expected exactly one terminal outcome, saw ${terminals.length}: ${terminals.map(event => event.type).join(",")}` });
    const closedEvents = events.filter(event => event.type === "closed");
    if (closedEvents.length !== 1)
        violations.push({ invariant: INVARIANT.closeOnce, detail: `expected exactly one closed event, saw ${closedEvents.length}` });
    if (terminals.length > 0 && closedEvents.length > 0) {
        const terminalIndex = events.indexOf(terminals[0]);
        const closeIndex = events.indexOf(closedEvents[0]);
        if (!(terminalIndex < closeIndex))
            violations.push({ invariant: INVARIANT.terminalBeforeClose, detail: `terminal at ${terminalIndex} must precede close at ${closeIndex}` });
    }
    const closeIndex = events.findIndex(event => event.type === "closed");
    if (closeIndex !== -1 && events.slice(closeIndex + 1).length > 0)
        violations.push({ invariant: INVARIANT.noPostCloseEvents, detail: `${events.length - closeIndex - 1} events follow close` });

    const sourceRefs = [];
    for (const event of events) {
        if (event.type !== "source")
            continue;
        if (sourceRefs.includes(event.record.ref))
            violations.push({ invariant: INVARIANT.provenance, detail: `duplicate source ref emission ${event.record.ref}` });
        sourceRefs.push(event.record.ref);
    }
    for (const terminal of terminals) {
        if (terminal.type !== "answer" || !terminal.submission)
            continue;
        for (const ref of submissionRefs(terminal.submission))
            if (!sourceRefs.includes(ref))
                violations.push({ invariant: INVARIANT.provenance, detail: `answer cites ref ${ref} with no source provenance event in this run` });
    }

    if (rows.length > 0) {
        for (let index = 0; index < rows.length; index += 1) {
            if (rows[index].seq !== index + 1) {
                violations.push({ invariant: INVARIANT.provenance, detail: `journal seq discontinuity at row ${index}: saw ${rows[index].seq}` });
                break;
            }
        }
        let lastSourceCount = 0;
        let lastCacheHits = 0;
        for (const row of rows) {
            const sourceCount = Array.isArray(row.source_refs) ? row.source_refs.length : 0;
            if (sourceCount < lastSourceCount) {
                violations.push({ invariant: INVARIANT.provenance, detail: `journal source_refs shrank from ${lastSourceCount} to ${sourceCount} at seq ${row.seq}` });
                break;
            }
            lastSourceCount = Math.max(lastSourceCount, sourceCount);
            const cacheHits = row.context?.cache_hits ?? 0;
            if (cacheHits < lastCacheHits) {
                violations.push({ invariant: INVARIANT.cache, detail: `journal cache_hits counter regressed from ${lastCacheHits} to ${cacheHits} at seq ${row.seq}` });
                break;
            }
            lastCacheHits = Math.max(lastCacheHits, cacheHits);
        }
        const duplicateTerminals = Math.max(...rows.map(row => row.context?.duplicate_terminal_events ?? 0));
        if (duplicateTerminals > 0)
            violations.push({ invariant: INVARIANT.terminalUnique, detail: `journal recorded ${duplicateTerminals} duplicate terminal events` });
        const maxTerminalCount = Math.max(...rows.map(row => row.context?.terminal_events ?? 0));
        if (maxTerminalCount > 1)
            violations.push({ invariant: INVARIANT.terminalUnique, detail: `journal terminal_events reached ${maxTerminalCount}` });
        const finalRefs = rows.at(-1)?.source_refs ?? [];
        for (const ref of sourceRefs)
            if (!finalRefs.includes(ref)) {
                violations.push({ invariant: INVARIANT.provenance, detail: `journal final source_refs missing ${ref}` });
                break;
            }
    }

    const freshByKey = new Map();
    for (let index = 0; index < events.length; index += 1) {
        const event = events[index];
        if (event.type !== "tool_call" || event.name !== "sql_exec")
            continue;
        const key = canonicalKey(event.name, event.args);
        const outcome = events.slice(index + 1).find(candidate => candidate.type === "tool_result" && candidate.name === event.name);
        const classification = classifyToolOutcome(outcome);
        if (classification === "fresh") {
            const seen = freshByKey.get(key) ?? 0;
            freshByKey.set(key, seen + 1);
            if (seen + 1 > 1)
                violations.push({ invariant: INVARIANT.cache, detail: `identical ${key} executed fresh ${seen + 1} times — repeat executions must be intercepted or served from cache` });
        }
    }
    return violations;
}

function assertInvariantClean(events, rows) {
    const violations = checkInvariants(events, rows);
    assert.deepEqual(violations, [], JSON.stringify({ violations, types: events.map(event => event.type) }, null, 1));
}

const CLEAN_TEXT = "A synthetic verified answer with no warehouse figures.";

function submitCall(text, extra = {}) {
    return { tool: "submit_answer", args: { blocks: [{ text, ...(extra.anchors ? { anchors: extra.anchors } : {}) }] }, expect: extra.expect };
}

function figureSubmission(ref) {
    return {
        tool: "submit_answer",
        args: {
            blocks: [{
                text: "The synthetic fixture row carries 42 points in this deterministic control-loop simulation, and that figure is anchored to the warehouse evidence row.",
                anchors: [{ ref, row: 0, columns: ["pts"] }]
            }]
        }
    };
}

test("simulation: happy-path submit satisfies every named invariant", async () => {
    const sim = await simulate([
        { calls: [submitCall(CLEAN_TEXT, { expect: /Answer submitted/ })] }
    ]);
    try {
        assertInvariantClean(sim.events, sim.rows);
        const terminal = sim.events.find(event => event.type === "answer");
        assert.equal(terminal.path, "submit");
        assert.equal(terminal.text, CLEAN_TEXT);
        assert.equal(sim.bridge.closeCalls, 1, "production close semantics close the bridge exactly once");
        assert.ok(sim.rows.length > 0, "journal rows recorded through the production recorder");
        assert.equal(sim.rows.at(-1).context.terminal_events, 1);
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: host steers a narrating model into submission without breaking invariants", async () => {
    const narration = "The synthetic fixture row carries 42 points in this deterministic control-loop simulation. ".repeat(4).trim();
    const sim = await simulate([
        { calls: [{ tool: "sql_exec", args: { sql: "select pts from synthetic" } }], text: narration },
        { calls: [figureSubmission("sql_sim-0")] }
    ]);
    try {
        assertInvariantClean(sim.events, sim.rows);
        assert.equal(sim.events.filter(event => event.type === "answer").length, 1);
        const steers = sim.events.filter(event => event.type === "tool_call" && /steer|interception|reprompt/.test(event.name ?? ""));
        assert.ok(steers.length >= 1, "the host control loop must steer a narrating model toward submit_answer");
        const terminal = sim.events.find(event => event.type === "answer");
        assert.equal(terminal.path, "submit");
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: provenance continuity binds anchored figures to in-run source events", async () => {
    const sim = await simulate([
        { calls: [{ tool: "sql_exec", args: { sql: "select pts from synthetic" } }, figureSubmission("sql_sim-0")] }
    ]);
    try {
        assertInvariantClean(sim.events, sim.rows);
        const terminal = sim.events.find(event => event.type === "answer");
        assert.equal(terminal.type, "answer");
        assert.equal(terminal.path, "submit");
        const sourceEvents = sim.events.filter(event => event.type === "source");
        assert.ok(sourceEvents.some(event => event.record.ref === "sql_sim-0"), "the anchor ref must trace to a source event");
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: identical repeat executions are intercepted after exactly one fresh run", async () => {
    const args = { sql: "select pts from synthetic" };
    const sim = await simulate([
        {
            calls: [
                { tool: "sql_exec", args },
                { tool: "sql_exec", args },
                { tool: "sql_exec", args },
                submitCall(CLEAN_TEXT)
            ]
        }
    ]);
    try {
        assertInvariantClean(sim.events, sim.rows);
        assert.equal(sim.bridge.executions.length, 1, "the underlying bridge executes the identical query exactly once");
        const interceptions = sim.events.filter(event => event.type === "tool_result" && event.guard === "repeat");
        const reuses = sim.events.filter(event => event.type === "tool_result" && typeof event.result === "string" && event.result.startsWith("reused result of"));
        assert.equal(interceptions.length + reuses.length, 2, "both duplicate calls are absorbed by the repeat machinery");
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: cross-run evidence cache hit re-executes nothing", async () => {
    const cacheRoot = mkdtempSync(join(tmpdir(), "dime-control-loop-cache-"));
    const cachePath = join(cacheRoot, "evidence-cache.sqlite3");
    const args = { sql: "select pts from synthetic_cache_probe" };
    try {
        const first = await simulate([
            { calls: [{ tool: "sql_exec", args }, submitCall(CLEAN_TEXT)] }
        ], { context: { evidenceCache: cachePath } });
        try {
            assertInvariantClean(first.events, first.rows);
            assert.equal(first.bridge.executions.length, 1);
        }
        finally {
            cleanup(first);
        }
        const second = await simulate([
            { calls: [{ tool: "sql_exec", args }, submitCall(CLEAN_TEXT)] }
        ], { context: { evidenceCache: cachePath } });
        try {
            assertInvariantClean(second.events, second.rows);
            assert.equal(second.bridge.executions.length, 0, "the second run must serve the identical call from the evidence cache without re-executing the bridge");
            const hits = second.events.filter(event => event.type === "tool_result" && typeof event.result === "string" && event.result.includes("evidence cache hit"));
            assert.equal(hits.length, 1);
            const cacheRefs = second.events.filter(event => event.type === "source").map(event => event.record.ref);
            assert.ok(cacheRefs.some(ref => ref.startsWith("evc_")), "cache-hit source refs carry the evc_ provenance prefix");
        }
        finally {
            cleanup(second);
        }
    }
    finally {
        rmSync(cacheRoot, { recursive: true, force: true });
    }
});

test("simulation: opt-in GDR plan bank reuses one exact cross-run sql_exec decision", async () => {
    const shared = mkdtempSync(join(tmpdir(), "dime-gdr-control-loop-"));
    const cachePath = join(shared, "evidence-cache.sqlite3");
    const bankPath = join(shared, "gdr-plan-bank.sqlite3");
    const priorPilot = process.env.DIME_GDR_PILOT;
    const priorBank = process.env.DIME_GDR_PLAN_BANK;
    process.env.DIME_GDR_PILOT = "1";
    process.env.DIME_GDR_PLAN_BANK = bankPath;
    const args = { sql: "select player, pts from silver_player_season order by 2 desc, 1" };
    try {
        const script = () => [{ calls: [{ tool: "sql_exec", args }, submitCall(CLEAN_TEXT)] }];
        const first = await simulate(script(), { bridge: makeBridge({ gdrSchema: true, rows: [{ player: "a", pts: 1 }, { player: "b", pts: 2 }] }), context: { evidenceCache: cachePath } });
        try {
            assert.equal(first.bridge.executions.length, 1);
            assert.equal(first.events.filter(event => event.type === "tool_result" && typeof event.result === "string" && event.result.includes("gdr plan bank hit")).length, 0);
        }
        finally {
            cleanup(first);
        }
        const second = await simulate(script(), { bridge: makeBridge({ gdrSchema: true, rows: [{ player: "a", pts: 1 }, { player: "b", pts: 2 }] }), context: { evidenceCache: cachePath } });
        try {
            assert.equal(second.bridge.executions.length, 0, "the exact repeated sql_exec decision must be bank-served without bridge execution");
            const hits = second.events.filter(event => event.type === "tool_result" && typeof event.result === "string" && event.result.includes("gdr plan bank hit"));
            assert.equal(hits.length, 1);
            assert.equal(hits[0].rows, 2);
            const refs = second.events.filter(event => event.type === "source").map(event => event.record.ref);
            assert.ok(refs.some(ref => ref.startsWith("gdr_")), `expected gdr provenance in ${JSON.stringify(refs)}`);
            assert.ok(!second.events.some(event => event.type === "source" && event.record.tool === "submit_answer" && event.record.ref.startsWith("gdr_")));
            assert.equal(second.events.find(event => event.type === "answer")?.path, "submit", "submit_answer remains the model-mediated terminal path");
        }
        finally {
            cleanup(second);
        }
    }
    finally {
        if (priorPilot === undefined)
            delete process.env.DIME_GDR_PILOT;
        else
            process.env.DIME_GDR_PILOT = priorPilot;
        if (priorBank === undefined)
            delete process.env.DIME_GDR_PLAN_BANK;
        else
            process.env.DIME_GDR_PLAN_BANK = priorBank;
        rmSync(shared, { recursive: true, force: true });
    }
});

test("simulation: GDR pilot flag off is fully inert", async () => {
    const shared = mkdtempSync(join(tmpdir(), "dime-gdr-off-control-loop-"));
    const cachePath = join(shared, "evidence-cache.sqlite3");
    const bankPath = join(shared, "gdr-plan-bank.sqlite3");
    const priorPilot = process.env.DIME_GDR_PILOT;
    const priorBank = process.env.DIME_GDR_PLAN_BANK;
    delete process.env.DIME_GDR_PILOT;
    process.env.DIME_GDR_PLAN_BANK = bankPath;
    const args = { sql: "select player, pts from silver_player_season order by 2 desc, 1" };
    try {
        const sim = await simulate([{ calls: [{ tool: "sql_exec", args }, submitCall(CLEAN_TEXT)] }], { bridge: makeBridge({ gdrSchema: true, rows: [{ player: "a", pts: 1 }, { player: "b", pts: 2 }] }), context: { evidenceCache: cachePath } });
        try {
            assert.equal(sim.bridge.executions.length, 1);
            assert.equal(existsSync(bankPath), false, "the bank file must not even be opened while the pilot is off");
            assert.ok(!sim.events.some(event => event.type === "source" && event.record.ref.startsWith("gdr_")));
            assert.ok(!sim.events.some(event => event.type === "tool_result" && typeof event.result === "string" && event.result.includes("gdr plan bank hit")));
        }
        finally {
            cleanup(sim);
        }
    }
    finally {
        if (priorPilot === undefined)
            delete process.env.DIME_GDR_PILOT;
        else
            process.env.DIME_GDR_PILOT = priorPilot;
        if (priorBank === undefined)
            delete process.env.DIME_GDR_PLAN_BANK;
        else
            process.env.DIME_GDR_PLAN_BANK = priorBank;
        rmSync(shared, { recursive: true, force: true });
    }
});

test("simulation: fatal audit rejection then clean resubmission keeps journal counters truthful", async () => {
    const fabricated = "A synthetic player scored 123456 points in 2025-26 according to the fabricated audit fixture.";
    const sim = await simulate([
        { calls: [submitCall(fabricated, { expect: /Not submitted/ }), submitCall(CLEAN_TEXT, { expect: /Answer submitted/ })] }
    ]);
    try {
        assertInvariantClean(sim.events, sim.rows);
        const terminal = sim.events.find(event => event.type === "answer");
        assert.equal(terminal.text, CLEAN_TEXT);
        const auditRejections = sim.events.filter(event => event.type === "tool_result" && event.name === "submit_answer_audit" && event.status === "fail");
        assert.ok(auditRejections.length >= 1, "the fabricated figure must be audit-rejected");
        assert.ok(!sim.events.some(event => event.type === "answer" && JSON.stringify(event.submission ?? {}).includes("123456")), "rejected content never reaches the terminal answer");
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: provider error is a single failure terminal with clean close semantics", async () => {
    const sim = await simulate([
        { error: "provider exploded" }
    ]);
    try {
        assertInvariantClean(sim.events, sim.rows);
        const terminal = sim.events.find(event => event.type === "failure");
        assert.ok(terminal, JSON.stringify(sim.events.map(event => event.type)));
        assert.notEqual(terminal.kind, "incomplete_run");
        assert.equal(sim.bridge.closeCalls, 1);
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: submit then crash still yields exactly one terminal outcome", async () => {
    const sim = await simulate([
        { calls: [submitCall(CLEAN_TEXT)], error: "provider exploded after banking the answer" }
    ]);
    try {
        assertInvariantClean(sim.events, sim.rows);
        assert.equal(sim.events.filter(event => event.type === "answer").length, 1);
        assert.equal(sim.events.filter(event => event.type === "failure").length, 0);
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: client abort is unique, precedes close, and ends the stream", async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5);
    try {
        const sim = await simulate([{ hang: true }], { signal: controller.signal, abortGraceMs: 100 });
        try {
            assertInvariantClean(sim.events, sim.rows);
            assert.equal(sim.events.filter(event => event.type === "client_abort").length, 1);
        }
        finally {
            cleanup(sim);
        }
    }
    finally {
        clearTimeout(timer);
    }
});

test("simulation: silence watchdog produces one failure and no trailing events after close", async () => {
    const sim = await simulate([{ hang: true }], { silenceWatchdogMs: 5, abortGraceMs: 100 });
    try {
        assertInvariantClean(sim.events, sim.rows);
        const terminal = sim.events.find(event => event.type === "failure");
        assert.equal(terminal.kind, "silence_watchdog");
        assert.equal(sim.events.at(-1).type, "closed");
    }
    finally {
        cleanup(sim);
    }
});

function mutantCopy(name, mutate) {
    const parent = mkdtempSync(join(tmpdir(), `dime-mutant-${name}-`));
    const target = join(parent, "dist");
    cpSync(new URL("../dist", import.meta.url).pathname, target, { recursive: true });
    symlinkSync(join(new URL("..", import.meta.url).pathname, "node_modules"), join(parent, "node_modules"), "dir");
    const victim = join(target, mutate.file);
    const source = readFileSync(victim, "utf8");
    assert.ok(source.includes(mutate.search), `mutation target must exist verbatim: ${mutate.search}`);
    assert.equal(source.split(mutate.search).length - 1, 1, `mutation target must be unique: ${mutate.search}`);
    writeFileSync(victim, source.replace(mutate.search, mutate.replace));
    return { parent, module: pathToFileURL(join(target, "pi-execution.js")).href };
}

async function runMutant(name, mutate, script, options = {}) {
    const mutant = mutantCopy(name, mutate);
    try {
        const imported = await import(mutant.module);
        const sim = await simulate(script, { ...options, executionFactory: imported.createPiExecution });
        try {
            return sim;
        }
        catch (error) {
            cleanup(sim);
            throw error;
        }
    }
    finally {
        rmSync(mutant.parent, { recursive: true, force: true });
    }
}

function invariantViolation(sim, invariant) {
    return checkInvariants(sim.events, sim.rows).filter(violation => violation.invariant === invariant);
}

test("mutant: bypassing the terminal gate violates terminal-outcome-uniqueness", async () => {
    const repeatArgs = { sql: "select pts from synthetic_repeat_storm" };
    const sim = await runMutant("terminal-gate", {
        file: "pi-execution.js",
        search: "if (!terminalGate.accept(event))",
        replace: "if (!terminalGate.accept(event) && event.type === \"never\")"
    }, [
        {
            calls: [
                submitCall(CLEAN_TEXT),
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs }
            ]
        }
    ]);
    cleanup(sim);
    assert.equal(sim.events.filter(event => event.type === "failure").length, 1, "the loop-stop failure fires mid-run after the banked submission");
    const violations = invariantViolation(sim, INVARIANT.terminalUnique);
    assert.ok(violations.length > 0, "the terminal-gate mutant must leak the banked answer as a second terminal outcome after the loop-stop failure");
    assert.ok(sim.events.filter(event => TERMINAL_TYPES.has(event.type)).length > 1, "mutant stream carries multiple terminal outcomes");
    const terminals = sim.events.filter(event => TERMINAL_TYPES.has(event.type));
    assert.deepEqual(terminals.map(event => event.type), ["failure", "answer"], "the mutant emits the loop-stop failure then resurrects the banked answer");
});

test("control: the unmutated loop suppresses the banked answer after a loop-stop failure", async () => {
    const repeatArgs = { sql: "select pts from synthetic_repeat_storm" };
    const sim = await simulate([
        {
            calls: [
                submitCall(CLEAN_TEXT),
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs },
                { tool: "sql_exec", args: repeatArgs }
            ]
        }
    ]);
    try {
        assertInvariantClean(sim.events, sim.rows);
        const terminals = sim.events.filter(event => TERMINAL_TYPES.has(event.type));
        assert.equal(terminals.length, 1);
        assert.equal(terminals[0].type, "failure");
        assert.equal(terminals[0].kind, "loop_stop");
    }
    finally {
        cleanup(sim);
    }
});

test("mutant: a duplicated close emission violates close-exactly-once", async () => {
    const sim = await runMutant("double-close", {
        file: "pi-execution.js",
        search: "emit({ type: \"closed\", pid: bridgePid });",
        replace: "emit({ type: \"closed\", pid: bridgePid }); emit({ type: \"closed\", pid: bridgePid });"
    }, [
        { calls: [submitCall(CLEAN_TEXT)] }
    ]);
    cleanup(sim);
    assert.ok(invariantViolation(sim, INVARIANT.closeOnce).length > 0, "the double-close mutant must violate close-exactly-once");
    assert.equal(sim.events.filter(event => event.type === "closed").length, 2);
});

test("mutant: dropped source emission violates provenance-continuity", async () => {
    const sim = await runMutant("provenance-drop", {
        file: "pi-execution.js",
        search: "throw new Error(\"Tool result has no source record\");\n                emit({ type: \"source\", record });",
        replace: "throw new Error(\"Tool result has no source record\");"
    }, [
        { calls: [{ tool: "sql_exec", args: { sql: "select pts from synthetic" } }, figureSubmission("sql_sim-0")] }
    ]);
    cleanup(sim);
    assert.equal(sim.events.filter(event => event.type === "answer").length, 1, "the mutant still emits an anchored answer — only provenance recording is broken");
    assert.ok(invariantViolation(sim, INVARIANT.provenance).length > 0, "dropping source emission must break provenance continuity for anchored answers");
});

test("mutant: disabling repeat interception violates cache-coherence", async () => {
    const args = { sql: "select pts from synthetic_repeat_cache" };
    const sim = await runMutant("repeat-interception", {
        file: "pi-execution.js",
        search: "if (entry.count >= (tool.name === \"run_status\" ? 3 : 2)) {",
        replace: "if (entry.count >= 9999) {"
    }, [
        {
            calls: [
                { tool: "sql_exec", args },
                { tool: "sql_exec", args },
                submitCall(CLEAN_TEXT)
            ]
        }
    ]);
    cleanup(sim);
    assert.equal(sim.bridge.executions.length, 2, "the mutant re-executes the identical call against the bridge");
    const violations = invariantViolation(sim, INVARIANT.cache);
    assert.ok(violations.length > 0, "the repeat-interception mutant must violate cache-coherence: identical calls fresh-execute twice");
});

test("mutant: disabling cross-run cache lookup re-executes a warm-cache call the repeat scenario assertion catches", async () => {
    const cacheRoot = mkdtempSync(join(tmpdir(), "dime-mutant-cache-run-"));
    const cachePath = join(cacheRoot, "evidence-cache.sqlite3");
    const args = { sql: "select pts from synthetic_cache_probe" };
    try {
        const first = await simulate([
            { calls: [{ tool: "sql_exec", args }, submitCall(CLEAN_TEXT)] }
        ], { context: { evidenceCache: cachePath } });
        cleanup(first);
        assert.equal(first.bridge.executions.length, 1);
        const sim = await runMutant("cache-lookup", {
            file: "pi-execution.js",
            search: "const hit = cacheable.store.lookup(cacheable.key);",
            replace: "const hit = undefined;"
        }, [
            { calls: [{ tool: "sql_exec", args }, submitCall(CLEAN_TEXT)] }
        ], { context: { evidenceCache: cachePath } });
        cleanup(sim);
        assert.equal(sim.bridge.executions.length, 1, "the lookup mutant re-executes against a warm cache — the cross-run cache-coherence scenario assertion (zero executions) catches this mutant");
        assert.ok(!sim.events.some(event => event.type === "tool_result" && typeof event.result === "string" && event.result.includes("evidence cache hit")), "no cache hit is observed under the mutant");
        const control = await simulate([
            { calls: [{ tool: "sql_exec", args }, submitCall(CLEAN_TEXT)] }
        ], { context: { evidenceCache: cachePath } });
        cleanup(control);
        assert.equal(control.bridge.executions.length, 0, "the unmutated control serves the warm-cache call with zero bridge executions");
    }
    finally {
        rmSync(cacheRoot, { recursive: true, force: true });
    }
});

test("invariant checker fires on hand-built streams violating each named invariant", () => {
    const base = [
        { type: "tool_call", name: "sql_exec", args: { sql: "select 1" } },
        { type: "tool_result", name: "sql_exec", status: "ok" },
        { type: "answer", text: "x", submission: { blocks: [{ text: "x", anchors: [] }] } },
        { type: "closed" }
    ];
    assert.deepEqual(checkInvariants(base, []), []);

    const doubleTerminal = [...base.slice(0, 2), { type: "answer", text: "x" }, { type: "failure", kind: "k", message: "m" }, { type: "closed" }];
    assert.ok(checkInvariants(doubleTerminal, []).some(violation => violation.invariant === INVARIANT.terminalUnique));

    const noClose = base.filter(event => event.type !== "closed");
    assert.ok(checkInvariants(noClose, []).some(violation => violation.invariant === INVARIANT.closeOnce));

    const postClose = [...base, { type: "status", text: "late" }];
    assert.ok(checkInvariants(postClose, []).some(violation => violation.invariant === INVARIANT.noPostCloseEvents));

    const orphan = [
        { type: "answer", text: "x", submission: { blocks: [{ text: "x", anchors: [{ ref: "sql_never", row: 0, columns: ["pts"] }] }] } },
        { type: "closed" }
    ];
    assert.ok(checkInvariants(orphan, []).some(violation => violation.invariant === INVARIANT.provenance));

    const doubleFresh = [
        { type: "tool_call", name: "sql_exec", args: { sql: "select 1" } },
        { type: "tool_result", name: "sql_exec", status: "ok" },
        { type: "tool_call", name: "sql_exec", args: { sql: "select 1" } },
        { type: "tool_result", name: "sql_exec", status: "ok" },
        { type: "answer", text: "x" },
        { type: "closed" }
    ];
    assert.ok(checkInvariants(doubleFresh, []).some(violation => violation.invariant === INVARIANT.cache));

    const absorbedRepeat = [
        { type: "tool_call", name: "sql_exec", args: { sql: "select 1" } },
        { type: "tool_result", name: "sql_exec", status: "ok" },
        { type: "tool_call", name: "sql_exec", args: { sql: "select 1" } },
        { type: "tool_result", name: "sql_exec", status: "fail", guard: "repeat" },
        { type: "answer", text: "x" },
        { type: "closed" }
    ];
    assert.deepEqual(checkInvariants(absorbedRepeat, []), []);

    const rows = [
        { seq: 1, source_refs: [], context: { cache_hits: 0, terminal_events: 0, duplicate_terminal_events: 0 } },
        { seq: 2, source_refs: ["sql_a"], context: { cache_hits: 1, terminal_events: 0, duplicate_terminal_events: 0 } },
        { seq: 3, source_refs: [], context: { cache_hits: 1, terminal_events: 1, duplicate_terminal_events: 0 } }
    ];
    assert.ok(checkInvariants(base, rows).some(violation => violation.invariant === INVARIANT.provenance), "shrinking journal source_refs violates provenance continuity");
    const cacheRegression = rows.map(row => ({ ...row, source_refs: ["sql_a"] }));
    cacheRegression[2] = { ...cacheRegression[2], context: { cache_hits: 0, terminal_events: 1, duplicate_terminal_events: 0 } };
    assert.ok(checkInvariants(base, cacheRegression).some(violation => violation.invariant === INVARIANT.cache), "regressing cache_hits violates cache coherence");
    const dupeRows = rows.map(row => ({ ...row, source_refs: ["sql_a"] }));
    dupeRows[2] = { ...dupeRows[2], context: { cache_hits: 1, terminal_events: 2, duplicate_terminal_events: 1 } };
    assert.ok(checkInvariants(base, dupeRows).some(violation => violation.invariant === INVARIANT.terminalUnique));
});

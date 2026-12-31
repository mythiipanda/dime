import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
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
            const schemaMeta = {
                ...(options.gdrSchema === true ? { gdr_schema: { fingerprint: "a".repeat(64), tables: ["silver_player_season"] }, tables: ["silver_player_season"] } : {}),
                ...(options.meta ?? {})
            };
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

function makeBinderHintBridge(guarded) {
    const results = new Map();
    const executions = [];
    const correctSql = "SELECT PLAYER_NAME, CAP_HOLD FROM silver_salaries LIMIT 5";
    const wrongColumns = ["CAP_HOLD_EST", "CAP_HOLD_ESTIMATE", "CAP_HOLD_ESTIMATED"];
    const sqlExec = {
        name: "sql_exec",
        async execute(callId, args) {
            executions.push({ callId, args });
            const ref = `sql_${callId}`;
            const sql = String(args?.sql ?? "");
            const wrong = wrongColumns.find(column => sql.includes(column));
            let result;
            let isError = false;
            if (sql === correctSql) {
                result = { ok: true, rows: [{ PLAYER_NAME: "Synthetic Player", CAP_HOLD: 42 }], row_count: 1, meta: {} };
            }
            else {
                isError = true;
                const column = wrong ?? "UNKNOWN_COLUMN";
                const duckdbNoise = guarded ? "" : `\nCandidate bindings: "TEAM", "PLAYER_NAME"`;
                result = {
                    ok: false,
                    rows: [],
                    columns: [],
                    error: `Binder Error: Referenced column "${column}" not found in FROM clause!${duckdbNoise}\n\nLINE 1: ${sql}\n               ^; sql: ${sql}`
                };
                if (guarded && wrong) {
                    result.recovery_hint = `Column '${column}' was not found. Did you mean: silver_salaries.CAP_HOLD? Rewrite against the exact column names of silver_salaries; use warehouse_schema for units and notes. table_schema below carries exact columns and types — correct the query directly; do not probe with further queries.`;
                    result.table_schema = { silver_salaries: "PLAYER_NAME VARCHAR, TEAM VARCHAR, CAP_HOLD BIGINT (usd_dollars)" };
                    result.schema_hint = {
                        missing_column: column,
                        tables_with_column: ["silver_salaries.CAP_HOLD"],
                        unresolved_columns: [{ column, tables_with_column: ["silver_salaries.CAP_HOLD"] }]
                    };
                }
            }
            const record = { ref, callId, tool: "sql_exec", response: { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, isError } };
            results.set(ref, record);
            return {
                content: isError ? [{ type: "text", text: JSON.stringify(result) }] : [],
                structuredContent: { ref, tool: "sql_exec", result, isError },
                isError
            };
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
                        if (call.capture)
                            call.capture(String(resultText ?? ""));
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

test("a source mentioning a missing tool never starts a fallback call", async () => {
    const sim = await simulate([
        {
            text: "I have the source.",
            after({ session }) {
                session.messages.push({
                    role: "toolResult", toolName: "read_project_work", toolCallId: "read", isError: false,
                    content: [{ type: "text", text: "Troubleshooting notes. Tool sql_exec not found" }],
                });
            },
        },
        { calls: [submitCall(CLEAN_TEXT)] },
    ]);
    try {
        assert.equal(sim.bridge.executions.length, 0);
        assert.equal(sim.events.some(e => e.name === "warehouse_direct_bridge" || e.name === "tool_not_found_correction"), false);
    } finally { cleanup(sim); }
});

test("a real missing call is recovered only when the tool is callable in this session", async () => {
    for (const available of [false, true]) {
        const bridge = makeBridge({ rows: [{ pts: 42, detail: "x".repeat(4400), tail: "outside preview" }] });
        const query = { sql: "SELECT pts, detail, tail FROM synthetic" };
        const sim = await simulate([
            {
                text: "Checking the points total.",
                after({ session }) {
                    session.getActiveToolNames = () => ["codemode", "submit_answer"];
                    session.getCallableToolNames = () => available ? ["sql_exec"] : [];
                    session.messages.push(
                        assistantMessage("", "toolUse", undefined, [
                            { type: "toolCall", id: "current", name: "sql_exec", arguments: query },
                            { type: "toolCall", id: "other", name: "sql_exec", arguments: { sql: "SELECT other FROM synthetic" } },
                        ]),
                        { role: "toolResult", toolName: "sql_exec", toolCallId: "current", isError: true,
                            content: [{ type: "text", text: "Tool sql_exec not found" }] },
                        assistantMessage("Let me check."),
                    );
                },
            },
            {
                get calls() {
                    const [ref] = bridge.results.keys();
                    return [available ? figureSubmission(ref) : submitCall(CLEAN_TEXT)];
                },
            },
        ], { bridge });
        try {
            assert.equal(sim.events.find(event => event.type === "answer")?.path, "submit");
            assert.deepEqual(bridge.executions.map(item => item.args), available ? [query] : []);
            assert.equal(sim.events.some(e => e.name === "warehouse_direct_bridge"), available);
            assert.equal(sim.events.some(e => e.name === "tool_not_found_correction"), !available);
            const followUp = sim.probe.prompts.at(-1);
            if (available) {
                const [ref] = bridge.results.keys();
                assert.match(followUp, /"pts":42.*truncated/);
                assert.doesNotMatch(followUp, /outside preview/);
                assert.ok(followUp.includes(`tools.read_source({ref: "${ref}"})`));
                assert.match(followUp, /do not re-run this same query/);
            } else {
                assert.doesNotMatch(followUp, /tools\.read_source\(\{ref:/);
            }
        } finally { cleanup(sim); }
    }
});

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

test("simulation: duplicate submit_answer calls are never repeat-breaker blocked", async () => {
    const sim = await simulate([
        { calls: [submitCall(CLEAN_TEXT), submitCall(CLEAN_TEXT)] }
    ]);
    try {
        assert.equal(sim.events.filter(event => event.type === "tool_result" && event.name === "submit_answer" && event.guard === "repeat").length, 0);
        assert.equal(sim.events.filter(event => event.type === "tool_result" && event.name === "submit_answer" && event.guard === "repeat_stop").length, 0);
        assert.equal(sim.events.filter(event => event.type === "answer").length, 1);
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: cosmetically canonical zero-row repeats are intercepted before execution", async () => {
    const base = { sql: "select player, pts from synthetic_zero where player = 'missing' limit 10" };
    const formatted = { sql: "-- rerun\nSELECT  player, pts\nFROM synthetic_zero\nWHERE player = 'missing' LIMIT 10;" };
    const sim = await simulate([
        { calls: [{ tool: "sql_exec", args: base }, { tool: "sql_exec", args: formatted }, submitCall(CLEAN_TEXT)] }
    ], { bridge: makeBridge({ rows: [] }) });
    try {
        assertInvariantClean(sim.events, sim.rows);
        assert.equal(sim.bridge.executions.length, 1, "case whitespace and comment changes must not reach the bridge twice");
        const reuses = sim.events.filter(event => event.type === "tool_result" && typeof event.result === "string" && event.result.startsWith("reused result of"));
        assert.equal(reuses.length, 1);
        assert.equal(sim.events.find(event => event.type === "answer")?.path, "submit", "submit_answer is never blocked by the zero-row guard");
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: zero-row row-existence shape variants block with structured pivot guidance", async () => {
    const base = "select player, pts from synthetic_zero where player = 'missing' and pts > 20 limit 10";
    const variant = "SELECT pts AS scoring, player FROM synthetic_zero WHERE player = 'missing' AND pts > 20 ORDER BY scoring DESC LIMIT 25";
    const differentNumber = "select player, pts from synthetic_zero where player = 'missing' and pts > 21 limit 10";
    const differentEntity = "select player, pts from synthetic_zero where player = 'other' and pts > 20 limit 10";
    const differentTable = "select player, pts from other_zero where player = 'missing' and pts > 20 limit 10";
    const sim = await simulate([
        {
            calls: [
                { tool: "sql_exec", args: { sql: base } },
                { tool: "sql_exec", args: { sql: variant } },
                { tool: "sql_exec", args: { sql: differentNumber } },
                { tool: "sql_exec", args: { sql: differentEntity } },
                { tool: "sql_exec", args: { sql: differentTable } },
                submitCall(CLEAN_TEXT)
            ]
        }
    ], { bridge: makeBridge({ rows: [] }) });
    try {
        assertInvariantClean(sim.events, sim.rows);
        assert.deepEqual(sim.bridge.executions.map(item => item.args.sql), [base, differentNumber, differentEntity, differentTable], "the shape-equivalent variant is blocked while numerically, entity, and table different queries still execute");
        const zeroRows = sim.events.filter(event => event.type === "source" && event.record.ref.startsWith("zerorow_"));
        assert.equal(zeroRows.length, 1);
        const payload = zeroRows[0].record.response.structuredContent;
        assert.equal(payload.zero_row_repeat, true);
        assert.equal(payload.row_existence_shape, true);
        assert.equal(payload.shape_count, 2);
        assert.deepEqual(payload.prior_refs, ["sql_sim-0"]);
        assert.match(payload.recovery_hint, /materially different table\/entity\/season\/filter/);
        assert.match(payload.recovery_hint, /submit_answer/);
        assert.ok(payload.next_actions.some(action => /submit_answer/.test(action)));
        assert.equal(sim.events.find(event => event.type === "answer")?.path, "submit", "submit_answer remains available after the guidance");
    }
    finally {
        cleanup(sim);
    }
});

test("simulation: zero-row shape breaker escalates only after repeated ignored guidance", async () => {
    const variants = [
        "select player, pts from synthetic_zero where player = 'missing' limit 10",
        "select pts as scoring, player from synthetic_zero where player = 'missing' order by scoring desc limit 11",
        "select player as athlete, pts from synthetic_zero z where z.player = 'missing' limit 12",
        "select pts, player from synthetic_zero where player = 'missing' order by player limit 13",
        "select player, pts as scoring from synthetic_zero where player = 'missing' limit 14"
    ];
    const sim = await simulate([
        { calls: variants.map(sql => ({ tool: "sql_exec", args: { sql } })) }
    ], { bridge: makeBridge({ rows: [] }) });
    try {
        assertInvariantClean(sim.events, sim.rows);
        assert.equal(sim.bridge.executions.length, 1, "only the first row-existence shape reaches the bridge");
        assert.equal(sim.events.filter(event => event.type === "tool_result" && event.guard === "repeat").length, 3, "three guidance injections precede termination");
        assert.equal(sim.events.filter(event => event.type === "tool_result" && event.guard === "repeat_stop").length, 1);
        const terminal = sim.events.find(event => event.type === "failure");
        assert.equal(terminal?.kind, "loop_stop");
    }
    finally {
        cleanup(sim);
    }
});

test("offline replay drill: cosmetic zero-row loop control versus guarded production run", async () => {
    const syntheticExecutionMs = 40;
    const contextPad = "synthetic-schema-context ".repeat(100);
    const variants = [
        "select player, pts from synthetic_zero where player = 'missing' limit 10",
        "select pts as scoring, player from synthetic_zero where player = 'missing' order by scoring desc limit 11",
        "select player as athlete, pts from synthetic_zero z where z.player = 'missing' limit 12",
        "select pts, player from synthetic_zero where player = 'missing' order by player limit 13",
        "select player, pts as scoring from synthetic_zero where player = 'missing' limit 14"
    ];
    const busyWait = ms => {
        const started = performance.now();
        while (performance.now() - started < ms) {
        }
    };
    const payloadBytes = () => JSON.stringify({
        ok: true,
        rows: [],
        row_count: 0,
        meta: { schema_hint: { context: contextPad } }
    }).length;
    const controlStarted = performance.now();
    let controlBytes = 0;
    for (const sql of variants) {
        busyWait(syntheticExecutionMs);
        controlBytes += payloadBytes();
    }
    const controlMs = performance.now() - controlStarted;
    const bridge = makeBridge({ rows: [], meta: { schema_hint: { context: contextPad } } });
    const innerExecute = bridge.tools[0].execute;
    bridge.tools[0].execute = async (...params) => {
        busyWait(syntheticExecutionMs);
        return innerExecute(...params);
    };
    const guardedStarted = performance.now();
    const sim = await simulate([
        { calls: variants.map(sql => ({ tool: "sql_exec", args: { sql } })) }
    ], { bridge });
    const guardedMs = performance.now() - guardedStarted;
    try {
        const repeatGuards = sim.events.filter(event => event.type === "tool_result" && event.guard === "repeat").length;
        const stopGuards = sim.events.filter(event => event.type === "tool_result" && event.guard === "repeat_stop").length;
        const guidanceBytes = sim.events
            .filter(event => event.type === "source" && (event.record.ref.startsWith("zerorow_") || event.record.ref.startsWith("loop_stop_")))
            .reduce((total, event) => total + String(event.record.response.content?.[0]?.text ?? "").length, 0);
        const firstExecutionBytes = payloadBytes();
        const guardedVisibleBytes = firstExecutionBytes + guidanceBytes;
        const avoidedExecutionBytes = controlBytes - firstExecutionBytes;
        const measurement = {
            drill: "cosmetic-zero-row-sql-loop",
            replay_calls: variants.length,
            synthetic_execution_ms_per_query: syntheticExecutionMs,
            unguarded: {
                bridge_executions: variants.length,
                elapsed_ms: Number(controlMs.toFixed(3)),
                execution_payload_bytes: controlBytes,
                execution_payload_est_tokens: Math.ceil(controlBytes / 4)
            },
            guarded: {
                bridge_executions: sim.bridge.executions.length,
                repeat_guidance_injections: repeatGuards,
                repeat_stops: stopGuards,
                elapsed_ms: Number(guardedMs.toFixed(3)),
                first_execution_payload_bytes: firstExecutionBytes,
                guidance_payload_bytes: guidanceBytes,
                model_visible_bytes: guardedVisibleBytes,
                model_visible_est_tokens: Math.ceil(guardedVisibleBytes / 4)
            },
            savings: {
                loop_calls_prevented: variants.length - sim.bridge.executions.length,
                warehouse_executions_prevented: variants.length - sim.bridge.executions.length,
                model_loop_calls_absorbed: repeatGuards + stopGuards,
                loop_call_reduction_pct: Number(((variants.length - sim.bridge.executions.length) / variants.length * 100).toFixed(1)),
                measured_elapsed_ms: Number((controlMs - guardedMs).toFixed(3)),
                measured_elapsed_pct: Number(((controlMs - guardedMs) / controlMs * 100).toFixed(1)),
                avoided_execution_payload_bytes: avoidedExecutionBytes,
                avoided_execution_payload_est_tokens: Math.ceil(avoidedExecutionBytes / 4),
                net_model_visible_bytes: controlBytes - guardedVisibleBytes,
                net_model_visible_est_tokens: Math.ceil((controlBytes - guardedVisibleBytes) / 4)
            }
        };
        console.log(`ZERO_ROW_LOOP_REPLAY ${JSON.stringify(measurement)}`);
        assert.equal(sim.bridge.executions.length, 1);
        assert.equal(repeatGuards, 3);
        assert.equal(stopGuards, 1);
        assert.equal(measurement.savings.loop_calls_prevented, 4);
        assert.ok(measurement.savings.net_model_visible_est_tokens > 0, JSON.stringify(measurement));
        assert.ok(guardedMs < controlMs * 2, JSON.stringify(measurement));
    }
    finally {
        cleanup(sim);
    }
});

test("offline replay drill: wrong-column binder loop bare error versus exact candidates", async () => {
    const wrongSql = [
        "SELECT PLAYER_NAME, CAP_HOLD_EST FROM silver_salaries LIMIT 5",
        "SELECT PLAYER_NAME, CAP_HOLD_ESTIMATE FROM silver_salaries LIMIT 5",
        "SELECT PLAYER_NAME, CAP_HOLD_ESTIMATED FROM silver_salaries LIMIT 5"
    ];
    const correctSql = "SELECT PLAYER_NAME, CAP_HOLD FROM silver_salaries LIMIT 5";
    const runArm = async guarded => {
        const visibleBytes = [];
        const visibleTexts = [];
        const capture = text => {
            visibleBytes.push(text.length);
            visibleTexts.push(text);
        };
        const failures = wrongSql.slice(0, guarded ? 1 : wrongSql.length).map(sql => ({
            tool: "sql_exec",
            args: { sql },
            capture
        }));
        const sim = await simulate([
            {
                calls: [
                    ...failures,
                    { tool: "sql_exec", args: { sql: correctSql }, capture },
                    submitCall(CLEAN_TEXT, { expect: /Answer submitted/ })
                ]
            }
        ], { bridge: makeBinderHintBridge(guarded) });
        return { sim, visibleBytes, visibleTexts, correctTurn: failures.length + 1 };
    };
    const unguarded = await runArm(false);
    const guarded = await runArm(true);
    try {
        assert.equal(unguarded.sim.bridge.executions.length, 4);
        assert.equal(guarded.sim.bridge.executions.length, 2);
        assert.equal(unguarded.visibleTexts[0].includes("silver_salaries.CAP_HOLD"), false);
        assert.equal(guarded.visibleTexts[0].includes("silver_salaries.CAP_HOLD"), true);
        const measure = arm => {
            const failedBytes = arm.visibleBytes.slice(0, arm.correctTurn - 1);
            const contextBytes = failedBytes.reduce((total, bytes, index) => total + bytes * (failedBytes.length - index), 0);
            const correctBytes = arm.visibleBytes[arm.correctTurn - 1] ?? 0;
            return {
                correct_query_turn: arm.correctTurn,
                failed_turns_before_correct: arm.correctTurn - 1,
                bridge_executions: arm.sim.bridge.executions.length,
                failure_payload_bytes: failedBytes.reduce((total, bytes) => total + bytes, 0),
                failure_payload_est_tokens: Math.ceil(failedBytes.reduce((total, bytes) => total + bytes, 0) / 4),
                context_carried_bytes_to_correct_turn: contextBytes,
                context_carried_est_tokens_to_correct_turn: Math.ceil(contextBytes / 4),
                correct_result_bytes: correctBytes
            };
        };
        const unguardedMeasure = measure(unguarded);
        const guardedMeasure = measure(guarded);
        const measurement = {
            drill: "wrong-column-binder-loop",
            replay_shape: "three independent wrong-column guesses unguarded; exact schema candidate guarded",
            unguarded: unguardedMeasure,
            guarded: guardedMeasure,
            savings: {
                failed_turns_avoided: unguardedMeasure.failed_turns_before_correct - guardedMeasure.failed_turns_before_correct,
                correct_query_turn_reduction_pct: Number(((unguardedMeasure.correct_query_turn - guardedMeasure.correct_query_turn) / unguardedMeasure.correct_query_turn * 100).toFixed(1)),
                bridge_executions_avoided: unguardedMeasure.bridge_executions - guardedMeasure.bridge_executions,
                failure_payload_bytes: unguardedMeasure.failure_payload_bytes - guardedMeasure.failure_payload_bytes,
                failure_payload_est_tokens: unguardedMeasure.failure_payload_est_tokens - guardedMeasure.failure_payload_est_tokens,
                context_carried_bytes: unguardedMeasure.context_carried_bytes_to_correct_turn - guardedMeasure.context_carried_bytes_to_correct_turn,
                context_carried_est_tokens: unguardedMeasure.context_carried_est_tokens_to_correct_turn - guardedMeasure.context_carried_est_tokens_to_correct_turn,
                context_carried_est_token_reduction_pct: Number(((unguardedMeasure.context_carried_est_tokens_to_correct_turn - guardedMeasure.context_carried_est_tokens_to_correct_turn) / unguardedMeasure.context_carried_est_tokens_to_correct_turn * 100).toFixed(1))
            }
        };
        console.log(`SQL_HINT_LOOP_REPLAY ${JSON.stringify(measurement)}`);
        assert.equal(measurement.savings.failed_turns_avoided, 2);
        assert.equal(measurement.savings.bridge_executions_avoided, 2);
        assert.ok(measurement.savings.context_carried_est_tokens > 0, JSON.stringify(measurement));
        assert.equal(unguarded.sim.events.find(event => event.type === "answer")?.path, "submit");
        assert.equal(guarded.sim.events.find(event => event.type === "answer")?.path, "submit");
    }
    finally {
        cleanup(unguarded.sim);
        cleanup(guarded.sim);
    }
});

function drillBackendDir() {
    return join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
}

function drillPython(backendDir) {
    const venv = join(backendDir, ".venv", "bin", "python");
    if (existsSync(venv))
        return venv;
    return "python3";
}

const DRILL_DRIVER = `import json, os, sys, tempfile
import duckdb
tmp = tempfile.mkdtemp(prefix="dime-drill-")
db = os.path.join(tmp, "wh.duckdb")
seed = duckdb.connect(db)
seed.execute("CREATE TABLE silver_seed (a INTEGER)")
seed.close()
os.environ["DIME_WAREHOUSE"] = db
sys.path.insert(0, os.environ["DIME_DRILL_BACKEND"])
from shared.tools.shared import run_python
res = run_python.invoke({"code": sys.stdin.read()})
print(json.dumps(res))
`;

const INFO_SCHEMA_DRILL_DRIVER = `import asyncio, json, os, sys, tempfile
import duckdb
warehouse = os.environ.get("DIME_DRILL_WAREHOUSE") or ""
fixture_mode = "warehouse" if warehouse and os.path.exists(warehouse) else "synthetic"
if fixture_mode == "synthetic":
    tmp = tempfile.mkdtemp(prefix="dime-info-schema-drill-")
    warehouse = os.path.join(tmp, "wh.duckdb")
    seed = duckdb.connect(warehouse)
    cols = ["player_id INTEGER", "pos VARCHAR"] + [f"probe_{i:03d} INTEGER" for i in range(251)]
    seed.execute("CREATE TABLE silver_hist_player_seasons (" + ", ".join(cols) + ")")
    seed.close()
os.environ["DIME_WAREHOUSE"] = warehouse
sys.path.insert(0, os.environ["DIME_DRILL_BACKEND"])
from shared.tools.sql_exec import sql_exec
from shared.tools.sql_info_schema import _legacy_info_columns_result, TABLES
queries = [
    """
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE column_name ILIKE '%pos%'
      AND table_schema = 'main'
    ORDER BY table_name
    """,
    """
    SELECT table_name FROM information_schema.columns
    WHERE LOWER(column_name) = 'pos' OR LOWER(column_name) = 'position'
    AND table_schema = 'main'
    ORDER BY table_name
    """,
    """
    SELECT table_name, column_name FROM information_schema.columns
    WHERE LOWER(column_name) = 'pos' OR LOWER(column_name) = 'position'
    AND table_schema = 'main'
    ORDER BY table_name, column_name
    """,
]
async def main():
    fixed = []
    for query in queries:
        fixed.append(await sql_exec.ainvoke({"sql": query}))
    legacy = _legacy_info_columns_result(queries[0], list(TABLES))
    print(json.dumps({"fixture_mode": fixture_mode, "queries": queries, "fixed": fixed, "legacy": legacy}, default=str))
asyncio.run(main())
`;

function realInfoSchemaDrillPayloads() {
    const backendDir = drillBackendDir();
    const driver = join(mkdtempSync(join(tmpdir(), "dime-info-schema-drill-driver-")), "driver.py");
    writeFileSync(driver, INFO_SCHEMA_DRILL_DRIVER);
    const env = { ...process.env, DIME_DRILL_BACKEND: backendDir };
    if (!env.DIME_DRILL_WAREHOUSE) {
        const candidate = join(backendDir, "data", "warehouse.duckdb");
        if (existsSync(candidate))
            env.DIME_DRILL_WAREHOUSE = candidate;
    }
    const raw = execFileSync(drillPython(backendDir), [driver], {
        env,
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 180000
    }).toString();
    return JSON.parse(raw);
}

test("offline replay drill: information_schema catalog retry loop legacy unfiltered versus evaluated bounded catalog", () => {
    const payload = realInfoSchemaDrillPayloads();
    const [first, second, secondProjection] = payload.fixed;
    const legacy = payload.legacy;
    assert.equal(first.ok, true, JSON.stringify(first).slice(0, 300));
    assert.equal(second.ok, true, JSON.stringify(second).slice(0, 300));
    assert.equal(legacy.ok, true, JSON.stringify(legacy).slice(0, 300));
    assert.ok(first.rows.length > 0, "archived position-column probe should still answer rows");
    assert.ok(first.rows.every(row => String(row.column_name ?? "").toLowerCase().includes("pos")), JSON.stringify(first.rows).slice(0, 300));
    assert.ok(second.rows.every(row => String(row.table_name ?? "").startsWith("silver_")), JSON.stringify(second.rows).slice(0, 300));
    assert.ok(secondProjection.rows.every(row => ["pos", "position"].includes(String(row.column_name ?? "").toLowerCase())), JSON.stringify(secondProjection.rows).slice(0, 300));
    assert.ok(legacy.row_count > first.row_count, `legacy must reproduce the unfiltered catalog recurrence: ${legacy.row_count} <= ${first.row_count}`);
    const legacyBytes = JSON.stringify(legacy).length;
    const firstBytes = JSON.stringify(first).length;
    const secondBytes = JSON.stringify(second).length;
    const archivedUnguardedBytes = legacyBytes * 2;
    const guardedExpectedBytes = firstBytes;
    const guardedConservativeBytes = firstBytes + secondBytes;
    const measurement = {
        drill: "information-schema-catalog-retry-loop",
        fixture_mode: payload.fixture_mode,
        replay_shape: "synthetic model-behavior assumption grounded in nightly34-devhead dab-v1-167: the archived run received two 3038-row information_schema payloads after filter/LIMIT clauses were ignored; guarded assumes the first correctly filtered answer avoids the reformulation, with a conservative two-query arm also reported",
        archived_recurrence: {
            file: "nightly34-devhead.json.gz",
            task: "dab-v1-167",
            repeated_unfiltered_rows: 3038,
            repeated_payloads: 2
        },
        real_payloads: {
            legacy_rows: legacy.row_count,
            legacy_bytes: legacyBytes,
            fixed_first_rows: first.row_count,
            fixed_first_bytes: firstBytes,
            fixed_second_rows: second.row_count,
            fixed_second_bytes: secondBytes
        },
        replay: {
            unguarded_payload_bytes: archivedUnguardedBytes,
            unguarded_est_tokens: Math.ceil(archivedUnguardedBytes / 4),
            guarded_expected_payload_bytes: guardedExpectedBytes,
            guarded_expected_est_tokens: Math.ceil(guardedExpectedBytes / 4),
            guarded_conservative_payload_bytes: guardedConservativeBytes,
            guarded_conservative_est_tokens: Math.ceil(guardedConservativeBytes / 4)
        },
        savings: {
            expected_payload_bytes: archivedUnguardedBytes - guardedExpectedBytes,
            expected_est_tokens: Math.ceil((archivedUnguardedBytes - guardedExpectedBytes) / 4),
            expected_payload_reduction_pct: Number(((archivedUnguardedBytes - guardedExpectedBytes) / archivedUnguardedBytes * 100).toFixed(1)),
            expected_catalog_queries_avoided: 1,
            conservative_payload_bytes: archivedUnguardedBytes - guardedConservativeBytes,
            conservative_est_tokens: Math.ceil((archivedUnguardedBytes - guardedConservativeBytes) / 4),
            conservative_payload_reduction_pct: Number(((archivedUnguardedBytes - guardedConservativeBytes) / archivedUnguardedBytes * 100).toFixed(1))
        }
    };
    console.log(`INFO_SCHEMA_LOOP_REPLAY ${JSON.stringify(measurement)}`);
    assert.ok(measurement.savings.conservative_payload_bytes > 0, JSON.stringify(measurement));
    assert.ok(measurement.savings.conservative_payload_reduction_pct > 50, JSON.stringify(measurement));
});

const WAREHOUSE_SCHEMA_DRILL_DRIVER = `import copy, json, os, sys, tempfile
from pathlib import Path
import duckdb
warehouse = os.environ.get("DIME_DRILL_WAREHOUSE") or ""
dictionary = Path(warehouse).parent / "data_dictionary.json" if warehouse else Path("missing")
fixture_mode = "warehouse" if warehouse and os.path.exists(warehouse) and dictionary.exists() else "synthetic"
if fixture_mode == "synthetic":
    tmp = tempfile.mkdtemp(prefix="dime-schema-drill-")
    warehouse = os.path.join(tmp, "wh.duckdb")
    seed = duckdb.connect(warehouse)
    seed.execute("CREATE TABLE silver_stints (game_id VARCHAR, _season VARCHAR, _source VARCHAR, _entity VARCHAR, _fetched_at VARCHAR)")
    seed.close()
    entities = [f"00209{index:05d}" for index in range(21759)]
    doc = {
        "generated_at": "synthetic-drill",
        "warehouse_sha256": "0" * 64,
        "tables": {
            "silver_stints": {
                "columns": ["game_id", "_season", "_source", "_entity", "_fetched_at"],
                "join_keys": ["game_id", "_season"],
                "provenance": {
                    "entities": entities,
                    "last_fetch": "2026-11-20T04:24:05+00:00",
                    "sources": ["silver_hist_possessions"]
                },
                "purpose": "synthetic possession stints",
                "rows": len(entities),
                "seasons": "2009-10 – 2026-27"
            }
        }
    }
    (Path(warehouse).parent / "data_dictionary.json").write_text(json.dumps(doc))
os.environ["DIME_WAREHOUSE"] = warehouse
sys.path.insert(0, os.environ["DIME_DRILL_BACKEND"])
from analyst import python_tools
from shared.tools.data_dictionary import load_data_dictionary
fixed = python_tools.catalogue()["warehouse_schema"].invoke({"table": "silver_stints"})
rawdoc = load_data_dictionary()
legacy = copy.deepcopy(fixed)
if rawdoc is not None:
    rawentry = rawdoc.get("tables", {}).get("silver_stints")
    if rawentry is not None and legacy.get("data_dictionary", {}).get("entries"):
        legacy["data_dictionary"]["entries"]["silver_stints"] = rawentry
print(json.dumps({"fixture_mode": fixture_mode, "fixed": fixed, "legacy": legacy}, default=str))
`;

function realWarehouseSchemaDrillPayloads() {
    const backendDir = drillBackendDir();
    const driver = join(mkdtempSync(join(tmpdir(), "dime-schema-drill-driver-")), "driver.py");
    writeFileSync(driver, WAREHOUSE_SCHEMA_DRILL_DRIVER);
    const env = { ...process.env, DIME_DRILL_BACKEND: backendDir };
    if (!env.DIME_DRILL_WAREHOUSE && env.DIME_WAREHOUSE)
        env.DIME_DRILL_WAREHOUSE = env.DIME_WAREHOUSE;
    if (!env.DIME_DRILL_WAREHOUSE) {
        const candidate = join(backendDir, "data", "warehouse.duckdb");
        if (existsSync(candidate))
            env.DIME_DRILL_WAREHOUSE = candidate;
    }
    const raw = execFileSync(drillPython(backendDir), [driver], {
        env,
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 180000,
        maxBuffer: 16 * 1024 * 1024
    }).toString();
    return JSON.parse(raw);
}

test("offline replay drill: warehouse_schema entity provenance dump versus bounded shape metadata", () => {
    const payload = realWarehouseSchemaDrillPayloads();
    const fixed = payload.fixed;
    const legacy = payload.legacy;
    assert.equal(fixed.ok, true, JSON.stringify(fixed).slice(0, 300));
    assert.equal(legacy.ok, true, JSON.stringify(legacy).slice(0, 300));
    const fixedProvenance = fixed.data_dictionary?.entries?.silver_stints?.provenance ?? {};
    const legacyProvenance = legacy.data_dictionary?.entries?.silver_stints?.provenance ?? {};
    assert.ok(Array.isArray(legacyProvenance.entities), "legacy reconstruction must carry the raw entity dump");
    assert.equal(Array.isArray(fixedProvenance.entities), false);
    assert.equal(fixedProvenance.entity_count, legacyProvenance.entities.length);
    assert.ok(fixedProvenance.entities_omitted > 1000, JSON.stringify(fixedProvenance));
    assert.ok(Array.isArray(fixedProvenance.entity_sample), JSON.stringify(fixedProvenance));
    const legacyBytes = JSON.stringify(legacy).length;
    const fixedBytes = JSON.stringify(fixed).length;
    const carriedTurns = 16;
    const measurement = {
        drill: "warehouse-schema-entity-provenance-bloat",
        fixture_mode: payload.fixture_mode,
        replay_shape: "real single-call payload through the production warehouse_schema path; the context-carried sensitivity arm uses the 16 subsequent tool-results observed after the archived call as an archive-measured persistence proxy, not a model-behavior prediction",
        archived_recurrence: {
            file: "nightly34-devhead.json.gz",
            task: "dab-v1-179",
            args: { table: "silver_stints" },
            archived_payload_bytes: 286616,
            subsequent_tool_results: carriedTurns
        },
        real_payloads: {
            legacy_bytes: legacyBytes,
            fixed_bytes: fixedBytes,
            entity_count: fixedProvenance.entity_count,
            entity_sample_count: fixedProvenance.entity_sample.length
        },
        replay: {
            unguarded_single_call_bytes: legacyBytes,
            unguarded_single_call_est_tokens: Math.ceil(legacyBytes / 4),
            guarded_single_call_bytes: fixedBytes,
            guarded_single_call_est_tokens: Math.ceil(fixedBytes / 4),
            unguarded_context_carried_bytes: legacyBytes * carriedTurns,
            unguarded_context_carried_est_tokens: Math.ceil(legacyBytes * carriedTurns / 4),
            guarded_context_carried_bytes: fixedBytes * carriedTurns,
            guarded_context_carried_est_tokens: Math.ceil(fixedBytes * carriedTurns / 4)
        },
        savings: {
            single_call_bytes: legacyBytes - fixedBytes,
            single_call_est_tokens: Math.ceil((legacyBytes - fixedBytes) / 4),
            single_call_reduction_pct: Number(((legacyBytes - fixedBytes) / legacyBytes * 100).toFixed(1)),
            context_carried_bytes: (legacyBytes - fixedBytes) * carriedTurns,
            context_carried_est_tokens: Math.ceil((legacyBytes - fixedBytes) * carriedTurns / 4)
        }
    };
    console.log(`WAREHOUSE_SCHEMA_PROVENANCE_REPLAY ${JSON.stringify(measurement)}`);
    assert.ok(measurement.savings.single_call_reduction_pct > 80, JSON.stringify(measurement));
});

function realNameErrorPayload(code) {
    const backendDir = drillBackendDir();
    const driver = join(mkdtempSync(join(tmpdir(), "dime-drill-driver-")), "driver.py");
    writeFileSync(driver, DRILL_DRIVER);
    const raw = execFileSync(drillPython(backendDir), [driver], {
        input: code,
        env: { ...process.env, DIME_DRILL_BACKEND: backendDir },
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 120000
    }).toString();
    return JSON.parse(raw);
}

const NAMEERROR_LOOP_CODE = [
    "high_volume_df = players_df[players_df['fg3a_total'] >= 100].copy()",
    "high_volume_df = players_df.loc[players_df['fg3a_total'] >= 100].copy()",
    "subset = players_df.query('fg3a_total >= 100')"
];
const NAMEERROR_CORRECT_CODE = [
    "rows = con.execute('select 1 as fg3a_total').fetchall()",
    "players_df = pl.DataFrame({'fg3a_total': [r[0] for r in rows]})",
    "high_volume_df = players_df",
    "out = {'n': len(high_volume_df)}"
].join("\n");

function makeNameErrorBridge(guarded, errorPayloadText) {
    const results = new Map();
    const executions = [];
    const runPython = {
        name: "run_python",
        async execute(callId, args) {
            executions.push({ callId, args });
            const ref = `py_${callId}`;
            const code = String(args?.code ?? "");
            const staleRead = code.includes("players_df") && !code.includes("players_df =");
            let result;
            let isError = false;
            if (staleRead) {
                isError = true;
                result = JSON.parse(errorPayloadText);
                if (!guarded)
                    result.recovery_hint = "Check Python syntax, variable names, and warehouse column names via warehouse_schema.";
            }
            else {
                result = { ok: true, tool: "run_python", rows: { printed: "", out: { n: 1 }, workspace_files: [] }, meta: { source: "warehouse" } };
            }
            const text = JSON.stringify(result);
            const record = { ref, callId, tool: "run_python", response: { content: [{ type: "text", text }], structuredContent: result, isError } };
            results.set(ref, record);
            return {
                content: [{ type: "text", text }],
                structuredContent: { ref, tool: "run_python", result, isError },
                isError
            };
        }
    };
    return {
        tools: [runPython],
        results,
        executions,
        pid: undefined,
        closeCalls: 0,
        async close() { this.closeCalls += 1; }
    };
}

function makeBlendEvidenceBridge() {
    const results = new Map();
    const executions = [];
    const baseRows = [
        { player: "Andrej Stojakovic", board_rank: 27, pts: 22.7, gp: 10 },
        { player: "Alijah Arenas", board_rank: 11, pts: 22.2, gp: 11 },
        { player: "Jason Crowe Jr.", board_rank: 15, pts: 20.8, gp: 10 }
    ];
    const scoredRows = [
        { ...baseRows[0], blend_score: 81.818 },
        { ...baseRows[1], blend_score: 92.424 },
        { ...baseRows[2], blend_score: 87.879 }
    ];
    const sqlExec = {
        name: "sql_exec",
        async execute(callId, args) {
            executions.push({ callId, args });
            const ref = `sql_${callId}`;
            const sql = String(args?.sql ?? "");
            const rows = /\bblend_score\b/i.test(sql) ? scoredRows : baseRows;
            const { record, output } = sourceResultFixture(ref, callId, args, false, rows, {});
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

function blendReplaySubmission(label) {
    return {
        tool: "submit_answer",
        args: {
            blocks: [{ text: `${label}: Andrej Stojakovic carries 81.818, Alijah Arenas 92.424, and Jason Crowe Jr. 87.879 on the archived composite scale.` }],
            artifacts: [{
                kind: "table",
                title: "2027 Draft Board × Production Blend replay",
                columns: [
                    { key: "player", label: "Player" },
                    { key: "blend_score", label: "Blend Score", numeric: true }
                ],
                rows: [
                    { player: "Andrej Stojakovic", blend_score: 81.818 },
                    { player: "Alijah Arenas", blend_score: 92.424 },
                    { player: "Jason Crowe Jr.", blend_score: 87.879 }
                ],
                sources: [{ ref: "sql_sim-0", rows: [0, 1, 2], columns: ["player", "board_rank", "pts", "gp"] }]
            }]
        }
    };
}

const BLEND_COMPONENT_SQL = "select player, board_rank, pts, gp from archived_blend_replay limit 3";
const BLEND_REPEAT_SQL = [
    "select player, board_rank, pts, gp from archived_blend_replay order by board_rank limit 3",
    "select player, pts, gp, board_rank from archived_blend_replay order by pts desc limit 3"
];
const BLEND_MATERIALIZED_SQL = "select player, board_rank, pts, gp, blend_score from archived_blend_replay";

test("offline replay drill: run_python cross-call NameError loop bare hint versus namespace hint", async () => {
    const realPayload = realNameErrorPayload(NAMEERROR_LOOP_CODE[0]);
    assert.equal(realPayload.ok, false, `drill driver must reproduce a real production NameError payload: ${JSON.stringify(realPayload).slice(0, 200)}`);
    assert.match(String(realPayload.recovery_hint ?? ""), /fresh namespace/, "production payload must carry the namespace recovery hint — the drill measures the real hint bytes");
    const errorPayloadText = JSON.stringify(realPayload);
    const runArm = async guarded => {
        const visibleBytes = [];
        const visibleTexts = [];
        const capture = text => {
            visibleBytes.push(text.length);
            visibleTexts.push(text);
        };
        const wrongTurns = guarded ? 1 : NAMEERROR_LOOP_CODE.length;
        const failures = NAMEERROR_LOOP_CODE.slice(0, wrongTurns).map(code => ({
            tool: "run_python",
            args: { code },
            capture
        }));
        const sim = await simulate([
            {
                calls: [
                    ...failures,
                    { tool: "run_python", args: { code: NAMEERROR_CORRECT_CODE }, capture },
                    submitCall(CLEAN_TEXT, { expect: /Answer submitted/ })
                ]
            }
        ], { bridge: makeNameErrorBridge(guarded, errorPayloadText) });
        return { sim, visibleBytes, visibleTexts, correctTurn: failures.length + 1 };
    };
    const unguarded = await runArm(false);
    const guarded = await runArm(true);
    try {
        assert.equal(unguarded.sim.bridge.executions.length, 4);
        assert.equal(guarded.sim.bridge.executions.length, 2);
        assert.equal(unguarded.visibleTexts[0].includes("fresh namespace"), false);
        assert.equal(guarded.visibleTexts[0].includes("fresh namespace"), true);
        const measure = arm => {
            const failedBytes = arm.visibleBytes.slice(0, arm.correctTurn - 1);
            const contextBytes = failedBytes.reduce((total, bytes, index) => total + bytes * (failedBytes.length - index), 0);
            return {
                correct_turn: arm.correctTurn,
                failed_turns_before_correct: arm.correctTurn - 1,
                bridge_executions: arm.sim.bridge.executions.length,
                failure_payload_bytes: failedBytes.reduce((total, bytes) => total + bytes, 0),
                failure_payload_est_tokens: Math.ceil(failedBytes.reduce((total, bytes) => total + bytes, 0) / 4),
                context_carried_bytes_to_correct_turn: contextBytes,
                context_carried_est_tokens_to_correct_turn: Math.ceil(contextBytes / 4)
            };
        };
        const unguardedMeasure = measure(unguarded);
        const guardedMeasure = measure(guarded);
        const measurement = {
            drill: "run-python-cross-call-nameerror-loop",
            replay_shape: "synthetic model behavior assumption grounded in archived dev-run recurrence (zr-cand-r2 task 10 looped 9 NameError recurrences after the generic hint): unguarded re-issues stale-variable code three times before inlining the pipeline; guarded reads the namespace hint and inlines on the next turn",
            real_production_error_payload_bytes: errorPayloadText.length,
            unguarded: unguardedMeasure,
            guarded: guardedMeasure,
            savings: {
                failed_turns_avoided: unguardedMeasure.failed_turns_before_correct - guardedMeasure.failed_turns_before_correct,
                correct_turn_reduction_pct: Number(((unguardedMeasure.correct_turn - guardedMeasure.correct_turn) / unguardedMeasure.correct_turn * 100).toFixed(1)),
                bridge_executions_avoided: unguardedMeasure.bridge_executions - guardedMeasure.bridge_executions,
                failure_payload_bytes: unguardedMeasure.failure_payload_bytes - guardedMeasure.failure_payload_bytes,
                failure_payload_est_tokens: unguardedMeasure.failure_payload_est_tokens - guardedMeasure.failure_payload_est_tokens,
                context_carried_bytes: unguardedMeasure.context_carried_bytes_to_correct_turn - guardedMeasure.context_carried_bytes_to_correct_turn,
                context_carried_est_tokens: unguardedMeasure.context_carried_est_tokens_to_correct_turn - guardedMeasure.context_carried_est_tokens_to_correct_turn
            }
        };
        console.log(`PY_NAMEERROR_LOOP_REPLAY ${JSON.stringify(measurement)}`);
        assert.equal(measurement.savings.failed_turns_avoided, 2);
        assert.equal(measurement.savings.bridge_executions_avoided, 2);
        assert.ok(measurement.savings.context_carried_est_tokens > 0, JSON.stringify(measurement));
        assert.equal(unguarded.sim.events.find(event => event.type === "answer")?.path, "submit");
        assert.equal(guarded.sim.events.find(event => event.type === "answer")?.path, "submit");
    }
    finally {
        cleanup(unguarded.sim);
        cleanup(guarded.sim);
    }
});

const PRODUCTION_BLEND_FIELD_HINT = "the value in artifact field 'blend_score' is not verbatim from successful tool output; if it is derived, materialize the exact result under that name in sql_exec/run_python output — component inputs alone do not count — otherwise correct or drop it";

function reconstructedLegacyAuditPayload(text) {
    return text.split(`; ${PRODUCTION_BLEND_FIELD_HINT}`).join("");
}

test("offline replay drill: unsupported derived artifact-score loop legacy versus evidence-boundary hint", async () => {
    const runArm = async guarded => {
        const submitTexts = [];
        const capture = text => submitTexts.push(text);
        const repeatCalls = guarded ? [] : BLEND_REPEAT_SQL.flatMap((sql, index) => [
            { tool: "sql_exec", args: { sql } },
            { ...blendReplaySubmission(`repair ${index + 1}`), capture }
        ]);
        const sim = await simulate([
            {
                calls: [
                    { tool: "sql_exec", args: { sql: BLEND_COMPONENT_SQL } },
                    { ...blendReplaySubmission("initial"), capture },
                    ...repeatCalls,
                    { tool: "sql_exec", args: { sql: BLEND_MATERIALIZED_SQL } },
                    { ...blendReplaySubmission("materialized"), capture, expect: /Answer submitted/ }
                ]
            }
        ], { bridge: makeBlendEvidenceBridge() });
        return { sim, submitTexts, failedSubmissions: guarded ? 1 : 3 };
    };
    const unguarded = await runArm(false);
    const guarded = await runArm(true);
    try {
        const productionPayload = guarded.submitTexts[0] ?? "";
        assert.ok(productionPayload.includes(PRODUCTION_BLEND_FIELD_HINT), productionPayload.slice(0, 1000));
        assert.ok(productionPayload.includes("deficit:not-in-tool-results"), productionPayload.slice(0, 1000));
        assert.notEqual(reconstructedLegacyAuditPayload(productionPayload), productionPayload);
        assert.equal(unguarded.sim.bridge.executions.length, 4);
        assert.equal(guarded.sim.bridge.executions.length, 2);
        const measure = (arm, transform) => {
            const failureTexts = arm.submitTexts.slice(0, arm.failedSubmissions).map(transform);
            const failureBytes = failureTexts.map(text => text.length);
            const contextBytes = failureBytes.reduce((total, bytes, index) => total + bytes * (failureBytes.length - index), 0);
            return {
                correct_submit_attempt: arm.failedSubmissions + 1,
                failed_submit_turns_before_correct: arm.failedSubmissions,
                sql_executions: arm.sim.bridge.executions.length,
                failure_payload_bytes: failureBytes.reduce((total, bytes) => total + bytes, 0),
                failure_payload_est_tokens: Math.ceil(failureBytes.reduce((total, bytes) => total + bytes, 0) / 4),
                context_carried_bytes_to_correct_turn: contextBytes,
                context_carried_est_tokens_to_correct_turn: Math.ceil(contextBytes / 4)
            };
        };
        const unguardedMeasure = measure(unguarded, reconstructedLegacyAuditPayload);
        const guardedMeasure = measure(guarded, text => text);
        const measurement = {
            drill: "submit-audit-unsupported-derived-artifact-score-loop",
            replay_shape: "synthetic model behavior grounded in nightly34-devhead dab-v1-210: archived blend_score values 81.818/92.424/87.879 repeated across three audit rejections while component rows were requeried; unguarded requeries components twice before materializing blend_score, guarded materializes it on the next turn",
            archived_recurrence: {
                run: "nightly34-devhead",
                task: "dab-v1-210",
                repeated_values: [81.818, 92.424, 87.879],
                consecutive_audit_rejections: 3
            },
            real_production_audit_payload_bytes: productionPayload.length,
            legacy_arm_note: "legacy payloads reconstruct the pre-fix text by removing only the new evidence-boundary hint from the real production payload; model behavior is scripted and not a measured model outcome",
            unguarded: unguardedMeasure,
            guarded: guardedMeasure,
            savings: {
                failed_submit_turns_avoided: unguardedMeasure.failed_submit_turns_before_correct - guardedMeasure.failed_submit_turns_before_correct,
                correct_submit_attempt_reduction_pct: Number(((unguardedMeasure.correct_submit_attempt - guardedMeasure.correct_submit_attempt) / unguardedMeasure.correct_submit_attempt * 100).toFixed(1)),
                sql_executions_avoided: unguardedMeasure.sql_executions - guardedMeasure.sql_executions,
                failure_payload_bytes: unguardedMeasure.failure_payload_bytes - guardedMeasure.failure_payload_bytes,
                failure_payload_est_tokens: unguardedMeasure.failure_payload_est_tokens - guardedMeasure.failure_payload_est_tokens,
                context_carried_bytes: unguardedMeasure.context_carried_bytes_to_correct_turn - guardedMeasure.context_carried_bytes_to_correct_turn,
                context_carried_est_tokens: unguardedMeasure.context_carried_est_tokens_to_correct_turn - guardedMeasure.context_carried_est_tokens_to_correct_turn
            }
        };
        console.log(`AUDIT_UNSUPPORTED_LOOP_REPLAY ${JSON.stringify(measurement)}`);
        assert.equal(measurement.savings.failed_submit_turns_avoided, 2);
        assert.equal(measurement.savings.sql_executions_avoided, 2);
        assert.ok(measurement.savings.context_carried_est_tokens > 0, JSON.stringify(measurement));
        assert.equal(unguarded.sim.events.find(event => event.type === "answer")?.path, "submit");
        assert.equal(guarded.sim.events.find(event => event.type === "answer")?.path, "submit");
    }
    finally {
        cleanup(unguarded.sim);
        cleanup(guarded.sim);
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

test("simulation: zero-row evidence cache hits do not count as shape-loop evidence", async () => {
    const cacheRoot = mkdtempSync(join(tmpdir(), "dime-zero-cache-shape-"));
    const cachePath = join(cacheRoot, "evidence-cache.sqlite3");
    const base = "select player, pts from synthetic_zero_cache where player = 'missing' limit 10";
    const variant = "select pts as scoring, player from synthetic_zero_cache where player = 'missing' order by scoring desc limit 11";
    const variantAgain = "select player as athlete, pts from synthetic_zero_cache where player = 'missing' limit 12";
    try {
        const first = await simulate([
            { calls: [{ tool: "sql_exec", args: { sql: base } }, submitCall(CLEAN_TEXT)] }
        ], { bridge: makeBridge({ rows: [] }), context: { evidenceCache: cachePath } });
        try {
            assert.equal(first.bridge.executions.length, 1);
        }
        finally {
            cleanup(first);
        }
        const second = await simulate([
            {
                calls: [
                    { tool: "sql_exec", args: { sql: base } },
                    { tool: "sql_exec", args: { sql: variant } },
                    { tool: "sql_exec", args: { sql: variantAgain } },
                    submitCall(CLEAN_TEXT)
                ]
            }
        ], { bridge: makeBridge({ rows: [] }), context: { evidenceCache: cachePath } });
        try {
            assert.equal(second.events.filter(event => event.type === "tool_result" && typeof event.result === "string" && event.result.includes("evidence cache hit")).length, 1);
            assert.deepEqual(second.bridge.executions.map(item => item.args.sql), [variant], "the cache hit stays free evidence: the first fresh shape variant executes, and only its follow-up repeat is blocked");
            assert.equal(second.events.filter(event => event.type === "source" && event.record.ref.startsWith("zerorow_")).length, 1);
        }
        finally {
            cleanup(second);
        }
    }
    finally {
        rmSync(cacheRoot, { recursive: true, force: true });
    }
});

test("simulation: zero-row GDR plan bank hits do not count as shape-loop evidence", async () => {
    const shared = mkdtempSync(join(tmpdir(), "dime-zero-gdr-shape-"));
    const bankPath = join(shared, "gdr-plan-bank.sqlite3");
    const priorPilot = process.env.DIME_GDR_PILOT;
    const priorBank = process.env.DIME_GDR_PLAN_BANK;
    process.env.DIME_GDR_PILOT = "1";
    process.env.DIME_GDR_PLAN_BANK = bankPath;
    const base = "select player, pts from silver_player_season where player = 'missing' order by player limit 10";
    const variant = "select pts as scoring, player from silver_player_season where player = 'missing' order by scoring desc limit 11";
    const variantAgain = "select player as athlete, pts from silver_player_season where player = 'missing' order by player limit 12";
    try {
        const first = await simulate([
            { calls: [{ tool: "sql_exec", args: { sql: base } }, submitCall(CLEAN_TEXT)] }
        ], { bridge: makeBridge({ gdrSchema: true, rows: [] }) });
        try {
            assert.equal(first.bridge.executions.length, 1);
        }
        finally {
            cleanup(first);
        }
        const second = await simulate([
            {
                calls: [
                    { tool: "sql_exec", args: { sql: base } },
                    { tool: "sql_exec", args: { sql: variant } },
                    { tool: "sql_exec", args: { sql: variantAgain } },
                    submitCall(CLEAN_TEXT)
                ]
            }
        ], { bridge: makeBridge({ gdrSchema: true, rows: [] }) });
        try {
            assert.equal(second.events.filter(event => event.type === "tool_result" && typeof event.result === "string" && event.result.includes("gdr plan bank hit")).length, 1);
            assert.deepEqual(second.bridge.executions.map(item => item.args.sql), [variant], "the bank hit stays free evidence: the first fresh shape variant executes, and only its follow-up repeat is blocked");
            assert.equal(second.events.filter(event => event.type === "source" && event.record.ref.startsWith("zerorow_")).length, 1);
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

function bankAnswerThenRepeat() {
    const args = { sql: "select pts from synthetic_repeat_storm" };
    const repeats = Array.from({ length: 6 }, () => ({ tool: "sql_exec", args }));
    return [{ calls: [submitCall(CLEAN_TEXT), ...repeats] }];
}

test("mutant: forgetting a terminal failure violates terminal-outcome-uniqueness", async () => {
    const sim = await runMutant("terminal-gate", {
        file: "pi-terminal.js",
        search: "outcome = next;",
        replace: 'if (next !== "failure") outcome = next;'
    }, bankAnswerThenRepeat());
    cleanup(sim);
    assert.equal(sim.events.filter(event => event.type === "failure").length, 1, "the loop-stop failure fires mid-run after the banked submission");
    const violations = invariantViolation(sim, INVARIANT.terminalUnique);
    assert.ok(violations.length > 0, "the terminal-gate mutant must leak the banked answer as a second terminal outcome after the loop-stop failure");
    assert.ok(sim.events.filter(event => TERMINAL_TYPES.has(event.type)).length > 1, "mutant stream carries multiple terminal outcomes");
    const terminals = sim.events.filter(event => TERMINAL_TYPES.has(event.type));
    assert.deepEqual(terminals.map(event => event.type), ["failure", "answer"], "the mutant emits the loop-stop failure then resurrects the banked answer");
});

test("control: the unmutated loop suppresses the banked answer after a loop-stop failure", async () => {
    const sim = await simulate(bankAnswerThenRepeat());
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

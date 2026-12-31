import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditGapsAreFatal, createPiExecution, createTerminalOutcomeGate, submissionAuditContentKey, terminalOutcomeMetrics } from "../dist/pi-execution.js";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";
import { RunJournal } from "../dist/run-journal.js";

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
        q: "Say hello",
        history: [],
        model: { provider: "fixture", model: "fixture", apiKey: "synthetic" },
        sources: [],
        cwd,
        agentDir: join(cwd, "agent"),
        bridge: { python: "python", cwd, env: { DIME_WAREHOUSE: join(cwd, "warehouse.duckdb") } }
    };
}

function sourceResult(ref, callId, args, isError, rows = [{ pts: 42 }]) {
    const structuredContent = {
        ref,
        tool: "sql_exec",
        result: isError ? { ok: false, error: "synthetic sql failure", rows: [] } : { ok: true, rows, row_count: rows.length },
        evidence: { ref, tool: "sql_exec", ok: !isError, row_count: isError ? 0 : 1 },
        isError
    };
    return {
        record: {
            ref,
            callId,
            tool: "sql_exec",
            args,
            response: {
                content: [{ type: "text", text: JSON.stringify(structuredContent) }],
                structuredContent,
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
    const sqlExec = {
        name: "sql_exec",
        async execute(callId, args) {
            const ref = `sql_${callId}`;
            const { record, output } = sourceResult(ref, callId, args && typeof args === "object" && !Array.isArray(args) ? args : {}, options.errors === true, options.rows);
            results.set(ref, record);
            return output;
        }
    };
    return {
        tools: options.noTools ? [] : [sqlExec],
        results,
        pid: options.pid,
        close: options.close ?? (async () => {})
    };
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
                await behavior.prompt?.({ options, session, text });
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
    const root = mkdtempSync(join(tmpdir(), "dime-terminal-runtime-"));
    const eventLoopKeepalive = setTimeout(() => {}, 2000);
    try {
        const execution = createPiExecution({
            resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
            connectTools: async () => options.bridge ?? makeBridge(),
            createSession: makeSessionFactory(behavior),
            abortGraceMs: options.abortGraceMs ?? 30,
            silenceWatchdogMs: options.silenceWatchdogMs,
            bridgeCloseTimeoutMs: options.bridgeCloseTimeoutMs
        });
        const events = [];
        for await (const event of execution.stream(validContext(root), options.signal))
            events.push(event);
        return events;
    }
    finally {
        clearTimeout(eventLoopKeepalive);
        rmSync(root, { recursive: true, force: true });
    }
}

function terminalEvents(events) {
    return events.filter(event => event.type === "answer" || event.type === "failure" || event.type === "client_abort");
}

function assertSingleTerminal(events) {
    const terminals = terminalEvents(events);
    assert.equal(terminals.length, 1, JSON.stringify(events));
    assert.equal(events.filter(event => event.type === "closed").length, 1, JSON.stringify(events));
    assert.ok(events.indexOf(terminals[0]) < events.findIndex(event => event.type === "closed"), "terminal outcome must precede close");
    return terminals[0];
}

test("normal submit produces exactly one answer with submit provenance before close", async () => {
    const metricsBefore = terminalOutcomeMetrics();
    const events = await runScenario({
        async prompt({ options, session }) {
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            const result = await submit.execute("submit-normal", { blocks: [{ text: "A synthetic verified answer with no warehouse figures." }] });
            assert.match(result.content[0].text, /Answer submitted/);
            session.messages.push(assistantMessage());
        }
    });
    const terminal = assertSingleTerminal(events);
    assert.equal(terminal.type, "answer");
    assert.equal(terminal.path, "submit");
    assert.equal(terminal.text, "A synthetic verified answer with no warehouse figures.");
    const metricsAfter = terminalOutcomeMetrics();
    assert.equal(metricsAfter.answer, metricsBefore.answer + 1);
    assert.equal(metricsAfter.closed_runs, metricsBefore.closed_runs + 1);
});

test("provider error produces exactly one failure and no rescued terminal answer", async () => {
    const events = await runScenario({
        async prompt({ session }) {
            session.messages.push(assistantMessage("", "error", "provider exploded"));
        }
    });
    const terminal = assertSingleTerminal(events);
    assert.equal(terminal.type, "failure");
    assert.notEqual(terminal.kind, "incomplete_run");
});

test("silence watchdog terminal failure is emitted once before close", async () => {
    const events = await runScenario({ mode: "hang" }, { silenceWatchdogMs: 5, abortGraceMs: 100 });
    const terminal = assertSingleTerminal(events);
    assert.equal(terminal.type, "failure");
    assert.equal(terminal.kind, "silence_watchdog");
});

test("repeat-stop failure wins exactly once and later cleanup cannot append another terminal", async () => {
    const events = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            for (let index = 0; index < 5; index += 1)
                await sql.execute(`repeat-${index}`, { sql: "select 1" });
            session.messages.push(assistantMessage());
        }
    }, { bridge: makeBridge({ errors: true }), abortGraceMs: 100 });
    const terminal = assertSingleTerminal(events);
    assert.equal(terminal.type, "failure");
    assert.equal(terminal.kind, "loop_stop");
    assert.equal(events.filter(event => event.type === "tool_result" && event.guard === "repeat_stop").length, 1);
});

test("client abort is a single explicit terminal outcome and the bridge closes", async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5);
    try {
        const events = await runScenario({ mode: "hang" }, { signal: controller.signal, abortGraceMs: 100 });
        const terminal = assertSingleTerminal(events);
        assert.equal(terminal.type, "client_abort");
    }
    finally {
        clearTimeout(timer);
    }
});

test("never-settling bridge close is bounded and its child pid is SIGKILLed", async t => {
    const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)", "python_tools.py"], { stdio: "ignore" });
    t.after(() => { if (!child.signalCode && child.exitCode === null) child.kill(); });
    await new Promise(resolve => child.once("spawn", resolve));
    const bridge = makeBridge({ pid: child.pid, close: () => new Promise(() => {}) });
    const events = await runScenario({
        async prompt({ options, session }) {
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            await submit.execute("submit-close", { blocks: [{ text: "A synthetic verified answer with no warehouse figures." }] });
            session.messages.push(assistantMessage());
        }
    }, { bridge, bridgeCloseTimeoutMs: 10 });
    assertSingleTerminal(events);
    assert.throws(() => process.kill(child.pid, 0));
});

test("audit-rejected content is not resurrected by richness or plain-text fallback", async () => {
    const rejectedText = "A synthetic player scored 123456 points in 2025-26 according to the fabricated audit fixture.";
    const events = await runScenario({
        async prompt({ options, session }) {
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            const first = await submit.execute("submit-rejected", { blocks: [{ text: rejectedText }] });
            assert.match(first.content[0].text, /Not submitted/);
            session.messages.push(assistantMessage(rejectedText));
        }
    });
    const terminal = assertSingleTerminal(events);
    assert.equal(terminal.type, "failure");
    assert.equal(events.some(event => event.type === "answer" && JSON.stringify(event).includes("123456")), false);
});


test("unchanged audit-rejected content blocked even when the audit cap leniency accepts the tool call", async () => {
    const rejectedText = "A synthetic player scored 123456 points in 2025-26 according to the fabricated audit fixture.";
    const events = await runScenario({
        async prompt({ options, session }) {
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            let result;
            for (let index = 0; index < 3; index += 1) {
                const attemptedText = index === 2 ? rejectedText.replace("scored 123456", "scored exactly 123456") : rejectedText;
                result = await submit.execute(`submit-leniency-${index}`, { blocks: [{ text: attemptedText }] });
            }
            assert.match(result.content[0].text, /Answer submitted/);
            session.messages.push(assistantMessage(rejectedText));
        }
    });
    const terminal = assertSingleTerminal(events);
    assert.equal(terminal.type, "failure");
    assert.equal(events.some(event => event.type === "answer"), false);
});

test("rejected codemode draft salvage is blocked while a clean deterministic draft still rescues", async () => {
    const rejectedText = "A synthetic player scored 123456 points in 2025-26 according to the fabricated audit fixture, with enough deterministic prose to satisfy the draft salvage floor and reproduce the rejected object byte for byte.";
    const rejectedBranch = [{ type: "custom", customType: "codemode-store", data: { set: { blocks: [{ text: rejectedText }] }, delete: [] } }];
    const rejectedEvents = await runScenario({
        branch: rejectedBranch,
        async prompt({ options, session }) {
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            const first = await submit.execute("submit-rejected-draft", { blocks: [{ text: rejectedText }] });
            assert.match(first.content[0].text, /Not submitted/);
            session.messages.push(assistantMessage("", "error", "provider exploded after rejection"));
        }
    });
    const rejectedTerminal = assertSingleTerminal(rejectedEvents);
    assert.equal(rejectedTerminal.type, "failure");
    assert.equal(rejectedEvents.some(event => event.type === "answer" && JSON.stringify(event).includes("123456")), false);

    const cleanText = "The synthetic fixture team produced 128.5 points per possession and 62.3 percent true shooting across this deterministic rescued draft, with enough prose to satisfy the salvage floor. The synthetic fixture team produced 128.5 points per possession and 62.3 percent true shooting across this deterministic rescued draft.";
    const cleanBranch = [{ type: "custom", customType: "codemode-store", data: { set: { blocks: [{ text: cleanText }] }, delete: [] } }];
    const cleanEvents = await runScenario({
        branch: cleanBranch,
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("clean-evidence", { sql: "select 128.5" });
            session.messages.push(assistantMessage("", "error", "provider exploded with a clean draft banked"));
        }
    }, { bridge: makeBridge({ rows: [{ pts: 128.5, ts_pct: 62.3 }] }) });
    const cleanTerminal = assertSingleTerminal(cleanEvents);
    assert.equal(cleanTerminal.type, "answer");
    assert.equal(cleanTerminal.path, "draft_salvage");
    assert.equal(cleanTerminal.text, cleanText);
});

test("fatal audit gaps are classified conservatively while packaging gaps stay composable", () => {
    assert.equal(auditGapsAreFatal({ unsupported_claims: ["123456"] }), true);
    assert.equal(auditGapsAreFatal({ no_evidence_on_data_ask: ["zero"] }), true);
    assert.equal(auditGapsAreFatal({ uncovered_asks: ["notebook deliverable"] }), false);
    assert.equal(auditGapsAreFatal({ missing_in_artifacts: ["table"] }), false);
    assert.equal(auditGapsAreFatal(undefined), true);
});

test("audit content key ignores leniency disclosures but mutations fail closed", () => {
    const submission = {
        blocks: [{ text: "A synthetic verified answer.", anchors: [] }],
        artifacts: [{ kind: "table", title: "T", columns: [{ key: "a", label: "A" }], rows: [[1]] }]
    };
    const reordered = {
        blocks: [{ text: "A synthetic verified answer.", anchors: [] }],
        artifacts: [{ rows: [[1]], columns: [{ label: "A", key: "a" }], title: "T", kind: "table" }],
        omitted: ["late-budget leniency disclosure"],
        host_notes: ["accepted despite gaps"]
    };
    assert.equal(submissionAuditContentKey(submission), submissionAuditContentKey(reordered));
    assert.equal(submissionAuditContentKey(submission), submissionAuditContentKey({ ...submission, blocks: [{ text: "  A synthetic   verified answer.  ", anchors: [] }] }));
    assert.notEqual(submissionAuditContentKey(submission), submissionAuditContentKey({ ...submission, blocks: [{ text: "A synthetic verified answer with 2.", anchors: [] }] }));
    assert.notEqual(submissionAuditContentKey(submission), submissionAuditContentKey({ ...submission, artifacts: [{ kind: "table", title: "T", columns: [{ key: "a", label: "A" }], rows: [[2]] }] }));
});

test("terminal gate fault matrix admits only the first outcome", () => {
    const matrix = [
        [{ type: "answer", text: "a" }, { type: "failure", kind: "x", message: "x" }, "answer"],
        [{ type: "failure", kind: "x", message: "x" }, { type: "answer", text: "a" }, "failure"],
        [{ type: "client_abort" }, { type: "failure", kind: "x", message: "x" }, "client_abort"],
        [{ type: "answer", text: "a" }, { type: "answer", text: "b" }, "answer"]
    ];
    for (const [first, second, expected] of matrix) {
        const seen = [];
        const gate = createTerminalOutcomeGate(outcome => seen.push(outcome));
        assert.equal(gate.accept(first), true);
        assert.equal(gate.accept(second), false);
        assert.equal(gate.outcome, expected);
        assert.deepEqual(seen, [expected]);
    }
});

test("analyst terminal state is first-terminal-wins and journal records answer provenance", async () => {
    const root = mkdtempSync(join(tmpdir(), "dime-terminal-analyst-"));
    const runId = "run-" + "b".repeat(32);
    try {
        const journal = new RunJournal(join(root, "journal"));
        const analyst = createAnalyst({
            env: {
                ...process.env,
                DIME_CONVERSATION_STORE: join(root, "chat.sqlite"),
                DIME_PROJECT_STORE: join(root, "projects.sqlite"),
                DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"),
                DIME_OBJECT_STORE: join(root, "objects.sqlite"),
                DIME_PI_SOURCES_DIR: join(root, "sources"),
                DIME_PI_PRIVATE_DIR: join(root, "private"),
                DIME_RUN_JOURNAL_DIR: join(root, "journal")
            },
            journal,
            resolveModel: () => ({ provider: "fixture", model: "fixture", apiKey: "secret", contextWindow: 1000, maxTokens: 100 }),
            execution: {
                async *stream() {
                    yield { type: "answer", text: "first terminal answer", path: "submit" };
                    yield { type: "failure", kind: "mutation", message: "must not ship" };
                    yield { type: "closed" };
                }
            },
            saveChat: async () => {},
            saveRun: async () => {}
        });
        const events = [];
        const controller = new AbortController();
        controller.abort();
        for await (const event of analyst.stream({ q: "fixture question" }, controller.signal, runId))
            events.push(event);
        assert.equal(events.filter(event => event.type === "failure").length, 0);
        assert.equal(events.filter(event => event.type === "final_answer").length, 1);
        const trace = await journal.trace(runId);
        const answerRow = trace.events.find(row => row.event === "answer");
        assert.equal(answerRow.payload.answer_path, "submit");
        const endRow = trace.events.at(-1);
        assert.equal(endRow.event, "run_end");
        assert.equal(endRow.state, "completed");
        assert.equal(endRow.payload.terminal_outcome, "answer");
        assert.equal(endRow.context.terminal_events, 1);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});


test("analyst synthesizes one incomplete_run failure when execution closes without a terminal event", async () => {
    const root = mkdtempSync(join(tmpdir(), "dime-terminal-missing-"));
    const runId = "run-" + "c".repeat(32);
    try {
        const journal = new RunJournal(join(root, "journal"));
        const analyst = createAnalyst({
            env: {
                ...process.env,
                DIME_CONVERSATION_STORE: join(root, "chat.sqlite"),
                DIME_PROJECT_STORE: join(root, "projects.sqlite"),
                DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"),
                DIME_OBJECT_STORE: join(root, "objects.sqlite"),
                DIME_PI_SOURCES_DIR: join(root, "sources"),
                DIME_PI_PRIVATE_DIR: join(root, "private"),
                DIME_RUN_JOURNAL_DIR: join(root, "journal")
            },
            journal,
            resolveModel: () => ({ provider: "fixture", model: "fixture", apiKey: "secret", contextWindow: 1000, maxTokens: 100 }),
            execution: {
                async *stream() {
                    yield { type: "closed" };
                }
            },
            saveChat: async () => {},
            saveRun: async () => {}
        });
        const events = [];
        for await (const event of analyst.stream({ q: "fixture question" }, undefined, runId))
            events.push(event);
        assert.equal(events.filter(event => event.type === "failure").length, 1);
        assert.equal(events.find(event => event.type === "failure").data.kind, "incomplete_run");
        assert.equal(events.filter(event => event.type === "final_answer").length, 0);
        const trace = await journal.trace(runId);
        assert.equal(trace.events.at(-1).state, "failed");
        assert.equal(trace.events.at(-1).context.terminal_events, 1);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("http stream errors after a terminal failure cannot write a second terminal outcome or graph end", async () => {
    const root = mkdtempSync(join(tmpdir(), "dime-terminal-http-"));
    let server;
    try {
        async function* terminalThenThrow() {
            yield { type: "failure", data: { kind: "loop_stop", message: "first terminal" } };
            yield { type: "graph_end", data: {} };
            throw new Error("late transport mutation");
        }
        server = createProductServer({
            env: { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") },
            data: { close: async () => {}, call: async () => ({ ok: true }) },
            analyst: { stream: terminalThenThrow },
            manifest: {}
        });
        await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v2/chat/stream?q=test`);
        const blocks = (await response.text()).split("\n\n").filter(Boolean);
        const types = blocks.map(block => (block.split("\n").find(line => line.startsWith("event:")) ?? "").slice(6).trim());
        assert.equal(types.filter(type => type === "failure").length, 1);
        assert.equal(types.filter(type => type === "graph_end").length, 1);
    }
    finally {
        server?.close();
        rmSync(root, { recursive: true, force: true });
    }
});

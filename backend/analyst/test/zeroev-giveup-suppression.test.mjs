import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiExecution } from "../dist/pi-execution.js";

const DATA_ASK = "How many points per game did the Miami Heat average in 2025-26?";
const LONG_PROSE = "The Miami Heat averaged 112.4 points per game in 2025-26 according to this synthetic narration that deliberately runs long enough to clear the turn end minimum character floor for steer injection in the control loop, with additional filler narrative padding the prose well beyond the minimum steer floor so the loop steers engage exactly as they would in a live run.";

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
        q: DATA_ASK,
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
        async execute(callId, args) {
            const ref = `sql_${callId}`;
            const structuredContent = {
                ref,
                tool: "sql_exec",
                result: { ok: true, rows: [{ pts: 112.4 }], row_count: 1 },
                evidence: { ref, tool: "sql_exec", ok: true, row_count: 1 },
                isError: false
            };
            results.set(ref, {
                ref,
                callId,
                tool: "sql_exec",
                args: args && typeof args === "object" && !Array.isArray(args) ? args : {},
                response: {
                    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
                    structuredContent,
                    isError: false
                }
            });
            return {
                content: [{ type: "text", text: JSON.stringify(structuredContent.result) }],
                structuredContent
            };
        }
    };
    return { tools: [sqlExec], results, close: async () => {} };
}

function makeSessionFactory(behavior) {
    return async options => {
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
                await behavior.prompt?.({ options, session, text });
                if (!session.messages.some(message => message.role === "assistant"))
                    session.messages.push(assistantMessage());
            },
            async abort() {},
            dispose() {}
        };
        return session;
    };
}

async function runScenario(behavior, options = {}) {
    const root = mkdtempSync(join(tmpdir(), "dime-zeroev-"));
    const eventLoopKeepalive = setTimeout(() => {}, 2000);
    try {
        const execution = createPiExecution({
            resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
            connectTools: async () => options.bridge ?? makeBridge(),
            createSession: makeSessionFactory(behavior),
            abortGraceMs: options.abortGraceMs ?? 30
        });
        const events = [];
        const context = validContext(root);
        if (options.importsOnly) context.bridge.env.DIME_IMPORTS_ONLY = "1";
        if (options.question) context.q = options.question;
        for await (const event of execution.stream(context, options.signal))
            events.push(event);
        return events;
    }
    finally {
        clearTimeout(eventLoopKeepalive);
        rmSync(root, { recursive: true, force: true });
    }
}

function toolCallNames(events) {
    return events.filter(event => event.type === "tool_call").map(event => event.name);
}

test("a short salary claim with an invented source never reaches the answer or token stream", async () => {
    const invented = "Jordan Walsh’s listed salary is $24,250,000. Source: query_project_source result for src_boston_contracts_v1.";
    const events = await runScenario({
        async prompt({ session }) { session.messages.push(assistantMessage(invented)); },
    }, { importsOnly: true, question: "Using the Boston contracts in this project, what is Jordan Walsh’s listed salary?" });
    assert.equal(events.some(event => event.type === "answer" || event.type === "token"), false);
    assert.deepEqual(events.filter(event => event.type === "failure").map(event => event.kind), ["no_evidence"]);
    assert.equal(toolCallNames(events).filter(name => name === "zero_evidence_reprompt").length, 1);
    assert.equal(events.filter(event => event.type === "closed").length, 1);
});

test("zero-evidence data ask: give-up submit-push never fires and unsupported narration stays out of the answer", async () => {
    const events = await runScenario({
        async prompt({ session }) {
            session.messages.push(assistantMessage(LONG_PROSE));
        }
    });
    const names = toolCallNames(events);
    assert.equal(names.filter(name => name === "zero_evidence_reprompt").length, 1, "the zero-evidence reprompt fires exactly once before the run gives up");
    assert.equal(names.filter(name => name === "give_up_correction_steer").length, 0, "the give-up submit-push must not fire while the run still has zero data evidence — submitting an evidence-free draft can only fail the audit");
    const repromptIndex = names.indexOf("zero_evidence_reprompt");
    const steerIndex = names.indexOf("turn_end_steer");
    assert.ok(repromptIndex !== -1 && steerIndex !== -1 && repromptIndex < steerIndex, "the zero-evidence reprompt precedes the plain turn-end steer");
    assert.equal(events.some(event => event.type === "answer"), false);
    assert.deepEqual(events.filter(event => event.type === "failure").map(event => event.kind), ["no_evidence"]);
    assert.equal(events.filter(event => event.type === "closed").length, 1);
});

test("evidenced run with the same non-submitting behavior: give-up steer fires exactly once", async () => {
    const events = await runScenario({
        async prompt({ options, session }) {
            if (!session.messages.some(message => message.role === "assistant")) {
                const sql = options.tools.find(tool => tool.name === "sql_exec");
                await sql.execute("evidence-call", { sql: "select 112.4" });
            }
            session.messages.push(assistantMessage(LONG_PROSE));
        }
    });
    const names = toolCallNames(events);
    assert.equal(names.filter(name => name === "zero_evidence_reprompt").length, 0, "no zero-evidence reprompt once evidence exists");
    assert.equal(names.filter(name => name === "give_up_correction_steer").length, 1, "the give-up steer is specific to evidenced runs and still fires there — the suppression is not a blanket removal");
});

test("zero-evidence reprompt is single-use even when the model keeps ending turns with prose", async () => {
    const events = await runScenario({
        async prompt({ session }) {
            session.messages.push(assistantMessage(LONG_PROSE));
        }
    });
    const reprompts = events.filter(event => event.type === "tool_call" && event.name === "zero_evidence_reprompt");
    assert.equal(reprompts.length, 1, "reprompt is single-use — a second one would loop the run");
});

test("a warehouse retry tells the model how to call the active tools and check coverage", async () => {
    const prompts = [];
    await runScenario({
        async prompt({ session, text }) {
            prompts.push(text);
            session.messages.push(assistantMessage(LONG_PROSE));
        }
    });
    const reminder = prompts.find(text => text.includes("no data tool has been called"));
    assert.match(reminder, /sql_exec, verify_answer_numbers and submit_answer directly by bare name/);
    assert.match(reminder, /never as tools\.xxx/);
    assert.match(reminder, /codemode.*await tools\.<name>/);
    assert.match(reminder, /sql_exec with \{"sql":"SHOW TABLES"\}/);
    assert.match(reminder, /DESCRIBE.*COUNT\(\*\).*filters/);
    assert.doesNotMatch(reminder, /duckdb_tables|<table>/);
});

test("the imports-only retry never directs the agent to an unavailable warehouse", async () => {
    const prompts = [];
    await runScenario({
        async prompt({ session, text }) {
            prompts.push(text);
            session.messages.push(assistantMessage(LONG_PROSE));
        }
    }, { importsOnly: true });
    const reminder = prompts.find(text => text.includes("no data tool has been called"));
    assert.match(reminder, /NBA warehouse is not connected/);
    assert.doesNotMatch(reminder, /sql_exec|duckdb_tables|silver_|warehouse is up/);
});

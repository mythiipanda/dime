import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiExecution } from "../dist/pi-execution.js";
import { auditSalvageSubmission } from "../dist/pi-salvage-gate.js";

const QUESTION = "How did GSW defend the pick-and-roll this season? Which rotation players anchored their switching scheme?";

const DRILL_META_NARRATION = "The picture is still incomplete and several threads of the breakdown remain open across the board. The margins shift depending on which window is measured and the comparison is not yet settled either. I understand now. Let me work with the data I've already collected and re-verify every figure before the final submission.";

const ANSWERING_NARRATION = "GSW defended the pick-and-roll by leaning on the switching scheme this season, holding opponents to 42 points per audited fixture window with the scheme fully deployed. The rotation players anchored that switching scheme with versatile wing stoppers who kept the 42-point margin intact across every fixture row.";

function sqlEvidenceBridge() {
    const results = new Map();
    const sqlExec = {
        name: "sql_exec",
        async execute(callId, args) {
            const ref = `sql_${callId}`;
            const payload = { ok: true, rows: [{ team: "GSW", pts: 42 }], row_count: 1 };
            const structuredContent = { ref, tool: "sql_exec", result: payload, isError: false };
            results.set(ref, {
                ref,
                callId,
                tool: "sql_exec",
                args: args && typeof args === "object" ? args : {},
                response: {
                    content: [{ type: "text", text: JSON.stringify(payload) }],
                    structuredContent: payload,
                    isError: false
                }
            });
            return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent };
        }
    };
    return { tools: [sqlExec], results, pid: 5252, close: async () => {} };
}

function bridgeSourceRecords(bridge) {
    return [...bridge.results.values()];
}

function makeSessionFactory(behavior) {
    return async options => {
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
                if (!session.driven) {
                    session.driven = true;
                    await behavior.prompt?.({ options, session, text });
                }
                if (!session.messages.some(message => message.role === "assistant"))
                    session.messages.push({ role: "assistant", content: [], stopReason: "stop" });
            },
            async abort() {},
            dispose() {}
        };
        return session;
    };
}

async function runScenario(behavior, options = {}) {
    const root = mkdtempSync(join(tmpdir(), "dime-salvage-fatal-"));
    const keepalive = setTimeout(() => {}, 2000);
    try {
        const execution = createPiExecution({
            resolveRuntime: async () => ({ runtime: { fixture: true }, model: { fixture: true } }),
            connectTools: async () => options.bridge ?? sqlEvidenceBridge(),
            createSession: makeSessionFactory(behavior),
            abortGraceMs: options.abortGraceMs ?? 30,
            bridgeCloseTimeoutMs: 10
        });
        const events = [];
        for await (const event of execution.stream({
            q: options.question ?? QUESTION,
            history: [],
            model: { provider: "fixture", model: "fixture", apiKey: "synthetic" },
            sources: [],
            cwd: root,
            agentDir: join(root, "agent"),
            bridge: { python: "python", cwd: root, env: {} }
        }, options.signal))
            events.push(event);
        return events;
    }
    finally {
        clearTimeout(keepalive);
        rmSync(root, { recursive: true, force: true });
    }
}

function errorRunBehavior(narration) {
    return {
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence-1", { sql: "select team, pts from fixture" });
            session.messages.push({
                role: "toolResult",
                content: [{ type: "text", text: '{"rows":[{"team":"GSW","pts":42}]}' }]
            });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: narration }],
                stopReason: "error",
                errorMessage: "provider stream died mid-submit"
            });
        }
    };
}

test("unit: drill-shaped meta-text narration with uncovered sub-questions and an unnamed asked entity is fatal", async () => {
    const bridge = sqlEvidenceBridge();
    await bridge.tools[0].execute("evidence-1", { sql: "select 1" });
    const verdict = auditSalvageSubmission(
        { blocks: [{ text: DRILL_META_NARRATION, anchors: [] }] },
        bridgeSourceRecords(bridge),
        QUESTION
    );
    assert.ok(verdict.fatalReasons.length > 0, `fatal gaps must be recorded: ${JSON.stringify(verdict)}`);
    assert.ok(verdict.fatalReasons.some(reason => reason.startsWith("uncovered_asks")), JSON.stringify(verdict.fatalReasons));
    assert.ok(verdict.fatalReasons.some(reason => reason.startsWith("missing_entities") && reason.includes("GSW")), JSON.stringify(verdict.fatalReasons));
});

test("unit: narration that genuinely answers the ask with evidence-backed figures carries zero fatal gaps", async () => {
    const bridge = sqlEvidenceBridge();
    await bridge.tools[0].execute("evidence-1", { sql: "select 1" });
    const verdict = auditSalvageSubmission(
        { blocks: [{ text: ANSWERING_NARRATION, anchors: [] }] },
        bridgeSourceRecords(bridge),
        QUESTION
    );
    assert.equal(verdict.fatalReasons.length, 0, JSON.stringify(verdict.fatalReasons));
});

test("unit: fabrication-volume unsupported claims stay fatal for salvage composition", async () => {
    const bridge = sqlEvidenceBridge();
    await bridge.tools[0].execute("evidence-1", { sql: "select 1" });
    const hallucinated = auditSalvageSubmission(
        { blocks: [{ text: "GSW held opponents to 87.5 points per fixture window with 19.3 deflections and 134.2 defensive rating, figures invented wholesale for this fixture.", anchors: [] }] },
        bridgeSourceRecords(bridge),
        QUESTION
    );
    assert.ok(hallucinated.fatalReasons.some(reason => reason.startsWith("unsupported_claims")), JSON.stringify(hallucinated.fatalReasons));
});

test("unit: one or two unsupported figures in salvage composition disclose rather than block", async () => {
    const bridge = sqlEvidenceBridge();
    await bridge.tools[0].execute("evidence-1", { sql: "select 1" });
    const verdict = auditSalvageSubmission(
        { blocks: [{ text: "GSW held opponents to 42 points per fixture window in the pick-and-roll this season with the switching scheme anchored by the rotation players, holding a 7.5 net margin in those minutes.", anchors: [] }] },
        bridgeSourceRecords(bridge),
        QUESTION
    );
    assert.equal(verdict.fatalReasons.filter(reason => reason.startsWith("unsupported_claims")).length, 0, JSON.stringify(verdict.fatalReasons));
    assert.ok(verdict.disclosures.length > 0, "small-count gaps must surface as disclosures");
});

test("unit: gaps the submission itself acknowledges in omitted stay a disclosed partial, not a fatal block", async () => {
    const bridge = sqlEvidenceBridge();
    await bridge.tools[0].execute("evidence-1", { sql: "select 1" });
    const verdict = auditSalvageSubmission(
        {
            blocks: [{ text: ANSWERING_NARRATION, anchors: [] }],
            omitted: ["the pick-and-roll coverage sub-question is only partially answered — the switching scheme anchors are not fully established"]
        },
        bridgeSourceRecords(bridge),
        QUESTION
    );
    assert.equal(verdict.fatalReasons.length, 0, JSON.stringify(verdict.fatalReasons));
});

test("drill reproduction: a run ending mid-submit with meta-text narration never ships it as the final answer", async () => {
    const events = await runScenario(errorRunBehavior(DRILL_META_NARRATION));
    const answers = events.filter(event => event.type === "answer");
    assert.equal(answers.length, 0, `non-answering composed narration must never ship: ${JSON.stringify(answers.map(a => ({ path: a.path, text: a.text?.slice(0, 120) })))}`);
    const failure = events.find(event => event.type === "failure");
    assert.ok(failure, "the run must end as a failure when the only salvage is fatal-gapped non-answering narration");
    const auditRejection = events.find(event => event.type === "tool_result"
        && event.name === "submit_answer_audit"
        && typeof event.error === "string"
        && event.error.includes("fatal_salvage_gaps"));
    assert.ok(auditRejection, "the closed-out audit rejection is recorded on the run");
    assert.ok(auditRejection.error.includes("uncovered_asks"), JSON.stringify(auditRejection.error));
    assert.ok(auditRejection.error.includes("GSW"), JSON.stringify(auditRejection.error));
});

test("legitimate salvage: narration answering the ask with zero fatal gaps still ships with its provenance", async () => {
    const events = await runScenario(errorRunBehavior(ANSWERING_NARRATION));
    const answer = events.find(event => event.type === "answer");
    assert.ok(answer, "a covering narration remains the legitimate salvage case");
    assert.equal(answer.path, "narration_salvage");
    assert.ok(answer.text.includes("42"), "the evidence-backed figure survives");
    assert.ok(answer.submission?.host_notes?.some(note => note.includes("composed from the run's narration") || note.includes("narrated submit_answer")), `provenance disclosure rides along: ${JSON.stringify(answer.submission?.host_notes)}`);
});

const RC1_QUESTION = "Can Golden State make this trade? Walk me through their exact apron situation.";
const RC1_MACHINERY_OUTLINE = "The run_status confirms:\n- **submitted: true**\n- 29 tool calls made\n- 14 sources referenced\n- 96 seconds remaining on budget\n\n- Current cap position ($219.7M payroll, $10.7M over First Apron, $1.92M cushion)\n- Max contract tiers ($41.2M, $49.5M, $57.7M)\n- Trade matching options (Butler, Curry, or blocked aggregation)\n- Second Apron consequences and final verdict";
const UNCOVERED_SALVAGE_NARRATION = "Golden State can make this trade because the matching band accommodates the 42-point fixture salary example, and the outgoing aggregation stays inside the verified ledger. Golden State can make this trade because the 42-point fixture row is the evidence-backed number behind the matching calculation.";

test("d369 machinery outline alone composes no submission and cannot fall through as an answer", async () => {
    const events = await runScenario(errorRunBehavior(RC1_MACHINERY_OUTLINE), { question: RC1_QUESTION });
    assert.equal(events.filter(event => event.type === "answer").length, 0, JSON.stringify(events.filter(event => event.type === "answer")));
    assert.ok(events.some(event => event.type === "failure"), "sanitized empty output must end in failure");
});

test("d369 rc1 reproduction: fatal uncovered-ask salvage is terminal and the machinery outline never ships", async () => {
    const events = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence-1", { sql: "select team, pts from fixture" });
            session.messages.push({
                role: "toolResult",
                content: [{ type: "text", text: '{"rows":[{"team":"GSW","pts":42}]}' }]
            });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: UNCOVERED_SALVAGE_NARRATION }],
                stopReason: "stop"
            });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: RC1_MACHINERY_OUTLINE }],
                stopReason: "error",
                errorMessage: "provider stream died after machinery narration"
            });
        }
    }, { question: RC1_QUESTION });
    assert.equal(events.filter(event => event.type === "answer").length, 0, JSON.stringify(events.filter(event => event.type === "answer")));
    const auditRejection = events.find(event => event.type === "tool_result"
        && event.name === "submit_answer_audit"
        && typeof event.error === "string"
        && event.error.includes("fatal_salvage_gaps"));
    assert.ok(auditRejection, "fatal salvage audit recorded");
    assert.ok(auditRejection.error.includes("Walk me through their exact apron situation"), JSON.stringify(auditRejection.error));
    const failure = events.find(event => event.type === "failure");
    assert.ok(failure, "fatal audit must be the terminal outcome");
    assert.equal(failure.kind, "audit_fatal");
    assert.ok(failure.message.includes("Walk me through their exact apron situation"), failure.message);
});

test("d369 rc1 sequence: rejected detailed submission, narration-only retry, fatal salvage, then no machinery fallback ship", async () => {
    const detailedButUncovered = "Golden State can make this trade under salary matching because the fixture ledger leaves enough flexibility for aggregation. ".repeat(8).trim();
    const events = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence-1", { sql: "select team, pts from fixture" });
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            await submit.execute("submit-detailed", { blocks: [{ text: detailedButUncovered }] });
            await submit.execute("submit-machinery", { blocks: [{ text: RC1_MACHINERY_OUTLINE }] });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: RC1_MACHINERY_OUTLINE }],
                stopReason: "stop"
            });
        }
    }, { question: RC1_QUESTION });
    assert.equal(events.filter(event => event.type === "answer").length, 0, JSON.stringify(events.filter(event => event.type === "answer")));
    assert.equal(events.some(event => event.type === "tool_result" && event.name === "submit_answer_audit" && event.status === "ok"), false, "the narration-only retry never reaches leniency");
    const auditRejection = events.find(event => event.type === "tool_result"
        && event.name === "submit_answer_audit"
        && typeof event.error === "string"
        && event.error.includes("fatal_salvage_gaps"));
    assert.ok(auditRejection, "fatal salvage audit recorded");
    assert.ok(auditRejection.error.includes("Walk me through their exact apron situation"), JSON.stringify(auditRejection.error));
    const failure = events.find(event => event.type === "failure");
    assert.equal(failure?.kind, "audit_fatal");
    assert.ok(failure?.message.includes("Walk me through their exact apron situation"), failure?.message);
});

test("d369 rc1 invariant: an uncovered-ask rejection terminally blocks later unassessed fallback even without salvage adoption", async () => {
    const unassessedFallback = "Golden State appears able to match salary in this synthetic fixture because the outgoing aggregation fits the matching band, but this fallback narration was never submitted or audited as the answer.";
    const events = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence-1", { sql: "select team, pts from fixture" });
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            await submit.execute("submit-short", { blocks: [{ text: "Golden State can make this trade under salary matching." }] });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: unassessedFallback }],
                stopReason: "stop"
            });
        }
    }, { question: RC1_QUESTION });
    assert.equal(events.filter(event => event.type === "answer").length, 0, JSON.stringify(events.filter(event => event.type === "answer")));
    const terminalAudit = events.find(event => event.type === "tool_result"
        && event.name === "submit_answer_audit"
        && typeof event.error === "string"
        && event.error.includes("fatal_terminal_gaps"));
    assert.ok(terminalAudit, "terminal audit recorded");
    assert.ok(terminalAudit.error.includes("Walk me through their exact apron situation"), JSON.stringify(terminalAudit.error));
    const failure = events.find(event => event.type === "failure");
    assert.equal(failure?.kind, "audit_fatal");
    assert.ok(failure?.message.includes("Walk me through their exact apron situation"), failure?.message);
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiExecution, salvageNarrationSubmission, salvageSubmissionSource, createTerminalOutcomeGate } from "../dist/pi-execution.js";
import { validateAnswerSubmission } from "../dist/submit-tool.js";
import { validateSuccessfulTranscriptSubmission } from "../dist/submit-transcript.js";
import { ObjectStore } from "../dist/object-store.js";

function assistantTextMessage(text) {
    return { role: "assistant", content: [{ type: "text", text }] };
}

const NARRATED_PAYLOAD = `Here is the answer.\n\`\`\`json
{"blocks": [{"text": "The synthetic guard posted 42 points across the audited fixture window, a comfortable margin over the field.", "anchors": []}]}
\`\`\``;

function validatorReturning(input) {
    const calls = [];
    return {
        calls,
        validate(candidate) {
            calls.push(candidate);
            const obj = typeof candidate === "object" && candidate !== null ? candidate : {};
            if (!Array.isArray(obj.blocks) || obj.blocks.length === 0)
                return undefined;
            if (obj.blocks.some(block => typeof block?.text !== "string" || !block.text.trim()))
                return undefined;
            if (JSON.stringify(candidate).includes("REJECT_ME"))
                return undefined;
            return { blocks: obj.blocks.map(block => ({ text: String(block.text), anchors: [] })) };
        }
    };
}

test("narration salvage validates the payload and carries the recovery disclosure", () => {
    const { validate } = validatorReturning();
    const salvaged = salvageNarrationSubmission([assistantTextMessage(NARRATED_PAYLOAD)], validate);
    assert.ok(salvaged, "payload recovered");
    assert.ok(salvaged.blocks[0].text.includes("42 points"));
    assert.ok(salvaged.host_notes?.some(note => note.includes("submission recovered from a narrated submit_answer payload")), JSON.stringify(salvaged.host_notes));
});

function successfulSubmitTranscriptEntry(id, payload, resultText = "Answer submitted with 1 block(s).") {
    return [
        { role: "assistant", content: [{ type: "toolCall", id, name: "submit_answer", arguments: payload }] },
        { role: "toolResult", toolCallId: id, toolName: "submit_answer", content: [{ type: "text", text: resultText }], isError: false }
    ];
}

test("transcript recovery pairs successful submit results with their call payloads and skips meta-only resubmissions", () => {
    const { validate } = validatorReturning();
    const substantive = { blocks: [{ text: "SUBSTANTIVE synthetic verified answer carrying the actual fixture conclusion for the reader." }] };
    const meta = { blocks: [{ text: "The answer was already submitted successfully in the previous turn. The analysis covered: fixture conclusions and rotation context." }] };
    const messages = [
        ...successfulSubmitTranscriptEntry("submit-old", substantive),
        ...successfulSubmitTranscriptEntry("submit-meta", meta)
    ];
    const recovered = validateSuccessfulTranscriptSubmission(messages, validate);
    assert.ok(recovered);
    assert.match(recovered.blocks[0].text, /^SUBSTANTIVE/);
    assert.ok(recovered.host_notes?.some(note => note.includes("successful submit_answer call")), JSON.stringify(recovered.host_notes));
});

test("a successful transcript submission outranks a codemode draft during salvage selection", () => {
    const substantive = {
        blocks: [{
            text: "SUBSTANTIVE: Golden State held opponents to 42 points in the audited fixture window by switching the pick-and-roll."
        }]
    };
    const draftText = "DRAFT: this long codemode draft discusses a different synthetic rotation in enough detail to qualify as draft salvage, but it was never submitted through submit_answer and therefore cannot outrank the accepted submission.";
    const picked = salvageSubmissionSource(
        { draft: { blocks: [{ text: draftText }, { text: `${draftText} Second part.` }] } },
        successfulSubmitTranscriptEntry("submit-canonical", substantive),
        input => validateAnswerSubmission(input, () => undefined, [])
    );
    assert.ok(picked);
    assert.equal(picked.drafted, false);
    assert.match(picked.submission.blocks[0].text, /^SUBSTANTIVE/);
});

test("transcript recovery never treats rejected, errored, or mismatched submit results as successful", () => {
    const { validate } = validatorReturning();
    const payload = { blocks: [{ text: "SUBSTANTIVE synthetic verified answer carrying the actual fixture conclusion for the reader." }] };
    for (const messages of [
        successfulSubmitTranscriptEntry("submit-rejected", payload, "Not submitted — the honesty audit still finds unacknowledged gaps"),
        [{ role: "assistant", content: [{ type: "toolCall", id: "submit-open", name: "submit_answer", arguments: payload }] }],
        [
            { role: "assistant", content: [{ type: "toolCall", id: "submit-open", name: "submit_answer", arguments: payload }] },
            { role: "toolResult", toolCallId: "different-call", toolName: "submit_answer", content: [{ type: "text", text: "Answer submitted with 1 block(s)." }], isError: false }
        ],
        [
            { role: "assistant", content: [{ type: "toolCall", id: "submit-error", name: "submit_answer", arguments: payload }] },
            { role: "toolResult", toolCallId: "submit-error", toolName: "submit_answer", content: [{ type: "text", text: "Answer submitted with 1 block(s)." }], isError: true }
        ]
    ])
        assert.equal(validateSuccessfulTranscriptSubmission(messages, validate), undefined);
});

test("narration salvage tries the newest payload first", () => {
    const { calls, validate } = validatorReturning();
    const older = assistantTextMessage(`\`\`\`json\n{"blocks": [{"text": "OLDER synthetic answer text that is long enough to pass the fixture floor with room to spare."}]}\n\`\`\``);
    const newer = assistantTextMessage(`\`\`\`json\n{"blocks": [{"text": "NEWER synthetic answer text that is long enough to pass the fixture floor with room to spare."}]}\n\`\`\``);
    const salvaged = salvageNarrationSubmission([older, newer], validate);
    assert.ok(salvaged.blocks[0].text.startsWith("NEWER"), JSON.stringify(salvaged.blocks));
    assert.equal(calls.length >= 1, true);
});

test("a hallucinated payload rejected by validation never reaches the answer — anchors-dropped rescue is attempted exactly once", () => {
    const attempts = [];
    const validate = candidate => {
        attempts.push(JSON.stringify(candidate));
        return undefined;
    };
    const payload = `\`\`\`json\n{"blocks": [{"text": "fabricated claim with a fake anchor", "anchors": [{"ref": "ghost_ref", "rows": [0]}]}]}\n\`\`\``;
    const salvaged = salvageNarrationSubmission([assistantTextMessage(payload)], validate);
    assert.equal(attempts.length, 2, "raw payload then anchors-stripped payload, in that order");
    assert.ok(attempts[0].includes("ghost_ref"), "first attempt carries the hallucinated anchor");
    assert.ok(!attempts[1].includes("ghost_ref"), "second attempt has anchors dropped");
    if (salvaged)
        assert.ok(salvaged.host_notes?.some(note => note.includes("composed from the run's narration")), "any fallback composition is disclosed");
});

test("anchors-dropped rescue carries its own distinct disclosure", () => {
    const validate = candidate => {
        const obj = candidate;
        if (!Array.isArray(obj.blocks))
            return undefined;
        if (JSON.stringify(candidate).includes("anchors") && JSON.stringify(candidate).includes("ghost_ref"))
            return undefined;
        return { blocks: obj.blocks.map(block => ({ text: String(objectText(block)), anchors: [] })) };
    };
    function objectText(block) {
        return typeof block?.text === "string" ? block.text : "";
    }
    const payload = `\`\`\`json\n{"blocks": [{"text": "recovered despite the ghost anchor on this sufficiently long synthetic sentence", "anchors": [{"ref": "ghost_ref"}]}]}\n\`\`\``;
    const salvaged = salvageNarrationSubmission([assistantTextMessage(payload)], validate);
    assert.ok(salvaged, "stripped variant validates");
    assert.ok(salvaged.host_notes?.some(note => note.includes("anchors dropped")), JSON.stringify(salvaged.host_notes));
});

test("without a validator the composed fallback still discloses its provenance", () => {
    const text = "The synthetic fixture shows the home team winning comfortably with 42 points in the final frame, well ahead of every alternative line in this dataset window.";
    const salvaged = salvageNarrationSubmission([assistantTextMessage(text)]);
    assert.ok(salvaged);
    assert.ok(salvaged.host_notes?.some(note => note.includes("submission composed from the run's narration")), JSON.stringify(salvaged.host_notes));
});

test("salvageSubmissionSource prefers a store draft over narration and forwards the validator", () => {
    const draftText = "A drafted synthetic answer block with more than forty characters of deterministic prose for the fixture floor.";
    const snapshot = { draft: { blocks: [{ text: draftText }, { text: draftText }, { text: draftText }] } };
    const pick = salvageSubmissionSource(snapshot, [assistantTextMessage(NARRATED_PAYLOAD)], () => undefined);
    assert.ok(pick);
    assert.equal(pick.drafted, true, "draft salvage wins over narration");
    assert.ok(pick.submission.host_notes?.some(note => note.includes("codemode store draft")), "draft disclosure present");
    const noDraft = salvageSubmissionSource({}, [assistantTextMessage(NARRATED_PAYLOAD)], candidate => {
        const obj = candidate;
        return Array.isArray(obj?.blocks) ? { blocks: obj.blocks.map(block => ({ text: String(block.text), anchors: [] })) } : undefined;
    });
    assert.ok(noDraft);
    assert.equal(noDraft.drafted, false);
    assert.ok(noDraft.submission.host_notes?.some(note => note.includes("narrated submit_answer payload")), "the forwarded validator path carries the narration disclosure");
});

test("terminal outcome gate pins first-wins ordering for any terminal pair", () => {
    for (const pair of [["answer", "answer"], ["answer", "failure"], ["failure", "answer"], ["client_abort", "answer"]]) {
        const gate = createTerminalOutcomeGate(() => {});
        assert.equal(gate.accept({ type: pair[0] }), true);
        assert.equal(gate.accept({ type: pair[1] }), false, `second terminal ${pair[1]} after ${pair[0]} is suppressed`);
        assert.equal(gate.outcome, pair[0], "the first terminal outcome sticks");
    }
});

function assistantMessage(text = "", stopReason = "stop", errorMessage) {
    return {
        role: "assistant",
        content: text ? [{ type: "text", text }] : [],
        stopReason,
        ...(errorMessage ? { errorMessage } : {})
    };
}

function validContext(cwd, question) {
    return {
        q: question ?? "Rank the synthetic pool",
        history: [],
        model: { provider: "fixture", model: "fixture", apiKey: "synthetic" },
        sources: [],
        cwd,
        agentDir: join(cwd, "agent"),
        bridge: { python: "python", cwd, env: {} }
    };
}

function makeSqlBridge() {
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

function makeSessionFactory(behavior) {
    return async options => {
        const branch = [];
        const session = {
            get messages() { return this.agent.state.messages; },
            agent: { state: { messages: [] }, steer() {} },
            sessionManager: {
                appendMessage() {},
                appendCustomEntry(customType, data) { branch.push({ type: "custom", customType, data }); },
                getBranch() { return branch; }
            },
            subscribe() {},
            async prompt(text) {
                if (!session.driven) {
                    session.driven = true;
                    await behavior.prompt?.({ options, session, text });
                }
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
    const root = mkdtempSync(join(tmpdir(), "dime-salvage-parity-"));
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
        if (options.store) writeFileSync(join(root, "codemode-store.json"), JSON.stringify(options.store));
        const context = { ...validContext(root, options.question), history: options.history ?? [] };
        if (options.compile) context.compile = options.compile;
        for await (const event of execution.stream(context, options.signal))
            events.push(event);
        return events;
    }
    finally {
        clearTimeout(keepalive);
        rmSync(root, { recursive: true, force: true });
    }
}

const prior = "The previous rotation review focused on defending the pick-and-roll by switching wings late in the clock. The starters stayed on the floor throughout.";
const history = [{ role: "user", content: "Summarize the previous rotation." }, { role: "assistant", content: prior }];

async function recoverTurn(finish, options = {}) {
    const events = await runScenario({
        async prompt({ session, options }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence", { sql: "select 42" });
            session.messages.push({ role: "toolResult", toolName: "sql_exec", content: [{ type: "text", text: '{"pts":42}' }] });
            await finish(session, options.tools);
        }
    }, { question: "Summarize the rotation.", history, ...options });
    const terminal = events.filter(event => ["answer", "failure", "client_abort"].includes(event.type));
    assert.equal(terminal.length, 1);
    return terminal[0];
}

test("turn recovery keeps a short current answer instead of a longer answer from history", async () => {
    const current = "The current rotation could not be verified.";
    const result = await recoverTurn(session => session.messages.push(assistantMessage(current)));
    assert.equal(result.text, current);
});

test("turn recovery never fills a missing response with historical narration", async () => {
    const result = await recoverTurn(() => {});
    assert.equal(result.type, "failure");
});

test("turn recovery never fills an interrupted response with historical narration", async () => {
    const result = await recoverTurn(() => { throw new Error("stream failed"); });
    assert.equal(result.type, "failure");
});

test("cancellation blocks late notebook tools and implicit drafts during recovery", async t => {
    const root = mkdtempSync(join(tmpdir(), "dime-cancel-draft-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const owner = "anon:rotation";
    const objects = new ObjectStore(join(root, "objects.sqlite"));
    const controller = new AbortController();
    let blocked = false;
    const stopped = await recoverTurn(async (session, tools) => {
        session.messages.push(assistantMessage("The rotation notebook currently uses a small group of defensive specialists in the closing unit. They switch aggressively on ball screens."));
        controller.abort();
        const compile = tools.find(tool => tool.name === "compile_notebook");
        try {
            await compile.execute("late", { title: "Late", cells: [{ kind: "markdown", source: "Keep switching." }] });
        } catch (error) {
            blocked = error.name === "AbortError";
        }
    }, { signal: controller.signal, question: "Summarize the rotation in a notebook.",
        compile: { identity: { owner, thread: "rotation" }, objects, readRunArtifacts: () => null } });
    assert.equal(stopped.type, "client_abort");
    assert.deepEqual(objects.list(owner), []);
    assert.equal(blocked, true);
});

test("turn recovery preserves current narration across a host follow-up and provider failure", async () => {
    const current = "The current rotation now keeps the second unit on the floor through the break, with a quicker switch on the perimeter to protect the middle.";
    const result = await recoverTurn(session => session.messages.push(
        assistantMessage(current), { role: "user", content: "Submit the current answer." }, assistantMessage("", "error", "stream failed")
    ), { history: [...history, { role: "assistant", content: NARRATED_PAYLOAD }] });
    assert.equal(result.path, "narration_salvage");
    assert.equal(result.text, current);
});

test("turn recovery considers only drafts written in the current run, including reused store keys", async () => {
    const store = { blocks: [{ text: prior.repeat(2) }] };
    const result = await recoverTurn(() => { throw new Error("stream failed"); }, { store });
    assert.equal(result.type, "failure");
    const current = "The current rotation uses the wings to slow the ball handler while the center protects the rim. The second unit stays on the floor through the break, preserving a specialist for the final defensive assignment.";
    const rescued = await recoverTurn(session => {
        session.sessionManager.appendCustomEntry("codemode-store", { set: { blocks: [{ text: current }] }, delete: [] });
        throw new Error("stream failed after saving a draft");
    }, { store });
    assert.equal(rescued.path, "draft_salvage");
    assert.equal(rescued.text, current);
});

test("error path validates and adopts a clean narrated payload with disclosure", async () => {
    const events = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence-1", { sql: "select 42" });
            session.messages.push({
                role: "toolResult",
                content: [{ type: "text", text: '{"rows":[{"pts":42}]}' }]
            });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: `\`\`\`json\n{"blocks": [{"text": "The synthetic fixture answer ranks the pool leader at 42 points across the audited window with a comfortable margin.", "anchors": []}]}\n\`\`\`` }],
                stopReason: "error",
                errorMessage: "provider exploded"
            });
        }
    });
    const answer = events.find(event => event.type === "answer");
    assert.ok(answer, "a validated narrated payload rescues the error path");
    assert.equal(answer.path, "narration_salvage");
    assert.ok(answer.submission?.host_notes?.some(note => note.includes("narrated submit_answer payload")), JSON.stringify(answer.submission?.host_notes));
});

test("error path never adopts a schema-invalid hallucinated payload as-is; any rescue is disclosed", async () => {
    const events = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence-1", { sql: "select 42" });
            session.messages.push({
                role: "toolResult",
                content: [{ type: "text", text: '{"rows":[{"pts":42}]}' }]
            });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: `\`\`\`json\n{"blocks": [{"text": "", "anchors": []}], "artifacts": [{"kind": "table", "title": "fabricated", "columns": [{"key": "x"}], "rows": [{"x": 999}]}]}\n\`\`\`` }],
                stopReason: "error",
                errorMessage: "provider exploded"
            });
        }
    });
    const answer = events.find(event => event.type === "answer");
    if (answer) {
        assert.ok(!JSON.stringify(answer.submission?.artifacts ?? []).includes("fabricated"), "the hallucinated artifact never survives");
        assert.ok(
            answer.submission?.host_notes?.some(note => note.includes("narration")) || answer.submission?.omitted?.length > 0,
            "any rescued content carries a disclosure", 
        );
    }
});

test("second submission replaces the first and exactly one answer event carries the final text", async () => {
    const events = await runScenario({
        async prompt({ options, session }) {
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            await submit.execute("submit-first", { blocks: [{ text: "FIRST synthetic verified answer ranks the pool leader with no warehouse figures at all." }] });
            await submit.execute("submit-second", { blocks: [{ text: "SECOND synthetic verified answer ranks the pool leader with no warehouse figures at all." }] });
            session.messages.push(assistantMessage());
        }
    });
    const answers = events.filter(event => event.type === "answer");
    assert.equal(answers.length, 1, "exactly one answer event regardless of resubmission count");
    assert.ok(answers[0].text.includes("SECOND"), `the resubmission wins: ${answers[0].text}`);
    assert.ok(!answers[0].text.includes("FIRST"), "the superseded submission never emits");
});

test("d345 reproduction: terminal output keeps the successful substantive submission over later meta-submission narration", async () => {
    const meta = "The answer was already submitted successfully in the previous turn. The analysis covered: pick-and-roll coverages, rotation-player switching anchors, and the remaining defensive gaps.";
    const events = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence-1", { sql: "select team, pts from fixture" });
            const submit = options.tools.find(tool => tool.name === "submit_answer");
            await submit.execute("submit-canonical", {
                blocks: [{
                    text: "Golden State held opponents to 42 points in the audited fixture window by switching the pick-and-roll with its rotation wings.",
                    anchors: [{ ref: "sql_evidence-1", row: 0, columns: ["pts"] }]
                }],
                artifacts: [{
                    kind: "table",
                    title: "Canonical switching board",
                    columns: [{ key: "team", label: "Team" }, { key: "scheme", label: "Scheme" }, { key: "pts", label: "Points", numeric: true }],
                    rows: [["GSW", "switch", 42]]
                }]
            });
            await submit.execute("submit-meta-narration", { blocks: [{ text: meta }] });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: meta }],
                stopReason: "stop"
            });
        }
    }, { question: "How did GSW defend the pick-and-roll in the audited fixture window?" });
    const answers = events.filter(event => event.type === "answer");
    assert.equal(answers.length, 1, JSON.stringify(events));
    assert.match(answers[0].text, /42 points/);
    assert.doesNotMatch(answers[0].text, /already submitted|analysis covered/i);
    assert.equal(answers[0].submission?.artifacts?.[0]?.title, "Canonical switching board");
});

test("d345 transcript salvage: a prior successful submit_call beats later meta-narration even when live acceptance state is absent", async () => {
    const meta = "The answer was already submitted successfully in the previous turn. The analysis covered: pick-and-roll coverages, rotation-player switching anchors, and the remaining defensive gaps.";
    const payload = {
        blocks: [{
            text: "Golden State held opponents to 42 points in the audited fixture window by switching the pick-and-roll with its rotation wings.",
            anchors: [{ ref: "sql_evidence-1", row: 0, columns: ["pts"] }]
        }],
        artifacts: [{
            kind: "table",
            title: "Canonical switching board",
            columns: [{ key: "team", label: "Team" }, { key: "scheme", label: "Scheme" }, { key: "pts", label: "Points", numeric: true }],
            rows: [["GSW", "switch", 42]]
        }]
    };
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
                content: [{ type: "toolCall", id: "submit-success-1", name: "submit_answer", arguments: payload }],
                stopReason: "toolUse"
            });
            session.messages.push({
                role: "toolResult",
                toolCallId: "submit-success-1",
                toolName: "submit_answer",
                content: [{ type: "text", text: "Answer submitted with 1 block(s)." }],
                isError: false
            });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: meta }],
                stopReason: "error",
                errorMessage: "provider stream died after the submission"
            });
        }
    }, { question: "How did GSW defend the pick-and-roll in the audited fixture window?" });
    const answer = events.find(event => event.type === "answer");
    assert.ok(answer, JSON.stringify(events));
    assert.equal(answer.path, "narration_salvage");
    assert.match(answer.text, /42 points/);
    assert.doesNotMatch(answer.text, /already submitted|analysis covered/i);
    assert.equal(answer.submission?.artifacts?.[0]?.title, "Canonical switching board");
    assert.ok(answer.submission?.host_notes?.some(note => note.includes("successful submit_answer call")), JSON.stringify(answer.submission?.host_notes));
});

test("normal end-of-turn path validates narrated payloads identically to the error path", async () => {
    const events = await runScenario({
        async prompt({ options, session }) {
            const sql = options.tools.find(tool => tool.name === "sql_exec");
            await sql.execute("evidence-1", { sql: "select 42" });
            session.messages.push({
                role: "toolResult",
                content: [{ type: "text", text: '{"rows":[{"pts":42}]}' }]
            });
            session.messages.push({
                role: "assistant",
                content: [{ type: "text", text: `\`\`\`json\n{"blocks": [{"text": "The synthetic fixture answer ranks the pool leader at 42 points across the audited window with a comfortable margin.", "anchors": []}]}\n\`\`\`` }],
                stopReason: "stop"
            });
        }
    });
    const answer = events.find(event => event.type === "answer");
    assert.ok(answer, "normal path salvages the validated narration");
    assert.equal(answer.path, "narration_salvage");
    assert.ok(answer.submission?.host_notes?.some(note => note.includes("narrated submit_answer payload")), "same disclosure in both paths");
});

test("validateAnswerSubmission rejects ghost-anchor input, which is what the salvage validator enforces", () => {
    const real = { ref: "real_ref", callId: "c", tool: "sql_exec", response: { content: [], structuredContent: { rows: [] }, isError: false } };
    const lookup = ref => ref === "real_ref" ? real : undefined;
    assert.throws(() => validateAnswerSubmission(
        { blocks: [{ text: "anchored claim text that is long enough to matter for the fixture", anchors: [{ ref: "ghost_ref", row: 0, columns: ["pts"] }] }] },
        lookup,
        ["real_ref"],
    ), /ghost_ref|unknown|missing|not found/i, "hallucinated anchors throw in validation");
    const clean = validateAnswerSubmission(
        { blocks: [{ text: "anchored claim text that is long enough to matter for the fixture", anchors: [] }] },
        lookup,
        ["real_ref"],
    );
    assert.equal(clean.blocks.length, 1);
});

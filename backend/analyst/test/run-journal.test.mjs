import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";
import { RunJournal } from "../dist/run-journal.js";

const RUN = "run-" + "a".repeat(32);

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "dime-run-journal-"));
    const journal = new RunJournal(join(root, "journal"));
    const env = {
        ...process.env,
        DIME_CONVERSATION_STORE: join(root, "chat.sqlite"),
        DIME_PROJECT_STORE: join(root, "projects.sqlite"),
        DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"),
        DIME_OBJECT_STORE: join(root, "objects.sqlite"),
        DIME_PI_SOURCES_DIR: join(root, "sources"),
        DIME_PI_PRIVATE_DIR: join(root, "private"),
        DIME_RUN_JOURNAL_DIR: join(root, "journal"),
    };
    return { root, journal, env };
}

function sourceRecord() {
    return {
        ref: "sql_1",
        callId: "call-1",
        tool: "sql_exec",
        args: { sql: "select 1" },
        response: {
            content: [{ type: "text", text: JSON.stringify({ ok: true, rows: [{ pts: 1 }] }) }],
            structuredContent: {
                ref: "sql_1",
                tool: "sql_exec",
                result: { ok: true, rows: [{ pts: 1 }], row_count: 1 },
                evidence: { ref: "sql_1", tool: "sql_exec", ok: true, row_count: 1 },
                cache_hit: true,
                isError: false,
            },
        },
    };
}

function execution() {
    return {
        async *stream() {
            yield { type: "trace", trace: "model_message_start", context: { messages: 2, transcript_chars: 80 } };
            yield { type: "token", text: "stream" };
            yield { type: "trace", trace: "tool_execution_update", name: "sql_exec", output: { partial: true }, span_id: "span-update" };
            yield { type: "trace", trace: "tool_execution_start", name: "submit_answer", input: { blocks: [{ text: "draft", anchors: [] }], owner_token: "trace-secret" }, span_id: "span-submit" };
            yield { type: "tool_call", name: "sql_exec", args: { sql: "select 1" } };
            yield { type: "source", record: sourceRecord() };
            yield { type: "tool_result", name: "sql_exec", status: "ok", rows: 1 };
            yield { type: "trace", trace: "tool_execution_end", name: "submit_answer", output: { ok: true, owner_token: "trace-secret" }, status: "ok", latency_ms: 7, span_id: "span-submit" };
            yield { type: "trace", trace: "model_message_end", latency_ms: 11, context: { messages: 3, transcript_chars: 100, input_chars: 80, output_chars: 20 } };
            yield { type: "tool_call", name: "provider_retry" };
            yield { type: "tool_result", name: "provider_retry", status: "fail", error: "lane saturated" };
            yield { type: "answer", text: "Answer 42", submission: { blocks: [{ text: "Answer 42", anchors: [] }], artifacts: [], omitted: [], followups: [] } };
            yield { type: "closed" };
        },
    };
}

function analystWith(fixtureValue) {
    return createAnalyst({
        env: fixtureValue.env,
        journal: fixtureValue.journal,
        resolveModel: () => ({ provider: "fixture", model: "fixture", apiKey: "model-secret", baseUrl: "http://fixture", contextWindow: 1000, maxTokens: 100 }),
        execution: execution(),
        saveChat: async () => {},
        saveRun: async () => {},
    });
}

test("run journal persists ordered transition rows with hashes, state, refs and redacted submission drafts", async () => {
    const fixtureValue = fixture();
    try {
        const analyst = analystWith(fixtureValue);
        const productEvents = [];
        for await (const event of analyst.stream({ q: "fixture question" }, undefined, RUN))
            productEvents.push(event);
        assert.equal(productEvents.some(event => event.type === "trace"), false);
        const trace = await fixtureValue.journal.trace(RUN);
        assert.ok(trace);
        assert.equal(trace.events[0].event, "run_start");
        assert.equal(trace.events.at(-1).event, "run_end");
        assert.deepEqual(trace.events.map(row => row.seq), trace.events.map((_, index) => index + 1));
        assert.ok(trace.events.every(row => /^[a-f0-9]{64}$/.test(row.input_sha256)));
        assert.ok(trace.events.every(row => Number.isFinite(row.latency_ms) && row.latency_ms >= 0));
        assert.equal(trace.events[0].context.question_chars, "fixture question".length);
        const submitStart = trace.events.find(row => row.event === "tool_execution_start" && row.name === "submit_answer");
        assert.ok(submitStart);
        assert.equal(submitStart.transition, "tool");
        assert.equal(submitStart.state, "submitting");
        assert.equal(submitStart.span_id, "span-submit");
        assert.equal(submitStart.submission_draft.owner_token, "[redacted]");
        const source = trace.events.find(row => row.event === "source");
        assert.ok(source.source_refs.includes("sql_1"));
        assert.equal(source.payload.evidence.row_count, 1);
        assert.equal(source.context.cache_hits, 1);
        const modelEnd = trace.events.find(row => row.event === "model_message_end");
        assert.equal(modelEnd.transition, "model");
        assert.equal(modelEnd.latency_ms, 11);
        assert.equal(modelEnd.context.input_chars, 80);
        const answer = trace.events.find(row => row.event === "answer");
        assert.equal(answer.state, "completed");
        assert.equal(answer.submission_draft.blocks[0].text, "Answer 42");
        assert.equal(trace.events.at(-1).state, "completed");
        assert.equal(trace.events.at(-1).context.provider_retries, 1);
        assert.equal(trace.events.at(-1).context.provider_retry_failures, 1);
        assert.ok(trace.events.at(-1).context.guard_decisions >= 2);
        assert.equal(trace.events.some(row => row.event === "token" || row.event === "tool_execution_update"), false);
        assert.ok(trace.events.at(-1).source_refs.includes("sql_1"));
        const raw = readFileSync(fixtureValue.journal.path(RUN), "utf8");
        assert.equal(raw.includes("trace-secret"), false);
        assert.equal(raw.includes("model-secret"), false);
    }
    finally {
        rmSync(fixtureValue.root, { recursive: true, force: true });
    }
});

test("trace endpoint returns durable rows with since_seq paging and malformed tail tolerance", async () => {
    const fixtureValue = fixture();
    const analyst = analystWith(fixtureValue);
    for await (const _event of analyst.stream({ q: "fixture question" }, undefined, RUN)) {
    }
    appendFileSync(fixtureValue.journal.path(RUN), "{not-json\n");
    const server = createProductServer({ env: fixtureValue.env, data: { close: async () => {}, call: async () => ({ ok: true }) }, analyst, manifest: {} });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const response = await fetch(`${base}/api/v2/runs/${RUN}/trace`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.run_id, RUN);
        assert.equal(body.malformed_lines, 1);
        assert.ok(body.event_count >= 8);
        const second = body.events[1];
        const paged = await (await fetch(`${base}/api/v2/runs/${RUN}/trace?since_seq=${second.seq}&limit=2`)).json();
        assert.equal(paged.events[0].seq, second.seq + 1);
        assert.equal(paged.events.length, 2);
        const malformed = await fetch(`${base}/api/v2/runs/x/trace`);
        assert.equal(malformed.status, 422);
    }
    finally {
        server.close();
        rmSync(fixtureValue.root, { recursive: true, force: true });
    }
});

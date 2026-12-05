import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantMessageEventStream, isRetryableAssistantError } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createAnalystSession, normalizeGenerationStreamError, withGenerationStreamResiliency } from "../dist/runtime.js";

const usage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });

function assistant(model, content, stopReason) {
    return {
        role: "assistant",
        api: model.api,
        provider: model.provider,
        model: model.id,
        content,
        usage: usage(),
        stopReason,
        timestamp: Date.now(),
    };
}

test("a provider stream that closes without a terminal event becomes a retryable generation error", async () => {
    const model = { api: "openai-completions", provider: "fixture", id: "fixture" };
    const upstream = createAssistantMessageEventStream();
    const partial = assistant(model, [{ type: "text", text: "truncated partial" }], "pending");
    queueMicrotask(() => {
        upstream.push({ type: "start", partial });
        upstream.push({ type: "text_delta", contentIndex: 0, delta: "truncated partial", partial });
        upstream.end();
    });
    const wrapped = withGenerationStreamResiliency(() => upstream, 1000);
    const stream = wrapped(model, {}, {});
    const events = [];
    for await (const event of stream)
        events.push(event);
    const terminal = events.at(-1);
    assert.equal(terminal.type, "error");
    assert.equal(terminal.error.stopReason, "error");
    assert.match(terminal.error.errorMessage, /stream ended before a terminal response event/);
    assert.equal(terminal.error.content[0].text, "truncated partial");
    assert.equal(isRetryableAssistantError(terminal.error), true);
    assert.equal(await stream.result(), terminal.error);
});

test("a stalled provider stream is bounded by the generation idle watchdog", async () => {
    const model = { api: "openai-completions", provider: "fixture", id: "fixture" };
    const upstream = createAssistantMessageEventStream();
    let observedSignal;
    const wrapped = withGenerationStreamResiliency((_model, _context, options) => {
        observedSignal = options.signal;
        return upstream;
    }, 10);
    const stream = wrapped(model, {}, {});
    const events = [];
    for await (const event of stream)
        events.push(event);
    assert.equal(events.at(-1).type, "error");
    assert.match(events.at(-1).error.errorMessage, /idle timeout/);
    assert.equal(isRetryableAssistantError(events.at(-1).error), true);
    assert.equal(observedSignal.aborted, true);
});

test("deterministic stream construction failures keep their non-retryable classification", async () => {
    const model = { api: "openai-completions", provider: "fixture", id: "fixture" };
    const wrapped = withGenerationStreamResiliency(() => {
        throw new Error("schema validation failed");
    }, 10);
    const events = [];
    for await (const event of wrapped(model, {}, {}))
        events.push(event);
    assert.equal(events.at(-1).type, "error");
    assert.match(events.at(-1).error.errorMessage, /schema validation failed/);
    assert.equal(isRetryableAssistantError(events.at(-1).error), false);
});

test("caller abort terminates the downstream generation immediately and is never retryable", async () => {
    const model = { api: "openai-completions", provider: "fixture", id: "fixture" };
    const upstream = createAssistantMessageEventStream();
    const wrapped = withGenerationStreamResiliency(() => upstream, 10_000);
    const caller = new AbortController();
    const stream = wrapped(model, {}, { signal: caller.signal });
    const eventsPromise = (async () => {
        const events = [];
        for await (const event of stream)
            events.push(event);
        return events;
    })();
    caller.abort();
    const started = Date.now();
    const events = await eventsPromise;
    assert.ok(Date.now() - started < 1000);
    assert.equal(events.at(-1).type, "error");
    assert.equal(events.at(-1).reason, "aborted");
    assert.equal(events.at(-1).error.stopReason, "aborted");
    assert.equal(isRetryableAssistantError(events.at(-1).error), false);
});

test("provider stream damage errors are normalized into the retryable transport class", () => {
    const model = { api: "openai-completions", provider: "fixture", id: "fixture" };
    const original = assistant(model, [], "error");
    original.errorMessage = "uvarc stream stall: no bytes for 75000ms";
    assert.equal(isRetryableAssistantError(original), false);
    const normalized = normalizeGenerationStreamError(original);
    assert.equal(isRetryableAssistantError(normalized), true);
    const deterministic = assistant(model, [], "error");
    deterministic.errorMessage = "response incomplete because the content filter rejected the request";
    assert.equal(isRetryableAssistantError(normalizeGenerationStreamError(deterministic)), false);
});

function tool(name, execute) {
    return {
        name,
        label: name,
        description: name,
        parameters: { type: "object", properties: {}, additionalProperties: false },
        execute,
    };
}

function textResult(value) {
    return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function completedStream(message) {
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
        stream.push({ type: "done", reason: message.stopReason, message });
        stream.end();
    });
    return stream;
}

function truncatedToolStream(model, toolCall) {
    const stream = createAssistantMessageEventStream();
    const partial = assistant(model, [toolCall], "pending");
    queueMicrotask(() => {
        stream.push({ type: "start", partial: assistant(model, [], "pending") });
        stream.push({ type: "toolcall_start", contentIndex: 0, partial });
        stream.push({ type: "toolcall_end", contentIndex: 0, toolCall, partial });
        stream.end();
    });
    return stream;
}

async function runGenerationFixture({ maxRetries, tools, streamForCall }) {
    const root = mkdtempSync(join(tmpdir(), "dime-generation-retry-"));
    const cwd = join(root, "cwd");
    const agentDir = join(root, "agent");
    mkdirSync(cwd, { recursive: true });
    mkdirSync(agentDir, { recursive: true });
    const requests = [];
    const priorIdleTimeout = process.env.DIME_STREAM_IDLE_TIMEOUT_MS;
    let session;
    try {
        const runtime = await ModelRuntime.create({
            authPath: join(agentDir, "auth.json"),
            modelsPath: null,
            allowModelNetwork: false,
            refreshOnCreate: false,
        });
        runtime.registerProvider("fixture", {
            api: "openai-completions",
            apiKey: "fixture-only",
            baseUrl: "http://invalid.test",
            models: [{
                id: "fixture",
                name: "Fixture",
                input: ["text"],
                reasoning: false,
                contextWindow: 100000,
                maxTokens: 4000,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            }],
            streamSimple(model, context) {
                requests.push(structuredClone(context));
                return streamForCall(requests.length, model);
            },
        });
        process.env.DIME_STREAM_IDLE_TIMEOUT_MS = "250";
        session = await createAnalystSession({
            cwd,
            agentDir,
            model: runtime.getModel("fixture", "fixture"),
            modelRuntime: runtime,
            tools,
            settings: {
                retry: { enabled: true, maxRetries, baseDelayMs: 1, maxAgentDelayMs: 2 },
                compaction: { enabled: false },
            },
        });
        await session.prompt("Run the generation retry fixture");
        return { requests };
    }
    finally {
        session?.dispose();
        if (priorIdleTimeout === undefined)
            delete process.env.DIME_STREAM_IDLE_TIMEOUT_MS;
        else
            process.env.DIME_STREAM_IDLE_TIMEOUT_MS = priorIdleTimeout;
        rmSync(root, { recursive: true, force: true });
    }
}

test("a silently truncated generation retries with accumulated context and never double-executes tools", async () => {
    const executions = { safe: 0, dangerous: 0 };
    const { requests } = await runGenerationFixture({
        maxRetries: 2,
        tools: [
            tool("safe_step", async () => {
                executions.safe += 1;
                return textResult({ marker: "safe-result" });
            }),
            tool("dangerous_step", async () => {
                executions.dangerous += 1;
                return textResult({ marker: "dangerous-side-effect-result" });
            }),
        ],
        streamForCall(call, model) {
            if (call === 2)
                return truncatedToolStream(model, { type: "toolCall", id: "dangerous-call", name: "codemode", arguments: { code: "return await tools.dangerous_step({});" } });
            const content = call === 1
                ? [{ type: "toolCall", id: "safe-call", name: "codemode", arguments: { code: "return await tools.safe_step({});" } }]
                : call === 3
                    ? [{ type: "toolCall", id: "dangerous-retry-call", name: "codemode", arguments: { code: "return await tools.dangerous_step({});" } }]
                    : [{ type: "text", text: "fixture finished" }];
            const stopReason = call === 4 ? "stop" : "toolUse";
            return completedStream(assistant(model, content, stopReason));
        },
    });
    assert.equal(requests.length, 4);
    assert.deepEqual(executions, { safe: 1, dangerous: 1 });
    const retryContext = JSON.stringify(requests[2]);
    assert.ok(retryContext.includes("safe-result"), "the retried generation must carry earlier tool evidence forward");
    assert.ok(!retryContext.includes("dangerous-call"), "the truncated attempt itself must be omitted from the retried generation context");
    assert.ok(!retryContext.includes("dangerous-side-effect-result"), "the truncated attempt must not produce a tool result before retrying");
    const finalContext = JSON.stringify(requests[3]);
    assert.equal(finalContext.split("dangerous-side-effect-result").length - 1, 1);
});

test("generation retries are bounded and an unrecovered truncation never executes its partial tool call", async () => {
    const executions = { safe: 0, dangerous: 0 };
    const { requests } = await runGenerationFixture({
        maxRetries: 1,
        tools: [
            tool("safe_step", async () => {
                executions.safe += 1;
                return textResult({ marker: "safe-result" });
            }),
            tool("dangerous_step", async () => {
                executions.dangerous += 1;
                return textResult({ marker: "dangerous-side-effect-result" });
            }),
        ],
        streamForCall(call, model) {
            if (call === 1)
                return completedStream(assistant(model, [{ type: "toolCall", id: "safe-call", name: "codemode", arguments: { code: "return await tools.safe_step({});" } }], "toolUse"));
            return truncatedToolStream(model, { type: "toolCall", id: `dangerous-call-${call}`, name: "codemode", arguments: { code: "return await tools.dangerous_step({});" } });
        },
    });
    assert.equal(requests.length, 3);
    assert.deepEqual(executions, { safe: 1, dangerous: 0 });
});

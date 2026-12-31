import { readFileSync } from "node:fs";
import { Type } from "typebox";
import { defineTool, ModelRuntime, type Skill } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { Value } from "typebox/value";
import { sourceResult, sourceOutputSchema, type SourceRecord } from "./python-tools.js";
import { laneGateFromEnv } from "./lane-gate.js";

export const modelConfigSchema = Type.Object({
    provider: Type.String({ minLength: 1 }), model: Type.String({ minLength: 1 }),
    baseUrl: Type.String({ minLength: 1 }), apiKey: Type.String(),
    contextWindow: Type.Integer({ minimum: 1 }), maxTokens: Type.Integer({ minimum: 1 }),
    headers: Type.Optional(Type.Record(Type.String(), Type.String())),
    reasoning: Type.Optional(Type.Boolean()),
    compat: Type.Optional(Type.Object({
        requiresReasoningContentOnAssistantMessages: Type.Optional(Type.Boolean()),
        thinkingFormat: Type.Optional(Type.Union([
            Type.Literal("openai"), Type.Literal("openrouter"), Type.Literal("deepseek"),
            Type.Literal("together"), Type.Literal("baseten"), Type.Literal("zai"),
            Type.Literal("qwen"), Type.Literal("chat-template"), Type.Literal("qwen-chat-template"),
            Type.Literal("string-thinking"), Type.Literal("ant-ling"),
        ])),
        supportsReasoningEffort: Type.Optional(Type.Boolean()),
    })),
});

const UVARC_MAX_IN_FLIGHT = 4;
const UVARC_RETRY_ATTEMPTS = 6;
function uvarcRetryWindowMs() {
    const n = Number(process.env.UVARC_RETRY_WINDOW_MS ?? 120000);
    return Number.isFinite(n) && n >= 1000 ? n : 120000;
}
const uvarcLimiter = (() => {
    let inFlight = 0;
    const queue: Array<() => void> = [];
    return {
        async acquire() {
            if (inFlight >= UVARC_MAX_IN_FLIGHT)
                await new Promise<void>(resolve => queue.push(resolve));
            inFlight += 1;
        },
        release() {
            inFlight -= 1;
            queue.shift()?.();
        },
    };
})();
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const UVARC_STALL_MS = (() => {
    const n = Number(process.env.UVARC_STALL_MS ?? 20000);
    return Number.isFinite(n) && n >= 5000 ? n : 20000;
})();

export function uvarcStallCbThreshold() {
    const n = Number(process.env.UVARC_STALL_CB_THRESHOLD ?? 3);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 3;
}
export function uvarcStallCbCooldownMs() {
    const n = Number(process.env.UVARC_STALL_CB_COOLDOWN_MS ?? 120000);
    return Number.isFinite(n) && n >= 1000 ? n : 120000;
}
const uvarcLaneCircuit = {
    consecutiveStalls: 0,
    openUntil: 0,
};
export function uvarcLaneCircuitState() {
    return { ...uvarcLaneCircuit };
}
export function recordUvarcStall(now: number) {
    uvarcLaneCircuit.consecutiveStalls += 1;
    if (uvarcLaneCircuit.consecutiveStalls >= uvarcStallCbThreshold())
        uvarcLaneCircuit.openUntil = now + uvarcStallCbCooldownMs();
}
export function recordUvarcSuccess() {
    uvarcLaneCircuit.consecutiveStalls = 0;
    uvarcLaneCircuit.openUntil = 0;
}
export function uvarcCircuitOpen(now: number): boolean {
    return uvarcLaneCircuit.openUntil > now;
}

class StreamStall extends Error {}

function readWithStallTimeout(read: () => Promise<ReadableStreamReadResult<Uint8Array>>, ms: number, lane = "uvarc"): Promise<ReadableStreamReadResult<Uint8Array>> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new StreamStall(`${lane} stream stall timeout: no bytes for ${ms}ms`)), ms);
        read().then(
            result => { clearTimeout(timer); resolve(result); },
            error => { clearTimeout(timer); reject(error); }
        );
    });
}

async function openWatchedStream(res: Response, stallMs: number, lane = "uvarc", onSettled?: (reason: "complete" | "error" | "cancel") => void, onChunk?: (chunk: Uint8Array) => void): Promise<Response> {
    const reader = res.body!.getReader();
    let first: ReadableStreamReadResult<Uint8Array>;
    try {
        first = await readWithStallTimeout(() => reader.read(), stallMs, lane);
    }
    catch (error) {
        reader.cancel().catch(() => {});
        throw error;
    }
    let settled = false;
    const settle = (reason: "complete" | "error" | "cancel") => {
        if (settled)
            return;
        settled = true;
        onSettled?.(reason);
    };
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            if (first.done) {
                controller.close();
                settle("complete");
                return;
            }
            if (first.value && first.value.byteLength > 0) {
                onChunk?.(first.value);
                controller.enqueue(first.value);
            }
        },
        async pull(controller) {
            if (first.done)
                return;
            try {
                for (;;) {
                    const result = await readWithStallTimeout(() => reader.read(), stallMs, lane);
                    if (settled)
                        return;
                    if (result.done) {
                        controller.close();
                        settle("complete");
                        return;
                    }
                    if (result.value && result.value.byteLength > 0) {
                        onChunk?.(result.value);
                        controller.enqueue(result.value);
                        return;
                    }
                }
            }
            catch (error) {
                if (settled)
                    return;
                if (error instanceof StreamStall) {
                    console.error(`[${lane}-stall-watchdog] no bytes for ${stallMs}ms`);
                    if (lane === "uvarc")
                        recordUvarcStall(Date.now());
                }
                settle("error");
                reader.cancel().catch(() => {});
                controller.error(error instanceof Error ? error : new Error(String(error)));
            }
        },
        cancel(reason) {
            settle("cancel");
            reader.cancel(reason).catch(() => {});
        }
    });
    return new Response(stream, { status: res.status, statusText: res.statusText, headers: res.headers });
}

const UVARC_ELIDE_KEEP_RECENT = Math.max(2, Number(process.env.UVARC_ELIDE_KEEP_RECENT ?? 8) || 8);
const UVARC_ELIDE_MIN_BYTES = Math.max(200, Number(process.env.UVARC_ELIDE_MIN_BYTES ?? 500) || 500);

export function elideOldToolResults(messages: unknown[]): { messages: unknown[]; dirty: boolean } {
    const toolIdx: number[] = [];
    messages.forEach((message, i) => {
        if (message && typeof message === "object" && (message as Record<string, unknown>).role === "tool")
            toolIdx.push(i);
    });
    if (toolIdx.length <= UVARC_ELIDE_KEEP_RECENT)
        return { messages, dirty: false };
    const elide = new Set(toolIdx.slice(0, toolIdx.length - UVARC_ELIDE_KEEP_RECENT));
    let dirty = false;
    const out = messages.map((message, i) => {
        if (!elide.has(i) || !message || typeof message !== "object")
            return message;
        const record = { ...(message as Record<string, unknown>) };
        const content = record.content;
        const text = typeof content === "string" ? content : JSON.stringify(content ?? "");
        if (text.length < UVARC_ELIDE_MIN_BYTES)
            return message;
        const name = typeof record.name === "string" ? record.name : "tool";
        if (name === "load_skill")
            return message;
        record.content = `${text.slice(0, 240)}\n[elided ${text.length - 240} chars of this ${name} result — re-query or use store/load refs if the full rows are needed again]`;
        dirty = true;
        return record;
    });
    return { messages: out, dirty };
}

function sanitizeUvarcMessages(init: RequestInit | undefined): RequestInit | undefined {
    if (!init || typeof init.body !== "string")
        return init;
    let parsed: { messages?: unknown };
    try {
        parsed = JSON.parse(init.body);
    } catch {
        return init;
    }
    if (!Array.isArray(parsed.messages))
        return init;
    let dirty = false;
    let messages: unknown[] = parsed.messages.map((message: unknown) => {
        if (!message || typeof message !== "object")
            return message;
        const record = { ...(message as Record<string, unknown>) };
        if (record.content === null || record.content === undefined) {
            record.content = "";
            dirty = true;
        } else if (Array.isArray(record.content) && record.content.some(item => item === null || item === undefined)) {
            record.content = record.content.filter(item => item !== null && item !== undefined);
            dirty = true;
        }
        return record;
    });
    const elided = elideOldToolResults(messages);
    if (elided.dirty) {
        messages = elided.messages;
        dirty = true;
    }
    const outbound = { ...(parsed as Record<string, unknown>), messages, reasoning_effort: "low" };
    if (!dirty && JSON.stringify(outbound) === init.body)
        return init;
    return { ...init, body: JSON.stringify(outbound) };
}

export function uvarcGuardedFetch(baseUrl: string, realFetch: typeof globalThis.fetch): typeof globalThis.fetch {
    return async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!url.startsWith(baseUrl))
            return realFetch(input, init);
        init = sanitizeUvarcMessages(init);
        if (uvarcCircuitOpen(Date.now())) {
            console.error(`[uvarc-stall-watchdog] lane circuit open — failing fast instead of burning generation budget (consecutive stalls: ${uvarcLaneCircuitState().consecutiveStalls})`);
            return new Response(JSON.stringify({ error: { message: `uvarc relay lane circuit open: ${uvarcLaneCircuitState().consecutiveStalls} consecutive stream stalls — failing fast until cooldown expires` } }),
                { status: 503, statusText: "Service Unavailable", headers: { "content-type": "application/json" } });
        }
        await uvarcLimiter.acquire();
        let released = false;
        const releaseLimiter = () => {
            if (!released) {
                released = true;
                uvarcLimiter.release();
            }
        };
        try {
            const retryWindowMs = uvarcRetryWindowMs();
            const retryDeadline = Date.now() + retryWindowMs;
            const infraExhausted = (detail: string) => new Response(JSON.stringify({ error: { message: `uvarc relay saturated lane: infra retries exhausted over ${Math.round(retryWindowMs / 1000)}s, 429 rate_limit window (uvarc relay: ${detail.slice(0, 300)})` } }),
                { status: 429, statusText: "Too Many Requests", headers: { "content-type": "application/json" } });
            const releaseWith = (response: Response) => {
                releaseLimiter();
                return response;
            };
            for (let attempt = 0; ; attempt++) {
                const res = await realFetch(input, init);
                if (res.status === 400) {
                    const body = await res.clone().text().catch(() => "");
                    if (/input tokens|context length|context window/i.test(body) && !body.includes("'messages'"))
                        return releaseWith(new Response(JSON.stringify({ error: { message: `prompt is too long: input exceeds the context window of this model (uvarc relay: ${body.slice(0, 300)})` } }),
                            { status: res.status, statusText: res.statusText, headers: { "content-type": "application/json" } }));
                    if (body.includes("'messages'")) {
                        if (Date.now() < retryDeadline) {
                            await sleep(retryBackoffMs(attempt));
                            continue;
                        }
                        return releaseWith(infraExhausted(body));
                    }
                }
                if ((res.status === 429 || res.status === 503) && Date.now() < retryDeadline) {
                    await sleep(retryBackoffMs(attempt));
                    continue;
                }
                if (res.status === 429 || res.status === 503)
                    return releaseWith(infraExhausted(await res.clone().text().catch(() => "")));
                if (!res.ok || !res.body)
                    return releaseWith(res);
                try {
                    const decoder = new TextDecoder();
                    let sseTail = "";
                    let sawTerminalEvent = false;
                    const watchTerminalEvent = (chunk: Uint8Array) => {
                        if (sawTerminalEvent)
                            return;
                        sseTail = (sseTail + decoder.decode(chunk, { stream: true })).slice(-8192);
                        sawTerminalEvent = sseTail.includes("data: [DONE]");
                        if (sawTerminalEvent) {
                            recordUvarcSuccess();
                            releaseLimiter();
                        }
                    };
                    return await openWatchedStream(res, UVARC_STALL_MS, "uvarc", () => {
                        if (sawTerminalEvent)
                            recordUvarcSuccess();
                        releaseLimiter();
                    }, watchTerminalEvent);
                }
                catch (error) {
                    if (!(error instanceof StreamStall))
                        throw error;
                    recordUvarcStall(Date.now());
                    if (uvarcCircuitOpen(Date.now())) {
                        console.error(`[uvarc-stall-watchdog] lane circuit opened after ${uvarcLaneCircuitState().consecutiveStalls} consecutive stalls — remaining retries fail fast`);
                        return releaseWith(new Response(JSON.stringify({ error: { message: `uvarc relay lane circuit open: stream stalled ${uvarcLaneCircuitState().consecutiveStalls} consecutive times — generation aborted fast instead of burning retry budget` } }),
                            { status: 503, statusText: "Service Unavailable", headers: { "content-type": "application/json" } }));
                    }
                    if (attempt < UVARC_RETRY_ATTEMPTS - 1) {
                        console.error(`[uvarc-stall-watchdog] first-byte stall: zero bytes for ${UVARC_STALL_MS}ms — aborting generation and retrying (attempt ${attempt + 2}/${UVARC_RETRY_ATTEMPTS})`);
                        await sleep(retryBackoffMs(attempt));
                        continue;
                    }
                    releaseLimiter();
                    throw error;
                }
            }
        }
        catch (error) {
            releaseLimiter();
            throw error;
        }
    };
}
function nimRetryWindowMs() {
    const n = Number(process.env.NIM_RETRY_WINDOW_MS ?? 120000);
    return Number.isFinite(n) && n >= 1000 ? n : 120000;
}

function retryBackoffMs(attempt: number) {
    const n = Number(process.env.RETRY_BACKOFF_BASE_MS ?? 1500);
    const base = Number.isFinite(n) && n > 0 ? n : 1500;
    const scale = base / 1500;
    return Math.min(base * 2 ** attempt, 20000) + Math.random() * 750 * scale;
}

function nimStallMs() {
    const n = Number(process.env.NIM_STALL_MS ?? 90000);
    return Number.isFinite(n) && n >= 100 ? n : 90000;
}

async function nimWatchedResponse(res: Response, stallMs: number): Promise<Response> {
    if (!res.ok || !res.body)
        return res;
    return openWatchedStream(res, stallMs, "nvidia nim");
}

export const nimLaneGate = laneGateFromEnv("NIM_LANE_GATE", message => console.error(`[nim-lane-gate] ${message}`));

export function withLowReasoningEffort(init: RequestInit | undefined): RequestInit | undefined {
    if (!init || typeof init.body !== "string")
        return init;
    let parsed: Record<string, unknown>;
    try {
        parsed = JSON.parse(init.body);
    } catch {
        return init;
    }
    if (!parsed || typeof parsed !== "object" || parsed.reasoning_effort !== undefined)
        return init;
    return { ...init, body: JSON.stringify({ ...parsed, reasoning_effort: "low" }) };
}
function providerStallMs() {
    const n = Number(process.env.PROVIDER_STALL_MS ?? 90000);
    return Number.isFinite(n) && n >= 100 ? n : 90000;
}
function withLowReasoningEffortForModelPrefix(init: RequestInit | undefined, prefix: string): RequestInit | undefined {
    if (!init || typeof init.body !== "string")
        return init;
    let parsed: Record<string, unknown>;
    try {
        parsed = JSON.parse(init.body);
    } catch {
        return init;
    }
    if (!parsed || typeof parsed !== "object" || typeof parsed.model !== "string" || !parsed.model.startsWith(prefix))
        return init;
    return withLowReasoningEffort(init);
}

export function stallGuardedFetch(baseUrl: string, realFetch: typeof globalThis.fetch, lane = "provider"): typeof globalThis.fetch {
    return async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!url.startsWith(baseUrl))
            return realFetch(input, init);
        if (lane === "amd")
            init = withLowReasoningEffortForModelPrefix(init, "GLM");
        const res = await realFetch(input, init);
        if (!res.ok || !res.body)
            return res;
        return openWatchedStream(res, providerStallMs(), lane);
    };
}
export function nimGuardedFetch(baseUrl: string, realFetch: typeof globalThis.fetch): typeof globalThis.fetch {
    return async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!url.startsWith(baseUrl))
            return realFetch(input, init);
        init = withLowReasoningEffort(init);
        const retryWindowMs = nimRetryWindowMs();
        if (!nimLaneGate) {
            const retryDeadline = Date.now() + retryWindowMs;
            for (let attempt = 0; ; attempt++) {
                const res = await realFetch(input, init);
                if ((res.status === 429 || res.status === 503) && Date.now() < retryDeadline) {
                    await sleep(retryBackoffMs(attempt));
                    continue;
                }
                if (res.status === 429 || res.status === 503) {
                    const detail = await res.clone().text().catch(() => "");
                    return new Response(JSON.stringify({ error: { message: `nvidia nim saturated lane: infra retries exhausted over ${Math.round(retryWindowMs / 1000)}s, 429 rate_limit window (nvidia nim: ${detail.slice(0, 300)})` } }),
                        { status: 429, statusText: "Too Many Requests", headers: { "content-type": "application/json" } });
                }
                try {
                    return await nimWatchedResponse(res, nimStallMs());
                }
                catch (error) {
                    if (Date.now() < retryDeadline && error instanceof StreamStall) {
                        console.error(`[nim-stall-watchdog] first-byte stall: zero bytes for ${nimStallMs()}ms — aborting generation and retrying`);
                        await sleep(Math.min(retryBackoffMs(attempt), Math.max(250, retryDeadline - Date.now())));
                        continue;
                    }
                    throw error;
                }
            }
        }
        const stormScale = 1 + Math.min(3, Math.floor(nimLaneGate.throttleFraction * 6));
        const scaledWindowMs = retryWindowMs * stormScale;
        await nimLaneGate.acquire();
        let held = true;
        try {
            const retryDeadline = Date.now() + scaledWindowMs;
            for (let attempt = 0; ; attempt++) {
                const res = await realFetch(input, init);
                nimLaneGate.recordOutcome(res.status);
                if ((res.status === 429 || res.status === 503) && Date.now() < retryDeadline) {
                    const retryAfter = Number(res.headers.get("retry-after"));
                    const computedBackoffMs = Number.isFinite(retryAfter) && retryAfter > 0
                        ? retryAfter * 1000 + Math.random() * 500
                        : retryBackoffMs(attempt);
                    const backoffMs = Math.min(computedBackoffMs, Math.max(250, retryDeadline - Date.now()));
                    nimLaneGate.release();
                    held = false;
                    await sleep(backoffMs);
                    await nimLaneGate.acquire();
                    held = true;
                    continue;
                }
                if (res.status === 429 || res.status === 503) {
                    const detail = await res.clone().text().catch(() => "");
                    return new Response(JSON.stringify({ error: { message: `nvidia nim saturated lane: infra retries exhausted over ${Math.round(scaledWindowMs / 1000)}s, 429 rate_limit window (nvidia nim: ${detail.slice(0, 300)})` } }),
                        { status: 429, statusText: "Too Many Requests", headers: { "content-type": "application/json" } });
                }
                try {
                    return await nimWatchedResponse(res, nimStallMs());
                }
                catch (error) {
                    if (Date.now() < retryDeadline && error instanceof StreamStall) {
                        console.error(`[nim-stall-watchdog] first-byte stall: zero bytes for ${nimStallMs()}ms — aborting generation and retrying`);
                        nimLaneGate.release();
                        held = false;
                        await sleep(Math.min(retryBackoffMs(attempt), Math.max(250, retryDeadline - Date.now())));
                        await nimLaneGate.acquire();
                        held = true;
                        continue;
                    }
                    throw error;
                }
            }
        }
        finally {
            if (held)
                nimLaneGate.release();
        }
    };
}
const stallGuardedBaseUrls = new Set<string>();
let uvarcFetchInstalled = false;
let nimFetchInstalled = false;

export async function resolvedRuntime(input: unknown) {
    if (!Value.Check(modelConfigSchema, input) || (!input.apiKey && input.provider !== "custom"))
        throw new Error("Explicit resolved provider configuration required");
    const config = input;
    // Pi and its OpenAI client require a nonempty key and can add OPENAI_CUSTOM_HEADERS.
    // For a keyless endpoint send only the two headers for a streaming JSON request.
    const keyless = !config.apiKey ? await import("@earendil-works/pi-ai/api/openai-completions") : undefined;
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
    runtime.registerProvider(config.provider, {
        api: config.provider === "gemini" ? "google-generative-ai" : "openai-completions", baseUrl: config.baseUrl, apiKey: config.apiKey || "unused", headers: config.headers,
        streamSimple: keyless && ((model, context, options) => keyless.streamSimple({ ...model, api: "openai-completions" }, context, {
            ...options,
            fetch(input, init) {
                const headers = { "content-type": "application/json", accept: "text/event-stream" };
                return (options?.fetch ?? globalThis.fetch)(input, { ...init, headers });
            },
        })),
        models: [{
                id: config.model, name: config.model, input: ["text"], reasoning: config.reasoning ?? false, contextWindow: config.contextWindow, maxTokens: config.maxTokens, compat: config.compat,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
            }]
    });
    if (config.provider === "uvarc" && !uvarcFetchInstalled) {
        uvarcFetchInstalled = true;
        globalThis.fetch = uvarcGuardedFetch(config.baseUrl, globalThis.fetch);
    }
    if (config.provider === "nvidia" && !nimFetchInstalled) {
        nimFetchInstalled = true;
        globalThis.fetch = nimGuardedFetch(config.baseUrl, globalThis.fetch);
    }
    if (config.provider !== "uvarc" && config.provider !== "nvidia" && !stallGuardedBaseUrls.has(config.baseUrl)) {
        stallGuardedBaseUrls.add(config.baseUrl);
        globalThis.fetch = stallGuardedFetch(config.baseUrl, globalThis.fetch, config.provider);
    }
    const model = runtime.getModel(config.provider, config.model);
    if (!model)
        throw new Error("Selected model is unavailable");
    return { runtime, model };
}

export function priorSourceTool(records: SourceRecord[] | (() => readonly SourceRecord[])) {
    const catalogue = Array.isArray(records) ? new Map(records.map(record => [record.ref, record])) : undefined;
    return defineTool({
        name: "read_source", label: "Read prior source",
        description: "Read a source by ref — any prior-conversation or current-run result, including rows elided from compacted transcript entries. Returns {ref, tool, result, evidence, isError}. evidence is a compact source card; result keeps full rows. Filter result before returning from codemode; retain ref.",
        outputSchema: sourceOutputSchema,
        parameters: Type.Object({ ref: Type.String() }, { additionalProperties: false }),
        async execute(_callId, { ref }) {
            const record = catalogue
                ? catalogue.get(ref)
                : (records as () => readonly SourceRecord[])().find(entry => entry.ref === ref);
            if (!record)
                throw new Error("Unknown conversation source ref");
            return sourceResult(record);
        }
    });
}

const skillOutputSchema = Type.Object({
    ok: Type.Boolean(),
    name: Type.String(),
    content: Type.String(),
    available_skills: Type.Array(Type.String()),
}, { additionalProperties: false });

export function loadSkillTool(skills: readonly Skill[], onLoad?: (name: string) => void) {
    const byName = new Map(skills.map(skill => [skill.name.toLowerCase(), skill]));
    const available = skills.map(skill => skill.name).sort();
    const loadCounts = new Map<string, number>();
    return defineTool({
        name: "load_skill", label: "Load skill",
        description: "Load the full markdown playbook for an NBA analytical skill by name (returns {ok, name, content, available_skills}).",
        outputSchema: skillOutputSchema,
        parameters: Type.Object({ name: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
        async execute(_callId, { name }) {
            const skill = byName.get(name.trim().toLowerCase());
            if (!skill) {
                const text = `Unknown skill '${name}'. Available skills: ${available.join(", ") || "none"}`;
                return {
                    content: [{ type: "text", text }],
                    details: undefined,
                    structuredContent: { ok: false, name, content: text, available_skills: available },
                };
            }
            const key = skill.name.toLowerCase();
            const priorLoads = loadCounts.get(key) ?? 0;
            loadCounts.set(key, priorLoads + 1);
            if (priorLoads >= 1) {
                onLoad?.(skill.name);
                const notice = `Skill '${skill.name}' is already loaded — its full content is still in context above (skill results are never elided). Proceed with it; re-loading changes nothing.`;
                return {
                    content: [{ type: "text", text: notice }],
                    details: undefined,
                    structuredContent: { ok: true, name: skill.name, content: notice, available_skills: available },
                };
            }
            const text = readFileSync(skill.filePath, "utf8");
            onLoad?.(skill.name);
            return {
                content: [{ type: "text", text }],
                details: undefined,
                structuredContent: { ok: true, name: skill.name, content: text, available_skills: available },
            };
        }
    });
}

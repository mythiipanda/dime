import { existsSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
    createAgentSession,
    createCodemodeExtension,
    DefaultResourceLoader,
    formatSkillsForPrompt,
    loadSkillsFromDir,
    SessionManager,
    SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream, isRetryableAssistantError, type AssistantMessage, type AssistantMessageEvent, type Message } from "@earendil-works/pi-ai";
import { compactAgedToolResults, type CompactionOptions } from "./context-compaction.js";
import { loadSkillTool } from "./pi-context.js";
import { renderSystemPrompt } from "./routing-prompt.generated.js";
import { loadWarehouseInventory } from "./verify-answer.js";

type SessionOptions = Pick<Parameters<typeof createAgentSession>[0] & {}, "cwd" | "agentDir" | "model" | "modelRuntime" | "customTools">;
type GenerationStream = AsyncIterable<AssistantMessageEvent> & { result(): Promise<AssistantMessage> };
type GenerationStreamFunction = (model: unknown, context: unknown, options?: Record<string, unknown>) => GenerationStream | Promise<GenerationStream>;

const STREAM_TERMINAL_ERROR = "stream ended before a terminal response event";
const STREAM_DAMAGE_RE = /(?:stream|response|generation)[^.\n]{0,120}(?:stall|ended|closed|truncat|premature|terminal)|\bno bytes\b|missing finish/i;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 90_000;

function emptyUsage(): AssistantMessage["usage"] {
    return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
}

function modelMeta(model: unknown): Pick<AssistantMessage, "api" | "provider" | "model"> {
    const record = model !== null && typeof model === "object" ? model as Record<string, unknown> : {};
    return {
        api: typeof record.api === "string" ? record.api as AssistantMessage["api"] : "openai-completions" as AssistantMessage["api"],
        provider: typeof record.provider === "string" ? record.provider as AssistantMessage["provider"] : "unknown" as AssistantMessage["provider"],
        model: typeof record.id === "string" ? record.id : typeof record.model === "string" ? record.model as string : "unknown",
    };
}

function assistantFailure(model: unknown, partial: AssistantMessage | undefined, errorMessage: string, stopReason: "error" | "aborted"): AssistantMessage {
    const base = partial ? structuredClone(partial) : { ...modelMeta(model), role: "assistant" as const, content: [], usage: emptyUsage(), timestamp: Date.now() };
    for (const block of base.content) {
        const scratch = block as unknown as Record<string, unknown>;
        delete scratch.partialArgs;
        delete scratch.customInput;
        delete scratch.streamIndex;
        delete scratch.index;
    }
    return {
        ...base,
        usage: base.usage ?? emptyUsage(),
        stopReason,
        errorMessage,
        timestamp: base.timestamp ?? Date.now(),
    };
}

export function normalizeGenerationStreamError(message: AssistantMessage): AssistantMessage {
    if (message.stopReason !== "error" || !message.errorMessage || isRetryableAssistantError(message) || !STREAM_DAMAGE_RE.test(message.errorMessage))
        return message;
    return { ...message, errorMessage: `${message.errorMessage} — ${STREAM_TERMINAL_ERROR} (retryable transport timeout)` };
}

export function generationStreamIdleTimeoutMs(): number {
    const raw = Number(process.env.DIME_STREAM_IDLE_TIMEOUT_MS ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS);
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_STREAM_IDLE_TIMEOUT_MS;
}

export function withGenerationStreamResiliency(
    streamFunction: GenerationStreamFunction,
    idleTimeoutMs: number = generationStreamIdleTimeoutMs()
): GenerationStreamFunction {
    return (model, context, options) => {
        const downstream = createAssistantMessageEventStream();
        const upstreamAbort = new AbortController();
        const externalSignal = options?.signal !== null && typeof options?.signal === "object" && typeof (options.signal as AbortSignal).addEventListener === "function"
            ? options.signal as AbortSignal
            : undefined;
        let externallyAborted = Boolean(externalSignal?.aborted);
        let settled = false;
        let latestPartial: AssistantMessage | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const clearIdleTimer = () => {
            if (timer)
                clearTimeout(timer);
            timer = undefined;
        };
        const settleFailure = (detail: string, aborted = false) => {
            if (settled)
                return;
            settled = true;
            clearIdleTimer();
            upstreamAbort.abort();
            const errorMessage = aborted ? "Request was aborted" : detail;
            const error = assistantFailure(model, latestPartial, errorMessage, aborted ? "aborted" : "error");
            downstream.push({ type: "error", reason: aborted ? "aborted" : "error", error: aborted ? error : normalizeGenerationStreamError(error) });
            downstream.end();
        };
        const abortFromCaller = () => {
            externallyAborted = true;
            upstreamAbort.abort();
            settleFailure("Request was aborted", true);
            externalSignal?.removeEventListener("abort", abortFromCaller);
        };
        if (externalSignal?.aborted) {
            settleFailure("Request was aborted", true);
            return downstream;
        }
        externalSignal?.addEventListener("abort", abortFromCaller, { once: true });
        const upstreamPromise = (() => {
            try {
                return Promise.resolve(streamFunction(model, context, { ...options, signal: upstreamAbort.signal }));
            }
            catch (error) {
                return Promise.reject(error);
            }
        })();
        const armIdleTimer = () => {
            if (settled)
                return;
            clearIdleTimer();
            timer = setTimeout(() => {
                if (externallyAborted)
                    settleFailure("Request was aborted", true);
                else
                    settleFailure(`provider generation stream idle timeout after ${idleTimeoutMs}ms — ${STREAM_TERMINAL_ERROR}`);
            }, idleTimeoutMs);
        };
        armIdleTimer();
        void (async () => {
            try {
                const upstream = await upstreamPromise;
                for await (const event of upstream) {
                    if (settled)
                        break;
                    armIdleTimer();
                    if ("partial" in event)
                        latestPartial = event.partial;
                    if (event.type === "done") {
                        settled = true;
                        clearIdleTimer();
                        downstream.push(event);
                        downstream.end();
                        break;
                    }
                    if (event.type === "error") {
                        settled = true;
                        clearIdleTimer();
                        downstream.push(event.reason === "error" ? { ...event, error: normalizeGenerationStreamError(event.error) } : event);
                        downstream.end();
                        break;
                    }
                    downstream.push(event);
                }
                if (!settled) {
                    if (externallyAborted)
                        settleFailure("Request was aborted", true);
                    else
                        settleFailure(`provider generation stream closed without a terminal event — ${STREAM_TERMINAL_ERROR}`);
                }
            }
            catch (error) {
                if (!settled) {
                    if (externallyAborted)
                        settleFailure("Request was aborted", true);
                    else {
                        const detail = error instanceof Error ? error.message : String(error);
                        settleFailure(`provider stream failure: ${detail}`);
                    }
                }
            }
            finally {
                clearIdleTimer();
                externalSignal?.removeEventListener("abort", abortFromCaller);
            }
        })();
        return downstream;
    };
}

export function withStreamTimeout(
    streamFunction: (model: unknown, context: unknown, options?: Record<string, unknown>) => unknown,
    timeoutMs: number = Math.max(15000, Number(process.env.DIME_STREAM_TIMEOUT_MS ?? 120000) || 120000)
) {
    return (model: unknown, context: unknown, options?: Record<string, unknown>) =>
        streamFunction(model, context, { timeoutMs, ...options });
}

function currentSeason(): string {
    const today = new Date();
    const startYear = today.getUTCMonth() >= 6
        ? today.getUTCFullYear()
        : today.getUTCFullYear() - 1;
    return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export function systemPrompt(): string {
    const rendered = renderSystemPrompt(currentSeason());
    const inventory = loadWarehouseInventory();
    if (!inventory?.tables)
        return rendered;
    const documented = new Set(rendered.match(/\b(?:silver|gold)_[a-z0-9_]+/g) ?? []);
    const missing = [...documented].filter(table => !table.endsWith("_") && !(table in inventory.tables)).sort();
    if (!missing.length)
        return rendered;
    return `${rendered}\n\nWarehouse availability correction: these documented tables are NOT present in this warehouse — never query them: ${missing.join(", ")}. When a question routes there, use the closest available table and disclose the substitution.`;
}

function discoverSkillDirs(cwd: string, agentDir: string): string[] {
    const bundledSkillsDir = fileURLToPath(new URL("../skills", import.meta.url));
    const backendRoot = fileURLToPath(new URL("../../", import.meta.url));
    return Array.from(new Set([
        bundledSkillsDir,
        resolve(backendRoot, "analyst/skills"),
        resolve(cwd, ".agents/skills"),
        resolve(cwd, "backend/analyst/skills"),
        resolve(cwd, "skills"),
        resolve(agentDir, "skills"),
    ])).filter((dir) => existsSync(dir));
}

const DIRECT_CHANNEL_TOOLS = new Set(["submit_answer", "verify_answer_numbers", "run_status", "update_plan", "load_skill", "sql_exec", "run_python", "warehouse_schema", "compile_report", "compile_notebook"]);

export async function createAnalystSession({
    cwd,
    agentDir,
    model,
    modelRuntime,
    tools,
    settings = {},
    onSkillLoad,
    compaction,
}: {
    cwd: string;
    agentDir: string;
    model: NonNullable<SessionOptions["model"]>;
    modelRuntime: NonNullable<SessionOptions["modelRuntime"]>;
    tools: NonNullable<SessionOptions["customTools"]>;
    settings?: Parameters<typeof SettingsManager.inMemory>[0];
    onSkillLoad?: (name: string) => void;
    compaction?: Pick<CompactionOptions, "resolveRef" | "citedRefs">;
}) {
    if (!cwd || !agentDir || !isAbsolute(cwd) || !isAbsolute(agentDir)) {
        throw new TypeError("Explicit absolute private cwd and agentDir are required");
    }
    if (!model || !modelRuntime || !Array.isArray(tools)) {
        throw new TypeError("Explicit model, modelRuntime and trusted tools are required");
    }
    const inputNames = tools.map((tool) => tool.name);
    if (new Set(inputNames).size !== inputNames.length || inputNames.includes("codemode")) {
        throw new TypeError("Analysis tool names must be unique and cannot replace codemode");
    }
    const skillDirs = discoverSkillDirs(cwd, agentDir);
    const discoveredSkills = skillDirs.flatMap((dir) => loadSkillsFromDir({ dir, source: "project" }).skills);
    const uniqueSkills = Array.from(new Map(discoveredSkills.map((s) => [s.name, s])).values())
        .sort((a, b) => a.name.localeCompare(b.name));
    const skillsPrompt = uniqueSkills.length > 0 ? formatSkillsForPrompt(uniqueSkills, "indirect").trim() : "";
    const sessionTools = inputNames.includes("load_skill") ? tools : [...tools, loadSkillTool(uniqueSkills, onSkillLoad)];
    const names = sessionTools.map((tool) => tool.name);
    const settingsManager = SettingsManager.inMemory({
        retry: { enabled: true, maxRetries: 8, baseDelayMs: 1000, maxAgentDelayMs: 4000 },
        ...settings,
        packages: [],
        extensions: [],
        skills: [],
        prompts: [],
        themes: [],
        defaultTools: ["codemode", ...names],
    });
    const resourceLoader = new DefaultResourceLoader({
        cwd,
        agentDir,
        settingsManager,
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        additionalSkillPaths: skillDirs,
        systemPrompt: systemPrompt(),
        appendSystemPrompt: skillsPrompt ? [skillsPrompt] : [],
        extensionFactories: [createCodemodeExtension({ mode: "only", models: false, inlineBudget: 8000 })],
    });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
        cwd,
        agentDir,
        model,
        modelRuntime,
        resourceLoader,
        settingsManager,
        sessionManager: SessionManager.inMemory(cwd),
        tools: ["codemode", ...names],
        customTools: sessionTools.map((tool) => ({ ...tool, exposure: DIRECT_CHANNEL_TOOLS.has(tool.name) ? "direct" : "codemode" })),
    });
    try {
        await session.bindExtensions({});
        session.setActiveToolsByName(["codemode", ...[...DIRECT_CHANNEL_TOOLS].filter(name => names.includes(name))]);
        if (!session.getActiveToolNames().includes("codemode"))
            throw new Error("Pi codemode extension is not active");
        const streamAgent = session.agent as unknown as {
            streamFunction?: (model: unknown, context: unknown, options?: Record<string, unknown>) => unknown;
        };
        if (streamAgent.streamFunction)
            streamAgent.streamFunction = withStreamTimeout(withGenerationStreamResiliency(streamAgent.streamFunction as GenerationStreamFunction));
        const agentForCompaction = session.agent as unknown as {
            transformContext?: (messages: Message[], signal?: AbortSignal) => Promise<Message[]>;
        };
        const priorTransform = agentForCompaction.transformContext;
        agentForCompaction.transformContext = async (messages, signal) => {
            const transformed = priorTransform ? await priorTransform(messages, signal) : messages;
            return compactAgedToolResults(transformed, compaction ?? {});
        };
        const modelRecord = model as { provider?: string; baseUrl?: string; compat?: Record<string, unknown> };
        const stripsReasoningReplay = modelRecord.provider === "amd" || (typeof modelRecord.baseUrl === "string" && modelRecord.baseUrl.includes("amd.com"));
        if (stripsReasoningReplay) {
            const agent = agentForCompaction;
            const previous = agent.transformContext;
            agent.transformContext = async (messages, signal) => {
                const transformed = previous ? await previous(messages, signal) : messages;
                return transformed.map((message) => {
                    if (message.role !== "assistant")
                        return message;
                    const assistant = message as AssistantMessage;
                    if (!assistant.content.some((block) => block.type === "thinking"))
                        return message;
                    return {
                        ...assistant,
                        content: assistant.content.filter((block) => block.type !== "thinking"),
                    };
                });
            };
        }
        const compat = modelRecord.compat;
        if (compat?.["requiresReasoningContentOnAssistantMessages"]) {
            const agent = agentForCompaction;
            const previous = agent.transformContext;
            agent.transformContext = async (messages, signal) => {
                const transformed = previous ? await previous(messages, signal) : messages;
                return transformed.map((message) => {
                    if (message.role !== "assistant")
                        return message;
                    const assistant = message as AssistantMessage;
                    return {
                        ...assistant,
                        content: assistant.content.map((block) =>
                            block.type === "thinking" && block.thinkingSignature === "reasoning"
                                ? { ...block, thinkingSignature: "reasoning_content" }
                                : block),
                    };
                });
            };
        }
        return session;
    } catch (error) {
        session.dispose();
        throw error;
    }
}

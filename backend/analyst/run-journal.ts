import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AnalystEvent } from "./pi-execution.js";

export const RUN_TRACE_SCHEMA_VERSION = 1;
export const RUN_ID_PATTERN = /^run-[a-f0-9]{32}$/;
const MAX_TRACE_STRING = 2400;
const MAX_TRACE_ARRAY = 40;
const MAX_TRACE_OBJECT_KEYS = 60;
const MAX_TRACE_DEPTH = 6;

export type TraceContextSizes = Record<string, number>;

export type RunTraceRow = {
    schema_version: number;
    run_id: string;
    seq: number;
    ts: string;
    elapsed_ms: number;
    latency_ms: number;
    event: string;
    transition: string;
    state: string;
    input_sha256: string;
    context: TraceContextSizes;
    source_refs: string[];
    name?: string;
    span_id?: string;
    parent_span_id?: string;
    payload?: unknown;
    submission_draft?: unknown;
    submission_sha256?: string;
};

type TraceWrite = {
    event: string;
    transition: string;
    state: string;
    input?: unknown;
    payload?: unknown;
    context?: TraceContextSizes;
    sourceRefs: string[];
    name?: string;
    spanId?: string;
    parentSpanId?: string;
    submissionDraft?: unknown;
    submissionHash?: string;
    latencyMs?: number;
    elapsedMs: number;
};

function secretKey(key: string) {
    const normalized = key.toLowerCase();
    return normalized === "apikey" || normalized === "api_key" || normalized === "authorization" || normalized === "cookie" || normalized === "password" || normalized === "secret" || normalized === "token" || normalized.endsWith("_token") || normalized.endsWith("-token") || normalized.endsWith("_api_key") || normalized.endsWith("-api-key");
}

function redactValue(value: unknown, key = "", seen = new WeakSet<object>()): unknown {
    if (secretKey(key))
        return "[redacted]";
    if (Array.isArray(value)) {
        if (seen.has(value))
            return "[circular]";
        seen.add(value);
        try {
            return value.map(item => redactValue(item, "", seen));
        }
        finally {
            seen.delete(value);
        }
    }
    if (!value || typeof value !== "object")
        return value;
    if (seen.has(value))
        return "[circular]";
    seen.add(value);
    try {
        return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([entryKey, entryValue]) => [entryKey, redactValue(entryValue, entryKey, seen)]));
    }
    finally {
        seen.delete(value);
    }
}

function canonicalJson(value: unknown, seen = new WeakSet<object>()): string {
    if (value === undefined || typeof value === "function" || typeof value === "symbol")
        return "null";
    if (typeof value === "bigint")
        return JSON.stringify(value.toString());
    if (value === null || typeof value !== "object")
        return JSON.stringify(value) ?? "null";
    if (seen.has(value))
        return "\"[circular]\"";
    seen.add(value);
    try {
        if (Array.isArray(value))
            return "[" + value.map(item => canonicalJson(item, seen)).join(",") + "]";
        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, entryValue]) => entryValue !== undefined && typeof entryValue !== "function" && typeof entryValue !== "symbol")
            .sort(([a], [b]) => a.localeCompare(b));
        return "{" + entries.map(([key, entryValue]) => JSON.stringify(key) + ":" + canonicalJson(entryValue, seen)).join(",") + "}";
    }
    finally {
        seen.delete(value);
    }
}

export function traceInputHash(value: unknown) {
    try {
        return createHash("sha256").update(canonicalJson(redactValue(value))).digest("hex");
    }
    catch {
        return createHash("sha256").update("[unhashable]").digest("hex");
    }
}

function compactText(value: string) {
    return value.length <= MAX_TRACE_STRING ? value : value.slice(0, MAX_TRACE_STRING - 1) + "…";
}

function compactValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
    if (typeof value === "string")
        return compactText(value);
    if (value === null || typeof value === "number" || typeof value === "boolean")
        return value;
    if (value === undefined || typeof value === "function" || typeof value === "symbol")
        return undefined;
    if (typeof value !== "object")
        return String(value);
    if (seen.has(value))
        return "[circular]";
    if (depth >= MAX_TRACE_DEPTH)
        return Array.isArray(value) ? `[array ${value.length}]` : "[object]";
    seen.add(value);
    try {
        if (Array.isArray(value)) {
            const items = value.slice(0, MAX_TRACE_ARRAY).map(item => compactValue(item, depth + 1, seen));
            if (value.length > MAX_TRACE_ARRAY)
                items.push(`…+${value.length - MAX_TRACE_ARRAY} items`);
            return items;
        }
        const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_TRACE_OBJECT_KEYS);
        const out: Record<string, unknown> = {};
        for (const [key, entryValue] of entries) {
            const compacted = compactValue(entryValue, depth + 1, seen);
            if (compacted !== undefined)
                out[key] = compacted;
        }
        const total = Object.keys(value as Record<string, unknown>).length;
        if (total > MAX_TRACE_OBJECT_KEYS)
            out.truncated_keys = total - MAX_TRACE_OBJECT_KEYS;
        return out;
    }
    finally {
        seen.delete(value);
    }
}

function traceObject(value: unknown) {
    return compactValue(redactValue(value));
}

function numericContext(context: TraceContextSizes | undefined) {
    const out: TraceContextSizes = {};
    for (const [key, value] of Object.entries(context ?? {}))
        if (Number.isFinite(value))
            out[key] = Math.max(0, Math.round(value));
    return out;
}

export class RunJournal {
    private sequences = new Map<string, number>();
    private pending = new Map<string, Promise<void>>();

    constructor(readonly directory: string) {
        try {
            mkdirSync(directory, { recursive: true });
        }
        catch {
        }
    }

    path(runId: string) {
        return join(this.directory, runId + ".jsonl");
    }

    record(runId: string, row: Omit<RunTraceRow, "schema_version" | "run_id" | "seq" | "ts">) {
        if (!RUN_ID_PATTERN.test(runId))
            return;
        const seq = (this.sequences.get(runId) ?? 0) + 1;
        this.sequences.set(runId, seq);
        let line: string;
        try {
            const writeRow: RunTraceRow = { schema_version: RUN_TRACE_SCHEMA_VERSION, run_id: runId, seq, ts: new Date().toISOString(), ...row };
            line = JSON.stringify(writeRow) + "\n";
        }
        catch {
            return;
        }
        const previous = this.pending.get(runId) ?? Promise.resolve();
        const write = previous.then(() => appendFile(this.path(runId), line)).then(() => undefined, () => undefined);
        this.pending.set(runId, write);
        void write.then(() => {
            if (this.pending.get(runId) === write)
                this.pending.delete(runId);
        });
    }

    async flush(runId?: string) {
        if (runId) {
            await this.pending.get(runId);
            return;
        }
        await Promise.all([...this.pending.values()]);
    }

    async trace(runId: string, options: { sinceSeq?: number; limit?: number } = {}) {
        if (!RUN_ID_PATTERN.test(runId))
            return undefined;
        let raw: string;
        try {
            raw = await readFile(this.path(runId), "utf8");
        }
        catch {
            return undefined;
        }
        const rows: RunTraceRow[] = [];
        let malformed = 0;
        for (const line of raw.split("\n")) {
            if (!line.trim())
                continue;
            try {
                const row = JSON.parse(line) as RunTraceRow;
                if (row && row.run_id === runId && typeof row.seq === "number" && typeof row.event === "string")
                    rows.push(row);
                else
                    malformed += 1;
            }
            catch {
                malformed += 1;
            }
        }
        const since = Math.max(0, Math.floor(options.sinceSeq ?? 0));
        const limit = Math.max(1, Math.min(5000, Math.floor(options.limit ?? 1000)));
        const events = rows.filter(row => row.seq > since).slice(0, limit);
        return {
            schema_version: RUN_TRACE_SCHEMA_VERSION,
            run_id: runId,
            event_count: rows.length,
            returned_count: events.length,
            malformed_lines: malformed,
            next_since_seq: events.length ? events[events.length - 1].seq : since,
            events
        };
    }
}

const GUARD_TOOL_NAMES = new Set([
    "artifact_auto_mirror",
    "cap_warehouse_steer",
    "composition_directive",
    "data_pull_synth_steer",
    "dupe_storm_steer",
    "empty_completion_retry",
    "fanout_block",
    "figures_checkpoint",
    "give_up_correction_steer",
    "named_tool_sql_fallback",
    "named_tool_sql_steer",
    "nondelivery_interception",
    "pool_fanout_steer",
    "provider_retry",
    "repeated_tool_steer",
    "retry_budget_steer",
    "retry_hard_ceiling",
    "silence_watchdog",
    "submit_answer_audit",
    "tool_not_found_correction",
    "turn_end_steer",
    "warehouse_direct_bridge",
    "zero_evidence_reprompt"
]);

function guardName(name: string | undefined) {
    return Boolean(name && (GUARD_TOOL_NAMES.has(name) || /(?:_steer|_correction|_interception|_reprompt|_watchdog|_fallback|_ceiling|_block)$/.test(name)));
}

function objectValue(value: unknown) {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function cacheHit(record: Extract<AnalystEvent, { type: "source" }>["record"]) {
    const structured = objectValue(record.response.structuredContent);
    return structured?.cache_hit === true || structured?.repeat_interception === true;
}

function sourceSummary(record: Extract<AnalystEvent, { type: "source" }>["record"]) {
    const structured = objectValue(record.response.structuredContent);
    const evidence = objectValue(structured?.evidence);
    return {
        ref: record.ref,
        call_id: record.callId,
        tool: record.tool,
        ...(record.args ? { args: record.args } : {}),
        ...(evidence ? { evidence } : structured ? { structured: structured } : {}),
        is_error: record.response.isError === true
    };
}

function answerPayload(event: Extract<AnalystEvent, { type: "answer" }>) {
    return {
        text_sha256: createHash("sha256").update(event.text).digest("hex"),
        text_chars: event.text.length,
        ...(event.reasoning ? { reasoning_chars: event.reasoning.length } : {}),
        ...(event.path ? { answer_path: event.path } : {}),
        ...(event.submission ? {
            blocks: event.submission.blocks.length,
            artifacts: event.submission.artifacts?.length ?? 0,
            omitted: event.submission.omitted?.length ?? 0,
            followups: event.submission.followups?.length ?? 0
        } : {})
    };
}

function eventPayload(event: AnalystEvent) {
    if (event.type === "trace") {
        const { type: _type, trace, ...rest } = event;
        return { trace, ...rest };
    }
    if (event.type === "source")
        return sourceSummary(event.record);
    if (event.type === "answer")
        return answerPayload(event);
    const { type: _type, ...rest } = event as Record<string, unknown>;
    return rest;
}

function eventInput(event: AnalystEvent) {
    if (event.type === "trace")
        return event.input ?? event.output ?? event.error ?? event.trace;
    if (event.type === "tool_call")
        return event.args ?? event.name;
    if (event.type === "tool_result")
        return event.result ?? event.error ?? event.status;
    if (event.type === "source")
        return event.record.args ?? event.record.ref;
    if (event.type === "answer")
        return event.submission ?? event.text;
    return event;
}

function transitionFor(event: AnalystEvent) {
    if (event.type === "trace") {
        if (event.trace.startsWith("tool_execution"))
            return guardName(event.name) ? "guard" : "tool";
        if (event.trace.startsWith("model_") || event.trace.startsWith("turn_") || event.trace.startsWith("agent_") || event.trace.startsWith("compaction_"))
            return "model";
        return "lifecycle";
    }
    if (event.type === "tool_call" || event.type === "tool_result")
        return guardName(event.name) || event.type === "tool_result" && Boolean(event.guard) ? "guard" : "tool";
    if (event.type === "source")
        return "source";
    if (event.type === "answer" || event.type === "custom_data" || event.type === "suggestions")
        return "submission";
    if (event.type === "token" || event.type === "status" || event.type === "usage")
        return "model";
    return "lifecycle";
}

function nameFor(event: AnalystEvent) {
    if ((event.type === "tool_call" || event.type === "tool_result") && event.name)
        return event.name;
    if (event.type === "trace")
        return event.name;
    return undefined;
}

export class RunTraceRecorder {
    private readonly startedAt = Date.now();
    private lastAt = this.startedAt;
    private lifecycleState = "initializing";
    private sourceRefs: string[];
    private toolStarted = new Map<string, number>();
    private submissionDraft: unknown;
    private submissionHash: string | undefined;
    private retryCount = 0;
    private retryFailureCount = 0;
    private guardDecisionCount = 0;
    private cacheHitCount = 0;
    private observedEvents = new WeakSet<object>();
    private terminalOutcome: "answer" | "failure" | "client_abort" | undefined;
    private terminalEventCount = 0;
    private duplicateTerminalEventCount = 0;
    private ended = false;

    constructor(readonly journal: RunJournal, readonly runId: string, readonly baseContext: TraceContextSizes = {}, initialSourceRefs: string[] = []) {
        this.sourceRefs = [...new Set(initialSourceRefs)];
    }

    start(input: unknown, payload?: unknown) {
        try {
            this.write({ event: "run_start", transition: "lifecycle", input, payload, latencyMs: 0 });
        }
        catch {
        }
    }

    finish(state: "completed" | "failed" | "aborted", payload?: unknown) {
        if (this.ended)
            return;
        this.ended = true;
        this.lifecycleState = state;
        try {
            this.write({ event: "run_end", transition: "lifecycle", input: payload ?? state, payload });
        }
        catch {
        }
    }

    observe(event: AnalystEvent) {
        try {
            this.observeUnsafe(event);
        }
        catch {
        }
    }

    private observeUnsafe(event: AnalystEvent) {
        if (event.type === "token" || event.type === "trace" && event.trace === "tool_execution_update")
            return;
        if (event && typeof event === "object") {
            if (this.observedEvents.has(event))
                return;
            this.observedEvents.add(event);
        }
        if (this.ended && event.type !== "closed")
            return;
        const now = Date.now();
        const name = nameFor(event);
        const transition = transitionFor(event);
        if (event.type === "answer" || event.type === "failure" || event.type === "client_abort") {
            this.terminalEventCount += 1;
            if (this.terminalOutcome)
                this.duplicateTerminalEventCount += 1;
            else
                this.terminalOutcome = event.type === "answer" ? "answer" : event.type === "failure" ? "failure" : "client_abort";
        }
        if (event.type === "tool_call" && name === "provider_retry")
            this.retryCount += 1;
        if (event.type === "tool_result" && name === "provider_retry" && event.status === "fail")
            this.retryFailureCount += 1;
        if (transition === "guard")
            this.guardDecisionCount += 1;
        if (event.type === "source" && cacheHit(event.record))
            this.cacheHitCount += 1;
        if (event.type === "source" && !this.sourceRefs.includes(event.record.ref))
            this.sourceRefs.push(event.record.ref);
        let submissionDraft: unknown;
        if (event.type === "trace" && event.trace === "tool_execution_start" && event.name === "submit_answer" && event.input !== undefined) {
            this.submissionDraft = event.input;
            this.submissionHash = traceInputHash(event.input);
            submissionDraft = event.input;
        }
        if (event.type === "answer" && event.submission) {
            this.submissionDraft = event.submission;
            this.submissionHash = traceInputHash(event.submission);
            submissionDraft = event.submission;
        }
        this.updateState(event, name);
        const key = name ?? "";
        let latency: number | undefined;
        if (event.type === "trace" && typeof event.latency_ms === "number")
            latency = event.latency_ms;
        else if (event.type === "tool_result" && this.toolStarted.has(key))
            latency = now - (this.toolStarted.get(key) ?? now);
        if (latency === undefined)
            latency = now - this.lastAt;
        if (event.type === "tool_call")
            this.toolStarted.set(key, now);
        if (event.type === "tool_result")
            this.toolStarted.delete(key);
        const context: TraceContextSizes = { ...this.baseContext };
        if (event.type === "trace")
            Object.assign(context, numericContext(event.context));
        if (event.type === "usage") {
            Object.assign(context, numericContext({
                model_messages: event.messages,
                input_chars: event.inputChars ?? 0,
                output_chars: event.outputChars ?? 0,
                input_tokens: event.input,
                output_tokens: event.output
            }));
        }
        context.source_count = this.sourceRefs.length;
        context.submission_present = this.submissionDraft ? 1 : 0;
        context.provider_retries = this.retryCount;
        context.provider_retry_failures = this.retryFailureCount;
        context.guard_decisions = this.guardDecisionCount;
        context.cache_hits = this.cacheHitCount;
        context.terminal_events = this.terminalEventCount;
        context.duplicate_terminal_events = this.duplicateTerminalEventCount;
        this.write({
            event: event.type === "trace" ? event.trace : event.type,
            transition,
            input: eventInput(event),
            payload: eventPayload(event),
            context,
            name,
            ...(event.type === "trace" ? { spanId: event.span_id, parentSpanId: event.parent_span_id } : {}),
            ...(submissionDraft !== undefined ? { submissionDraft } : {}),
            latencyMs: latency
        });
        this.lastAt = now;
    }

    private updateState(event: AnalystEvent, name: string | undefined) {
        if (this.lifecycleState === "completed" || this.lifecycleState === "failed" || this.lifecycleState === "aborted")
            return;
        if (event.type === "failure") {
            this.lifecycleState = "failed";
            return;
        }
        if (event.type === "answer") {
            this.lifecycleState = "completed";
            return;
        }
        if (event.type === "client_abort") {
            this.lifecycleState = "aborted";
            return;
        }
        if (event.type === "closed")
            return;
        if (event.type === "trace" && event.trace === "tool_execution_start") {
            if (name === "submit_answer")
                this.lifecycleState = "submitting";
            else if (name === "verify_answer_numbers")
                this.lifecycleState = "verifying";
            else if (!guardName(name))
                this.lifecycleState = "evidence_gathering";
            return;
        }
        if (event.type === "tool_call") {
            if (name === "submit_answer_audit")
                this.lifecycleState = "verifying";
            else if (!guardName(name))
                this.lifecycleState = "evidence_gathering";
            return;
        }
        if (event.type === "tool_result" && event.status === "fail" && (event.guard || guardName(name)))
            this.lifecycleState = "repairing";
    }

    private write(input: {
        event: string;
        transition: string;
        input?: unknown;
        payload?: unknown;
        context?: TraceContextSizes;
        name?: string;
        spanId?: string;
        parentSpanId?: string;
        submissionDraft?: unknown;
        latencyMs?: number;
    }) {
        const now = Date.now();
        this.journal.record(this.runId, {
            elapsed_ms: Math.max(0, now - this.startedAt),
            latency_ms: Math.max(0, Math.round(input.latencyMs ?? now - this.lastAt)),
            event: input.event,
            transition: input.transition,
            state: this.lifecycleState,
            input_sha256: traceInputHash(input.input),
            context: numericContext({
                ...this.baseContext, ...input.context,
                source_count: this.sourceRefs.length,
                submission_present: this.submissionDraft ? 1 : 0,
                provider_retries: this.retryCount,
                provider_retry_failures: this.retryFailureCount,
                guard_decisions: this.guardDecisionCount,
                cache_hits: this.cacheHitCount,
                terminal_events: this.terminalEventCount,
                duplicate_terminal_events: this.duplicateTerminalEventCount
            }),
            source_refs: [...this.sourceRefs],
            ...(input.name ? { name: input.name } : {}),
            ...(input.spanId ? { span_id: input.spanId } : {}),
            ...(input.parentSpanId ? { parent_span_id: input.parentSpanId } : {}),
            ...(input.payload !== undefined ? { payload: traceObject(input.payload) } : {}),
            ...(input.submissionDraft !== undefined ? { submission_draft: traceObject(input.submissionDraft) } : {}),
            ...(this.submissionHash ? { submission_sha256: this.submissionHash } : {})
        });
    }
}

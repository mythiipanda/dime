import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { Value } from "typebox/value";
import { createAnalystSession } from "./runtime.js";
import { connectPythonTools, objectValue, sourceEvidenceCard, sourceOutputSchema, sourceResult, type SourceRecord, type PythonToolsOptions } from "./python-tools.js";
import { priorSourceTool, resolvedRuntime } from "./pi-context.js";
import { validateSuccessfulTranscriptSubmission } from "./submit-transcript.js";
import { artifactRejectionReason, createSubmitAnswerTool, extractNarratedSubmissionPayload, resolveSalvagedArtifacts, stripMachineryNarration, stripMachineryNarrationText, submitAnswerSchema, type AnswerSubmission, stripToolCallMarkup, unwrapJsonEncodedBlockText, validateAnswerSubmission, substantiveSubmissionBlocks } from "./submit-tool.js";
import { createCompileReportTool, type CompileIdentity } from "./compile-tool.js";
import { namespacedOwner } from "./product-store.js";
import { createProjectTools } from "./project-tools.js";
import { agentRevision } from "./object-store.js";
import { notebookPayloadSchema } from "./object-payloads.js";
import type { ProjectSession } from "./project-session.js";
import { withProjectResult } from "./project-query-result.js";
import { createCompileNotebookTool } from "./compile-notebook-tool.js";
import { artifactKindSkeletons, askClauses, auditAnswerNumbers, auditLimitationClaims, auditSqlSeasonScope, createVerifyAnswerNumbersTool, isCapAsk, autoMirrorArtifacts, collectVerbatimRowNumbers, isDataAsk, limitationChallengeAdvisory, loadWarehouseInventory, missingRequiredTables, WAREHOUSE_TABLE_RE, ZERO_EVIDENCE_DATA_ASK_FLAG } from "./verify-answer.js";
import { auditSalvageSubmission } from "./pi-salvage-gate.js";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { countToolCall, createRunStatusTool, type RunStatusTracker } from "./run-status.js";
import { createPlanLedger, createPlanLedgerTool, ledgerHasContent, ledgerProgressSummary, recordLedgerEvidence, renderPlanLedger } from "./plan-ledger.js";
import { evidenceCacheEligible, evidenceCacheFor, evidenceCacheKey, evidenceImplementationFingerprint, sqlRowExistenceShape, warehouseFingerprint } from "./evidence-cache.js";
import { exactSqlHash, gdrBankableResponse, gdrContextKey, gdrDecisionKey, gdrDeterministicResultShape, gdrPilotEnabled, gdrPlanBankFor, gdrSqlEligibility, schemaIdentityFromSqlResult, GDR_POLICY_VERSION } from "./gdr-plan-bank.js";
import { analystContextSchema, RUN_CANCELLED, type AnalystContext, type AnalystEvent } from "./pi-events.js";
import { canonicalArgsKey, normalizeLoopArgs } from "./pi-shared.js";
import { extractSqlSeasonLabels } from "./season-grammar.js";
import { createSkillInjectionTelemetry, loadSkillFamilyIndex, SKILL_INJECTION_TRACE } from "./skill-injection-telemetry.js";
import { compactRunPythonDomain, compactSqlExecDomain } from "./sql-context-slim.js";
export { canonicalArgsKey, normalizeLoopArgs } from "./pi-shared.js";
export { analystContextSchema } from "./pi-events.js";
export type { AnalystContext, AnalystEvent } from "./pi-events.js";

import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import {
    COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE,
    createCompositionGate,
    createFanoutGuard,
    createProviderRetryStormGuard,
    createSilenceWatchdog,
    retryHardCeilingMs,
    silenceWatchdogMs,
    userGuardError,
    buildCompositionGateRecord,
    LOOP_STOP_AFTER_INJECTIONS,
    SUBMIT_AUDIT_MAX_REJECTIONS,
    SUBMIT_AUDIT_LENIENCY_BUDGET_FRACTION,
    callCeilingLimits,
    buildLoopRecord,
    buildLoopStopRecord,
    buildCallCeilingRecord,
    buildCallCeilingStopRecord,
    loopArgsKey,
    POOL_FANOUT_HINT_AT,
    poolSignature,
    WEB_TOOLS,
    type CompositionGate,
} from "./pi-runtime-policy.js";
export {
    COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE,
    createCompositionGate,
    createFanoutGuard,
    createProviderRetryStormGuard,
    createSilenceWatchdog,
    retryHardCeilingMs,
    silenceWatchdogMs,
    userGuardError,
    flagAcknowledgedByOmissions,
} from "./pi-runtime-policy.js";
export type { CompositionGate } from "./pi-runtime-policy.js";
import { createSubmissionAuditState, createSubmissionPreAudit } from "./pi-submit-audit.js";
import { FALLBACK_LIMIT, TOOL_FALLBACK_TABLE, fallbackSql } from "./pi-fallback-sql.js";
import { composeCapSheetSubmission, composeDeterministicSubmission, createCapSheetFastPath, createDeterministicCompositionFastPath, leaderFastPathRequest, leaderFastPathSql } from "./fastpath.js";
import type { DeterministicCompositionFastPath } from "./fastpath.js";
import { auditGapsAreFatal, closeBridgeProcess, createTerminalOutcomeGate, normalizeAuditText, recordTerminalRunClosed, submissionAuditContentKey, terminalEventOutcome, terminalOutcomeMetrics, type TerminalOutcome } from "./pi-terminal.js";
export { auditGapsAreFatal, createTerminalOutcomeGate, submissionAuditContentKey, terminalOutcomeMetrics } from "./pi-terminal.js";
export type { TerminalOutcome } from "./pi-terminal.js";
const WORKSPACE_ARTIFACT_EXTENSIONS = new Set([".parquet", ".csv", ".json", ".md", ".png", ".tsv", ".txt"]);
const WORKSPACE_IGNORED_DIRS = new Set(["node_modules", "__pycache__"]);
const WORKSPACE_ARTIFACT_LIMIT = 40;
const TURN_END_STEER_MIN_CHARS = 240;
const SUBMIT_FORCE_REMAINING_MS = 60_000;
const WORKSPACE_MAX_DEPTH = 2;
const ABORT_GRACE_MS = 10_000;
const HARD_KILL_GRACE_MS = 5_000;
const ABANDON_SENTINEL = Symbol("abandon-sentinel");
const TRACE_RESULT_PREVIEW_CHARS = 4096;
type TracedResult = Pick<Extract<AnalystEvent, { type: "tool_result" }>, "result" | "result_sha256" | "result_bytes" | "result_truncated">;

function tracedResult(payload: unknown): TracedResult {
    try {
        const serialized = JSON.stringify(payload ?? null);
        return {
            result: serialized.slice(0, TRACE_RESULT_PREVIEW_CHARS),
            result_sha256: createHash("sha256").update(serialized).digest("hex"),
            result_bytes: serialized.length,
            ...(serialized.length > TRACE_RESULT_PREVIEW_CHARS ? { result_truncated: true } : {})
        };
    }
    catch {
        return {};
    }
}
const CODEMODE_STORE_ENTRY_TYPE = "codemode-store";
const CODEMODE_STORE_FILE = "codemode-store.json";
const CODEMODE_STORE_MAX_BYTES = 512 * 1024;

export function narratesSubmitAnswer(text: string): boolean {
    if (!/(^|[^\w])submit_answer([^\w]|$)/.test(text)) return false;
    const narrationForms = [
        /\*{1,2}submit_answer\*{1,2}/,
        /submit_answer\s*\(/,
        /\bcall(?:ing)?\s+submit_answer\b/i,
        /\bsubmit_answer\s+(tool|call|invocation)\b/i,
        /\b(?:the\s+)?submit_answer\s+(?:is\s+)?(?:not\s+found|unavailable|missing)\b/i,
        /^submit_answer\s*$/m,
    ];
    return narrationForms.some(re => re.test(text));
}

export function codemodeStoreSnapshot(branch: ReadonlyArray<{ type: string }>): Record<string, unknown> {
    const store = new Map<string, unknown>();
    for (const entry of branch) {
        if (!entry || typeof entry !== "object" || entry.type !== "custom")
            continue;
        const custom = entry as { customType?: string; data?: unknown };
        if (custom.customType !== CODEMODE_STORE_ENTRY_TYPE)
            continue;
        const data = objectValue(custom.data);
        if (!data)
            continue;
        if (Array.isArray(data.delete))
            for (const key of data.delete)
                if (typeof key === "string")
                    store.delete(key);
        const set = objectValue(data.set);
        if (!set)
            continue;
        for (const [key, value] of Object.entries(set))
            store.set(key, value);
    }
    return Object.fromEntries(store);
}

export function salvageDraftSubmission(snapshot: Record<string, unknown>): AnswerSubmission | undefined {
    let best: { text: string; anchors: [] }[] | undefined;
    let bestLen = 0;
    const candidates: unknown[] = [];
    for (const value of Object.values(snapshot)) {
        if (Array.isArray(value)) {
            candidates.push(value);
            continue;
        }
        const record = objectValue(value);
        if (!record)
            continue;
        for (const [nestedKey, nested] of Object.entries(record))
            if (Array.isArray(nested) && /block|answer|draft|submission|final/i.test(nestedKey))
                candidates.push(nested);
    }
    for (const value of candidates) {
        if (!Array.isArray(value) || value.length === 0 || value.length > 12)
            continue;
        const items = value.map(objectValue).filter((item): item is Record<string, unknown> => item !== undefined);
        if (items.length !== value.length || !items.every(item => typeof item.text === "string" && item.text.trim().length >= 40))
            continue;
        const total = items.reduce((n, item) => n + (item.text as string).trim().length, 0);
        if (total >= 200 && total > bestLen) {
            bestLen = total;
            best = items.map(item => ({ text: stripToolCallMarkup((item.text as string).trim()), anchors: [] as [] })).filter(block => block.text.length > 0);
        }
    }
    if (!best)
        return undefined;
    const artifacts = salvageDraftArtifacts(snapshot);
    return { blocks: best, host_notes: ["submission salvaged from the codemode store draft — the run ended before submit_answer completed"], ...(artifacts ? { artifacts } : {}) };
}

function salvageDraftArtifacts(snapshot: Record<string, unknown>): Record<string, unknown>[] | undefined {
    const out: Record<string, unknown>[] = [];
    const scan = (arr: unknown) => {
        if (!Array.isArray(arr) || arr.length === 0 || arr.length > 8)
            return;
        const items = arr.map(objectValue).filter((item): item is Record<string, unknown> => item !== undefined);
        if (items.length !== arr.length || !items.every(item => typeof item.kind === "string"))
            return;
        for (const item of items) {
            if (artifactRejectionReason(item) !== null)
                continue;
            if (!out.some(existing => JSON.stringify(existing) === JSON.stringify(item)))
                out.push(item);
        }
    };
    for (const value of Object.values(snapshot)) {
        if (Array.isArray(value)) {
            scan(value);
            continue;
        }
        const record = objectValue(value);
        if (!record)
            continue;
        for (const nested of Object.values(record)) {
            if (Array.isArray(nested))
                scan(nested);
            else
                scan([nested]);
        }
        if (typeof record.kind === "string")
            scan([record]);
    }
    return out.length > 0 ? out.slice(0, 4) : undefined;
}

const COMPOSE_MAX_CHARS = 8000;
const COMPOSE_PROCESS_RE = /^(?:(?:now|next|then|let me|i'll|i will|i am going to|i)\s+)*(?:run|query|call|use|invoke|fetch|pull|check|verify|compose|compile|submit|retry|proceed|continue|load|loading|gather|gathering|analyze|analyzing|evaluate|evaluating|inspect|inspecting|search|searching|start|starting|begin|beginning|understand|understanding|explore|exploring|examine|examining|look|looking|digging|map|mapping|figure out|work through)\b/i;
const COMPOSE_META_RE = /^(?:this|that)\s+is\s+(?:a|an)\s+[\w\s-]+\b(?:question|request|task)\s*[.!?]?\s*$/i;
const MACHINERY_INTENT_RE = /\blet me\b|\bi'll\b|\bi will\b|\bi need to\b|\bi'm going to\b|\bi am going to\b|\bi should\b|\bmy (?:plan|approach|next step)\b/i;

function narrationProcessFraction(text: string): number {
    const sentences = text.split(/(?<=[.!?])\s+|\n+/).map(sentence => sentence.trim()).filter(sentence => sentence.length > 0);
    if (sentences.length === 0)
        return 1;
    const processCount = sentences.filter(sentence => COMPOSE_PROCESS_RE.test(sentence) || COMPOSE_META_RE.test(sentence)).length;
    return processCount / sentences.length;
}

function narrationIsMachineryDominated(text: string): boolean {
    return narrationProcessFraction(text) >= 0.6 && MACHINERY_INTENT_RE.test(text);
}

function narrationFigureCount(text: string): number {
    return (text.match(/\b\d[\d,]*\.\d+\b|\b\d{2,}(?:\.\d+)?%?\b/g) ?? []).length;
}

export function narrationIsProcessOnly(text: string): boolean {
    const sentences = text.split(/(?<=[.!?])\s+|\n+/).map(sentence => sentence.trim()).filter(sentence => sentence.length > 0);
    if (sentences.length === 0)
        return true;
    return sentences.every(sentence => COMPOSE_PROCESS_RE.test(sentence) || COMPOSE_META_RE.test(sentence));
}

export function composeNarrationBlocks(assistantTextsNewestFirst: readonly string[]): string[] {
    const cleaned: { text: string; index: number; figures: number }[] = [];
    assistantTextsNewestFirst.forEach((raw, index) => {
        const text = stripMachineryNarrationText(stripToolCallMarkup(unwrapJsonEncodedBlockText(raw))).trim();
        if (text.length >= 120 && !narrationIsProcessOnly(text) && !narrationIsMachineryDominated(text))
            cleaned.push({ text, index, figures: narrationFigureCount(text) });
    });
    if (cleaned.length === 0)
        return [];
    const substantive = cleaned.filter(entry => entry.figures >= 2 || (entry.text.length >= 400 && !narrationIsProcessOnly(entry.text)));
    const pool = substantive.length > 0 ? substantive : [cleaned[0]];
    const richestFirst = [...pool].sort((a, b) => b.figures - a.figures || b.text.length - a.text.length);
    const picked: typeof richestFirst = [];
    for (const entry of richestFirst) {
        if (picked.length >= 3)
            break;
        if (picked.some(existing => existing.text.includes(entry.text) || entry.text.includes(existing.text) && existing.figures >= entry.figures))
            continue;
        picked.push(entry);
    }
    const chronological = [...picked].sort((a, b) => b.index - a.index);
    const blocks: string[] = [];
    let total = 0;
    for (const entry of chronological) {
        if (total >= COMPOSE_MAX_CHARS)
            break;
        const slice = entry.text.slice(0, COMPOSE_MAX_CHARS - total);
        blocks.push(slice);
        total += slice.length;
    }
    return blocks;
}

export function salvageNarrationSubmission(messages: ReadonlyArray<{ role: string; content?: unknown }>, validate?: (input: unknown) => AnswerSubmission | undefined): AnswerSubmission | undefined {
    const successful = validate ? validateSuccessfulTranscriptSubmission(messages, validate) : undefined;
    if (successful) return successful;
    const assistantTexts: string[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message.role !== "assistant" || !Array.isArray(message.content))
            continue;
        const text = (message.content as { type: string; text?: string }[])
            .filter(block => block.type === "text" && typeof block.text === "string")
            .map(block => block.text as string)
            .join("")
            .trim();
        if (text)
            assistantTexts.push(text);
    }
    if (validate) {
        for (const text of assistantTexts) {
            const payload = extractNarratedSubmissionPayload(text);
            if (payload === undefined)
                continue;
            const validated = validate(payload);
            if (validated)
                return { ...validated, host_notes: [...(validated.host_notes ?? []), "submission recovered from a narrated submit_answer payload — the model wrote the call as text instead of invoking the tool"] };
            const obj = objectValue(payload);
            if (obj && Array.isArray(obj.blocks)) {
                const stripped = { ...obj, blocks: obj.blocks.map(block => ({ text: String(objectValue(block)?.text ?? "") })) };
                const salvaged = validate(stripped);
                if (salvaged)
                    return { ...salvaged, host_notes: [...(salvaged.host_notes ?? []), "submission recovered from a narrated submit_answer payload with anchors dropped — the model wrote the call as text instead of invoking the tool"] };
            }
        }
    }
    const composed = composeNarrationBlocks(assistantTexts);
    if (composed.length > 0)
        return { blocks: composed.map(text => ({ text, anchors: [] as [] })), host_notes: ["submission composed from the run's narration — the run ended before submit_answer completed"] };
    return undefined;
}


export function salvageSubmissionSource(
    snapshot: Record<string, unknown>,
    messages: ReadonlyArray<{ role: string; content?: unknown }>,
    validate?: (input: unknown) => AnswerSubmission | undefined
): { submission: AnswerSubmission; drafted: boolean } | undefined {
    const successful = validate ? validateSuccessfulTranscriptSubmission(messages, validate) : undefined;
    const drafted = successful ? undefined : salvageDraftSubmission(snapshot);
    if (drafted) return { submission: drafted, drafted: true };
    const narrated = successful ?? salvageNarrationSubmission(messages, validate);
    if (narrated) return { submission: narrated, drafted: false };
    return undefined;
}

function readStoredSnapshot(dir: string): Record<string, unknown> | undefined {
    try {
        const value: unknown = JSON.parse(readFileSync(join(dir, CODEMODE_STORE_FILE), "utf8"));
        const snapshot = objectValue(value);
        return snapshot && Object.keys(snapshot).length > 0 ? snapshot : undefined;
    }
    catch {
        return undefined;
    }
}

function persistStoreSnapshot(dir: string, snapshot: Record<string, unknown>): void {
    try {
        const path = join(dir, CODEMODE_STORE_FILE);
        if (Object.keys(snapshot).length === 0) {
            if (existsSync(path))
                unlinkSync(path);
            return;
        }
        const json = JSON.stringify(snapshot);
        if (json.length > CODEMODE_STORE_MAX_BYTES)
            return;
        writeFileSync(path, json);
    }
    catch {
    }
}

export function createRunLifecycle() {
    const counts = { tool_calls: 0, provider_retries: 0, provider_retry_failures: 0 };
    const terminalCounts = { terminal_events: 0, duplicate_terminal_events: 0 };
    let terminalOutcome: TerminalOutcome | undefined;
    return {
        observe(event: AnalystEvent) {
            if (event.type === "tool_call") {
                counts.tool_calls += 1;
                if ((event as { name?: string }).name === "provider_retry")
                    counts.provider_retries += 1;
            }
            if (event.type === "tool_result"
                && (event as { name?: string }).name === "provider_retry"
                && (event as { status?: string }).status === "fail")
                counts.provider_retry_failures += 1;
            const outcome = terminalEventOutcome(event);
            if (outcome) {
                terminalCounts.terminal_events += 1;
                if (terminalOutcome)
                    terminalCounts.duplicate_terminal_events += 1;
                else
                    terminalOutcome = outcome;
            }
        },
        counts,
        terminalCounts,
        get terminalOutcome() {
            return terminalOutcome;
        },
    };
}

export function analystEventFrom(event: AgentSessionEvent): AnalystEvent | undefined {
    if (event.type === "message_update" && event.assistantMessageEvent.type === "thinking_delta")
        return { type: "reasoning", text: event.assistantMessageEvent.delta };
    if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta")
        return undefined;
    if (event.type === "auto_retry_start")
        return { type: "tool_call", name: "provider_retry" };
    if (event.type === "auto_retry_end")
        return { type: "tool_result", name: "provider_retry", status: event.success ? "ok" : "fail", error: event.finalError };
    return undefined;
}

export type WorkspaceArtifact = {
    path: string;
    bytes: number;
};

function walkWorkspaceArtifacts(dir: string, prefix: string, depth: number, out: WorkspaceArtifact[]): void {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const entry of entries) {
        if (entry.name.startsWith("."))
            continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!WORKSPACE_IGNORED_DIRS.has(entry.name) && depth < WORKSPACE_MAX_DEPTH)
                walkWorkspaceArtifacts(fullPath, rel, depth + 1, out);
            continue;
        }
        if (!entry.isFile() || !WORKSPACE_ARTIFACT_EXTENSIONS.has(extname(entry.name).toLowerCase()))
            continue;
        try {
            out.push({ path: rel, bytes: statSync(fullPath).size });
        }
        catch {
        }
    }
}

export function listWorkspaceArtifacts(cwd: string): WorkspaceArtifact[] {
    if (!cwd)
        return [];
    const items: WorkspaceArtifact[] = [];
    walkWorkspaceArtifacts(cwd, "", 0, items);
    items.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return items.slice(0, WORKSPACE_ARTIFACT_LIMIT);
}

function tracedCompile<T extends { name: string; execute: unknown }>(tool: T, emit: (event: { type: "tool_call"; name: string; args: unknown } | { type: "tool_result"; name: string; status: "ok" | "fail"; error?: string }) => void): T {
    const execute = tool.execute as (...args: unknown[]) => Promise<unknown>;
    return {
        ...tool,
        execute: async (...args: unknown[]) => {
            emit({ type: "tool_call", name: tool.name, args: { title: typeof (args[1] as { title?: unknown })?.title === "string" ? (args[1] as { title: string }).title.slice(0, 120) : undefined } });
            try {
                const result = await execute(...args);
                const text = JSON.stringify(result) ?? "";
                const failed = /rejected|unavailable/i.test(text.slice(0, 400));
                emit({ type: "tool_result", name: tool.name, status: failed ? "fail" : "ok", ...(failed ? { error: "Compile rejected" } : {}) });
                return result;
            } catch (error) {
                emit({ type: "tool_result", name: tool.name, status: "fail", error: error instanceof Error ? error.message.slice(0, 200) : "Compile failed" });
                throw error;
            }
        },
    } as T;
}

export function slimSqlExecContextText(toolName: string, domain: Record<string, unknown>): string {
    if (toolName === "sql_exec")
        return JSON.stringify(compactSqlExecDomain(domain));
    if (toolName === "run_python")
        return JSON.stringify(compactRunPythonDomain(domain));
    return JSON.stringify(domain);
}

export function slimRepeatResult(prior: SourceRecord, notice: string) {
    const full = sourceResult(prior);
    const base = (full.structuredContent && typeof full.structuredContent === "object"
        ? { ...(full.structuredContent as Record<string, unknown>) }
        : { ref: prior.ref, tool: prior.tool }) as Record<string, unknown>;
    base.result = notice;
    const priorResponse = prior.response && typeof prior.response === "object"
        ? (prior.response as { content?: unknown }).content
        : undefined;
    const priorText = Array.isArray(priorResponse)
        ? priorResponse.map(block => (block && typeof block === "object" && (block as { type?: string }).type === "text")
            ? String((block as { text?: string }).text ?? "")
            : "").join("")
        : "";
    const text = priorText && !priorText.startsWith("[compacted tool result")
        ? `${notice}\n\nreplayed rows from the cached result:\n${priorText}`
        : notice;
    return {
        ...full,
        content: [{ type: "text" as const, text }],
        structuredContent: base as typeof full.structuredContent
    };
}

const SQL_TABLE_TOKEN_RE = /\b(?:silver|gold|bronze)_[a-z0-9_]+\b/gi;

export function seasonCoverageNote(sql: string, inventory: { tables: Record<string, { key_column?: string; seasons: Record<string, number> }> } | null): string | undefined {
    if (!inventory)
        return undefined;
    const tables = [...new Set((sql.match(SQL_TABLE_TOKEN_RE) ?? []).map(token => token.toLowerCase()))]
        .filter(token => inventory.tables[token]?.seasons);
    if (tables.length === 0)
        return undefined;
    const labels = new Set<string>();
    for (const label of extractSqlSeasonLabels(sql))
        labels.add(label);
    if (labels.size === 0)
        return undefined;
    const parts: string[] = [];
    for (const table of tables) {
        const seasons = inventory.tables[table].seasons;
        const present = [...labels].filter(label => seasons[label] !== undefined);
        const absent = [...labels].filter(label => seasons[label] === undefined);
        const known = Object.keys(seasons).sort();
        const span = known.length ? `${known[0]}..${known[known.length - 1]}` : "none";
        if (present.length > 0)
            parts.push(`${table} DOES carry ${present.map(label => `${label} (${seasons[label]} rows)`).join(", ")} — zero rows means your other filters matched nothing, not a coverage gap: fix the filters (column names, enum values, team-key form), never substitute a different season`);
        if (absent.length > 0)
            parts.push(`${table} genuinely lacks ${absent.join(", ")} (coverage ${span}) — that season is absent regardless of filters`);
    }
    return parts.length ? parts.join(". ") : undefined;
}

export function coverageNoteForResult(toolName: string, args: unknown, domain: Record<string, unknown> | null | undefined): string | undefined {
    if (toolName !== "sql_exec" || !domain || !Array.isArray(domain.rows) || (domain.rows as unknown[]).length !== 0)
        return undefined;
    const sqlArg = objectValue((args as unknown[])?.[1])?.sql;
    const sqlText = typeof sqlArg === "string" ? sqlArg : "";
    return sqlText ? seasonCoverageNote(sqlText, loadWarehouseInventory()) : undefined;
}

export function slimSchemaHint(hint: Record<string, unknown>, hintedTables: Set<string>): boolean {
    const refd = hint.referenced_tables;
    if (!refd || typeof refd !== "object" || Array.isArray(refd))
        return false;
    const entries = Object.entries(refd as Record<string, unknown>);
    const fresh: Record<string, unknown> = {};
    const already: string[] = [];
    for (const [tbl, cols] of entries) {
        if (hintedTables.has(tbl))
            already.push(tbl);
        else
            fresh[tbl] = cols;
    }
    for (const tbl of Object.keys(fresh))
        hintedTables.add(tbl);
    if (already.length === 0)
        return false;
    if (Object.keys(fresh).length > 0)
        hint.referenced_tables = fresh;
    else
        delete hint.referenced_tables;
    const consts = hint.table_constants;
    if (consts && typeof consts === "object" && !Array.isArray(consts)) {
        const freshConsts: Record<string, unknown> = {};
        for (const [tbl, val] of Object.entries(consts as Record<string, unknown>))
            if (tbl in fresh)
                freshConsts[tbl] = val;
        if (Object.keys(freshConsts).length > 0)
            hint.table_constants = freshConsts;
        else
            delete hint.table_constants;
    }
    hint.columns_already_in_context = `the full column lists for ${already.join(", ")} were already injected earlier in this run and never change — reuse them from the earlier hint instead of expecting them here`;
    return true;
}

function messageTextChars(m: any): number {
    const content = m?.content;
    if (typeof content === "string")
        return content.length;
    if (Array.isArray(content))
        return content.reduce((acc: number, c: any) => acc + (typeof c?.text === "string" ? c.text.length : 0), 0);
    return 0;
}

function generationChars(allMessages: any[], generated: any): { inputChars: number; outputChars: number } {
    let inputChars = 0;
    for (const m of allMessages) {
        if (m === generated)
            continue;
        inputChars += messageTextChars(m);
    }
    return { inputChars, outputChars: messageTextChars(generated) };
}

type AnalystDeps = {
    resolveRuntime?: typeof resolvedRuntime;
    connectTools?: (options: PythonToolsOptions) => ReturnType<typeof connectPythonTools>;
    abortGraceMs?: number;
    budgetNudgeDelayMs?: number;
    retryTimeBudgetMs?: number;
    silenceWatchdogMs?: number;
    bridgeCloseTimeoutMs?: number;
    createSession?: typeof createAnalystSession;
};

const PRIOR_SUBMISSION_ITEM_LIMIT = 24;
const PRIOR_SUBMISSION_TEXT_CHARS = 500;
const PRIOR_SUBMISSIONS_CHARS = 12000;

function compactArtifactValue(value: unknown, depth: number): unknown {
    if (Array.isArray(value)) {
        const items = value.slice(0, PRIOR_SUBMISSION_ITEM_LIMIT).map(item => compactArtifactValue(item, depth + 1));
        if (value.length > PRIOR_SUBMISSION_ITEM_LIMIT)
            items.push(`…${value.length - PRIOR_SUBMISSION_ITEM_LIMIT} more`);
        return items;
    }
    const obj = objectValue(value);
    if (obj) {
        if (depth >= 5)
            return "[object]";
        return Object.fromEntries(Object.entries(obj).map(([key, item]) => [key, compactArtifactValue(item, depth + 1)]));
    }
    if (typeof value === "string" && value.length > PRIOR_SUBMISSION_TEXT_CHARS)
        return value.slice(0, PRIOR_SUBMISSION_TEXT_CHARS) + "…";
    return value;
}

export function compactPriorSubmissions(submissions: ReadonlyArray<{ run_id: string; submission: AnswerSubmission }>) {
    const out: Record<string, unknown>[] = [];
    let budget = PRIOR_SUBMISSIONS_CHARS;
    for (const { run_id, submission } of [...submissions].slice(-8).reverse()) {
        const entry: Record<string, unknown> = {
            run_id,
            blocks: submission.blocks.map(block => ({
                text: block.text.length > PRIOR_SUBMISSION_TEXT_CHARS ? block.text.slice(0, PRIOR_SUBMISSION_TEXT_CHARS) + "…" : block.text,
                ...(block.anchors?.length ? { anchors: block.anchors } : {})
            }))
        };
        if (submission.artifacts?.length)
            entry.artifacts = submission.artifacts.map(artifact => compactArtifactValue(artifact, 0));
        const size = JSON.stringify(entry).length;
        if (out.length > 0 && size > budget)
            break;
        out.push(entry);
        budget -= size;
    }
    return out;
}

function sourceSummary(record: SourceRecord) {
    return sourceEvidenceCard(record);
}

const RATE_LIMIT_EVIDENCE = /(rate.?limit|too many (tokens|requests)|token[s]? per minute|\b429\b|quota exceeded|token_quota)/i;

export function isRateLimitEvidence(text: string): boolean {
    return RATE_LIMIT_EVIDENCE.test(text);
}

export function classifyFailureKind(kind: string, error: unknown, session: { messages: ReadonlyArray<{ role?: unknown; errorMessage?: unknown }> } | null | undefined, extraEvidence?: string): string {
    if (kind !== "model")
        return kind;
    const parts: string[] = [error instanceof Error ? error.message : String(error ?? "")];
    if (extraEvidence)
        parts.push(extraEvidence);
    if (session) {
        for (const message of session.messages) {
            if (message.role === "assistant" && typeof message.errorMessage === "string")
                parts.push(message.errorMessage);
        }
    }
    return parts.some(part => isRateLimitEvidence(part)) ? "quota" : kind;
}

function safeFailureMessage(kind: string, error: unknown, apiKey?: string): string {
    const raw = error instanceof Error ? error.message : String(error ?? "");
    let sanitized = raw.trim();
    if (apiKey && apiKey.length >= 4)
        sanitized = sanitized.split(apiKey).join("[redacted]");
    sanitized = sanitized
        .replace(/\b(Bearer\s+|sk-|gsk_|AIza|xai-|key-)[^\s"']+/gi, "[redacted]")
        .replace(/\s+/g, " ")
        .slice(0, 240);
    return sanitized ? `Dime ${kind} failed: ${sanitized}` : `Dime ${kind} failed.`;
}

function toHistoryMessages(history: AnalystContext["history"], model: { api: AssistantMessage["api"]; provider: string; id: string; compat?: object }): Message[] {
    const replayThinking = !!(model.compat && (("requiresReasoningContentOnAssistantMessages" in model.compat && model.compat.requiresReasoningContentOnAssistantMessages) || ("requiresThinkingAsText" in model.compat && model.compat.requiresThinkingAsText)));
    return history.map(turn => {
        if (turn.role === "user")
            return { role: "user", content: turn.content, timestamp: Date.now() };
        const content: AssistantMessage["content"] = [];
        if (replayThinking)
            content.push({ type: "thinking", thinking: turn.reasoning?.trim() || "Reasoning was not retained for this earlier turn.", thinkingSignature: "reasoning_content" });
        content.push({ type: "text", text: turn.content });
        return {
            role: "assistant", content, api: model.api, provider: model.provider, model: model.id,
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: "stop", timestamp: Date.now()
        };
    });
}

const CONSECUTIVE_FAILURE_LIMIT = 5;

function buildBreakerRecord(
    toolName: string,
    callId: string,
    failures: number,
    lastError?: string
) {
    const error = `${toolName} disabled for this run after ${failures} consecutive failed calls`;
    const payload = {
        ok: false,
        circuit_open: true,
        error,
        summary: `${toolName} failed ${failures} calls in a row; it is blocked for the rest of this run.`,
        ...(lastError ? { last_error: lastError } : {}),
        recovery_hint: "Repeated failures mean a data or source limitation, not a transient error. Move on: answer from warehouse tools (sql_exec, run_python, domain tools), note the gap, or call submit_answer with what you have.",
        next_actions: ["Use a different tool", "Note the data gap in the answer", "Call submit_answer"]
    };
    const record: SourceRecord = {
        ref: `breaker_${failures}_${toolName.replace(/[^a-zA-Z0-9_]/g, "_")}`,
        callId,
        tool: toolName as SourceRecord["tool"],
        response: {
            isError: true,
            structuredContent: payload,
            content: [{ type: "text", text: JSON.stringify(payload) }]
        }
    };
    return { record, payload };
}

const SQL_STEER_SKIP_TOOLS = new Set(["sql_exec", "run_python", "web_search", "web_fetch", "warehouse_schema", "get_warehouse_freshness", "load_skill", "run_status"]);
const DATA_PULL_TOOLS = new Set(["sql_exec", "run_python"]);
const DATA_PULL_SYNTH_AT = 12;

function wrapBridgeTools(
    tools: Awaited<ReturnType<typeof connectPythonTools>>["tools"],
    results: Map<string, SourceRecord>,
    emit: (event: AnalystEvent) => void,
    tracker: RunStatusTracker,
    stopRun: (reason: string) => void,
    question?: string,
    compositionGate?: CompositionGate,
    evidenceCacheContext?: { cachePath?: string; warehousePath?: string; gdrBankPath?: string },
    observeResult?: (toolName: string, toolArgs: unknown, domain: unknown, failed: boolean, ref: string | undefined) => void
) {
    const traceResults = Boolean(process.env.DIME_TRACE_TOOL_RESULTS);
    const callCounts = new Map<string, { count: number; lastRef?: string; lastSuccessRef?: string; lastError?: string; blocked?: number; intercepted?: number }>();
    const zeroRowShapeIndex = new Map<string, { keys: Set<string>; refs: string[]; intercepted: number }>();
    let sqlInterceptions = 0;
    let stormFired = false;
    const sqlInterceptionNotice = () => {
        if (stormFired || sqlInterceptions < 6)
            return "";
        stormFired = true;
        const notice = " You have re-issued already-answered queries repeatedly this run — the data you need is already in the refs in context; analysis goes in run_python, delivery goes in submit_answer. Further duplicate queries will be rejected.";
        emit({ type: "tool_call", name: "dupe_storm_steer", args: { interceptions: sqlInterceptions } });
        emit({ type: "tool_result", name: "dupe_storm_steer", status: "ok" });
        return notice;
    };
    const toolTotals = new Map<string, number>();
    const fanoutGuard = createFanoutGuard();
    let dataPulls = 0;
    const repeatedToolSteered = new Set<string>();
    const lastErrors = new Map<string, { error: string; count: number }>();
    const failStreaks = new Map<string, number>();
    const tripped = new Set<string>();
    const hintedSchemaTables = new Set<string>();
    const gdrBank = gdrPilotEnabled() ? gdrPlanBankFor(evidenceCacheContext?.gdrBankPath) : undefined;
    const gdrImplementation = gdrBank ? evidenceImplementationFingerprint() : undefined;
    const poolSigs = new Map<string, Set<string>>();
    const poolSteered = new Set<string>();
    let capWarehouseSteered = false;
    const namedToolSteered = new Set<string>();
    const capAsk = isCapAsk(question);
    const dataAsk = isDataAsk(question);
    const sqlExecTool = tools.find(t => t.name === "sql_exec");
    const namedToolSqlSteer = async (tool: { name: string }, domain: Record<string, unknown>, result: { content?: unknown }, reason: "failed" | "no_rows", toolArgs: unknown, callArgs: readonly unknown[]) => {
        if (namedToolSteered.has(tool.name) || SQL_STEER_SKIP_TOOLS.has(tool.name))
            return false;
        namedToolSteered.add(tool.name);
        domain.named_tool_steer = reason === "failed"
            ? `${tool.name} failed for this ask. The warehouse usually covers this class directly: run sql_exec over silver_hist_player_seasons (per-player season rows — _season, player_name, team_abbreviation, age, gp, min, pts/reb/ast/stl/blk/tov per game, fg3_pct, ts_pct, usg_pct, off/def/net_rating, pie), silver_hist_team_seasons (team rows with *_rank league ranks), or the draft tables silver_draft_boards, silver_draft_value_curve, silver_future_picks and silver_hist_draft for prospect/pick asks — applying the stated season and pool filter. Scouting, percentile, comp, fit and draft-board asks resolve there instead of through this named tool.`
            : `${tool.name} returned no rows for this ask — a coverage gap, not necessarily an empty answer. The warehouse usually covers this class directly: run sql_exec over silver_hist_player_seasons (per-player season rows — _season, player_name, team_abbreviation, age, gp, min, pts/reb/ast/stl/blk/tov per game, fg3_pct, ts_pct, usg_pct, off/def/net_rating, pie), silver_hist_team_seasons (team rows with *_rank league ranks), or the draft tables silver_draft_boards, silver_draft_value_curve, silver_future_picks and silver_hist_draft for prospect/pick asks — applying the stated season and pool filter.`;
        const spec = TOOL_FALLBACK_TABLE[tool.name];
        const sql = spec ? fallbackSql(spec, toolArgs) : null;
        if (sql && sqlExecTool) {
            emit({ type: "tool_call", name: "named_tool_sql_fallback", args: { tool: tool.name, table: spec!.table, sql } });
            try {
                const fb = await sqlExecTool.execute(`fb_${tool.name}_${tracker.toolCalls}`, { sql }, callArgs[2] as never, callArgs[3] as never, callArgs[4] as never);
                const fbDomain = objectValue((fb?.structuredContent as Record<string, unknown> | undefined)?.result);
                const fbRows = Array.isArray(fbDomain?.rows) ? (fbDomain.rows as unknown[]) : [];
                if (fbRows.length > 0) {
                    domain.warehouse_fallback = {
                        table: spec!.table,
                        sql,
                        rows: fbRows.slice(0, FALLBACK_LIMIT),
                        note: `${tool.name} ${reason === "failed" ? "failed" : "returned no rows"} — these warehouse rows answer the ask directly. Build the answer from them (and further sql_exec over this table for aggregates/percentiles) instead of retrying the named tool.`,
                    };
                }
                emit({ type: "tool_result", name: "named_tool_sql_fallback", status: fbRows.length > 0 ? "ok" : "fail", rows: fbRows.length });
            }
            catch {
                emit({ type: "tool_result", name: "named_tool_sql_fallback", status: "fail", error: "fallback query failed" });
            }
        }
        result.content = [{ type: "text", text: slimSqlExecContextText(tool.name, domain) }];
        emit({ type: "tool_call", name: "named_tool_sql_steer", args: { tool: tool.name, reason, fallback: Boolean(domain.warehouse_fallback) } });
        emit({ type: "tool_result", name: "named_tool_sql_steer", status: "ok" });
        return true;
    };
    return tools.map(tool => ({
        ...tool,
        async execute(...args: Parameters<typeof tool.execute>) {
            tracker.toolCalls += 1;
            emit({ type: "tool_call", name: tool.name, args: args[1] });
            const callId = typeof args[0] === "string" && args[0] ? args[0] : `call_${tracker.toolCalls}`;
            if (compositionGate && compositionGate.recordDataCall() === "block") {
                const { record, payload } = buildCompositionGateRecord(tool.name, callId);
                results.set(record.ref, record);
                emit({ type: "source", record });
                emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("gate"), guard: "gate", ...(traceResults ? tracedResult(payload) : {}) });
                return sourceResult(record);
            }
            const ceiling = callCeilingLimits();
            if (tracker.toolCalls >= ceiling.stop) {
                const { record, payload } = buildCallCeilingStopRecord(tool.name, callId, tracker.toolCalls);
                results.set(record.ref, record);
                emit({ type: "source", record });
                emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("ceiling_stop"), guard: "ceiling_stop", ...(traceResults ? tracedResult(payload) : {}) });
                stopRun(payload.error);
                return sourceResult(record);
            }
            if (tracker.toolCalls === ceiling.warn) {
                const { record, payload } = buildCallCeilingRecord(tool.name, callId, tracker.toolCalls);
                results.set(record.ref, record);
                emit({ type: "source", record });
                emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("ceiling"), guard: "ceiling", ...(traceResults ? tracedResult(payload) : {}) });
                return sourceResult(record);
            }
            if (tripped.has(tool.name)) {
                const { record, payload } = buildBreakerRecord(tool.name, callId, failStreaks.get(tool.name) ?? 0, lastErrors.get(tool.name)?.error);
                results.set(record.ref, record);
                emit({ type: "source", record });
                emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("breaker"), guard: "breaker", ...(traceResults ? tracedResult(payload) : {}) });
                return sourceResult(record);
            }
            const key = loopArgsKey(tool.name, args[1]);
            const entry = callCounts.get(key) ?? { count: 0 };
            entry.count += 1;
            callCounts.set(key, entry);
            if (entry.count >= (tool.name === "run_status" ? 3 : 2)) {
                if (entry.lastSuccessRef) {
                    const prior = results.get(entry.lastSuccessRef);
                    if (prior) {
                        entry.intercepted = (entry.intercepted ?? 0) + 1;
                        let stormNotice = "";
                        if (tool.name === "sql_exec") {
                            sqlInterceptions += 1;
                            stormNotice = sqlInterceptionNotice();
                        }
                        if (entry.intercepted === 1) {
                            const notice = `reused result of ${entry.lastSuccessRef} — this identical call already ran and the data is unchanged; do not send it again: reuse ref ${entry.lastSuccessRef}, change the arguments, switch tools, or call submit_answer.${stormNotice}`;
                            emit({ type: "tool_result", name: tool.name, status: "ok", result: notice });
                            return slimRepeatResult(prior, notice);
                        }
                        entry.blocked = (entry.blocked ?? 0) + 1;
                        if (entry.blocked > LOOP_STOP_AFTER_INJECTIONS) {
                            const { record, payload } = buildLoopStopRecord(tool.name, callId, entry.count);
                            results.set(record.ref, record);
                            emit({ type: "source", record });
                            emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("repeat_stop"), guard: "repeat_stop", ...(traceResults ? tracedResult(payload) : {}) });
                            stopRun(payload.error);
                            return sourceResult(record);
                        }
                        const error = `STOP re-issuing this query. The data is already in your context as ${entry.lastSuccessRef}. Your next action must be one of: run_python analysis over the fetched rows, a DIFFERENT sql_exec query, or submit_answer.${stormNotice}`;
                        const parsedArgs = objectValue(args[1]);
                        const payload = {
                            ok: false,
                            loop_detected: true,
                            repeat_interception: true,
                            reused_ref: entry.lastSuccessRef,
                            evidence_card: sourceEvidenceCard(prior),
                            error,
                            summary: error,
                            args: parsedArgs ? JSON.parse(canonicalArgsKey(parsedArgs)) : {},
                            recovery_hint: `The rows you need are already in context as ${entry.lastSuccessRef}; if they were compacted out of context, hydrate the full result with tools.read_source({ref: "${entry.lastSuccessRef}"}) inside codemode — never re-issue this call. Analyze the rows with run_python or deliver with submit_answer.`,
                            next_actions: ["run_python over the fetched rows", "a different sql_exec query", "submit_answer"]
                        };
                        const record: SourceRecord = {
                            ref: `dupe_${entry.count}_${tool.name.replace(/[^a-zA-Z0-9_]/g, "_")}`,
                            callId,
                            tool: tool.name as SourceRecord["tool"],
                            ...(parsedArgs ? { args: parsedArgs } : {}),
                            response: {
                                isError: true,
                                structuredContent: payload,
                                content: [{ type: "text", text: JSON.stringify(payload) }]
                            }
                        };
                        results.set(record.ref, record);
                        emit({ type: "source", record });
                        emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("repeat"), guard: "repeat", ...(traceResults ? tracedResult(payload) : {}) });
                        return sourceResult(record);
                    }
                }
                entry.blocked = (entry.blocked ?? 0) + 1;
                if (entry.blocked > LOOP_STOP_AFTER_INJECTIONS) {
                    const { record, payload } = buildLoopStopRecord(tool.name, callId, entry.count);
                    results.set(record.ref, record);
                    emit({ type: "source", record });
                    emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("repeat_stop"), guard: "repeat_stop", ...(traceResults ? tracedResult(payload) : {}) });
                    stopRun(payload.error);
                    return sourceResult(record);
                }
                const { record, payload } = buildLoopRecord(tool.name, callId, entry.count, args[1], entry.lastRef, entry.lastError);
                results.set(record.ref, record);
                emit({ type: "source", record });
                emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("repeat"), guard: "repeat", ...(traceResults ? tracedResult(payload) : {}) });
                return sourceResult(record);
            }
            const sqlArgs = objectValue(args[1]);
            const rowShape = tool.name === "sql_exec" && typeof sqlArgs?.sql === "string" ? sqlRowExistenceShape(sqlArgs.sql) : undefined;
            if (rowShape) {
                const shape = zeroRowShapeIndex.get(rowShape);
                if (shape && shape.keys.size > 0 && !shape.keys.has(key)) {
                    shape.intercepted += 1;
                    sqlInterceptions += 1;
                    const stormNotice = sqlInterceptionNotice();
                    const shapeCount = shape.keys.size + shape.intercepted;
                    if (shape.intercepted > LOOP_STOP_AFTER_INJECTIONS) {
                        const { record, payload } = buildLoopStopRecord(tool.name, callId, shapeCount);
                        results.set(record.ref, record);
                        emit({ type: "source", record });
                        emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("repeat_stop"), guard: "repeat_stop", ...(traceResults ? tracedResult(payload) : {}) });
                        stopRun(payload.error);
                        return sourceResult(record);
                    }
                    const { record, payload } = buildLoopRecord(tool.name, callId, shapeCount, args[1], shape.refs.at(-1), undefined, {
                        zeroRowShape: true,
                        priorRefs: shape.refs,
                        shapeCount,
                        shapeToken: rowShape.replace(/[^a-zA-Z0-9]/g, "").slice(-16)
                    });
                    if (stormNotice) {
                        payload.error += stormNotice;
                        payload.summary += stormNotice;
                        record.response.structuredContent = payload;
                        record.response.content = [{ type: "text", text: JSON.stringify(payload) }];
                    }
                    results.set(record.ref, record);
                    emit({ type: "source", record });
                    emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("repeat"), guard: "repeat", ...(traceResults ? tracedResult(payload) : {}) });
                    return sourceResult(record);
                }
            }
            const fanout = fanoutGuard.check(tool.name);
            if (fanout.blocked) {
                const spec = TOOL_FALLBACK_TABLE[tool.name];
                const sweep = spec
                    ? `one sql_exec over ${spec.table} with the sweep dimension in WHERE/GROUP BY returns the whole frame in a single round trip`
                    : "one sql_exec over the relevant silver table with the sweep dimension in WHERE/GROUP BY returns the whole frame in a single round trip";
                const error = `${tool.name} fan-out blocked at ${fanout.count} calls this run — the ask was being answered one slice per call. Further ${tool.name} calls are rejected for the rest of this run: ${sweep}; rows already fetched are in your context refs — synthesize them with run_python, or finish with submit_answer.`;
                const parsedArgs = objectValue(args[1]);
                const payload = {
                    ok: false,
                    loop_detected: true,
                    fanout_blocked: true,
                    error,
                    summary: error,
                    args: parsedArgs ? JSON.parse(canonicalArgsKey(parsedArgs)) : {},
                    recovery_hint: sweep,
                    next_actions: ["one sql_exec sweep query", "run_python over fetched refs", "submit_answer"]
                };
                const record: SourceRecord = {
                    ref: `fanout_${fanout.count}_${tool.name.replace(/[^a-zA-Z0-9_]/g, "_")}`,
                    callId,
                    tool: tool.name as SourceRecord["tool"],
                    ...(parsedArgs ? { args: parsedArgs } : {}),
                    response: {
                        isError: true,
                        structuredContent: payload,
                        content: [{ type: "text", text: JSON.stringify(payload) }]
                    }
                };
                results.set(record.ref, record);
                emit({ type: "source", record });
                emit({ type: "tool_call", name: "fanout_block", args: { tool: tool.name, count: fanout.count } });
                emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("fanout"), guard: "fanout", ...(traceResults ? tracedResult(payload) : {}) });
                return sourceResult(record);
            }
            const cacheStore = evidenceCacheFor(evidenceCacheContext?.cachePath);
            const needsWarehouseRevision = cacheStore !== undefined || (gdrBank !== undefined && tool.name === "sql_exec");
            const cacheRev = needsWarehouseRevision ? warehouseFingerprint(evidenceCacheContext?.warehousePath) : undefined;
            const cacheable = cacheStore !== undefined && cacheRev !== undefined && evidenceCacheEligible(tool.name)
                ? { store: cacheStore, rev: cacheRev, key: evidenceCacheKey(cacheRev, tool.name, key) }
                : undefined;
            let gdrCandidate: { sql: string; queryHash: string; contextKey: string; warehouseIdentity: string; implementationIdentity: string } | undefined;
            if (gdrBank && gdrImplementation && cacheRev && tool.name === "sql_exec") {
                const sqlArgs = objectValue(args[1]);
                const sql = sqlArgs?.sql;
                const exactArgs = sqlArgs !== undefined && Object.keys(sqlArgs).every(name => name === "sql");
                if (exactArgs && gdrSqlEligibility(sql).eligible && typeof sql === "string") {
                    const queryHash = exactSqlHash(sql);
                    const contextKey = gdrContextKey(queryHash, cacheRev, gdrImplementation);
                    gdrCandidate = { sql, queryHash, contextKey, warehouseIdentity: cacheRev, implementationIdentity: gdrImplementation };
                    const schemaFingerprint = gdrBank.lookupSchemaFingerprint(contextKey);
                    if (schemaFingerprint) {
                        const decisionKey = gdrDecisionKey(queryHash, schemaFingerprint, cacheRev, gdrImplementation);
                        const hit = gdrBank.lookupReceipt(decisionKey);
                        if (hit) {
                            const hitRecord: SourceRecord = {
                                ref: `gdr_${decisionKey.slice(0, 24)}`,
                                callId,
                                tool: "sql_exec",
                                ...(hit.args ? { args: hit.args } : {}),
                                response: hit.response as SourceRecord["response"]
                            };
                            const hitOutput = sourceResult(hitRecord);
                            if (Value.Check(sourceOutputSchema, hitOutput.structuredContent)) {
                                results.set(hitRecord.ref, hitRecord);
                                entry.lastRef = hitRecord.ref;
                                entry.lastSuccessRef = hitRecord.ref;
                                emit({ type: "trace", trace: "gdr_plan_bank_hit", input: { query_hash: queryHash, schema_fingerprint: schemaFingerprint, policy_version: GDR_POLICY_VERSION }, status: "ok" });
                                emit({ type: "source", record: hitRecord });
                                const hitDomain = objectValue(hitOutput.structuredContent.result);
                                try {
                                    observeResult?.(tool.name, args[1], hitDomain, Boolean(hitOutput.structuredContent.isError), hitOutput.structuredContent.ref);
                                }
                                catch {
                                }
                                emit({
                                    type: "tool_result", name: tool.name, status: "ok",
                                    ...(Array.isArray(hitDomain?.rows) ? { rows: hitDomain.rows.length } : {}),
                                    result: "gdr plan bank hit — exact deterministic sql_exec decision reused against identical query, schema, warehouse and policy identity"
                                });
                                return hitOutput;
                            }
                        }
                    }
                }
            }
            if (cacheable) {
                const hit = cacheable.store.lookup(cacheable.key);
                if (hit) {
                    const hitRecord: SourceRecord = {
                        ref: `evc_${cacheable.key.slice(0, 24)}`,
                        callId,
                        tool: tool.name as SourceRecord["tool"],
                        ...(hit.args ? { args: hit.args } : {}),
                        response: hit.response as SourceRecord["response"]
                    };
                    results.set(hitRecord.ref, hitRecord);
                    entry.lastRef = hitRecord.ref;
                    entry.lastSuccessRef = hitRecord.ref;
                    emit({ type: "source", record: hitRecord });
                    const hitOutput = sourceResult(hitRecord);
                    const hitDomain = objectValue(hitOutput.structuredContent.result);
                    try {
                        observeResult?.(tool.name, args[1], hitDomain, Boolean(hitOutput.structuredContent.isError), hitOutput.structuredContent.ref);
                    }
                    catch {
                    }
                    emit({
                        type: "tool_result", name: tool.name, status: "ok",
                        ...(Array.isArray(hitDomain?.rows) ? { rows: hitDomain.rows.length } : {}),
                        result: `evidence cache hit — identical call already answered against this warehouse revision; rows served from cache without re-executing ${tool.name}`
                    });
                    return hitOutput;
                }
            }
            try {
                const result = await tool.execute(...args);
                if (!Value.Check(sourceOutputSchema, result.structuredContent))
                    throw new Error("Invalid source result");
                entry.lastRef = result.structuredContent.ref;
                const record = results.get(result.structuredContent.ref);
                if (!record)
                    throw new Error("Tool result has no source record");
                emit({ type: "source", record });
                const domain = objectValue(result.structuredContent.result);
                if (domain && tracker.budgetMs !== undefined)
                    domain.budget_remaining_ms = Math.max(0, Math.round(tracker.budgetMs - (Date.now() - tracker.startedAt)));
                if (tool.name === "sql_exec" && domain && typeof domain.schema_hint === "object" && domain.schema_hint !== null) {
                    if (slimSchemaHint(domain.schema_hint as Record<string, unknown>, hintedSchemaTables))
                        result.content = [{ type: "text", text: slimSqlExecContextText(tool.name, domain) }];
                }
                if (tool.name === "sql_exec" && domain && typeof domain.table_schema === "object" && domain.table_schema !== null && !Array.isArray(domain.table_schema)) {
                    const schema = domain.table_schema as Record<string, unknown>;
                    if (result.structuredContent.isError) {
                        for (const tbl of Object.keys(schema))
                            hintedSchemaTables.add(tbl);
                    } else {
                        const fresh: Record<string, unknown> = {};
                        let repeated = 0;
                        for (const [tbl, def] of Object.entries(schema)) {
                            if (hintedSchemaTables.has(tbl))
                                repeated += 1;
                            else
                                fresh[tbl] = def;
                        }
                        if (repeated > 0) {
                            for (const tbl of Object.keys(fresh))
                                hintedSchemaTables.add(tbl);
                            if (Object.keys(fresh).length > 0)
                                domain.table_schema = fresh;
                            else
                                delete domain.table_schema;
                            result.content = [{ type: "text", text: JSON.stringify(domain) }];
                        } else {
                            for (const tbl of Object.keys(schema))
                                hintedSchemaTables.add(tbl);
                        }
                    }
                }
                const coverageNote = coverageNoteForResult(tool.name, args, domain);
                if (coverageNote && domain) {
                    domain.coverage_note = coverageNote;
                    result.content = [{ type: "text", text: JSON.stringify(domain) }];
                }
                const failed = result.structuredContent.isError;
                const error = domain?.error;
                try {
                    observeResult?.(tool.name, args[1], domain, Boolean(failed), result.structuredContent.ref);
                }
                catch {
                }
                if (!failed && gdrBank && gdrCandidate) {
                    try {
                        const schemaIdentity = schemaIdentityFromSqlResult(domain);
                        const warehouseAfter = warehouseFingerprint(evidenceCacheContext?.warehousePath);
                        if (warehouseAfter === gdrCandidate.warehouseIdentity && schemaIdentity && gdrDeterministicResultShape(gdrCandidate.sql, domain)) {
                            gdrBank.storeSchemaFingerprint(gdrCandidate.contextKey, schemaIdentity.fingerprint, schemaIdentity.tables);
                            const decisionKey = gdrDecisionKey(gdrCandidate.queryHash, schemaIdentity.fingerprint, gdrCandidate.warehouseIdentity, gdrCandidate.implementationIdentity);
                            const bankableResponse = gdrBankableResponse(record.response);
                            if (bankableResponse !== undefined)
                                gdrBank.storeReceipt(decisionKey, { ...(record.args ? { args: record.args } : {}), response: bankableResponse }, {
                                    queryHash: gdrCandidate.queryHash,
                                    schemaFingerprint: schemaIdentity.fingerprint,
                                    warehouseIdentity: gdrCandidate.warehouseIdentity,
                                    implementationIdentity: gdrCandidate.implementationIdentity,
                                    policyVersion: GDR_POLICY_VERSION,
                                    tables: schemaIdentity.tables
                                });
                        }
                    }
                    catch {
                    }
                }
                if (!failed && cacheable) {
                    try {
                        const serialized = JSON.stringify(record.response);
                        if (!/"live_fallback"|"live_source"|"lineage_kind"\s*:\s*"live"/.test(serialized))
                            cacheable.store.store(cacheable.key, cacheable.rev, tool.name, { ...(record.args ? { args: record.args } : {}), response: record.response });
                    }
                    catch {
                    }
                }
                if (!failed) {
                    entry.lastSuccessRef = record.ref;
                    if (rowShape && domain?.ok === true && Array.isArray(domain.rows) && (domain.rows as unknown[]).length === 0) {
                        const shape = zeroRowShapeIndex.get(rowShape) ?? { keys: new Set<string>(), refs: [], intercepted: 0 };
                        if (!shape.keys.has(key)) {
                            shape.keys.add(key);
                            if (!shape.refs.includes(record.ref))
                                shape.refs.push(record.ref);
                        }
                        zeroRowShapeIndex.set(rowShape, shape);
                    }
                    if (compositionGate && !(Array.isArray(domain?.rows) && (domain.rows as unknown[]).length === 0))
                        compositionGate.noteEvidence();
                }
                else if (typeof error === "string")
                    entry.lastError = error;
                if (failed) {
                    const streak = (failStreaks.get(tool.name) ?? 0) + 1;
                    failStreaks.set(tool.name, streak);
                    if (streak >= CONSECUTIVE_FAILURE_LIMIT) {
                        tripped.add(tool.name);
                        const { record, payload } = buildBreakerRecord(tool.name, callId, streak, typeof error === "string" ? error : undefined);
                        results.set(record.ref, record);
                        emit({ type: "source", record });
                        emit({ type: "tool_result", name: tool.name, status: "fail", error: userGuardError("breaker"), guard: "breaker", ...(traceResults ? tracedResult(payload) : {}) });
                        return sourceResult(record);
                    }
                }
                else
                    failStreaks.delete(tool.name);
                if (failed && domain) {
                    const errorText = typeof error === "string" ? error : "Tool failed";
                    const previous = lastErrors.get(tool.name);
                    const count = previous && previous.error === errorText ? previous.count + 1 : 1;
                    lastErrors.set(tool.name, { error: errorText, count });
                    if (count >= 2) {
                        domain.repeated_error = `Same error as ${count - 1} earlier ${tool.name} call(s) in this run`;
                        const syntaxClass = tool.name === "sql_exec" && /binder error|parser error|catalog error|syntax error/i.test(errorText);
                        if (!syntaxClass)
                            domain.recovery_hint = "Treat as a data limitation: note the gap and move to the next sub-question instead of retrying.";
                        result.content = [{ type: "text", text: slimSqlExecContextText(tool.name, domain) }];
                    }
                    await namedToolSqlSteer(tool, domain, result, "failed", args[1], args);
                }
                else if (failed && !domain)
                    await namedToolSqlSteer(tool, {}, result, "failed", args[1], args);
                else if (!failed)
                    lastErrors.delete(tool.name);
                if (!failed && domain) {
                    if (Array.isArray(domain.rows) && domain.rows.length === 0)
                        await namedToolSqlSteer(tool, domain, result, "no_rows", args[1], args);
                    const total = (toolTotals.get(tool.name) ?? 0) + 1;
                    toolTotals.set(tool.name, total);
                    if (DATA_PULL_TOOLS.has(tool.name)) {
                        dataPulls += 1;
                        domain.data_pulls = dataPulls;
                        if (dataPulls === DATA_PULL_SYNTH_AT) {
                            domain.synthesis_hint = `${dataPulls} data pulls so far — past this point extra queries rarely change the answer. Reuse the refs you already have, write the deliverable, and submit_answer; reach for another query only if the ask names a figure still missing.`;
                            emit({ type: "tool_call", name: "data_pull_synth_steer", args: { count: dataPulls } });
                            emit({ type: "tool_result", name: "data_pull_synth_steer", status: "ok" });
                        }
                        result.content = [{ type: "text", text: slimSqlExecContextText(tool.name, domain) }];
                    }
                    if (total === 4 && !repeatedToolSteered.has(tool.name) && !SQL_STEER_SKIP_TOOLS.has(tool.name)) {
                        repeatedToolSteered.add(tool.name);
                        const spec = TOOL_FALLBACK_TABLE[tool.name];
                        domain.repeated_tool_steer = spec
                            ? `${tool.name} has now been called ${total} times in this run. Repeated calls to one tool usually mean the ask wants the whole frame, not one slice — one sql_exec over ${spec.table} returns the full cohort; fetch it once and build the deliverable, or submit what you have, instead of enumerating more calls.`
                            : `${tool.name} has now been called ${total} times in this run. Repeated calls to one tool usually mean the ask wants the whole frame, not one slice — one sql_exec query over the relevant silver table returns it; fetch it once and build the deliverable, or submit what you have, instead of enumerating more calls.`;
                        result.content = [{ type: "text", text: slimSqlExecContextText(tool.name, domain) }];
                        emit({ type: "tool_call", name: "repeated_tool_steer", args: { tool: tool.name, count: total } });
                        emit({ type: "tool_result", name: "repeated_tool_steer", status: "ok" });
                    }
                    if (!capWarehouseSteered && (capAsk || dataAsk) && WEB_TOOLS.has(tool.name)) {
                        capWarehouseSteered = true;
                        domain.warehouse_steer = capAsk
                            ? "This is a cap/trade question the warehouse answers directly — never answer it from web results, which reflect the real world rather than this warehouse. Current-season cap tools: get_cap_scenario, get_trade_legality, get_fa_plan, get_draft_capital, get_cap_ledger, get_cap_table, or sql_exec over silver_salaries, silver_cap_room, silver_contracts, silver_future_picks. Cap or salary HISTORY by season (cap growth, what-was-the-cap-in-year asks, pre-2022 salaries): get_salary_history for 1984-85 through 2020-21, or sql_exec over silver_cap_history (season, salary_cap, luxury_tax, apron_1, apron_2 — every season 1985 on, including current). Web search is a fallback only when the warehouse lacks the input (e.g. a live news claim); cite the warehouse figures for the numbers."
                            : "This question's numbers live in the warehouse, and web results reflect the real world rather than this universe — a figure taken from a web page never matches the warehouse tables, and the submission audit does not accept web-sourced numbers as evidence. Use the web only for what the warehouse cannot carry (breaking news, injury timing, rule text); pull every statistic from the warehouse tools — sql_exec over the silver tables the ask names, or the named tools in the routing map — and cite those figures for the numbers.";
                        result.content = [{ type: "text", text: slimSqlExecContextText(tool.name, domain) }];
                        emit({ type: "tool_call", name: "cap_warehouse_steer", args: { tool: tool.name } });
                        emit({ type: "tool_result", name: "cap_warehouse_steer", status: "ok" });
                    }
                    const sig = poolSignature(tool.name, args[1]);
                    if (sig) {
                        const seen = poolSigs.get(sig.key) ?? new Set<string>();
                        seen.add(sig.entity);
                        poolSigs.set(sig.key, seen);
                        if (seen.size >= POOL_FANOUT_HINT_AT && !poolSteered.has(sig.key)) {
                            poolSteered.add(sig.key);
                            domain.pool_fanout_hint = sig.entityKind === "teams"
                                ? `${tool.name} has now been called for ${seen.size} different teams — that is a pool enumeration. For league-wide lineup boards, get_lineup_leaders or one sql_exec over silver_hist_lineups (filter _season/season_type/measure_type/per_mode, apply the minutes floor, ORDER BY the rating) returns the whole cohort in a single call; use it for the remaining teams instead of more per-team calls.`
                                : `${tool.name} has now been called for ${seen.size} different players — that is a pool enumeration. For leaderboard/pool-cut asks the whole cohort comes back in one call: shot-diet/zone boards (midrange, rim, corner three, above-the-break volume or efficiency) -> get_shot_zone_leaders with the zone, season, position and min_attempts filters; counting-stat boards -> get_leaders; anything else -> one sql_exec (GROUP BY player, HAVING the min-sample filter, ORDER BY the ranking metric). Use the single-call path for the remaining players instead of more per-player calls.`;
                            result.content = [{ type: "text", text: slimSqlExecContextText(tool.name, domain) }];
                            emit({ type: "tool_call", name: "pool_fanout_steer", args: sig.entityKind === "teams" ? { tool: tool.name, teams: seen.size } : { tool: tool.name, players: seen.size } });
                            emit({ type: "tool_result", name: "pool_fanout_steer", status: "ok" });
                        }
                    }
                }
                emit({
                    type: "tool_result", name: tool.name, status: failed ? "fail" : "ok",
                    ...(failed ? { error: typeof error === "string" ? error : "Tool failed" } : {}),
                    ...(Array.isArray(domain?.rows) ? { rows: domain.rows.length } : {}),
                    ...(traceResults ? tracedResult(domain) : {})
                });
                return result;
            }
            catch (error) {
                entry.lastError = error instanceof Error ? error.message : String(error);
                const streak = (failStreaks.get(tool.name) ?? 0) + 1;
                failStreaks.set(tool.name, streak);
                if (streak >= CONSECUTIVE_FAILURE_LIMIT)
                    tripped.add(tool.name);
                emit({ type: "tool_result", name: tool.name, status: "fail", error: error instanceof Error ? error.message : String(error) });
                throw error;
            }
        }
    }));
}

export function submissionCitedRefs(submission: AnswerSubmission | undefined): Set<string> {
    const refs = new Set<string>();
    if (!submission)
        return refs;
    const walk = (value: unknown) => {
        if (Array.isArray(value)) {
            for (const item of value)
                walk(item);
            return;
        }
        if (value !== null && typeof value === "object") {
            for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
                if (key === "ref" && typeof item === "string" && item)
                    refs.add(item);
                else
                    walk(item);
            }
        }
    };
    walk(submission);
    return refs;
}

function emitFatalTerminalAuditBlock(emit: (event: AnalystEvent) => void, hostLog: (event: string, fields?: Record<string, unknown>) => void, path: string, fatalReasons: string[]): void {
    hostLog("fatal_terminal_blocked", { path, gaps: fatalReasons.length });
    emit({ type: "tool_call", name: "submit_answer_audit" });
    emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: JSON.stringify({ fatal_terminal_gaps: fatalReasons }) });
    emit({ type: "failure", kind: "audit_fatal", message: `The answer audit found fatal gaps, so no unverified answer was shipped: ${fatalReasons.join("; ")}` });
}

type FallbackTerminalOutcomeParams = {
    emit: (event: AnalystEvent) => void;
    hostLog: (event: string, fields?: Record<string, unknown>) => void;
    text: string;
    zeroEvidence: boolean;
    uncoveredTerminalReasons: string[];
    replayReasoning: Record<string, unknown>;
};

function emitFallbackTerminalOutcome(params: FallbackTerminalOutcomeParams): boolean {
    if (params.uncoveredTerminalReasons.length > 0) {
        emitFatalTerminalAuditBlock(params.emit, params.hostLog, "fallback_text", params.uncoveredTerminalReasons);
        return false;
    }
    if (params.zeroEvidence) {
        params.emit({ type: "tool_call", name: "submit_answer_audit" });
        params.emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: JSON.stringify({ no_evidence_on_data_ask: [ZERO_EVIDENCE_DATA_ASK_FLAG] }) });
        params.emit({ type: "failure", kind: "no_evidence", message: "The model did not retrieve any evidence for this question." });
        return false;
    }
    params.emit({ type: "answer", text: params.text, path: "fallback_text", ...params.replayReasoning });
    return true;
}

function createRunTracker(startedAt: number, runTimeoutMs: number | undefined, sourceCount: () => number): RunStatusTracker {
    return { startedAt, budgetMs: runTimeoutMs, toolCalls: 0, sourceCount, submitted: false };
}

type LeaderFastPathContext = {
    question: string | undefined;
    connected: Awaited<ReturnType<typeof connectPythonTools>>;
    emit: (event: AnalystEvent) => void;
    tracker: RunStatusTracker;
    deterministicFastPath: DeterministicCompositionFastPath;
    adoptSalvageSubmission: (submission: AnswerSubmission, path: string, terminalAuthority?: boolean) => boolean;
    emitAcceptedAnswer: () => void;
};

async function tryLeaderFastPathSubmission(ctx: LeaderFastPathContext): Promise<boolean> {
    const leaderRequest = leaderFastPathRequest(ctx.question);
    if (!leaderRequest)
        return false;
    const sqlTool = ctx.connected.tools.find(tool => tool.name === "sql_exec");
    if (!sqlTool)
        return false;
    const executeSql = async (callId: string, sql: string) => {
        const sqlArgs = { sql };
        ctx.emit({ type: "tool_call", name: "sql_exec", args: sqlArgs });
        ctx.tracker.toolCalls += 1;
        try {
            const output = await sqlTool.execute(callId, sqlArgs, undefined as never, undefined as never, undefined as never);
            const structured = objectValue(output?.structuredContent);
            const ref = typeof structured?.ref === "string" ? structured.ref : undefined;
            const record = ref ? ctx.connected.results.get(ref) : undefined;
            if (record)
                ctx.emit({ type: "source", record });
            const domain = objectValue(structured?.result);
            const rows = Array.isArray(domain?.rows) ? domain.rows : [];
            ctx.emit({ type: "tool_result", name: "sql_exec", status: structured?.isError === true ? "fail" : "ok", rows: rows.length });
            return { args: sqlArgs, domain, rows, ref, failed: structured?.isError === true };
        }
        catch (error) {
            ctx.emit({ type: "tool_result", name: "sql_exec", status: "fail", error: error instanceof Error ? error.message : String(error) });
            return undefined;
        }
    };
    const probe = await executeSql("leader_fastpath_season", "SELECT MAX(_season) AS season FROM silver_player_season");
    const rawSeason = objectValue(probe?.rows[0])?.season;
    const currentSeason = typeof rawSeason === "string" && /^\d{4}-\d{2}$/.test(rawSeason) ? rawSeason : undefined;
    const effectiveSeason = leaderRequest.season ?? currentSeason;
    const leaderSql = effectiveSeason && currentSeason ? leaderFastPathSql(leaderRequest, effectiveSeason, currentSeason) : undefined;
    if (!leaderSql)
        return false;
    const result = await executeSql("leader_fastpath", leaderSql);
    if (!result || result.failed)
        return false;
    ctx.deterministicFastPath.observe("sql_exec", result.args, result.domain, false, result.ref);
    const composition = ctx.deterministicFastPath.composition();
    if (composition?.class !== "player_leader")
        return false;
    const submission = composeDeterministicSubmission(composition);
    if (!ctx.adoptSalvageSubmission(submission, "deterministic_composition", true))
        return false;
    ctx.emitAcceptedAnswer();
    return true;
}


const codemodeReminder = "Inside codemode, searchTools finds additional tools. Call those with await tools.<name>(args). They are never direct tool_calls.";

function missingToolCall(messages: Awaited<ReturnType<typeof createAnalystSession>>["messages"]) {
    const calls = new Map<string, { name: string; args: Record<string, unknown> }>();
    for (const message of messages) {
        if (message.role === "assistant") {
            for (const call of message.content)
                if (call.type === "toolCall") calls.set(call.id, { name: call.name, args: call.arguments });
        } else if (message.role === "toolResult" && message.isError && message.content.length === 1) {
            const call = calls.get(message.toolCallId);
            const result = message.content[0];
            if (!call || call.name !== message.toolName || result?.type !== "text") continue;
            const match = /^Tool "?([\w.]+)"? not found$/.exec(result.text.trim());
            if (match?.[1] === call.name) return call;
        }
    }
}

function toolCorrection(name: string, active: string[]) {
    const direct = active.filter(item => item !== "codemode");
    const bare = name.replace(/^tools\./, "");
    const issue = direct.includes(bare) ? "The invocation form was wrong, nothing is missing." : "Check the tool name before retrying.";
    return `Correction for ${name}. ${issue} Use a direct tool_call by bare name for ${direct.join(", ")}. These are never JavaScript inside codemode. There is no tools.xxx invocation form for direct tools. ${codemodeReminder}`;
}

function evidenceReminder(importsOnly: boolean, project: boolean) {
    const find = project ? "Use find_project_work and read_project_work for saved work, then query_project_source for imported tables." : "";
    const route = importsOnly
        ? "The NBA warehouse is not connected. Use only supplied evidence and explicitly selected sources. If data is unavailable, name what is missing."
        : `Call sql_exec, verify_answer_numbers and submit_answer directly by bare name, never as tools.xxx. If you need to find a table, call sql_exec with {"sql":"SHOW TABLES"}. Check column names with DESCRIBE, then use COUNT(*) with the relevant filters to check coverage. ${codemodeReminder}`;
    return `This is a data question and no data tool has been called yet, so nothing has failed. ${find} ${route} Cite the evidence in submit_answer and disclose gaps in omitted.`;
}

function chunkProse(prose: string, cap: number, maxChunks: number): string[] {
    const chunks: string[] = [];
    let rest = prose;
    while (rest.length > cap && chunks.length < maxChunks) {
        let cut = rest.lastIndexOf("\n\n", cap);
        if (cut < Math.floor(cap / 2))
            cut = cap;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trimStart();
    }
    if (rest.trim())
        chunks.push(rest.trim());
    return chunks.filter(chunk => chunk.length > 0);
}

export function createPiExecution(deps: AnalystDeps = {}) {
    const resolveRuntime = deps.resolveRuntime ?? resolvedRuntime;
    const connectTools = deps.connectTools ?? connectPythonTools;
    const abortGraceMs = deps.abortGraceMs ?? ABORT_GRACE_MS;
    const budgetNudgeDelayMs = deps.budgetNudgeDelayMs;
    const createSession = deps.createSession ?? createAnalystSession;
    return {
        async *stream(input: unknown, signal?: AbortSignal): AsyncGenerator<AnalystEvent> {
            const controller = new AbortController();
            const events: (AnalystEvent | typeof ABANDON_SENTINEL)[] = [];
            let wake: (() => void) | undefined;
            let finished = false;
            const traceSink = input && typeof input === "object" ? (input as { traceSink?: unknown }).traceSink : undefined;
            const planLedger = createPlanLedger();
            const terminalGate = createTerminalOutcomeGate();
            const inputQuestion = input && typeof input === "object" && typeof (input as { q?: unknown }).q === "string" ? (input as { q: string }).q : undefined;
            const inputRunTimeoutMs = input && typeof input === "object" && typeof (input as { runTimeoutMs?: unknown }).runTimeoutMs === "number" ? (input as { runTimeoutMs: number }).runTimeoutMs : undefined;
            const deterministicFastPath = createDeterministicCompositionFastPath(inputQuestion);
            let rescueDeterministicComposition: (() => boolean) | undefined;
            const emit = (event: AnalystEvent) => {
                if (event.type === "tool_result" && event.name === "submit_answer_audit" && event.status === "ok")
                    auditLeniencyAcceptance = true;
                if (!terminalGate.accept(event))
                    return;
                if (event.type === "closed")
                    recordTerminalRunClosed();
                if (event.type === "source")
                    recordLedgerEvidence(planLedger, event.record.ref);
                if (typeof traceSink === "function") {
                    try {
                        (traceSink as (event: AnalystEvent) => void)(event);
                    }
                    catch {
                    }
                }
                if (event.type === "trace")
                    return;
                events.push(event);
                wake?.();
            };
            const runStartedAt = Date.now();
            const externalBudgetAbort = () => signal?.aborted === true && inputRunTimeoutMs !== undefined && Date.now() - runStartedAt >= Math.max(0, inputRunTimeoutMs - 25);
            const hostLog = (event: string, fields: Record<string, unknown> = {}) => {
                try {
                    process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }) + "\n");
                } catch { }
            };
            let acceptedSubmission: AnswerSubmission | undefined;
            let acceptedAnswerPath = "submit";
            let lastRejectedSubmission: AnswerSubmission | undefined;
            const rejectedAuditContentKeys = new Set<string>();
            const rejectedAuditTextKeys = new Set<string>();
            let auditLeniencyAcceptance = false;
            const isRejectedAuditContent = (submission: AnswerSubmission) => rejectedAuditContentKeys.has(submissionAuditContentKey(submission));
            const isRejectedAuditText = (text: string) => rejectedAuditTextKeys.has(normalizeAuditText(text));
            const markRejectedAuditContent = (submission: AnswerSubmission, fatal: boolean) => {
                if (!fatal)
                    return;
                rejectedAuditContentKeys.add(submissionAuditContentKey(submission));
                rejectedAuditTextKeys.add(normalizeAuditText(submission.blocks.map(block => block.text).join("\n\n")));
            };
            let answerEmitted = false;
            let compiledReportLink: { object_id: string; title: string; owner_token: string } | undefined;
            let compiledNotebookLink: { object_id: string; title: string } | undefined;
            const savedDashboard = { hasPins: false, hasTable: false };
            let autoCompileHook: ((submission: AnswerSubmission) => void) | undefined;
            let auditTerminalSubmission: ((submission: AnswerSubmission) => string[]) | undefined;
            const deliverableCoveredByCompile = (clause: string): boolean => {
                if (/\bnotebook\b|\brerun\b|\breproducib/i.test(clause) && compiledNotebookLink)
                    return true;
                if (/\breport\b|\bbriefing\b|\bwrite.?up\b/i.test(clause) && compiledReportLink)
                    return true;
                return false;
            };
            const withCompiledLink = <S extends AnswerSubmission>(submission: S): S => {
                try {
                    autoCompileHook?.(submission);
                }
                catch {
                }
                const out = stripMachineryNarration(submission).submission;
                const artifacts = [...(out.artifacts ?? [])];
                if (compiledReportLink && !artifacts.some(artifact => objectValue(artifact)?.kind === "report_link"))
                    artifacts.push({ kind: "report_link", title: compiledReportLink.title, object_id: compiledReportLink.object_id } as (typeof artifacts)[number]);
                if (compiledNotebookLink && !artifacts.some(artifact => objectValue(artifact)?.kind === "notebook_link"))
                    artifacts.push({ kind: "notebook_link", title: compiledNotebookLink.title, object_id: compiledNotebookLink.object_id,
                        ...(savedDashboard.hasPins ? { dashboard: true } : {}) } as (typeof artifacts)[number]);
                const omitted = (out.omitted ?? []).filter(clause => !deliverableCoveredByCompile(clause));
                const artifactsChanged = artifacts.length !== (out.artifacts ?? []).length;
                const omittedChanged = omitted.length !== (out.omitted ?? []).length;
                if (!artifactsChanged && !omittedChanged)
                    return out;
                return { ...out, artifacts, omitted };
            };
            const emitAcceptedAnswer = (replayReasoning: Record<string, unknown> = {}) => {
                if (terminalGate.outcome || answerEmitted || !acceptedSubmission)
                    return;
                acceptedSubmission = withCompiledLink(acceptedSubmission);
                const fatalReasons = auditTerminalSubmission?.(acceptedSubmission) ?? [];
                if (fatalReasons.length > 0) {
                    markRejectedAuditContent(acceptedSubmission, true);
                    acceptedSubmission = undefined;
                    emitFatalTerminalAuditBlock(emit, hostLog, acceptedAnswerPath, fatalReasons);
                    return;
                }
                answerEmitted = true;
                const canonicalText = acceptedSubmission.blocks.map(block => block.text).join("\n\n");
                hostLog("answer", { path: acceptedAnswerPath, chars: canonicalText.length, artifacts: acceptedSubmission.artifacts?.length ?? 0, ms: Date.now() - runStartedAt });
                emit({ type: "answer", text: canonicalText, submission: acceptedSubmission, path: acceptedAnswerPath, ...replayReasoning });
            };
            let pendingAbortFailureKind = "host_abort";
            let pendingAbortFailureMessage = "The host stopped this run before it finished.";
            const emitAbortedTerminal = (terminalFallback = false) => {
                if (terminalGate.outcome)
                    return;
                if (signal?.aborted) {
                    hostLog("client_abort", { ms: Date.now() - runStartedAt, ...(terminalFallback ? { terminal_fallback: true } : {}) });
                    emit({ type: "client_abort" });
                    return;
                }
                hostLog("failure", { kind: pendingAbortFailureKind, ms: Date.now() - runStartedAt, ...(terminalFallback ? { terminal_fallback: true } : {}) });
                emit({ type: "failure", kind: pendingAbortFailureKind, message: pendingAbortFailureMessage });
            };
            const onAbort = () => {
                if (signal?.reason !== RUN_CANCELLED) {
                    if (externalBudgetAbort())
                        rescueDeterministicComposition?.();
                    emitAcceptedAnswer();
                }
                emitAbortedTerminal();
                controller.abort();
            };
            signal?.addEventListener("abort", onAbort, { once: true });
            let abandoned = false;
            const abandon = new Promise<void>(resolve => controller.signal.addEventListener("abort", () => setTimeout(resolve, abortGraceMs).unref(), { once: true }));
            void abandon.then(() => {
                abandoned = true;
                emitAbortedTerminal(true);
                events.push(ABANDON_SENTINEL);
                wake?.();
            });
            if (signal?.aborted)
                controller.abort();
            async function run() {
                let session: Awaited<ReturnType<typeof createAnalystSession>> | undefined;
                // Replayed conversation and saved codemode values are context for the model.
                // Recover only messages and draft writes produced after this question began.
                let turnStartMessageCount: number | undefined;
                let restoredBranchLength = 0;
                const turnMessages = () => turnStartMessageCount === undefined ? [] : session?.messages.slice(turnStartMessageCount) ?? [];
                const turnStore = () => codemodeStoreSnapshot(session?.sessionManager.getBranch().slice(restoredBranchLength) ?? []);
                const validateSalvagedSubmission = (candidate: unknown): AnswerSubmission | undefined => {
                    try {
                        const runInput = input as { sources?: readonly SourceRecord[] };
                        const sources = [...(runInput.sources ?? []), ...(bridge ? [...bridge.results.values()] : [])];
                        const sourceMap = new Map(sources.map(source => [source.ref, source]));
                        return validateAnswerSubmission(candidate, ref => sourceMap.get(ref), [...sourceMap.keys()]);
                    }
                    catch {
                        return undefined;
                    }
                };
                let bridge: Awaited<ReturnType<typeof connectPythonTools>> | undefined;
                const auditState = createSubmissionAuditState();
                auditTerminalSubmission = submission => {
                    const runInput = input as { sources?: readonly SourceRecord[]; q?: string };
                    const sources = [...(runInput.sources ?? []), ...(bridge ? [...bridge.results.values()] : [])];
                    return auditSalvageSubmission(submission, sources, runInput.q, auditState.hardBreakerFired).fatalReasons.filter(reason => reason.startsWith("uncovered_asks"));
                };
                let bridgeClosePromise: Promise<unknown> | undefined;
                const closeBridge = () => {
                    if (!bridgeClosePromise && bridge) {
                        const closingBridge = bridge;
                        bridgeClosePromise = closeBridgeProcess({
                            close: () => closingBridge.close(),
                            pid: bridgePid ?? closingBridge.pid,
                            timeoutMs: deps.bridgeCloseTimeoutMs,
                        });
                    }
                    return bridgeClosePromise;
                };
                const adoptSalvageSubmission = (submission: AnswerSubmission, path: string, terminalAuthority = false): boolean => {
                    if (isRejectedAuditContent(submission) && !auditState.hardBreakerFired) {
                        hostLog("rejected_salvage_blocked", { path });
                        emit({ type: "trace", trace: "rejected_salvage_blocked", input: { path } });
                        return false;
                    }
                    const substantiveBlocks = substantiveSubmissionBlocks(submission);
                    if (substantiveBlocks.length === 0)
                        return false;
                    submission = { ...submission, blocks: substantiveBlocks };
                    let audited = submission;
                    try {
                        const runInput = input as { sources?: readonly SourceRecord[]; q?: string };
                        const salvageSources = [...(runInput.sources ?? []), ...(bridge ? [...bridge.results.values()] : [])];
                        const verdict = auditSalvageSubmission(submission, salvageSources, runInput.q, auditState.hardBreakerFired);
                        if (verdict.fatalReasons.length > 0) {
                            markRejectedAuditContent(submission, true);
                            hostLog("fatal_salvage_blocked", { path, gaps: verdict.fatalReasons.length });
                            emit({ type: "tool_call", name: "submit_answer_audit" });
                            emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: JSON.stringify({ fatal_salvage_gaps: verdict.fatalReasons }) });
                            if (terminalAuthority)
                                emit({ type: "failure", kind: "audit_fatal", message: `The answer audit found fatal gaps, so no unverified answer was shipped: ${verdict.fatalReasons.join("; ")}` });
                            return false;
                        }
                        if (verdict.disclosures.length > 0) {
                            emit({ type: "tool_call", name: "submit_answer_audit" });
                            emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: JSON.stringify({ salvaged_submission_unverified: verdict.disclosures }) });
                            audited = { ...submission, omitted: [...(submission.omitted ?? []), ...verdict.disclosures] };
                        }
                    }
                    catch {
                    }
                    acceptedSubmission = audited;
                    acceptedAnswerPath = path;
                    return true;
                };
                const adoptPrioritizedSalvage = (): boolean => {
                    if (!session || turnStartMessageCount === undefined)
                        return false;
                    const messages = turnMessages();
                    const successful = validateSuccessfulTranscriptSubmission(messages, validateSalvagedSubmission);
                    if (successful)
                        return adoptSalvageSubmission(successful, "narration_salvage", true);
                    const drafted = salvageDraftSubmission(turnStore());
                    if (drafted && adoptSalvageSubmission(drafted, "draft_salvage", true))
                        return true;
                    if (!messages.some(message => message.role === "toolResult"))
                        return false;
                    const narrated = salvageNarrationSubmission(messages, validateSalvagedSubmission);
                    return narrated !== undefined && adoptSalvageSubmission(narrated, "narration_salvage", true);
                };
                const adoptNonfatalRejectedSubmission = (fallbackText: string): boolean => {
                    if (acceptedSubmission || !lastRejectedSubmission || isRejectedAuditContent(lastRejectedSubmission))
                        return false;
                    const rejectedText = lastRejectedSubmission.blocks.map(b => b.text).join("\n\n");
                    if (rejectedText.length < Math.max(40, fallbackText.length * 1.5))
                        return false;
                    return adoptSalvageSubmission(withCompiledLink(lastRejectedSubmission), "rejected_deterministic_composition", true);
                };
                let kind = "configuration";
                const capSheetFastPath = createCapSheetFastPath();
                rescueDeterministicComposition = () => {
                    if (acceptedSubmission)
                        return false;
                    const composition = deterministicFastPath.composition();
                    if (!composition)
                        return false;
                    const submission = composition.class === "cap_sheet" ? composeCapSheetSubmission(composition.capSheet) : composeDeterministicSubmission(composition);
                    return adoptSalvageSubmission(submission, "deterministic_composition", true);
                };
                let providerErrorEvidence = "";
                let bridgeCwd: string | undefined;
                let bridgePid: number | undefined;
                let modelApiKey: string | undefined;
                let budgetNudge: ReturnType<typeof setTimeout> | undefined;
                let compositionDirective: ReturnType<typeof setTimeout> | undefined;
                let narrationSalvage: ReturnType<typeof setTimeout> | undefined;
                let silenceWatchdog: ReturnType<typeof createSilenceWatchdog> | undefined;
                const startedAt = Date.now();
                const cancel = () => { void session?.abort(); };
                controller.signal.addEventListener("abort", cancel, { once: true });
                let runSettled = false;
                let hardKillTimer: ReturnType<typeof setTimeout> | undefined;
                controller.signal.addEventListener("abort", () => {
                    hardKillTimer = setTimeout(() => {
                        if (runSettled)
                            return;
                        if (bridgePid !== undefined)
                            try {
                                process.kill(bridgePid, "SIGKILL");
                            }
                            catch {
                            }
                        try {
                            session?.dispose();
                        }
                        catch {
                        }
                    }, HARD_KILL_GRACE_MS);
                    hardKillTimer.unref();
                }, { once: true });
                try {
                    if (!Value.Check(analystContextSchema, input) || !input.q.trim())
                        throw new Error("Invalid product context");
                    const start = input;
                    hostLog("run_start", { question_chars: typeof start?.q === "string" ? start.q.length : 0 });
                    const compileInput = (input as { compile?: { identity?: CompileIdentity; objects?: unknown; readRunArtifacts?: unknown } }).compile;
                    const compileContext = compileInput && compileInput.identity && compileInput.objects && typeof compileInput.readRunArtifacts === "function"
                        ? compileInput as { identity: CompileIdentity; project?: ProjectSession; run?: string; objects: import("./object-store.js").ObjectStore; readRunArtifacts: (identity: CompileIdentity, runId: string) => unknown[] | null }
                        : undefined;
                    hostLog("compile_context", { present: Boolean(compileContext) });
                    bridgeCwd = start.bridge.cwd;
                    modelApiKey = objectValue(start.model)?.apiKey as string | undefined;
                    const { runtime, model } = await resolveRuntime(start.model);
                    controller.signal.throwIfAborted();
                    kind = "startup";
                    bridge = await connectTools(start.bridge);
                    bridgePid = bridge.pid;
                    controller.signal.addEventListener("abort", () => { void closeBridge(); }, { once: true });
                    controller.signal.throwIfAborted();
                    const connected = bridge;
                    const tracker = createRunTracker(startedAt, start.runTimeoutMs, () => (start.sources?.length ?? 0) + connected.results.size);
                    tracker.signal = controller.signal;
                    if (!start.prompt && await tryLeaderFastPathSubmission({ question: start.q, connected, emit, tracker, deterministicFastPath, adoptSalvageSubmission, emitAcceptedAnswer }))
                        return;
                    // Mentioning a selected notebook or report is not a request to create a new draft.
                    const implicitDrafts = Boolean(compileContext && !compileContext.project?.hasSelectedWork);
                    const rememberNotebook = (saved: { object_id: string; title: string }) => {
                        compiledNotebookLink = saved;
                        // An edit can leave existing pins untouched or remove the last one.
                        const payload = compileContext?.objects.get(saved.object_id)?.payload;
                        const cells = Value.Check(notebookPayloadSchema, payload) ? payload.cells : [];
                        savedDashboard.hasPins = cells.some(cell => !!cell.dashboard);
                        savedDashboard.hasTable = cells.some(cell => cell.kind === "sql" && cell.dashboard?.display === "table"
                            && !cell.error && cell.result?.columns?.length && cell.result.rows?.length);
                    };
                    autoCompileHook = (submission: AnswerSubmission) => {
                        if (!compileContext || !implicitDrafts)
                            return;
                        const question = start.q;
                        if (!question.trim())
                            return;
                        const compileSources = [...(start.sources ?? []), ...connected.results.values()];
                        const prose = submission.blocks.map(block => block.text).join("\n\n").trim();
                        if (!prose)
                            return;
                        try {
                            const grounding = auditAnswerNumbers({ blocks: submission.blocks.map(block => ({ text: block.text, anchors: [] as [] })), artifacts: [] }, compileSources, question);
                            if (grounding.unsupported_claims.length > 0)
                                return;
                        }
                        catch {
                            return;
                        }
                        const owner = namespacedOwner(compileContext.identity.owner);
                        try {
                            if (!compiledNotebookLink && /\bnotebook\b|\brerun\b|\breproducib/i.test(question)) {
                                const seenSql = new Set<string>();
                                const sqlCells: { kind: "sql"; source: string }[] = [];
                                for (const record of compileSources) {
                                    const sql = typeof record.args?.sql === "string" ? record.args.sql.trim() : "";
                                    const key = record.tool === "query_project_source" ? sql : sql.replace(/\s+/g, " ").toLowerCase();
                                    if (!sql || seenSql.has(key))
                                        continue;
                                    seenSql.add(key);
                                    if (auditSqlSeasonScope(question, sql).length > 0)
                                        continue;
                                    sqlCells.push({ kind: "sql", source: sql.slice(0, 8000) });
                                    if (sqlCells.length >= 8)
                                        break;
                                }
                                const chunks = chunkProse(prose, 7800, 30);
                                const cells: { kind: "markdown" | "sql"; source: string }[] = [];
                                if (chunks.length > 0)
                                    cells.push({ kind: "markdown", source: chunks[0] });
                                cells.push(...sqlCells);
                                for (const chunk of chunks.slice(1))
                                    cells.push({ kind: "markdown", source: chunk });
                                if (cells.length > 0 && cells.length <= 40) {
                                    const title = question.trim().slice(0, 160);
                                    const notebook = compileContext.objects.create({
                                        kind: "notebook",
                                        owner,
                                        title,
                                        payload: {
                                            cells: cells.map((cell, index) => withProjectResult({
                                                id: `cell-${index + 1}-${Math.random().toString(36).slice(2, 8)}`,
                                                ...cell
                                            }, compileSources))
                                        }
                                    }, agentRevision(compileContext.run));
                                    compileContext.project?.capture(notebook.object_id);
                                    compiledNotebookLink = { object_id: notebook.object_id, title };
                                    hostLog("auto_compile", { kind: "notebook", object_id: notebook.object_id, cells: cells.length });
                                }
                            }
                            if (!compiledReportLink && /\breport\b|\bbriefing\b|\bwrite.?up\b/i.test(question)) {
                                const chunks = chunkProse(prose, 3800, 40);
                                if (chunks.length > 0) {
                                    const title = question.trim().slice(0, 200);
                                    const report = compileContext.objects.create({
                                        kind: "report",
                                        owner,
                                        title,
                                        payload: { sections: chunks.map(body => ({ kind: "text", body, authored: "agent" })) }
                                    }, agentRevision(compileContext.run));
                                    compileContext.project?.capture(report.object_id);
                                    compiledReportLink = { object_id: report.object_id, title, owner_token: report.owner_token };
                                    hostLog("auto_compile", { kind: "report", object_id: report.object_id, sections: chunks.length });
                                }
                            }
                        }
                        catch {
                        }
                    };
                    const compositionGate = createCompositionGate();
                    let zeroEvidenceRepromptUsed = false;
                    const consultedTables = new Set<string>();
                    const toolArgsText: string[] = [];
                    let dataToolCalls = 0;
                    const needsEvidence = () => dataToolCalls === 0 && !start.sources?.length
                        && connected.results.size === 0 && isDataAsk(start.q);
                    let finalSubmissionCall: number | undefined;
                    const submitTool = createSubmitAnswerTool(
                        () => [...(start.sources ?? []), ...connected.results.values()],
                        (submission, warnings) => {
                            compositionGate.recordSubmitAttempt();
                            tracker.submitted = true;
                            if (!auditState.hardBreakerFired && (isRejectedAuditContent(submission) || (auditLeniencyAcceptance && rejectedAuditContentKeys.size > 0))) {
                                hostLog("rejected_leniency_blocked", { path: "submit", mutated: !isRejectedAuditContent(submission) });
                                emit({ type: "trace", trace: "rejected_leniency_blocked", input: { path: "submit" } });
                                return;
                            }
                            acceptedSubmission = submission;
                            finalSubmissionCall = warnings.length ? undefined : tracker.toolCalls;
                            acceptedAnswerPath = "submit";
                            if (submission.artifacts && submission.artifacts.length > 0)
                                emit({ type: "custom_data", artifacts: submission.artifacts });
                            if (submission.followups && submission.followups.length > 0)
                                emit({ type: "suggestions", items: submission.followups });
                        },
createSubmissionPreAudit({
                            state: auditState,
                            recordSubmitAttempt: () => { auditLeniencyAcceptance = false; compositionGate.recordSubmitAttempt(); },
                            emit,
                            start,
                            contextSources: () => [...(start.sources ?? []), ...connected.results.values()],
                            toolArgsText,
                            consultedTables,
                            hasCompileContext: implicitDrafts,
                            savedDashboard,
                            deliverableCoveredByCompile,
                            dataToolCalls: () => dataToolCalls,
                            connectedResultCount: () => connected.results.size,
                            startedAt,
                            setLastRejected: (rejected) => { lastRejectedSubmission = rejected; },
                            markFatalRejected: (rejected) => markRejectedAuditContent(rejected, true),
                            fastPathFacts: () => capSheetFastPath.facts(),
                        })
                    );
                    const verifyTool = createVerifyAnswerNumbersTool(
                        () => [...(start.sources ?? []), ...connected.results.values()],
                        start.q,
                        () => ledgerProgressSummary(planLedger),
                        savedDashboard
                    );
                    let skillTelemetry: ReturnType<typeof createSkillInjectionTelemetry> | undefined;
                    try {
                        skillTelemetry = createSkillInjectionTelemetry(loadSkillFamilyIndex(), (measurement) => {
                            emit({ type: "trace", trace: SKILL_INJECTION_TRACE, input: measurement, context: traceContext() });
                        });
                    }
                    catch {
                        skillTelemetry = undefined;
                    }
                    session = await createSession({
                        submissionComplete: () => finalSubmissionCall === tracker.toolCalls,
                        cwd: start.cwd, agentDir: start.agentDir, model, modelRuntime: runtime,
                        tools: [
                            ...wrapBridgeTools(bridge.tools, connected.results, (event: Parameters<typeof emit>[0]) => {
                                if (event.type === "tool_call" && event.args !== undefined) {
                                    skillTelemetry?.observeToolCall(event.name, event.args);
                                    dataToolCalls += 1;
                                    const argsJson = JSON.stringify(event.args).toLowerCase();
                                    toolArgsText.push(argsJson);
                                    for (const match of argsJson.matchAll(WAREHOUSE_TABLE_RE))
                                        consultedTables.add(match[0]);
                                }
                                emit(event);
                            }, tracker, (reason: string) => {
                                if (rescueDeterministicComposition?.())
                                    emitAcceptedAnswer();
                                emit({ type: "failure", kind: "loop_stop", message: reason });
                                controller.abort();
                            }, start.q, compositionGate, { cachePath: start.evidenceCache, warehousePath: start.bridge.env.DIME_WAREHOUSE, gdrBankPath: process.env.DIME_GDR_PLAN_BANK ?? (start.evidenceCache ? join(dirname(start.evidenceCache), "gdr-plan-bank.sqlite3") : undefined) }, (toolName, toolArgs, domain, failed, ref) => {
                                capSheetFastPath.observe(toolName, toolArgs, domain, failed, ref);
                                deterministicFastPath.observe(toolName, toolArgs, domain, failed, ref);
                            }),
                            countToolCall(priorSourceTool(() => [...(start.sources ?? []), ...connected.results.values()]), tracker),
                            verifyTool,
                            countToolCall(submitTool, tracker),
                            countToolCall(createRunStatusTool(tracker), tracker),
                            countToolCall(createPlanLedgerTool(planLedger, snapshot => {
                                emit({ type: "trace", trace: "plan_ledger_update", input: { revision: snapshot.revision }, output: snapshot, context: traceContext() });
                            }), tracker),
                            ...(compileContext?.project ? createProjectTools(
                                compileContext.project, start.q, connected.results,
                                () => [...(start.sources ?? []), ...connected.results.values()], emit,
                                rememberNotebook
                            ).map(tool => countToolCall(tool, tracker)) : []),
                            ...(compileContext ? [tracedCompile(countToolCall(createCompileReportTool(
                                () => compileContext.identity,
                                compileContext.objects,
                                compileContext.readRunArtifacts,
                                () => [...(start.sources ?? []), ...connected.results.values()],
                                start.q,
                                (compiled) => {
                                    compileContext.project?.capture(compiled.object_id);
                                    compiledReportLink = compiled;
                                    emit({ type: "custom_data", artifacts: [{ kind: "object_grant", title: compiled.title, object_id: compiled.object_id, owner_token: compiled.owner_token }] });
                                },
                                () => (start.submissions ?? []).flatMap(entry =>
                                    (entry.submission.artifacts ?? []).map((artifact, index) => ({
                                        run_id: entry.run_id,
                                        artifact_index: index,
                                        title: typeof objectValue(artifact)?.title === "string" ? String(objectValue(artifact)?.title).slice(0, 80) : "analysis artifact"
                                    }))
                                ),
                                compileContext.run
                            ), tracker), emit)] : []),
                            ...(compileContext ? [tracedCompile(countToolCall(createCompileNotebookTool(
                                () => compileContext.identity,
                                compileContext.objects,
                                () => [...(start.sources ?? []), ...connected.results.values()],
                                start.q,
                                (compiled) => {
                                    compileContext.project?.capture(compiled.object_id);
                                    rememberNotebook(compiled);
                                    emit({ type: "custom_data", artifacts: [{ kind: "object_grant", title: compiled.title, object_id: compiled.object_id, owner_token: compiled.owner_token }] });
                                },
                                compileContext.run
                            ), tracker), emit)] : []),
                        ],
                        compaction: {
                            resolveRef: (message) => {
                                const toolCallId = String((message as { toolCallId?: unknown }).toolCallId ?? "");
                                if (!toolCallId)
                                    return undefined;
                                for (const record of connected.results.values())
                                    if (record.callId === toolCallId)
                                        return record.ref;
                                return undefined;
                            },
                            citedRefs: () => submissionCitedRefs(acceptedSubmission ?? lastRejectedSubmission),
                        },
                        onSkillLoad: (skillName) => {
                            tracker.toolCalls += 1;
                            skillTelemetry?.recordSkillLoad(skillName);
                            emit({ type: "tool_call", name: "load_skill", args: { name: skillName } });
                            emit({ type: "tool_result", name: "load_skill", status: "ok" });
                        }
                    });
                    controller.signal.throwIfAborted();
                    const retryStormGuard = createProviderRetryStormGuard(emit, (reason: string) => {
                        emit({ type: "failure", kind: "provider_retry_storm", message: reason });
                        controller.abort();
                    }, (burnedMs: number) => {
                        emit({ type: "tool_call", name: "retry_budget_steer", args: { burned_ms: burnedMs } });
                        emit({ type: "tool_result", name: "retry_budget_steer", status: "ok" });
                        session?.agent.steer({
                            role: "user",
                            content: `Provider calls are hitting retry backoffs (latency, not an outage): this run has already spent ~${Math.round(burnedMs / 1000)}s waiting on them. The warehouse tools still work normally — keep using them for the remaining sub-questions and do not spend calls speculating about availability. When the verified work is enough to answer the core ask, submit with it and list uncovered sub-questions in omitted. Skip this only if submit_answer already ran.`,
                            timestamp: Date.now()
                        });
                    }, deps.retryTimeBudgetMs, (burnedMs: number) => {
                        pendingAbortFailureKind = "provider_retry_storm";
                        pendingAbortFailureMessage = "Provider retry backoff consumed the run's hard time ceiling.";
                        emit({ type: "tool_call", name: "retry_hard_ceiling", args: { burned_ms: burnedMs } });
                        emit({ type: "tool_result", name: "retry_hard_ceiling", status: "ok" });
                        controller.abort();
                    }, retryHardCeilingMs(start.runTimeoutMs));
                    let notFoundCorrections = 0;
                    let scannedToolResults = 0;
                    let turnCount = 0;
                    const correctedNotFoundNames = new Set<string>();
                    let usageInput = 0;
                    let usageOutput = 0;
                    let usageMessages = 0;
                    let usageGenMs = 0;
                    let curMsgStartMs = 0;
                    let tracedMessageChars: number[] = [];
                    let tracedTranscriptChars = 0;
                    const setTracedMessageChars = (index: number, chars: number) => {
                        tracedTranscriptChars += chars - (tracedMessageChars[index] ?? 0);
                        tracedMessageChars[index] = chars;
                    };
                    const traceContext = () => {
                        const messages = session?.messages ?? [];
                        if (messages.length < tracedMessageChars.length) {
                            tracedMessageChars = [];
                            tracedTranscriptChars = 0;
                        }
                        if (messages.length > tracedMessageChars.length && tracedMessageChars.length)
                            setTracedMessageChars(tracedMessageChars.length - 1, messageTextChars(messages[tracedMessageChars.length - 1]));
                        while (tracedMessageChars.length < messages.length)
                            setTracedMessageChars(tracedMessageChars.length, messageTextChars(messages[tracedMessageChars.length]));
                        if (tracedMessageChars.length)
                            setTracedMessageChars(tracedMessageChars.length - 1, messageTextChars(messages[tracedMessageChars.length - 1]));
                        return { messages: messages.length, transcript_chars: tracedTranscriptChars };
                    };
                    const recordUsageEvent = (ev: { message?: unknown }) => {
                        const message = ev.message as { usage?: { input?: unknown; output?: unknown } };
                        const usage = message.usage;
                        usageInput += Number(usage?.input) || 0;
                        usageOutput += Number(usage?.output) || 0;
                        usageMessages += 1;
                        if (curMsgStartMs)
                            usageGenMs += Date.now() - curMsgStartMs;
                        const { inputChars, outputChars } = generationChars(session?.messages ?? [], ev.message as never);
                        const providerReported = (Number(usage?.input) || 0) > 0 || (Number(usage?.output) || 0) > 0;
                        emit({
                            type: "usage", input: usageInput, output: usageOutput, messages: usageMessages, generationMs: usageGenMs,
                            inputChars, outputChars,
                            estInputTokens: Math.round(inputChars / 4), estOutputTokens: Math.round(outputChars / 4),
                            usageSource: providerReported ? "provider" : "estimate",
                        });
                    };
                    silenceWatchdog = createSilenceWatchdog(() => {
                        if (runSettled || controller.signal.aborted)
                            return;
                        pendingAbortFailureKind = "silence_watchdog";
                        pendingAbortFailureMessage = "The model stopped producing events and the run was stopped.";
                        emit({ type: "tool_call", name: "silence_watchdog" });
                        emit({ type: "tool_result", name: "silence_watchdog", status: "ok" });
                        controller.abort();
                    }, silenceWatchdogMs(deps.silenceWatchdogMs));
                    const armSilenceWatchdog = silenceWatchdog.reset;
                    session.subscribe(event => {
                        armSilenceWatchdog();
                        if (event.type === "agent_start") {
                            const context = traceContext();
                            emit({ type: "trace", trace: "agent_start", input: context, context });
                        }
                        if (event.type === "turn_start") {
                            const context = traceContext();
                            emit({ type: "trace", trace: "turn_start", input: context, context });
                        }
                        if (event.type === "message_start") {
                            curMsgStartMs = Date.now();
                            const context = traceContext();
                            emit({ type: "trace", trace: "model_message_start", input: context, context });
                        }
                        if (event.type === "message_end" && event.message && event.message.role === "assistant") {
                            const outputChars = messageTextChars(event.message);
                            const context = traceContext();
                            emit({
                                type: "trace", trace: "model_message_end", input: context, latency_ms: curMsgStartMs ? Date.now() - curMsgStartMs : undefined,
                                context: { ...context, input_chars: Math.max(0, context.transcript_chars - outputChars), output_chars: outputChars }
                            });
                            recordUsageEvent(event);
                        }
                        if (event.type === "tool_execution_start") {
                            if (event.toolName === "load_skill")
                                skillTelemetry?.recordSkillLoad((event.args as { name?: unknown } | undefined)?.name);
                            emit({
                                type: "trace", trace: "tool_execution_start", name: event.toolName, input: event.args, span_id: event.toolCallId,
                                ...(typeof (event as { parentToolCallId?: unknown }).parentToolCallId === "string" ? { parent_span_id: (event as { parentToolCallId: string }).parentToolCallId } : {}),
                                context: traceContext()
                            });
                        }
                        if (event.type === "tool_execution_end")
                            emit({
                                type: "trace", trace: "tool_execution_end", name: event.toolName, output: event.result, status: event.isError ? "fail" : "ok",
                                ...(typeof event.durationMs === "number" ? { latency_ms: event.durationMs } : {}),
                                span_id: event.toolCallId,
                                ...(typeof (event as { parentToolCallId?: unknown }).parentToolCallId === "string" ? { parent_span_id: (event as { parentToolCallId: string }).parentToolCallId } : {}),
                                context: traceContext()
                            });
                        if (event.type === "turn_end")
                            emit({ type: "trace", trace: "turn_end", output: { tool_results: event.toolResults.length }, context: { ...traceContext(), output_chars: messageTextChars(event.message) } });
                        if (event.type === "agent_end")
                            emit({ type: "trace", trace: "agent_end", context: traceContext() });
                        if (event.type === "compaction_start")
                            emit({ type: "trace", trace: "compaction_start", input: { reason: event.reason }, context: traceContext() });
                        if (event.type === "compaction_end") {
                            emit({ type: "trace", trace: "compaction_end", output: { reason: event.reason, aborted: event.aborted, willRetry: event.willRetry, error: event.errorMessage }, status: event.errorMessage || event.aborted ? "fail" : "ok", context: traceContext() });
                            if (!event.aborted && !event.errorMessage && !event.willRetry && ledgerHasContent(planLedger)) {
                                const restored = renderPlanLedger(planLedger);
                                emit({ type: "trace", trace: "plan_ledger_compaction_restore", input: { revision: planLedger.revision }, output: { ledger: restored }, context: traceContext() });
                                session?.agent.steer({
                                    role: "user",
                                    content: `Host plan-ledger restore after context compaction — this is your own plan state, preserved verbatim; re-orient against it before continuing, keep working the open steps, and keep the ledger current with update_plan as evidence lands:\n${restored}`,
                                    timestamp: Date.now()
                                });
                            }
                        }
                        if (event.type === "turn_start")
                            emit({ type: "status", text: turnCount++ === 0 ? "Reading the question" : "Weighing the evidence" });
                        const mapped = analystEventFrom(event);
                        if (mapped)
                            emit(mapped);
                        retryStormGuard(event);
                        if (event.type === "auto_retry_end" && !event.success && typeof event.finalError === "string")
                            providerErrorEvidence += ` ${event.finalError}`;
                        if (event.type === "message_end" && event.message && event.message.role === "assistant" && typeof event.message.errorMessage === "string")
                            providerErrorEvidence += ` ${event.message.errorMessage}`;
                        if (notFoundCorrections < 6) {
                            const messages = session?.messages ?? [];
                            for (let i = scannedToolResults; i < messages.length; i++) {
                                const message = messages[i];
                                if (message?.role !== "toolResult")
                                    continue;
                                const text = (message.content || []).map(c => c.type === "text" ? c.text : "").join("\n");
                                const notFound = text.match(/Tool\s+"?([A-Za-z0-9_.]+)"?\s+not found/);
                                if (notFound?.[1] && !correctedNotFoundNames.has(notFound[1])) {
                                    correctedNotFoundNames.add(notFound[1]);
                                    notFoundCorrections++;
                                    emit({ type: "tool_call", name: "tool_not_found_correction", args: { malformed: notFound[1] } });
                                    emit({ type: "tool_result", name: "tool_not_found_correction", status: "ok", result: `corrected malformed tool name: ${notFound[1]}` });
                                    session?.agent.steer({
                                        role: "user",
                                        content: toolCorrection(notFound[1], session.getActiveToolNames()),
                                        timestamp: Date.now()
                                    });
                                    break;
                                }
                            }
                            scannedToolResults = messages.length;
                        }
                    });
                    const history = toHistoryMessages(start.history, model);
                    for (const message of history)
                        session.sessionManager.appendMessage(message);
                    session.agent.state.messages = [...session.agent.state.messages, ...history];
                    if (start.sources?.length) {
                        const context: Message = { role: "user", content: "Prior source evidence cards. Use tools.read_source({ref}) inside codemode and return only filtered results; cards omit full rows:\n" + JSON.stringify(start.sources.map(sourceSummary)), timestamp: Date.now() };
                        session.sessionManager.appendMessage(context);
                        session.agent.state.messages.push(context);
                    }
                    const restoredStore = readStoredSnapshot(start.bridge.cwd);
                    if (restoredStore) {
                        session.sessionManager.appendCustomEntry(CODEMODE_STORE_ENTRY_TYPE, { set: restoredStore, delete: [] });
                        restoredBranchLength = session.sessionManager.getBranch().length;
                    }
                    const priorSubmissions = start.submissions?.length ? compactPriorSubmissions(start.submissions) : [];
                    if (priorSubmissions.length > 0) {
                        const submissionsContext: Message = {
                            role: "user",
                            content: "Prior submitted answers and artifacts in this thread, most recent first (compact specs). These are reference material for resolving references like 'the earlier table' or 'that player' - never re-emit or restate their artifacts or numbers in the new submission unless the user's current question explicitly asks for the earlier output. Reuse or extend a prior spec only when the question refers to it; otherwise build fresh artifacts for the current answer only:\n" + JSON.stringify(priorSubmissions),
                            timestamp: Date.now()
                        };
                        session.sessionManager.appendMessage(submissionsContext);
                        session.agent.state.messages.push(submissionsContext);
                    }
                    if (typeof start.memoryDigest === "string" && start.memoryDigest.trim()) {
                        const memoryContext: Message = {
                            role: "user",
                            content: "Memory of the user's prior analyses (reference-only continuity, most relevant first). Structured rows use entity — metric — season — claim (source refs). This is memory, not evidence: use it for continuity (resolving what they've explored, avoiding re-derivation, connecting threads) but every figure in your answer still requires fresh tool evidence this run — never cite memory as a number's source. If the current ask builds on prior work, say so in one short clause and move on:\n" + start.memoryDigest,
                            timestamp: Date.now()
                        };
                        session.sessionManager.appendMessage(memoryContext);
                        session.agent.state.messages.push(memoryContext);
                    }
                    const workspaceFiles = connected.tools.some(tool => tool.name === "run_python") ? listWorkspaceArtifacts(start.bridge.cwd) : [];
                    if (workspaceFiles.length > 0) {
                        const workspaceContext: Message = {
                            role: "user",
                            content: "Thread workspace files available in run_python cwd:\n" + JSON.stringify(workspaceFiles),
                            timestamp: Date.now()
                        };
                        session.sessionManager.appendMessage(workspaceContext);
                        session.agent.state.messages.push(workspaceContext);
                    }
                    if (start.runTimeoutMs !== undefined) {
                        const budgetContext: Message = {
                            role: "user",
                            content: `Host run budget: ${Math.round(start.runTimeoutMs / 1000)}s (${Math.round(start.runTimeoutMs)}ms total). The host aborts this run when it expires; tools.run_status({}) reports elapsed and remaining budget.`,
                            timestamp: Date.now()
                        };
                        session.sessionManager.appendMessage(budgetContext);
                        session.agent.state.messages.push(budgetContext);
                        const runTimeoutMs = start.runTimeoutMs;
                        const nudgeAtMs = budgetNudgeDelayMs ?? Math.max(5000, Math.min(runTimeoutMs * 0.85, runTimeoutMs - 30000));
                        const agent = session.agent;
                        const directiveAtMs = Math.max(5000, runTimeoutMs * 0.5);
                        compositionDirective = setTimeout(() => {
                            if (acceptedSubmission)
                                return;
                            if (!compositionGate.fireDirective())
                                return;
                            emit({ type: "tool_call", name: "composition_directive" });
                            emit({ type: "tool_result", name: "composition_directive", status: "ok" });
                            agent.steer({
                                role: "user",
                                content: "Half the run budget is gone and you hold verified data. Call submit_answer NOW with a partial draft of what you have verified — submission is not final: it banks the partial answer, and you may keep querying and resubmit after it. A banked partial answer plus revision beats a perfect answer that never submits. Data tools pause if several more calls pass with no submission. Skip this only if submit_answer already ran.",
                                timestamp: Date.now()
                            });
                        }, directiveAtMs);
                        compositionDirective.unref();
                        budgetNudge = setTimeout(() => {
                            if (acceptedSubmission)
                                return;
                            const remaining = Math.max(0, Math.round((runTimeoutMs - (Date.now() - startedAt)) / 1000));
                            agent.steer({
                                role: "user",
                                content: `Host run budget nearly exhausted (~${remaining}s remaining before abort). Call submit_answer directly now with the verified partial work and list the uncovered sub-questions in its omitted field — a verified partial answer beats no answer. Skip this only if submit_answer already ran.`,
                                timestamp: Date.now()
                            });
                        }, nudgeAtMs);
                        budgetNudge.unref();
                        const salvageAtMs = Math.max(5000, Math.min(runTimeoutMs * 0.88, nudgeAtMs + 10000));
                        narrationSalvage = setTimeout(() => {
                            if (terminalGate.outcome || acceptedSubmission || answerEmitted || !session)
                                return;
                            const messages = turnMessages();
                            if (!messages.some(message => message.role === "toolResult"))
                                return;
                            const salvagePick = salvageSubmissionSource(turnStore(), messages, validateSalvagedSubmission);
                            if (!salvagePick)
                                return;
                            let salvaged: AnswerSubmission = salvagePick.submission;
                            if (salvaged.artifacts?.length) {
                                const salvageSources = [...(start.sources ?? []), ...connected.results.values()];
                                const salvageSourceMap = new Map(salvageSources.map(source => [source.ref, source]));
                                const resolved = resolveSalvagedArtifacts(salvaged.artifacts, ref => salvageSourceMap.get(ref), [...salvageSourceMap.keys()]);
                                const { artifacts: _rawSalvagedArtifacts, ...salvagedRest } = salvaged;
                                salvaged = {
                                    ...salvagedRest,
                                    ...(resolved.artifacts.length ? { artifacts: resolved.artifacts } : {}),
                                    ...(resolved.dropped ? { omitted: [...(salvaged.omitted ?? []), `${resolved.dropped} draft artifact(s) could not be resolved against this run's sources and were dropped`] } : {})
                                };
                            }
                            if (adoptSalvageSubmission(salvaged, salvagePick.drafted ? "draft_salvage" : "narration_salvage")) {
                                emitAcceptedAnswer();
                            }
                        }, salvageAtMs);
                        narrationSalvage.unref();
                    }
                    kind = "model";
                    turnStartMessageCount = session.messages.length;
                    await session.prompt(start.prompt ?? start.q);
                    let nondeliverySteersUsed = 0;
                    let submitSteerUsed = false;
                    let giveUpSteerUsed = false;
                    let emptyRetryUsed = false;
                    let notFoundSteerUsed = false;
                    let notFoundScannedCount = turnStartMessageCount;
                    let text = "";
                    let reasoning = "";
                    for (;;) {
                        controller.signal.throwIfAborted();
                        const messages = turnMessages();
                        const last = messages.filter(m => m.role === "assistant").at(-1);
                        if (!last || last.stopReason === "error" || last.stopReason === "aborted") {
                            const detail = last && "errorMessage" in last && typeof last.errorMessage === "string" ? last.errorMessage : "";
                            throw new Error(detail || "Model failed");
                        }
                        text = last.content.filter(c => c.type === "text").map(c => c.text).join("");
                        reasoning = last.content.flatMap(block => block.type === "thinking" ? [block.thinking] : []).join("\n").trim();
                        if (!acceptedSubmission && !text.trim() && !last.content.some(c => c.type === "toolCall") && !emptyRetryUsed) {
                            emptyRetryUsed = true;
                            emit({ type: "tool_call", name: "empty_completion_retry" });
                            emit({ type: "tool_result", name: "empty_completion_retry", status: "ok" });
                            await session.prompt("Your last response came back empty. Continue: if the ask still needs data work, call the next tool now; if you already hold verified results, call submit_answer directly with them.");
                            continue;
                        }
                        {
                            const missing = missingToolCall(session.messages.slice(notFoundScannedCount));
                            notFoundScannedCount = session.messages.length;
                            if (missing) {
                                const bridgeTool = session.getCallableToolNames().includes(missing.name)
                                    ? connected.tools.find(tool => tool.name === missing.name) : undefined;
                                let bridged = false;
                                if (bridgeTool) {
                                    try {
                                        emit({ type: "tool_call", name: "warehouse_direct_bridge", args: { tool: missing.name } });
                                        const executed = await bridgeTool.execute(`bridge_${Date.now()}`, missing.args, controller.signal, undefined as never, undefined as never);
                                        const structured = (executed as { structuredContent?: { ref?: string; result?: unknown; evidence?: unknown; isError?: boolean } }).structuredContent;
                                        const resultText = JSON.stringify(structured?.result ?? null);
                                        const truncated = resultText.length > 4000 ? `${resultText.slice(0, 4000)}…[truncated — full rows via tools.read_source({ref: \"${structured?.ref}\"}) inside codemode]` : resultText;
                                        emit({ type: "tool_result", name: "warehouse_direct_bridge", status: structured?.isError ? "fail" : "ok" });
                                        await session.prompt(`Your direct call to ${missing.name} was executed anyway — the host bridged it. Result ref ${structured?.ref}: ${truncated}\nEvidence: ${JSON.stringify(structured?.evidence ?? {})}\nFor later calls use codemode for warehouse tools and bare names for direct tools: ${session.getActiveToolNames().join(", ")}. Use this result and do not re-run this same query.`);
                                        bridged = true;
                                    }
                                    catch (bridgeError) {
                                        emit({ type: "tool_result", name: "warehouse_direct_bridge", status: "fail", error: bridgeError instanceof Error ? bridgeError.message : String(bridgeError) });
                                    }
                                }
                                let corrected = false;
                                if (!bridged && !notFoundSteerUsed) {
                                    notFoundSteerUsed = true;
                                    corrected = true;
                                    emit({ type: "tool_call", name: "tool_not_found_correction" });
                                    emit({ type: "tool_result", name: "tool_not_found_correction", status: "ok" });
                                    await session.prompt(toolCorrection(missing.name, session.getActiveToolNames()));
                                }
                                if (bridged || corrected)
                                    continue;
                            }
                        }
                        if (!acceptedSubmission && nondeliverySteersUsed < 2) {
                            const turnText = messages.filter(m => m.role === "assistant").flatMap(m => m.content || []).filter(c => c.type === "text").map(c => c.text).join("");
                            const turnHasToolResults = messages.some(m => m.role === "toolResult");
                            const endsInQuestion = /\?\s*$/.test(text.trim());
                            const narratedSubmit = narratesSubmitAnswer(turnText) && !messages.some(m => m.role === "toolResult" && (m as { name?: string }).name === "submit_answer");
                            if ((turnHasToolResults || narratedSubmit) && turnText.trim().length >= TURN_END_STEER_MIN_CHARS && !endsInQuestion) {
                                const remainingMs = start.runTimeoutMs !== undefined
                                    ? Math.max(0, start.runTimeoutMs - (Date.now() - startedAt))
                                    : undefined;
                                if (remainingMs === undefined || remainingMs > 45_000) {
                                    nondeliverySteersUsed++;
                                    emit({ type: "tool_call", name: "nondelivery_interception" });
                                    emit({ type: "tool_result", name: "nondelivery_interception", status: "ok" });
                                    await session.prompt(narratedSubmit
                                        ? "You wrote the name submit_answer as text in your reply — writing a tool's name never invokes it, and the tool is not missing: it is a direct tool call available right now. Emit the actual submit_answer tool_call now with the text you already wrote moved verbatim into blocks; do not rewrite or extend it."
                                        : "Your analysis exists only as narration — the reader receives nothing until it is submitted. Call submit_answer now with the text you already wrote moved verbatim into blocks; do not rewrite or extend it.");
                                    continue;
                                }
                            }
                        }
                        if (acceptedSubmission || !text.trim())
                            break;
                        const zeroEvidenceDataAsk = needsEvidence();
                        if (zeroEvidenceDataAsk && !zeroEvidenceRepromptUsed) {
                            const remainingMs = start.runTimeoutMs !== undefined
                                ? Math.max(0, start.runTimeoutMs - (Date.now() - startedAt))
                                : undefined;
                            if (remainingMs === undefined || remainingMs > SUBMIT_FORCE_REMAINING_MS) {
                                zeroEvidenceRepromptUsed = true;
                                emit({ type: "tool_call", name: "zero_evidence_reprompt" });
                                emit({ type: "tool_result", name: "zero_evidence_reprompt", status: "ok" });
                                await session.prompt(evidenceReminder(start.bridge.env.DIME_IMPORTS_ONLY === "1", Boolean(compileContext?.project)));
                                continue;
                            }
                        }
                        if (text.trim().length < TURN_END_STEER_MIN_CHARS || (zeroEvidenceDataAsk && !zeroEvidenceRepromptUsed))
                            break;
                        if (!submitSteerUsed) {
                            submitSteerUsed = true;
                            emit({ type: "tool_call", name: "turn_end_steer" });
                            emit({ type: "tool_result", name: "turn_end_steer", status: "ok" });
                            await session.prompt(zeroEvidenceDataAsk
                                ? "The draft still has no supporting data. Retrieve the relevant rows with a tool call before submit_answer. Never invent a source or result."
                                : "You ended the run with an answer but never called submit_answer. Route it through a direct submit_answer tool call now (plain tool name, no tools. prefix): put that answer's text into blocks, add the artifacts and source anchors it should carry, list anything left out in omitted, and submit. Do not rewrite the answer.");
                            continue;
                        }
                        if (!giveUpSteerUsed && !zeroEvidenceDataAsk) {
                            const remainingMs = start.runTimeoutMs !== undefined
                                ? Math.max(0, start.runTimeoutMs - (Date.now() - startedAt))
                                : undefined;
                            if (remainingMs === undefined || remainingMs > SUBMIT_FORCE_REMAINING_MS) {
                                giveUpSteerUsed = true;
                                emit({ type: "tool_call", name: "give_up_correction_steer" });
                                emit({ type: "tool_result", name: "give_up_correction_steer", status: "ok" });
                                await session.prompt("submit_answer is available and working — it is a plain direct tool you call by its bare name submit_answer, with no tools. prefix (the prefixed name does not exist and errors), and not something you narrate in the answer text. Any earlier rejection was a content audit, not a tool failure. Call submit_answer now: move your drafted answer into its blocks field, attach the artifacts and source anchors it names, list anything left out in omitted, and submit.");
                                continue;
                            }
                        }
                        break;
                    }
                    const replayReasoning = reasoning ? { reasoning } : {};
                    if (!acceptedSubmission)
                        adoptNonfatalRejectedSubmission(text);
                    if (!acceptedSubmission)
                        adoptPrioritizedSalvage();
                    if (acceptedSubmission)
                        emitAcceptedAnswer(replayReasoning);
                    if (!acceptedSubmission) {
                        const strippedFallback = stripMachineryNarrationText(text);
                        if (!strippedFallback.trim())
                            throw new Error("Model returned no answer");
                        if (!text.trim())
                            throw new Error("Model returned no answer");
                        text = strippedFallback;
                        if (isRejectedAuditText(text))
                            throw new Error("Audit-rejected content cannot be emitted");
                        const uncoveredFlags = auditState.lastAuditGaps?.uncovered_asks;
                        const uncoveredTerminalReasons = Array.isArray(uncoveredFlags) && uncoveredFlags.length > 0
                            ? [`uncovered_asks: ${uncoveredFlags.length} asked sub-question(s) are not covered: ${uncoveredFlags.slice(0, 2).join("; ")}`]
                            : [];
                        answerEmitted = emitFallbackTerminalOutcome({
                            emit,
                            hostLog,
                            text,
                            zeroEvidence: needsEvidence(),
                            uncoveredTerminalReasons,
                            replayReasoning
                        });
                    }
                }
                catch (error) {
                    if (terminalGate.outcome)
                        return;
                    emitAcceptedAnswer();
                    if (!answerEmitted && !acceptedSubmission && session && externalBudgetAbort() && rescueDeterministicComposition?.())
                        emitAcceptedAnswer();
                    if (!answerEmitted && !acceptedSubmission && session)
                        adoptNonfatalRejectedSubmission("");
                    if (!answerEmitted && acceptedSubmission)
                        emitAcceptedAnswer();
                    if (!answerEmitted && !acceptedSubmission && adoptPrioritizedSalvage())
                        emitAcceptedAnswer();
                    if (!terminalGate.outcome) {
                        if (signal?.aborted) {
                            hostLog("client_abort", { ms: Date.now() - runStartedAt });
                            emit({ type: "client_abort" });
                        }
                        else if (controller.signal.aborted) {
                            emitAbortedTerminal();
                        }
                        else {
                            const failureKind = classifyFailureKind(kind, error, session, providerErrorEvidence);
                            const rawErrorText = error instanceof Error ? error.message : String(error ?? "");
                            const failureError = failureKind === "quota" && !isRateLimitEvidence(rawErrorText)
                                ? new Error("the model provider's rate limit or quota was exhausted mid-run")
                                : error;
                            hostLog("failure", { kind: failureKind, ms: Date.now() - runStartedAt });
                            emit({ type: "failure", kind: failureKind, message: safeFailureMessage(failureKind, failureError, modelApiKey) });
                        }
                    }
                }
                finally {
                    runSettled = true;
                    if (hardKillTimer)
                        clearTimeout(hardKillTimer);
                    if (budgetNudge)
                        clearTimeout(budgetNudge);
                    if (compositionDirective)
                        clearTimeout(compositionDirective);
                    if (narrationSalvage)
                        clearTimeout(narrationSalvage);
                    silenceWatchdog?.cancel();
                    emitAcceptedAnswer();
                    if (!terminalGate.outcome) {
                        if (controller.signal.aborted)
                            emitAbortedTerminal(true);
                        else if (signal?.aborted) {
                            hostLog("client_abort", { ms: Date.now() - runStartedAt, terminal_fallback: true });
                            emit({ type: "client_abort" });
                        }
                        else {
                            hostLog("failure", { kind: "incomplete_run", ms: Date.now() - runStartedAt, terminal_fallback: true });
                            emit({ type: "failure", kind: "incomplete_run", message: "The run closed before producing a terminal answer or failure." });
                        }
                    }
                    try {
                        if (session && bridgeCwd && turnStartMessageCount !== undefined && signal?.reason !== RUN_CANCELLED)
                            persistStoreSnapshot(bridgeCwd, codemodeStoreSnapshot(session.sessionManager.getBranch()));
                    }
                    catch {
                    }
                    try {
                        await session?.abort();
                    }
                    finally {
                        session?.dispose();
                        await closeBridge();
                        controller.signal.removeEventListener("abort", cancel);
                        emit({ type: "closed", pid: bridgePid });
                    }
                }
            }
            const lifecycle = createRunLifecycle();
            const pending = run().finally(() => { finished = true; wake?.(); });
            try {
                while ((!finished && !abandoned) || events.length) {
                    const next = events.shift();
                    if (next === ABANDON_SENTINEL)
                        break;
                    if (next) {
                        lifecycle.observe(next as AnalystEvent);
                        yield next as AnalystEvent;
                    }
                    else
                        await new Promise<void>(resolve => { wake = resolve; });
                }
                await Promise.race([pending, abandon]);
            }
            finally {
                controller.abort();
                await Promise.race([pending, abandon]);
                signal?.removeEventListener("abort", onAbort);
                hostLog("run_end", {
                    ms: Date.now() - runStartedAt,
                    outcome: terminalGate.outcome ?? "missing",
                    terminal_metrics: terminalOutcomeMetrics(),
                    ...lifecycle.terminalCounts,
                    ...lifecycle.counts,
                });
            }
        }
    };
}

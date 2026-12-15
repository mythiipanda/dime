import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { objectValue, type SourceRecord } from "./python-tools.js";
import type { AnalystEvent } from "./pi-events.js";
import { canonicalArgsKey, normalizeLoopArgs } from "./pi-shared.js";
import { exactBytesHash, sqlCacheIdentity } from "./evidence-cache.js";

export type CompositionGate = {
    readonly directiveFired: boolean;
    readonly lifted: boolean;
    readonly evidenceSeen: boolean;
    noteEvidence(): void;
    fireDirective(): boolean;
    recordDataCall(): "allow" | "block";
    recordSubmitAttempt(): void;
};

export const COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE = 3;

export function createCompositionGate(): CompositionGate {
    let directiveFired = false;
    let lifted = false;
    let evidenceSeen = false;
    let dataCallsAfterDirective = 0;
    return {
        get directiveFired() { return directiveFired; },
        get lifted() { return lifted; },
        get evidenceSeen() { return evidenceSeen; },
        noteEvidence() { evidenceSeen = true; },
        fireDirective() {
            if (directiveFired || lifted || !evidenceSeen)
                return false;
            directiveFired = true;
            return true;
        },
        recordDataCall() {
            if (!directiveFired || lifted)
                return "allow";
            dataCallsAfterDirective += 1;
            return dataCallsAfterDirective > COMPOSITION_GATE_CALLS_AFTER_DIRECTIVE ? "block" : "allow";
        },
        recordSubmitAttempt() { lifted = true; },
    };
}

export function buildCompositionGateRecord(toolName: string, callId: string) {
    const error = "composition gate: call submit_answer with your current verified partial draft before any further data calls — submission is not final: it banks the partial answer, and you may keep querying and resubmit after it.";
    const payload = {
        ok: false,
        composition_gate: true,
        error,
        summary: "Data tools are paused until you submit the verified partial work already in hand. submit_answer does not end the run — resubmission after revision is unlimited.",
        next_actions: ["Call submit_answer with the verified partial draft now", "Resume data calls freely once any submission attempt is made"]
    };
    const record: SourceRecord = {
        ref: `composition_gate_${toolName.replace(/[^a-zA-Z0-9_]/g, "_")}`,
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


export function userGuardError(kind: "repeat" | "repeat_stop" | "ceiling" | "ceiling_stop" | "gate" | "breaker" | "fanout"): string {
    switch (kind) {
        case "repeat": return "This exact call already ran — reusing its result.";
        case "repeat_stop": return "Run stopped: the analysis kept repeating the same query.";
        case "ceiling": return "Paused: this run reached its data-pull limit.";
        case "ceiling_stop": return "Run stopped: too many data pulls without converging.";
        case "gate": return "Blocked a repeated identical call.";
        case "breaker": return "This data source kept failing — moving past it.";
        case "fanout": return "Blocked a fan-out of identical calls.";
    }
}
export const LOOP_STOP_AFTER_INJECTIONS = 3;
export const SUBMIT_AUDIT_MAX_REJECTIONS = 2;
export const SUBMIT_AUDIT_HARD_BREAKER_REJECTIONS = 3;
export const SUBMIT_AUDIT_LENIENCY_BUDGET_FRACTION = 0.8;

const AUDIT_PRESENTATION_GAP_KEYS = new Set([
    "missing_in_artifacts",
    "no_artifacts_on_artifact_ask",
    "prose_table_without_artifact",
]);

const AUDIT_DERIVED_FEEDBACK_KEYS = new Set([
    "artifact_payload_shape",
    "deliverable_tools",
]);

function auditFlagList(value: unknown): string[] {
    if (Array.isArray(value))
        return value.map(item => String(item));
    if (value === undefined || value === null)
        return [];
    return [String(value)];
}

export function packagingOnlyAuditGaps(gaps: Record<string, unknown>): boolean {
    const keys = Object.keys(gaps).filter(key => !AUDIT_DERIVED_FEEDBACK_KEYS.has(key));
    return keys.length > 0 && keys.every(key => AUDIT_PRESENTATION_GAP_KEYS.has(key));
}

export function auditGapSignature(gaps: Record<string, unknown>): string {
    const parts: string[] = [];
    for (const key of Object.keys(gaps).filter(key => !AUDIT_DERIVED_FEEDBACK_KEYS.has(key)).sort()) {
        const flags = auditFlagList(gaps[key])
            .filter(flag => !/^\+\d+\s+more\b/.test(flag))
            .map(flag => {
                if (key === "unsupported_claims")
                    return flag.split(" | ")[0]?.trim() ?? flag.trim();
                if (key === "missing_in_artifacts")
                    return flag.split(" — ")[0]?.trim() ?? flag.trim();
                return flag.replace(/\s+/g, " ").trim();
            })
            .filter(flag => flag.length > 0)
            .sort();
        if (flags.length > 0)
            parts.push(`${key}=${flags.join("|")}`);
    }
    return parts.join(";");
}

const AUDIT_DISCLOSURE_LABELS: Record<string, string> = {
    missing_in_artifacts: "prose figure(s) not mirrored into artifact payloads",
    uncovered_asks: "asked sub-question(s) not covered",
    no_artifacts_on_artifact_ask: "requested artifact kind(s) missing",
    prose_table_without_artifact: "prose table(s) without a table artifact",
    metric_value_gaps: "requested metric value(s) missing",
    missing_required_tables: "required warehouse table(s) not queried",
    unsupported_claims: "figure(s) without matching tool evidence",
    unevidenced_asks: "narrated facet(s) without tool evidence",
    missing_entities: "asked entity/entities missing",
    season_misalignments: "season or direction alignment issue(s)",
    surrender_with_evidence: "unverified data-access surrender claim(s)",
    no_evidence_on_data_ask: "data answer(s) without evidence",
    limitation_challenges: "unverified limitation claim(s)",
};

export function auditGapDisclosure(gaps: Record<string, unknown>, reason: string): string {
    const parts: string[] = [];
    for (const key of Object.keys(gaps).filter(key => !AUDIT_DERIVED_FEEDBACK_KEYS.has(key)).sort()) {
        const count = auditFlagList(gaps[key]).length;
        if (count === 0)
            continue;
        parts.push(`${count} ${AUDIT_DISCLOSURE_LABELS[key] ?? key.replace(/_/g, " ")}`);
    }
    return parts.length > 0
        ? `audit disclosure (${reason}): ${parts.join("; ")}`
        : `audit disclosure (${reason}): the submission audit ended with unresolved gaps`;
}

export function appendAuditGapDisclosure<S extends { omitted?: string[]; host_notes?: string[] }>(submission: S, gaps: Record<string, unknown>, reason: string): S {
    const disclosure = auditGapDisclosure(gaps, reason);
    submission.omitted = [...new Set([...(submission.omitted ?? []), disclosure])];
    submission.host_notes = [...new Set([...(submission.host_notes ?? []), disclosure])];
    return submission;
}

export type OmissionClass = "hard_violation" | "soft_missing_subpart";

export type OmissionClassification = {
    readonly gapKey: string;
    readonly omissionClass: OmissionClass;
    readonly acknowledgeable: boolean;
};

export type StructuredOmission = {
    readonly entry: string;
    readonly flag: string;
    readonly gapKey: string;
    readonly omissionClass: OmissionClass;
    readonly acknowledgeable: boolean;
};

const HARD_VIOLATION_OMISSION_FLAG_RES = [
    /\bdeficit:(?:not-in-tool-results|wrong-value-candidate)\b/i,
    /\bnon-current(?:-season)? evidence rows\b/i,
    /\bevery season-carrying evidence row is non-current\b/i,
    /\bwrong season(?:'s)? rows\b/i,
    /\bno current-season team can have played\b/i,
    /\bdirectional inversion:\b/i,
];

export function isHardViolationOmissionFlag(flag: string): boolean {
    return HARD_VIOLATION_OMISSION_FLAG_RES.some(pattern => pattern.test(flag));
}

const SOFT_MISSING_SUBPART_AUDIT_GAP_KEYS = new Set([
    "missing_in_artifacts",
    "uncovered_asks",
    "no_artifacts_on_artifact_ask",
    "prose_table_without_artifact",
    "metric_value_gaps",
    "missing_required_tables",
    "missing_entities",
]);

export function classifyOmissionGap(gapKey: string): OmissionClassification {
    const omissionClass: OmissionClass = SOFT_MISSING_SUBPART_AUDIT_GAP_KEYS.has(gapKey) ? "soft_missing_subpart" : "hard_violation";
    return {
        gapKey,
        omissionClass,
        acknowledgeable: omissionClass === "soft_missing_subpart",
    };
}

function omissionFlagVariants(flag: string): string[] {
    const variants = [flag];
    const askedVia = /\(asked via "([^"]+)"\)\s*$/.exec(flag);
    if (askedVia?.[1])
        variants.push(askedVia[1]);
    const metricKey = /^([a-z0-9_]+)\s+\(asked via /i.exec(flag);
    if (metricKey?.[1])
        variants.push(metricKey[1].replace(/_/g, " "));
    return [...new Set(variants)];
}

function omissionEntryMatchesVariant(variant: string, entry: string): boolean {
    const tokens = variant.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 3);
    if (tokens.length === 0)
        return false;
    const norm = entry.toLowerCase();
    if (norm.includes(variant.toLowerCase()) || variant.toLowerCase().includes(norm))
        return true;
    const hits = tokens.filter(t => norm.includes(t)).length;
    return hits / tokens.length >= 0.6;
}

function omissionEntryTextuallyMatchesFlag(flag: string, entry: string): boolean {
    return omissionFlagVariants(flag).some(variant => omissionEntryMatchesVariant(variant, entry));
}

function omissionEntryMatchesFlag(flag: string, entry: string): boolean {
    if (isHardViolationOmissionFlag(flag))
        return false;
    return omissionEntryTextuallyMatchesFlag(flag, entry);
}

export function structuredOmissionForFlag(gapKey: string, flag: string, omitted: readonly string[]): StructuredOmission | undefined {
    const classification = classifyOmissionGap(gapKey);
    const entry = omitted.find(item => omissionEntryTextuallyMatchesFlag(flag, item));
    const acknowledgeable = classification.acknowledgeable && !isHardViolationOmissionFlag(flag);
    return entry === undefined ? undefined : {
        entry,
        flag,
        gapKey,
        omissionClass: acknowledgeable ? classification.omissionClass : "hard_violation",
        acknowledgeable,
    };
}

export function filterOmissionAcknowledgedFlags(gapKey: string, flags: readonly string[], omitted: readonly string[]): string[] {
    return flags.filter(flag => structuredOmissionForFlag(gapKey, flag, omitted)?.acknowledgeable !== true);
}

export function flagAcknowledgedByOmissions(flag: string, omitted: string[]): boolean {
    return omitted.some(item => omissionEntryMatchesFlag(flag, item));
}

function intEnv(name: string, fallback: number): number {
    const raw = process.env[name];
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function callCeilingLimits(): { warn: number; stop: number } {
    const stop = intEnv("DIME_CALL_CEILING_STOP", 140);
    const warn = Math.min(intEnv("DIME_CALL_CEILING_WARN", 80), stop);
    return { warn, stop };
}

type LoopEvidenceDetails = {
    zeroRowShape?: boolean;
    priorRefs?: string[];
    shapeCount?: number;
    shapeToken?: string;
};

export function buildLoopRecord(
    toolName: string,
    callId: string,
    count: number,
    rawArgs: unknown,
    lastRef?: string,
    lastError?: string,
    details?: LoopEvidenceDetails
) {
    const zeroRowShape = details?.zeroRowShape === true;
    const priorRefs = details?.priorRefs ?? (lastRef ? [lastRef] : []);
    const error = zeroRowShape
        ? `${toolName} zero-row loop blocked after ${count} calls with the same row-existence shape — the empty result cannot change within this run; pivot to a materially different filter or finish.`
        : lastError
            ? `${toolName} keeps failing after ${count} equivalent calls (${lastError}) — do not retry it; pivot to a different tool or arguments, or call submit_answer.`
            : `Already called ${toolName} ${count} times with equivalent arguments in this run — already called, pivot or finish.`;
    const recoveryHint = zeroRowShape
        ? `The same table/filter shape already returned zero rows${priorRefs.length > 0 ? ` as ${priorRefs.join(", ")}` : ""}. Cosmetic SQL changes to projection order or aliases, table aliases, ordering, or a positive LIMIT cannot produce rows. Use warehouse_schema only to design one materially different table/entity/season/filter query; otherwise analyze existing refs with run_python or call submit_answer noting the empty result.`
        : lastError
            ? "This call cannot succeed with these arguments. Change parameters/SQL, switch tools (warehouse_schema, run_python, another domain tool), or call submit_answer noting the gap."
            : lastRef
                ? `Reuse prior ref ${lastRef} via tools.read_source, change parameters/SQL, or call submit_answer.`
                : "Change parameters/SQL or call submit_answer.";
    const nextActions = zeroRowShape
        ? ["Reuse the zero-row evidence refs", "Use a materially different table/entity/season/filter only if the ask requires it", "run_python over existing evidence or submit_answer"]
        : lastError
            ? ["Change arguments or tool", "Note the data gap", "Call submit_answer"]
            : ["Inspect prior source ref", "Modify query/parameters", "Call submit_answer"];
    const parsedArgs = objectValue(rawArgs);
    const payload = {
        ok: false,
        loop_detected: true,
        repeated_failure: Boolean(lastError),
        ...(zeroRowShape ? { zero_row_repeat: true, row_existence_shape: true, shape_count: details?.shapeCount ?? count, prior_refs: priorRefs } : {}),
        error,
        summary: zeroRowShape
            ? `Blocked ${toolName} zero-row shape repeat (#${count}) — prior zero-row evidence already settles this shape; no rows can appear by reformatting the query.`
            : lastError
                ? `Blocked repeated ${toolName} call (#${count}) — it failed every time with equivalent arguments; retrying is wasted. Pivot now.`
                : `Blocked repeated ${toolName} call (#${count}) with equivalent arguments — pivot to a different tool/args or call submit_answer.`,
        args: parsedArgs ? JSON.parse(canonicalArgsKey(parsedArgs)) : {},
        ...(lastError ? { last_error: lastError } : {}),
        recovery_hint: recoveryHint,
        next_actions: nextActions
    };
    const shapeRef = zeroRowShape && details?.shapeToken ? `zerorow_${count}_${details.shapeToken}` : `loop_${count}_${toolName.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    const record: SourceRecord = {
        ref: shapeRef,
        callId,
        tool: toolName as SourceRecord["tool"],
        ...(parsedArgs ? { args: parsedArgs } : {}),
        response: {
            isError: true,
            structuredContent: payload,
            content: [{ type: "text", text: JSON.stringify(payload) }]
        }
    };
    return { record, payload };
}

export function buildLoopStopRecord(
    toolName: string,
    callId: string,
    count: number
) {
    const error = `Run stopped: ${toolName} called ${count} times with equivalent arguments after repeated pivot warnings.`;
    const payload = {
        ok: false,
        loop_terminated: true,
        stop_reason: "tool_call_loop",
        error,
        summary: `${toolName} kept re-calling with equivalent arguments after ${LOOP_STOP_AFTER_INJECTIONS} pivot warnings — the run is being terminated so it does not burn the remaining budget.`,
        next_actions: ["Call submit_answer with verified partial work"]
    };
    const record: SourceRecord = {
        ref: `loop_stop_${count}_${toolName.replace(/[^a-zA-Z0-9_]/g, "_")}`,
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

export function buildCallCeilingRecord(toolName: string, callId: string, count: number) {
    const error = `High tool-call count (${count}) — wrap up and submit verified work now with submit_answer instead of opening new queries.`;
    const payload = {
        ok: false,
        call_ceiling: true,
        error,
        summary: `This run has already spent ${count} tool calls; churning more queries burns the run budget without improving the answer.`,
        next_actions: ["Call submit_answer with verified partial work", "List uncovered sub-questions in its omitted field"]
    };
    const record: SourceRecord = {
        ref: `call_ceiling_${count}_${toolName.replace(/[^a-zA-Z0-9_]/g, "_")}`,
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

export function buildCallCeilingStopRecord(toolName: string, callId: string, count: number) {
    const error = `Run stopped: ${count} tool calls in a single run exceeded the churn ceiling. Wrap up verified partial work in the next run.`;
    const payload = {
        ok: false,
        loop_terminated: true,
        stop_reason: "tool_call_churn",
        error,
        summary: `The run kept issuing varied tool calls past the churn ceiling — terminating so it does not burn the remaining budget on dithering.`,
        next_actions: ["Call submit_answer with verified partial work"]
    };
    const record: SourceRecord = {
        ref: `churn_stop_${count}_${toolName.replace(/[^a-zA-Z0-9_]/g, "_")}`,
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

const EVALUATION_DATE_TOOLS = new Set([
    "get_cap_scenario",
    "get_trade_check",
    "get_trade_legality",
    "get_trade_partners"
]);

export function leagueEvaluationDate(now: Date = new Date()): string {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(now);
    const values = Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

export function materializeEvaluationDateArg(toolName: string, args: Record<string, unknown>, now?: Date): Record<string, unknown> {
    if (!EVALUATION_DATE_TOOLS.has(toolName))
        return args;
    const value = args.evaluation_date;
    if (value === undefined || value === null || value === "") {
        try {
            args.evaluation_date = leagueEvaluationDate(now);
        }
        catch {
        }
    }
    return args;
}

export function loopArgsKey(toolName: string, rawArgs: unknown): string {
    const source = rawArgs !== null && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs as Record<string, unknown> : {};
    materializeEvaluationDateArg(toolName, source);
    const plain = { ...source };
    materializeEvaluationDateArg(toolName, plain);
    if (EVALUATION_DATE_TOOLS.has(toolName) && typeof plain.evaluation_date === "string")
        plain.evaluation_date = `evaluation-date-sha256:${exactBytesHash(plain.evaluation_date)}`;
    if (toolName === "sql_exec" && typeof plain.sql === "string")
        plain.sql = sqlCacheIdentity(plain.sql);
    return `${toolName}:${canonicalArgsKey(normalizeLoopArgs(plain))}`;
}

const POOL_ARG_KEY_RE = /^(player|player_name|player_id|name)$/i;
const TEAM_ARG_KEY_RE = /^(team|team_id|team_name|team_abbr|team_abbreviation)$/i;
const TEAM_POOL_TOOLS = new Set(["get_lineup_stats", "get_lineups"]);
export const POOL_FANOUT_HINT_AT = 3;

export function poolSignature(toolName: string, rawArgs: unknown): { key: string; entity: string; entityKind: "players" | "teams" } | undefined {
    const parsed = objectValue(rawArgs);
    if (!parsed)
        return undefined;
    const argKeyRe = TEAM_POOL_TOOLS.has(toolName) ? TEAM_ARG_KEY_RE : POOL_ARG_KEY_RE;
    let entity: string | undefined;
    for (const [k, v] of Object.entries(parsed)) {
        if (argKeyRe.test(k) && (typeof v === "string" || typeof v === "number") && String(v).trim())
            entity = String(v).trim().toLowerCase();
    }
    if (!entity)
        return undefined;
    return { key: toolName, entity, entityKind: TEAM_POOL_TOOLS.has(toolName) ? "teams" : "players" };
}

const DEFAULT_RETRY_TIME_BUDGET_MS = 90_000;
const DEFAULT_RETRY_HARD_CEILING_MS = 300_000;
const RETRY_HARD_CEILING_BUDGET_FRACTION = 0.4;

const DEFAULT_SILENCE_WATCHDOG_MS = 300_000;

export function silenceWatchdogMs(overrideMs?: number): number {
    return overrideMs ?? DEFAULT_SILENCE_WATCHDOG_MS;
}

export function createSilenceWatchdog(onFire: () => void, thresholdMs: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fired = false;
    let cancelled = false;
    const arm = () => {
        if (fired || cancelled)
            return;
        if (timer)
            clearTimeout(timer);
        timer = setTimeout(() => {
            if (fired || cancelled)
                return;
            fired = true;
            onFire();
        }, thresholdMs);
        timer.unref();
    };
    arm();
    return {
        reset: arm,
        cancel: () => {
            cancelled = true;
            if (timer)
                clearTimeout(timer);
        },
        hasFired: () => fired
    };
}

export function retryHardCeilingMs(runTimeoutMs: number | undefined, ceilingMs: number = DEFAULT_RETRY_HARD_CEILING_MS): number {
    if (runTimeoutMs === undefined)
        return ceilingMs;
    return Math.min(ceilingMs, runTimeoutMs * RETRY_HARD_CEILING_BUDGET_FRACTION);
}

export function createProviderRetryStormGuard(
    emit: (event: AnalystEvent) => void,
    stopRun: (reason: string) => void,
    onRetryBudget?: (burnedMs: number) => void,
    retryBudgetMs: number = DEFAULT_RETRY_TIME_BUDGET_MS,
    onHardCeiling?: (burnedMs: number) => void,
    hardCeilingMs: number = DEFAULT_RETRY_HARD_CEILING_MS
) {
    let exhausted = 0;
    let retryDelayMs = 0;
    let budgetFired = false;
    let ceilingFired = false;
    return (event: AgentSessionEvent) => {
        if (event.type === "auto_retry_start") {
            retryDelayMs += event.delayMs;
            if (!budgetFired && retryDelayMs >= retryBudgetMs && onRetryBudget) {
                budgetFired = true;
                onRetryBudget(retryDelayMs);
            }
            if (!ceilingFired && retryDelayMs >= hardCeilingMs && onHardCeiling) {
                ceilingFired = true;
                onHardCeiling(retryDelayMs);
            }
            return;
        }
        if (event.type !== "auto_retry_end" || event.success)
            return;
        exhausted += 1;
        if (exhausted === 1) {
            const detail = typeof event.finalError === "string" && event.finalError ? event.finalError : "provider unavailable";
            stopRun(`Run stopped: provider call exhausted all retries against a saturated lane (${detail}). Retry the task when the provider recovers.`);
        }
    };
}

export const WEB_TOOLS = new Set(["web_search", "web_fetch"]);
export const FANOUT_BLOCK_AT = 8;
export const FANOUT_EXEMPT_TOOLS = new Set(["sql_exec", "run_python", "web_search", "web_fetch", "warehouse_schema", "get_warehouse_freshness", "load_skill", "run_status", "codemode", "submit_answer", "verify_answer_numbers"]);
export function createFanoutGuard() {
    const attempts = new Map<string, number>();
    return {
        check(toolName: string): { blocked: boolean; count: number } {
            if (FANOUT_EXEMPT_TOOLS.has(toolName)) return { blocked: false, count: 0 };
            const count = (attempts.get(toolName) ?? 0) + 1;
            attempts.set(toolName, count);
            return { blocked: count >= FANOUT_BLOCK_AT, count };
        }
    };
}

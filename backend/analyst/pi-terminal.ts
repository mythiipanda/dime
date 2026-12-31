import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export type TerminalOutcome = "answer" | "failure" | "client_abort";

export type TerminalOutcomeCounts = Record<TerminalOutcome, number> & {
    suppressed_terminal_events: number;
    closed_runs: number;
};

const terminalOutcomeCounts: TerminalOutcomeCounts = {
    answer: 0,
    failure: 0,
    client_abort: 0,
    suppressed_terminal_events: 0,
    closed_runs: 0,
};

export function terminalOutcomeMetrics(): TerminalOutcomeCounts {
    return { ...terminalOutcomeCounts };
}

export function recordTerminalRunClosed(): void {
    terminalOutcomeCounts.closed_runs += 1;
}

export function terminalEventOutcome(event: { type: string }): TerminalOutcome | undefined {
    if (event.type === "answer")
        return "answer";
    if (event.type === "failure")
        return "failure";
    if (event.type === "client_abort")
        return "client_abort";
    return undefined;
}

export function createTerminalOutcomeGate(recordOutcome: (outcome: TerminalOutcome) => void = outcome => { terminalOutcomeCounts[outcome] += 1; }) {
    let outcome: TerminalOutcome | undefined;
    return {
        accept(event: { type: string }): boolean {
            const next = terminalEventOutcome(event);
            if (!next)
                return true;
            if (outcome) {
                terminalOutcomeCounts.suppressed_terminal_events += 1;
                return false;
            }
            outcome = next;
            recordOutcome(next);
            return true;
        },
        get outcome() {
            return outcome;
        }
    };
}

function canonicalTerminalJson(value: unknown): string {
    if (value === undefined || typeof value === "function" || typeof value === "symbol")
        return "null";
    if (typeof value === "string")
        return JSON.stringify(value.trim().replace(/\s+/g, " "));
    if (value === null || typeof value !== "object")
        return JSON.stringify(value) ?? "null";
    if (Array.isArray(value))
        return "[" + value.map(item => canonicalTerminalJson(item)).join(",") + "]";
    const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined && typeof entry !== "function" && typeof entry !== "symbol")
        .sort(([left], [right]) => left.localeCompare(right));
    return "{" + entries.map(([key, entry]) => JSON.stringify(key) + ":" + canonicalTerminalJson(entry)).join(",") + "}";
}

export function normalizeAuditText(text: string): string {
    return text.trim().replace(/\s+/g, " ");
}

export function submissionAuditContentKey(submission: { blocks: unknown; artifacts?: unknown }): string {
    return canonicalTerminalJson({ artifacts: submission.artifacts ?? [], blocks: submission.blocks });
}

const FATAL_AUDIT_GAP_KEYS = new Set([
    "leaderframe_conflicts",
    "limitation_challenges",
    "no_evidence_on_data_ask",
    "season_misalignments",
    "surrender_with_evidence",
    "unevidenced_asks",
    "unsupported_claims",
]);

export function fatalAuditGapKeys(gaps: Record<string, unknown> | undefined): string[] {
    return Object.keys(gaps ?? {}).filter(key => FATAL_AUDIT_GAP_KEYS.has(key)).sort();
}

export function auditGapsAreFatal(gaps: Record<string, unknown> | undefined): boolean {
    if (!gaps)
        return true;
    return fatalAuditGapKeys(gaps).length > 0;
}

export async function closeBridgeProcess(input: {
    close: () => unknown;
    pid?: number;
    timeoutMs?: number;
    reapMs?: number;
}): Promise<void> {
    let expired = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const closing = Promise.resolve().then(() => input.close()).then(() => false, () => false);
    const deadline = new Promise<true>(resolve => {
        timeout = setTimeout(() => {
            expired = true;
            resolve(true);
        }, input.timeoutMs ?? 2_000);
        timeout.unref();
    });
    await Promise.race([closing, deadline]);
    if (timeout)
        clearTimeout(timeout);
    if (input.pid === undefined)
        return;
    const aliveNow = () => {
        try {
            process.kill(input.pid as number, 0);
            return true;
        }
        catch {
            return false;
        }
    };
    if (!aliveNow())
        return;
    if (!expired)
        await new Promise<void>(resolve => {
            setTimeout(resolve, input.reapMs ?? 300);
        });
    if (!aliveNow())
        return;
    try {
        const cmdline = process.platform === "darwin"
            ? execFileSync("/bin/ps", ["-ww", "-p", String(input.pid), "-o", "command="], { encoding: "utf8", timeout: 500 })
            : readFileSync(`/proc/${input.pid}/cmdline`, "utf8");
        if (!/(?:^|[\/\s\0])python_tools\.py(?:[\s\0]|$)/.test(cmdline))
            return;
        process.kill(input.pid, "SIGKILL");
    }
    catch {
    }
    let reapTimer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
        closing,
        new Promise<void>(resolve => {
            reapTimer = setTimeout(resolve, input.reapMs ?? 150);
        })
    ]);
    if (reapTimer)
        clearTimeout(reapTimer);
}

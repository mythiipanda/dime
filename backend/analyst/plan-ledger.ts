import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";

export const PLAN_STEP_STATUSES = ["pending", "in_progress", "evidence", "verified", "answered", "blocked", "dropped"] as const;
export type PlanStepStatus = (typeof PLAN_STEP_STATUSES)[number];

export const PLAN_DELIVERABLE_STATUSES = ["pending", "delivered", "dropped"] as const;
export type PlanDeliverableStatus = (typeof PLAN_DELIVERABLE_STATUSES)[number];

export type PlanStep = {
    id: string;
    ask: string;
    status: PlanStepStatus;
    artifact?: string;
    evidence_refs: string[];
    note?: string;
};

export type PlanDeliverable = {
    id: string;
    description: string;
    kind?: string;
    status: PlanDeliverableStatus;
    note?: string;
};

export type PlanLedger = {
    goal: string;
    steps: PlanStep[];
    deliverables: PlanDeliverable[];
    evidence_log: string[];
    revision: number;
};

export type PlanLedgerUpdate = {
    goal?: string;
    steps?: readonly Partial<PlanStep>[];
    deliverables?: readonly Partial<PlanDeliverable>[];
};

const MAX_STEPS = 24;
const MAX_DELIVERABLES = 16;
const MAX_EVIDENCE_LOG = 120;
const MAX_STEP_EVIDENCE = 12;
const MAX_TEXT = 400;
const MAX_ID = 80;

function clampText(value: unknown, max = MAX_TEXT): string | undefined {
    if (typeof value !== "string")
        return undefined;
    const trimmed = value.trim();
    if (!trimmed)
        return undefined;
    return trimmed.length <= max ? trimmed : trimmed.slice(0, max - 1) + "…";
}

function clampId(value: unknown): string | undefined {
    return clampText(value, MAX_ID);
}

function stepStatus(value: unknown): PlanStepStatus | undefined {
    return typeof value === "string" && (PLAN_STEP_STATUSES as readonly string[]).includes(value) ? value as PlanStepStatus : undefined;
}

function deliverableStatus(value: unknown): PlanDeliverableStatus | undefined {
    return typeof value === "string" && (PLAN_DELIVERABLE_STATUSES as readonly string[]).includes(value) ? value as PlanDeliverableStatus : undefined;
}

function refList(value: unknown): string[] {
    if (!Array.isArray(value))
        return [];
    const out: string[] = [];
    for (const entry of value) {
        const ref = clampText(entry, 120);
        if (ref && !out.includes(ref))
            out.push(ref);
        if (out.length >= MAX_STEP_EVIDENCE)
            break;
    }
    return out;
}

export function createPlanLedger(goal = ""): PlanLedger {
    return { goal, steps: [], deliverables: [], evidence_log: [], revision: 0 };
}

export function ledgerHasContent(ledger: PlanLedger): boolean {
    return ledger.revision > 0 || ledger.steps.length > 0 || ledger.deliverables.length > 0;
}

export function recordLedgerEvidence(ledger: PlanLedger, ref: string): boolean {
    if (typeof ref !== "string" || !ref || ledger.evidence_log.includes(ref))
        return false;
    ledger.evidence_log.push(ref);
    if (ledger.evidence_log.length > MAX_EVIDENCE_LOG)
        ledger.evidence_log.splice(0, ledger.evidence_log.length - MAX_EVIDENCE_LOG);
    return true;
}

function upsertStep(ledger: PlanLedger, update: Partial<PlanStep>): string | undefined {
    const id = clampId(update.id);
    if (!id)
        return "step missing id";
    const existing = ledger.steps.find(step => step.id === id);
    if (!existing) {
        if (ledger.steps.length >= MAX_STEPS)
            return `step cap reached (${MAX_STEPS})`;
        const ask = clampText(update.ask);
        if (!ask)
            return `step ${id} missing ask`;
        ledger.steps.push({
            id,
            ask,
            status: stepStatus(update.status) ?? "pending",
            ...(clampText(update.artifact, 60) ? { artifact: clampText(update.artifact, 60) } : {}),
            evidence_refs: refList(update.evidence_refs),
            ...(clampText(update.note) ? { note: clampText(update.note) } : {}),
        });
        return undefined;
    }
    const ask = clampText(update.ask);
    if (ask)
        existing.ask = ask;
    const status = stepStatus(update.status);
    if (status)
        existing.status = status;
    const artifact = clampText(update.artifact, 60);
    if (artifact)
        existing.artifact = artifact;
    const note = clampText(update.note);
    if (note)
        existing.note = note;
    for (const ref of refList(update.evidence_refs))
        if (!existing.evidence_refs.includes(ref) && existing.evidence_refs.length < MAX_STEP_EVIDENCE)
            existing.evidence_refs.push(ref);
    return undefined;
}

function upsertDeliverable(ledger: PlanLedger, update: Partial<PlanDeliverable>): string | undefined {
    const id = clampId(update.id);
    if (!id)
        return "deliverable missing id";
    const existing = ledger.deliverables.find(deliverable => deliverable.id === id);
    if (!existing) {
        if (ledger.deliverables.length >= MAX_DELIVERABLES)
            return `deliverable cap reached (${MAX_DELIVERABLES})`;
        const description = clampText(update.description);
        if (!description)
            return `deliverable ${id} missing description`;
        ledger.deliverables.push({
            id,
            description,
            ...(clampText(update.kind, 60) ? { kind: clampText(update.kind, 60) } : {}),
            status: deliverableStatus(update.status) ?? "pending",
            ...(clampText(update.note) ? { note: clampText(update.note) } : {}),
        });
        return undefined;
    }
    const description = clampText(update.description);
    if (description)
        existing.description = description;
    const kind = clampText(update.kind, 60);
    if (kind)
        existing.kind = kind;
    const status = deliverableStatus(update.status);
    if (status)
        existing.status = status;
    const note = clampText(update.note);
    if (note)
        existing.note = note;
    return undefined;
}

export function applyPlanUpdate(ledger: PlanLedger, update: PlanLedgerUpdate): string[] {
    const problems: string[] = [];
    const goal = clampText(update.goal, 600);
    if (goal)
        ledger.goal = goal;
    for (const step of update.steps ?? []) {
        const problem = upsertStep(ledger, step);
        if (problem)
            problems.push(problem);
    }
    for (const deliverable of update.deliverables ?? []) {
        const problem = upsertDeliverable(ledger, deliverable);
        if (problem)
            problems.push(problem);
    }
    ledger.revision += 1;
    return problems;
}

export function ledgerProgressSummary(ledger: PlanLedger) {
    const stepsByStatus: Record<string, number> = {};
    for (const step of ledger.steps)
        stepsByStatus[step.status] = (stepsByStatus[step.status] ?? 0) + 1;
    const openSteps = ledger.steps
        .filter(step => step.status !== "answered" && step.status !== "dropped")
        .map(step => `${step.id}: ${step.ask} [${step.status}]`);
    const pendingDeliverables = ledger.deliverables
        .filter(deliverable => deliverable.status === "pending")
        .map(deliverable => `${deliverable.id}: ${deliverable.description}${deliverable.kind ? ` (${deliverable.kind})` : ""}`);
    return {
        ...(ledger.goal ? { goal: ledger.goal } : {}),
        revision: ledger.revision,
        steps_total: ledger.steps.length,
        steps_by_status: stepsByStatus,
        open_steps: openSteps,
        deliverables_total: ledger.deliverables.length,
        deliverables_pending: pendingDeliverables,
        deliverables_delivered: ledger.deliverables.filter(deliverable => deliverable.status === "delivered").length,
        evidence_refs_collected: ledger.evidence_log.length,
        informational: "plan ledger state — visibility only, not an audit gate",
    };
}

export function renderPlanLedger(ledger: PlanLedger): string {
    const lines: string[] = [];
    lines.push(`plan ledger (revision ${ledger.revision})`);
    if (ledger.goal)
        lines.push(`goal: ${ledger.goal}`);
    if (ledger.steps.length > 0) {
        lines.push("steps:");
        for (const step of ledger.steps) {
            const refs = step.evidence_refs.length > 0 ? ` evidence: ${step.evidence_refs.join(", ")}` : "";
            const note = step.note ? ` — ${step.note}` : "";
            lines.push(`- [${step.status}] ${step.id}: ${step.ask}${step.artifact ? ` (artifact: ${step.artifact})` : ""}${refs}${note}`);
        }
    }
    if (ledger.deliverables.length > 0) {
        lines.push("deliverables:");
        for (const deliverable of ledger.deliverables)
            lines.push(`- [${deliverable.status}] ${deliverable.id}: ${deliverable.description}${deliverable.kind ? ` (${deliverable.kind})` : ""}`);
    }
    if (ledger.evidence_log.length > 0)
        lines.push(`evidence refs collected this run (${ledger.evidence_log.length}): ${ledger.evidence_log.slice(-20).join(", ")}`);
    return lines.join("\n");
}

const planStepSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: MAX_ID }),
    ask: Type.Optional(Type.String({ maxLength: MAX_TEXT })),
    status: Type.Optional(Type.Union([Type.Literal("pending"), Type.Literal("in_progress"), Type.Literal("evidence"), Type.Literal("verified"), Type.Literal("answered"), Type.Literal("blocked"), Type.Literal("dropped")])),
    artifact: Type.Optional(Type.String({ maxLength: 60 })),
    evidence_refs: Type.Optional(Type.Array(Type.String({ maxLength: 120 }), { maxItems: MAX_STEP_EVIDENCE })),
    note: Type.Optional(Type.String({ maxLength: MAX_TEXT })),
}, { additionalProperties: false });

const planDeliverableSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: MAX_ID }),
    description: Type.Optional(Type.String({ maxLength: MAX_TEXT })),
    kind: Type.Optional(Type.String({ maxLength: 60 })),
    status: Type.Optional(Type.Union([Type.Literal("pending"), Type.Literal("delivered"), Type.Literal("dropped")])),
    note: Type.Optional(Type.String({ maxLength: MAX_TEXT })),
}, { additionalProperties: false });

export function createPlanLedgerTool(ledger: PlanLedger, onUpdate?: (snapshot: PlanLedger) => void) {
    return defineTool({
        name: "update_plan",
        label: "Update plan ledger",
        description: "Write or update the run's plan ledger: the goal, one step per sub-ask with its status, and the deliverables checklist. Call it once the plan is clear, then again as steps move (pending/in_progress/evidence/verified/answered/blocked/dropped) and before submit_answer. The ledger survives context compaction verbatim and is the run's memory of what it still owes; it never blocks or gates anything.",
        parameters: Type.Object({
            goal: Type.Optional(Type.String({ maxLength: 600 })),
            steps: Type.Optional(Type.Array(planStepSchema, { maxItems: MAX_STEPS })),
            deliverables: Type.Optional(Type.Array(planDeliverableSchema, { maxItems: MAX_DELIVERABLES })),
        }, { additionalProperties: false }),
        async execute(_callId, args) {
            const problems = applyPlanUpdate(ledger, args as PlanLedgerUpdate);
            const snapshot: PlanLedger = {
                goal: ledger.goal,
                steps: ledger.steps.map(step => ({ ...step, evidence_refs: [...step.evidence_refs] })),
                deliverables: ledger.deliverables.map(deliverable => ({ ...deliverable })),
                evidence_log: [...ledger.evidence_log],
                revision: ledger.revision,
            };
            try {
                onUpdate?.(snapshot);
            }
            catch {
            }
            const payload = {
                ok: problems.length === 0,
                ...(problems.length > 0 ? { rejected_parts: problems } : {}),
                revision: ledger.revision,
                ledger: renderPlanLedger(ledger),
                progress: ledgerProgressSummary(ledger),
            };
            return {
                content: [{ type: "text", text: JSON.stringify(payload) }],
                details: undefined,
                structuredContent: payload,
            };
        },
    });
}

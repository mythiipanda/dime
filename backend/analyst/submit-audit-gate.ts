import type { NumericAudit } from "./verify-answer.js";

export type HardViolationPartition = {
    hardClaim: string[];
    hardEvidence: string[];
};

export function partitionHardViolations(
    audit: NumericAudit,
    isAcknowledged: (flag: string) => boolean
): HardViolationPartition {
    const hardClaim = [
        ...(audit.impossible_games_played_claims ?? []),
        ...(audit.claim_season_violations ?? []),
        ...(audit.directional_inversions ?? [])
    ];
    const hardEvidence = (audit.evidence_season_violations ?? []).filter(flag => !isAcknowledged(flag));
    return { hardClaim, hardEvidence };
}

export type SubmitAuditGateInput = {
    hardClaim: string[];
    hardEvidence: string[];
    hasSoftGaps: boolean;
    zeroEvidenceOnSubmit: boolean;
    rejections: number;
    maxRejections: number;
    budgetFraction: number;
    leniencyFraction: number;
};

export type SubmitAuditGateVerdict =
    | { kind: "accept" }
    | { kind: "accept_leniency_rejections" }
    | { kind: "accept_leniency_budget" }
    | { kind: "reject_hard" }
    | { kind: "reject_soft" };

export function decideSubmitAuditGate(input: SubmitAuditGateInput): SubmitAuditGateVerdict {
    if (input.hardClaim.length > 0 || input.hardEvidence.length > 0)
        return { kind: "reject_hard" };
    if (!input.hasSoftGaps && !input.zeroEvidenceOnSubmit)
        return { kind: "accept" };
    if (input.rejections >= input.maxRejections)
        return { kind: "accept_leniency_rejections" };
    if (!input.zeroEvidenceOnSubmit && input.budgetFraction >= input.leniencyFraction)
        return { kind: "accept_leniency_budget" };
    return { kind: "reject_soft" };
}

export function buildHardGateFeedback(args: {
    hardClaim: string[];
    hardEvidence: string[];
    gaps: Record<string, unknown>;
    hardRejections: number;
}): string {
    const { hardClaim, hardEvidence, gaps, hardRejections } = args;
    const sections: string[] = [];
    sections.push(
        `Not submitted — HARD STOP (deterministic evidence violation, hard rejection ${hardRejections}). ` +
        `This is not a heuristic gap and persistence never ships it: resubmitting the same content, waiting out the rejection budget, or running down the clock will not get this answer through, because the violations below are arithmetic or calendar facts, not judgement calls.`
    );
    if (hardClaim.length > 0) {
        sections.push(
            `Violations inside the answer itself (these can only be cleared by changing the answer, never by an omitted entry): ${hardClaim.join(" | ")}`
        );
    }
    if (hardEvidence.length > 0) {
        sections.push(
            `Violations in the evidence behind the answer: ${hardEvidence.join(" | ")}`
        );
    }
    sections.push(
        `Exactly two exits exist. (1) Correct the evidence or the claim as each flag instructs: re-query the current-season source with an explicit season filter, restate the figures from those rows, and the gate clears on its own because the audit recomputes on whatever you submit next. ` +
        `(2) If the correct figure genuinely cannot be produced — the warehouse does not hold current-season rows for it, or the evidence conflict cannot be resolved — ship the honest partial answer instead: delete every claim and artifact figure the flags name from your blocks and artifacts, answer everything else fully, and record what you could not answer in the omitted field (name the exact sub-question or figure there). That partial submission passes the gate immediately.`
    );
    if (hardEvidence.length > 0 && hardClaim.length === 0) {
        sections.push(
            `Because none of the flagged figures appear in your answer text, an omitted entry that names the affected sub-question is itself a sufficient exit for the evidence-level flags — but only while the answer does not restate the bad figures.`
        );
    }
    if (Object.keys(gaps).length > 0) {
        sections.push(
            `Advisory gaps also present (these do not hard-block, but fix them in the same resubmission): ${JSON.stringify(gaps)}`
        );
    }
    return sections.join(" ");
}

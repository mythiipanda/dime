import { auditAnswerNumbers, auditSurrenderClaims, unauditedGapDisclosures } from "./verify-answer.js";
import { flagAcknowledgedByOmissions } from "./pi-runtime-policy.js";
import type { AnswerSubmission } from "./submit-tool.js";
import type { SourceRecord } from "./python-tools.js";

export type SalvageAuditVerdict = {
    disclosures: string[];
    fatalReasons: string[];
};

function liveFlags(flags: readonly string[], acknowledged: (flag: string) => boolean): string[] {
    return flags.filter(flag => !acknowledged(flag));
}

export function auditSalvageSubmission(
    submission: AnswerSubmission,
    sources: readonly SourceRecord[],
    question: string | undefined,
    honorInteractiveBreaker = false
): SalvageAuditVerdict {
    const audit = auditAnswerNumbers(submission, [...sources], question);
    const omitted = [...(submission.omitted ?? [])];
    const acknowledged = (flag: string) => flagAcknowledgedByOmissions(flag, omitted);
    const fatalReasons: string[] = [];
    const unsupported = liveFlags(audit.unsupported_claims, acknowledged);
    if (unsupported.length > 2)
        fatalReasons.push(`unsupported_claims: ${unsupported.length} figure(s) in the composed submission trace to no tool output`);
    const unevidenced = liveFlags(audit.unevidenced_asks, acknowledged);
    if (unevidenced.length > 0)
        fatalReasons.push(`unevidenced_asks: ${unevidenced.length} narrated ask facet(s) have no backing tool evidence: ${unevidenced.slice(0, 2).join("; ")}`);
    const seasonMisalignments = liveFlags(audit.season_misalignments ?? [], acknowledged);
    if (seasonMisalignments.length > 0)
        fatalReasons.push(`season_misalignments: ${seasonMisalignments.length} season-alignment violation(s): ${seasonMisalignments.slice(0, 2).join("; ")}`);
    const uncovered = liveFlags(audit.uncovered_asks, acknowledged);
    if (uncovered.length > 0)
        fatalReasons.push(`uncovered_asks: ${uncovered.length} asked sub-question(s) are not covered: ${uncovered.slice(0, 2).join("; ")}`);
    const entities = liveFlags(audit.missing_entities, acknowledged);
    if (entities.length > 0)
        fatalReasons.push(`missing_entities: asked entities not named in the answer: ${entities.join(", ")}`);
    const surrenderFlags = auditSurrenderClaims(submission, sources, question);
    if (surrenderFlags.length > 0)
        fatalReasons.push(`surrender_with_evidence: ${surrenderFlags[0]}`);
    if (fatalReasons.length > 0) {
        if (!honorInteractiveBreaker)
            return { disclosures: [], fatalReasons };
        const fabricationVolume = fatalReasons.filter(reason => reason.startsWith("unsupported_claims"));
        if (fabricationVolume.length > 0)
            return { disclosures: [], fatalReasons: fabricationVolume };
        const honored = fatalReasons.map(reason => `terminal audit honoring the interactive circuit breaker — ${reason}; disclosed rather than blocked because this run already exhausted the audit repair budget`);
        return { disclosures: [...honored, ...unauditedGapDisclosures(audit, acknowledged)], fatalReasons: [] };
    }
    const disclosures = unauditedGapDisclosures(audit, acknowledged);
    return { disclosures, fatalReasons };
}

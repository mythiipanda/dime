import {
    SUBMIT_AUDIT_MAX_REJECTIONS,
    SUBMIT_AUDIT_LENIENCY_BUDGET_FRACTION,
    appendAuditGapDisclosure,
    auditGapSignature,
    packagingOnlyAuditGaps,
    flagAcknowledgedByOmissions,
} from "./pi-runtime-policy.js";
import {
    artifactKindSkeletons,
    askClauses,
    auditAnswerNumbers,
    auditLimitationClaims,
    auditSurrenderClaims,
    autoMirrorArtifacts,
    collectVerbatimRowNumbers,
    isDataAsk,
    limitationChallengeAdvisory,
    loadWarehouseInventory,
    missingRequiredTables,
    ZERO_EVIDENCE_DATA_ASK_FLAG,
} from "./verify-answer.js";
import type { AnswerSubmission } from "./submit-tool.js";
import type { SourceRecord } from "./python-tools.js";
import type { AnalystContext, AnalystEvent } from "./pi-execution.js";

export type SubmissionAuditState = {
    submitAuditRejections: number;
    lastAuditRejectionKey: string;
    lastAuditGaps: Record<string, unknown> | undefined;
    lastAuditSignature: string;
};

export function createSubmissionAuditState(): SubmissionAuditState {
    return {
        submitAuditRejections: 0,
        lastAuditRejectionKey: "",
        lastAuditGaps: undefined,
        lastAuditSignature: "",
    };
}

export type SubmissionPreAuditParams = {
    state: SubmissionAuditState;
    recordSubmitAttempt: () => void;
    emit: (event: AnalystEvent) => void;
    start: AnalystContext;
    contextSources: () => SourceRecord[];
    toolArgsText: readonly string[];
    consultedTables: ReadonlySet<string>;
    hasCompileContext: boolean;
    deliverableCoveredByCompile: (clause: string) => boolean;
    dataToolCalls: () => number;
    connectedResultCount: () => number;
    startedAt: number;
    setLastRejected: (submission: AnswerSubmission) => void;
};

function compactAuditContext(text: string): string {
    return text
        .replace(/[`*_#|\[\]]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 140);
}

function unsupportedRepairFlag(flag: string): string {
    return flag
        .replace("verify with sql_exec and correct or drop this figure", "verify with sql_exec and correct this figure; delete it only when the ask does not need it")
        .replace("recompute it in sql_exec or delete it from the text", "recompute it in sql_exec and replace the figure; delete it only when the ask does not need it");
}

export function createSubmissionPreAudit(params: SubmissionPreAuditParams): (submission: AnswerSubmission) => string | null {
    const state = params.state;
    return     (submission) => {
        params.recordSubmitAttempt();
        const submissionKey = JSON.stringify([submission.blocks, submission.artifacts ?? [], submission.omitted ?? []]);
        if (submissionKey === state.lastAuditRejectionKey) {
            if (state.submitAuditRejections >= SUBMIT_AUDIT_MAX_REJECTIONS) {
                const gaps = state.lastAuditGaps ?? { identical_resubmission: ["the submission is unchanged after the audit rejection cap"] };
                appendAuditGapDisclosure(submission, gaps, "audit repair budget exhausted by an unchanged resubmission");
                params.emit({ type: "tool_call", name: "submit_answer_audit" });
                params.emit({ type: "tool_result", name: "submit_answer_audit", status: "ok", result: "audit repair budget exhausted on an unchanged resubmission — accepting with disclosure rather than burning another regeneration" });
                return null;
            }
            state.submitAuditRejections += 1;
            params.emit({ type: "tool_call", name: "submit_answer_audit" });
            params.emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: "identical_resubmission" });
            return `Not submitted — this submission is byte-identical to the one the honesty audit just rejected, so every gap it flagged still applies unchanged; re-running the audit adds nothing and those flags are already in your context above. Do not resubmit the same content: correct each flagged figure with the evidence already in hand, or keep it only with an explicit in-prose caveat plus an entry in omitted. Never clear the audit by deleting correct neighboring rows, requested constants, or whole artifact sections; repair the flagged values narrowly, then submit the REVISED answer.`;
        }
        let audit = auditAnswerNumbers(
            submission,
            params.contextSources(),
            params.start.q,
            params.toolArgsText.join(" ")
        );
        if (audit.missing_in_artifacts.length > 0) {
            if ((submission.artifacts ?? []).length === 0) {
                params.emit({ type: "tool_call", name: "artifact_auto_mirror", args: { mirrored: 0, flagged: 0, gate: "no_artifacts_in_submission" } });
                params.emit({ type: "tool_result", name: "artifact_auto_mirror", status: "ok" });
            } else {
                const mirrorSources = params.contextSources();
                const mirror = autoMirrorArtifacts(submission, audit.missing_in_artifacts, collectVerbatimRowNumbers(mirrorSources));
                params.emit({ type: "tool_call", name: "artifact_auto_mirror", args: { mirrored: mirror.mirrored, flagged: mirror.flagged } });
                params.emit({ type: "tool_result", name: "artifact_auto_mirror", status: "ok" });
                if (mirror.mirrored > 0) {
                    submission.artifacts = mirror.artifacts;
                    audit = auditAnswerNumbers(
                        submission,
                        mirrorSources,
                        params.start.q,
                        params.toolArgsText.join(" ")
                    );
                }
            }
        }
        const omitted = submission.omitted ?? [];
        const missingArtifacts = audit.missing_in_artifacts
            .map(claim => `${claim.raw} — prose-stated figure missing from every artifact payload near "${compactAuditContext(claim.context)}"; copy this value into the matching artifact row, adding a numeric column when none fits, without removing prose or neighboring rows`)
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const deliverableClauseRe = /\bnotebook\b|\brerun\b|\breproducib|\bwrite.?up\b|\bmemo\b|\bbriefing\b|\ba\s+(?:\w+\s+)?report\b|\bdeliverable\b/i;
        const undeliveredCompileAsks = params.hasCompileContext ? askClauses(params.start.q ?? "")
            .filter(clause => deliverableClauseRe.test(clause))
            .filter(clause => !params.deliverableCoveredByCompile(clause))
            .filter(clause => !audit.uncovered_asks.includes(clause)) : [];
        const uncoveredAsks = (params.hasCompileContext ? [...audit.uncovered_asks, ...undeliveredCompileAsks] : audit.uncovered_asks.filter(flag => !deliverableClauseRe.test(flag)))
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted))
            .filter(flag => !params.deliverableCoveredByCompile(flag));
        const noArtifacts = audit.no_artifacts_on_artifact_ask
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const proseTables = (audit.prose_table_without_artifact ?? [])
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const metricGaps = audit.metric_value_gaps
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const missingTables = missingRequiredTables(params.start.q, params.consultedTables)
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const unsupportedClaims = audit.unsupported_claims
            .map(flag => unsupportedRepairFlag(flag))
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const unevidencedAsks = audit.unevidenced_asks
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const missingEntities = audit.missing_entities
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const seasonMisalignments = (audit.season_misalignments ?? [])
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const surrenderFlags = auditSurrenderClaims(
            submission,
            params.contextSources()
        ).filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        const zeroEvidenceOnSubmit = params.dataToolCalls() === 0
            && (params.start.sources?.length ?? 0) === 0
            && params.connectedResultCount() === 0
            && isDataAsk(params.start.q);
        if (!zeroEvidenceOnSubmit && missingArtifacts.length === 0 && uncoveredAsks.length === 0 && noArtifacts.length === 0 && proseTables.length === 0 && metricGaps.length === 0 && missingTables.length === 0 && unsupportedClaims.length === 0 && unevidencedAsks.length === 0 && missingEntities.length === 0 && surrenderFlags.length === 0 && seasonMisalignments.length === 0)
            return null;
        const capFlags = (flags: string[]) =>
            flags.length > 4 ? [...flags.slice(0, 4), `+${flags.length - 4} more of the same class`] : flags;
        const gaps: Record<string, unknown> = {};
        if (missingArtifacts.length > 0)
            gaps.missing_in_artifacts = capFlags(missingArtifacts);
        if (uncoveredAsks.length > 0) {
            gaps.uncovered_asks = capFlags(uncoveredAsks);
            const deliverableHints: string[] = [];
            if (uncoveredAsks.some(clause => /\bnotebook\b|\brerun\b|\breproducib/i.test(clause)))
                deliverableHints.push("a notebook ask is only covered by actually calling compile_notebook — prose that merely describes a notebook never delivers one. Invoke it as a direct tool call exactly in this shape, copying your real narrative and real queries into it: compile_notebook({title: \"<one-line takeaway>\", cells: [{kind: \"markdown\", source: \"<your analysis narrative with the figures>\"}, {kind: \"sql\", source: \"<paste the exact sql_exec query that produced those figures>\"}, {kind: \"markdown\", source: \"<closing read>\"}]}) — sql cells must reuse the exact queries that already ran successfully this run");
            if (uncoveredAsks.some(clause => /\breport\b|\bbriefing\b|\bwrite.?up\b/i.test(clause)))
                deliverableHints.push("a report or writeup ask is only covered by actually calling compile_report alongside submit_answer — prose describing a report never delivers one. Invoke compile_report as a direct tool call with the same evidence-grounded narrative you submit; it accepts the report title and sections in the shape its schema declares");
            if (deliverableHints.length > 0)
                gaps.deliverable_tools = deliverableHints;
        }
        if (noArtifacts.length > 0)
            gaps.no_artifacts_on_artifact_ask = noArtifacts;
        if (proseTables.length > 0)
            gaps.prose_table_without_artifact = ["the blocks present a markdown table in prose but no table artifact carries it — move the rows into a table artifact exactly as the artifact_payload_shape shows; prose tables are invisible to the reader's artifact surface"];
        if (missingArtifacts.length > 0 || noArtifacts.length > 0 || proseTables.length > 0) {
            const kindSkeletons = artifactKindSkeletons(noArtifacts);
            const tableShape = 'a table artifact is {kind:"table", title:"<takeaway>", columns:[{key:"rank",label:"Rank",numeric:true},{key:"player",label:"Player"},{key:"value",label:"Net",numeric:true}], rows:[{rank:1,player:"X",value:4.8}]}';
            gaps.artifact_payload_shape = `${kindSkeletons.length ? `fill these exact shapes for the demanded kinds, copy-paste the structure and replace the placeholder values with your computed rows: ${kindSkeletons.join(" ")} — ` : ""}${tableShape} — copy each figure stated in blocks into a row; a figure in block text alone does not count`;
        }
        if (metricGaps.length > 0)
            gaps.metric_value_gaps = capFlags(metricGaps);
        if (missingTables.length > 0)
            gaps.missing_required_tables = capFlags(missingTables);
        if (unsupportedClaims.length > 0)
            gaps.unsupported_claims = capFlags(unsupportedClaims);
        if (unevidencedAsks.length > 0)
            gaps.unevidenced_asks = capFlags(unevidencedAsks);
        if (missingEntities.length > 0)
            gaps.missing_entities = capFlags(missingEntities);
        if (seasonMisalignments.length > 0)
            gaps.season_misalignments = capFlags(seasonMisalignments);
        if (surrenderFlags.length > 0)
            gaps.surrender_with_evidence = surrenderFlags;
        if (zeroEvidenceOnSubmit)
            gaps.no_evidence_on_data_ask = [ZERO_EVIDENCE_DATA_ASK_FLAG];
        const limitationAdvisories = auditLimitationClaims(submission, loadWarehouseInventory())
            .map(challenge => limitationChallengeAdvisory(challenge))
            .filter(flag => !flagAcknowledgedByOmissions(flag, omitted));
        if (limitationAdvisories.length > 0)
            gaps.limitation_challenges = limitationAdvisories;

        const budgetFraction = params.start.runTimeoutMs ? (Date.now() - params.startedAt) / params.start.runTimeoutMs : 0;
        const gapSignature = auditGapSignature(gaps);
        const capReached = state.submitAuditRejections >= SUBMIT_AUDIT_MAX_REJECTIONS;
        const stalledRepair = state.submitAuditRejections > 0 && gapSignature !== "" && gapSignature === state.lastAuditSignature;
        const presentationOnlyRepair = state.submitAuditRejections > 0 && packagingOnlyAuditGaps(gaps);
        const acceptDespiteGaps = (reason: string, detail: string) => {
            appendAuditGapDisclosure(submission, gaps, reason);
            params.emit({ type: "tool_call", name: "submit_answer_audit" });
            params.emit({ type: "tool_result", name: "submit_answer_audit", status: "ok", result: detail });
            return null;
        };
        if (capReached)
            return acceptDespiteGaps("audit repair budget exhausted", "audit repair budget exhausted — accepting with disclosure rather than burning another regeneration");
        if (!zeroEvidenceOnSubmit && budgetFraction >= SUBMIT_AUDIT_LENIENCY_BUDGET_FRACTION)
            return acceptDespiteGaps("late-budget leniency", `late-budget leniency at ${Math.round(budgetFraction * 100)}% of the run budget — gaps disclosed and the submission stands, since a rejection here leaves no room to correct and resubmit`);
        if (!zeroEvidenceOnSubmit && stalledRepair)
            return acceptDespiteGaps("same audit gaps survived one repair", "same audit gaps survived a repair attempt — accepting with disclosure rather than burning another regeneration on a stalled loop");
        if (!zeroEvidenceOnSubmit && presentationOnlyRepair)
            return acceptDespiteGaps("artifact packaging gaps survived one repair", "artifact packaging gaps survived a repair attempt — accepting with disclosure rather than burning another regeneration on presentation-only churn");

        state.submitAuditRejections += 1;
        state.lastAuditRejectionKey = submissionKey;
        state.lastAuditGaps = gaps;
        state.lastAuditSignature = gapSignature;
        params.setLastRejected(submission);
        params.emit({ type: "tool_call", name: "submit_answer_audit" });
        params.emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: JSON.stringify(gaps) });
        return `Not submitted — the honesty audit still finds unacknowledged gaps (rejection ${state.submitAuditRejections}/${SUBMIT_AUDIT_MAX_REJECTIONS}): ${JSON.stringify(gaps)}. Repair narrowly in one pass: produce the requested artifact kinds, move prose-stated figures into artifact payloads, cover every flagged ask, query every table named in missing_required_tables, state every required metric value in prose or a payload, and correct each unsupported figure against tool output or record the specific gap in omitted. Never clear the audit by deleting correct neighboring rows, requested constants, or whole artifact sections; drop an unsupported figure only when it is not needed to answer the ask. A submission whose blocks only announce or confirm the analysis ("Submitted.", "Done", "see above") is never acceptable — copy the computed figures and tables into the blocks themselves even when gaps remain; when an artifact kind genuinely cannot be produced, deliver that content as a markdown table inside a block and name it in omitted. After ${SUBMIT_AUDIT_MAX_REJECTIONS} rejections the next submission is accepted with the remaining gaps disclosed.`;
    };
}

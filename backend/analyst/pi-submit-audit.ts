import {
    SUBMIT_AUDIT_MAX_REJECTIONS,
    SUBMIT_AUDIT_HARD_BREAKER_REJECTIONS,
    SUBMIT_AUDIT_LENIENCY_BUDGET_FRACTION,
    appendAuditGapDisclosure,
    auditGapSignature,
    packagingOnlyAuditGaps,
    filterOmissionAcknowledgedFlags,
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
    type NumericAudit,
    ZERO_EVIDENCE_DATA_ASK_FLAG,
} from "./verify-answer.js";
import { validateRewrittenSubmissionArtifacts, type AnswerSubmission } from "./submit-tool.js";
import { fatalAuditGapKeys } from "./pi-terminal.js";
import { mergeCapSheetFastPathArtifacts, type CapSheetFacts } from "./fastpath.js";
import type { SourceRecord } from "./python-tools.js";
import type { AnalystContext, AnalystEvent } from "./pi-events.js";

export type SubmissionAuditState = {
    submitAuditRejections: number;
    lastAuditRejectionKey: string;
    lastAuditGaps: Record<string, unknown> | undefined;
    lastAuditSignature: string;
    hardBreakerFired: boolean;
};

export function createSubmissionAuditState(): SubmissionAuditState {
    return {
        submitAuditRejections: 0,
        lastAuditRejectionKey: "",
        lastAuditGaps: undefined,
        lastAuditSignature: "",
        hardBreakerFired: false,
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
    markFatalRejected?: (submission: AnswerSubmission) => void;
    fastPathFacts?: () => CapSheetFacts | undefined;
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

function mirrorArtifactsIntoSubmission(params: SubmissionPreAuditParams, submission: AnswerSubmission, audit: NumericAudit): NumericAudit {
    if (audit.missing_in_artifacts.length === 0)
        return audit;
    if ((submission.artifacts ?? []).length === 0) {
        params.emit({ type: "tool_call", name: "artifact_auto_mirror", args: { mirrored: 0, flagged: 0, gate: "no_artifacts_in_submission" } });
        params.emit({ type: "tool_result", name: "artifact_auto_mirror", status: "ok" });
        return audit;
    }
    const mirrorSources = params.contextSources();
    const mirror = autoMirrorArtifacts(submission, audit.missing_in_artifacts, collectVerbatimRowNumbers(mirrorSources));
    params.emit({ type: "tool_call", name: "artifact_auto_mirror", args: { mirrored: mirror.mirrored, flagged: mirror.flagged } });
    params.emit({ type: "tool_result", name: "artifact_auto_mirror", status: "ok" });
    if (mirror.mirrored === 0)
        return audit;
    submission.artifacts = mirror.artifacts;
    return auditAnswerNumbers(
        submission,
        mirrorSources,
        params.start.q,
        params.toolArgsText.join(" ")
    );
}

const DELIVERABLE_CLAUSE_RE = /\bnotebook\b|\brerun\b|\breproducib|\bwrite.?up\b|\bmemo\b|\bbriefing\b|\ba\s+(?:\w+\s+)?report\b|\bdeliverable\b/i;

type SubmissionAuditFlags = {
    omitted: string[];
    missingArtifacts: string[];
    uncoveredAsks: string[];
    noArtifacts: string[];
    proseTables: string[];
    metricGaps: string[];
    missingTables: string[];
    unsupportedClaims: string[];
    unevidencedAsks: string[];
    missingEntities: string[];
    seasonMisalignments: string[];
    leaderframeConflicts: string[];
    surrenderFlags: string[];
    zeroEvidenceOnSubmit: boolean;
};

function collectSubmissionAuditFlags(params: SubmissionPreAuditParams, submission: AnswerSubmission, audit: NumericAudit): SubmissionAuditFlags {
    const omitted = submission.omitted ?? [];
    const missingArtifacts = filterOmissionAcknowledgedFlags(
        "missing_in_artifacts",
        audit.missing_in_artifacts.map(claim => `${claim.raw} — prose-stated figure missing from every artifact payload near "${compactAuditContext(claim.context)}"; copy this value into the matching artifact row, adding a numeric column when none fits, without removing prose or neighboring rows`),
        omitted
    );
    const undeliveredCompileAsks = params.hasCompileContext ? askClauses(params.start.q ?? "")
        .filter(clause => DELIVERABLE_CLAUSE_RE.test(clause))
        .filter(clause => !params.deliverableCoveredByCompile(clause))
        .filter(clause => !audit.uncovered_asks.includes(clause)) : [];
    const uncoveredAsks = filterOmissionAcknowledgedFlags(
        "uncovered_asks",
        (params.hasCompileContext ? [...audit.uncovered_asks, ...undeliveredCompileAsks] : audit.uncovered_asks.filter(flag => !DELIVERABLE_CLAUSE_RE.test(flag)))
            .filter(flag => !params.deliverableCoveredByCompile(flag)),
        omitted
    );
    const noArtifacts = filterOmissionAcknowledgedFlags("no_artifacts_on_artifact_ask", audit.no_artifacts_on_artifact_ask, omitted);
    const proseTables = filterOmissionAcknowledgedFlags("prose_table_without_artifact", audit.prose_table_without_artifact ?? [], omitted);
    const metricGaps = filterOmissionAcknowledgedFlags("metric_value_gaps", audit.metric_value_gaps, omitted);
    const missingTables = filterOmissionAcknowledgedFlags("missing_required_tables", missingRequiredTables(params.start.q, params.consultedTables), omitted);
    const unsupportedClaims = filterOmissionAcknowledgedFlags(
        "unsupported_claims",
        audit.unsupported_claims.map(flag => unsupportedRepairFlag(flag)),
        omitted
    );
    const unevidencedAsks = filterOmissionAcknowledgedFlags("unevidenced_asks", audit.unevidenced_asks, omitted);
    const missingEntities = filterOmissionAcknowledgedFlags("missing_entities", audit.missing_entities, omitted);
    const seasonMisalignments = filterOmissionAcknowledgedFlags("season_misalignments", audit.season_misalignments ?? [], omitted);
    const leaderframeConflicts = filterOmissionAcknowledgedFlags("leaderframe_conflicts", audit.leaderframe_conflicts ?? [], omitted);
    const surrenderFlags = filterOmissionAcknowledgedFlags(
        "surrender_with_evidence",
        auditSurrenderClaims(submission, params.contextSources(), params.start.q),
        omitted
    );
    const zeroEvidenceOnSubmit = params.dataToolCalls() === 0
        && (params.start.sources?.length ?? 0) === 0
        && params.connectedResultCount() === 0
        && isDataAsk(params.start.q);
    return {
        omitted,
        missingArtifacts,
        uncoveredAsks,
        noArtifacts,
        proseTables,
        metricGaps,
        missingTables,
        unsupportedClaims,
        unevidencedAsks,
        missingEntities,
        seasonMisalignments,
        leaderframeConflicts,
        surrenderFlags,
        zeroEvidenceOnSubmit,
    };
}

function auditFlagsClean(flags: SubmissionAuditFlags): boolean {
    return flags.missingArtifacts.length === 0
        && flags.uncoveredAsks.length === 0
        && flags.noArtifacts.length === 0
        && flags.proseTables.length === 0
        && flags.metricGaps.length === 0
        && flags.missingTables.length === 0
        && flags.unsupportedClaims.length === 0
        && flags.unevidencedAsks.length === 0
        && flags.missingEntities.length === 0
        && flags.surrenderFlags.length === 0
        && flags.seasonMisalignments.length === 0
        && flags.leaderframeConflicts.length === 0;
}

function capAuditFlags(flags: string[]): string[] {
    return flags.length > 4 ? [...flags.slice(0, 4), `+${flags.length - 4} more of the same class`] : flags;
}

function deliverableToolHints(uncoveredAsks: string[]): string[] {
    const hints: string[] = [];
    if (uncoveredAsks.some(clause => /\bnotebook\b|\brerun\b|\breproducib/i.test(clause)))
        hints.push("a notebook ask is only covered by actually calling compile_notebook — prose that merely describes a notebook never delivers one. Invoke it as a direct tool call exactly in this shape, copying your real narrative and real queries into it: compile_notebook({title: \"<one-line takeaway>\", cells: [{kind: \"markdown\", source: \"<your analysis narrative with the figures>\"}, {kind: \"sql\", source: \"<paste the exact sql_exec query that produced those figures>\"}, {kind: \"markdown\", source: \"<closing read>\"}]}) — sql cells must reuse the exact queries that already ran successfully this run");
    if (uncoveredAsks.some(clause => /\breport\b|\bbriefing\b|\bwrite.?up\b/i.test(clause)))
        hints.push("a report or writeup ask is only covered by actually calling compile_report alongside submit_answer — prose describing a report never delivers one. Invoke compile_report as a direct tool call with the same evidence-grounded narrative you submit; it accepts the report title and sections in the shape its schema declares");
    return hints;
}

function buildAuditGaps(submission: AnswerSubmission, flags: SubmissionAuditFlags): Record<string, unknown> {
    const gaps: Record<string, unknown> = {};
    if (flags.missingArtifacts.length > 0)
        gaps.missing_in_artifacts = capAuditFlags(flags.missingArtifacts);
    if (flags.uncoveredAsks.length > 0) {
        gaps.uncovered_asks = capAuditFlags(flags.uncoveredAsks);
        const deliverableHints = deliverableToolHints(flags.uncoveredAsks);
        if (deliverableHints.length > 0)
            gaps.deliverable_tools = deliverableHints;
    }
    if (flags.noArtifacts.length > 0)
        gaps.no_artifacts_on_artifact_ask = flags.noArtifacts;
    if (flags.proseTables.length > 0)
        gaps.prose_table_without_artifact = ["the blocks present a markdown table in prose but no table artifact carries it — move the rows into a table artifact exactly as the artifact_payload_shape shows; prose tables are invisible to the reader's artifact surface"];
    if (flags.missingArtifacts.length > 0 || flags.noArtifacts.length > 0 || flags.proseTables.length > 0) {
        const kindSkeletons = artifactKindSkeletons(flags.noArtifacts);
        const tableShape = 'a table artifact is {kind:"table", title:"<takeaway>", columns:[{key:"rank",label:"Rank",numeric:true},{key:"player",label:"Player"},{key:"value",label:"Net",numeric:true}], rows:[{rank:1,player:"X",value:4.8}]}';
        gaps.artifact_payload_shape = `${kindSkeletons.length ? `fill these exact shapes for the demanded kinds, copy-paste the structure and replace the placeholder values with your computed rows: ${kindSkeletons.join(" ")} — ` : ""}${tableShape} — copy each figure stated in blocks into a row; a figure in block text alone does not count`;
    }
    if (flags.metricGaps.length > 0)
        gaps.metric_value_gaps = capAuditFlags(flags.metricGaps);
    if (flags.missingTables.length > 0)
        gaps.missing_required_tables = capAuditFlags(flags.missingTables);
    if (flags.unsupportedClaims.length > 0)
        gaps.unsupported_claims = capAuditFlags(flags.unsupportedClaims);
    if (flags.unevidencedAsks.length > 0)
        gaps.unevidenced_asks = capAuditFlags(flags.unevidencedAsks);
    if (flags.missingEntities.length > 0)
        gaps.missing_entities = capAuditFlags(flags.missingEntities);
    if (flags.seasonMisalignments.length > 0)
        gaps.season_misalignments = capAuditFlags(flags.seasonMisalignments);
    if (flags.leaderframeConflicts.length > 0)
        gaps.leaderframe_conflicts = capAuditFlags(flags.leaderframeConflicts);
    if (flags.surrenderFlags.length > 0)
        gaps.surrender_with_evidence = flags.surrenderFlags;
    if (flags.zeroEvidenceOnSubmit)
        gaps.no_evidence_on_data_ask = [ZERO_EVIDENCE_DATA_ASK_FLAG];
    const limitationAdvisories = auditLimitationClaims(submission, loadWarehouseInventory())
        .map(challenge => limitationChallengeAdvisory(challenge));
    if (limitationAdvisories.length > 0)
        gaps.limitation_challenges = limitationAdvisories;
    return gaps;
}

export function createSubmissionPreAudit(params: SubmissionPreAuditParams): (submission: AnswerSubmission) => string | null {
    const state = params.state;
    return     (submission) => {
        params.recordSubmitAttempt();
        const submissionKey = JSON.stringify([submission.blocks, submission.artifacts ?? [], submission.omitted ?? []]);
        if (submissionKey === state.lastAuditRejectionKey) {
            if (state.submitAuditRejections >= SUBMIT_AUDIT_MAX_REJECTIONS) {
                const gaps = state.lastAuditGaps ?? { identical_resubmission: ["the submission is unchanged after the audit rejection cap"] };
                if (fatalAuditGapKeys(gaps).length === 0 && gaps.uncovered_asks === undefined) {
                    appendAuditGapDisclosure(submission, gaps, "audit repair budget exhausted by an unchanged resubmission");
                    params.emit({ type: "tool_call", name: "submit_answer_audit" });
                    params.emit({ type: "tool_result", name: "submit_answer_audit", status: "ok", result: "audit repair budget exhausted on an unchanged resubmission — accepting with disclosure rather than burning another regeneration" });
                    return null;
                }
                if (state.submitAuditRejections >= SUBMIT_AUDIT_HARD_BREAKER_REJECTIONS) {
                    state.hardBreakerFired = true;
                    appendAuditGapDisclosure(submission, gaps, "circuit breaker after repeated audit rejections on an unchanged resubmission");
                    params.emit({ type: "tool_call", name: "submit_answer_audit" });
                    params.emit({ type: "tool_result", name: "submit_answer_audit", status: "ok", result: `audit circuit breaker — ${state.submitAuditRejections} rejections including fatal or uncovered-ask gaps that never clear through leniency; accepting the unchanged resubmission with every remaining gap disclosed rather than burning the rest of the run budget on a repair loop` });
                    return null;
                }
                params.emit({ type: "tool_call", name: "submit_answer_audit" });
                params.emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: "identical_resubmission" });
                const blockingClass = fatalAuditGapKeys(gaps).length > 0
                    ? `fatal correctness gaps (${fatalAuditGapKeys(gaps).join(", ")})`
                    : "substantive uncovered asked sub-questions";
                return `Not submitted — this submission is unchanged and still carries ${blockingClass}. Fatal audit gaps and uncovered asked sub-questions are never accepted through repair-budget exhaustion, late-budget leniency, salvage, or richness restoration; cover every asked sub-question or explicitly acknowledge the uncovered part in omitted, correct the figures against tool evidence, then submit the revised answer.`;
            }
            state.submitAuditRejections += 1;
            params.emit({ type: "tool_call", name: "submit_answer_audit" });
            params.emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: "identical_resubmission" });
            return `Not submitted — this submission is byte-identical to the one the honesty audit already rejected, so every gap it flagged still applies unchanged; re-running the audit adds nothing and those flags are already in your context above. Do not resubmit the same content: correct each flagged figure with the evidence already in hand. Presentation and completeness gaps may be acknowledged with an explicit in-prose caveat plus an entry in omitted, but fatal correctness gaps are never cleared lexically; remove only the unsupported claim when it is not needed. Never clear the audit by deleting correct neighboring rows, requested constants, or whole artifact sections; repair the flagged values narrowly, then submit the REVISED answer.`;
        }
        const initialAudit = auditAnswerNumbers(
            submission,
            params.contextSources(),
            params.start.q,
            params.toolArgsText.join(" ")
        );
        let audit = mirrorArtifactsIntoSubmission(params, submission, initialAudit);
        const fastFacts = params.fastPathFacts?.();
        if (fastFacts && (audit.missing_in_artifacts.length > 0 || audit.no_artifacts_on_artifact_ask.length > 0)) {
            if (mergeCapSheetFastPathArtifacts(submission, fastFacts)) {
                params.emit({ type: "tool_call", name: "fastpath_capsheet_repair", args: { team: fastFacts.team, season: fastFacts.season } });
                params.emit({ type: "tool_result", name: "fastpath_capsheet_repair", status: "ok" });
                audit = auditAnswerNumbers(
                    submission,
                    params.contextSources(),
                    params.start.q,
                    params.toolArgsText.join(" ")
                );
            }
        }
        const rewriteSources = params.contextSources();
        const rewriteRefs = new Map(rewriteSources.map(source => [source.ref, source]));
        const postRewrite = validateRewrittenSubmissionArtifacts(submission, ref => rewriteRefs.get(ref), [...rewriteRefs.keys()]);
        submission.artifacts = postRewrite.submission.artifacts;
        if (postRewrite.dropped.length > 0) {
            params.emit({ type: "tool_call", name: "artifact_postrewrite_validation", args: { dropped: postRewrite.dropped.length } });
            params.emit({ type: "tool_result", name: "artifact_postrewrite_validation", status: "ok", result: postRewrite.dropped.join("; ") });
        }
        audit = auditAnswerNumbers(
            submission,
            rewriteSources,
            params.start.q,
            params.toolArgsText.join(" ")
        );
        const flags = collectSubmissionAuditFlags(params, submission, audit);
        const zeroEvidenceOnSubmit = flags.zeroEvidenceOnSubmit;
        if (!zeroEvidenceOnSubmit && auditFlagsClean(flags))
            return null;
        const gaps = buildAuditGaps(submission, flags);

        const budgetFraction = params.start.runTimeoutMs ? (Date.now() - params.startedAt) / params.start.runTimeoutMs : 0;
        const gapSignature = auditGapSignature(gaps);
        const fatalKeys = fatalAuditGapKeys(gaps);
        const fatalCorrectnessGap = fatalKeys.length > 0;
        const uncoveredAskGap = flags.uncoveredAsks.length > 0;
        const leniencyBlockingGap = fatalCorrectnessGap || uncoveredAskGap;
        const capReached = state.submitAuditRejections >= SUBMIT_AUDIT_MAX_REJECTIONS;
        const stalledRepair = state.submitAuditRejections > 0 && gapSignature !== "" && gapSignature === state.lastAuditSignature;
        const presentationOnlyRepair = state.submitAuditRejections > 0 && packagingOnlyAuditGaps(gaps);
        const acceptDespiteGaps = (reason: string, detail: string) => {
            appendAuditGapDisclosure(submission, gaps, reason);
            params.emit({ type: "tool_call", name: "submit_answer_audit" });
            params.emit({ type: "tool_result", name: "submit_answer_audit", status: "ok", result: detail });
            return null;
        };
        if (!zeroEvidenceOnSubmit && state.submitAuditRejections >= SUBMIT_AUDIT_HARD_BREAKER_REJECTIONS) {
            state.hardBreakerFired = true;
            return acceptDespiteGaps("circuit breaker after repeated audit rejections", `audit circuit breaker — ${state.submitAuditRejections} rejections including fatal or uncovered-ask gaps that never clear through leniency; accepting with every remaining gap disclosed rather than burning the rest of the run budget on a repair loop`);
        }
        if (capReached && !leniencyBlockingGap)
            return acceptDespiteGaps("audit repair budget exhausted", "audit repair budget exhausted — accepting with disclosure rather than burning another regeneration");
        if (!zeroEvidenceOnSubmit && !leniencyBlockingGap && budgetFraction >= SUBMIT_AUDIT_LENIENCY_BUDGET_FRACTION)
            return acceptDespiteGaps("late-budget leniency", `late-budget leniency at ${Math.round(budgetFraction * 100)}% of the run budget — gaps disclosed and the submission stands, since a rejection here leaves no room to correct and resubmit`);
        if (!zeroEvidenceOnSubmit && !leniencyBlockingGap && stalledRepair)
            return acceptDespiteGaps("same audit gaps survived one repair", "same audit gaps survived a repair attempt — accepting with disclosure rather than burning another regeneration on a stalled loop");
        if (!zeroEvidenceOnSubmit && !leniencyBlockingGap && presentationOnlyRepair)
            return acceptDespiteGaps("artifact packaging gaps survived one repair", "artifact packaging gaps survived a repair attempt — accepting with disclosure rather than burning another regeneration on presentation-only churn");

        state.submitAuditRejections += 1;
        state.lastAuditRejectionKey = submissionKey;
        state.lastAuditGaps = gaps;
        state.lastAuditSignature = gapSignature;
        if (!fatalCorrectnessGap) {
            appendAuditGapDisclosure(submission, gaps, "audit-rejected draft preserved with disclosed gaps");
            params.setLastRejected(submission);
        }
        else
            params.markFatalRejected?.(submission);
        params.emit({ type: "tool_call", name: "submit_answer_audit" });
        params.emit({ type: "tool_result", name: "submit_answer_audit", status: "fail", error: JSON.stringify(gaps) });
        const postCapNote = fatalCorrectnessGap
            ? `The flagged classes are fatal correctness gaps (${fatalKeys.join(", ")}); they are never accepted through repair-budget exhaustion, late-budget leniency, salvage, or richness restoration. Correct them against tool evidence or remove only the unsupported claims.`
            : uncoveredAskGap
                ? "Uncovered asked sub-questions are substantive completeness gaps, not presentation; they are never accepted through repair-budget exhaustion, late-budget leniency, salvage, or richness restoration. Cover each asked sub-question or explicitly acknowledge the uncovered part in omitted."
                : `After ${SUBMIT_AUDIT_MAX_REJECTIONS} rejections the next submission is accepted with the remaining gaps disclosed.`;
        return `Not submitted — the honesty audit still finds unacknowledged gaps (rejection ${state.submitAuditRejections}/${SUBMIT_AUDIT_MAX_REJECTIONS}): ${JSON.stringify(gaps)}. Repair narrowly in one pass: produce the requested artifact kinds, move prose-stated figures into artifact payloads, cover every flagged ask, query every table named in missing_required_tables, state every required metric value in prose or a payload, and correct each unsupported figure against tool output. Nonfatal presentation/completeness gaps may be recorded specifically in omitted, but lexical omissions never clear fatal correctness gaps. Never clear the audit by deleting correct neighboring rows, requested constants, or whole artifact sections; drop an unsupported figure only when it is not needed to answer the ask. A submission whose blocks only announce or confirm the analysis ("Submitted.", "Done", "see above") is never acceptable — copy the computed figures and tables into the blocks themselves even when gaps remain; when an artifact kind genuinely cannot be produced, deliver that content as a markdown table inside a block and name it in omitted. ${postCapNote}`;
    };
}

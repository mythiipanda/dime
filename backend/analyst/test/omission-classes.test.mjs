import test from "node:test";
import assert from "node:assert/strict";
import {
    classifyOmissionGap,
    filterOmissionAcknowledgedFlags,
    flagAcknowledgedByOmissions,
    isHardViolationOmissionFlag,
    structuredOmissionForFlag,
} from "../dist/pi-runtime-policy.js";
import { createSubmissionAuditState, createSubmissionPreAudit } from "../dist/pi-submit-audit.js";

function makeSourceRecord(payload, ref = "src-1") {
    return {
        ref,
        callId: `call-${ref}`,
        tool: "sql_exec",
        response: {
            content: [{ type: "text", text: JSON.stringify(payload) }],
            structuredContent: payload,
            isError: false,
        },
    };
}

function makeParams(sources, question) {
    const events = [];
    return {
        events,
        params: {
            state: createSubmissionAuditState(),
            recordSubmitAttempt: () => {},
            emit: event => events.push(event),
            start: { q: question },
            contextSources: () => sources,
            toolArgsText: [JSON.stringify({ sql: "select points_per_game from fixture" })],
            consultedTables: new Set(),
            hasCompileContext: false,
            deliverableCoveredByCompile: () => false,
            dataToolCalls: () => 1,
            connectedResultCount: () => 1,
            startedAt: Date.now(),
            setLastRejected: () => {},
            markFatalRejected: () => {},
        },
    };
}

test("omission classes are structured, explicit, and fail closed", () => {
    assert.deepEqual(classifyOmissionGap("metric_value_gaps"), {
        gapKey: "metric_value_gaps",
        omissionClass: "soft_missing_subpart",
        acknowledgeable: true,
    });
    assert.deepEqual(classifyOmissionGap("unsupported_claims"), {
        gapKey: "unsupported_claims",
        omissionClass: "hard_violation",
        acknowledgeable: false,
    });
    assert.deepEqual(classifyOmissionGap("season_misalignments"), {
        gapKey: "season_misalignments",
        omissionClass: "hard_violation",
        acknowledgeable: false,
    });
    assert.deepEqual(classifyOmissionGap("previously_unseen_gap"), {
        gapKey: "previously_unseen_gap",
        omissionClass: "hard_violation",
        acknowledgeable: false,
    });
});

test("structured omissions clear missing subparts but never hard violations", () => {
    const metricFlags = ['usg_pct (asked via "usage rate")'];
    const soft = structuredOmissionForFlag("metric_value_gaps", metricFlags[0], ["usage rate"]);
    assert.deepEqual(soft, {
        entry: "usage rate",
        flag: metricFlags[0],
        gapKey: "metric_value_gaps",
        omissionClass: "soft_missing_subpart",
        acknowledgeable: true,
    });
    assert.deepEqual(filterOmissionAcknowledgedFlags("metric_value_gaps", metricFlags, ["usage rate"]), []);
    assert.equal(flagAcknowledgedByOmissions(metricFlags[0], ["usage rate"]), true);

    const unsupportedFlags = ["31.4 | deficit:not-in-tool-results | fix:drop-claim — no tool output contains this figure"];
    const unsupportedOmission = [unsupportedFlags[0]];
    assert.deepEqual(structuredOmissionForFlag("unsupported_claims", unsupportedFlags[0], unsupportedOmission), {
        entry: unsupportedFlags[0],
        flag: unsupportedFlags[0],
        gapKey: "unsupported_claims",
        omissionClass: "hard_violation",
        acknowledgeable: false,
    });
    assert.deepEqual(filterOmissionAcknowledgedFlags("unsupported_claims", unsupportedFlags, unsupportedOmission), unsupportedFlags);
    assert.equal(isHardViolationOmissionFlag(unsupportedFlags[0]), true);
    assert.equal(flagAcknowledgedByOmissions(unsupportedFlags[0], unsupportedOmission), false);

    const staleFlags = ["figure 31.4 matches only non-current-season evidence rows (2025-26) but the ask is current-season — the figure is faithful to the WRONG season's rows"];
    const staleOmission = [staleFlags[0]];
    assert.deepEqual(structuredOmissionForFlag("season_misalignments", staleFlags[0], staleOmission), {
        entry: staleFlags[0],
        flag: staleFlags[0],
        gapKey: "season_misalignments",
        omissionClass: "hard_violation",
        acknowledgeable: false,
    });
    assert.deepEqual(filterOmissionAcknowledgedFlags("season_misalignments", staleFlags, staleOmission), staleFlags);
    assert.equal(isHardViolationOmissionFlag(staleFlags[0]), true);
    assert.equal(flagAcknowledgedByOmissions(staleFlags[0], staleOmission), false);
});

test("pre-audit passes a genuine missing subpart recorded in omitted", () => {
    const question = "What is Example Player's current-season scoring average, and what is his usage rate?";
    const sources = [makeSourceRecord({ rows: [{ player: "Example Player", season: "2026-27", points_per_game: 31.4 }] })];
    const harness = makeParams(sources, question);
    const verdict = createSubmissionPreAudit(harness.params)({
        blocks: [{ text: "Example Player averages 31.4 points in 2026-27." }],
        omitted: ["usage rate"],
    });
    assert.equal(verdict, null);
});

test("pre-audit rejects an unsupported figure even when a lexical omission names it", () => {
    const question = "What is Example Player's current-season scoring average?";
    const sources = [makeSourceRecord({ rows: [{ player: "Example Player", season: "2026-27", points_per_game: 21.2 }] })];
    const harness = makeParams(sources, question);
    const verdict = createSubmissionPreAudit(harness.params)({
        blocks: [{ text: "Example Player averages 31.4 points in 2026-27." }],
        omitted: ["31.4 | deficit:not-in-tool-results | fix:drop-claim — no tool output contains this figure; recompute it in sql_exec and replace the figure; delete it only when the ask does not need it"],
    });
    assert.match(verdict ?? "", /unsupported_claims/);
    assert.match(verdict ?? "", /31\.4/);
});

test("pre-audit rejects stale-season evidence even when a lexical omission names it", () => {
    const question = "What is Example Player's current-season scoring average?";
    const sources = [makeSourceRecord({ rows: [{ player: "Example Player", season: "2025-26", points_per_game: 31.4 }] })];
    const harness = makeParams(sources, question);
    const verdict = createSubmissionPreAudit(harness.params)({
        blocks: [{ text: "Example Player averages 31.4 points in 2026-27." }],
        omitted: ["every season-carrying evidence row is non-current (2025-26) but the ask is about the current season (2026-27) — the rows are faithful copies of the WRONG season's data; re-query the current-season source (silver_player_season or the named tools, never the hist tables for this-season reads) or, if the evidence is genuinely right, state the season scope explicitly in prose"],
    });
    assert.match(verdict ?? "", /season_misalignments/);
    assert.match(verdict ?? "", /WRONG season/);
});

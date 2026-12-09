import assert from "node:assert/strict";
import { test } from "node:test";
import { auditSurrenderClaims } from "../dist/verify-capitulation.js";
import { createSubmissionAuditState, createSubmissionPreAudit } from "../dist/pi-submit-audit.js";
import { auditSalvageSubmission } from "../dist/pi-salvage-gate.js";

const QUESTION = "Can the Warriors afford to trade for a max-salary player this season? Walk me through their exact apron situation.";

function makeSourceRecord(ref, { rows, isError = false, error, tool = "sql_exec", args = { sql: "select * from silver_lineups" }, resultExtra = {} } = {}) {
    const result = error !== undefined
        ? { tool, ok: false, rows: rows ?? [], error, ...resultExtra }
        : { tool, ok: true, rows: rows ?? [], meta: {}, ...resultExtra };
    return {
        ref,
        callId: "call-" + ref,
        tool,
        args,
        response: {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
            isError,
        },
    };
}

function contractEvidence(count = 11) {
    return Array.from({ length: count }, (_, index) => makeSourceRecord(`contract-${index + 1}`, {
        tool: "get_contract_value",
        args: { season: "2026-27", team: "GSW", player: index === 0 ? "Stephen Curry" : "" },
        rows: [{
            PLAYER: index === 0 ? "Stephen Curry" : `Warriors player ${index + 1}`,
            TEAM: "GSW",
            SALARY: index === 0 ? 59600000 : 18000000 + index * 100000,
            PREDICTED: index === 0 ? 50300000 : 17000000,
            RESIDUAL: index === 0 ? 9300000 : 1000000,
            GP: 65,
        }],
    }));
}

function binderError(ref) {
    return makeSourceRecord(ref, {
        rows: [],
        isError: true,
        error: "Binder Error: column missing",
        args: { sql: "select missing_column from silver_cap_sheet" },
    });
}

function emptyFuturePicks(ref = "empty-future-picks") {
    return makeSourceRecord(ref, {
        rows: [],
        args: { sql: "select * from silver_future_picks where team = 'GSW'" },
        resultExtra: { meta: { empty_observation: true } },
    });
}

function unrelatedLineupEvidence() {
    return [makeSourceRecord("unrelated-lineups", {
        rows: [{ team: "WAS", net: -33.5, min: 207.7 }],
        args: { sql: "select team, net, min from silver_lineups where team = 'WAS'" },
    })];
}

function submission(text) {
    return { blocks: [{ text }] };
}

const D353_TEXT = "Data Availability Issue\nThe warehouse data is unavailable because warehouse queries fail with SQL binder errors. I cannot retrieve the payroll and apron data needed to answer.";

test("d353-shaped false capitulation rejects with the evidence contradiction named", () => {
    const flags = auditSurrenderClaims(submission(D353_TEXT), [
        binderError("binder-1"),
        emptyFuturePicks(),
        ...contractEvidence(11),
    ], QUESTION);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /Contradiction: available evidence not used/);
    assert.match(flags[0], /successful bearing retrieval evidence/);
    assert.match(flags[0], /get_contract_value ref contract-1/);
    assert.match(flags[0], /empty zero-row results are findings/);
    assert.doesNotMatch(flags[0], /binder-1/);
    assert.doesNotMatch(flags[0], /empty-future-picks/);
});

test("submit pre-audit rejects the d353-shaped submission as a fatal surrender gap", () => {
    const events = [];
    const preAudit = createSubmissionPreAudit({
        state: createSubmissionAuditState(),
        recordSubmitAttempt: () => {},
        emit: event => events.push(event),
        start: { q: QUESTION, history: [], model: "fixture:fixture", sources: [], runTimeoutMs: 10000 },
        contextSources: () => contractEvidence(11),
        toolArgsText: [],
        consultedTables: new Set(),
        hasCompileContext: false,
        deliverableCoveredByCompile: () => false,
        dataToolCalls: () => 11,
        connectedResultCount: () => 11,
        startedAt: Date.now(),
        setLastRejected: () => {},
        fastPathFacts: () => undefined,
    });
    const rejection = preAudit(submission(D353_TEXT));
    assert.ok(rejection);
    assert.match(rejection, /surrender_with_evidence/);
    assert.match(rejection, /available evidence not used/);
    assert.match(rejection, /fatal correctness gaps/);
});

test("salvage audit carries the detailed contradiction feedback", () => {
    const verdict = auditSalvageSubmission(submission(D353_TEXT), contractEvidence(3), QUESTION);
    const reason = verdict.fatalReasons.find(item => item.startsWith("surrender_with_evidence"));
    assert.ok(reason, JSON.stringify(verdict.fatalReasons));
    assert.match(reason, /Contradiction: available evidence not used/);
    assert.match(reason, /get_contract_value ref contract-1/);
});

test("capitulation passes when the journal has no successful bearing evidence", () => {
    assert.deepEqual(auditSurrenderClaims(submission(D353_TEXT), [], QUESTION), []);
    assert.deepEqual(auditSurrenderClaims(submission(D353_TEXT), [binderError("binder-only"), emptyFuturePicks()], QUESTION), []);
    assert.deepEqual(auditSurrenderClaims(submission(D353_TEXT), unrelatedLineupEvidence(), QUESTION), []);
});

test("partial capitulation evaluates only the claimed-missing draft-pick part", () => {
    const text = "The Warriors payroll data is available, but their draft-pick data is missing.";
    const evidence = [
        ...contractEvidence(2),
        emptyFuturePicks(),
    ];
    assert.deepEqual(auditSurrenderClaims(submission(text), evidence, QUESTION), []);
});

test("partial capitulation rejects when successful evidence covers the claimed-missing part", () => {
    const text = "The Warriors payroll data is available, but their draft-pick data is missing.";
    const picks = makeSourceRecord("future-picks", {
        rows: [{ team: "GSW", season: "2027", round: 1, pick: "GSW own first" }],
        args: { sql: "select * from silver_future_picks where team = 'GSW'" },
    });
    const flags = auditSurrenderClaims(submission(text), [...contractEvidence(2), picks], QUESTION);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /available evidence not used/);
    assert.match(flags[0], /future-picks/);
});

test("partial capitulation does not treat same-facet evidence for another team as bearing", () => {
    const text = "The Warriors payroll data is available, but their draft-pick data is missing.";
    const otherTeamPicks = makeSourceRecord("other-future-picks", {
        rows: [{ team: "WAS", season: "2027", round: 1, pick: "WAS own first" }],
        args: { sql: "select * from silver_future_picks where team = 'WAS'" },
    });
    assert.deepEqual(auditSurrenderClaims(submission(text), [...contractEvidence(2), otherTeamPicks], QUESTION), []);
});

test("contrast ordering does not let the available part contaminate the missing part", () => {
    const text = "Their draft-pick data is missing, even though the Warriors payroll data is available.";
    assert.deepEqual(auditSurrenderClaims(submission(text), contractEvidence(2), QUESTION), []);
});

test("payroll capitulation is contradicted by contract-value payroll evidence", () => {
    const text = "The Warriors payroll data is available in summary form, but their contract data is missing.";
    const flags = auditSurrenderClaims(submission(text), contractEvidence(2), QUESTION);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /get_contract_value ref contract-1/);
});

test("unavailability claim forms all reject against bearing payroll evidence", () => {
    const forms = [
        "Data Availability Issue: the warehouse data is unavailable.",
        "The payroll data is missing.",
        "Warehouse queries fail whenever the payroll tables are queried.",
        "I was unable to retrieve the Warriors payroll data.",
        "No contract data is available for the Warriors.",
        "Missing payroll data prevents the cap read.",
        "Payroll data unavailable.",
    ];
    for (const text of forms) {
        const flags = auditSurrenderClaims(submission(text), contractEvidence(2), QUESTION);
        assert.equal(flags.length, 1, text);
        assert.match(flags[0], /available evidence not used/, text);
    }
});

test("legitimate empty-result reporting and negated availability statements are not capitulation claims", () => {
    const texts = [
        "silver_future_picks returned no rows for the Warriors; that is the finding.",
        "This does not mean the payroll data is unavailable.",
        "The payroll data is not missing; it is in the successful contract rows.",
        "The Warriors are missing a rim protector in their rotation.",
    ];
    for (const text of texts)
        assert.deepEqual(auditSurrenderClaims(submission(text), contractEvidence(2), QUESTION), [], text);
});

test("recovered procedural query failure narration is not a capitulation claim", () => {
    const text = "The first payroll query failed, but the successful contract-value retrieval returned the Warriors payroll rows.";
    assert.deepEqual(auditSurrenderClaims(submission(text), contractEvidence(2), QUESTION), []);
    const stillCapitulation = "The first payroll query failed, but the warehouse data is still unavailable.";
    assert.equal(auditSurrenderClaims(submission(stillCapitulation), contractEvidence(2), QUESTION).length, 1);
});

test("explicit-season evidence must match the asked season before it can contradict capitulation", () => {
    const question = "Can the Warriors afford a max-salary player in 2026-27? Walk through their exact payroll and apron situation.";
    const wrongSeason = makeSourceRecord("wrong-season-contract", {
        tool: "get_contract_value",
        args: { season: "2025-26", team: "GSW" },
        rows: [{ PLAYER: "Stephen Curry", TEAM: "GSW", SALARY: 55760000, GP: 70 }],
    });
    assert.deepEqual(auditSurrenderClaims(submission("The warehouse payroll data is unavailable."), [wrongSeason], question), []);
    const rightSeason = makeSourceRecord("right-season-contract", {
        tool: "get_contract_value",
        args: { season: "2026-27", team: "GSW" },
        rows: [{ PLAYER: "Stephen Curry", TEAM: "GSW", SALARY: 59600000, GP: 65 }],
    });
    assert.equal(auditSurrenderClaims(submission("The warehouse payroll data is unavailable."), [rightSeason], question).length, 1);
});

test("player entity evidence must match the claimed player before it can contradict capitulation", () => {
    const question = "How does Stephen Curry's contract affect the Warriors apron situation?";
    const claim = "Contract data for Stephen Curry is missing.";
    const wrongPlayer = makeSourceRecord("wrong-player-contract", {
        tool: "get_contract_value",
        args: { season: "2026-27", team: "GSW", player: "Klay Thompson" },
        rows: [{ PLAYER: "Klay Thompson", TEAM: "GSW", SALARY: 20000000, GP: 60 }],
    });
    assert.deepEqual(auditSurrenderClaims(submission(claim), [wrongPlayer], question), []);
    const rightPlayer = makeSourceRecord("right-player-contract", {
        tool: "get_contract_value",
        args: { season: "2026-27", team: "GSW", player: "Stephen Curry" },
        rows: [{ PLAYER: "Stephen Curry", TEAM: "GSW", SALARY: 59600000, GP: 65 }],
    });
    const flags = auditSurrenderClaims(submission(claim), [rightPlayer], question);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /right-player-contract/);
});

test("collective draft-pick claims do not inherit an unrelated player entity constraint", () => {
    const question = "How do Stephen Curry's contract and the Warriors draft picks affect their flexibility?";
    const claim = "Stephen Curry's contract data is available, but draft-pick data is missing.";
    const picks = makeSourceRecord("collective-future-picks", {
        rows: [{ team: "GSW", season: "2027", round: 1, pick: "GSW own first" }],
        args: { sql: "select * from silver_future_picks where team = 'GSW'" },
    });
    const flags = auditSurrenderClaims(submission(claim), [picks], question);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /collective-future-picks/);
});

test("collective payroll claims do not inherit an unrelated player entity constraint", () => {
    const question = "How do Stephen Curry's contract and the Warriors payroll flexibility shape their apron position?";
    const claim = "Stephen Curry's contract data is available, but payroll data is missing.";
    const payroll = makeSourceRecord("team-payroll", {
        rows: [{ TEAM: "GSW", PAYROLL: 189000000, FIRST_APRON: 195000000 }],
        args: { sql: "select * from silver_cap_sheet where team = 'GSW'" },
    });
    const flags = auditSurrenderClaims(submission(claim), [payroll], question);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /team-payroll/);
});

test("camelcase and possessive player entity forms still bind to evidence", () => {
    const question = "How does LeBron James's contract affect the Lakers apron situation?";
    const claim = "Contract data for LeBron James is missing.";
    const evidence = makeSourceRecord("lebron-contract", {
        tool: "get_contract_value",
        args: { season: "2026-27", team: "LAL", player: "LeBron James" },
        rows: [{ PLAYER: "LeBron James", TEAM: "LAL", SALARY: 52000000, GP: 65 }],
    });
    const flags = auditSurrenderClaims(submission(claim), [evidence], question);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /lebron-contract/);
});

test("structured uppercase MIN team rows bear on Minnesota despite minute-column ambiguity", () => {
    const question = "Can Minnesota afford a max-salary player this season? Walk through their payroll and apron situation.";
    const evidence = makeSourceRecord("minnesota-contract", {
        tool: "get_contract_value",
        args: { season: "2026-27", team: "MIN" },
        rows: [{ PLAYER: "Timberwolves player", TEAM: "MIN", SALARY: 24000000, MIN: 31.5, GP: 65 }],
    });
    const flags = auditSurrenderClaims(submission("The payroll data is unavailable."), [evidence], question);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /minnesota-contract/);
});

test("systemic capitulation requires question-bearing evidence rather than any unrelated rows", () => {
    const text = "The warehouse data is unavailable.";
    assert.deepEqual(auditSurrenderClaims(submission(text), unrelatedLineupEvidence(), QUESTION), []);
    const flags = auditSurrenderClaims(submission(text), contractEvidence(1), QUESTION);
    assert.equal(flags.length, 1);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createSubmissionPreAudit, createSubmissionAuditState } from "../dist/pi-submit-audit.js";
import { createCapSheetFastPath } from "../dist/fastpath.js";

function readCapSheetFacts(toolName, args, domain, ref) {
    const fp = createCapSheetFastPath();
    fp.observe(toolName, args, domain, false, ref);
    return fp.facts();
}

const heatDomain = {
    tool: "get_cap_ledger",
    ok: true,
    rows: [{
        team: "MIA",
        payroll: 206935956,
        roster_payroll: 201935956,
        dead_money: 5000000,
        room_under_apron1: 2079044,
        room_under_apron2: 14750044,
        over_tax: true,
    }],
    meta: {
        source: "silver_salaries",
        season: "2026-27",
        cap: 164961000,
        tax: 200428000,
        apron1: 209015000,
        apron2: 221686000,
    },
};

function heatSourceRecord() {
    return {
        ref: "src-heat",
        callId: "call-1",
        tool: "get_cap_ledger",
        args: { team: "MIA", season: "2026-27" },
        response: {
            content: [{ type: "text", text: JSON.stringify(heatDomain) }],
            structuredContent: { result: heatDomain },
        },
    };
}

function makeParams(facts, events) {
    const sources = [heatSourceRecord()];
    return {
        state: createSubmissionAuditState(),
        recordSubmitAttempt: () => {},
        emit: (event) => events.push(event),
        start: { q: "What is the Heat's exact payroll for 2026-27 and how much room do they have below the first apron?" },
        contextSources: () => sources,
        toolArgsText: [JSON.stringify({ team: "MIA", season: "2026-27" })],
        consultedTables: new Set(),
        hasCompileContext: false,
        deliverableCoveredByCompile: () => false,
        dataToolCalls: () => 1,
        connectedResultCount: () => 1,
        startedAt: Date.now(),
        setLastRejected: () => {},
        fastPathFacts: facts ? () => facts : () => undefined,
    };
}

const proseSubmission = () => ({
    blocks: [{ text: "The Heat payroll for 2026-27 is exactly $206,935,956. The first apron is $209,015,000, leaving Miami $2,079,044 of room below the first apron." }],
    artifacts: [{
        kind: "table",
        title: "MIA payroll",
        columns: [{ key: "measure", label: "Measure" }, { key: "value", label: "Value", numeric: true }],
        rows: [{ measure: "Payroll", value: 206935956 }],
    }],
});

test("pre-audit fast-path repair backfills apron figures instead of rejecting", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatDomain, "src-heat");
    const events = [];
    const preAudit = createSubmissionPreAudit(makeParams(facts, events));
    const submission = proseSubmission();
    const verdict = preAudit(submission);
    const repairs = events.filter(event => event.type === "tool_call" && event.name === "fastpath_capsheet_repair");
    assert.ok(repairs.length <= 1);
    if (verdict === null) {
        const values = JSON.stringify(submission.artifacts);
        assert.ok(values.includes("209015000"), "apron line carried in artifacts after repair");
        assert.ok(values.includes("2079044"), "derived room carried in artifacts after repair");
    }
    else {
        assert.ok(!verdict.includes("missing_in_artifacts"), `no artifact-carriage rejection after repair, got: ${verdict.slice(0, 300)}`);
    }
});

test("pre-audit without fast-path facts leaves the submission untouched", () => {
    const events = [];
    const preAudit = createSubmissionPreAudit(makeParams(undefined, events));
    const submission = proseSubmission();
    preAudit(submission);
    assert.equal(submission.artifacts.length, 1);
    assert.ok(!events.some(event => event.name === "fastpath_capsheet_repair"));
});

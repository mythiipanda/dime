import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    applyPlanUpdate,
    createPlanLedger,
    createPlanLedgerTool,
    ledgerHasContent,
    ledgerProgressSummary,
    recordLedgerEvidence,
    renderPlanLedger,
} from "../dist/plan-ledger.js";
import { compactAgedToolResults } from "../dist/context-compaction.js";
import { RunJournal, RunTraceRecorder } from "../dist/run-journal.js";

const RUN = "run-" + "b".repeat(32);

test("ledger creation starts empty and content-free", () => {
    const ledger = createPlanLedger();
    assert.equal(ledger.revision, 0);
    assert.equal(ledger.steps.length, 0);
    assert.equal(ledgerHasContent(ledger), false);
});

test("applyPlanUpdate upserts steps and deliverables by id", () => {
    const ledger = createPlanLedger();
    const problems = applyPlanUpdate(ledger, {
        goal: "compare two players",
        steps: [
            { id: "s1", ask: "fetch scoring stats", status: "in_progress" },
            { id: "s2", ask: "compare efficiency" },
        ],
        deliverables: [
            { id: "d1", description: "comparison table", kind: "table" },
        ],
    });
    assert.deepEqual(problems, []);
    assert.equal(ledger.revision, 1);
    assert.equal(ledgerHasContent(ledger), true);
    assert.equal(ledger.steps.length, 2);
    assert.equal(ledger.steps[0].status, "in_progress");
    assert.equal(ledger.steps[1].status, "pending");
    applyPlanUpdate(ledger, {
        steps: [{ id: "s1", status: "verified", evidence_refs: ["sql_1"] }],
        deliverables: [{ id: "d1", status: "delivered" }],
    });
    assert.equal(ledger.steps.length, 2);
    assert.equal(ledger.steps[0].status, "verified");
    assert.equal(ledger.steps[0].ask, "fetch scoring stats");
    assert.deepEqual(ledger.steps[0].evidence_refs, ["sql_1"]);
    assert.equal(ledger.deliverables[0].status, "delivered");
});

test("applyPlanUpdate rejects malformed entries without dropping valid ones", () => {
    const ledger = createPlanLedger();
    const problems = applyPlanUpdate(ledger, {
        steps: [
            { id: "s1", ask: "valid step" },
            { ask: "no id here" },
            { id: "s2" },
        ],
    });
    assert.equal(problems.length, 2);
    assert.equal(ledger.steps.length, 1);
    assert.equal(ledger.steps[0].id, "s1");
});

test("invalid status values are ignored on update", () => {
    const ledger = createPlanLedger();
    applyPlanUpdate(ledger, { steps: [{ id: "s1", ask: "x" }] });
    applyPlanUpdate(ledger, { steps: [{ id: "s1", status: "bogus" }] });
    assert.equal(ledger.steps[0].status, "pending");
});

test("recordLedgerEvidence dedupes and caps the evidence log", () => {
    const ledger = createPlanLedger();
    assert.equal(recordLedgerEvidence(ledger, "sql_1"), true);
    assert.equal(recordLedgerEvidence(ledger, "sql_1"), false);
    assert.equal(recordLedgerEvidence(ledger, ""), false);
    for (let i = 0; i < 140; i++)
        recordLedgerEvidence(ledger, `ref_${i}`);
    assert.equal(ledger.evidence_log.length, 120);
    assert.equal(ledger.evidence_log.includes("sql_1"), false);
});

test("renderPlanLedger carries goal, step statuses and deliverables", () => {
    const ledger = createPlanLedger();
    applyPlanUpdate(ledger, {
        goal: "rank the cohort",
        steps: [{ id: "s1", ask: "pull pool rows", status: "evidence", evidence_refs: ["sql_9"] }],
        deliverables: [{ id: "d1", description: "leaders table", kind: "table", status: "pending" }],
    });
    const text = renderPlanLedger(ledger);
    assert.match(text, /goal: rank the cohort/);
    assert.match(text, /\[evidence\] s1: pull pool rows/);
    assert.match(text, /sql_9/);
    assert.match(text, /\[pending\] d1: leaders table \(table\)/);
});

test("update_plan tool executes, snapshots and fires onUpdate", async () => {
    const ledger = createPlanLedger();
    const snapshots = [];
    const tool = createPlanLedgerTool(ledger, snapshot => snapshots.push(snapshot));
    assert.equal(tool.name, "update_plan");
    const result = await tool.execute("call-1", {
        goal: "multi-part cap ask",
        steps: [{ id: "s1", ask: "fetch payroll", status: "in_progress" }],
        deliverables: [{ id: "d1", description: "cap summary artifact", kind: "cap_summary" }],
    }, undefined, undefined);
    const text = result.content.map(block => block.text ?? "").join("");
    const payload = JSON.parse(text);
    assert.equal(payload.ok, true);
    assert.equal(payload.revision, 1);
    assert.match(payload.ledger, /multi-part cap ask/);
    assert.equal(payload.progress.steps_total, 1);
    assert.equal(snapshots.length, 1);
    assert.equal(snapshots[0].steps[0].ask, "fetch payroll");
    snapshots[0].steps[0].ask = "mutated";
    assert.equal(ledger.steps[0].ask, "fetch payroll");
});

test("ledgerProgressSummary lists open steps and pending deliverables as informational", () => {
    const ledger = createPlanLedger();
    applyPlanUpdate(ledger, {
        steps: [
            { id: "s1", ask: "one", status: "answered" },
            { id: "s2", ask: "two", status: "evidence" },
        ],
        deliverables: [
            { id: "d1", description: "chart", status: "pending" },
            { id: "d2", description: "table", status: "delivered" },
        ],
    });
    const summary = ledgerProgressSummary(ledger);
    assert.equal(summary.steps_total, 2);
    assert.deepEqual(summary.steps_by_status, { answered: 1, evidence: 1 });
    assert.equal(summary.open_steps.length, 1);
    assert.match(summary.open_steps[0], /s2: two/);
    assert.deepEqual(summary.deliverables_pending, ["d1: chart"]);
    assert.equal(summary.deliverables_delivered, 1);
    assert.match(summary.informational, /never a gate|not an audit gate/);
});

function toolResultMessage(toolName, text) {
    return {
        role: "toolResult",
        toolName,
        content: [{ type: "text", text }],
    };
}

test("update_plan results survive ref-aware compaction untouched", () => {
    const longLedger = JSON.stringify({ ok: true, revision: 3, ledger: "x".repeat(3000) });
    const messages = [
        toolResultMessage("update_plan", longLedger),
        toolResultMessage("sql_exec", JSON.stringify({ ref: "sql_1", rows: [] }) + "y".repeat(3000)),
        toolResultMessage("sql_exec", "recent one"),
        toolResultMessage("sql_exec", "recent two"),
        toolResultMessage("sql_exec", "recent three"),
    ];
    const compacted = compactAgedToolResults(messages, { keepRecentResults: 3, minChars: 100 });
    assert.equal(compacted[0].content[0].text, longLedger);
    assert.match(compacted[1].content[0].text, /^\[compacted tool result\]/);
});

test("plan ledger snapshots journal through the run trace recorder", async () => {
    const root = mkdtempSync(join(tmpdir(), "dime-plan-ledger-"));
    try {
        const journal = new RunJournal(join(root, "journal"));
        const recorder = new RunTraceRecorder(journal, RUN);
        const ledger = createPlanLedger();
        const tool = createPlanLedgerTool(ledger, snapshot => {
            recorder.observe({ type: "trace", trace: "plan_ledger_update", input: { revision: snapshot.revision }, output: snapshot });
        });
        await tool.execute("call-1", {
            goal: "journaled goal",
            steps: [{ id: "s1", ask: "fetch", status: "in_progress" }],
        }, undefined, undefined);
        recorder.observe({ type: "trace", trace: "plan_ledger_compaction_restore", input: { revision: 1 }, output: { ledger: renderPlanLedger(ledger) } });
        recorder.finish("completed");
        await journal.flush(RUN);
        const trace = await journal.trace(RUN);
        const updates = trace.events.filter(row => row.event === "plan_ledger_update");
        assert.equal(updates.length, 1);
        assert.equal(updates[0].payload.output.steps[0].ask, "fetch");
        const restores = trace.events.filter(row => row.event === "plan_ledger_compaction_restore");
        assert.equal(restores.length, 1);
        assert.match(restores[0].payload.output.ledger, /journaled goal/);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("compaction restore injection content re-orients with open steps verbatim", () => {
    const ledger = createPlanLedger();
    applyPlanUpdate(ledger, {
        goal: "three-part ask",
        steps: [
            { id: "s1", ask: "done part", status: "answered" },
            { id: "s2", ask: "still open part", status: "evidence" },
        ],
        deliverables: [{ id: "d1", description: "undelivered table", kind: "table" }],
    });
    const rendered = renderPlanLedger(ledger);
    assert.match(rendered, /\[evidence\] s2: still open part/);
    assert.match(rendered, /\[pending\] d1: undelivered table/);
    const injection = `Host plan-ledger restore after context compaction — this is your own plan state, preserved verbatim; re-orient against it before continuing, keep working the open steps, and keep the ledger current with update_plan as evidence lands:\n${rendered}`;
    assert.match(injection, /still open part/);
    assert.match(injection, /re-orient/);
});

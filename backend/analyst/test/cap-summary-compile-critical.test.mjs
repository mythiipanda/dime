import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveCapSummary } from "../dist/cap-summary.js";
import { createCompileReportTool } from "../dist/compile-tool.js";

function capRecord(result, { tool = "get_cap_scenario", isError = false, ref = "r1" } = {}) {
    return {
        ref, callId: "c1", tool,
        args: {},
        response: { content: [], structuredContent: result, isError }
    };
}

const goodResult = {
    summary: {
        team: "BOS", season: "2026-27",
        payroll_before: 190000000, payroll_after: 185000000,
        delta: -5000000, cap_room: 2000000,
        over_tax: true, roster_before: 14, roster_after: 13,
        hard_cap: "first apron"
    },
    rows: [
        { kind: "waive", detail: "waive X", delta: -5000000, payroll: 185000000 },
        { detail: "" }
    ],
    restrictions: [{ threshold: "first apron", rule: "no aggregation" }, { threshold: "", rule: "" }],
    issues: ["roster below 14"],
    meta: { source: "test" }
};

test("resolveCapSummary happy path resolves verdict and optional fields", () => {
    const out = resolveCapSummary({ kind: "cap_summary", title: "t", ref: "r1" }, () => capRecord(goodResult));
    assert.equal(out.team, "BOS");
    assert.equal(out.payrollBefore, 190000000);
    assert.equal(out.payrollAfter, 185000000);
    assert.equal(out.capRoom, 2000000);
    assert.equal(out.overTax, true);
    assert.equal(out.overApron1, undefined, "false flags omitted, not falsified");
    assert.equal(out.hardCap, "first apron");
    assert.deepEqual(out.issues, ["roster below 14"]);
    assert.equal(out.steps.length, 1, "detail-less rows dropped");
    assert.equal(out.restrictions.length, 1, "incomplete restrictions dropped");
    assert.equal(out.evaluationTool, "get_cap_scenario");
});

test("resolveCapSummary rejects schema violations with the honest authoring message", () => {
    assert.throws(() => resolveCapSummary({ kind: "cap_summary", title: "t" }, () => capRecord(goodResult)),
        /never write payrolls/);
});

test("resolveCapSummary rejects refs outside the run", () => {
    assert.throws(() => resolveCapSummary({ kind: "cap_summary", title: "t", ref: "nope" }, () => undefined),
        /not part of this run/);
});

test("resolveCapSummary rejects refs from non-evaluation tools", () => {
    assert.throws(() => resolveCapSummary({ kind: "cap_summary", title: "t", ref: "r1" }, () => capRecord(goodResult, { tool: "get_league_leaders" })),
        /not a cap scenario evaluation/);
});

test("resolveCapSummary rejects errored source evaluations", () => {
    assert.throws(() => resolveCapSummary({ kind: "cap_summary", title: "t", ref: "r1" }, () => capRecord({ ok: false }, { isError: true })),
        /no cap position/);
});

test("resolveCapSummary rejects missing summary structure", () => {
    assert.throws(() => resolveCapSummary({ kind: "cap_summary", title: "t", ref: "r1" }, () => capRecord({ rows: [] })),
        /missing the summary structure/);
});

test("resolveCapSummary rejects missing verdict fields", () => {
    assert.throws(() => resolveCapSummary({ kind: "cap_summary", title: "t", ref: "r1" },
        () => capRecord({ summary: { team: "BOS" } })),
        /missing the verdict structure/);
});

test("resolveCapSummary caps steps at 12 and restrictions at 6", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ kind: "k", detail: `step ${i}` }));
    const restrictions = Array.from({ length: 10 }, (_, i) => ({ threshold: `t${i}`, rule: `r${i}` }));
    const result = { ...goodResult, rows, restrictions };
    const out = resolveCapSummary({ kind: "cap_summary", title: "t", ref: "r1" }, () => capRecord(result));
    assert.equal(out.steps.length, 12);
    assert.equal(out.restrictions.length, 6);
});

function compileFixture({ artifacts = {}, pinnable = [], sources = [] } = {}) {
    const created = [];
    const snapshots = new Map();
    const objects = {
        writeArtifactSnapshot: (objectId, snapshot) => snapshots.set(objectId, snapshot),
        create: (input) => {
            const object_id = `obj-${created.length + 1}`;
            created.push({ object_id, ...input });
            return { object_id, owner_token: "tok" };
        }
    };
    const tool = createCompileReportTool(
        () => ({ owner: "me", thread: "th" }),
        objects,
        (_identity, runId) => artifacts[runId] ?? null,
        () => sources,
        "question",
        undefined,
        pinnable.length ? () => pinnable : undefined
    );
    return { tool, created, snapshots };
}

const textSection = { kind: "text", body: "the analysis narrative" };

test("compile_report unavailable without thread identity", async () => {
    const tool = createCompileReportTool(() => undefined, { create: () => ({ object_id: "x", owner_token: "t" }) }, () => null, () => [], undefined);
    const out = await tool.execute("c", { title: "t", sections: [textSection] });
    assert.match(out.content[0].text, /unavailable in this context/);
});

test("compile_report rejects artifact refs that do not resolve", async () => {
    const { tool } = compileFixture({ artifacts: {} });
    const out = await tool.execute("c", { title: "t", sections: [textSection, { kind: "artifact", run_id: "run-x", artifact_index: 0 }] });
    assert.match(out.content[0].text, /do not resolve in this thread/);
    assert.match(out.content[0].text, /run-x#0/);
});

test("compile_report rejects artifact-less compile when pinnable artifacts exist", async () => {
    const { tool } = compileFixture({ pinnable: [{ run_id: "run-1", artifact_index: 0, title: "chart" }] });
    const out = await tool.execute("c", { title: "t", sections: [textSection] });
    assert.match(out.content[0].text, /no artifact pins/);
    assert.match(out.content[0].text, /run-1#0/);
});

test("compile_report happy path mints pins and the report", async () => {
    const artifact = { title: "cap table", kind: "table" };
    const { tool, created, snapshots } = compileFixture({ artifacts: { "run-1": [artifact] } });
    const out = await tool.execute("c", {
        title: "My Report",
        sections: [textSection, { kind: "artifact", run_id: "run-1", artifact_index: 0, note: "the evidence" }]
    });
    assert.match(out.content[0].text, /Report draft compiled/);
    const report = created.find(c => c.kind === "report");
    assert.ok(report, "report object created");
    const pin = created.find(c => c.kind === "artifact_ref");
    assert.ok(pin, "artifact ref minted");
    assert.equal(pin.payload.run_id, "run-1");
    assert.deepEqual(snapshots.get(pin.object_id).artifact, artifact);
    const pinSection = report.payload.sections.find(s => s.kind === "pin");
    assert.equal(pinSection.note, "the evidence");
});

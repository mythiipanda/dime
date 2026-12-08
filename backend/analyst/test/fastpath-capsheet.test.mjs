import test from "node:test";
import assert from "node:assert/strict";
import {
    createCapSheetFastPath,
    composeCapSheetSubmission,
    mergeCapSheetFastPathArtifacts,
} from "../dist/fastpath.js";

function readCapSheetFacts(toolName, args, domain, ref) {
    const fp = createCapSheetFastPath();
    fp.observe(toolName, args, domain, false, ref);
    return fp.facts();
}
import { validateAnswerArtifact } from "../dist/artifact-schemas.js";

const heatLedgerDomain = {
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
    columns: ["team", "payroll", "roster_payroll", "dead_money", "room_under_apron2", "over_tax"],
    meta: {
        source: "silver_salaries",
        season: "2026-27",
        cap: 154647000,
        tax: 187895000,
        apron1: 209015000,
        apron2: 221686000,
    },
};

test("readCapSheetFacts parses the documented Heat golden payload with derived apron room", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA", season: "2026-27" }, heatLedgerDomain, "src-1");
    assert.ok(facts);
    assert.equal(facts.team, "MIA");
    assert.equal(facts.season, "2026-27");
    assert.equal(facts.payroll, 206935956);
    assert.equal(facts.apron1, 209015000);
    assert.equal(facts.roomUnderApron1, 2079044);
    assert.equal(facts.apron2, 221686000);
    assert.equal(facts.roomUnderApron2, 14750044);
    assert.equal(facts.ref, "src-1");
});

test("readCapSheetFacts rejects incomplete or foreign inputs", () => {
    assert.equal(readCapSheetFacts("sql_exec", { team: "MIA" }, heatLedgerDomain, "r"), undefined);
    assert.equal(readCapSheetFacts("get_cap_ledger", {}, heatLedgerDomain, "r"), undefined);
    assert.equal(readCapSheetFacts("get_cap_ledger", { team: "" }, heatLedgerDomain, "r"), undefined);
    assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, { ok: false, rows: [] }, "r"), undefined);
    assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, { ok: true, rows: [{ team: "MIA" }], meta: { season: "2026-27" } }, "r"), undefined);
    assert.equal(readCapSheetFacts("get_cap_ledger", { team: "MIA" }, { ok: true, rows: [{ team: "MIA", payroll: 206935956 }], meta: {} }, "r"), undefined);
});

test("tracker keeps a pure single cap-sheet retrieval eligible", () => {
    const fp = createCapSheetFastPath();
    fp.observe("get_cap_ledger", { team: "MIA", season: "2026-27" }, heatLedgerDomain, false, "src-1");
    const facts = fp.facts();
    assert.ok(facts);
    assert.equal(facts.payroll, 206935956);
});

test("tracker tolerates metadata-only tools before the retrieval", () => {
    const fp = createCapSheetFastPath();
    fp.observe("warehouse_schema", {}, { ok: true, rows: [] }, false, "src-0");
    fp.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-1");
    assert.ok(fp.facts());
});

test("tracker tolerates a repeat retrieval for the same team and season", () => {
    const fp = createCapSheetFastPath();
    fp.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-1");
    fp.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-2");
    assert.ok(fp.facts());
});

test("tracker disqualifies mixed evidence bases", () => {
    const sqlFirst = createCapSheetFastPath();
    sqlFirst.observe("sql_exec", { sql: "select 1" }, { ok: true, rows: [{ x: 1 }] }, false, "src-0");
    sqlFirst.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-1");
    assert.equal(sqlFirst.facts(), undefined);

    const capThenSql = createCapSheetFastPath();
    capThenSql.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-1");
    capThenSql.observe("run_python", { code: "x" }, { ok: true }, false, "src-2");
    assert.equal(capThenSql.facts(), undefined);

    const twoTeams = createCapSheetFastPath();
    twoTeams.observe("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, false, "src-1");
    twoTeams.observe("get_cap_ledger", { team: "GSW" }, { ...heatLedgerDomain, rows: [{ ...heatLedgerDomain.rows[0], team: "GSW" }] }, false, "src-2");
    assert.equal(twoTeams.facts(), undefined);

    const failed = createCapSheetFastPath();
    failed.observe("get_cap_ledger", { team: "MIA" }, { ok: false, error: "x" }, true, "src-1");
    assert.equal(failed.facts(), undefined);

    const empty = createCapSheetFastPath();
    assert.equal(empty.facts(), undefined);
});

test("composed submission matches the golden drill truth exactly", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, "src-1");
    const submission = composeCapSheetSubmission(facts);
    const text = submission.blocks.map(block => block.text).join("\n");
    assert.ok(text.includes("$206,935,956"), "payroll figure exact-formatted");
    assert.ok(text.includes("$209,015,000"), "first apron figure exact-formatted");
    assert.ok(text.includes("$2,079,044"), "derived room below first apron exact-formatted");
    assert.equal(submission.blocks[0].anchors[0].ref, "src-1");
    assert.ok(Array.isArray(submission.artifacts));
    assert.equal(submission.artifacts.length, 1);
});

test("composed artifact passes the catalog artifact validator", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, "src-1");
    const artifacts = composeCapSheetSubmission(facts).artifacts;
    for (const artifact of artifacts)
        validateAnswerArtifact(artifact, 0);
    const table = artifacts[0];
    assert.equal(table.kind, "table");
    const byMeasure = Object.fromEntries(table.rows.map(row => [row.measure, row.value]));
    assert.equal(byMeasure["Payroll"], 206935956);
    assert.equal(byMeasure["First apron"], 209015000);
    assert.equal(byMeasure["Room below first apron"], 2079044);
    assert.equal(byMeasure["Room below second apron"], 14750044);
    assert.deepEqual(table.sources, [{ ref: "src-1" }]);
});

test("composed text handles an over-apron posture", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, "src-1");
    const over = { ...facts, payroll: 219763627, roomUnderApron1: 209015000 - 219763627, roomUnderApron2: 221686000 - 219763627 };
    const submission = composeCapSheetSubmission(over);
    const text = submission.blocks.map(block => block.text).join("\n");
    assert.ok(text.includes("over the first apron"));
    assert.ok(text.includes("$10,748,627"));
});

test("mergeCapSheetFastPathArtifacts backfills missing figures and is idempotent", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, "src-1");
    const submission = { blocks: [{ text: "The Heat payroll is $206,935,956 with $2,079,044 of room below the first apron." }] };
    assert.equal(mergeCapSheetFastPathArtifacts(submission, facts), true);
    assert.equal(submission.artifacts.length, 1);
    validateAnswerArtifact(submission.artifacts[0], 0);
    assert.equal(mergeCapSheetFastPathArtifacts(submission, facts), false);
    assert.equal(submission.artifacts.length, 1);
});

test("mergeCapSheetFastPathArtifacts is a no-op when artifacts already carry the figures", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, "src-1");
    const carrying = {
        blocks: [{ text: "x" }],
        artifacts: [{
            kind: "table",
            title: "cap",
            columns: [{ key: "measure", label: "Measure" }, { key: "value", label: "Value", numeric: true }],
            rows: [
                { measure: "Payroll", value: 206935956 },
                { measure: "First apron", value: 209015000 },
                { measure: "Second apron", value: 221686000 },
                { measure: "Room below first apron", value: 2079044 },
                { measure: "Room below second apron", value: 14750044 },
            ],
        }],
    };
    assert.equal(mergeCapSheetFastPathArtifacts(carrying, facts), false);
});

test("composed submission formats exact dollar figures with commas", () => {
    const facts = readCapSheetFacts("get_cap_ledger", { team: "MIA" }, heatLedgerDomain, "src-1");
    const text = composeCapSheetSubmission(facts).blocks.map(block => block.text).join("\n");
    assert.ok(text.includes("$206,935,956"));
    assert.ok(text.includes("$2,079,044"));
});

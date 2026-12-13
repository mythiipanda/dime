import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
    createGdrPlanBank,
    gdrBankableResponse,
    exactSqlHash,
    gdrContextKey,
    gdrDecisionKey,
    gdrDeterministicResultShape,
    gdrPilotEnabled,
    gdrSqlEligibility,
    schemaIdentityFromSqlResult,
    GDR_POLICY_VERSION,
} from "../dist/gdr-plan-bank.js";

const IMPLEMENTATION = "b".repeat(64);
const WAREHOUSE = "c".repeat(64);
const SCHEMA = "a".repeat(64);
const SQL = "select player, pts from silver_player_season order by pts desc";

function tmp() {
    return mkdtempSync(join(tmpdir(), "gdr-plan-bank-test-"));
}

function responseFixture() {
    return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify({ ok: true, rows: [{ player: "Example", pts: 30 }], row_count: 1 }) }]
    };
}

function seed(bank, sql = SQL, schema = SCHEMA, warehouse = WAREHOUSE, implementation = IMPLEMENTATION) {
    const queryHash = exactSqlHash(sql);
    const contextKey = gdrContextKey(queryHash, warehouse, implementation);
    bank.storeSchemaFingerprint(contextKey, schema, ["silver_player_season"]);
    const decisionKey = gdrDecisionKey(queryHash, schema, warehouse, implementation);
    bank.storeReceipt(decisionKey, { args: { sql }, response: responseFixture() }, {
        queryHash,
        schemaFingerprint: schema,
        warehouseIdentity: warehouse,
        implementationIdentity: implementation,
        policyVersion: GDR_POLICY_VERSION,
        tables: ["silver_player_season"],
    });
    return { queryHash, contextKey, decisionKey };
}

test("exact decision context hit reuses the banked receipt", () => {
    const dir = tmp();
    try {
        const bank = createGdrPlanBank(join(dir, "bank.sqlite3"));
        const seeded = seed(bank);
        assert.equal(bank.lookupSchemaFingerprint(seeded.contextKey), SCHEMA);
        const hit = bank.lookupReceipt(seeded.decisionKey);
        assert.equal(hit?.args?.sql, SQL);
        assert.deepEqual(hit?.response, responseFixture());
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("query text bytes participate exactly in the context key", () => {
    const dir = tmp();
    try {
        const bank = createGdrPlanBank(join(dir, "bank.sqlite3"));
        seed(bank);
        const changed = `${SQL} `;
        assert.notEqual(exactSqlHash(changed), exactSqlHash(SQL));
        const contextKey = gdrContextKey(exactSqlHash(changed), WAREHOUSE, IMPLEMENTATION);
        assert.equal(bank.lookupSchemaFingerprint(contextKey), undefined);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("schema fingerprint mismatch falls through", () => {
    const dir = tmp();
    try {
        const bank = createGdrPlanBank(join(dir, "bank.sqlite3"));
        const seeded = seed(bank);
        const wrongSchema = "d".repeat(64);
        const wrongKey = gdrDecisionKey(seeded.queryHash, wrongSchema, WAREHOUSE, IMPLEMENTATION);
        assert.equal(bank.lookupReceipt(wrongKey), undefined);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("warehouse identity mismatch falls through", () => {
    const dir = tmp();
    try {
        const bank = createGdrPlanBank(join(dir, "bank.sqlite3"));
        const seeded = seed(bank);
        const wrongWarehouse = "e".repeat(64);
        assert.equal(bank.lookupSchemaFingerprint(gdrContextKey(seeded.queryHash, wrongWarehouse, IMPLEMENTATION)), undefined);
        assert.equal(bank.lookupReceipt(gdrDecisionKey(seeded.queryHash, SCHEMA, wrongWarehouse, IMPLEMENTATION)), undefined);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("implementation identity mismatch falls through", () => {
    const dir = tmp();
    try {
        const bank = createGdrPlanBank(join(dir, "bank.sqlite3"));
        const seeded = seed(bank);
        const wrongImplementation = "f".repeat(64);
        assert.equal(bank.lookupSchemaFingerprint(gdrContextKey(seeded.queryHash, WAREHOUSE, wrongImplementation)), undefined);
        assert.equal(bank.lookupReceipt(gdrDecisionKey(seeded.queryHash, SCHEMA, WAREHOUSE, wrongImplementation)), undefined);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("policy version mismatch falls closed", () => {
    const dir = tmp();
    try {
        const bank = createGdrPlanBank(join(dir, "bank.sqlite3"));
        const seeded = seed(bank);
        assert.equal(bank.lookupSchemaFingerprint(gdrContextKey(seeded.queryHash, WAREHOUSE, IMPLEMENTATION, "other-policy")), undefined);
        assert.equal(bank.lookupReceipt(gdrDecisionKey(seeded.queryHash, SCHEMA, WAREHOUSE, IMPLEMENTATION, "other-policy")), undefined);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("mutation-capable and nondeterministic sql is ineligible", () => {
    const cases = [
        "update silver_player_season set pts = 1",
        "select pts from silver_player_season order by pts; drop table silver_player_season",
        "select random() as draw from silver_player_season order by draw",
        "select now() as at from silver_player_season order by at",
        "select current_timestamp as at from silver_player_season order by at",
        "select pts from silver_player_season tablesample bernoulli(10)",
        "select * from read_csv('x.csv') order by 1",
        "select * from read_csv_auto('x.csv') order by 1",
        "select list(player) as players from silver_player_season",
        "select any_value(player) as player from silver_player_season",
        "select arg_max(player, pts) as player from silver_player_season",
        "select approx_quantile(pts, 0.5) as median_pts from silver_player_season",
        "select current_setting('threads') as setting from silver_player_season",
        "select pts from silver_player_season",
        "select pts from (select pts from silver_player_season order by pts) ordered",
        "select row_number() over () as rn, pts from silver_player_season order by rn, pts",
        "select pts from (select pts from silver_player_season limit 2) limited order by pts"
    ];
    for (const sql of cases)
        assert.equal(gdrSqlEligibility(sql).eligible, false, sql);
    assert.equal(gdrSqlEligibility("select 'update random() now()' as note, pts from silver_player_season order by pts").eligible, true);
});

test("ordered multirow receipts require ordering over every output column", () => {
    const rows = [{ player: "a", pts: 1 }, { player: "b", pts: 2 }];
    assert.equal(gdrDeterministicResultShape("select player, pts from silver_player_season order by pts desc", { rows }), false);
    assert.equal(gdrDeterministicResultShape("select player, pts from silver_player_season order by pts desc, player", { rows }), false);
    assert.equal(gdrDeterministicResultShape("select player, pts from silver_player_season order by 2 desc, 1", { rows }), true);
    assert.equal(gdrDeterministicResultShape("select count(*) as n from silver_player_season", { rows: [{ n: 2 }] }), true);
});

test("submit_answer is structurally outside the sql-only bank lane", () => {
    assert.equal(gdrSqlEligibility({ tool: "submit_answer" }).eligible, false);
    assert.equal(gdrSqlEligibility("select pts from silver_player_season order by pts").eligible, true);
});

test("host integration keys the bank lane on sql_exec only", () => {
    const source = readFileSync(new URL("../pi-execution.ts", import.meta.url), "utf8");
    assert.match(source, /tool\.name === "sql_exec"/);
    assert.match(source, /tool: "sql_exec"/);
});

test("pilot flag defaults off and accepts explicit truthy values", () => {
    assert.equal(gdrPilotEnabled({}), false);
    assert.equal(gdrPilotEnabled({ DIME_GDR_PILOT: "0" }), false);
    assert.equal(gdrPilotEnabled({ DIME_GDR_PILOT: "1" }), true);
    assert.equal(gdrPilotEnabled({ DIME_GDR_PILOT: "true" }), true);
});

test("schema identity requires the execution provenance shape", () => {
    const identity = schemaIdentityFromSqlResult({ meta: { gdr_schema: { fingerprint: SCHEMA, tables: ["silver_player_season"] } } });
    assert.deepEqual(identity, { fingerprint: SCHEMA, tables: ["silver_player_season"] });
    assert.equal(schemaIdentityFromSqlResult({ meta: {} }), undefined);
    assert.equal(schemaIdentityFromSqlResult({ meta: { gdr_schema: { fingerprint: "bad", tables: ["silver_player_season"] } } }), undefined);
});

test("bank persists across instances", () => {
    const dir = tmp();
    try {
        const path = join(dir, "bank.sqlite3");
        const first = createGdrPlanBank(path);
        const seeded = seed(first);
        const second = createGdrPlanBank(path);
        assert.equal(second.lookupSchemaFingerprint(seeded.contextKey), SCHEMA);
        assert.ok(second.lookupReceipt(seeded.decisionKey));
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("banked receipts strip execution-time measurements while preserving rows", () => {
    const response = {
        content: [{ type: "text", text: JSON.stringify({ ok: true, rows: [{ pts: 30 }], meta: { ms: 12, total_rows: 1 } }) }],
        structuredContent: { result: { rows: [{ pts: 30 }], meta: { ms: 12, budget_remaining_ms: 40, total_rows: 1 } } }
    };
    const bankable = gdrBankableResponse(response);
    const text = bankable?.content?.[0]?.text;
    assert.ok(text);
    assert.equal(JSON.parse(text).meta.ms, undefined);
    assert.equal(JSON.parse(text).meta.total_rows, 1);
    assert.equal(bankable.structuredContent.result.meta.ms, undefined);
    assert.equal(bankable.structuredContent.result.meta.budget_remaining_ms, undefined);
    assert.deepEqual(bankable.structuredContent.result.rows, [{ pts: 30 }]);
});

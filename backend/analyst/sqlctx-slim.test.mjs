import test from "node:test";
import assert from "node:assert/strict";
import { slimSqlExecContextText } from "./dist/pi-execution.js";

const domain = {
    tool: "sql_exec",
    ok: true,
    rows: [{ player_name: "Dennis Schröder", pts: 13.1 }],
    columns: ["player_name", "pts"],
    row_count: 1,
    sql: "SELECT player_name, pts FROM silver_hist_player_seasons",
    meta: {
        source: "warehouse",
        dataset: "warehouse",
        warehouse_id: "configured-runtime",
        warehouse_sha256: "abc123",
        sql: "SELECT player_name, pts FROM silver_hist_player_seasons",
        tables: ["silver_hist_player_seasons"],
        row_cap: 200,
        timeout_s: 30,
        capped: false,
        total_rows: 1,
        ms: 2,
        empty_observation: false,
        result_type: "agent_sql_result",
        model_projection: false,
        method: "long static boilerplate",
        coverage: "long static boilerplate",
        basis: { status: "ok" },
        profile: { returned_rows: 1 }
    }
};

test("sql_exec context serialization drops static noise, keeps rows and semantic meta", () => {
    const text = slimSqlExecContextText("sql_exec", domain);
    const slim = JSON.parse(text);
    assert.deepEqual(slim.rows, domain.rows);
    assert.deepEqual(slim.columns, domain.columns);
    assert.equal(slim.sql, undefined);
    for (const key of ["sql", "method", "coverage", "warehouse_sha256", "warehouse_id", "source", "dataset", "ms", "timeout_s", "result_type", "model_projection"])
        assert.equal(slim.meta[key], undefined, `meta.${key} should be stripped`);
    for (const key of ["tables", "row_cap", "capped", "total_rows", "empty_observation", "basis", "profile"])
        assert.notEqual(slim.meta[key], undefined, `meta.${key} should survive`);
    assert.ok(text.length < JSON.stringify(domain).length * 0.75, "at least 25% smaller");
});

test("non-sql_exec tools serialize verbatim", () => {
    const text = slimSqlExecContextText("get_leaders", domain);
    assert.equal(text, JSON.stringify(domain));
});

test("slimming does not mutate the domain object", () => {
    const copy = JSON.parse(JSON.stringify(domain));
    slimSqlExecContextText("sql_exec", domain);
    assert.deepEqual(domain, copy);
});

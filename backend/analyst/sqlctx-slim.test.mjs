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
        profile: { returned_rows: 1, scope: "returned_post_cap", columns: { pts: { non_null: 1 } } },
        scope: {
            status: "ok",
            basis: "executed_sql_syntax",
            note: "static syntactic echo note",
            where: "very long echoed where clause",
            season_constraints: [
                { clause: "where", operator: "eq", table: "silver_hist_player_seasons", column: "_season", literal: "2025-26", source: "s1", extra: "drop" },
                { clause: "where", operator: "eq", table: "silver_hist_player_seasons", column: "_season", literal: "2025-26", source: "s1", extra: "drop" }
            ],
            season_lineage: { status: "certified_uniform", sources: [{ id: "s1", table: "silver_hist_player_seasons" }], constraints: [{ long: "lineage" }], row_lineage: [["s1"]] },
            uniform_season: { season_label: "2025-26", basis: "enforced_sql_filter", table: "silver_hist_player_seasons", column: "_season" }
        },
        like_cast_rewrites: [],
        season_literal_rewrites: [],
        mmss_cast_rewrites: []
    },
    declared_column_semantics: {},
    season_semantics: {
        tables: ["silver_hist_player_seasons"],
        query_attribution: { mode: "unresolved", reason: "no direct output column lineage was supported", lineage_proven: false },
        season_columns: [],
        resolved_labels: [],
        ambiguities: [],
        contradictions: []
    }
};

test("sql_exec context serialization drops static noise, keeps rows and semantic meta", () => {
    const text = slimSqlExecContextText("sql_exec", domain);
    const slim = JSON.parse(text);
    assert.deepEqual(slim.rows, domain.rows);
    assert.equal(slim.columns, undefined);
    assert.equal(slim.sql, undefined);
    for (const key of ["sql", "method", "coverage", "warehouse_sha256", "warehouse_id", "source", "dataset", "ms", "timeout_s", "result_type", "model_projection", "row_cap"])
        assert.equal(slim.meta[key], undefined, `meta.${key} should be stripped`);
    for (const key of ["tables", "total_rows", "basis", "profile", "scope"])
        assert.notEqual(slim.meta[key], undefined, `meta.${key} should survive`);
    assert.deepEqual(slim.meta.profile, { returned_rows: 1, scope: "returned_post_cap" });
    assert.equal(slim.meta.scope.note, undefined);
    assert.equal(slim.meta.scope.where, undefined);
    assert.equal(slim.meta.scope.season_lineage, undefined);
    assert.equal(slim.meta.scope.season_constraints, undefined);
    assert.deepEqual(slim.meta.scope.uniform_season, domain.meta.scope.uniform_season);
    assert.equal(slim.declared_column_semantics, undefined);
    assert.equal(slim.season_semantics, undefined);
    assert.ok(text.length < JSON.stringify(domain).length * 0.55, "at least 45% smaller");
});

test("meaningful season semantics survive without provenance boilerplate", () => {
    const copy = JSON.parse(JSON.stringify(domain));
    copy.season_semantics = {
        tables: ["silver_hist_player_seasons"],
        query_attribution: { mode: "partial", reason: "", lineage_proven: true },
        season_columns: [{ table: "silver_hist_player_seasons", column: "season", attribution_supported: true, encoding: "end_year_numeric", format: "4-digit end year", row_grain: "one player-season row", source: "long static provenance" }],
        resolved_labels: [{ table: "silver_hist_player_seasons", column: "season", encoding: "end_year_numeric", observed: 2026, season_label: "2025-26" }],
        ambiguities: [],
        contradictions: []
    };
    const slim = JSON.parse(slimSqlExecContextText("sql_exec", copy));
    assert.deepEqual(slim.season_semantics, {
        season_columns: [{ table: "silver_hist_player_seasons", column: "season", encoding: "end_year_numeric", format: "4-digit end year" }],
        resolved_labels: [{ table: "silver_hist_player_seasons", column: "season", encoding: "end_year_numeric", observed: 2026, season_label: "2025-26" }]
    });
});

test("constraint and season semantic lists are bounded", () => {
    const copy = JSON.parse(JSON.stringify(domain));
    copy.meta.scope.season_constraints = Array.from({ length: 8 }, (_, i) => ({ clause: "where", operator: "eq", table: "t", column: `c${i}`, literal: i }));
    copy.season_semantics = {
        season_columns: Array.from({ length: 8 }, (_, i) => ({ table: "t", column: `c${i}`, encoding: "canonical_label", format: "YYYY-YY", source: "drop" })),
        resolved_labels: Array.from({ length: 8 }, (_, i) => ({ table: "t", column: `c${i}`, encoding: "canonical_label", observed: 2020 + i, season_label: `202${i}-2${i}` }))
    };
    delete copy.meta.scope.uniform_season;
    const slim = JSON.parse(slimSqlExecContextText("sql_exec", copy));
    assert.equal(slim.meta.scope.season_constraints.length, 4);
    assert.equal(slim.meta.scope.season_constraints_omitted, 4);
    assert.equal(slim.season_semantics.season_columns.length, 6);
    assert.equal(slim.season_semantics.resolved_labels.length, 6);
    assert.equal(slim.season_semantics.omitted, 4);
});

test("truncation controls survive while complete-state boilerplate compresses", () => {
    const copy = JSON.parse(JSON.stringify(domain));
    copy.meta.capped = true;
    copy.meta.bytes_capped = false;
    copy.meta.completeness = "row_capped";
    copy.meta.truncation_note = "Result truncated to 200 of 900 rows";
    const slim = JSON.parse(slimSqlExecContextText("sql_exec", copy));
    assert.equal(slim.meta.capped, true);
    assert.equal(slim.meta.row_cap, 200);
    assert.equal(slim.meta.completeness, "row_capped");
    assert.equal(slim.meta.truncation_note, copy.meta.truncation_note);
    assert.equal(slim.meta.bytes_capped, undefined);
});

test("malformed meta falls open to verbatim serialization", () => {
    const malformed = { ...domain, meta: "not-an-object" };
    assert.equal(slimSqlExecContextText("sql_exec", malformed), JSON.stringify(malformed));
});

test("zero-row results retain their column shape", () => {
    const copy = JSON.parse(JSON.stringify(domain));
    copy.rows = [];
    copy.row_count = 0;
    const slim = JSON.parse(slimSqlExecContextText("sql_exec", copy));
    assert.deepEqual(slim.columns, copy.columns);
});

test("non-object row shapes fail open with columns intact", () => {
    const copy = JSON.parse(JSON.stringify(domain));
    copy.rows = [1, 2];
    const slim = JSON.parse(slimSqlExecContextText("sql_exec", copy));
    assert.deepEqual(slim.columns, copy.columns);
});

test("oversized nested row values are elided with explicit bounded markers", () => {
    const copy = JSON.parse(JSON.stringify(domain));
    const wide = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`metric_${i}`, i]));
    copy.columns = ["payload", "_season", "_entity"];
    copy.rows = [{
        payload: Array.from({ length: 20 }, (_, i) => ({ ...wide, name: `lineup ${i}` })),
        detail: { ...wide },
        _season: "2025-26",
        _entity: "wowy:2544"
    }];
    copy.row_count = 1;
    const slim = JSON.parse(slimSqlExecContextText("sql_exec", copy));
    assert.equal(slim.rows[0]._season, "2025-26");
    assert.equal(slim.rows[0]._entity, "wowy:2544");
    assert.equal(slim.rows[0].payload.length, 3);
    assert.equal(slim.rows[0].payload[2].__context_truncated.kind, "array_items");
    assert.equal(slim.rows[0].payload[2].__context_truncated.omitted, 18);
    assert.equal(slim.rows[0].payload[0].__context_truncated.kind, "object_keys");
    assert.deepEqual(slim.columns, copy.columns);
    assert.ok(JSON.stringify(slim.rows).length < 10000);
    assert.ok(JSON.stringify(slim.rows).length < JSON.stringify(copy.rows).length * 0.2);
});

test("many individually small rows are not row-compacted", () => {
    const copy = JSON.parse(JSON.stringify(domain));
    copy.rows = Array.from({ length: 100 }, (_, i) => ({ id: i, text: "x".repeat(130) }));
    copy.row_count = copy.rows.length;
    const slim = JSON.parse(slimSqlExecContextText("sql_exec", copy));
    assert.deepEqual(slim.rows, copy.rows);
    assert.equal(slim.rows.length, 100);
    assert.equal(slim.rows.at(-1).__context_truncated, undefined);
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

import assert from "node:assert/strict";
import { test } from "node:test";
import { sourceEvidenceCard } from "../dist/python-tools.js";

const recordWith = (result) => ({
    ref: "r1",
    callId: "c1",
    tool: "sql_exec",
    args: { sql: "SELECT PLAYER FROM silver_player_season WHERE season = 2024 LIMIT 25" },
    response: { content: [{ type: "text", text: JSON.stringify(result) }], isError: false }
});

test("sql_exec evidence cards propagate the compact scope digest", () => {
    const scope = {
        status: "ok",
        basis: "executed_sql_syntax",
        where: "season = 2024",
        limit: 25,
        note: "Syntactic echo of executed SQL, not proof the scope matches the ask."
    };
    const card = sourceEvidenceCard(recordWith({
        ok: true,
        rows: [{ PLAYER: "A" }],
        columns: ["PLAYER"],
        row_count: 1,
        meta: { tables: ["silver_player_season"], scope }
    }));
    assert.deepEqual(card.query.scope, scope);
});

test("partial nested and truncated scope facts survive evidence compaction", () => {
    const scope = {
        status: "partial",
        basis: "executed_sql_syntax",
        where: "season = 2024",
        where_truncated: true,
        where_chars: 402,
        nested_scope: ["cte"],
        partial_reasons: ["clause_truncated"],
        note: "Syntactic echo of executed SQL, not proof the scope matches the ask."
    };
    const card = sourceEvidenceCard(recordWith({
        ok: true,
        rows: [],
        columns: ["PLAYER"],
        row_count: 0,
        meta: { scope }
    }));
    assert.deepEqual(card.query.scope, scope);
});

test("malformed scope payloads are not promoted as facts", () => {
    for (const scope of [
        "not an object",
        {},
        { status: "ok" },
        { status: "certain", basis: "executed_sql_syntax" },
        { status: "ok", basis: "model_intent" }
    ]) {
        const card = sourceEvidenceCard(recordWith({
            ok: true,
            rows: [],
            columns: [],
            row_count: 0,
            meta: { scope }
        }));
        assert.equal(card.query.scope, undefined);
    }
});

test("oversized scope strings stay bounded in evidence cards", () => {
    const card = sourceEvidenceCard(recordWith({
        ok: true,
        rows: [],
        columns: [],
        row_count: 0,
        meta: {
            scope: {
                status: "partial",
                basis: "executed_sql_syntax",
                where: `PLAYER_ID = ${"1".repeat(300)}`,
                note: "Syntactic echo of executed SQL, not proof the scope matches the ask."
            }
        }
    }));
    assert.ok(card.query.scope.where.length <= 160);
    assert.equal(card.query.scope.where_truncated, true);
});

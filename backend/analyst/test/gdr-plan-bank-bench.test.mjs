import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { createGdrPlanBank, exactSqlHash, gdrContextKey, gdrDecisionKey, GDR_POLICY_VERSION } from "../dist/gdr-plan-bank.js";

const IMPLEMENTATION = "b".repeat(64);
const WAREHOUSE = "c".repeat(64);
const SCHEMA = "a".repeat(64);
const REPEATS = 20;
const SYNTHETIC_EXECUTION_MS = 6;

function fixtureRows() {
    return Array.from({ length: 40 }, (_, index) => ({
        player: `Synthetic Player ${String(index + 1).padStart(2, "0")}`,
        season: "2026-27",
        pts: 30 - index * 0.5,
        gp: 82,
    }));
}

function busyExecute(payload) {
    const started = performance.now();
    while (performance.now() - started < SYNTHETIC_EXECUTION_MS) {
    }
    return payload;
}

function estimatedTokens(bytes) {
    return Math.ceil(bytes / 4);
}

test("offline replay benchmark: warm GDR bank versus cold repeated sql_exec continuations", () => {
    const fixture = readFileSync(join(process.cwd(), "evals/behavior/fixtures/audit-rejection-verified.sse"), "utf8");
    assert.match(fixture, /event: tool_call[\s\S]*sql_exec/);
    const sql = "select player, season, pts, gp from silver_player_season order by 3 desc, 1, 2, 4";
    const rows = fixtureRows();
    const payload = JSON.stringify({ tool: "sql_exec", ok: true, rows, row_count: rows.length });
    const replay = Array.from({ length: REPEATS }, () => ({ event: "tool_call", name: "sql_exec", args: { sql } }));
    const dir = mkdtempSync(join(tmpdir(), "gdr-plan-bank-bench-"));
    try {
        const coldStarted = performance.now();
        let coldPayloadBytes = 0;
        for (const item of replay)
            coldPayloadBytes += busyExecute(payload).length;
        const coldMs = performance.now() - coldStarted;
        const bank = createGdrPlanBank(join(dir, "bank.sqlite3"));
        const queryHash = exactSqlHash(sql);
        const contextKey = gdrContextKey(queryHash, WAREHOUSE, IMPLEMENTATION);
        const decisionKey = gdrDecisionKey(queryHash, SCHEMA, WAREHOUSE, IMPLEMENTATION);
        const warmStarted = performance.now();
        let executions = 0;
        let hits = 0;
        let warmPayloadBytes = 0;
        for (const item of replay) {
            assert.equal(item.name, "sql_exec");
            if (executions > 0 && bank.lookupSchemaFingerprint(contextKey) && bank.lookupReceipt(decisionKey)) {
                hits += 1;
                continue;
            }
            const executed = busyExecute(payload);
            executions += 1;
            warmPayloadBytes += executed.length;
            bank.storeSchemaFingerprint(contextKey, SCHEMA, ["silver_player_season"]);
            bank.storeReceipt(decisionKey, { args: { sql }, response: { content: [{ type: "text", text: executed }] } }, {
                queryHash,
                schemaFingerprint: SCHEMA,
                warehouseIdentity: WAREHOUSE,
                implementationIdentity: IMPLEMENTATION,
                policyVersion: GDR_POLICY_VERSION,
                tables: ["silver_player_season"],
            });
        }
        const warmMs = performance.now() - warmStarted;
        const lookupStarted = performance.now();
        for (let index = 0; index < 1000; index += 1)
            assert.ok(bank.lookupReceipt(decisionKey));
        const lookupTotalMs = performance.now() - lookupStarted;
        const avoidedBytes = (REPEATS - executions) * payload.length;
        const result = {
            repeats: REPEATS,
            payload_bytes_per_continuation: payload.length,
            cold: {
                executions: REPEATS,
                bank_hits: 0,
                elapsed_ms: Number(coldMs.toFixed(3)),
                regenerated_payload_bytes: coldPayloadBytes,
                regenerated_payload_est_tokens: estimatedTokens(coldPayloadBytes),
            },
            warm: {
                executions,
                bank_hits: hits,
                elapsed_ms: Number(warmMs.toFixed(3)),
                regenerated_payload_bytes: warmPayloadBytes,
                regenerated_payload_est_tokens: estimatedTokens(warmPayloadBytes),
                mean_bank_lookup_us: Number((lookupTotalMs * 1000 / 1000).toFixed(3)),
            },
            savings: {
                elapsed_ms: Number((coldMs - warmMs).toFixed(3)),
                elapsed_pct: Number(((coldMs - warmMs) / coldMs * 100).toFixed(1)),
                avoided_execution_payload_bytes: avoidedBytes,
                avoided_execution_payload_est_tokens: estimatedTokens(avoidedBytes),
                model_visible_bytes_change: 0,
            },
            synthetic_execution_ms: SYNTHETIC_EXECUTION_MS,
        };
        console.log(`GDR_REPLAY_BENCHMARK ${JSON.stringify(result)}`);
        assert.equal(executions, 1);
        assert.equal(hits, REPEATS - 1);
        assert.ok(warmMs < coldMs, `warm ${warmMs}ms must beat cold ${coldMs}ms`);
        assert.ok(avoidedBytes > 0);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

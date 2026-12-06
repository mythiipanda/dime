import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, utimesSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createEvidenceCache, evidenceCacheEligible, evidenceCacheKey, warehouseFingerprint } from "../dist/evidence-cache.js";
import { canonicalArgsKey } from "../dist/pi-execution.js";

function tmp() {
    return mkdtempSync(join(tmpdir(), "evidence-cache-test-"));
}

test("cache hit returns a byte-identical payload", () => {
    const dir = tmp();
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"));
    const response = { content: [{ type: "text", text: JSON.stringify({ rows: [{ player: "A", pts: 30 }], ok: true }) }], structuredContent: { rows: [{ player: "A", pts: 30 }] }, isError: false };
    const key = evidenceCacheKey("rev1", "sql_exec", canonicalArgsKey({ sql: "select 1" }));
    cache.store(key, "rev1", "sql_exec", { args: { sql: "select 1" }, response });
    const hit = cache.lookup(key);
    assert.ok(hit);
    assert.equal(JSON.stringify(hit.response), JSON.stringify(response));
    assert.deepEqual(hit.args, { sql: "select 1" });
    rmSync(dir, { recursive: true, force: true });
});

test("canonical arg keys are insensitive to object key order", () => {
    const a = canonicalArgsKey({ season: "2024-25", team: "DEN", limit: 5 });
    const b = canonicalArgsKey({ limit: 5, team: "DEN", season: "2024-25" });
    assert.equal(a, b);
    assert.equal(evidenceCacheKey("rev", "get_comps", a), evidenceCacheKey("rev", "get_comps", b));
    const c = canonicalArgsKey({ season: "2024-25", team: "DEN", limit: 6 });
    assert.notEqual(evidenceCacheKey("rev", "get_comps", a), evidenceCacheKey("rev", "get_comps", c));
});

test("warehouse fingerprint changes when the file is rewritten, invalidating old keys", () => {
    const dir = tmp();
    const warehouse = join(dir, "warehouse.duckdb");
    writeFileSync(warehouse, Buffer.alloc(1024, 1));
    const first = warehouseFingerprint(warehouse);
    assert.ok(first);
    writeFileSync(warehouse, Buffer.alloc(1024, 2));
    utimesSync(warehouse, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    const second = warehouseFingerprint(warehouse);
    assert.ok(second);
    assert.notEqual(first, second);
    const keyBefore = evidenceCacheKey(first, "sql_exec", canonicalArgsKey({ sql: "select 1" }));
    const keyAfter = evidenceCacheKey(second, "sql_exec", canonicalArgsKey({ sql: "select 1" }));
    assert.notEqual(keyBefore, keyAfter);
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"));
    cache.store(keyBefore, first, "sql_exec", { response: { content: [] } });
    assert.ok(cache.lookup(keyBefore));
    assert.equal(cache.lookup(keyAfter), undefined);
    rmSync(dir, { recursive: true, force: true });
});

test("fingerprint is stable for an unchanged file and missing files yield none", () => {
    const dir = tmp();
    const warehouse = join(dir, "warehouse.duckdb");
    writeFileSync(warehouse, "abc");
    assert.equal(warehouseFingerprint(warehouse), warehouseFingerprint(warehouse));
    assert.equal(warehouseFingerprint(join(dir, "missing.duckdb")), undefined);
    assert.equal(warehouseFingerprint(undefined), undefined);
    rmSync(dir, { recursive: true, force: true });
});

test("eviction bounds the entry count by least-recently-hit", () => {
    const dir = tmp();
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"), 3);
    for (let i = 0; i < 5; i += 1)
        cache.store(`k${i}`, "rev", "sql_exec", { response: { content: [{ type: "text", text: `r${i}` }] } });
    assert.equal(cache.lookup("k0"), undefined);
    assert.equal(cache.lookup("k1"), undefined);
    assert.ok(cache.lookup("k2"));
    assert.ok(cache.lookup("k4"));
    cache.store("k5", "rev", "sql_exec", { response: { content: [] } });
    assert.ok(cache.lookup("k2"), "recently hit entry survives eviction");
    rmSync(dir, { recursive: true, force: true });
});

test("non-deterministic and state-bearing tools are excluded, warehouse reads are eligible", () => {
    for (const tool of ["run_python", "web_search", "web_fetch", "get_today", "get_morning_briefing", "get_team_daily_brief", "get_news_feed", "get_warehouse_freshness", "get_watchlist", "get_playoff_sim"])
        assert.equal(evidenceCacheEligible(tool), false, `${tool} excluded`);
    for (const tool of ["get_leaders", "get_standings", "get_injuries", "get_boxscore", "get_scouting_report"])
        assert.equal(evidenceCacheEligible(tool), false, `network tool ${tool} excluded`);
    for (const tool of ["sql_exec", "warehouse_schema", "get_comps", "get_cap_table", "get_head_to_head", "get_salary_history"])
        assert.equal(evidenceCacheEligible(tool), true, `${tool} eligible`);
});

test("oversized entries are not stored", () => {
    const dir = tmp();
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"));
    const big = { content: [{ type: "text", text: "x".repeat(2_100_000) }] };
    cache.store("big", "rev", "sql_exec", { response: big });
    assert.equal(cache.lookup("big"), undefined);
    rmSync(dir, { recursive: true, force: true });
});

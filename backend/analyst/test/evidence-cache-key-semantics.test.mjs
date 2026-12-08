import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createEvidenceCache, evidenceCacheKey, evidenceCacheKeyWithImplementation, evidenceImplementationFingerprint, sqlVolatileFunctions, warehouseFingerprint } from "../dist/evidence-cache.js";
import { leagueEvaluationDate, loopArgsKey, materializeEvaluationDateArg } from "../dist/pi-runtime-policy.js";

function tmp() {
    return mkdtempSync(join(tmpdir(), "evidence-cache-key-test-"));
}

test("sql cache identity preserves string literal case exactly", () => {
    const upper = loopArgsKey("sql_exec", { sql: "SELECT PLAYER FROM silver_rosters WHERE PLAYER = 'ABC'" });
    const lower = loopArgsKey("sql_exec", { sql: "SELECT PLAYER FROM silver_rosters WHERE PLAYER = 'abc'" });
    assert.notEqual(upper, lower);
});

test("sql cache identity canonicalizes cosmetic SQL but preserves literal bytes", () => {
    const base = loopArgsKey("sql_exec", { sql: "select PLAYER\nfrom silver_rosters where PLAYER = 'ABC';" });
    const formatted = loopArgsKey("sql_exec", { sql: "-- annotate\nSELECT  PLAYER /* join */ FROM silver_rosters WHERE PLAYER = 'ABC'" });
    assert.equal(base, formatted);
    const compactLiteral = loopArgsKey("sql_exec", { sql: "select PLAYER from silver_rosters where PLAYER = 'A B'" });
    const wideLiteral = loopArgsKey("sql_exec", { sql: "select PLAYER from silver_rosters where PLAYER = 'A  B'" });
    assert.notEqual(compactLiteral, wideLiteral);
});

test("volatile sql never enters the evidence cache while volatile text inside literals remains cacheable", () => {
    const dir = tmp();
    const cache = createEvidenceCache(join(dir, "cache.sqlite3"));
    const volatileArgs = loopArgsKey("sql_exec", { sql: "select random() as draw, now() as at" });
    const volatileKey = evidenceCacheKey("rev", "sql_exec", volatileArgs);
    cache.store(volatileKey, "rev", "sql_exec", { response: { content: [{ type: "text", text: "volatile" }] } });
    assert.equal(cache.lookup(volatileKey), undefined);
    const literalArgs = loopArgsKey("sql_exec", { sql: "select PLAYER from silver_rosters where PLAYER = 'now() random()'" });
    const literalKey = evidenceCacheKey("rev", "sql_exec", literalArgs);
    cache.store(literalKey, "rev", "sql_exec", { response: { content: [{ type: "text", text: "literal" }] } });
    assert.ok(cache.lookup(literalKey));
    rmSync(dir, { recursive: true, force: true });
});

test("volatile detection covers current date forms and ignores comments and strings", () => {
    assert.deepEqual(sqlVolatileFunctions("select CURRENT_DATE, current_timestamp"), ["current_date", "current_timestamp"]);
    assert.deepEqual(sqlVolatileFunctions("select rand()"), ["rand"]);
    assert.deepEqual(sqlVolatileFunctions("select \"now\"()"), ["now"]);
    assert.deepEqual(sqlVolatileFunctions("select '-- now()' as note where name = 'random()'"), []);
});

test("blank evaluation_date materializes to the league date in cache identity", () => {
    const now = new Date("2026-01-02T15:00:00Z");
    const materialized = materializeEvaluationDateArg("get_trade_check", {}, now);
    assert.equal(materialized.evaluation_date, "2026-01-02");
    const current = leagueEvaluationDate();
    const args = { team_a: "BOS" };
    assert.equal(
        loopArgsKey("get_trade_check", args),
        loopArgsKey("get_trade_check", { team_a: "BOS", evaluation_date: current })
    );
    assert.equal(args.evaluation_date, current);
    const whitespace = materializeEvaluationDateArg("get_trade_check", { evaluation_date: " " }, now);
    assert.equal(whitespace.evaluation_date, " ");
    assert.notEqual(
        loopArgsKey("get_trade_check", { team_a: "BOS", evaluation_date: "2026-01-02" }),
        loopArgsKey("get_trade_check", { team_a: "BOS", evaluation_date: "2026-01-03" })
    );
    assert.notEqual(
        loopArgsKey("get_trade_check", { team_a: "BOS", evaluation_date: "2026-01-02" }),
        loopArgsKey("get_trade_check", { team_a: "BOS", evaluation_date: " 2026-01-02" })
    );
});

test("league evaluation date rolls over at midnight in New York", () => {
    assert.equal(leagueEvaluationDate(new Date("2026-01-02T04:59:59Z")), "2026-01-01");
    assert.equal(leagueEvaluationDate(new Date("2026-01-02T05:00:00Z")), "2026-01-02");
});

test("warehouse fingerprint is a content revision even when size and mtime are preserved", () => {
    const dir = tmp();
    const warehouse = join(dir, "warehouse.duckdb");
    writeFileSync(warehouse, "abc");
    const first = warehouseFingerprint(warehouse);
    assert.ok(first);
    const before = statSync(warehouse);
    writeFileSync(warehouse, "abd");
    utimesSync(warehouse, before.atime, before.mtime);
    const second = warehouseFingerprint(warehouse);
    assert.ok(second);
    assert.notEqual(first, second);
    writeFileSync(join(dir, "data_dictionary.json"), "{\"silver_rosters\":{}}");
    const withDictionary = warehouseFingerprint(warehouse);
    assert.ok(withDictionary);
    assert.notEqual(second, withDictionary);
    rmSync(dir, { recursive: true, force: true });
});

test("implementation fingerprint participates in every cache key", () => {
    const implementation = evidenceImplementationFingerprint();
    assert.match(implementation, /^[0-9a-f]{64}$/);
    assert.equal(evidenceCacheKey("rev", "tool", "args"), evidenceCacheKeyWithImplementation("rev", "tool", "args", implementation));
    assert.notEqual(
        evidenceCacheKeyWithImplementation("rev", "tool", "args", implementation),
        evidenceCacheKeyWithImplementation("rev", "tool", "args", `${implementation}-mutated`)
    );
    assert.notEqual(evidenceCacheKey("rev-a", "tool", "args"), evidenceCacheKey("rev-b", "tool", "args"));
});

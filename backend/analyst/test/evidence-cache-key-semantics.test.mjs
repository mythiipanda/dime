import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createEvidenceCache, evidenceCacheKey, sqlCacheIdentity, sqlRowExistenceShape, warehouseFingerprint } from "../dist/evidence-cache.js";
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
    assert.equal(
        loopArgsKey("sql_exec", { sql: "select PLAYER from silver_rosters where PLAYER='ABC' and pts>20" }),
        loopArgsKey("sql_exec", { sql: "SELECT PLAYER FROM silver_rosters WHERE PLAYER = 'ABC' AND pts > 20" })
    );
    const compactLiteral = loopArgsKey("sql_exec", { sql: "select PLAYER from silver_rosters where PLAYER = 'A B'" });
    const wideLiteral = loopArgsKey("sql_exec", { sql: "select PLAYER from silver_rosters where PLAYER = 'A  B'" });
    assert.notEqual(compactLiteral, wideLiteral);
});

test("sql row-existence shapes ignore projection order and positive limit only", () => {
    const base = sqlRowExistenceShape("select player, pts from silver_hist_player_seasons where player_name = 'Synthetic Player' and pts > 20 limit 10");
    const cosmetic = sqlRowExistenceShape("SELECT pts AS scoring, player FROM silver_hist_player_seasons WHERE player_name = 'Synthetic Player' AND pts > 20 ORDER BY pts DESC LIMIT 25");
    assert.ok(base);
    assert.equal(base, cosmetic);
    assert.notEqual(base, sqlRowExistenceShape("select player, pts from silver_hist_player_seasons where player_name = 'Synthetic Player' and pts > 21 limit 10"));
    assert.notEqual(base, sqlRowExistenceShape("select player, pts from silver_hist_player_seasons where player_name = 'Other Player' and pts > 20 limit 10"));
    assert.notEqual(base, sqlRowExistenceShape("select player, pts from silver_hist_team_seasons where player_name = 'Synthetic Player' and pts > 20 limit 10"));
    assert.notEqual(base, sqlRowExistenceShape("select player from silver_hist_player_seasons where player_name = 'Synthetic Player' and pts > 20 limit 10"));
    assert.notEqual(base, sqlRowExistenceShape("select player, pts, missing_col from silver_hist_player_seasons where player_name = 'Synthetic Player' and pts > 20 limit 10"));
});

test("sql row-existence shapes normalize simple table aliases without opening joins", () => {
    const unaliased = sqlRowExistenceShape("select player from silver_x where player = 'A' and pts > 20");
    assert.equal(unaliased, sqlRowExistenceShape("select player from silver_x t where t.player = 'A' and t.pts > 20"));
    assert.equal(unaliased, sqlRowExistenceShape("select player from silver_x as x where x.player = 'A' and x.pts > 20"));
    assert.equal(unaliased, sqlRowExistenceShape("select x.player from silver_x as x where x.player = 'A' and x.pts > 20"));
    assert.equal(unaliased, sqlRowExistenceShape("select x.player from silver_x as x where player = 'A' and pts > 20"));
    const joinOne = sqlRowExistenceShape("select player from silver_x t join silver_y y on t.id = y.id where t.player = 'A'");
    const joinTwo = sqlRowExistenceShape("select player from silver_x x join silver_y y on x.id = y.id where x.player = 'A'");
    assert.ok(joinOne);
    assert.ok(joinTwo);
    assert.notEqual(joinOne, joinTwo);
});

test("sql row-existence shapes fail open on ambiguity", () => {
    assert.equal(sqlRowExistenceShape("select player from silver_x where player = 'A' limit 0"), undefined);
    assert.equal(sqlRowExistenceShape("select player from silver_x where player = 'A' limit 10 offset 2"), undefined);
    assert.equal(sqlRowExistenceShape("select player from silver_x where player = 'A' union select player from silver_x where player = 'B'"), undefined);
    assert.equal(sqlRowExistenceShape("select random() as draw, player from silver_x where player = 'A'"), undefined);
    assert.equal(sqlRowExistenceShape("with x as (select 1) select * from x"), undefined);
    assert.ok(sqlRowExistenceShape("select player from silver_x where note = 'union limit 0 offset 2'"));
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
    assert.ok(sqlCacheIdentity("select CURRENT_DATE, current_timestamp").endsWith(":current_date.current_timestamp"));
    assert.ok(sqlCacheIdentity("select rand()").endsWith(":rand"));
    assert.ok(sqlCacheIdentity("select \"now\"()").endsWith(":now"));
    assert.match(sqlCacheIdentity("select '-- now()' as note where name = 'random()'"), /^[0-9a-f]{64}$/);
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
    const legacyKey = createHash("sha256").update("rev").update("\0").update("tool").update("\0").update("args").digest("hex");
    assert.match(evidenceCacheKey("rev", "tool", "args"), /^[0-9a-f]{64}$/);
    assert.notEqual(evidenceCacheKey("rev", "tool", "args"), legacyKey);
    assert.notEqual(evidenceCacheKey("rev-a", "tool", "args"), evidenceCacheKey("rev-b", "tool", "args"));
});

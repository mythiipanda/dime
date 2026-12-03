import test from "node:test";
import assert from "node:assert/strict";
import { declaredActivityArguments } from "../dist/analyst.js";

test("sql_exec declares table gists, never raw sql", () => {
    const declared = declaredActivityArguments({ sql: "SELECT x FROM silver_cap_room c JOIN silver_teams t ON c.team_id = t.id WHERE c.cap > 0" });
    assert.deepEqual(declared, [{ name: "tables", value: "silver_cap_room, silver_teams" }]);
    assert.ok(!JSON.stringify(declared).includes("SELECT"));
});

test("named tools declare scalar values with keys", () => {
    const declared = declaredActivityArguments({ player: "Jayson Tatum", season: "2025-26" });
    assert.deepEqual(declared, [
        { name: "player", value: "Jayson Tatum" },
        { name: "season", value: "2025-26" },
    ]);
});

test("internal keys and empty args stay undeclared", () => {
    assert.equal(declaredActivityArguments({ timeout: 30, signal: "x" }), undefined);
    assert.equal(declaredActivityArguments({}), undefined);
    assert.equal(declaredActivityArguments(null), undefined);
    assert.equal(declaredActivityArguments("string"), undefined);
});

test("long values truncate at 48 chars and objects never publish", () => {
    const declared = declaredActivityArguments({ q: "x".repeat(100), nested: { a: 1 } });
    assert.equal(declared.length, 1);
    assert.equal(declared[0].value.length, 48);
});

test("declared list caps at three entries", () => {
    const declared = declaredActivityArguments({ a: "1", b: "2", c: "3", d: "4", e: "5" });
    assert.equal(declared.length, 3);
});

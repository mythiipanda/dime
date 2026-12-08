import test from "node:test";
import assert from "node:assert/strict";
import { FALLBACK_LIMIT, TOOL_FALLBACK_TABLE, fallbackSql } from "../dist/pi-fallback-sql.js";

const playerSpec = TOOL_FALLBACK_TABLE.get_scouting_report;
const teamSpec = TOOL_FALLBACK_TABLE.get_standings;
const draftSpec = TOOL_FALLBACK_TABLE.get_draft_board;
const raptorSpec = TOOL_FALLBACK_TABLE.get_raptor_history;

test("fallback table mapping covers the pinned tool families", () => {
    assert.equal(playerSpec.table, "silver_hist_player_seasons");
    assert.equal(playerSpec.nameCol, "player_name");
    assert.equal(teamSpec.table, "silver_hist_team_seasons");
    assert.equal(draftSpec.table, "silver_draft_boards");
    assert.equal(raptorSpec.table, "silver_raptor_player");
    assert.equal(FALLBACK_LIMIT, 25);
    assert.equal(TOOL_FALLBACK_TABLE.get_combine.table, "silver_draft_boards");
});

test("plain player fallback SQL is byte-exact", () => {
    const sql = fallbackSql(playerSpec, { player_name: "Jalen Williams", season: "2024-25" });
    assert.equal(sql, `SELECT * FROM silver_hist_player_seasons WHERE player_name ILIKE '%Jalen Williams%' ESCAPE '\\' AND season = 2025 ORDER BY season DESC LIMIT 25`);
});

test("apostrophe input is doubled inside the literal and cannot terminate it", () => {
    const sql = fallbackSql(playerSpec, { player_name: "O'Brien" });
    assert.equal(sql, `SELECT * FROM silver_hist_player_seasons WHERE player_name ILIKE '%O''Brien%' ESCAPE '\\' ORDER BY season DESC LIMIT 25`);
});

test("injection-shaped apostrophe input stays inside the string literal", () => {
    const sql = fallbackSql(playerSpec, { player_name: "x' OR '1'='1" });
    assert.equal(sql, `SELECT * FROM silver_hist_player_seasons WHERE player_name ILIKE '%x'' OR ''1''=''1%' ESCAPE '\\' ORDER BY season DESC LIMIT 25`);
    const literalCount = (sql.match(/'/g) ?? []).length;
    assert.equal(literalCount % 2, 0, "quotes remain balanced");
});

test("percent wildcard input is escaped so the match cannot widen", () => {
    const sql = fallbackSql(playerSpec, { player_name: "100%" });
    assert.equal(sql, `SELECT * FROM silver_hist_player_seasons WHERE player_name ILIKE '%100\\%%' ESCAPE '\\' ORDER BY season DESC LIMIT 25`);
    assert.ok(!sql.includes("'%100%%'"), "raw percent must never survive into the pattern");
});

test("underscore wildcard input is escaped so single-char widening is impossible", () => {
    const sql = fallbackSql(playerSpec, { player_name: "_" });
    assert.equal(sql, `SELECT * FROM silver_hist_player_seasons WHERE player_name ILIKE '%\\_%' ESCAPE '\\' ORDER BY season DESC LIMIT 25`);
});

test("backslash input is doubled before wildcard escaping so the escape character itself cannot unescape a wildcard", () => {
    const sql = fallbackSql(playerSpec, { player_name: "\\%" });
    assert.equal(sql, `SELECT * FROM silver_hist_player_seasons WHERE player_name ILIKE '%\\\\\\%%' ESCAPE '\\' ORDER BY season DESC LIMIT 25`);
});

test("every ILIKE pattern carries its ESCAPE clause — dropping it fails this pin", () => {
    for (const input of ["plain", "100%", "_", "\\", "O'Brien", "Jokić"]) {
        const sql = fallbackSql(playerSpec, { player_name: input });
        assert.ok(sql.includes(`ESCAPE '\\'`), `missing ESCAPE for ${input}: ${sql}`);
    }
});

test("unicode input passes through unchanged without breaking the literal", () => {
    const sql = fallbackSql(playerSpec, { player_name: "Nikola Jokić" });
    assert.equal(sql, `SELECT * FROM silver_hist_player_seasons WHERE player_name ILIKE '%Nikola Jokić%' ESCAPE '\\' ORDER BY season DESC LIMIT 25`);
    const wide = fallbackSql(playerSpec, { player_name: " 알파ß😀" });
    assert.ok(wide.includes("알파ß😀"), wide);
});

test("season forms pin exact integer, dash and text renderings", () => {
    assert.match(fallbackSql(playerSpec, { player_name: "x", season: "2024" }), /AND season = 2024 /);
    assert.match(fallbackSql(playerSpec, { player_name: "x", season: "2024-25" }), /AND season = 2025 /);
    const dash = fallbackSql(raptorSpec, { player_name: "x", season: "2024-25" });
    assert.ok(dash.includes("SEASON = '2024-25'"), dash);
    const plainDash = fallbackSql(raptorSpec, { player_name: "x", season: "2024" });
    assert.ok(plainDash.includes("SEASON = '2023-24'"), plainDash);
    const text = fallbackSql(draftSpec, { player_name: "x", season: "2024-25" });
    assert.ok(text.includes("_season = '2025'"), text);
});

test("numeric ids are truncated integers rendered without quoting", () => {
    const sql = fallbackSql(playerSpec, { player_id: 123.9 });
    assert.equal(sql, `SELECT * FROM silver_hist_player_seasons WHERE player_id = 123 ORDER BY season DESC LIMIT 25`);
    const neg = fallbackSql(playerSpec, { player_id: -5 });
    assert.ok(neg.includes("player_id = -5"), neg);
});

test("non-season-shaped input contributes no season clause", () => {
    const sql = fallbackSql(playerSpec, { player_name: "x", season: "abc'; DROP TABLE silver_hist_player_seasons; --" });
    assert.ok(!sql.includes("DROP"), sql);
    assert.ok(!/season\s*=\s*\d/.test(sql), sql);
    assert.ok(!/season\s*=\s*'/.test(sql), sql);
});

test("empty and unrecognized args produce no fallback query at all", () => {
    assert.equal(fallbackSql(playerSpec, {}), null);
    assert.equal(fallbackSql(playerSpec, null), null);
    assert.equal(fallbackSql(playerSpec, { unrelated_key: "x" }), null);
    assert.equal(fallbackSql(playerSpec, { player_name: "   " }), null);
});

test("team fallback uses the team column and escapes identically", () => {
    const sql = fallbackSql(teamSpec, { team: "100% _" });
    assert.equal(sql, `SELECT * FROM silver_hist_team_seasons WHERE team_name ILIKE '%100\\% \\_%' ESCAPE '\\' ORDER BY season DESC LIMIT 25`);
});

test("clause ordering follows name then season for the canonical key order", () => {
    const sql = fallbackSql(playerSpec, { player_name: "Jalen Williams", season: "2024-25" });
    const nameIdx = sql.indexOf("player_name ILIKE");
    const seasonIdx = sql.indexOf("season = 2025");
    assert.ok(nameIdx !== -1 && seasonIdx !== -1);
    assert.ok(nameIdx < seasonIdx, "name clause precedes season clause");
    assert.ok(sql.endsWith("ORDER BY season DESC LIMIT 25"), sql);
});

test("draft board fallback pins the quoted order column", () => {
    const sql = fallbackSql(draftSpec, { player_name: "Prospect" });
    assert.ok(sql.endsWith(`ORDER BY "ORDER" DESC LIMIT 25`), sql);
});

import test from "node:test";
import assert from "node:assert/strict";
import { auditAnswerNumbers, auditSeasonAlignment } from "../dist/verify-answer.js";

function record(seasonValues, { tool = "sql_exec", isError = false } = {}) {
    const rows = seasonValues.map(season => ({ PLAYER: "X", _season: season, PTS: 30 }));
    return {
        ref: "r1", callId: "c1", tool,
        args: {},
        response: { content: [], structuredContent: { result: { columns: ["PLAYER", "_season", "PTS"], rows: rows.map(row => [row.PLAYER, row._season, row.PTS]), entities: rows } }, isError }
    };
}

function dictRecord(seasonValues, key = "_season") {
    const rows = seasonValues.map(season => ({ PLAYER: "X", [key]: season, PTS: 30 }));
    return {
        ref: "r1", callId: "c1", tool: "sql_exec",
        args: {},
        response: { content: [], structuredContent: { result: { rows } }, isError: false }
    };
}

test("fires when this-season asks are answered entirely from wrong-season rows", () => {
    const flags = auditSeasonAlignment("Who leads the league in scoring this season?", [dictRecord(["2025-26", "2025-26", "2024-25"])]);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /WRONG season/);
});

test("silent when current-season rows are present in the evidence", () => {
    const flags = auditSeasonAlignment("Who leads the league in scoring this season?", [dictRecord(["2026-27", "2025-26"])]);
    assert.equal(flags.length, 0);
});

test("silent when the ask has no current-season reference", () => {
    const flags = auditSeasonAlignment("Who led the league in scoring in 2018-19?", [dictRecord(["2018-19"])]);
    assert.equal(flags.length, 0);
});

test("silent when evidence rows carry no season descriptors at all", () => {
    const flags = auditSeasonAlignment("Is this season's cap situation tight?", [{
        ref: "r1", callId: "c1", tool: "sql_exec", args: {},
        response: { content: [], structuredContent: { result: { rows: [{ TEAM: "BOS", ROOM: 4000000 }] } }, isError: false }
    }]);
    assert.equal(flags.length, 0);
});

test("catches the explicit 2026-27 phrasing too", () => {
    const flags = auditSeasonAlignment("Top scorers in 2026-27?", [dictRecord(["2025-26"])]);
    assert.equal(flags.length, 1);
});

test("integer SEASON_YEAR columns normalize to season strings", () => {
    const flags = auditSeasonAlignment("Who leads scoring this season?", [dictRecord([2025], "SEASON_YEAR")]);
    assert.equal(flags.length, 1);
    const ok = auditSeasonAlignment("Who leads scoring this season?", [dictRecord([2026], "SEASON_YEAR")]);
    assert.equal(ok.length, 0);
});

test("draft class-year strings are not treated as seasons", () => {
    const flags = auditSeasonAlignment("How deep is this season's draft class?", [dictRecord(["2027"])]);
    assert.equal(flags.length, 0);
});

test("auditAnswerNumbers populates season_misalignments in the audit bundle", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Shai leads.", anchors: [] }], artifacts: [] },
        [dictRecord(["2025-26", "2024-25"])],
        "Who leads the league in scoring this season?"
    );
    assert.equal(audit.season_misalignments.length, 1);
});

test("positional-only rows carry no season evidence and never fire", () => {
    const positional = {
        ref: "r1", callId: "c1", tool: "sql_exec", args: {},
        response: { content: [], structuredContent: { result: { columns: ["PLAYER", "_season"], rows: [["X", "2025-26"]] } }, isError: false }
    };
    const flags = auditSeasonAlignment("Who leads scoring this season?", [positional]);
    assert.equal(flags.length, 0, "column-name positional extraction is a v2 refinement — unknown never rejects");
});

test("fires on seasonless current-stats asks answered from adjacent-prior rows", () => {
    const flags = auditSeasonAlignment("Who leads the league in scoring?", [dictRecord(["2025-26"])]);
    assert.equal(flags.length, 1);
});

test("silent on seasonless asks backed by deeply historical rows — ambiguous scope never rejects", () => {
    const flags = auditSeasonAlignment("How does Wembanyama compare to rookie LeBron?", [dictRecord(["2003-04"])]);
    assert.equal(flags.length, 0);
});

test("silent when the question explicitly references last season", () => {
    const flags = auditSeasonAlignment("Who won MVP last season?", [dictRecord(["2025-26"])]);
    assert.equal(flags.length, 0);
});

test("query-filter contradiction fires even when rows carry no season columns", () => {
    const rowless = {
        ref: "r1", callId: "c1", tool: "sql_exec", args: {},
        response: { content: [], structuredContent: { result: { rows: [{ TEAM: "MIA", COMMITTED: 103247282 }] } }, isError: false }
    };
    const flags = auditSeasonAlignment("What is Miami's payroll this season?", [rowless], "select TEAM, sum(SALARY) as COMMITTED from silver_cap_room where cap_season = '2027-28' group by TEAM");
    assert.equal(flags.length, 1);
    assert.match(flags[0], /non-current season/);
});

test("a current-season query filter anywhere clears the flag", () => {
    const rowless = {
        ref: "r1", callId: "c1", tool: "sql_exec", args: {},
        response: { content: [], structuredContent: { result: { rows: [{ TEAM: "MIA", COMMITTED: 103247282 }] } }, isError: false }
    };
    const flags = auditSeasonAlignment("What is Miami's payroll this season?", [rowless], "select * from silver_player_season where _season = '2026-27' limit 5");
    assert.equal(flags.length, 0);
});

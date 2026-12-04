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

function certifiedUniformRecord(seasonLabel, rows = [{ PLAYER: "X", PPG: 33.5 }]) {
    return {
        ref: `uniform-${seasonLabel}`, callId: "c1", tool: "sql_exec",
        args: {},
        response: { content: [], structuredContent: {
            rows,
            meta: {
                tables: ["silver_hist_player_seasons"],
                scope: {
                    status: "ok",
                    basis: "executed_sql_syntax",
                    uniform_season: {
                        season_label: seasonLabel,
                        basis: "enforced_sql_filter",
                        table: "silver_hist_player_seasons",
                        column: "season",
                        encoding: "end_year_numeric",
                        operator: "eq"
                    }
                }
            }
        }, isError: false }
    };
}

function histSeasonRecord(endYear, { ppg = 33.5, extra = {} } = {}) {
    const row = { PLAYER: "X", season: endYear, PPG: ppg, ...extra };
    return {
        ref: `hist-${endYear}`, callId: "c1", tool: "sql_exec",
        args: {},
        response: { content: [], structuredContent: {
            rows: [row],
            season_semantics: {
                tables: ["silver_hist_player_seasons"],
                query_attribution: { mode: "supported", lineage_proven: true },
                season_columns: [{
                    table: "silver_hist_player_seasons",
                    column: "season",
                    attribution_supported: true,
                    encoding: "end_year_numeric"
                }],
                resolved_labels: [{
                    table: "silver_hist_player_seasons",
                    column: "season",
                    encoding: "end_year_numeric",
                    observed: endYear,
                    season_label: `${endYear - 1}-${String(endYear % 100).padStart(2, "0")}`
                }],
                ambiguities: [],
                contradictions: []
            }
        }, isError: false }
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

test("integer SEASON_YEAR columns without source-backed encoding stay unknown", () => {
    assert.equal(auditSeasonAlignment("Who leads scoring this season?", [dictRecord([2025], "SEASON_YEAR")]).length, 0);
    assert.equal(auditSeasonAlignment("Who leads scoring this season?", [dictRecord([2026], "SEASON_YEAR")]).length, 0);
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

test("cap-room text filters stay unknown ahead of the cap-semantics lane", () => {
    const rowless = {
        ref: "r1", callId: "c1", tool: "sql_exec", args: {},
        response: { content: [], structuredContent: { result: { rows: [{ TEAM: "MIA", COMMITTED: 103247282, cap_season: "2027-28" }] } }, isError: false }
    };
    const flags = auditSeasonAlignment("What is Miami's payroll this season?", [rowless], "select TEAM, sum(SALARY) as COMMITTED from silver_cap_room where cap_season = '2027-28' group by TEAM");
    assert.equal(flags.length, 0);
});

function ppgRecord(season, pts) {
    return {
        ref: "r1", callId: "c1", tool: "sql_exec", args: {},
        response: { content: [], structuredContent: { result: { rows: [{ PLAYER: "X", _season: season, PPG: pts }] } }, isError: false }
    };
}

test("claim-level: figure matching only wrong-season rows fires even when other current rows exist in the run", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "X leads the league at 33.5 points per game.", anchors: [] }], artifacts: [] },
        [ppgRecord("2025-26", 33.5), ppgRecord("2026-27", 35.8)],
        "Who leads the league in scoring?"
    );
    assert.equal(audit.season_misalignments.length >= 1, true, "masking hole closed");
    assert.match(audit.season_misalignments.join(" "), /33\.5/);
});

test("claim-level: figure matching a current-season row stays silent", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "X leads the league at 35.8 points per game.", anchors: [] }], artifacts: [] },
        [ppgRecord("2026-27", 35.8)],
        "Who leads the league in scoring?"
    );
    assert.equal(audit.season_misalignments.length, 0);
});

test("claim-level: figure in a seasonless row never fires — unknown never rejects", () => {
    const rowless = {
        ref: "r1", callId: "c1", tool: "sql_exec", args: {},
        response: { content: [], structuredContent: { result: { rows: [{ PLAYER: "X", PPG: 33.5 }] } }, isError: false }
    };
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "X leads at 33.5 per game.", anchors: [] }], artifacts: [] },
        [rowless],
        "Who leads the league in scoring?"
    );
    assert.equal(audit.season_misalignments.length, 0);
});

test("claim-level: historically framed comparison figures are not flagged", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "X averages 35.8, up from 33.5 last season.", anchors: [] }], artifacts: [] },
        [ppgRecord("2025-26", 33.5), ppgRecord("2026-27", 35.8)],
        "Who leads the league in scoring this season?"
    );
    assert.equal(audit.season_misalignments.filter(flag => flag.includes("33.5")).length, 0, "last-season-framed figure is honest historical context");
});

test("claim-level: deep-history matches on seasonless asks stay silent", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Kareem averaged 31.7 points.", anchors: [] }], artifacts: [] },
        [ppgRecord("1971-72", 31.7)],
        "How does Wembanyama compare to rookie Kareem?"
    );
    assert.equal(audit.season_misalignments.length, 0);
});

test("claim-level: certified noncurrent uniform season rejects seasonless rows", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "X leads at 33.5 points per game.", anchors: [] }], artifacts: [] },
        [certifiedUniformRecord("2025-26")],
        "Who leads the league in scoring?"
    );
    assert.equal(audit.season_misalignments.length >= 1, true);
    assert.match(audit.season_misalignments.join(" "), /33\.5/);
});

test("claim-level: certified current uniform season stays silent", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "X leads at 33.5 points per game.", anchors: [] }], artifacts: [] },
        [certifiedUniformRecord("2026-27")],
        "Who leads the league in scoring?"
    );
    assert.equal(audit.season_misalignments.length, 0);
});

test("claim-level: current evidence elsewhere does not mask a certified wrong-season match", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "X leads at 33.5 points per game.", anchors: [] }], artifacts: [] },
        [certifiedUniformRecord("2025-26"), ppgRecord("2026-27", 35.8)],
        "Who leads the league in scoring?"
    );
    assert.equal(audit.season_misalignments.length >= 1, true);
    assert.match(audit.season_misalignments.join(" "), /33\.5/);
});

test("run-level: projected end-year 2026 decodes to 2025-26 and rejects", () => {
    const flags = auditSeasonAlignment("Who leads scoring this season?", [histSeasonRecord(2026)]);
    assert.equal(flags.length, 1);
});

test("run-level: projected end-year 2027 decodes to current 2026-27", () => {
    const flags = auditSeasonAlignment("Who leads scoring this season?", [histSeasonRecord(2027)]);
    assert.equal(flags.length, 0);
});

test("conflicting direct season labels are ambiguous rather than current evidence", () => {
    const conflicted = histSeasonRecord(2026, { extra: { _season: "2026-27" } });
    const flags = auditSeasonAlignment("Who leads scoring this season?", [conflicted, ppgRecord("2025-26", 31.2)]);
    assert.equal(flags.length, 1);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { createCompileNotebookTool } from "../dist/compile-notebook-tool.js";

function makeStore() {
    const created = [];
    return {
        created,
        create(input) {
            created.push(input);
            return { object_id: "obj-nb-1", owner_token: "tok-1" };
        }
    };
}

function sqlRecord(sql, result) {
    return {
        ref: "r1", callId: "c1", tool: "sql_exec",
        args: { sql },
        response: { content: [], structuredContent: result, isError: false }
    };
}

const evidenceSql = "SELECT PLAYER, PTS FROM silver_player_season WHERE SEASON = '2026-27'";
const evidenceResult = { columns: ["PLAYER", "PTS"], rows: [["Shai Gilgeous-Alexander", 31.4]] };

function makeTool(store, sources, onCompiled) {
    return createCompileNotebookTool(
        () => ({ owner: "user-1", thread: "thread-1" }),
        store,
        () => sources,
        "who leads scoring?",
        onCompiled
    );
}

async function runTool(tool, args) {
    const out = await tool.execute("call-1", args);
    return out.content[0].text;
}

test("compile_notebook compiles markdown+sql cells into a notebook object", async () => {
    const store = makeStore();
    const tool = makeTool(store, [sqlRecord(evidenceSql, evidenceResult)]);
    const text = await runTool(tool, {
        title: "Scoring race",
        cells: [
            { kind: "markdown", source: "Shai Gilgeous-Alexander leads at 31.4 points per game." },
            { kind: "sql", source: evidenceSql }
        ]
    });
    assert.match(text, /Notebook draft compiled/);
    assert.equal(store.created.length, 1);
    assert.equal(store.created[0].kind, "notebook");
    assert.equal(store.created[0].title, "Scoring race");
    assert.equal(store.created[0].payload.cells.length, 2);
    assert.equal(store.created[0].payload.cells[0].kind, "markdown");
    assert.ok(store.created[0].payload.cells[0].id.length > 0);
});

test("compile_notebook rejects when no markdown cells carry the narrative", async () => {
    const store = makeStore();
    const tool = makeTool(store, [sqlRecord(evidenceSql, evidenceResult)]);
    const text = await runTool(tool, {
        title: "t",
        cells: [{ kind: "sql", source: evidenceSql }]
    });
    assert.match(text, /no markdown cells/);
    assert.equal(store.created.length, 0);
});

test("compile_notebook rejects ungrounded figures in markdown cells", async () => {
    const store = makeStore();
    const tool = makeTool(store, [sqlRecord(evidenceSql, evidenceResult)]);
    const text = await runTool(tool, {
        title: "t",
        cells: [
            { kind: "markdown", source: "Wemby leads at 47.3 points per game, a figure no tool produced." },
            { kind: "sql", source: evidenceSql }
        ]
    });
    assert.match(text, /trace to no tool output/);
    assert.equal(store.created.length, 0);
});

test("compile_notebook rejects when every sql cell is fresh unverified SQL", async () => {
    const store = makeStore();
    const tool = makeTool(store, [sqlRecord(evidenceSql, evidenceResult)]);
    const text = await runTool(tool, {
        title: "t",
        cells: [
            { kind: "markdown", source: "Shai Gilgeous-Alexander leads at 31.4." },
            { kind: "sql", source: "SELECT * FROM silver_somewhere_never_run" }
        ]
    });
    assert.match(text, /none of the sql cells reuse/);
    assert.equal(store.created.length, 0);
});

test("compile_notebook matches verified sql modulo whitespace and casing", async () => {
    const store = makeStore();
    const tool = makeTool(store, [sqlRecord(evidenceSql, evidenceResult)]);
    const sloppy = evidenceSql.replace(/ /g, "  ").replace("SELECT", "select");
    const text = await runTool(tool, {
        title: "t",
        cells: [
            { kind: "markdown", source: "Shai Gilgeous-Alexander leads at 31.4." },
            { kind: "sql", source: sloppy }
        ]
    });
    assert.match(text, /Notebook draft compiled/);
});

test("compile_notebook is unavailable without a thread identity", async () => {
    const store = makeStore();
    const tool = createCompileNotebookTool(() => undefined, store, () => [], "q");
    const text = await runTool(tool, { title: "t", cells: [{ kind: "markdown", source: "x" }] });
    assert.match(text, /unavailable/);
});

const currentSeasonQuestion = "compile a notebook analyzing the top 10 scorers this season";
const staleMaxSeasonSql = "select player_name, team_abbreviation, gp, pts from silver_hist_player_seasons where season = (select max(season) from silver_hist_player_seasons) order by pts desc limit 10";
const staleUnfilteredSql = "SELECT PLAYER, TEAM, GP, PPG FROM silver_player_season ORDER BY PPG DESC LIMIT 10";
const currentPinnedSql = "SELECT PLAYER, TEAM, GP, PPG FROM silver_player_season WHERE _season = '2026-27' ORDER BY PPG DESC LIMIT 10";

test("compile_notebook rejects sql cells resolving the season through max(season) on hist tables for a this-season ask", async () => {
    const store = makeStore();
    const tool = createCompileNotebookTool(
        () => ({ owner: "user-1", thread: "thread-1" }),
        store,
        () => [sqlRecord(staleMaxSeasonSql, { columns: ["player_name"], rows: [["Luka"]] })],
        currentSeasonQuestion
    );
    const text = await runTool(tool, {
        title: "t",
        cells: [
            { kind: "markdown", source: "Luka leads the scoring race." },
            { kind: "sql", source: staleMaxSeasonSql }
        ]
    });
    assert.match(text, /Compile rejected/);
    assert.match(text, /max\(season\)/);
    assert.equal(store.created.length, 0);
});

test("compile_notebook rejects unfiltered season-multiplexed snapshot queries for a this-season ask", async () => {
    const store = makeStore();
    const tool = createCompileNotebookTool(
        () => ({ owner: "user-1", thread: "thread-1" }),
        store,
        () => [sqlRecord(staleUnfilteredSql, { columns: ["PLAYER"], rows: [["Luka"]] })],
        currentSeasonQuestion
    );
    const text = await runTool(tool, {
        title: "t",
        cells: [
            { kind: "markdown", source: "Luka leads the scoring race." },
            { kind: "sql", source: staleUnfilteredSql }
        ]
    });
    assert.match(text, /Compile rejected/);
    assert.match(text, /no season filter/);
    assert.equal(store.created.length, 0);
});

test("compile_notebook accepts season-pinned current-season sql cells for a this-season ask", async () => {
    const store = makeStore();
    const tool = createCompileNotebookTool(
        () => ({ owner: "user-1", thread: "thread-1" }),
        store,
        () => [sqlRecord(currentPinnedSql, { columns: ["PLAYER", "PPG"], rows: [["Shai Gilgeous-Alexander", 31.4]] })],
        currentSeasonQuestion
    );
    const text = await runTool(tool, {
        title: "t",
        cells: [
            { kind: "markdown", source: "Shai Gilgeous-Alexander leads at 31.4 points per game." },
            { kind: "sql", source: currentPinnedSql }
        ]
    });
    assert.match(text, /Notebook draft compiled/);
    assert.equal(store.created.length, 1);
});

test("compile_notebook does not season-audit sql cells when the ask is not current-season scoped", async () => {
    const store = makeStore();
    const tool = createCompileNotebookTool(
        () => ({ owner: "user-1", thread: "thread-1" }),
        store,
        () => [sqlRecord(staleMaxSeasonSql, { columns: ["player_name"], rows: [["Luka"]] })],
        "compile a notebook analyzing the top 10 scorers in the 2018-19 season"
    );
    const text = await runTool(tool, {
        title: "t",
        cells: [
            { kind: "markdown", source: "Luka leads the scoring race." },
            { kind: "sql", source: staleMaxSeasonSql }
        ]
    });
    assert.match(text, /Notebook draft compiled/);
    assert.equal(store.created.length, 1);
});

test("compile_notebook accepts season-aware cross-season sweeps for a this-season ask", async () => {
    const store = makeStore();
    const sweepSql = "select _season, player_name, pts from silver_hist_player_seasons group by _season, player_name, pts order by pts desc limit 40";
    const tool = createCompileNotebookTool(
        () => ({ owner: "user-1", thread: "thread-1" }),
        store,
        () => [sqlRecord(sweepSql, { columns: ["_season", "player_name", "pts"], rows: [["2026-27", "Luka", 35.8]] })],
        currentSeasonQuestion
    );
    const text = await runTool(tool, {
        title: "t",
        cells: [
            { kind: "markdown", source: "Luka scores 35.8 per game this season against history." },
            { kind: "sql", source: sweepSql }
        ]
    });
    assert.match(text, /Notebook draft compiled/);
    assert.equal(store.created.length, 1);
});

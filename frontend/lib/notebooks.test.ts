import test from "node:test";
import assert from "node:assert/strict";
import { addCell, askCellContext, cellArtifact, markdownCellDisplay, moveCell, newNotebook, notebookArtifact, notebookContext, fitNotebookPayload, notebookFromPayload, notebookMarkdown, notebookPayload, removeCell, splitNote, MAX_CELLS, sqlCellChart, updateCell, validNotebook, validNotebookDraft, type Notebook, type NotebookCell } from "./notebooks";
import type { TableArtifactPayload, MemoArtifactPayload } from "./stream/types";
import { queryCell } from "./notebook-query";

const sqlCell: NotebookCell = { id: "cell-1", kind: "sql", source: "SELECT PLAYER, PTS FROM t", result: { columns: ["PLAYER", "PTS"], rows: [["Shai", 31.4], ["Jokic", 29.0]], ms: 42, capped: false, total_rows: 2, offset: 0, limit: 25 }, ran_at: "2026-11-19T01:00:00Z" };
const askCell: NotebookCell = { id: "cell-2", kind: "ask", source: "Who leads?", result: { answer: "Shai leads on 31.4." }, ran_at: "2026-11-19T01:05:00Z" };

function nb(): Notebook {
  return { ...newNotebook("FA study"), id: "obj-notebook", cells: [sqlCell, askCell, { id: "cell-3", kind: "sql", source: "SELECT 1" }] };
}

test("validNotebook accepts real notebooks and rejects malformed cells", () => {
  assert.equal(validNotebook(nb()), true);
  assert.equal(validNotebook({ ...nb(), cells: [{ id: "x", kind: "python", source: "" }] }), false);
  assert.equal(validNotebook({ ...nb(), cells: [{ id: "x", kind: "markdown", source: "**Note.** narrative" }] }), true);
  assert.equal(validNotebook({ ...nb(), cells: [{ id: "x", kind: "markdown", source: "s", result: { answer: "no results on notes" } }] }), false);
  assert.equal(validNotebook({ ...nb(), cells: [{ id: "x", kind: "sql", source: "s", result: { answer: "wrong kind" } }] }), false);
  assert.equal(validNotebook({ ...nb(), cells: [{ id: "x", kind: "ask", source: "s", result: { columns: ["A"] } }] }), false);
  assert.equal(validNotebook({ ...nb(), title: "x".repeat(161) }), false);
});

test("oversized input is recoverable only as a draft and can never be silently shortened", () => {
  const input = { ...nb(), cells: [{ ...sqlCell, source: "x".repeat(8001) }] };
  assert.equal(validNotebookDraft(input), true);
  assert.equal(validNotebook(input), false);
  assert.throws(() => notebookPayload(input), /8,000 characters/);
  assert.equal(validNotebookDraft({ ...input, cells: [sqlCell, sqlCell] }), false);
});

test("query refresh accepts 60 columns with names up to 120 characters", async t => {
  const columns = Array.from({ length: 60 }, (_, index) => index ? "col" + index : "🏀".repeat(120));
  const row = Object.fromEntries(columns.map((column, index) => [column, index]));
  t.mock.method(globalThis, "fetch", async () => Response.json({ rows: { columns, rows: [row] } }));
  const patch = await queryCell(sqlCell, 0, new AbortController().signal);
  assert.deepEqual(patch.result?.columns, columns);
  assert.deepEqual(patch.result?.rows, [Object.values(row)]);
  assert.equal(validNotebook(updateCell(nb(), sqlCell.id, patch)), true);
});

for (const { label, columns, message } of [
  { label: "61 columns", columns: Array.from({ length: 61 }, (_, i) => "col" + i), message: /60 columns/ },
  { label: "a 121-character alias", columns: ["x".repeat(121)], message: /120 characters/ },
]) {
  test(`a refresh with ${label} keeps the previous result and timestamp`, async t => {
    t.mock.method(globalThis, "fetch", async () => Response.json({ rows: { columns, rows: [] } }));
    const patch = await queryCell(sqlCell, 0, new AbortController().signal);
    const saved = updateCell(nb(), sqlCell.id, patch);
    const cell = saved.cells[0];
    assert.equal(cell.error_kind, "validation");
    assert.match(cell.error ?? "", message);
    assert.deepEqual(cell.result, sqlCell.result);
    assert.equal(cell.ran_at, sqlCell.ran_at);
    assert.equal(validNotebook(saved), true);
  });
}

test("cell helpers add, patch, remove and reorder immutably", () => {
  const base = newNotebook();
  const { notebook: withCell, cell } = addCell(base, "sql");
  assert.equal(withCell.cells.length, 1);
  assert.equal(base.cells.length, 0);
  const patched = updateCell(withCell, cell.id, { source: "SELECT 1", ran_at: "2026-11-19T00:00:00Z" });
  assert.equal(patched.cells[0].source, "SELECT 1");
  assert.equal(withCell.cells[0].source, "");
  const { notebook: second } = addCell(patched, "ask");
  const moved = moveCell(second, 1, 0);
  assert.equal(moved.cells[0].kind, "ask");
  assert.equal(removeCell(moved, cell.id).cells.length, 1);
});

test("object payload round trips notebook cells and keeps only stored page rows", () => {
  const source = nb();
  source.cells[0] = { ...source.cells[0], result: { ...source.cells[0].result, rows: Array.from({ length: 30 }, (_, i) => [`Player ${i}`, i]) } };
  const payload = notebookPayload(source);
  assert.equal(payload.cells[0].result?.rows?.length, 25);
  const hydrated = notebookFromPayload({ object_id: source.id, title: source.title, created_at: source.created_at, updated_at: source.updated_at, payload });
  assert.equal(hydrated?.cells.length, 3);
  assert.equal(hydrated?.cells[0].result?.total_rows, 2);
  assert.equal(notebookFromPayload({ object_id: source.id, title: source.title, created_at: source.created_at, updated_at: source.updated_at, payload: { cells: [{ id: "bad" }] } }), null);
});


test("fitNotebookPayload reduces result rows before exceeding the storage budget", () => {
  const source = nb();
  source.cells[0] = { ...source.cells[0], result: { columns: ["PLAYER", "PTS"], rows: Array.from({ length: 25 }, (_, i) => ["x".repeat(1000), i]), capped: false, total_rows: 25 } };
  const fitted = fitNotebookPayload(source, 12000);
  assert.ok((fitted.cells[0].result?.rows?.length ?? 0) < 25);
  assert.equal(fitted.cells[0].result?.capped, true);
  assert.equal(fitted.cells[0].result?.total_rows, 25);
});

test("context serializes prior cells only, ask prompt embeds it", () => {
  const context = notebookContext(nb(), "cell-3");
  assert.match(context, /SELECT PLAYER, PTS FROM t/);
  assert.match(context, /Shai \| 31\.4/);
  assert.match(context, /Question: Who leads\?/);
  assert.match(context, /Shai leads on 31\.4/);
  assert.doesNotMatch(context, /SELECT 1/);
  const prompt = askCellContext(nb(), { ...askCell, id: "cell-3", source: "why?" });
  assert.match(prompt.entities.earlier_cells, /SELECT PLAYER, PTS FROM t/);
  assert.equal(prompt.kind, "notebook_cell");
  assert.equal(prompt.entities.notebook_id, nb().id);
  assert.ok(!prompt.entities.earlier_cells.includes("why?"));
});

test("a failed refresh keeps the previous result for review without feeding it back as fresh evidence", () => {
  const book = nb();
  book.cells = [sqlCell, askCell].map(cell => ({ ...cell, error: "Source unavailable" }));
  const context = notebookContext(book, "next");
  assert.match(context, /Last run failed: Source unavailable/);
  assert.doesNotMatch(context, /31\.4/);
  assert.equal(cellArtifact(book, book.cells[0], 0), null);
  assert.match(notebookMarkdown(book), /Last run failed\. Showing the previous result\./);
});

test("long earlier notes fit the context envelope without losing the notebook reference", () => {
  const book = nb();
  book.cells = [{ kind: "markdown", id: "x", source: '"'.repeat(8000) }, askCell];
  const context = askCellContext(book, askCell);
  assert.ok(context.entities.truncated);
  assert.equal(context.entities.notebook_id, book.id);
  assert.ok(JSON.stringify(context).length < 8100);
});

test("sqlCellChart picks numeric columns with a label column", () => {
  const chart = sqlCellChart(sqlCell.result!);
  assert.equal(chart!.series.length, 1);
  assert.equal(chart!.series[0].name, "PTS");
  assert.deepEqual(chart!.xLabels, ["Shai", "Jokic"]);
  assert.equal(sqlCellChart({ columns: ["A"], rows: [["x"]] }), null);
});

test("sqlCellChart excludes id columns from the numeric series", () => {
  const withIds = {
    columns: ["PLAYER_ID", "PLAYER", "PPG", "TEAM_ID"],
    rows: [[1628983, "Shai", 31.4, 1610612760], [203999, "Jokic", 29.0, 1610612743]],
    ms: 10, capped: false, total_rows: 2, offset: 0, limit: 25,
  };
  const chart = sqlCellChart(withIds)!;
  assert.equal(chart.series.length, 1);
  assert.equal(chart.series[0].name, "PPG");
  assert.deepEqual(chart.xLabels, ["Shai", "Jokic"]);
});

test("sqlCellChart drops magnitude-incompatible numeric columns", () => {
  const mixed = {
    columns: ["PLAYER", "PPG", "USG", "GP"],
    rows: [["Shai", 31.4, 0.32, 21], ["Jokic", 29.0, 0.28, 20]],
    ms: 10, capped: false, total_rows: 2, offset: 0, limit: 25,
  };
  assert.equal(sqlCellChart({ columns: ["USD millions"], rows: [[190.9]] }), null);
  const chart = sqlCellChart(mixed)!;
  assert.deepEqual(chart.series.map(series => series.name), ["PPG", "GP"]);
  const farApart = {
    columns: ["PLAYER", "PPG", "USG"],
    rows: [["Shai", 31.4, 0.32], ["Jokic", 29.0, 0.28]],
    ms: 10, capped: false, total_rows: 2, offset: 0, limit: 25,
  };
  assert.deepEqual(sqlCellChart(farApart)!.series.map(series => series.name), ["PPG"]);
});

test("cellArtifact maps cells to pinnable artifacts with provenance", () => {
  const notebook = nb();
  const table = cellArtifact(notebook, sqlCell, 0) as TableArtifactPayload;
  assert.equal(table.kind, "table");
  assert.equal(table.title, "FA study · Cell 1 · SQL");
  assert.equal(table.provenance?.sql, sqlCell.source);
  assert.equal(table.provenance?.as_of, sqlCell.ran_at);
  const memo = cellArtifact(notebook, askCell, 1) as MemoArtifactPayload;
  assert.equal(memo.kind, "memo");
  assert.equal(memo.provenance?.origin, "undeclared");
  assert.equal(memo.source, "Dime answer");
  assert.match(memo.text, /Q: Who leads\?/);
  assert.equal(cellArtifact(notebook, notebook.cells[2], 2), null);
  assert.equal(notebookArtifact(notebook).kind, "memo");
});

test("markdown export carries sources, results and provenance per cell", () => {
  const md = notebookMarkdown(nb());
  assert.match(md, /# FA study/);
  assert.match(md, /```sql\nSELECT PLAYER, PTS FROM t\n```/);
  assert.match(md, /\| Shai \| 31\.4 \|/);
  assert.match(md, /Source not recorded · ran/);
  assert.match(md, /\*\*Question:\*\* Who leads\?/);
  assert.match(md, /Source: Dime answer · ran/);
  assert.doesNotMatch(notebookMarkdown({ ...nb(), cells: [{ ...askCell, result: undefined, ran_at: undefined }] }), /Dime answer/);
  assert.match(md, /Not run/);
});

test("markdownCellDisplay elides a leading H1 matching the notebook title, render-only", () => {
  assert.equal(markdownCellDisplay("# FA study\n\nBody copy", "FA study"), "Body copy");
  assert.equal(markdownCellDisplay("# fa study\nBody", "FA Study"), "Body");
  assert.equal(markdownCellDisplay("# Other title\nBody", "FA study"), "# Other title\nBody");
  assert.equal(markdownCellDisplay("Body first\n# FA study", "FA study"), "Body first\n# FA study");
  assert.equal(markdownCellDisplay("# FA study", "FA study"), "");
  assert.equal(markdownCellDisplay("## Not h1\nBody", "Not h1"), "## Not h1\nBody");
  assert.equal(markdownCellDisplay("# FA study\nBody", ""), "# FA study\nBody");
});
test("long notes split without breaking a Unicode pair, changing a query or crossing the notebook cell limit", () => {
  const source = "a".repeat(7999) + "📎" + "b".repeat(8001);
  const book = addCell(nb(), "markdown", source).notebook;
  const parts = splitNote(book, 3)!;
  assert.equal(parts.join(""), source);
  assert.ok(parts[1].startsWith("📎"));
  assert.ok(parts.every(part => part.length <= 8000));
  assert.equal(splitNote({ ...book, cells: Array.from({ length: MAX_CELLS }, () => book.cells[3]) }, 0), null);
  assert.equal(splitNote({ ...book, cells: [{ ...sqlCell, source }] }, 0), null);
});

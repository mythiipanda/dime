import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VersionSnapshot } from "../components/notebooks/VersionChanges";
import assert from "node:assert/strict";
import { buildBoardReport, captureBoardPin } from "./board-report";
import { newBoard, pinArtifact } from "./boards";
import { notebookDocument, pinDefaults } from "./dashboard";
import { filmClip, scoutingCells } from "../components/sources/film";
import { exportDocumentHtml, exportDocumentMarkdown } from "./export-document";
import { evidenceCells } from "./notebook-evidence";
import { buildReportExport } from "./report-export";
import { cellArtifact, cellSources, newNotebook, notebookArtifact, notebookContext, notebookMarkdown, validNotebook, type NotebookCell } from "./notebooks";

const id = "a".repeat(32);
const table = `src_${id}_v1`;
const ran = "2026-11-19T01:00:00Z";
const file = { id, table, title: "Wing grades", revision: 1, project_id: "b".repeat(32), row_count: 2, updated_at: ran };
const cell: NotebookCell = {
  id: "first", kind: "sql", source: `SELECT Player FROM ${table}`, ran_at: ran,
  result: { tables: [table], sources: [file], columns: ["Player"], rows: [["Jade"]] },
  dashboard: { title: "Rotation", display: "table" },
};
const book = { ...newNotebook("Wings"), id: "wings", cells: [cell] };

test("a local revision survives notebook, dashboard, board and frozen report exports", () => {
  const artifact = cellArtifact(book, cell, 0);
  assert.ok(artifact?.kind === "table");
  assert.equal(artifact.footnote, "Wing grades · v1");
  assert.equal(artifact.provenance?.origin, "undeclared");
  assert.equal(artifact.provenance?.dataset, artifact.footnote);
  assert.equal(artifact.provenance?.sql, cell.source);
  assert.ok(renderToStaticMarkup(createElement(VersionSnapshot, { book })).includes(table));
  assert.match(notebookMarkdown(book), /import_1_wing_grades_v1/);
  assert.equal(notebookArtifact(book).source, artifact.source);
  const board = pinArtifact(newBoard(), artifact);
  const section = captureBoardPin(board.pins![0]);
  assert.ok(section?.captured);
  const report = buildReportExport({
    kind: "report", title: "Rotation", schema_version: 1, updated_at: ran, archived: false,
    payload: { season: board.season, sections: [section] },
  });
  for (const doc of [notebookDocument(book, false), notebookDocument(book, true), buildBoardReport(board, []), report]) {
    for (const text of [exportDocumentHtml(doc), exportDocumentMarkdown(doc)]) {
      assert.match(text, /Wing grades · v1/);
      assert.match(text, /Jade/);
      assert.match(text, /Local table names are anonymized/);
      assert.match(text, /import_1(_wing_grades)?_v1/);
      assert.ok(!text.includes(id));
      assert.doesNotMatch(text, /warehouse|sql_rerun/);
    }
  }
});

test("SQL attribution uses validated tables, including joins, without inferring unknown older results from SQL", () => {
  const mixed = { ...cell, source: cell.source + " JOIN silver_standings USING (Team)",
    result: { ...cell.result, tables: [table, "silver_standings"] } };
  assert.deepEqual(cellSources(mixed), ["Wing grades · v1", "Dime warehouse · silver_standings"]);
  assert.equal(cellArtifact(book, mixed, 0)?.provenance?.origin, "partly-undeclared");
  const combined = { ...book, cells: [cell, { ...mixed, id: "join" }] };
  assert.equal(notebookArtifact(combined).source, "Wing grades · v1 · Dime warehouse · silver_standings");
  assert.match(notebookContext(combined, "later"), /Query tables: silver_standings/);
  assert.match(notebookMarkdown(combined), /Wing grades · v1 · Dime warehouse · silver_standings/);
  const old = { ...cell, source: "SELECT * FROM silver_standings", result: { columns: ["Player"], rows: [] } };
  assert.deepEqual(cellSources(old), ["Source not recorded"]);
  assert.deepEqual(cellSources({ ...old, result: { ...old.result, tables: [] } }), ["SQL without source tables"]);
  assert.deepEqual(cellSources({ ...old, result: { ...old.result, tables: [table] } }), ["Project source · version not recorded"]);
  const known = { ...old, result: { ...old.result, tables: ["silver_standings"] } };
  assert.equal(cellArtifact(book, known, 0)?.provenance?.origin, "warehouse");
  assert.equal(validNotebook(combined), true);
  for (const tables of [[table, table], [""], ["a; b"], ["a".repeat(121)]])
    assert.equal(validNotebook({ ...book, cells: [{ ...cell, result: { ...cell.result, tables } }] }), false);
});

test("Markdown keeps multiline scouting observations and video links on the same play", () => {
  const video = "https://example.com/film?t=428";
  const result = { ...cell.result, columns: ["Play ID", "Notes | Q2", "Video", "Points"], rows: [
    ["007", "Beat the tag.\n#7 recovered | corner", video, 0],
    ["033", "Switch\r\nRecover\rC:\\film", "https://example.com/film?t=3852", 2],
  ] };
  const plays = { ...book, cells: [{ ...cell, result }] };
  for (const text of [notebookMarkdown(plays), exportDocumentMarkdown(notebookDocument(plays, true))]) {
    assert.deepEqual(text.split("\n").filter(line => line.startsWith("|")), [
      "| Play ID | Notes \\| Q2 | Video | Points |",
      "| --- | --- | --- | --- |",
      "| 007 | Beat the tag.<br>#7 recovered \\| corner | " + video + " | 0 |",
      "| 033 | Switch<br>Recover<br>C:\\\\film | https://example.com/film?t=3852 | 2 |",
    ]);
  }
});

test("copied project links become version labels in exported notes in either parameter order", () => {
  const path = `/sources?project=${file.project_id}&source=${id}&sourceRevision=1`;
  const external = "https://example.org/sources?source=public";
  const notes = { ...book, cells: [{ id: "copy", kind: "markdown" as const,
    source: `[Plays](${path}) and [Goals](http://127.0.0.1:3000${path}) or [Public](${external})` }] };
  for (const text of [notebookMarkdown(notes), exportDocumentMarkdown(notebookDocument(notes, false))]) {
    assert.doesNotMatch(text, /sourceRevision=|127\.0\.0\.1/);
    assert.match(text, /Plays · version 1 and Goals · version 1/);
    assert.ok(text.includes(external));
  }
});

test("a captured film note keeps its revision and timestamp in a file without exposing an unusable local link", () => {
  const link = `/sources?source=${id}&sourceRevision=1&project=${file.project_id}`;
  const cells = evidenceCells({
    title: "Set the angle", body: "## Set the angle\n\nWatch the screen.",
    origin: `Local video · Wing.mov · 00:32 · [Film note · version 1](${link})`,
  }, true, new Date(ran));
  const film = { ...book, cells };
  const doc = notebookDocument(film, true);
  assert.equal(notebookArtifact(film).provenance?.origin, "undeclared");
  assert.ok(renderToStaticMarkup(createElement(VersionSnapshot, { book: film })).includes(link.replaceAll("&", "&amp;")));
  assert.equal(doc.blocks[0].heading, "Set the angle");
  assert.deepEqual(doc.blocks[0].lines, ["Watch the screen."]);
  for (const text of [notebookMarkdown(film), exportDocumentMarkdown(doc), exportDocumentHtml(doc)]) {
    assert.match(text, /Local video · Wing.mov · 00:32 · Film note · version 1 · Captured 2026-11-19 01:00 UTC/);
    assert.doesNotMatch(text, /sourceRevision=|warehouse/);
  }
  assert.ok(cells[0].source.includes(link));
  const remote = { ...cells[0], source: cells[0].source.replace("Local video · Wing.mov", "[Open video](<https://example.com/play?t=32&amp;angle=1>)") };
  const html = exportDocumentHtml(notebookDocument({ ...book, cells: [remote] }, false));
  assert.ok(html.includes("Video · https://example.com/play?t=32&amp;angle=1 · 00:32 · Film note · version 1"));
  assert.doesNotMatch(html, /sourceRevision=|\[Open video\]/);
});

test("film captures read as plain text in a workbook or printout and stay escaped in Markdown", () => {
  const title = "Weak side [Q3]";
  const video = "Reds_vs_Blues [2].webm";
  const notes = "12. Tags the roller & peels to #21.\n- Call *Blue* or C:\\logs.\n![play](https://example.org/clip)";
  const clip = filmClip({
    ...file, title, kind: "film", selection: "00:02", url: null, created_at: ran, columns: ["timecode", "notes"],
    rows: [{ timecode: "00:02", notes, file_name: video, file_size: 100, file_modified: 0 }],
  });
  const [capture] = scoutingCells([clip], new Date(ran));
  const pin = pinDefaults(capture, 0);
  assert.equal(pin.title, title);
  const workbook = { ...book, cells: [{ ...capture, dashboard: pin }] };
  for (const dashboard of [false, true]) {
    const doc = notebookDocument(workbook, dashboard);
    const [block] = doc.blocks;
    assert.equal(block.heading, title);
    assert.deepEqual(block.lines, [notes]);
    assert.ok(block.meta?.[0].includes(video));
    assert.ok(exportDocumentHtml(doc).includes("12. Tags the roller &amp; peels to #21."));
    const markdown = dashboard ? exportDocumentMarkdown(doc) : notebookMarkdown(workbook);
    for (const expected of ["Weak side \\[Q3\\]", "Reds\\_vs\\_Blues \\[2\\]", "12\\. Tags", "\\#21", "!\\[play\\]"]) {
      assert.ok(markdown.includes(expected), markdown);
    }
    assert.doesNotMatch(markdown, /sourceRevision=|!\[play\]/);
  }
  const saved = { ...capture, dashboard: { ...pin, title: "Weak side \\[Q3\\]" } };
  const old = notebookDocument({ ...book, cells: [saved] }, true).blocks[0];
  assert.equal(old.heading, title);
  assert.deepEqual(old.lines, [notes]);
  const regular = { ...capture, source: "## Custom\n\nC:\\_review\\[file\\]" };
  assert.deepEqual(notebookDocument({ ...book, cells: [regular] }, false).blocks[0].lines, ["C:\\_review\\[file\\]"]);
});

test("a failed refresh retains earlier evidence without exposing private table names in diagnostics", () => {
  const failed = { ...book, cells: [{ ...cell, error: `Table "${table}" unavailable` }] };
  for (const text of [notebookMarkdown(failed), exportDocumentHtml(notebookDocument(failed, true))]) {
    assert.match(text, /Showing the previous result/);
    assert.match(text, /Wing grades · v1/);
    assert.match(text, /Jade/);
    assert.match(text, /import_1_wing_grades_v1/);
    assert.ok(!text.includes(id));
  }
  const history = renderToStaticMarkup(createElement(VersionSnapshot, { book: failed }));
  assert.match(history, /Last run failed. Showing the previous result/);
  assert.ok(history.includes(table));
});

import test from "node:test";
import assert from "node:assert/strict";
import { affectedTiles, applyUpdates, linkedUpdates, previewUpdates } from "./dashboard-updates";
import type { SourceSnapshot } from "./integrations";
import { newNotebook, notebookFromPayload, notebookPayload, updateCell, type NotebookCell } from "./notebooks";
import { payrollCells } from "./payroll-notebook";

const source: SourceSnapshot = {
  id: "f".repeat(32), project_id: "a".repeat(32), kind: "csv", selection: "", url: null,
  title: "Options", revision: 1, row_count: 2, columns: ["Name", "Cap hit"],
  created_at: "2026-12-05T12:00:00.000Z", updated_at: "2026-12-06T13:00:00.000Z",
  rows: [{ Name: "Bennett", "Cap hit": 12450.5 }, { Name: "Adams", "Cap hit": 1250 }],
};
const options = {
  player: "Name", salary: "Cap hit", units: "dollars" as const, threshold: 15000, included: ["Bennett", "Adams"],
};
const table = `src_${source.id}`;
const latest = { ...source, revision: 2 };

function plan(): NotebookCell[] {
  return payrollCells(source, options).filter(cell => cell.kind === "sql").map(cell => ({
    ...cell, result: { columns: ["USD millions"], rows: [[0.0137005]], sources: [{ ...source, table: table + "_v1" }] },
  }));
}

test("a saved payroll retains its selection and limit, and a manual query edit leaves the plan", () => {
  const book = { ...newNotebook("Salary review"), cells: plan() };
  const saved = notebookFromPayload({ ...book, object_id: "saved", payload: notebookPayload(book) });
  assert.ok(saved);
  const cell = saved.cells[0];
  assert.ok(cell.analysis?.kind === "payroll");
  assert.deepEqual(cell.analysis.included, options.included);
  assert.equal(cell.analysis.threshold, 15000);
  assert.equal(updateCell(saved, cell.id, { source: "SELECT 1" }).cells[0].analysis, undefined);
  assert.equal(updateCell(saved, cell.id, { dashboard: undefined }).cells[0].analysis, cell.analysis);
});

test("updating one tile includes its other payroll calculations, including unpinned queries, but leaves other plans alone", () => {
  const group = plan();
  delete group[1].dashboard;
  const updates = affectedTiles([...group, ...plan()], [latest]);
  assert.equal(updates.length, 8);
  const selected = linkedUpdates([updates[2]], updates);
  assert.deepEqual(selected.map(item => item.cell), group);
  assert.deepEqual(linkedUpdates([updates[0], updates[1]], updates), selected);
});

test("invalid replacement rosters stop the whole plan before SQL runs", async t => {
  const cells = plan();
  const updates = affectedTiles(cells, [latest]);
  let rows = [...source.rows, source.rows[0]];
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push(body.action ?? "sql");
    return Response.json({ source: { ...latest, rows, row_count: rows.length } });
  });
  await assert.rejects(previewUpdates(updates, new AbortController().signal), /Bennett appears more than once/);
  rows = source.rows.slice(0, 1);
  await assert.rejects(previewUpdates(updates, new AbortController().signal), /Adams/);
  rows = [{ ...source.rows[1], "Cap hit": -5 }, source.rows[0]];
  await assert.rejects(previewUpdates(updates, new AbortController().signal), /salary for Adams/);
  assert.deepEqual(calls, ["get", "get", "get"]);
  assert.equal(cells[0].result?.sources?.[0].revision, 1);
});

test("a valid replacement is checked once and the new queries use the replacement’s exact schema", async t => {
  const cells = plan();
  const book = { ...newNotebook("Options"), cells };
  const updates = affectedTiles(cells, [latest]);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push(body.action ?? "sql");
    if (body.action === "get") return Response.json({ source: { ...latest, rows: [
      { Name: "Adams", "Cap hit": "$1,250.25" }, ...source.rows.slice(0, 1),
      { Name: "Grand Total", "Cap hit": 13700.75 },
    ], row_count: 3 } });
    return Response.json({ rows: { columns: ["USD millions"], rows: [{ "USD millions": 0.01370075 }],
      sources: [{ ...latest, table: table + "_v2" }] } });
  });
  const previews = await previewUpdates(updates, new AbortController().signal);
  assert.deepEqual(calls, ["get", "sql", "sql", "sql", "sql"]);
  const updated = applyUpdates(book, previews);
  assert.ok(updated.cells.every(cell => cell.source.includes("_v2") && cell.source.includes("REGEXP_REPLACE")));
  assert.equal(applyUpdates(book, previews.slice(1)), book);
  assert.deepEqual(updated.cells.map(cell => cell.id), cells.map(cell => cell.id));
  assert.equal(updated.cells[0].analysis?.group, cells[0].analysis?.group);
  assert.ok(cells.every(cell => cell.source.includes("_v1")));
});

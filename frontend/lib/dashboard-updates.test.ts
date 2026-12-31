import test from "node:test";
import assert from "node:assert/strict";
import { affectedTiles, applyUpdates, previewUpdates, sameResults, sourceVersionsMatch, type Tile } from "./dashboard-updates";
import { newNotebook } from "./notebooks";
import type { SourceSummary } from "./integrations";

const source: SourceSummary = {
  id: "a".repeat(32), project_id: "b".repeat(32), kind: "csv", selection: "", url: null,
  title: "Payroll", revision: 3, row_count: 2, columns: ["Salary"],
  created_at: "2026-10-05T12:00:00.000Z", updated_at: "2026-10-06T13:00:00.000Z",
};
const latest = "src_" + source.id;
const table = latest + "_v2";
const original = { ...source, revision: 2, table };
const cell: Tile = {
  id: "payroll", kind: "sql", source: `SELECT SUM(Salary) FROM "${table}" WHERE '${table}' <> '' -- ${table}`,
  result: { sources: [original], rows: [[15]], columns: ["salary"] },
  dashboard: { title: "Total", display: "metric" },
};

test("updates only identify tiles using an earlier revision of the same project source", () => {
  assert.deepEqual(affectedTiles([cell], [original]), []);
  assert.deepEqual(affectedTiles([cell], [{ ...source, project_id: "c".repeat(32) }]), []);
  assert.deepEqual(affectedTiles([cell], [{ ...source, revision: 1 }]), []);
  assert.equal(affectedTiles([cell], [source])[0].changes[0].from.revision, 2);
});

test("refresh requires the same project and table even when the revision matches", () => {
  assert.equal(sourceVersionsMatch(cell, { sources: [original] }), true);
  assert.equal(sourceVersionsMatch(cell, undefined), false);
  assert.equal(sourceVersionsMatch(cell, { sources: [{ ...original, table: latest }] }), false);
  assert.equal(sourceVersionsMatch(cell, { sources: [{ ...original, project_id: "c".repeat(32) }] }), false);
  assert.equal(sourceVersionsMatch(cell, { sources: [original, { ...original, table: latest }] }), false);
  const [{ changes }] = affectedTiles([cell], [source]);
  assert.equal(sourceVersionsMatch(cell, { sources: [{ ...source, table }] }, changes), false);
  const advanced = { sources: [{ ...source, table: latest + "_v3" }] };
  assert.equal(sourceVersionsMatch(cell, advanced, changes), true);
  const mixed = { ...cell, result: { ...cell.result, tables: [table, "silver_standings"] } };
  assert.equal(sourceVersionsMatch(mixed, advanced, changes), false);
  assert.equal(sourceVersionsMatch(mixed, { ...advanced, tables: [latest + "_v3", "other"] }, changes), false);
  assert.equal(sourceVersionsMatch(mixed, { ...advanced, tables: ["silver_standings", latest + "_v3"] }, changes), true);
});

test("review replaces a table identifier without touching text, comments or an unrelated cell", async t => {
  let sent = "";
  t.mock.method(globalThis, "fetch", async (_: string, request: RequestInit) => {
    sent = JSON.parse(String(request.body)).sql;
    return Response.json({ rows: { columns: ["salary"], rows: [{ salary: 25 }], sources: [{ ...source, table: latest + "_v3" }] } });
  });
  const preview = await previewUpdates(affectedTiles([cell], [source]), new AbortController().signal);
  assert.equal(sent, `SELECT SUM(Salary) FROM "${latest}_v3" WHERE '${table}' <> '' -- ${table}`);
  assert.deepEqual(cell.result?.rows, [[15]]);
  assert.equal(sameResults(preview[0]), false);
  const untouched = { ...cell, id: "picks" };
  const book = { ...newNotebook(), cells: [cell, untouched] };
  const updated = applyUpdates(book, preview);
  assert.deepEqual(updated.cells[0].result?.rows, [[25]]);
  assert.equal(updated.cells[0].source, sent);
  assert.equal(updated.cells[1], untouched);
  const edited = { ...book, cells: [{ ...cell, source: "SELECT 10" }] };
  assert.equal(applyUpdates(edited, preview), edited);
});

test("fixed version comparisons do not block reviews of other queries", () => {
  const earlier = { ...original, revision: 1, table: latest + "_v1" };
  const compare = { ...cell, id: "comparison", result: { sources: [earlier, original] } };
  assert.deepEqual(affectedTiles([compare, cell], [source]).map(item => item.cell.id), [cell.id]);
});

test("a floating comparison can advance while its pinned baseline stays unchanged", async t => {
  const floating = { ...original, table: latest };
  const compare = { ...cell, source: `SELECT * FROM ${latest} JOIN ${table} USING (Player)`,
    result: { sources: [original, floating], tables: [table, latest] } };
  const [update] = affectedTiles([compare], [source]);
  assert.deepEqual(update.changes, [{ from: floating, to: source }]);
  t.mock.method(globalThis, "fetch", async () => Response.json({
    rows: { columns: ["salary"], rows: [{ salary: 42 }], tables: [latest, table], sources: [original, { ...source, table: latest }] },
  }));
  const [preview] = await previewUpdates([update], new AbortController().signal);
  assert.equal(preview.next.source, compare.source);
  assert.deepEqual(preview.next.result?.sources?.map(item => item.revision), [2, 3]);
});

test("a latest-source query has to return the revision under review", async t => {
  const floating = { ...cell, source: `SELECT * FROM ${latest}`, result: { sources: [{ ...original, table: latest }] } };
  t.mock.method(globalThis, "fetch", async () => Response.json({
    rows: { columns: ["salary"], rows: [{ salary: 42 }], sources: [{ ...source, revision: 4, table: latest }] },
  }));
  await assert.rejects(previewUpdates(affectedTiles([floating], [source]), new AbortController().signal), /versions changed/);
});

test("cancelling while rate limited leaves the original results untouched and stops the batch", async t => {
  const request = new AbortController();
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ detail: "Too Many Requests" }, { status: 429, headers: { "Retry-After": "60" } }));
  const waiting: number[] = [];
  await assert.rejects(previewUpdates(affectedTiles([cell], [source]), request.signal, seconds => {
    waiting.push(seconds);
    request.abort();
  }), { name: "AbortError" });
  assert.deepEqual(waiting, [60, 0]);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(cell.result?.rows, [[15]]);
});

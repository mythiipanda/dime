import test from "node:test";
import assert from "node:assert/strict";
import { newNotebook, type NotebookCell } from "./notebooks";
import { notebookChanges, previousSave, versionName } from "./notebook-versions";
import type { ObjectVersion } from "./objects-client";

const note: NotebookCell = { id: "memo", kind: "markdown", source: "Keep the option open." };
const query: NotebookCell = { id: "salary", kind: "sql", source: "SELECT 10 AS amount",
  result: { columns: ["amount"], rows: [[10]], ms: 4 } };
const plan = { ...newNotebook("Roster"), cells: [note, query] };

test("an insertion, deletion or reorder is attributed to stable cells, independent of source text", () => {
  const duplicate = { ...note, id: "copy" };
  const next = { ...plan, cells: [duplicate, note, query] };
  const inserted = notebookChanges(plan, next);
  assert.deepEqual(inserted.map(change => change.id), ["copy"]);
  assert.equal(inserted[0].before, undefined);
  const deleted = notebookChanges(next, plan);
  assert.deepEqual(deleted.map(change => change.id), ["copy"]);
  assert.equal(deleted[0].after, undefined);
  const moved = notebookChanges(plan, { ...plan, cells: [query, { ...note, source: "Pass." }] });
  assert.deepEqual(moved.map(({ id, moved, edited }) => [id, moved, edited]), [["salary", true, false], ["memo", true, true]]);
});

test("a run time alone is quiet while changed data, pagination, failures and dashboard settings surface", () => {
  const changes = (update: Partial<NotebookCell>) => notebookChanges(plan, { ...plan, cells: [note, { ...query, ...update }] });
  assert.deepEqual(changes({ result: { ...query.result, ms: 18, offset: 0 }, ran_at: new Date().toISOString() }), []);
  for (const update of [
    { result: { ...query.result, rows: [[11]] } }, { result: { ...query.result, offset: 25 } },
    { result: { ...query.result, tables: ["contracts"] } }, { result: undefined }, { error: "Missing source" },
    { dashboard: { title: "Total", display: "metric" as const } },
  ]) assert.equal(changes(update)[0].edited, true);
});

test("a share in between edits doesn't rename the next edit or displace the comparison baseline", () => {
  const versions: ObjectVersion[] = [
    { seq: 3, revision: 2, trigger: "edit" }, { seq: 2, revision: null, trigger: "share" },
    { seq: 1, revision: 1, trigger: "create" },
  ].map(row => ({ object_id: "book", version_id: "history-" + row.seq, title: "Payroll", captured_at: "2026-11-01",
    restored_from_seq: null, actor: "user", run_id: null, ...row } as ObjectVersion));
  assert.deepEqual(versions.map(versionName), ["Version 2", "Shared copy", "Version 1"]);
  assert.equal(previousSave(versions, 2), versions[2]);
  assert.equal(previousSave(versions, 1), undefined);
});

import { testDom } from "../test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import { forgetDraft, notebookDrafts, rememberDraft } from "./notebook-drafts";
import { validNotebook, validNotebookDraft, type NotebookCell } from "./notebooks";

const storage = testDom.window.localStorage;
const book = {
  id: "obj-1", title: "Summer moves", revision: 1, cells: [],
  created_at: "2026-08-01T12:10:00.000Z", updated_at: "2026-08-01T12:11:00.000Z",
};

test("a late save from a second window leaves the more recent draft available", () => {
  storage.clear();
  storage.setItem("dime_client", "anon:test-analyst");
  const first = rememberDraft(book);
  const read = notebookDrafts().get(book.id)!;
  const second = rememberDraft({ ...book, title: "Trade notes" }, read);
  forgetDraft(first);
  assert.equal(notebookDrafts().get(book.id)?.notebook.title, "Trade notes");
  const third = rememberDraft({ ...book, title: "Base case" }, first);
  assert.notEqual(third.key, second.key);
  forgetDraft(third);
  assert.equal(notebookDrafts().get(book.id)?.notebook.title, "Trade notes");
  forgetDraft(second);
  assert.equal(notebookDrafts().size, 0);
});

test("drafts stay under their original identity and malformed recovery data does not hide valid edits", () => {
  storage.clear();
  storage.setItem("dime_client", "anon:original");
  const saved = rememberDraft(book);
  storage.setItem(saved.key + "invalid", "bad JSON");
  storage.setItem(saved.key + "wrong-id", JSON.stringify({ notebook: { ...book, id: "obj-2" }, edited: Date.now() }));
  assert.deepEqual([...notebookDrafts().keys()], ["obj-1"]);
  storage.setItem("dime_client", "anon:other");
  assert.equal(notebookDrafts().size, 0);
  storage.setItem("dime_client", "anon:original");
  assert.equal(notebookDrafts().get(book.id)?.raw, saved.raw);
});

test("a legacy draft recovers notes and pins while explaining the omitted SQL result", () => {
  const note: NotebookCell = { id: "note", kind: "markdown", source: "Keep this note." };
  const previous: NotebookCell = { id: "query", kind: "sql", source: "SELECT 1", result: { columns: ["one"], rows: [[1]] } };
  for (const columns of [Array.from({ length: 61 }, (_, i) => "col" + i), ["x".repeat(121)]]) {
    storage.clear();
    const query: NotebookCell = {
      id: "wide", kind: "sql", source: "SELECT * FROM silver_salaries", ran_at: book.updated_at,
      dashboard: { title: "Contracts", display: "table" }, result: { columns, rows: [columns.map(() => 1)] },
    };
    const draft = { ...book, cells: [note, query, previous] };
    assert.equal(validNotebookDraft(draft), false);
    const handle = rememberDraft(draft);
    const recovered = notebookDrafts().get(book.id);
    assert.ok(recovered);
    assert.equal(storage.getItem(handle.key), handle.raw);
    assert.equal(validNotebook(recovered.notebook), true);
    const [first, fixed, last] = recovered.notebook.cells;
    assert.deepEqual(first, note);
    assert.deepEqual(last, previous);
    assert.equal(fixed.source, query.source);
    assert.deepEqual(fixed.dashboard, query.dashboard);
    assert.equal(fixed.result, undefined);
    assert.equal(fixed.ran_at, undefined);
    assert.equal(fixed.error_kind, "validation");
    assert.match(fixed.error ?? "", /without this result/);
    forgetDraft(recovered);
    assert.equal(storage.getItem(handle.key), null);
  }
});

test("a wide result does not bypass malformed draft validation", () => {
  storage.clear();
  const columns = Array.from({ length: 61 }, (_, i) => "col" + i);
  const query: NotebookCell = { id: "q", kind: "sql", source: "SELECT 1", result: { columns, rows: [] } };
  rememberDraft({ ...book, cells: [query, query] });
  rememberDraft({ ...book, cells: [{ ...query, kind: "ask" }] });
  rememberDraft({ ...book, cells: [{ ...query, result: { columns, rows: [[1]] } }] });
  rememberDraft({ ...book, cells: [{ ...query, result: { columns, rows: [], tables: ["bad name"] } }] });
  assert.equal(notebookDrafts().size, 0);
});

test("a full disk in one window cannot erase a later on-disk draft from another window", () => {
  storage.clear();
  storage.setItem("dime_client", "anon:test-analyst");
  const disk = rememberDraft(book);
  const store = testDom.window.Storage.prototype;
  const write = store.setItem;
  store.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); };
  let copy;
  try {
    copy = rememberDraft({ ...book, title: "Temporary edit" }, disk);
  } finally {
    store.setItem = write;
  }
  const other = { ...book, title: "Independent change" };
  storage.setItem(disk.key, JSON.stringify({ notebook: other, edited: Date.now() }));
  forgetDraft(copy);
  assert.equal(notebookDrafts().get(book.id)?.notebook.title, other.title);
});

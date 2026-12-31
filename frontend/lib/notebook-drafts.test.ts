import { testDom } from "../test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import { forgetDraft, notebookDrafts, rememberDraft } from "./notebook-drafts";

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

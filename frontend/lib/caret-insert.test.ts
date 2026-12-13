import test from "node:test";
import assert from "node:assert/strict";
import { caretInsertion } from "./caret-insert";

test("insertion into an empty draft places the caret at the end", () => {
  assert.deepEqual(caretInsertion("", 0, 0, "how deep is their bench?"), { next: "how deep is their bench?", caret: 24 });
});

test("insertion at the end appends with a separating space", () => {
  const out = caretInsertion("tell me more", 12, 12, "and the picks?");
  assert.equal(out.next, "tell me more and the picks?");
  assert.equal(out.caret, 27);
});

test("insertion at the caret in the middle preserves spacing on both sides", () => {
  const out = caretInsertion("compare wings now", 7, 7, "their best");
  assert.equal(out.next, "compare their best wings now");
  assert.equal(out.caret, 18);
});

test("insertion does not double-space beside existing whitespace", () => {
  const out = caretInsertion("compare  wings", 8, 8, "their best");
  assert.equal(out.next, "compare their best wings");
});

test("a selection is replaced by the insertion", () => {
  const out = caretInsertion("compare these wings", 8, 13, "their best");
  assert.equal(out.next, "compare their best wings");
  assert.equal(out.caret, 18);
});

test("out-of-range carets clamp into the draft", () => {
  const out = caretInsertion("abc", 99, 99, "next");
  assert.equal(out.next, "abc next");
  assert.equal(out.caret, 8);
});

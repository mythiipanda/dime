import test from "node:test";
import assert from "node:assert/strict";
import { moveSection, removeSection, insertTextSection, updateTextSection, updatePinNote, composeReady } from "./report-compose";
import type { ReportSection } from "./report-client";

const pins: ReportSection[] = [
  { kind: "pin", object_id: "obj-a" },
  { kind: "text", body: "narrative" },
  { kind: "pin", object_id: "obj-b", note: "base case" },
];

test("moveSection reorders within bounds and is a no-op at edges", () => {
  assert.equal(moveSection(pins, 1, -1)[0].kind, "text");
  assert.equal(moveSection(pins, 0, -1), pins, "no-op above the top");
  assert.equal(moveSection(pins, 2, 1), pins, "no-op below the bottom");
  assert.deepEqual(moveSection(pins, 0, 1).map(s => s.kind), ["text", "pin", "pin"]);
});

test("removeSection drops exactly one", () => {
  assert.equal(removeSection(pins, 1).length, 2);
  assert.equal(removeSection(pins, 0)[0].kind, "text");
});

test("insertTextSection inserts an empty text block at the index", () => {
  const next = insertTextSection(pins, 1);
  assert.equal(next.length, 4);
  assert.equal(next[1].kind, "text");
  assert.equal((next[1] as { body: string }).body, "");
});

test("updateTextSection patches only text sections at the index", () => {
  const next = updateTextSection(pins, 1, { heading: "Thesis" });
  assert.equal((next[1] as { heading?: string }).heading, "Thesis");
  assert.deepEqual(updateTextSection(pins, 0, { body: "x" }), pins, "pin sections untouched");
});

test("updatePinNote trims, caps and clears", () => {
  const noted = updatePinNote(pins, 2, "  hedge case  ");
  assert.equal((noted[2] as { note?: string }).note, "hedge case");
  const cleared = updatePinNote(noted, 2, "   ");
  assert.equal((cleared[2] as { note?: string }).note, undefined);
  const long = updatePinNote(pins, 2, "x".repeat(400));
  assert.equal((long[2] as { note?: string }).note?.length, 280);
});

test("composeReady accepts a narrative report and rejects incomplete sections", () => {
  assert.equal(composeReady(pins), true);
  assert.equal(composeReady([{ kind: "text", body: "A narrative brief." }]), true);
  assert.equal(composeReady([{ kind: "text", body: "  " }]), false);
  assert.equal(composeReady([...pins, { kind: "text", body: "" }]), false);
  assert.equal(composeReady([{ kind: "pin", object_id: "" }]), false);
  assert.equal(composeReady([]), false);
});

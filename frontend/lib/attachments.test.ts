import { test } from "node:test";
import assert from "node:assert/strict";
import { cutAtLine, isTextLikeFile, looksTabular, makeAttachment, mergeAttachments, PER_ATTACHMENT_CAP } from "./attachments";
import { serializeViewContext } from "./view-context";

test("looksTabular detects csv-like pastes", () => {
  assert.equal(looksTabular("name,pts,reb\nJayson Tatum,30,8\nJaylen Brown,27,6"), true);
  assert.equal(looksTabular("name\tpts\treb\nJayson Tatum\t30\t8\nJaylen Brown\t27\t6"), true);
  assert.equal(looksTabular("What is the Celtics net rating?"), false);
  assert.equal(looksTabular("one line only, with commas"), false);
  assert.equal(looksTabular("A question with one comma, here\nand a second line without"), false);
});

test("isTextLikeFile accepts csv/text and rejects binaries", () => {
  assert.equal(isTextLikeFile({ name: "scout.csv", type: "text/csv" }), true);
  assert.equal(isTextLikeFile({ name: "notes.txt", type: "" }), true);
  assert.equal(isTextLikeFile({ name: "photo.png", type: "image/png" }), false);
  assert.equal(isTextLikeFile({ name: "report.pdf", type: "application/pdf" }), false);
});

test("cutAtLine truncates at a line boundary with a marker", () => {
  const rows = Array.from({ length: 100 }, (_, index) => `player${index},${index},stats`).join("\n");
  const { content, truncated } = cutAtLine(rows, 500);
  assert.equal(truncated, true);
  assert.ok(content.length < 600);
  assert.match(content, /truncated/);
  assert.ok(!content.split("[truncated")[0].slice(0, -1).includes("player99"));
  const short = cutAtLine("small,csv\n1,2", 500);
  assert.equal(short.truncated, false);
  assert.equal(short.content, "small,csv\n1,2");
});

test("makeAttachment caps content at the per-file budget", () => {
  const big = "x".repeat(PER_ATTACHMENT_CAP * 3);
  const attachment = makeAttachment("a1", "big.csv", big);
  assert.equal(attachment.truncated, true);
  assert.ok(attachment.content.length < PER_ATTACHMENT_CAP + 120);
});

test("mergeAttachments builds a user_data envelope within the backend size cap", () => {
  const files = [
    makeAttachment("a1", "scout.csv", "name,pts\nTatum,30"),
    makeAttachment("a2", "notes.txt", "small sample"),
  ];
  const context = mergeAttachments(undefined, files);
  assert.ok(context);
  assert.equal(context.kind, "user_data");
  assert.match(context.summary, /scout\.csv/);
  const serialized = serializeViewContext(context, "question");
  assert.ok(serialized.length < 8192);
  const userFiles = context.entities.user_files as { name: string; content: string; provenance: string }[];
  assert.equal(userFiles.length, 2);
  assert.equal(userFiles[0].provenance, "user_supplied");
  assert.equal(userFiles[0].content, "name,pts\nTatum,30");
});

test("mergeAttachments folds into an existing view context", () => {
  const base = { kind: "trades", summary: "Trade construction", entities: { team: "BOS" } };
  const merged = mergeAttachments(base, [makeAttachment("a1", "cap.csv", "a,b\n1,2")]);
  assert.ok(merged);
  assert.equal(merged.kind, "trades");
  assert.equal(merged.summary, "Trade construction");
  assert.equal(merged.entities.team, "BOS");
  assert.ok(Array.isArray(merged.entities.user_files));
});

test("mergeAttachments passes through when no files", () => {
  assert.equal(mergeAttachments(undefined, []), undefined);
  const base = { kind: "trades", summary: "s", entities: {} };
  assert.equal(mergeAttachments(base, []), base);
});

test("three capped attachments stay under the backend envelope cap", () => {
  const big = Array.from({ length: 200 }, (_, index) => `player${index},with,several,columns,of,data,here`).join("\n");
  const files = [makeAttachment("a1", "one.csv", big), makeAttachment("a2", "two.csv", big), makeAttachment("a3", "three.csv", big)];
  const context = mergeAttachments(undefined, files);
  assert.ok(context);
  assert.ok(serializeViewContext(context, "question").length < 8192);
});

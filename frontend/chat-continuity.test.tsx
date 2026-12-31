import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

function bootStorage() {
  const dom = new JSDOM("", { url: "http://localhost/" });
  Object.assign(globalThis, { window: dom.window, localStorage: dom.window.localStorage });
  return dom;
}

test("continuity patches merge, validate, and clear per thread", async () => {
  bootStorage();
  const { loadChatContinuity, patchChatContinuity, clearChatContinuity } = await import("./lib/chat-continuity");
  const thread = "thread-cont";
  assert.equal(loadChatContinuity(thread), null);
  patchChatContinuity(thread, { scrollTop: 420, following: false });
  patchChatContinuity(thread, { caret: { start: 3, end: 9 } });
  const saved = loadChatContinuity(thread);
  assert.equal(saved?.scrollTop, 420);
  assert.equal(saved?.following, false);
  assert.deepEqual(saved?.caret, { start: 3, end: 9 });
  patchChatContinuity(thread, { attachments: [{ id: "a1", name: "rotations.csv", content: "player,min\nA,32", truncated: false }] });
  assert.equal(loadChatContinuity(thread)?.attachments?.length, 1);
  patchChatContinuity(thread, { attachments: [] });
  assert.equal(loadChatContinuity(thread)?.attachments, undefined, "cleared attachments drop out of the record");
  assert.equal(loadChatContinuity(thread)?.scrollTop, 420, "clearing attachments keeps the rest of the record");
  patchChatContinuity(thread, { caret: null });
  assert.equal(loadChatContinuity(thread)?.caret, undefined);
  assert.equal(loadChatContinuity("thread-other"), null, "records never leak across threads");
  clearChatContinuity(thread);
  assert.equal(loadChatContinuity(thread), null);
});

test("malformed continuity payloads are rejected rather than half-applied", async () => {
  bootStorage();
  const { loadChatContinuity, patchChatContinuity } = await import("./lib/chat-continuity");
  const thread = "thread-bad";
  window.localStorage.setItem(`dime.chat-continuity:${thread}`, "not json");
  assert.equal(loadChatContinuity(thread), null);
  window.localStorage.setItem(`dime.chat-continuity:${thread}`, JSON.stringify({ scrollTop: -4, caret: { start: 9, end: 2 }, attachments: [{ id: 1 }] }));
  assert.equal(loadChatContinuity(thread), null);
  const invalid = { kind: "source", summary: "unavailable" };
  window.localStorage.setItem(`dime.chat-continuity:${thread}`, JSON.stringify({
    stagedContext: { context: invalid, seed: null }, queuedMessage: { text: "Saved?", context: invalid },
  }));
  assert.equal(loadChatContinuity(thread), null);
  patchChatContinuity(thread, { attachments: [{ id: "x", name: "n", content: "c", truncated: false }, { bad: true } as never] });
  assert.equal(loadChatContinuity(thread)?.attachments?.length, 1, "invalid rows are dropped, valid rows kept");
});

test("continuity survives JSON round-trip for large attachment content", async () => {
  bootStorage();
  const { loadChatContinuity, patchChatContinuity } = await import("./lib/chat-continuity");
  const thread = "thread-big";
  const content = `player,min\n${Array.from({ length: 120 }, (_, index) => `Player ${index},${30 + index}`).join("\n")}`;
  patchChatContinuity(thread, { attachments: [{ id: "big", name: "big.csv", content, truncated: true }] });
  assert.equal(loadChatContinuity(thread)?.attachments?.[0]?.content.length, content.length);
});

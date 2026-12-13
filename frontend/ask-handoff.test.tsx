import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

test("ask handoff round-trips valid payloads and consumes exactly once", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  Object.assign(globalThis, { window: dom.window, sessionStorage: dom.window.sessionStorage });
  const { writeAskHandoff, consumeAskHandoff } = await import("./lib/ask-handoff");
  const handoff = {
    text: "Compare Nikola Jokić (2025-26) vs Joel Embiid (2025-26): season lines, impact and rank.",
    source: "compare",
    createdAt: 1700000000000,
    context: { kind: "compare", summary: "compare Nikola Jokić vs Joel Embiid", entities: { players: [{ name: "Nikola Jokić", season: "2025-26" }] } },
  };
  writeAskHandoff(handoff);
  assert.deepEqual(consumeAskHandoff(), handoff);
  assert.equal(consumeAskHandoff(), null, "consumed handoffs never re-apply — one-way, one-shot");
});

test("malformed or empty ask handoffs are rejected rather than half-applied", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  Object.assign(globalThis, { window: dom.window, sessionStorage: dom.window.sessionStorage });
  const { consumeAskHandoff } = await import("./lib/ask-handoff");
  window.sessionStorage.setItem("dime_ask_handoff_v1", JSON.stringify({ text: "", source: "compare" }));
  assert.equal(consumeAskHandoff(), null, "empty text is not a question seed");
  window.sessionStorage.setItem("dime_ask_handoff_v1", "not json");
  assert.equal(consumeAskHandoff(), null);
  window.sessionStorage.setItem("dime_ask_handoff_v1", JSON.stringify({ text: "  ", source: "compare" }));
  assert.equal(consumeAskHandoff(), null, "whitespace-only text rejected");
  window.sessionStorage.setItem("dime_ask_handoff_v1", JSON.stringify({ text: "Compare two players", source: "compare", context: { bogus: true } }));
  const consumed = consumeAskHandoff();
  assert.ok(consumed, "valid text still consumes");
  assert.equal(consumed!.context, undefined, "malformed context dropped rather than trusted");
});

test("mergeAskHandoff never overwrites a non-empty draft", async () => {
  const { mergeAskHandoff } = await import("./lib/ask-handoff");
  assert.equal(mergeAskHandoff("", "Compare A vs B"), "Compare A vs B", "empty draft seeds cleanly");
  assert.equal(mergeAskHandoff("   ", "Compare A vs B"), "Compare A vs B", "whitespace draft treated as empty");
  const existing = "How much cap space can the Nets create?";
  const merged = mergeAskHandoff(existing, "Compare A vs B");
  assert.ok(merged.startsWith(existing), "user draft preserved verbatim at the head");
  assert.ok(merged.includes("Compare A vs B"), "handoff appended");
  assert.ok(merged.length > existing.length, "append grows the draft");
  assert.equal(mergeAskHandoff(existing, "  "), existing, "empty addition is a no-op");
  assert.equal(mergeAskHandoff("", ""), "", "empty plus empty stays empty");
});

let sharedStorage: Storage | null = null;

async function boot(thread: string) {
  const dom = new JSDOM("<div id='root'></div>", { url: `http://localhost/?tab=chat&thread=${thread}` });
  if (!sharedStorage) sharedStorage = dom.window.localStorage;
  Object.defineProperty(dom.window, "localStorage", { value: sharedStorage, configurable: true });
  const proto = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
  if (!proto.attachEvent) {
    proto.attachEvent = () => {};
    proto.detachEvent = () => {};
  }
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    SVGElement: dom.window.SVGElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    localStorage: sharedStorage,
    sessionStorage: dom.window.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previousFetch = globalThis.fetch;
  const posted: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") posted.push(url);
    if (url.includes("/models")) return Response.json({ ok: true, models: [{ id: "test:model", label: "Test model", available: true }], providers: ["test"] });
    if (url.includes("/threads") || url.includes("/runs")) return Response.json({ ok: true, runs: [], threads: [] });
    return Response.json({ ok: true });
  };
  const { ChatView } = await import("./components/shell/ChatView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  return { dom, host, root, ChatView, posted, restore: () => { globalThis.fetch = previousFetch; } };
}

async function flush(ms = 40) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
}

function writeHandoff(text: string, source = "compare") {
  (globalThis as { window?: Window }).window!.sessionStorage.setItem("dime_ask_handoff_v1", JSON.stringify({
    text,
    source,
    createdAt: Date.now(),
    context: { kind: "compare", summary: "compare A vs B", entities: { players: [] } },
  }));
}

test("a pending handoff populates an empty composer as an editable draft and never auto-sends", async () => {
  const session = await boot("thread-handoff-empty");
  try {
    writeHandoff("Compare A vs B: season lines, impact and rank.");
    await act(async () => session.root.render(<session.ChatView thread="thread-handoff-empty" replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    const textarea = session.host.querySelector("textarea") as HTMLTextAreaElement;
    assert.ok(textarea, "composer renders");
    assert.equal(textarea.value, "Compare A vs B: season lines, impact and rank.");
    await flush(120);
    assert.equal(session.posted.length, 0, "handoff never auto-sends — no POST of any kind");
    assert.match(session.host.textContent!, /compare A vs B/, "view context chip surfaces alongside the draft");
    assert.equal((globalThis as { window?: Window }).window!.sessionStorage.getItem("dime_ask_handoff_v1"), null, "handoff consumed exactly once");
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("a pending handoff appends to an existing draft without overwriting it", async () => {
  const session = await boot("thread-handoff-draft");
  try {
    sharedStorage!.setItem("dime.chat-draft:thread-handoff-draft", "My half-written question about the Celtics");
    writeHandoff("Cap scenario for BOS (2026-27): decline the option.");
    await act(async () => session.root.render(<session.ChatView thread="thread-handoff-draft" replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    const textarea = session.host.querySelector("textarea") as HTMLTextAreaElement;
    assert.ok(textarea.value.startsWith("My half-written question about the Celtics"), `user draft preserved, got "${textarea.value}"`);
    assert.ok(textarea.value.includes("Cap scenario for BOS (2026-27): decline the option."), "handoff appended");
    await flush(120);
    assert.equal(session.posted.length, 0, "still no auto-send with a merged draft");
  } finally {
    sharedStorage!.removeItem("dime.chat-draft:thread-handoff-draft");
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("the handoff preserves the stored caret position inside the user's own text and never touches attachments", async () => {
  const session = await boot("thread-handoff-caret");
  try {
    const userDraft = "Celtics cap space question typed by the user";
    sharedStorage!.setItem("dime.chat-draft:thread-handoff-caret", userDraft);
    sharedStorage!.setItem("dime.chat-continuity:thread-handoff-caret", JSON.stringify({
      caret: { start: 8, end: 8 },
      attachments: [{ id: "att-1", name: "pasted-rows.csv", content: "player,pts\nA,20", truncated: false }],
    }));
    writeHandoff("Cap scenario for BOS (2026-27): decline the option.");
    await act(async () => session.root.render(<session.ChatView thread="thread-handoff-caret" replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    const textarea = session.host.querySelector("textarea") as HTMLTextAreaElement;
    assert.ok(textarea.value.startsWith(userDraft), "user draft preserved at the head");
    assert.ok(textarea.value.includes("Cap scenario for BOS"), "seed appended");
    assert.equal(textarea.selectionStart, 8, `caret start preserved at the stored offset, got ${textarea.selectionStart}`);
    assert.equal(textarea.selectionEnd, 8, `caret end preserved at the stored offset, got ${textarea.selectionEnd}`);
    assert.match(session.host.textContent!, /pasted-rows\.csv/, "attachment chip survives the handoff");
    assert.equal(session.posted.length, 0, "no auto-send");
    const continuity = JSON.parse(sharedStorage!.getItem("dime.chat-continuity:thread-handoff-caret") ?? "{}");
    assert.ok(Array.isArray(continuity.attachments) && continuity.attachments.length === 1, "continuity attachments untouched");
  } finally {
    sharedStorage!.removeItem("dime.chat-draft:thread-handoff-caret");
    sharedStorage!.removeItem("dime.chat-continuity:thread-handoff-caret");
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("a handoff into an empty composer lands the caret at the end of the seed", async () => {
  const session = await boot("thread-handoff-caret-empty");
  try {
    writeHandoff("Compare A vs B.");
    await act(async () => session.root.render(<session.ChatView thread="thread-handoff-caret-empty" replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    const textarea = session.host.querySelector("textarea") as HTMLTextAreaElement;
    assert.equal(textarea.value, "Compare A vs B.");
    assert.equal(textarea.selectionStart, "Compare A vs B.".length, "caret at the end of the seed");
    assert.equal(session.dom.window.document.activeElement, textarea, "composer holds keyboard focus");
  } finally {
    sharedStorage!.removeItem("dime.chat-draft:thread-handoff-caret-empty");
    sharedStorage!.removeItem("dime.chat-continuity:thread-handoff-caret-empty");
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("the staged handoff chip removes the seed text and context without touching the user's own draft", async () => {
  const session = await boot("thread-handoff-remove");
  try {
    const userDraft = "My own words stay";
    sharedStorage!.setItem("dime.chat-draft:thread-handoff-remove", userDraft);
    writeHandoff("Compare A vs B: season lines and impact.");
    await act(async () => session.root.render(<session.ChatView thread="thread-handoff-remove" replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    const textarea = session.host.querySelector("textarea") as HTMLTextAreaElement;
    assert.ok(textarea.value.includes("Compare A vs B"), "seed staged before removal");
    const chip = session.host.querySelector(".composer-context-remove") as HTMLButtonElement;
    assert.ok(chip, "removable handoff chip renders");
    await act(async () => chip.click());
    await flush();
    assert.equal(textarea.value, userDraft, "removal restores exactly the user's own draft");
    assert.ok(!session.host.querySelector(".composer-context-remove"), "chip gone after removal");
    assert.equal(session.posted.length, 0, "no auto-send");
  } finally {
    sharedStorage!.removeItem("dime.chat-draft:thread-handoff-remove");
    sharedStorage!.removeItem("dime.chat-continuity:thread-handoff-remove");
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("the merged draft persists to draft storage so navigation never loses it", async () => {
  const session = await boot("thread-handoff-persist");
  try {
    writeHandoff("Grade the trade: A for B.");
    await act(async () => session.root.render(<session.ChatView thread="thread-handoff-persist" replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    const stored = sharedStorage!.getItem("dime.chat-draft:thread-handoff-persist");
    assert.ok(stored?.includes("Grade the trade: A for B."), "handoff seed lands in the per-thread draft store");
    const userOnly = (globalThis as { window?: Window }).window!.sessionStorage.getItem("dime_ask_handoff_v1");
    assert.equal(userOnly, null);
  } finally {
    sharedStorage!.removeItem("dime.chat-draft:thread-handoff-persist");
    await act(async () => session.root.unmount());
    session.restore();
  }
});

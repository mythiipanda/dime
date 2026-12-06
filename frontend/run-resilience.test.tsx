import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { clearPendingChatRun, loadPendingChatRun, pendingRunCompleted, reconcileRetryRuns, runIsInFlight, savePendingChatRun } from "./lib/chat-persistence";
import { serializeViewContext } from "./lib/view-context";

function domBoot() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat&thread=reload-thread" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
  SVGElement: dom.window.SVGElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  dom.window.matchMedia = dom.window.matchMedia ?? ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }) as MediaQueryList);
  Object.assign(globalThis, { matchMedia: dom.window.matchMedia });
  if (!dom.window.Element.prototype.scrollTo) dom.window.Element.prototype.scrollTo = () => {};
  return dom;
}

test("pending run marker persists per thread and matches only the later server row", () => {
  const dom = domBoot();
  try {
    const thread = "marker-thread";
    const question = "How much cap space can the Nets create?";
    const pending = savePendingChatRun(thread, question);
    assert.equal(loadPendingChatRun(thread)?.question, question);
    assert.equal(loadPendingChatRun(thread)?.startedAt, pending.startedAt);
    assert.equal(loadPendingChatRun("other-thread"), null);
    clearPendingChatRun(thread, "a different question");
    assert.equal(loadPendingChatRun(thread)?.question, question);
    clearPendingChatRun(thread, question);
    assert.equal(loadPendingChatRun(thread), null);

    const startedAt = new Date().toISOString();
    const marker = { question, startedAt };
    const row = { id: "run-1", question, answer: "done", tables: [], suggestions: [], created_at: new Date(Date.now() + 1000).toISOString() };
    assert.equal(pendingRunCompleted(row, marker), true);
    assert.equal(pendingRunCompleted({ ...row, id: undefined }, marker), false);
    assert.equal(pendingRunCompleted({ ...row, created_at: new Date(Date.now() - 60_000).toISOString() }, marker), false);
    assert.equal(pendingRunCompleted({ ...row, question: "different" }, marker), false);
    const longQuestion = `context ${"x".repeat(2100)}`;
    assert.equal(pendingRunCompleted({ ...row, question: longQuestion.slice(0, 2000) }, { question: longQuestion, startedAt }), true);
    const contextQuestion = serializeViewContext({ kind: "cap_sheet", summary: "Cap sheet context", entities: { team: "BOS" } }, question);
    assert.equal(pendingRunCompleted({ ...row, question: `${question}\n\n(the workbench context was too large to attach to this question)` }, { question: contextQuestion, startedAt }), true);
    const interrupted = { question: contextQuestion, snapshot: { failed: { kind: "interrupted" } } as never };
    const completed = { question: `${question}\n\n(the workbench context was too large to attach to this question)`, snapshot: { failed: null } as never };
    const reconciled = reconcileRetryRuns([interrupted, completed]);
    assert.equal(reconciled.length, 1);
    assert.equal(reconciled[0], completed);
  } finally {
    dom.window.close();
  }
});

test("timeout snapshots count as in-flight during the recovery window", () => {
  const failed = { kind: "timeout", message: "live window ended" };
  assert.equal(runIsInFlight({ created_at: new Date().toISOString(), answer: "", snapshot: { failed } as never }), true);
  assert.equal(runIsInFlight({ created_at: new Date(Date.now() - 13 * 60 * 1000).toISOString(), answer: "", snapshot: { failed } as never }), false);
});

test("reload shows the server-run banner and manual refresh rehydrates the completed turn", async () => {
  const dom = domBoot();
  const thread = "reload-thread";
  const question = "Which five-man units have the best net rating on the Hornets?";
  const pending = savePendingChatRun(thread, question);
  let runs: unknown[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/models")) return Response.json({ ok: true, models: [{ id: "test:model", label: "Test model", available: true }], providers: ["test"] });
    if (url.includes(`/threads/${thread}/runs`)) return Response.json({ ok: true, runs });
    if (url.includes("/threads")) return Response.json({ ok: true, threads: [] });
    if (url.includes("/sources")) return Response.json({ ok: true, sources: [], source_refs: [] });
    return Response.json({ ok: true });
  };
  const { ChatView } = await import("./components/shell/ChatView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const flush = async (ms = 80) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  try {
    await act(async () => root.render(<ChatView thread={thread} replay={null} onRunDone={() => {}} />));
    await flush();
    assert.ok(host.textContent?.includes("This run is still executing on the server — the answer will appear here when complete"), "server-run banner renders after reload");
    assert.ok(!host.textContent?.includes("when complete."), "banner matches the specified copy exactly");
    assert.equal(host.querySelectorAll(".user-turn").length, 1, "pending question remains visible");
    runs = [{
      id: "run-complete",
      question,
      answer: "The completed answer.",
      tables: [],
      suggestions: [],
      created_at: new Date(Date.parse(pending.startedAt) + 5000).toISOString(),
      duration_ms: 5000,
    }];
    const check = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Check now") as HTMLElement | undefined;
    assert.ok(check, "manual refresh affordance renders");
    await act(async () => check.click());
    await flush(180);
    assert.ok(!host.textContent?.includes("This run is still executing on the server"), "banner clears once the server row arrives");
    assert.ok(host.textContent?.includes("The completed answer."), "completed answer rehydrates into the thread");
    assert.equal(host.querySelectorAll(".user-turn").length, 1, "rehydration does not duplicate the question");
    assert.equal(loadPendingChatRun(thread), null);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("pending run polling rehydrates without a manual refresh", async (t) => {
  const dom = domBoot();
  const thread = "polling-thread";
  const question = "How much cap space can the Nets create this summer?";
  const pending = savePendingChatRun(thread, question);
  let runs: unknown[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/models")) return Response.json({ ok: true, models: [{ id: "test:model", label: "Test model", available: true }], providers: ["test"] });
    if (url.includes(`/threads/${thread}/runs`)) return Response.json({ ok: true, runs });
    if (url.includes("/threads")) return Response.json({ ok: true, threads: [] });
    if (url.includes("/sources")) return Response.json({ ok: true, sources: [], source_refs: [] });
    return Response.json({ ok: true });
  };
  const { ChatView } = await import("./components/shell/ChatView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const settle = async (rounds = 30) => { for (let i = 0; i < rounds; i += 1) await Promise.resolve(); };
  try {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await act(async () => root.render(<ChatView thread={thread} replay={null} onRunDone={() => {}} />));
    await act(settle);
    assert.ok(host.textContent?.includes("This run is still executing on the server"), "banner is present before the server row exists");
    runs = [{
      id: "run-polled",
      question,
      answer: "The polled answer.",
      tables: [],
      suggestions: [],
      created_at: new Date(Date.parse(pending.startedAt) + 5000).toISOString(),
    }];
    await act(async () => {
      t.mock.timers.tick(4000);
      await settle();
    });
    await act(settle);
    assert.ok(host.textContent?.includes("The polled answer."), "poll completion rehydrates the answer");
    assert.equal(loadPendingChatRun(thread), null);
  } finally {
    t.mock.timers.reset();
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

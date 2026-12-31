import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";


async function boot(thread: string, streamResponses: Array<() => Response>) {
  const dom = new JSDOM("<div id='root'></div>", { url: `http://localhost/?tab=chat&thread=${thread}` });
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
  Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  const previousFetch = globalThis.fetch;
  let streamCalls = 0;
  const questions: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/chat/stream")) {
      questions.push(JSON.parse(String(init?.body ?? "{}")).q ?? "");
      const responder = streamResponses[Math.min(streamCalls, streamResponses.length - 1)];
      streamCalls += 1;
      return responder();
    }
    if (url.includes("/models")) return Response.json({ ok: true, models: [{ id: "test:model", label: "Test model", available: true }], providers: ["test"] });
    if (url.includes("/threads") || url.includes("/runs")) return Response.json({ ok: true, runs: [], threads: [] });
    return Response.json({ ok: true });
    void init;
  };
  const { ChatView } = await import("./components/shell/ChatView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  return { dom, host, root, ChatView, calls: () => streamCalls, questions: () => questions, restore: () => { globalThis.fetch = previousFetch; } };
}

async function flush(ms = 60) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
}

async function typeTextarea(dom: JSDOM, textarea: HTMLTextAreaElement, value: string) {
  await act(async () => {
    textarea.focus();
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
    textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    textarea.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "x", bubbles: true }));
  });
}

const failStream = () => new Response("boom", { status: 500, headers: { "content-type": "text/plain" } });
const okStream = (text: string) => () => new Response(`event: final_answer\ndata: ${JSON.stringify({ text })}\n\nevent: graph_end\ndata: {}\n\n`, { headers: { "content-type": "text/event-stream" } });

test("failed run renders a Try again button that resubmits without duplicating the user turn", async () => {
  const env = await boot("thread-retry", [failStream]);
  try {
    await act(async () => env.root.render(<env.ChatView thread="thread-retry" replay={null} onRunDone={() => {}} />));
    await flush();
    const suggestion = [...env.host.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("cap room did Brooklyn"));
    assert.ok(suggestion, "suggested prompt renders");
    await act(async () => (suggestion as HTMLElement).click());
    const send = [...env.host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? "").toLowerCase().includes("send"));
    assert.ok(send, "send button renders");
    await act(async () => (send as HTMLElement).click());
    await flush(160);
    assert.equal(env.calls(), 1, "first stream call fired");
    const alert = env.host.querySelector("[role='alert']");
    assert.ok(alert, "failure card renders after the stream fails");
    const retry = [...env.host.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === "Try again");
    assert.ok(retry, "Try again is a real button, not text");
    await act(async () => (retry as HTMLElement).click());
    await flush(160);
    assert.equal(env.calls(), 2, "retry resubmits to the stream endpoint");
    const userTurns = env.host.querySelectorAll(".user-turn");
    assert.equal(userTurns.length, 1, `retry must not duplicate the user turn, got ${userTurns.length}`);
  } finally {
    await act(async () => env.root.unmount());
    env.restore();
  }
});

test("contentless run renders Try again and resubmits without duplicating the user turn", async () => {
  const submission = { blocks: [], omitted: ["compare chart could not render"], followups: [] };
  const rawNoise = "```json" + JSON.stringify(submission) + "```";
  const noiseStream = () => new Response(`event: final_answer\ndata: ${JSON.stringify({ text: rawNoise, carry: { verification: "unknown", submission } })}\n\nevent: graph_end\ndata: {}\n\n`, { headers: { "content-type": "text/event-stream" } });
  const env = await boot("thread-contentless-retry", [noiseStream]);
  try {
    await act(async () => env.root.render(<env.ChatView thread="thread-contentless-retry" replay={null} onRunDone={() => {}} />));
    await flush();
    const suggestion = [...env.host.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("cap room did Brooklyn"));
    assert.ok(suggestion, "suggested prompt renders");
    await act(async () => (suggestion as HTMLElement).click());
    const send = [...env.host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? "").toLowerCase().includes("send"));
    assert.ok(send, "send button renders");
    await act(async () => (send as HTMLElement).click());
    await flush(160);
    assert.equal(env.calls(), 1, "first stream call fired");
    assert.ok(env.host.querySelector(".turn-issue"), "contentless recovery renders as a composed issue surface");
    const retry = [...env.host.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === "Try again");
    assert.ok(retry, "Try again is available without a typed failure");
    await act(async () => (retry as HTMLElement).click());
    await flush(160);
    assert.equal(env.calls(), 2, "retry resubmits a degraded contentless turn");
    assert.equal(env.host.querySelectorAll(".user-turn").length, 1, "retry does not duplicate the user turn");
  } finally {
    await act(async () => env.root.unmount());
    env.restore();
  }
});

test("edit action repopulates the composer and resend collapses the replaced turn", async () => {
  const original = "How much cap room did Brooklyn have in July 2025?";
  const edited = "How much cap space can the Nets create in 2026?";
  const env = await boot("thread-edit", [okStream("Original answer"), okStream("Edited answer")]);
  let remount: ReturnType<typeof createRoot> | null = null;
  try {
    await act(async () => env.root.render(<env.ChatView thread="thread-edit" replay={null} onRunDone={() => {}} />));
    await flush();
    const suggestion = [...env.host.querySelectorAll("button")].find((button) => (button.textContent ?? "").includes("cap room did Brooklyn"));
    assert.ok(suggestion, "suggested prompt renders");
    await act(async () => (suggestion as HTMLElement).click());
    const send = [...env.host.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") ?? "").toLowerCase().includes("send"));
    assert.ok(send, "send button renders");
    await act(async () => (send as HTMLElement).click());
    await flush(160);
    assert.equal(env.calls(), 1, "first stream call fired");
    const textarea = env.host.querySelector("textarea") as HTMLTextAreaElement;
    await typeTextarea(env.dom, textarea, "Unrelated draft");
    const edit = [...env.host.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "Edit question");
    assert.ok(edit, "user turn exposes an edit action");
    textarea.setSelectionRange(0, 9);
    act(() => edit.click());
    assert.equal(textarea.value, original, "edit repopulates the composer with the original prompt");
    assert.ok(env.host.textContent?.includes("Editing question"), "composer discloses edit mode");
    act(() => { textarea.dispatchEvent(new env.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await flush();
    assert.equal(textarea.value, "Unrelated draft", "canceling edit restores the previous draft");
    assert.equal(textarea.ownerDocument.activeElement, textarea);
    assert.equal(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd), "Unrelated", "rapid cancellation keeps the selected word");
    await act(async () => (edit as HTMLElement).click());
    await flush();
    await typeTextarea(env.dom, textarea, edited);
    const resend = [...env.host.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "Send message");
    assert.ok(resend, "send button renders");
    await act(async () => (resend as HTMLElement).click());
    await flush(160);
    assert.equal(env.calls(), 2, "edited question resubmits to the stream endpoint");
    assert.deepEqual(env.questions(), [original, edited]);
    const collapsed = env.host.querySelector("details.edited-turn");
    assert.ok(collapsed, "replaced turn remains as a collapsed details row");
    assert.equal(collapsed.hasAttribute("open"), false, "replaced turn starts collapsed");
    assert.ok(collapsed.textContent?.includes(original), "collapsed turn preserves the original question");
    assert.ok(collapsed.textContent?.includes("Original answer"), "collapsed turn preserves the original answer");
    await act(async () => (collapsed.querySelector("summary") as HTMLElement).click());
    assert.equal(collapsed.hasAttribute("open"), true, "collapsed turn expands without losing the original answer");
    await act(async () => (collapsed.querySelector("summary") as HTMLElement).click());
    assert.equal(env.host.querySelectorAll(".conversation > .user-turn-wrap").length, 1, "edited prompt appears once as the active user turn");
    assert.ok(env.host.textContent?.includes("Edited answer"), "replacement answer renders as a new turn");
    await act(async () => env.root.unmount());
    remount = createRoot(env.host);
    await act(async () => remount!.render(<env.ChatView thread="thread-edit" replay={null} onRunDone={() => {}} />));
    await flush(160);
    const restored = env.host.querySelector("details.edited-turn");
    assert.ok(restored, "collapsed edited turn survives a reload");
    assert.ok(restored.textContent?.includes(original), "reloaded collapsed turn keeps the original question");
  } finally {
    if (remount) await act(async () => remount!.unmount());
    else await act(async () => env.root.unmount());
    env.restore();
  }
});

test("reconcileRetryRuns drops retryable turns superseded by an identical-question retry, keeps honest history otherwise", async () => {
  const { reconcileRetryRuns } = await import("./lib/chat-persistence");
  const fail = (q: string) => ({ question: q, snapshot: { failed: { kind: "connection", message: "x" } } as never });
  const ok = (q: string) => ({ question: q, snapshot: { failed: null, text: "answer", artifacts: [] } as never });
  assert.deepEqual(reconcileRetryRuns([fail("a"), ok("a")]).map(r => r.question), ["a"], "failed run superseded by adjacent identical retry is dropped");
  assert.equal(reconcileRetryRuns([fail("a"), ok("a")]).length, 1);
  assert.deepEqual(reconcileRetryRuns([fail("a"), ok("b")]).map(r => r.question), ["a", "b"], "different follow-up question keeps the failure");
  assert.deepEqual(reconcileRetryRuns([ok("a"), fail("b")]).map(r => r.question), ["a", "b"], "trailing failure with no retry survives");
  assert.deepEqual(reconcileRetryRuns([fail("a"), fail("a"), ok("a")]).map(r => r.question), ["a"], "a chain of retries collapses to the final run");
  assert.deepEqual(reconcileRetryRuns([ok("a"), ok("a")]).map(r => r.question), ["a", "a"], "successful duplicates are never collapsed");
  const submission = { blocks: [], omitted: ["compare chart could not render"], followups: [] };
  const degraded = (q: string) => ({
    question: q,
    snapshot: {
      failed: null,
      text: "```json" + JSON.stringify(submission) + "```",
      artifacts: [],
      carry: { verification: "unknown", submission },
    } as never,
  });
  assert.deepEqual(reconcileRetryRuns([degraded("a"), ok("a")]).map(r => r.question), ["a"], "degraded contentless run superseded by its retry is dropped");
  assert.deepEqual(reconcileRetryRuns([degraded("a"), ok("b")]).map(r => r.question), ["a", "b"], "degraded run remains when the next question differs");
});

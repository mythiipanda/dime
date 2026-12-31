import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

let sharedStorage: Storage | null = null;

async function boot(thread: string, options: { modelAvailable?: boolean; runs?: { question: string; answer: string; tables?: unknown[]; suggestions?: string[]; created_at?: string }[] } = {}) {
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
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previousFetch = globalThis.fetch;
  let historyRequests = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes(`/threads/${thread}/runs`)) historyRequests += 1;
    if (url.includes("/models")) return Response.json({ ok: true, models: [{ id: "test:model", label: "Test model", available: options.modelAvailable !== false }], providers: ["test"] });
    if (url.includes("/threads") || url.includes("/runs")) return Response.json({ ok: true, runs: (options.runs ?? []).map(run => ({ tables: [], suggestions: [], created_at: "2026-12-02T00:00:00Z", ...run })), threads: [] });
    return Response.json({ ok: true });
  };
  const { ChatView } = await import("./components/shell/ChatView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  return { dom, host, root, ChatView, historyRequests: () => historyRequests, restore: () => { globalThis.fetch = previousFetch; } };
}

async function flush(ms = 40) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
}

test("unsent drafts survive remount (navigation/reload) and are keyed per thread", async () => {
  const first = await boot("thread-a");
  try {
    await act(async () => first.root.render(<first.ChatView thread="thread-a" replay={null} onRunDone={() => {}} />));
    await flush();
    const suggestion = [...first.host.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("cap room did Brooklyn"));
    assert.ok(suggestion, "suggested prompts render in the empty state");
    const textarea = first.host.querySelector("textarea") as HTMLTextAreaElement;
    assert.ok(textarea, "composer renders");
    sharedStorage!.setItem("dime.chat-draft:thread-a", "How much cap space can the Nets create this summer?");
    await act(async () => first.root.unmount());
    const remount = await boot("thread-a");
    try {
      await act(async () => remount.root.render(<remount.ChatView thread="thread-a" replay={null} onRunDone={() => {}} />));
      await flush();
      assert.equal(remount.dom.window.localStorage.getItem("dime.chat-draft:thread-a")?.includes("Nets create this summer"), true, "draft persisted in storage");
    } finally {
      await act(async () => remount.root.unmount());
      remount.restore();
    }
    await act(async () => first.root.unmount());

    const second = await boot("thread-a");
    try {
      await act(async () => second.root.render(<second.ChatView thread="thread-a" replay={null} onRunDone={() => {}} />));
      await flush();
      const textarea = second.host.querySelector("textarea") as HTMLTextAreaElement | null;
      assert.ok(textarea, "composer renders");
      assert.ok(textarea.value.includes("Nets create this summer"), `draft restored after remount, got "${textarea.value}"`);
    } finally {
      await act(async () => second.root.unmount());
      second.restore();
    }

    const other = await boot("thread-b");
    try {
      await act(async () => other.root.render(<other.ChatView thread="thread-b" replay={null} onRunDone={() => {}} />));
      await flush();
      const textarea = other.host.querySelector("textarea") as HTMLTextAreaElement | null;
      assert.ok(textarea && !textarea.value.includes("Nets create this summer"), "thread-switch does not leak the other thread's draft");
    } finally {
      await act(async () => other.root.unmount());
      other.restore();
    }
  } finally {
    first.restore();
  }
});

test("a known-new thread skips the empty history fetch", async () => {
  const session = await boot("thread-new");
  try {
    await act(async () => session.root.render(<session.ChatView thread="thread-new" replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    assert.equal(session.historyRequests(), 0);
    assert.doesNotMatch(session.host.textContent!, /Loading conversation/);
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("history loading re-engages when the first-run allowance clears", async () => {
  const session = await boot("thread-transition", { runs: [{ question: "Saved question", answer: "Persisted answer" }] });
  try {
    await act(async () => session.root.render(<session.ChatView thread="thread-transition" replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    assert.equal(session.historyRequests(), 0);
    await act(async () => session.root.render(<session.ChatView thread="thread-transition" replay={null} skipHistory={false} onRunDone={() => {}} />));
    await flush();
    assert.equal(session.historyRequests(), 1);
    assert.match(session.host.textContent!, /Saved question/);
    assert.match(session.host.textContent!, /Persisted answer/);
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("reopening a chat with an offline selection does not silently switch to another provider", async () => {
  const thread = "chat-local-provider";
  const session = await boot(thread, { runs: [{ question: "Saved question", answer: "Past result" }] });
  try {
    const { chatModel, rememberChatModel } = await import("./lib/chat-persistence");
    rememberChatModel(thread, "custom:local");
    assert.equal(chatModel("other-thread"), null);
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} onRunDone={() => {}} />));
    await flush(80);
    assert.match(session.host.textContent!, /This chat’s model is unavailable/);
    assert.equal(session.host.querySelector<HTMLButtonElement>(".composer-model")?.textContent, "Choose model");
    assert.equal(session.host.querySelector<HTMLTextAreaElement>("textarea")?.disabled, false);
    assert.equal(session.host.querySelector<HTMLButtonElement>('[aria-label="Send message"]')?.disabled, true);
    const client = localStorage.getItem("dime_client")!;
    try {
      localStorage.setItem("dime_client", "anon:someone-else");
      assert.equal(chatModel(thread), null);
    } finally { localStorage.setItem("dime_client", client); }
    assert.equal(chatModel(thread), "custom:local");
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("blocked composer offers a verifiable example without a model", async () => {
  sharedStorage?.removeItem("dime.chat-draft:thread-offline");
  const session = await boot("thread-offline", { modelAvailable: false });
  try {
    await act(async () => session.root.render(<session.ChatView thread="thread-offline" replay={null} onRunDone={() => {}} />));
    await flush(80);
    assert.match(session.host.textContent!, /until a model provider is connected/);
    assert.equal(session.host.querySelector(".chat-prompt-list"), null);
    const example = session.host.querySelector('[aria-label="Boston payroll example"]');
    assert.match(example?.textContent ?? "", /\$9\.5M below/);
    assert.match(example?.textContent ?? "", /\$1\.7M/);
    const rows = Array.from(example!.querySelectorAll("tbody tr"));
    assert.equal(rows.length, 14);
    assert.deepEqual(rows.filter(row => row.textContent?.includes("Team option")).map(row => row.querySelector("td, th")?.textContent),
      ["Baylor Scheierman", "Neemias Queta", "Jordan Walsh"]);
    assert.equal(example?.querySelector("a")?.getAttribute("href"), "/cap?team=BOS");
    const textarea = session.host.querySelector("textarea") as HTMLTextAreaElement | null;
    assert.ok(textarea, "composer renders");
    assert.equal(textarea.disabled, true, "composer input is visibly disabled while blocked");
    assert.equal(textarea.getAttribute("aria-describedby"), "provider-setup");
    assert.equal(session.host.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.disabled, true);
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("a project using files offers a payroll notebook instead of warehouse links", async () => {
  const session = await boot("thread-payroll", { modelAvailable: false });
  const project = { name: "Offseason", id: "a".repeat(32), created_at: "", updated_at: "", member_thread_ids: [], member_object_ids: [] };
  const index = { current: project, projects: [project], error: "", importsOnly: true, checkingData: false, reload() {}, choose() {}, async save() {} };
  try {
    await act(async () => session.root.render(<session.ChatView thread="thread-payroll" projectIndex={index} replay={null} onRunDone={() => {}} />));
    await flush(80);
    const example = session.host.querySelector('[aria-label="Boston payroll example"]');
    assert.ok(example);
    assert.equal(example.querySelector("a")?.getAttribute("href"), undefined);
    assert.match(example.textContent!, /Create payroll dashboard/);
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("source starters ask about the attached material and keep it selected when drafting", async () => {
  const session = await boot("thread-film");
  const selection = { kind: "source", summary: "Boston at the rim", entities: { source_kind: "film" } };
  try {
    await act(async () => session.root.render(<session.ChatView thread="thread-film" replay={null} selection={selection} onRunDone={() => {}} />));
    await flush(80);
    const starter = session.host.querySelector<HTMLButtonElement>(".chat-prompt button, button.chat-prompt");
    assert.ok(starter);
    assert.equal(starter.textContent, "What should I check on the next play?");
    await act(async () => starter.click());
    assert.equal(session.host.querySelector("textarea")!.value, "What should I check on the next play?");
    assert.match(session.host.textContent!, /Boston at the rim/);
    assert.equal(session.host.querySelector(".chat-prompt-list"), null);
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("starter rows insert without sending, focus the caret at the end and hide once a draft exists", async () => {
  sharedStorage?.removeItem("dime.chat-draft:thread-explicit");
  const session = await boot("thread-explicit");
  try {
    await act(async () => session.root.render(<session.ChatView thread="thread-explicit" replay={null} onRunDone={() => {}} />));
    await flush(80);
    const rows = [...session.host.querySelectorAll(".chat-prompt-row")];
    assert.equal(rows.length, 3, "exactly three starter rows render on an empty composer");
    assert.deepEqual(rows.map(row => row.textContent), [
      "Where did Boston take its shots in 2024-25?",
      "Which Hornets lineups led in net rating in 2024-25?",
      "How much cap room did Brooklyn have in July 2025?",
    ]);
    for (const row of rows) {
      assert.equal(row.querySelector('[aria-label="Send this question"]'), null, "no per-starter send control — the composer is the only place to send");
      assert.equal(row.querySelectorAll("button").length, 1, "each starter row is one plain text action");
    }
    const fill = [...session.host.querySelectorAll("button")].find(button => (button.textContent ?? "").includes("cap room did Brooklyn"));
    assert.ok(fill, "suggested prompt renders");
    let streamRequests = 0;
    const previousFetch = globalThis.fetch;
    const counting = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (String(input).includes("/chat/stream")) streamRequests += 1;
      return counting(input, init);
    };
    await act(async () => fill.click());
    await flush();
    globalThis.fetch = previousFetch;
    const textarea = session.host.querySelector("textarea") as HTMLTextAreaElement;
    assert.equal(textarea.value, "How much cap room did Brooklyn have in July 2025?", `click inserts the exact question, got "${textarea.value}"`);
    assert.equal(streamRequests, 0, "inserting a starter never fires a request");
    assert.equal(session.dom.window.document.activeElement, textarea, "composer keeps focus after insertion");
    assert.equal(textarea.selectionStart, textarea.value.length, "caret lands at the end of the inserted text");
    assert.equal(textarea.selectionEnd, textarea.value.length);
    assert.equal(session.host.querySelectorAll(".chat-prompt-row").length, 0, "starter rows hide once the draft holds text");
    const send = session.host.querySelector<HTMLButtonElement>('[aria-label="Send message"]');
    assert.ok(send && !send.disabled, "the composer send control stays available for the filled draft");
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("attached context stays inside the ordered composer stack in the empty state", async () => {
  const thread = "thread-context-order";
  const session = await boot(thread);
  try {
    const { createWorkflowDraft } = await import("./lib/workflow-drafts");
    createWorkflowDraft(thread, "Ask Dime about this trade", {
      kind: "trade",
      summary: "MIA trade scenario",
      entities: { teams: ["MIA"] },
    });
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} onRunDone={() => {}} />));
    await flush();
    const stack = session.host.querySelector(".chat-empty > .composer-stack");
    assert.ok(stack, "context and prompt bar share one direct flex item in the empty state");
    assert.deepEqual([...stack.children].map(child => child.className), ["composer-context", "prompt-bar"]);
    assert.equal(session.host.querySelector(".chat-empty > .composer-context"), null, "context cannot leapfrog the ordered prompt stack");
  } finally {
    await act(async () => session.root.unmount());
    session.restore();
  }
});

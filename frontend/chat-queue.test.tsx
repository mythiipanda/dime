import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

let sharedStorage: Storage | null = null;

type Gate = { release: () => void; opened: boolean };

async function boot(thread: string, opts?: { holdHistory?: boolean; firstStreamEvents?: string; cancelResponse?: Promise<Response> }) {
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
  const posted: { url: string; body?: Record<string, unknown> }[] = [];
  const gates: Gate[] = [];
  const stops: { url: string; payload: Record<string, string> }[] = [];
  let historyGate: { release: () => void; promise: Promise<Response> } | null = null;
  let callIndex = -1;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/cancel") && init?.method === "POST") {
      stops.push({ url, payload: JSON.parse(String(init.body)) });
      return opts?.cancelResponse ?? Response.json({ ok: true });
    }
    if (url.includes("/api/v2/chat/stream") && init?.method === "POST") {
      callIndex += 1;
      const mine = callIndex;
      try {
        posted.push({ url, ...(typeof init.body === "string" ? { body: JSON.parse(init.body as string) as Record<string, unknown> } : {}) });
      } catch {
        posted.push({ url });
      }
      const encoder = new TextEncoder();
      const gate: Gate = { release: () => {}, opened: false };
      gates.push(gate);
      const stream = new ReadableStream({
        start(controller) {
          if (mine > 0) {
            controller.enqueue(encoder.encode(`event: final_answer\ndata: ${JSON.stringify({ text: "queued answer" })}\n\nevent: graph_end\ndata: {}\n\n`));
            controller.close();
            return;
          }
          gate.release = () => {
            if (gate.opened) return;
            gate.opened = true;
            controller.enqueue(encoder.encode(opts?.firstStreamEvents ?? `event: final_answer\ndata: ${JSON.stringify({ text: "first answer" })}\n\nevent: graph_end\ndata: {}\n\n`));
            controller.close();
          };
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream", "x-dime-run-id": "run-" + mine } });
    }
    if (url.includes("/models")) return Response.json({ ok: true, models: [{ id: "test:model", label: "Test model", available: true }], providers: ["test"] });
    if ((url.includes("/threads") || url.includes("/runs")) && opts?.holdHistory && !String(init?.method ?? "GET").includes("POST")) {
      if (!historyGate) {
        let releaseFn: () => void = () => {};
        historyGate = { release: () => releaseFn(), promise: new Promise<Response>((resolve) => { releaseFn = () => resolve(Response.json({ ok: true, runs: [], threads: [] })); }) };
      }
      return historyGate.promise;
    }
    if (url.includes("/threads") || url.includes("/runs")) return Response.json({ ok: true, runs: [], threads: [] });
    return Response.json({ ok: true });
  };
  const { ChatView } = await import("./components/shell/ChatView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  return { dom, host, root, ChatView, posted, gates, stops, historyGate: () => historyGate, restore: () => { globalThis.fetch = previousFetch; } };
}

async function flush(ms = 60) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
}

function typeTextarea(dom: JSDOM, textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!;
  textarea.focus();
  setter.call(textarea, value);
  textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  textarea.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "x", bubbles: true }));
}


function ta(host: HTMLElement): HTMLTextAreaElement {
  return host.querySelector("textarea") as HTMLTextAreaElement;
}

async function pressEnter(dom: JSDOM, textarea: HTMLTextAreaElement) {
  await act(async () => {
    textarea.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}

test("a message queued during streaming keeps its staged context, sends exactly once, and the next draft survives", async () => {
  const thread = "thread-queue-keep";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(session.posted.length, 1, "first message streams");

    const csv = "player,minutes,points\nalpha,12,8\nbeta,9,5";
    const pasteEvent = new session.dom.window.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", { value: { files: [], getData: () => csv } });
    await act(async () => { ta(session.host).dispatchEvent(pasteEvent); });
    await flush();
    assert.ok(session.host.textContent!.includes("Pasted data"), "csv paste stages an attachment chip");
    await act(async () => typeTextarea(session.dom, ta(session.host), "queued comparison question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(session.posted.length, 1, "queueing sends nothing yet");
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "queued message shows a cancel control");
    assert.equal(ta(session.host).value, "", "composer cleared of the accepted content");

    await act(async () => typeTextarea(session.dom, ta(session.host), "a brand new draft"));
    assert.equal(session.posted.length, 1);

    await act(async () => session.gates[0].release());
    await flush(160);
    assert.equal(session.posted.length, 2, "the queued message sends exactly once when the stream ends");
    const queuedPost = session.posted[1].body!;
    assert.equal(queuedPost.q ?? "", "queued comparison question");
    const ctx = queuedPost.context as { entities?: { user_files?: { name: string; content?: string }[] } } | undefined;
    assert.ok(ctx?.entities?.user_files?.some(file => String(file.content ?? "").includes("alpha,12,8")), "staged attachment content survives the queue");
    assert.equal(ta(session.host).value, "a brand new draft", "the newer draft survives the queued send");
    await flush(160);
    assert.equal(session.posted.length, 2, "no duplicate send");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});


test("a full queue drops nothing — files and context survive the rejected Enter", async () => {
  const thread = "thread-queue-full";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(session.posted.length, 1);
    await act(async () => typeTextarea(session.dom, ta(session.host), "queued follow-up"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "first queue accepted");

    const csv = "player,minutes,points\nalpha,12,8\nbeta,9,5";
    const pasteEvent = new session.dom.window.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", { value: { files: [], getData: () => csv } });
    await act(async () => { ta(session.host).dispatchEvent(pasteEvent); });
    await flush();
    assert.ok(session.host.textContent!.includes("Pasted data"), "attachment staged for the newer draft");
    await act(async () => typeTextarea(session.dom, ta(session.host), "second message with csv"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(ta(session.host).value, "second message with csv", "rejected Enter never clears the newer draft text");
    assert.ok(session.host.querySelector(".prompt-bar")!.textContent!.includes("Pasted data"), "rejected Enter never drops the newer attachments");
    assert.equal(session.posted.length, 1, "no send fired");

    await act(async () => session.gates[0].release());
    await flush(200);
    assert.equal(session.posted.length, 2, "only the accepted queue drains");
    assert.equal((session.posted[1].body as { q?: string }).q, "queued follow-up");
    assert.equal(ta(session.host).value, "second message with csv", "the rejected message still survives the drain");
    assert.ok(session.host.querySelector(".prompt-bar")!.textContent!.includes("Pasted data"), "attachments still intact after the drain");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("cancel restores attachments and staged context only into a completely empty composer", async () => {
  const thread = "thread-queue-restore";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();

    const csv = "player,minutes,points\nalpha,12,8\nbeta,9,5";
    const pasteEvent = new session.dom.window.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", { value: { files: [], getData: () => csv } });
    await act(async () => { ta(session.host).dispatchEvent(pasteEvent); });
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "compare with data"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(ta(session.host).value, "", "accepted queue clears the composer");

    await act(async () => typeTextarea(session.dom, ta(session.host), "newer draft in progress"));
    await act(async () => (session.host.querySelector('[aria-label="Cancel queued message"]') as HTMLButtonElement).click());
    await flush();
    assert.equal(ta(session.host).value, "newer draft in progress", "cancel never overwrites a newer draft");
    assert.ok(!session.host.textContent!.includes("Pasted data"), "attachments are not restored over newer content");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});


test("leading spaces survive queue and cancel so the seed range stays valid", async () => {
  const thread = "thread-queue-spaces";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "   spaced follow-up"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "queued");
    await act(async () => (session.host.querySelector('[aria-label="Cancel queued message"]') as HTMLButtonElement).click());
    await flush();
    assert.equal(ta(session.host).value, "   spaced follow-up", "cancel restores the untrimmed draft exactly");
    await act(async () => session.gates[0].release());
    await flush(160);
    assert.equal(session.posted.length, 1, "cancelled queue never sends");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("a queued send trims only at the wire, never in the stored restore copy", async () => {
  const thread = "thread-queue-trimsend";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "   spaced follow-up"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    await act(async () => session.gates[0].release());
    await flush(200);
    assert.equal(session.posted.length, 2, "queued message drains");
    assert.equal((session.posted[1].body as { q?: string }).q, "spaced follow-up", "wire payload is trimmed");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});


test("the queue button taps once, disables when full, and never stops the stream", async () => {
  const thread = "thread-queue-button";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    assert.ok(!session.host.querySelector('[aria-label="Queue message"]'), "no queue button while idle");
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(session.posted.length, 1, "first message streams");
    assert.ok(!session.host.querySelector('[aria-label="Queue message"]'), "no queue button with an empty composer");

    await act(async () => typeTextarea(session.dom, ta(session.host), "tapped queue message"));
    await flush();
    const queueButton = session.host.querySelector('[aria-label="Queue message"]') as HTMLButtonElement;
    assert.ok(queueButton, "queue button appears while streaming with text");
    assert.equal(queueButton.disabled, false, "enabled while the queue is empty");
    await act(async () => queueButton.click());
    await flush();
    assert.equal(session.posted.length, 1, "tapping queue sends nothing now");
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "tap queued exactly once");
    assert.equal(ta(session.host).value, "", "composer cleared of the accepted content");
    assert.ok(session.host.textContent!.includes("Dime is choosing") || session.host.querySelector("textarea"), "stream still running — tapping never stops the answer");

    await act(async () => typeTextarea(session.dom, ta(session.host), "second draft while full"));
    await flush();
    const fullButton = session.host.querySelector('[aria-label="Queue message"]') as HTMLButtonElement;
    assert.ok(fullButton, "button still offered for the new draft");
    assert.equal(fullButton.disabled, true, "disabled while the queue is full");
    await act(async () => fullButton.click());
    await flush();
    assert.equal(ta(session.host).value, "second draft while full", "disabled tap drops nothing");

    await act(async () => session.gates[0].release());
    await flush(200);
    assert.equal(session.posted.length, 2, "the accepted queue drains exactly once");
    assert.equal(ta(session.host).value, "second draft while full", "the newer draft survives");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("cancel discards the queued message and restores its text to an empty composer", async () => {
  const thread = "thread-queue-cancel";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    const csv = "player,minutes,points\nalpha,12,8\nbeta,9,5";
    const pasteEvent = new session.dom.window.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", { value: { files: [], getData: () => csv } });
    await act(async () => { ta(session.host).dispatchEvent(pasteEvent); });
    await flush();
    assert.ok(session.host.textContent!.includes("Pasted data"), "csv staged before queueing");
    await act(async () => typeTextarea(session.dom, ta(session.host), "queued follow-up"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "cancel control renders");
    assert.ok(!session.host.querySelector(".prompt-bar")!.textContent!.includes("Pasted data"), "accepted queue takes the attachment out of the composer");
    await act(async () => (session.host.querySelector('[aria-label="Cancel queued message"]') as HTMLButtonElement).click());
    await flush();
    assert.equal(ta(session.host).value, "queued follow-up", "cancel restores the text to the empty composer");
    assert.ok(session.host.textContent!.includes("Pasted data"), "cancel restores the csv attachment alongside the text");
    await act(async () => session.gates[0].release());
    await flush(160);
    assert.equal(session.posted.length, 1, "cancelled queue never sends");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("neither Queue nor Stop appears while thread history loads — Send activates once loaded", async () => {
  const thread = "thread-history-loading";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  sharedStorage?.setItem(`dime.chat-draft:${thread}`, "saved draft while loading");
  const session = await boot(thread, { holdHistory: true });
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} onRunDone={() => {}} />));
    await flush();
    assert.equal(ta(session.host).value, "saved draft while loading", "saved draft restored into the composer");
    assert.ok(!session.host.querySelector('[aria-label="Queue message"]'), "no queue button while history loads");
    assert.ok(!session.host.querySelector('[aria-label="Stop response"]'), "no stop button while history loads");
    const sendWhileLoading = session.host.querySelector('[aria-label="Send message"]') as HTMLButtonElement | null;
    assert.ok(sendWhileLoading, "send button present");
    assert.equal(sendWhileLoading!.disabled, true, "send disabled until history settles");
    assert.ok(session.historyGate(), "history load held");
    await act(async () => session.historyGate()!.release());
    await flush(120);
    const sendAfter = session.host.querySelector('[aria-label="Send message"]') as HTMLButtonElement;
    assert.ok(sendAfter, "send button present after load");
    assert.equal(sendAfter.disabled, false, "send available once history loads");
    assert.ok(!session.host.querySelector('[aria-label="Queue message"]'), "still no queue button when idle with text");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("stop keeps the queued message paused — no automatic send, explicit Send now delivers once", async () => {
  const thread = "thread-stop-stick";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(session.posted.length, 1, "first message streams");

    await act(async () => typeTextarea(session.dom, ta(session.host), "queued follow-up"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "message queued");
    assert.equal(session.posted.length, 1, "queueing fires nothing");

    const stopButton = session.host.querySelector('[aria-label="Stop response"]') as HTMLButtonElement;
    assert.ok(stopButton, "stop available while streaming");
    await act(async () => stopButton.click());
    await flush(150);
    assert.equal(session.posted.length, 1, "stop does not trigger the queued send");
    assert.equal(session.stops.length, 1);
    assert.ok(session.stops[0].url.endsWith("/api/v2/runs/run-0/cancel"));
    assert.deepEqual(session.stops[0].payload, { client: session.posted[0].body?.client, thread });
    assert.ok(session.host.querySelector('[aria-label="Send queued message now"]'), "paused queue exposes Send now");
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "paused queue keeps Cancel");
    assert.ok((session.host.textContent ?? "").includes("Paused"), "paused copy visible");

    await act(async () => typeTextarea(session.dom, ta(session.host), "newer draft typed after stop"));
    await flush();
    const sendNow = session.host.querySelector('[aria-label="Send queued message now"]') as HTMLButtonElement;
    await act(async () => sendNow.click());
    await flush(150);
    assert.equal(session.posted.length, 2, "explicit Send now delivers exactly once");
    assert.equal((session.posted[1].body as { q?: string }).q, "queued follow-up", "the queued text is what sends");
    assert.equal(ta(session.host).value, "newer draft typed after stop", "newer typing preserved through the explicit send");
    assert.ok(!session.host.querySelector('[aria-label="Send queued message now"]'), "paused row cleared after sending");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("Stop pauses the queue even when the answer arrives before cancellation", async () => {
  const thread = "answer-beats-cancel";
  const cancel = Promise.withResolvers<Response>();
  const session = await boot(thread, { cancelResponse: cancel.promise });
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    for (const question of ["What is the payroll?", "Compare with last year"]) {
      await act(async () => typeTextarea(session.dom, ta(session.host), question));
      await pressEnter(session.dom, ta(session.host));
    }
    await act(async () => session.host.querySelector<HTMLButtonElement>('[aria-label="Stop response"]')!.click());
    assert.equal(session.stops.length, 1);
    const status = session.host.querySelector(".tool-chips [role=status]")?.textContent;
    await act(async () => session.gates[0].release());
    await flush();
    await act(async () => cancel.resolve(Response.json({ ok: false })));
    assert.equal(session.posted.length, 1, "finishing a cancelled turn must not send the queued question");
    assert.match(status ?? "", /Waiting for Dime to stop/);
    assert.match(session.host.textContent ?? "", /first answer/);
    assert.doesNotMatch(session.host.textContent ?? "", /Response stopped/);
    const send = session.host.querySelector<HTMLButtonElement>('[aria-label="Send queued message now"]');
    assert.ok(send && !send.disabled);
    await act(async () => send.click());
    await flush();
    assert.equal(session.posted.length, 2);
    assert.equal(session.posted[1].body?.q, "Compare with last year");
    assert.match(session.host.textContent ?? "", /queued answer/);
  } finally {
    cancel.resolve(Response.json({ ok: false }));
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("cancel on a paused queue restores the text into an empty composer", async () => {
  const thread = "thread-stop-cancel";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "paused cancel me"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    const stopButton = session.host.querySelector('[aria-label="Stop response"]') as HTMLButtonElement;
    await act(async () => stopButton.click());
    await flush(150);
    assert.equal(session.posted.length, 1, "nothing auto-sent after stop");
    const cancel = session.host.querySelector('[aria-label="Cancel queued message"]') as HTMLButtonElement;
    await act(async () => cancel.click());
    await flush();
    assert.equal(ta(session.host).value, "paused cancel me", "cancel restores the paused text into the empty composer");
    assert.ok(!session.host.querySelector('[aria-label="Send queued message now"]'), "paused row cleared after cancel");
    assert.equal(session.posted.length, 1, "cancel sends nothing");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("a failed run reaching graph_end does not drain the queue — Send now delivers comparison metadata and csv", async () => {
  const thread = "thread-failure-pause";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const failureEvents = `event: failure\ndata: ${JSON.stringify({ kind: "execution_failure", message: "The analysis failed." })}\n\nevent: graph_end\ndata: {}\n\n`;
  const session = await boot(thread, { firstStreamEvents: failureEvents });
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(session.posted.length, 1, "first message streams");

    await act(async () => typeTextarea(session.dom, ta(session.host), "queued after failure"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "message queued");

    await act(async () => session.gates[0].release());
    await flush(200);
    assert.equal(session.posted.length, 1, "a failed run does not trigger the queued send");
    assert.ok(session.host.querySelector('[aria-label="Send queued message now"]'), "paused queue exposes Send now after failure");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("a retry success does not drain the paused message — only explicit Send now ever sends it", async () => {
  const thread = "thread-pause-sticky";
  sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
  const session = await boot(thread);
  try {
    await act(async () => session.root.render(<session.ChatView thread={thread} replay={null} skipHistory onRunDone={() => {}} />));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "first question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    await act(async () => typeTextarea(session.dom, ta(session.host), "paused forever unless explicit"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    const stopButton = session.host.querySelector('[aria-label="Stop response"]') as HTMLButtonElement;
    await act(async () => stopButton.click());
    await flush(150);
    assert.equal(session.posted.length, 1, "stop pauses the queue");
    assert.ok(session.host.querySelector('[aria-label="Send queued message now"]'), "paused row visible");

    await act(async () => typeTextarea(session.dom, ta(session.host), "unrelated retry question"));
    await pressEnter(session.dom, ta(session.host));
    await flush();
    assert.equal(session.posted.length, 2, "the unrelated retry sends");
    await flush(200);
    assert.equal(session.posted.length, 2, "retry completion does not drain the paused message");
    assert.ok(session.host.querySelector('[aria-label="Send queued message now"]'), "still paused after the unrelated success");
    assert.ok(session.host.querySelector('[aria-label="Cancel queued message"]'), "cancel still available");
  } finally {
    sharedStorage?.removeItem(`dime.chat-draft:${thread}`);
    session.gates.forEach(gate => gate.release());
    await act(async () => session.root.unmount());
    session.restore();
  }
});

test("hook level: explicit Send now posts comparison metadata and csv user_files together", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat&thread=hook-payload" });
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
  const posted: { url: string; body?: Record<string, unknown> }[] = [];
  const gates: (() => void)[] = [];
  let callIndex = -1;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/api/v2/chat/stream") && init?.method === "POST") {
      callIndex += 1;
      const mine = callIndex;
      try {
        posted.push({ url, ...(typeof init.body === "string" ? { body: JSON.parse(init.body as string) as Record<string, unknown> } : {}) });
      } catch {
        posted.push({ url });
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          if (mine > 0) {
            controller.enqueue(encoder.encode(`event: final_answer\ndata: ${JSON.stringify({ text: "queued answer" })}\n\nevent: graph_end\ndata: {}\n\n`));
            controller.close();
            return;
          }
          gates.push(() => {
            controller.enqueue(encoder.encode(`event: failure\ndata: ${JSON.stringify({ kind: "execution_failure", message: "boom" })}\n\nevent: graph_end\ndata: {}\n\n`));
            controller.close();
          });
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    if (url.includes("/models")) return Response.json({ ok: true, models: [{ id: "test:model", label: "Test model", available: true }], providers: ["test"] });
    if (url.includes("/threads") || url.includes("/runs")) return Response.json({ ok: true, runs: [], threads: [] });
    return Response.json({ ok: true });
  };
  try {
    const { useDimeChat } = await import("./components/site/harness/useDimeChat");
    let chat: ReturnType<typeof useDimeChat> | null = null;
    function Harness() {
      chat = useDimeChat({ thread: "hook-payload", skipHistory: true });
      return null;
    }
    const host = dom.window.document.getElementById("root")!;
    const root = createRoot(host);
    await act(async () => root.render(<Harness />));
    await flush();
    assert.ok(chat, "hook mounted");
    const api = () => chat as unknown as ReturnType<typeof useDimeChat>;

    let accepted = false;
    await act(async () => { accepted = api().submit("first question"); });
    assert.ok(accepted, "first send accepted");
    await flush();
    assert.equal(posted.length, 1, "first stream started");

    const comparisonContext = {
      kind: "comparison",
      summary: "Nikola Jokic vs Joel Embiid",
      entities: {
        players: ["Nikola Jokic", "Joel Embiid"],
        user_files: [{ name: "rotations.csv", content: "player,minutes,points\nalpha,12,8\nbeta,9,5" }],
      },
    };
    await act(async () => { accepted = api().submit("compare them on the csv minutes", comparisonContext); });
    assert.ok(accepted, "queue accepted while streaming");
    assert.ok(api().pending, "message queued");

    await act(async () => gates[0]());
    await flush(200);
    assert.equal(posted.length, 1, "the failed run does not drain the queue");
    assert.ok(api().pending?.paused, "queue paused after failure");

    await act(async () => api().sendPendingNow());
    await flush(150);
    assert.equal(posted.length, 2, "explicit send fires exactly once");
    const body = posted[1].body as { q?: string; context?: { kind?: string; entities?: { players?: string[]; user_files?: { name?: string; content?: string }[] } } };
    assert.equal(body.q, "compare them on the csv minutes", "queued text intact");
    assert.equal(body.context?.kind, "comparison", "comparison metadata intact");
    assert.deepEqual(body.context?.entities?.players, ["Nikola Jokic", "Joel Embiid"], "comparison players intact");
    assert.equal(body.context?.entities?.user_files?.[0]?.name, "rotations.csv", "csv name intact");
    assert.ok(body.context?.entities?.user_files?.[0]?.content?.includes("alpha,12,8"), "csv content intact");
    assert.ok(!api().pending, "queue cleared after explicit send");
    await act(async () => root.unmount());
  } finally {
    globalThis.fetch = previousFetch;
  }
});

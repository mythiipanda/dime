import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

test("thread share control mints a read-only thread grant link", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat&thread=thread-1" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { ThreadShareControl } = await import("./components/shell/ThreadShareControl");
  const previous = globalThis.fetch;
  const requests: { kind?: string; payload?: unknown; title?: string }[] = [];
  globalThis.fetch = async (input, init) => {
    assert.match(String(input), /\/api\/objects$/);
    requests.push(JSON.parse(String(init?.body ?? "{}")));
    return Response.json({ object_id: "obj-" + "a".repeat(32), read_token: `read-token-${requests.length}`, owner_token: "owner-token-123" });
  };
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ThreadShareControl thread="thread-1" title="Trade impact analysis" turns={2} />));
    const trigger = host.querySelector('button[aria-label="Share conversation"]') as HTMLButtonElement | null;
    assert.ok(trigger);
    await act(async () => trigger.click());
    const create = [...dom.window.document.querySelectorAll("button")].find(button => button.textContent === "Create share link") as HTMLButtonElement | undefined;
    assert.ok(create);
    await act(async () => create.click());
    assert.deepEqual(requests, [{ kind: "thread_grant", title: "Trade impact analysis", payload: { thread: "thread-1" } }]);
    const link = dom.window.document.querySelector('input[aria-label="share link"]') as HTMLInputElement | null;
    assert.equal(link?.value, "http://localhost/s/read-token-1");
    assert.match(dom.window.document.body.textContent!, /Anyone with this link can read a snapshot of the thread/);
    assert.equal([...dom.window.document.querySelectorAll("button")].some(button => button.textContent === "Create fresh link"), false);
    await act(async () => root.render(<ThreadShareControl thread="thread-1" title="Trade impact analysis" turns={4} />));
    const fresh = [...dom.window.document.querySelectorAll("button")].find(button => button.textContent === "Create fresh link") as HTMLButtonElement | undefined;
    assert.ok(fresh);
    await act(async () => fresh.click());
    assert.equal(requests.length, 2);
    assert.equal((dom.window.document.querySelector('input[aria-label="share link"]') as HTMLInputElement | null)?.value, "http://localhost/s/read-token-2");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});

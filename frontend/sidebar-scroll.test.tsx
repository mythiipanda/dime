import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { SidebarNav } from "./components/ds/SidebarNav";

type ScrollCall = { target: Element; behavior: ScrollBehavior | undefined; block: ScrollLogicalPosition | undefined };

function installDom(url = "http://localhost") {
  const dom = new JSDOM("<div id='root'></div>", { url });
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
  return dom;
}

function installScrollStub(dom: JSDOM): ScrollCall[] {
  const calls: ScrollCall[] = [];
  dom.window.Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: ScrollIntoViewOptions | boolean) {
    calls.push({
      target: this,
      behavior: typeof options === "object" && options ? options.behavior : undefined,
      block: typeof options === "object" && options ? options.block : undefined,
    });
  };
  return calls;
}

const items = [{ id: "chat", label: "Ask", icon: <span /> }];

function buildRecents(count: number, prefix = "t") {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    label: `Conversation ${prefix} ${index}`,
    updated: new Date(Date.UTC(2026, 11, 12 - index, 10)).toISOString(),
  }));
}

function renderSidebar(root: ReturnType<typeof createRoot>, props: Partial<React.ComponentProps<typeof SidebarNav>>) {
  return act(async () => root.render(<SidebarNav
    workspace="Dime"
    items={items}
    activeNav="chat"
    recents={buildRecents(24)}
    activeThread="t-20"
    onNavigate={() => {}}
    onNewChat={() => {}}
    onPick={() => {}}
    {...props}
  />));
}

test("the reveal scrolls the pinned section container when the active row lives in pinned", async () => {
  const dom = installDom();
  const calls = installScrollStub(dom);
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await renderSidebar(root, { pinned: ["t-20", "t-21", "t-22", "t-23"] });
    const pinnedList = host.querySelector('[aria-label="Pinned conversations"]');
    assert.ok(pinnedList, "the pinned region renders");
    const activeRow = pinnedList.querySelector('[aria-current="page"]');
    assert.ok(activeRow, "the active row lives in the pinned region");
    const hit = calls.find(call => call.target === activeRow);
    assert.ok(hit, "the reveal scrolls the active row into view");
    assert.equal(hit.behavior, "instant", "restoring a pinned chat must not animate through the list");
    assert.equal(hit.block, "nearest", "the reveal uses nearest-edge scrolling");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("the reveal scrolls the chats container when the active row lives in chats", async () => {
  const dom = installDom();
  const calls = installScrollStub(dom);
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await renderSidebar(root, {});
    const chatsList = host.querySelector('[aria-label="Recent conversations"]');
    assert.ok(chatsList, "the chats region renders");
    const activeRow = chatsList.querySelector('[aria-current="page"]');
    assert.ok(activeRow, "the active row lives in the chats region");
    assert.ok(calls.some(call => call.target === activeRow && call.behavior === "instant"), "the recent chat is visible immediately");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("pinning and unpinning the active row re-runs the reveal", async () => {
  const dom = installDom();
  const calls = installScrollStub(dom);
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await renderSidebar(root, {});
    const before = calls.length;
    await renderSidebar(root, { pinned: ["t-20"] });
    assert.ok(calls.length > before, "the pin transition re-runs the reveal");
    const pinnedRow = host.querySelector('[aria-label="Pinned conversations"] [aria-current="page"]');
    assert.ok(pinnedRow, "the active row moved into the pinned region");
    const unpinCount = calls.length;
    await renderSidebar(root, { pinned: [] });
    assert.ok(calls.length > unpinCount, "the unpin transition re-runs the reveal");
    assert.ok(host.querySelector('[aria-label="Recent conversations"] [aria-current="page"]'), "the active row moved back into chats");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("reopening the phone drawer re-runs the reveal", async () => {
  const dom = installDom();
  const calls = installScrollStub(dom);
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await renderSidebar(root, { mobileOpen: true });
    const opened = calls.length;
    assert.ok(opened > 0, "the reveal runs while the drawer is open");
    await renderSidebar(root, { mobileOpen: false });
    await renderSidebar(root, { mobileOpen: true });
    assert.ok(calls.length > opened + 1, "closing and reopening the drawer re-runs the reveal");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("reduced motion scrolls instantly instead of smooth", async () => {
  const dom = installDom();
  const calls = installScrollStub(dom);
  dom.window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as typeof dom.window.matchMedia;
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await renderSidebar(root, {});
    assert.ok(calls.length > 0, "the reveal still runs under reduced motion");
    assert.ok(calls.every(call => call.behavior === "instant"), "reduced motion uses instant scrolling");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("the reveal never reorders list content", async () => {
  const dom = installDom();
  installScrollStub(dom);
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    const recents = buildRecents(24);
    await renderSidebar(root, { recents });
    const region = host.querySelector('[aria-label="Recent conversations"]')!;
    const titles = [...region.querySelectorAll("button[title]")].map(row => row.getAttribute("title"));
    const expected = recents.slice(0, 10).map(row => row.label);
    expected.push(recents[20].label);
    assert.deepEqual(titles, expected, "history order is preserved with the active row appended beyond the cap");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

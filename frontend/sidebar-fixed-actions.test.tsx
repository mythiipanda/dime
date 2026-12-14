import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { SidebarNav } from "./components/ds/SidebarNav";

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

const items = [
  { id: "chat", label: "Ask", icon: <span /> },
  { id: "cap", label: "Cap", group: "Cap & roster", icon: <span /> },
];

async function render(host: HTMLElement, root: ReturnType<typeof createRoot>, props: Partial<React.ComponentProps<typeof SidebarNav>> = {}) {
  await act(async () => root.render(<SidebarNav
    workspace="Dime"
    items={items}
    activeNav="chat"
    recents={[
      { id: "t-alpha", label: "Alpha rotation", updated: "2026-12-12T10:00:00Z" },
      { id: "t-beta", label: "Beta cap sheet", updated: "2026-12-11T10:00:00Z" },
    ]}
    activeThread="t-alpha"
    onNavigate={() => {}}
    onNewChat={() => {}}
    onPick={() => {}}
    {...props}
  />));
}

test("New chat and Search chats render as fixed chrome outside the scrolling navigation", async () => {
  const dom = installDom();
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await render(host, root);
    const fixed = host.querySelector(".sidebar-fixed-actions");
    const nav = host.querySelector(".sidebar-nav-scroll");
    assert.ok(fixed, "the fixed actions render in the expanded sidebar");
    assert.ok(nav, "the scrolling navigation renders");
    assert.equal(nav.contains(fixed), false, "fixed chrome is not inside the scrolling region");
    assert.equal(host.querySelector('nav[aria-label="Main navigation"]')?.contains(fixed), true, "fixed chrome remains inside the navigation landmark");
    assert.equal(fixed.nextElementSibling, nav, "fixed chrome sits directly above the scrolling region");
    assert.ok(fixed.querySelector("button")?.textContent?.includes("New chat"), "New chat stays in the fixed chrome");
    assert.ok(fixed.querySelector('[aria-label="Search chats"]'), "Search chats stays in the fixed chrome");
    assert.equal(nav.querySelector('[aria-label="Search chats"]'), null, "the search input left the scrolling region");
    assert.equal([...nav.querySelectorAll("button")].some(button => button.textContent === "New chat"), false, "the New chat button left the scrolling region");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("the fixed search field still filters conversation rows", async () => {
  const dom = installDom();
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await render(host, root);
    const search = host.querySelector<HTMLInputElement>('[aria-label="Search chats"]');
    assert.ok(search, "the search field renders");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(search, "beta");
      search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    assert.equal(host.querySelector('[aria-label="Recent conversations"]')?.textContent?.includes("Beta cap sheet"), true, "the matching row remains");
    assert.equal(host.querySelector('[aria-label="Recent conversations"]')?.textContent?.includes("Alpha rotation"), false, "the nonmatching row is filtered");
    assert.equal(host.querySelector(".sidebar-nav-scroll")?.contains(search), false, "the active search field remains fixed outside the scrolling region");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("the collapsed rail keeps its compact New chat action without rendering expanded fixed chrome", async () => {
  const dom = installDom();
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await render(host, root, { defaultCollapsed: true });
    assert.equal(host.querySelector(".sidebar-fixed-actions"), null, "expanded fixed chrome stays out of the collapsed rail");
    assert.ok(host.querySelector('[aria-label="New chat"]'), "the compact New chat action remains available");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

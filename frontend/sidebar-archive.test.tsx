import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { SidebarNav } from "./components/ds/SidebarNav";
import { LibraryView } from "./components/shell/WorkspaceViews";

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

test("sidebar rows expose an archive action through the row menu only when the handler is wired", async () => {
  const dom = installDom();
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const recents = [
    { id: "t-1", label: "First conversation", updated: "2026-12-12T10:00:00Z" },
    { id: "t-2", label: "Second conversation", updated: "2026-12-11T10:00:00Z" },
  ];
  const items = [{ id: "chat", label: "Ask", icon: <span /> }];
  let archived = "";
  try {
    await act(async () => root.render(<SidebarNav workspace="Dime" items={items} activeNav="chat" recents={recents} activeThread="t-1" onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} />));
    assert.equal(host.querySelector(".sidebar-row-menu"), null, "no row menu without the archive handler");
    await act(async () => root.render(<SidebarNav workspace="Dime" items={items} activeNav="chat" recents={recents} activeThread="t-1" onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} onArchive={id => { archived = id; }} />));
    const trigger = host.querySelector<HTMLButtonElement>('.sidebar-row-menu button[aria-label="Actions for Second conversation"]');
    assert.ok(trigger, "the row menu trigger is labelled for the conversation");
    assert.equal(host.querySelectorAll(".sidebar-row-menu button").length, 2, "every conversation row exposes the menu");
    await act(async () => trigger.click());
    const archiveItem = [...dom.window.document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Archive");
    assert.ok(archiveItem, "the menu lists an Archive action");
    await act(async () => archiveItem.click());
    assert.equal(archived, "t-2", "archiving targets the menu row, not the active thread");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("library archived view lists archived threads, searches body text server-side and restores", async () => {
  const dom = installDom();
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const archivedThread = {
    id: "t-arch",
    title: "Stealth taxation window",
    updated: "2026-12-01T10:10:00Z",
    turns: 6,
    archived: true,
    archived_at: "2026-12-12T09:00:00Z",
  };
  const requests: string[] = [];
  const patches: { url: string; body: string }[] = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push(url);
    if (init?.method === "PATCH") {
      patches.push({ url, body: String(init.body) });
      return Response.json({ ok: true, archived: false, thread: archivedThread });
    }
    if (url.includes("/api/objects")) return Response.json({ objects: [] });
    if (url.includes("/integrations")) return Response.json({ sources: [] });
    if (url.includes("archived=only") && url.includes("query=stealth")) {
      return Response.json({ threads: [{ ...archivedThread, match: { excerpt: "covering the stealth taxation window", excerpt_start: 13, excerpt_end: 36, turn: 1, role: "human" } }] });
    }
    if (url.includes("archived=only")) return Response.json({ threads: [archivedThread, { ...archivedThread, title: "Draft research", id: "draft-thread" }] });
    if (url.includes("/api/threads")) return Response.json({ threads: [] });
    return Response.json({}, { status: 404 });
  };
  let opened = "";
  try {
    const current = { id: "f".repeat(32), name: "Tax", member_object_ids: [], member_thread_ids: [archivedThread.id], created_at: "2026-01-01", updated_at: "2026-01-01" };
    const other = { ...current, name: "Draft", id: "a".repeat(32), member_thread_ids: ["draft-thread"] };
    const index = { current, projects: [other, current], error: "", reload() {} };
    await act(async () => root.render(<LibraryView index={index} onThread={id => { opened = id; }} />));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    const archivedTab = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Archived");
    assert.ok(archivedTab, "the library filters include an Archived view");
    await act(async () => archivedTab.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.match(host.textContent ?? "", /Stealth taxation window/, "archived threads render in the archived view");
    assert.doesNotMatch(host.textContent ?? "", /Draft research/);
    assert.match(host.textContent ?? "", /Archived Dec 12/, "the archive date is shown");
    const search = host.querySelector<HTMLInputElement>('[aria-label="Search library"]');
    assert.ok(search);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(search, "stealth");
      search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
    assert.ok(requests.some(url => url.includes("archived=only") && url.includes("query=stealth")), "archived search hits the server with the archived scope");
    assert.ok(host.querySelector("mark"), "body-text matches render with a highlight");
    const row = [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Stealth taxation window"));
    await act(async () => row?.click());
    assert.equal(opened, "t-arch", "opening an archived conversation still works");
    const restore = [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Restore"));
    assert.ok(restore, "each archived row exposes Restore");
    await act(async () => restore.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(patches.length, 1);
    assert.match(patches[0].url, /\/api\/threads\/t-arch\/archive/);
    assert.match(patches[0].body, /"archived":false/);
    assert.doesNotMatch(host.textContent ?? "", /Stealth taxation window/, "restored rows leave the archived view");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});

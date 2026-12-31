import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { DimeShell } from "./components/shell/DimeShell";
import { AssistantTurn } from "./components/shell/ChatView";
import { PiAnswer } from "./components/shell/PiAnswer";
import { PromptBar } from "./components/ds/PromptBar";
import { EvidenceAction } from "./components/ds/CitationChip";
import { parseShellTab, shellNavigation, shellUrl, tabFromUrl, validThread } from "./lib/shell-navigation";
import { openWorkLocation } from "./lib/open-work";
import { citationDetails } from "./lib/citation-details";
import { DimeStream, streamDimeChat } from "./lib/dime-stream";
import { scoutingEvents } from "./lib/replay-fixture";
import { getClientId, getThreads } from "./lib/api";
import { LibraryView } from "./components/shell/WorkspaceViews";
import { SidebarNav } from "./components/ds/SidebarNav";

test("a source revision stays with its source and clears when changing views or opening another file", () => {
  const before = window.location.href;
  try {
    window.history.replaceState({}, "", "/sources?project=p&source=film");
    openWorkLocation("sources", "sourceRevision", "2");
    const pinned = new URL(window.location.href);
    assert.equal(pinned.searchParams.get("source"), "film");
    assert.equal(pinned.searchParams.get("sourceRevision"), "2");
    assert.equal(shellUrl(pinned.href, "scout").search, "?project=p");
    openWorkLocation("sources", "source", "roster");
    assert.equal(window.location.search, "?project=p&source=roster");
  } finally {
    window.history.replaceState({}, "", before);
  }
});

test("the project opens first and every tool and saved conversation stays reachable", () => {
  assert.equal(tabFromUrl(new URL("http://localhost/")), "project");
  assert.equal(tabFromUrl(new URL("http://localhost/?thread=earlier")), "chat");
  assert.equal(tabFromUrl(new URL("http://localhost/?replay=sample")), "chat");
  assert.deepEqual(shellNavigation.filter(item => !("group" in item)).map(item => item.label), ["Project", "Ask", "Notebooks", "Dashboards", "Sources", "Library"]);
  assert.deepEqual(shellNavigation.filter(item => "group" in item).map(item => item.label), ["Compare", "Scout", "Trades", "Cap", "League cap", "Planner", "Scenarios", "Draft", "Matchups", "History", "Awards", "Workflows", "Boards", "Data", "Home"]);
  for (const item of shellNavigation) {
    assert.equal(parseShellTab(item.id), item.id);
    assert.equal(tabFromUrl(shellUrl("http://localhost/?tab=chat", item.id, "saved")), item.id);
  }
  for (const invalid of [null, "explore", "lineups", "props", "invalid"]) assert.equal(parseShellTab(invalid), "chat");
  assert.equal(validThread("thread_01-abc"), true);
  for (const invalid of [null, "", "../foo", "a".repeat(81)]) assert.equal(validThread(invalid), false);
  const url = shellUrl("http://localhost/?replay=scouting&other=keep", "briefs", "thread-1");
  assert.equal(url.pathname, "/library"); assert.equal(url.searchParams.get("thread"), "thread-1");
  assert.equal(url.searchParams.get("replay"), null); assert.equal(url.searchParams.get("other"), "keep");
  const capUrl = shellUrl("http://localhost/?tab=history&team=BOS&player=Jayson+Tatum", "cap", "thread-1");
  assert.equal(capUrl.searchParams.get("team"), "BOS"); assert.equal(capUrl.searchParams.get("player"), null);
  assert.equal(shellUrl("http://localhost/?team=BOS", "planner", "thread-1").searchParams.get("team"), "BOS");
  assert.equal(shellUrl("http://localhost/scout?team=BOS&opponent=DEN", "cap").search, "?team=BOS");
  assert.equal(shellUrl("http://localhost/?object=obj-scenario", "scenarios", "thread-1").searchParams.get("object"), "obj-scenario");
  assert.equal(shellUrl("http://localhost/?object=obj-scenario", "cap", "thread-1").searchParams.get("object"), null);
  const historyUrl = shellUrl("http://localhost/?tab=cap&team=BOS&player=Jayson+Tatum", "history", "thread-1");
  assert.equal(historyUrl.searchParams.get("player"), "Jayson Tatum"); assert.equal(historyUrl.searchParams.get("team"), null);
  assert.equal(shellUrl("http://localhost/?team=BOS&player=Jayson+Tatum", "chat", "thread-1").searchParams.get("team"), null);
});

test("the collapsed rail exposes the active destination and one grouped navigation affordance", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SidebarNav workspace="Dime" items={[
      { id: "chat", label: "Ask", icon: <span>A</span> },
      { id: "planner", label: "Planner", group: "Cap & roster", icon: <span>P</span> },
    ]} activeNav="planner" recents={[]} defaultCollapsed mobileOpen={false} onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} />));
    const planner = host.querySelector('[aria-label="Planner"]');
    assert.ok(planner, "the active planner destination remains present in the collapsed rail");
    assert.equal(planner.getAttribute("aria-current"), "page");
    const views = host.querySelector('[aria-label="All views"]');
    assert.ok(views, "one grouped navigation menu remains available");
    assert.equal(views.getAttribute("aria-expanded"), "false", "the grouped navigation menu starts closed");
    assert.equal(host.querySelector('[aria-label="Tools"]'), null, "the separate generic tools affordance is removed");
    assert.equal(host.querySelectorAll("button").length, 4, "the resting rail keeps only expand, new chat, the active view and all views");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("the expanded rail keeps tool families quiet at rest and anchors workspace utilities", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  let palette = 0;
  let theme = 0;
  try {
    await act(async () => root.render(<SidebarNav workspace="Dime" items={[
      { id: "chat", label: "Ask", icon: <span /> },
      { id: "planner", label: "Planner", group: "Cap & roster", icon: <span /> },
      { id: "cap", label: "Cap", group: "Cap & roster", icon: <span /> },
    ]} activeNav="chat" recents={[]} utilities={[{ id: "theme", label: "Switch to dark theme", icon: <span />, onSelect: () => { theme += 1; } }]} onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} onCommand={() => { palette += 1; }} />));
    assert.equal(host.querySelector('[aria-current="page"]')?.textContent, "Ask");
    assert.ok(!host.querySelector(".sidebar-tool-list"), "inactive tool families stay closed at rest");
    assert.equal(host.querySelectorAll(".sidebar-family-toggle").length, 1);
    assert.match(host.textContent!, /Cap & roster/);
    assert.match(host.querySelector(".sidebar-command kbd")!.getAttribute("data-keys")!, /^(⌘|Ctrl) K$/);
    assert.ok(host.querySelector('[aria-label="Switch to dark theme"]'));
    assert.ok(host.querySelector('[aria-label="Collapse sidebar"]'));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Open command menu"]')!.click());
    assert.equal(palette, 1);
    await act(async () => host.querySelector<HTMLButtonElement>(".sidebar-family-toggle")!.click());
    assert.ok(host.querySelector(".sidebar-tool-list"));
    assert.match(host.textContent!, /Planner/);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Switch to dark theme"]')!.click());
    assert.equal(theme, 1);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("the mobile rail closes through its bottom rail control", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  let closed = 0;
  try {
    await act(async () => root.render(<SidebarNav workspace="Dime" items={[{ id: "chat", label: "Ask", icon: <span /> }]} activeNav="chat" recents={[]} mobileOpen onCloseMobile={() => { closed += 1; }} onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} />));
    const close = host.querySelector<HTMLButtonElement>('[aria-label="Close navigation"]');
    assert.ok(close, "the open mobile rail exposes a real close action");
    await act(async () => close.click());
    assert.equal(closed, 1);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("chat search stays visible at any collection size and recents render newest-first with the current thread marked", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const items = [{ id: "chat", label: "Ask", icon: <span /> }];
  const render = (recents: { id: string; label: string; updated?: string }[], extra = {}) => act(async () => root.render(<SidebarNav workspace="Dime" items={items} activeNav="chat" recents={recents} activeThread="t-1" onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} {...extra} />));
  try {
    await render([]);
    assert.ok(host.querySelector('[aria-label="Search chats"]'), "search input is visible even with no conversations");
    await render([{ id: "t-1", label: "First conversation" }]);
    assert.ok(host.querySelector('[aria-label="Search chats"]'), "search input is visible with a single conversation");
    assert.equal(host.querySelector('[role="region"] [aria-current=page]')?.getAttribute("title"), "First conversation");
    assert.equal(host.querySelector(".sidebar-pin-toggle"), null, "no pin toggle without the pin handler");
    await render(
      [
        { id: "t-1", label: "First conversation" },
        { id: "t-2", label: "Second conversation" },
      ],
      { pinned: ["t-2"], working: ["t-2"], onTogglePin: () => {} },
    );
    assert.equal(host.querySelector('[aria-label="Pinned conversations"]')?.textContent?.includes("Second conversation"), true, "pinned conversation renders in the pinned region");
    assert.ok(host.querySelector('[data-pinned]'), "the pinned row exposes its pinned state");
    assert.ok(host.querySelector(".sidebar-working-dot"), "a working thread shows the quiet indicator");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

async function waitForView(host: HTMLElement, ready: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!ready() && Date.now() < deadline) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  assert.equal(host.querySelector('[aria-label="Loading view"]'), null);
}

test("planner owns its title instead of repeating the shell tab label", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "http://localhost/?tab=planner&thread=planner_thread" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.matchMedia = ((query: string) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof dom.window.matchMedia;
  const previous = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/threads")) return Response.json({ threads: [] });
    if (url.includes("/api/cap/projection")) return Response.json(null, { status: 503 });
    return Response.json({}, { status: 404 });
  };
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<DimeShell />));
    await waitForView(host, () => !!host.querySelector("main h1"));
    assert.equal(host.querySelector(".dime-top-tab"), null, "the shell does not repeat Planner above the planner-owned title");
    assert.equal(host.querySelector(".dime-sidebar.is-collapsed"), null);
    assert.equal(host.querySelector(".dime-sidebar [aria-current=page]")?.textContent, "Planner");
    assert.match(host.querySelector(".dime-sidebar")!.textContent!, /New chat/);
    assert.equal(host.querySelector("main h1")?.textContent, "Cap planner");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});

const libraryProject = { id: "f".repeat(32), name: "Server project", member_object_ids: [], member_thread_ids: [], created_at: "2026-01-01", updated_at: "2026-01-01" };
const libraryIndex = { current: libraryProject, projects: [libraryProject], error: "", reload() {} };

test("Library keeps conversations available when the project index is unavailable", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  SVGElement: dom.window.SVGElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ threads: [{ id: "conversation", title: "Available conversation", updated: "2026-11-19", turns: 1 }] });
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  let opened = "";
  try {
    await act(async () => root.render(<LibraryView index={{ current: undefined, projects: [], error: "Projects could not be loaded.", reload() {} }} onThread={id => { opened = id; }} />));
    assert.match(host.textContent!, /Available conversation/); assert.match(host.textContent!, /Projects could not be loaded/); assert.doesNotMatch(host.textContent!, /Could not load your library/);
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Available conversation"))!.click());
    assert.equal(opened, "conversation");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.startsWith("Chats"))!.click());
    assert.match(host.textContent!, /Available conversation/); assert.match(host.textContent!, /Projects could not be loaded/);
  } finally { await act(async () => root.unmount()); globalThis.fetch = previous; dom.window.close(); }
});

for (const mode of ["http", "network", "cached"]) test(`Library exposes ${mode} failures and retry under every filter`, async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const previous = globalThis.fetch, previousStorage = globalThis.localStorage;
  globalThis.localStorage = dom.window.localStorage;
  const threads = [{ id: "cached", title: "Cached conversation", updated: "2026-11-19", turns: 1 }];
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  try {
    if (mode === "cached") { globalThis.fetch = async () => Response.json({ threads }); await getThreads(); }
    globalThis.fetch = async () => { if (mode === "network") throw new Error("offline"); return new Response("unavailable", { status: 503 }); };
    await act(async () => root.render(<LibraryView index={libraryIndex} onThread={() => {}} />));
    if (mode === "cached") {
      for (const label of ["All work", "Chats", "Notebooks", "Sources", "Boards", "Analyses"]) {
        await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.startsWith(label))!.click());
        assert.match(host.textContent!, /Showing conversations saved in this browser/);
        assert.ok([...host.querySelectorAll("button")].some(button => button.textContent === "Try again"));
      }
    } else {
      assert.match(host.querySelector('[role="alert"]')!.textContent!, /Could not load your library/);
      assert.ok([...host.querySelectorAll("button")].some(button => button.textContent === "Try again"));
      assert.doesNotMatch(host.textContent!, /Nothing saved yet/);
    }
    globalThis.fetch = async input => Response.json(String(input).includes("/integrations") ? { sources: [] } : String(input).includes("/api/objects") ? { objects: [] } : { threads });
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Try again")!.click());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.startsWith("Chats"))!.click());
    assert.match(host.textContent!, /Cached conversation/); assert.doesNotMatch(host.textContent!, /could not be loaded|Could not load your library/);
  } finally { await act(async () => root.unmount()); globalThis.fetch = previous; globalThis.localStorage = previousStorage; dom.window.close(); }
});

test("Library opens a forked durable artifact from the artifact query with human provenance", async () => {
  const objectId = "obj-" + "a".repeat(32);
  const dom = new JSDOM("<div id='root'></div>", { url: `http://localhost/?tab=briefs&artifact=${objectId}` });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.localStorage.setItem(`dime_object_rtoken:${objectId}`, "read-token");
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/api/objects")) return Response.json({ objects: [{ object_id: objectId, kind: "artifact_ref", title: "Forked scoring table", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z", archived: false, parent_id: "obj-" + "b".repeat(32), root_id: "obj-" + "b".repeat(32) }] });
    if (url.includes("/api/integrations")) return Response.json({ sources: [] });
    if (url.includes("/api/threads")) return Response.json({ threads: [] });
    if (url.includes("/s/read-token")) return Response.json({
      kind: "artifact_ref",
      title: "Forked scoring table",
      payload: { artifact_index: 0 },
      schema_version: 1,
      updated_at: "2026-01-02T00:00:00Z",
      archived: false,
      captured_at: "2026-01-02T00:00:00Z",
      artifact: {
        kind: "table",
        title: "Forked scoring table",
        columns: [{ key: "player", label: "Player" }, { key: "pts", label: "Points per game", numeric: true }],
        rows: [["Aja Wilson", 23.4]],
        provenance: { capability: "sql_exec", origin: "warehouse", season: "2025-26", as_of: "2026-01-02" },
      },
      evidence: [{ ref: "ref-1", tool: "sql_exec", rows: [{ player: "Aja Wilson", pts: 23.4 }], meta: { season: "2025-26" } }],
    });
    return new Response("unexpected", { status: 500 });
  };
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  try {
    await act(async () => root.render(<LibraryView index={libraryIndex} onThread={() => {}} />));
    assert.match(host.textContent!, /Forked artifact/);
    assert.match(host.textContent!, /Aja Wilson/);
    assert.match(host.textContent!, /1 pinned evidence source is preserved/);
    assert.match(host.textContent!, /Queried warehouse/);
    assert.match(host.textContent!, /2025-26/);
    assert.doesNotMatch(host.textContent!, /sql_exec/);
  } finally { await act(async () => root.unmount()); globalThis.fetch = previous; dom.window.close(); }
});

test("PromptBar has a real ellipsis, clean model labels and disabled unavailable models", async () => {
  const html = renderToStaticMarkup(<PromptBar value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} busy={false} models={[{ id: "gemini:flash", label: "Gemini Flash", available: false }]} model={null} onModelChange={() => {}} onRetry={() => {}} />);
  assert.match(html, /Ask Dime/); assert.doesNotMatch(html, /\\u2026/);
  assert.doesNotMatch(html, /Dime can make mistakes\. Check important info\./);
  assert.match(html, /aria-label="Composer actions"/);
  assert.doesNotMatch(html, /aria-label="Send options"/);
  assert.match(html, /choose model/);
  assert.doesNotMatch(html, /<select/);
  assert.match(html, /disabled=""[^>]*aria-label="Send message"/);

  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  try {
    await act(async () => root.render(<PromptBar value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} busy={false} models={[{ id: "nvidia:nemotron-3.5-lightning-30b-a3b", label: "Nemotron Lightning", available: true }, { id: "gemini:gemini-3.5-flash", label: "Gemini Flash", available: false }]} model="nvidia:nemotron-3.5-lightning-30b-a3b" onModelChange={() => {}} onRetry={() => {}} />));
    await act(async () => [...host.querySelectorAll("button")].find(button => (button.getAttribute("aria-label") || "").includes("choose model"))!.click());
    const rows = [...document.querySelectorAll("[role=option]")];
    assert.equal(rows.length, 2);
    assert.match(rows[0].textContent!, /Auto/);
    assert.match(rows[0].textContent!, /Uses the default connected provider/);
    assert.match(rows[1].textContent!, /Nemotron Lightning/);
    assert.match(rows[1].textContent!, /Fast, light reasoning/);
    assert.equal(rows[1].querySelectorAll(".model-tier .model-tier-dot-on").length, 1);
    assert.equal(rows[1].getAttribute("aria-disabled"), null);
    const disclosure = [...document.querySelectorAll("button")].find(button => /Show 1 unavailable provider/.test(button.textContent || ""));
    assert.ok(disclosure, "unavailable providers collapse behind a disclosure");
    await act(async () => disclosure!.click());
    const unavailableCopy = document.body.textContent || "";
    assert.match(unavailableCopy, /Gemini Flash/);
    assert.match(unavailableCopy, /gemini, unavailable/);
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("PromptBar renders attachment chips, removal and the attach affordance", async () => {
  const html = renderToStaticMarkup(<PromptBar value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} busy={false} models={[{ id: "fixture:model", label: "Example", available: true }]} model="fixture:model" onModelChange={() => {}} onRetry={() => {}} attachments={[{ id: "a1", name: "scout.csv", content: "x", truncated: true }]} onAttachmentsChange={() => {}} />);
  assert.match(html, /scout\.csv/);
  assert.match(html, /truncated/);
  assert.match(html, /Remove scout\.csv/);
  const bare = renderToStaticMarkup(<PromptBar value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} busy={false} models={[{ id: "fixture:model", label: "Example", available: true }]} model="fixture:model" onModelChange={() => {}} onRetry={() => {}} />);
  assert.doesNotMatch(bare, /composer-chip/);

  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!, root = createRoot(host);
  try {
    let captured: { name: string; content: string }[] = [];
    const attachments: import("@/lib/attachments").ComposerAttachment[] = [];
    await act(async () => root.render(<PromptBar value="" onChange={() => {}} onSend={() => {}} onStop={() => {}} busy={false} models={[{ id: "fixture:model", label: "Example", available: true }]} model="fixture:model" onModelChange={() => {}} onRetry={() => {}} attachments={attachments} onAttachmentsChange={next => { captured = next; }} />));
    const textarea = host.querySelector("textarea")!;
    const csv = "name,pts,reb\nJayson Tatum,30,8\nJaylen Brown,27,6";
    const pasteEvent = new dom.window.Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", { value: { files: [], getData: () => csv } });
    await act(async () => { textarea.dispatchEvent(pasteEvent); });
    assert.equal(captured.length, 1);
    assert.equal(captured[0].name, "Pasted data");
    assert.match(captured[0].content, /Tatum/);
    await act(async () => [...document.querySelectorAll("button")].find(button => (button.getAttribute("aria-label") || "") === "Composer actions")!.click());
    assert.match(document.body.textContent || "", /Attach CSV or text/);
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("Pi citations retain exact rows, columns, units and prefixed expandable source targets", () => {
  const stream = new DimeStream();
  scoutingEvents.forEach(([type, data]) => stream.handle(type, data)); stream.finish();
  const snapshot = stream.snapshot(), carry = snapshot.carry!;
  const source = carry.sources![0], anchor = carry.submission!.blocks[0].anchors[0];
  const detail = citationDetails(source, anchor, "turn-1-");
  assert.deepEqual(detail.rows, [{ "PPG (points/game)": 32.7, "TS_PCT (ratio)": 0.637 }]);
  assert.equal(detail.target, "turn-1-source-replay-player-row-0");
  assert.equal(detail.season, "2024-25");
  assert.equal(citationDetails(source, { ...anchor, row: 99 }).target, null);
  assert.equal(citationDetails(source, { ...anchor, columns: ["MISSING"] }).target, null);
  const html = renderToStaticMarkup(<AssistantTurn message={{ role: "assistant", text: snapshot.text, artifacts: snapshot.artifacts, carry, failure: null, suggestions: [] }} prefix="turn-1-" onFollowUp={() => {}} />);
  assert.match(html, /citation-chip/); assert.match(html, /id="turn-1-source-replay-player-row-0"/); assert.match(html, /points\/game/);
  assert.equal(renderToStaticMarkup(<PiAnswer text="" carry={null} prefix="" />), "");
  const missing = renderToStaticMarkup(<PiAnswer text="Fallback" carry={{ ...carry, sources: [] }} prefix="" />);
  assert.match(missing, /Source 1 unavailable/);
  assert.doesNotMatch(missing, /replay-player|citation-chip/);
  const failure = renderToStaticMarkup(<AssistantTurn message={{ role: "assistant", text: "", artifacts: [], carry: null, failure: { kind: "connection", message: "Connection interrupted" }, suggestions: [] }} prefix="" onFollowUp={() => {}} />);
  assert.match(failure, /role="alert"/); assert.match(failure, /connection to Dime did not complete/);
});

test("shell reads URL/history, real threads, library, theme and sends the selected thread to dev's SSE transport", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "http://localhost/?tab=chat&thread=existing_thread" });
  const globals = globalThis as unknown as Record<string, unknown>;
  Object.assign(globals, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, HTMLDetailsElement: dom.window.HTMLDetailsElement, IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  dom.window.matchMedia = ((query: string) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof dom.window.matchMedia;
  dom.window.HTMLElement.prototype.scrollTo = () => {};
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const previous = globalThis.fetch;
  let sent: Record<string, unknown> | null = null;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/api/models")) return Response.json({ models: [{ id: "gemini:flash", engine: "gemini", available: true, default: true }], available: { gemini: true } });
    if (url.includes("/api/threads/")) return Response.json({ runs: [] });
    if (url.includes("/api/health")) return Response.json({ ok: true, imports_only: false });
    if (url.includes("/api/threads")) return Response.json({ threads: [{ id: "saved-thread", title: "Real saved research", updated: "2026-01-01", turns: 2 }] });
    if (url.includes("/api/workspaces")) return Response.json({ workspaces: [libraryProject] });
    if (url.includes("/api/objects")) return Response.json({ objects: [] });
    if (url.includes("/api/integrations")) return Response.json({ sources: [] });
    if (url.includes("/chat/stream")) { sent = JSON.parse(String(init?.body)); return new Response('event: final_answer\ndata: {"text":"Saved response"}\n\nevent: graph_end\ndata: {}\n\n', { headers: { "content-type": "text/event-stream" } }); }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const root = createRoot(dom.window.document.getElementById("root")!);
  const host = dom.window.document.getElementById("root")!;
  const click = async (label: string) => act(async () => { const button = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label || item.getAttribute("aria-label") === label); assert.ok(button, label); button.click(); });
  const clickFamily = async (label: string) => act(async () => { const button = [...host.querySelectorAll<HTMLButtonElement>(".sidebar-family-toggle")].find(item => item.textContent?.startsWith(label)); assert.ok(button, label); button.click(); });
  try {
    await act(async () => root.render(<DimeShell />));
    assert.match(host.textContent!, /cap room did Brooklyn have in July 2025/); assert.match(host.textContent!, /Real saved research/);
    assert.equal(host.querySelector(".sidebar-shortcuts"), null);
    assert.doesNotMatch(host.textContent!, /Workflows/);
    await clickFamily("Analyze files");
    await click("Film notes");
    const filmUrl = new URL(dom.window.location.href);
    assert.equal(filmUrl.pathname, "/scout");
    assert.equal(filmUrl.searchParams.get("files"), "1");
    assert.equal(host.querySelector(".sidebar-row[aria-current=page]")?.textContent, "Film notes");
    assert.equal(dom.window.document.title, "Film notes · Dime");
    await clickFamily("NBA tools");
    assert.deepEqual([...host.querySelectorAll(".sidebar-shortcuts button")].map(button => button.textContent), ["Compare", "Scout", "Trades", "Cap"]);
    assert.match(host.textContent!, /Workflows/);
    await click("Workflows"); assert.equal(new URL(dom.window.location.href).pathname, "/workflows");
    assert.match(host.querySelector(".sidebar-recents")!.textContent!, /Real saved research/);
    await click("Ask"); assert.equal(new URL(dom.window.location.href).pathname, "/ask");
    await click("Open navigation"); assert.ok(host.querySelector(".is-mobile-open"));
    await click("Close navigation"); assert.equal(host.querySelector(".is-mobile-open"), null);
    await click("Collapse sidebar"); assert.ok(host.querySelector(".is-collapsed")); await click("Expand sidebar");
    await click("Switch to dark theme"); assert.equal(dom.window.localStorage.getItem("bui-theme"), "dark");
    await click("Library");
    await waitForView(host, () => host.querySelector("main")?.textContent?.includes("All work (1)") === true);
    assert.match(host.querySelector("main")!.textContent!, /Server project/);
    assert.match(host.querySelector(".workspace-page")!.textContent!, /Real saved research/);
    await click("Real saved research"); assert.equal(new URL(dom.window.location.href).searchParams.get("thread"), "saved-thread");
    await act(async () => { dom.window.history.pushState({}, "", "/?tab=chat&thread=history-thread"); dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate")); });
    assert.equal(new URL(dom.window.location.href).searchParams.get("thread"), "history-thread");
    await click("New chat"); assert.notEqual(new URL(dom.window.location.href).searchParams.get("thread"), "history-thread");
    await new Promise<void>((resolve, reject) => streamDimeChat("Question", { onUpdate() {}, onDone() { resolve(); }, onError(_snapshot, message) { reject(new Error(message)); } }, { thread: "real_thread", model: "gemini:flash" }));
    assert.equal((sent as unknown as { thread: string }).thread, "real_thread");
    assert.equal((sent as unknown as { client: string }).client, getClientId());
    assert.doesNotMatch(host.textContent!, /Lineups|Props|Explore/);
  } finally { await act(async () => root.unmount()); globalThis.fetch = previous; dom.window.close(); }
});

test("evidence action expands the specific source before navigating", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div><details><summary>Source</summary><table><tbody><tr id='target' tabindex='-1'><td>32.7</td></tr></tbody></table></details></body></html>");
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLDetailsElement: dom.window.HTMLDetailsElement, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const root = createRoot(dom.window.document.getElementById("root")!);
  let navigated = false;
  try {
    await act(async () => root.render(<EvidenceAction target="target" onNavigate={() => { navigated = true; }} />));
    await act(async () => dom.window.document.querySelector("button")!.click());
    assert.equal(dom.window.document.querySelector("details")!.open, true);
    assert.equal(dom.window.document.activeElement?.id, "target"); assert.equal(navigated, true);
    assert.equal(renderToStaticMarkup(<EvidenceAction target={null} onNavigate={() => {}} />), "");
  } finally { await act(async () => root.unmount()); dom.window.close(); }
});

test("replay fixture import remains behind the development-only branch", () => {
  const events = readFileSync(new URL("./lib/stream/events.ts", import.meta.url), "utf8");
  assert.match(events, /process\.env\.NODE_ENV === "development" && opts\?\.replay/);
  assert.match(events, /import\("\.\.\/replay"\)/);
});

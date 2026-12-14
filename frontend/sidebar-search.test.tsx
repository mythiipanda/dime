import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SidebarNav } from "./components/ds/SidebarNav";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const RECENTS = [
  { id: "t-alpha", label: "Alpha rotation", updated: "2026-12-12T10:00:00Z" },
  { id: "t-beta", label: "Beta cap sheet", updated: "2026-12-11T10:00:00Z" },
];

function host() {
  window.history.replaceState({}, "", "http://localhost/");
  document.body.innerHTML = "";
  const node = document.createElement("div");
  document.body.appendChild(node);
  return node;
}

async function render(root: Root) {
  await act(async () => root.render(<SidebarNav workspace="Dime" items={[{ id: "chat", label: "Ask", icon: <span /> }]} activeNav="chat" recents={RECENTS} activeThread="t-alpha" pinned={[]} onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} />));
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function typeSearch(value: string) {
  const box = document.querySelector<HTMLInputElement>('input[aria-label="Search chats"]');
  assert.ok(box, "search box renders");
  await act(async () => setInputValue(box, value));
}

async function wait(ms: number) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
}

function jsonResponse(rows: unknown[]) {
  return new Response(JSON.stringify({ threads: rows }), { status: 200, headers: { "content-type": "application/json" } });
}

function stubSearch(handler: (query: string) => Promise<Response> | Response) {
  const queries: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const query = url.searchParams.get("query") ?? "";
    if (query) {
      queries.push(query);
      return handler(query);
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { queries, restore: () => { globalThis.fetch = original; } };
}

function searchBox() {
  const box = document.querySelector<HTMLInputElement>('input[aria-label="Search chats"]');
  assert.ok(box);
  return box;
}

test("sidebar search keeps instant title matches without flashing the slow-search notice", async () => {
  const root = createRoot(host());
  const stub = stubSearch(() => jsonResponse([{ id: "t-beta", title: "Beta cap sheet", updated: "2026-12-11T10:00:00Z", turns: 2 }]));
  try {
    await render(root);
    await typeSearch("beta");
    const region = document.querySelector('[aria-label="Recent conversations"]');
    assert.match(region?.textContent ?? "", /Beta cap sheet/);
    assert.doesNotMatch(region?.textContent ?? "", /Alpha rotation/);
    await wait(320);
    assert.equal(document.querySelector(".sidebar-search-state"), null, "fast response never reaches the delayed pending notice");
    await wait(300);
    assert.equal(document.querySelector(".sidebar-search-state"), null, "settled fast search has no pending notice");
    assert.ok(document.querySelector('button[title="Beta cap sheet"]'));
  } finally {
    stub.restore();
    await act(async () => root.unmount());
  }
});

test("sidebar search announces only a slow message search", async () => {
  const root = createRoot(host());
  let release: (response: Response) => void = () => undefined;
  const gate = new Promise<Response>(resolve => { release = resolve; });
  const stub = stubSearch(() => gate);
  try {
    await render(root);
    await typeSearch("zzzz slow");
    await wait(300);
    assert.equal(document.querySelector(".sidebar-search-state"), null, "debounce and early request time stay quiet");
    await wait(280);
    assert.equal(document.querySelector(".sidebar-search-state")?.textContent, "Searching messages...");
    assert.equal(document.querySelector(".sidebar-search-state")?.getAttribute("role"), "status");
    release(jsonResponse([]));
    await wait(20);
    assert.equal(document.querySelector(".sidebar-search-state"), null, "notice clears when the search settles");
    assert.match(document.body.textContent ?? "", /No matching chats\./);
  } finally {
    stub.restore();
    await act(async () => root.unmount());
  }
});

test("sidebar search failure offers retry and recovers to a body-only hit with focus and URL intact", async () => {
  const root = createRoot(host());
  let calls = 0;
  const excerpt = "hidden stealth taxation context";
  const start = excerpt.indexOf("stealth");
  const stub = stubSearch(() => {
    calls += 1;
    if (calls === 1) return new Response("offline", { status: 500 });
    return jsonResponse([{ id: "t-body", title: "Cap sheet questions", updated: "2026-12-10T10:00:00Z", turns: 4, match: { excerpt, excerpt_start: start, excerpt_end: start + "stealth".length, turn: 2, role: "ai", occurrence: 0, offset: start } }]);
  });
  try {
    await render(root);
    const box = searchBox();
    box.focus();
    await typeSearch("stealth");
    await wait(620);
    assert.equal(document.querySelector(".sidebar-search-state-error")?.textContent?.includes("Couldn't search messages"), true);
    const retry = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Retry");
    assert.ok(retry, "failure renders a retry action");
    assert.doesNotMatch(document.body.textContent ?? "", /No matching chats\./, "failure never uses the empty state");
    assert.equal(document.activeElement, box, "failure leaves the search field focused");
    assert.equal(new URL(window.location.href).searchParams.get("sq"), "stealth");

    await act(async () => retry.click());
    await wait(620);
    const hit = document.querySelector<HTMLButtonElement>('button[title="Cap sheet questions"]');
    assert.ok(hit, "retry recovers to the body-only hit");
    assert.ok(document.querySelector("mark"), "body hit keeps its excerpt highlight");
    assert.equal(document.querySelector(".sidebar-search-state"), null);
    assert.equal(document.activeElement, box, "retry returns focus to the search field");
    assert.equal(new URL(window.location.href).searchParams.get("sq"), "stealth");
    assert.deepEqual(stub.queries, ["stealth", "stealth"]);
  } finally {
    stub.restore();
    await act(async () => root.unmount());
  }
});

test("sidebar search ignores a slow response for an older query", async () => {
  const root = createRoot(host());
  let releaseStale: (response: Response) => void = () => undefined;
  const staleGate = new Promise<Response>(resolve => { releaseStale = resolve; });
  const stub = stubSearch((query) => {
    if (query === "stealth") return staleGate;
    return jsonResponse([{ id: "t-alpha", title: "Alpha rotation", updated: "2026-12-12T10:00:00Z", turns: 2 }]);
  });
  try {
    await render(root);
    await typeSearch("stealth");
    await wait(300);
    await typeSearch("rotation");
    releaseStale(jsonResponse([{ id: "t-body", title: "Cap sheet questions", updated: "2026-12-10T10:00:00Z", turns: 4 }]));
    await wait(620);
    assert.ok(document.querySelector('button[title="Alpha rotation"]'), "current query result remains");
    assert.equal(document.querySelector('button[title="Cap sheet questions"]'), null, "stale body result never renders");
    assert.equal(document.querySelector(".sidebar-search-state"), null);
    assert.equal(new URL(window.location.href).searchParams.get("sq"), "rotation");
  } finally {
    stub.restore();
    await act(async () => root.unmount());
  }
});

test("one-character title search keeps the empty state immediate and local", async () => {
  const root = createRoot(host());
  const stub = stubSearch(() => jsonResponse([]));
  try {
    await render(root);
    await typeSearch("z");
    assert.match(document.body.textContent ?? "", /No matching chats\./);
    await wait(620);
    assert.deepEqual(stub.queries, []);
    assert.equal(document.querySelector(".sidebar-search-state"), null);
    assert.match(document.body.textContent ?? "", /No matching chats\./);
  } finally {
    stub.restore();
    await act(async () => root.unmount());
  }
});

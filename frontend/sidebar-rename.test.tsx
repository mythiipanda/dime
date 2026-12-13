import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SidebarNav } from "./components/ds/SidebarNav";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function host() {
  const node = document.createElement("div");
  document.body.appendChild(node);
  return node;
}

async function render(root: Root, onRename: (id: string, title: string) => Promise<void>, label = "First conversation") {
  await act(async () => root.render(<SidebarNav workspace="Dime" items={[{ id: "chat", label: "Ask", icon: <span /> }]} activeNav="chat" recents={[{ id: "t-1", label, updated: "2026-12-12T10:00:00Z" }]} activeThread="t-1" pinned={[]} onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} onRename={onRename} />));
}

async function openRename(inputLabel = "First conversation") {
  await act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="Actions for ${inputLabel}"]`)!.click());
  const item = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Rename");
  assert.ok(item, "row menu exposes Rename");
  await act(async () => item.click());
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="Rename ${inputLabel}"]`);
  assert.ok(input, "rename input replaces the row label");
  assert.equal(document.activeElement, input, "rename input receives focus");
  return input;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function press(input: HTMLInputElement, key: string) {
  await act(async () => {
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

test("sidebar rename saves on Enter and returns focus to the conversation row", async () => {
  const root = createRoot(host());
  const calls: [string, string][] = [];
  try {
    await render(root, async (id, title) => { calls.push([id, title]); });
    const input = await openRename();
    await act(async () => setInputValue(input, "Boston apron constraints"));
    await press(input, "Enter");
    await act(async () => { await Promise.resolve(); });
    assert.deepEqual(calls, [["t-1", "Boston apron constraints"]]);
    assert.equal(document.querySelector('input[aria-label^="Rename "]'), null, "successful save closes the editor");
    const row = document.querySelector<HTMLButtonElement>('button[title="First conversation"]');
    assert.ok(row);
    assert.equal(document.activeElement, row, "focus returns to the row after save");
  } finally {
    await act(async () => root.unmount());
  }
});

test("sidebar rename cancels on Escape without calling the API and returns focus", async () => {
  const root = createRoot(host());
  let calls = 0;
  try {
    await render(root, async () => { calls += 1; });
    const input = await openRename();
    await act(async () => setInputValue(input, "Discarded title"));
    await press(input, "Escape");
    assert.equal(calls, 0);
    assert.equal(document.querySelector('input[aria-label^="Rename "]'), null, "escape closes the editor");
    assert.equal(document.activeElement, document.querySelector('button[title="First conversation"]'));
  } finally {
    await act(async () => root.unmount());
  }
});

test("sidebar rename rejects blank titles without losing the edit", async () => {
  const root = createRoot(host());
  let calls = 0;
  try {
    await render(root, async () => { calls += 1; });
    const input = await openRename();
    await act(async () => setInputValue(input, "   "));
    await press(input, "Enter");
    assert.equal(calls, 0);
    assert.equal(input.value, "   ");
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.match(document.querySelector(".sidebar-rename-error")?.textContent ?? "", /Enter a chat title/);
    assert.equal(document.activeElement, input, "blank rejection keeps the editor focused");
  } finally {
    await act(async () => root.unmount());
  }
});

test("sidebar rename preserves the typed title and editor state when saving fails", async () => {
  const root = createRoot(host());
  let calls = 0;
  try {
    await render(root, async () => { calls += 1; throw new Error("offline"); });
    const input = await openRename();
    await act(async () => setInputValue(input, "Unsaved apron notes"));
    await press(input, "Enter");
    await act(async () => { await Promise.resolve(); });
    assert.equal(calls, 1);
    assert.equal(input.value, "Unsaved apron notes", "failed save preserves the typed draft");
    assert.equal(document.querySelector('input[aria-label^="Rename "]'), input, "failed save keeps the editor open");
    assert.match(document.querySelector(".sidebar-rename-error")?.textContent ?? "", /could not be saved/);
    assert.equal(document.activeElement, input, "failed save returns focus to the preserved edit");
  } finally {
    await act(async () => root.unmount());
  }
});

test("sidebar rename Save and Cancel buttons mirror Enter and Escape", async () => {
  const root = createRoot(host());
  const calls: [string, string][] = [];
  try {
    await render(root, async (id, title) => { calls.push([id, title]); });
    const input = await openRename();
    await act(async () => setInputValue(input, "Button saved title"));
    const save = [...document.querySelectorAll<HTMLButtonElement>(".sidebar-rename-action")].find(button => button.textContent === "Save");
    assert.ok(save, "editor renders a Save action");
    await act(async () => save.click());
    await act(async () => { await Promise.resolve(); });
    assert.deepEqual(calls, [["t-1", "Button saved title"]]);
    assert.equal(document.querySelector('input[aria-label^="Rename "]'), null, "Save closes the editor");
    assert.equal(document.activeElement, document.querySelector('button[title="Button saved title"]') ?? document.querySelector('button[title="First conversation"]') ?? document.querySelector(".sidebar-recent-row .sidebar-row"), "focus returns to the row after Save");

    await act(async () => document.querySelector<HTMLButtonElement>(".sidebar-row-menu button")!.click());
    const item = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Rename");
    await act(async () => item!.click());
    const input2 = document.querySelector<HTMLInputElement>('input[aria-label^="Rename "]');
    assert.ok(input2);
    await act(async () => setInputValue(input2, "Discarded again"));
    const cancel = [...document.querySelectorAll<HTMLButtonElement>(".sidebar-rename-action")].find(button => button.textContent === "Cancel");
    assert.ok(cancel, "editor renders a Cancel action");
    await act(async () => cancel.click());
    assert.equal(calls.length, 1, "Cancel does not call the API");
    assert.equal(document.querySelector('input[aria-label^="Rename "]'), null, "Cancel closes the editor");
  } finally {
    await act(async () => root.unmount());
  }
});

const APRON_BODY = "Boston sits 4.1m over the second apron line";

function stubSearchFetch(rows: unknown[]) {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("query=")) {
      return new Response(JSON.stringify({ threads: rows }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

async function typeSearch(value: string) {
  const box = document.querySelector<HTMLInputElement>('input[aria-label="Search chats"]');
  assert.ok(box, "search box renders");
  await act(async () => setInputValue(box, value));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
}

test("sidebar rename refreshes active search results in place and keeps the excerpt", async () => {
  const root = createRoot(host());
  const start = APRON_BODY.toLowerCase().indexOf("second apron");
  const stub = stubSearchFetch([{ id: "t-1", title: "what is the second apron impact for Boston", updated: "2026-12-12T10:00:00Z", turns: 2, match: { excerpt: APRON_BODY, excerpt_start: start, excerpt_end: start + "second apron".length, turn: 1, role: "ai", occurrence: 0, offset: start } }]);
  try {
    await render(root, async () => {}, "what is the second apron impact for Boston");
    await typeSearch("second apron");
    const hit = document.querySelector<HTMLButtonElement>('button[title="what is the second apron impact for Boston"]');
    assert.ok(hit, "server search row renders");
    assert.ok(document.querySelector("mark"), "excerpt highlight renders before rename");
    const searchesBefore = stub.calls.filter(url => url.includes("query=")).length;

    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Actions for what is the second apron impact for Boston"]')!.click());
    const item = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Rename");
    await act(async () => item!.click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label^="Rename "]');
    assert.ok(input);
    await act(async () => setInputValue(input, "Boston apron constraints"));
    await press(input, "Enter");
    await act(async () => { await Promise.resolve(); });

    const renamed = document.querySelector<HTMLButtonElement>('button[title="Boston apron constraints"]');
    assert.ok(renamed, "active search result shows the new title without a requery");
    const mark = document.querySelector("mark");
    assert.ok(mark, "excerpt highlight survives the rename");
    assert.match(mark.textContent ?? "", /second apron/i);
    assert.equal(stub.calls.filter(url => url.includes("query=")).length, searchesBefore, "no new search query is issued");
  } finally {
    stub.restore();
    await act(async () => root.unmount());
  }
});

test("sidebar rename drops title-only search matches that no longer qualify", async () => {
  const root = createRoot(host());
  const stub = stubSearchFetch([{ id: "t-1", title: "second apron notes", updated: "2026-12-12T10:00:00Z", turns: 2 }]);
  try {
    await render(root, async () => {}, "second apron notes");
    await typeSearch("second apron");
    assert.ok(document.querySelector('button[title="second apron notes"]'), "title-only match renders before rename");

    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Actions for second apron notes"]')!.click());
    const item = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Rename");
    await act(async () => item!.click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label^="Rename "]');
    assert.ok(input);
    await act(async () => setInputValue(input, "Celtics cap sheet"));
    await press(input, "Enter");
    await act(async () => { await Promise.resolve(); });

    assert.equal(document.querySelector('button[title="Celtics cap sheet"]'), null, "title-only match that no longer qualifies drops out");
    assert.match(document.body.textContent ?? "", /No matching chats/);
  } finally {
    stub.restore();
    await act(async () => root.unmount());
  }
});

test("sidebar rename keeps title-only search matches that still qualify", async () => {
  const root = createRoot(host());
  const stub = stubSearchFetch([{ id: "t-1", title: "second apron notes", updated: "2026-12-12T10:00:00Z", turns: 2 }]);
  try {
    await render(root, async () => {}, "second apron notes");
    await typeSearch("second apron");
    assert.ok(document.querySelector('button[title="second apron notes"]'));

    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Actions for second apron notes"]')!.click());
    const item = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Rename");
    await act(async () => item!.click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label^="Rename "]');
    assert.ok(input);
    await act(async () => setInputValue(input, "second apron deep dive"));
    await press(input, "Enter");
    await act(async () => { await Promise.resolve(); });

    assert.ok(document.querySelector('button[title="second apron deep dive"]'), "title-only match that still qualifies stays with the new title");
  } finally {
    stub.restore();
    await act(async () => root.unmount());
  }
});

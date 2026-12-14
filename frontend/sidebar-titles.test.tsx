import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SidebarNav, type SidebarRecent } from "./components/ds/SidebarNav";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function host() {
  const node = document.createElement("div");
  document.body.appendChild(node);
  return node;
}

async function render(root: Root, recents: SidebarRecent[]) {
  await act(async () => root.render(<SidebarNav workspace="Dime" items={[{ id: "chat", label: "Ask", icon: <span /> }]} activeNav="chat" recents={recents} activeThread={recents[0]?.id} pinned={[]} onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} onTogglePin={() => {}} onRename={async () => {}} onArchive={() => {}} />));
}

test("sidebar conversation rows keep full similar titles and stack quiet timestamps after them", async () => {
  const root = createRoot(host());
  const first = "How much cap space can the Lakers create without moving Austin Reaves?";
  const second = "How much cap space can the Celtics create without moving Derrick White?";
  try {
    await render(root, [
      { id: "t-1", label: first, updated: new Date(Date.now() - 20 * 60_000).toISOString() },
      { id: "t-2", label: second, updated: new Date(Date.now() - 10 * 60_000).toISOString() },
    ]);
    const rows = [...document.querySelectorAll<HTMLButtonElement>(".sidebar-row-thread")];
    assert.equal(rows.length, 2);
    assert.equal(rows[0].querySelector(".sidebar-thread-title")?.textContent, first);
    assert.equal(rows[1].querySelector(".sidebar-thread-title")?.textContent, second);
    for (const row of rows) {
      const title = row.querySelector<HTMLElement>(".sidebar-thread-title");
      const date = row.querySelector<HTMLElement>(".sidebar-thread-date");
      assert.ok(title, "title renders in the thread hierarchy");
      assert.ok(date, "timestamp renders as secondary metadata");
      assert.ok(title.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING, "timestamp follows the title");
      assert.equal(row.querySelector(".truncate"), null, "conversation titles no longer use one-line truncation");
    }
  } finally {
    await act(async () => root.unmount());
  }
});

test("sidebar pin and actions stay separate from the conversation row control", async () => {
  const root = createRoot(host());
  const label = "Boston apron constraints custom notes";
  try {
    await render(root, [{ id: "t-1", label, updated: new Date().toISOString() }]);
    const row = document.querySelector<HTMLButtonElement>(".sidebar-row-thread");
    assert.ok(row);
    assert.equal(row.querySelector(".sidebar-pin-toggle"), null, "pin is not inside the conversation action");
    assert.equal(row.querySelector(".sidebar-row-menu"), null, "actions menu is not inside the conversation action");
    const shell = row.closest(".sidebar-recent-row");
    assert.ok(shell?.querySelector(":scope > .sidebar-pin-toggle"), "pin remains its own row slot");
    assert.ok(shell?.querySelector(":scope > .sidebar-row-menu"), "actions remain their own row slot");
    assert.equal(row.querySelector(".sidebar-thread-title")?.textContent, label, "custom titles render complete for two-line presentation");
  } finally {
    await act(async () => root.unmount());
  }
});

import "./test-dom";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SidebarNav, type SidebarRecent } from "./components/ds/SidebarNav";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const localNoon = new Date();
localNoon.setHours(12, 0, 0, 0);
mock.timers.enable({ apis: ["Date"], now: localNoon.getTime() });

function host() {
  window.history.replaceState({}, "", "http://localhost/");
  document.body.innerHTML = "";
  const node = document.createElement("div");
  document.body.appendChild(node);
  return node;
}

async function render(root: Root, recents: SidebarRecent[], pinned: string[] = [], activeNav = "chat") {
  await act(async () => root.render(<SidebarNav workspace="Dime" items={[{ id: "chat", label: "Ask", icon: <span /> }, { id: "dashboards", label: "Dashboards", icon: <span /> }]} activeNav={activeNav} recents={recents} activeThread={recents[0]?.id} pinned={pinned} onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} onTogglePin={() => {}} onRename={async () => {}} onArchive={() => {}} />));
}

function hoursAgo(hours: number, base?: Date) {
  return new Date((base ?? new Date()).getTime() - hours * 3_600_000).toISOString();
}

test("the dashboard and a remembered conversation never both claim the current page", async () => {
  const root = createRoot(host());
  const recents = [{ id: "boston", label: "Boston options", updated: hoursAgo(1) }];
  const current = () => Array.from(document.querySelectorAll('[aria-current="page"]'), el => el.getAttribute("aria-label") || el.textContent);
  try {
    await render(root, recents, [], "dashboards");
    assert.deepEqual(current(), ["Dashboards"]);
    await render(root, recents);
    assert.deepEqual(current(), ["Boston options"]);
  } finally {
    await act(async () => root.unmount());
  }
});

test("chat history groups repeated dates under one heading per consecutive day", async () => {
  const root = createRoot(host());
  const now = new Date();
  const yesterday = new Date(now.getTime() - 26 * 3_600_000);
  try {
    await render(root, [
      { id: "t-1", label: "Morning cap question", updated: hoursAgo(1) },
      { id: "t-2", label: "Another today chat", updated: hoursAgo(3) },
      { id: "t-3", label: "Yesterday scouting notes", updated: yesterday.toISOString() },
    ]);
    const region = document.querySelector('[aria-label="Recent conversations"]')!;
    const headings = [...region.querySelectorAll(".sidebar-day-heading")].map((node) => node.textContent);
    assert.deepEqual(headings, ["Today", "Yesterday"], "each consecutive day renders exactly one heading");
    const rows = [...region.querySelectorAll(".sidebar-row-thread")];
    assert.equal(rows.length, 3);
    const todayRows = rows.slice(0, 2);
    for (const row of todayRows) {
      assert.ok(row.querySelector(".sidebar-thread-date"), "today rows keep a time label");
      assert.match(row.querySelector(".sidebar-thread-date")?.textContent ?? "", /\d{1,2}:\d{2}/);
    }
    const yesterdayRow = rows[2];
    assert.equal(yesterdayRow.querySelector(".sidebar-thread-date")?.textContent?.match(/[A-Z][a-z]{2} \d{1,2}/) ?? null, null, "older rows do not repeat the grouped date on the row");
  } finally {
    await act(async () => root.unmount());
  }
});

test("repeated time labels are suppressed on consecutive rows", async () => {
  const root = createRoot(host());
  const same = hoursAgo(2);
  try {
    await render(root, [
      { id: "t-1", label: "First chat", updated: same },
      { id: "t-2", label: "Second chat", updated: same },
    ]);
    const rows = [...document.querySelectorAll('[aria-label="Recent conversations"] .sidebar-row-thread')];
    assert.equal(rows.length, 2);
    const labels = rows.map((row) => row.querySelector(".sidebar-thread-date")?.textContent ?? null);
    assert.ok(labels[0], "first row keeps the time label");
    assert.equal(labels[1], null, "the repeated time label is suppressed");
  } finally {
    await act(async () => root.unmount());
  }
});

test("rows retain full timestamps in accessible descriptions", async () => {
  const root = createRoot(host());
  const stamp = new Date(Date.now() - 50 * 60_000);
  try {
    await render(root, [{ id: "t-1", label: "Timestamped chat", updated: stamp.toISOString() }]);
    const row = document.querySelector<HTMLButtonElement>('[aria-label="Recent conversations"] .sidebar-row-thread')!;
    const describedBy = row.getAttribute("aria-describedby");
    assert.ok(describedBy, "row references an accessible description");
    const description = document.getElementById(describedBy!);
    assert.ok(description, "description node exists");
    assert.match(description!.textContent ?? "", /\d{4}/, "full timestamp includes the year");
    assert.match(description!.textContent ?? "", /\d{1,2}:\d{2}/, "full timestamp includes the time");
  } finally {
    await act(async () => root.unmount());
  }
});

test("pinned rows render before chats without day headings in the pinned region", async () => {
  const root = createRoot(host());
  try {
    await render(root, [
      { id: "t-1", label: "Pinned chat", updated: hoursAgo(1) },
      { id: "t-2", label: "Plain chat", updated: hoursAgo(2) },
    ], ["t-1"]);
    const pinnedRegion = document.querySelector('[aria-label="Pinned conversations"]')!;
    assert.match(pinnedRegion.textContent ?? "", /Pinned chat/);
    assert.equal(pinnedRegion.querySelector(".sidebar-day-heading"), null, "pinned rows stay a flat list");
    const chats = document.querySelector('[aria-label="Recent conversations"]')!;
    assert.doesNotMatch(chats.textContent ?? "", /Pinned chat/, "pinned row does not duplicate into chats");
    assert.match(chats.textContent ?? "", /Plain chat/);
  } finally {
    await act(async () => root.unmount());
  }
});

test("local search results replace date groups with no blank headings", async () => {
  const root = createRoot(host());
  try {
    await render(root, [
      { id: "t-1", label: "Alpha rotation", updated: hoursAgo(1) },
      { id: "t-2", label: "Beta cap sheet", updated: hoursAgo(2) },
    ]);
    const box = document.querySelector<HTMLInputElement>('input[aria-label="Search chats"]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(box, "l");
      box.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    const region = document.querySelector('[aria-label="Recent conversations"]')!;
    assert.equal(region.querySelector(".sidebar-day-heading"), null, "search results never render date group headings");
    assert.match(region.textContent ?? "", /Alpha rotation/);
    assert.doesNotMatch(region.textContent ?? "", /Beta cap sheet/);
  } finally {
    await act(async () => root.unmount());
  }
});

test("the workspace command control uses a command identity distinct from chat search", async () => {
  const root = createRoot(host());
  let commands = 0;
  try {
    await act(async () => root.render(<SidebarNav workspace="Dime" items={[{ id: "chat", label: "Ask", icon: <span /> }]} activeNav="chat" recents={[]} onNavigate={() => {}} onNewChat={() => {}} onPick={() => {}} onCommand={() => { commands += 1; }} />));
    const commandButton = document.querySelector<HTMLButtonElement>('[aria-label="Open command menu"]');
    assert.ok(commandButton, "command control is named for the command menu");
    assert.ok(document.querySelector('input[aria-label="Search chats"]'), "chat search keeps the magnifier scope");
    assert.equal(document.querySelector('[aria-label="Search"]'), null, "no ambiguously named search button remains");
    await act(async () => commandButton!.click());
    assert.equal(commands, 1);
  } finally {
    await act(async () => root.unmount());
  }
});

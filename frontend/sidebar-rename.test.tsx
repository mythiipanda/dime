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

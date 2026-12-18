import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";

function freshDom() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
  });
  return dom;
}

const winners = [
  { season: "2025-26", player: "Shai Gilgeous-Alexander", share: 0.939, firstVotes: 83, source: "basketball_reference" },
  { season: "2024-25", player: "Nikola Jokić", share: 0.913, firstVotes: 71, source: "basketball_reference" },
  { season: "2023-24", player: "Shai Gilgeous-Alexander", share: 0.88, firstVotes: 64, source: "basketball_reference" },
  { season: "2022-23", player: "Nikola Jokić", share: 0.86, firstVotes: 60, source: "basketball_reference" },
];

test("non-consecutive repeat winners collapse into one row per player", async () => {
  const dom = freshDom();
  const { WinnerHistory } = await import("./components/dime/views/awards-winners");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => { root.render(createElement(WinnerHistory, { winners })); });
  const rows = [...host.querySelectorAll("th[scope='row']")].map(node => node.textContent);
  assert.deepEqual(rows, ["Shai Gilgeous-Alexander", "Nikola Jokić"], "each player appears exactly once even when wins are not adjacent");
  const text = host.textContent ?? "";
  assert.ok(text.indexOf("2025-26") < text.indexOf("2023-24"), "seasons stay in input order inside the player group");
  await act(async () => root.unmount());
});

test("winner history keys never duplicate under repeat winners", async () => {
  const dom = freshDom();
  const { WinnerHistory } = await import("./components/dime/views/awards-winners");
  const host = dom.window.document.getElementById("root")!;
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { errors.push(String(args[0])); };
  const root = createRoot(host);
  await act(async () => { root.render(createElement(WinnerHistory, { winners })); });
  console.error = original;
  assert.equal(errors.filter(message => message.includes("same key")).length, 0);
  await act(async () => root.unmount());
});

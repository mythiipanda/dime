import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import type { ScenarioMove } from "./lib/capsheet-fixture";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

const moveA: ScenarioMove = { kind: "waive", player: "Alpha Player", season: "2026-27" };
const trade: ScenarioMove[] = [
  { kind: "trade_out", player: "Beta Player", group: "deal" },
  { kind: "trade_in", player: "Delta Player", group: "deal" },
];
const moveC: ScenarioMove = { kind: "renounce", player: "Gamma Player", season: "2026-27" };

test("moving a single transaction past a trade preserves both rows and keeps the trade together", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  const host = dom.window.document.getElementById("root")!;
  const { default: ScenarioMoveList } = await import("./components/dime/ScenarioMoveList");
  let moves = [moveA, ...trade, moveC];
  let pending: ScenarioMove[] | null = null;
  const root = createRoot(host);
  const render = async () => {
    const current = moves;
    await act(async () => root.render(
      <ScenarioMoveList
        moves={current}
        groups={{}}
        labels={{ describe: (m) => `${m.kind} ${m.player}` }}
        onChange={(next) => { pending = next; }}
        reorderable
      />
    ));
    await flush();
  };
  await render();
  const rowsBefore = [...host.querySelectorAll("[data-scenario-move-row]")];
  assert.equal(rowsBefore.length, 3);
  assert.match(rowsBefore[1].textContent!, /Beta Player.*Delta Player/);
  const alphaRow = rowsBefore.find((row) => row.textContent?.includes("Alpha Player"))!;
  const laterButton = [...alphaRow.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Move later")!;
  await act(async () => { laterButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  assert.ok(pending, "the reorder produced a new move ordering");
  moves = pending!;
  await render();
  const rowsAfter = [...host.querySelectorAll("[data-scenario-move-row]")];
  const alphaRowAfter = rowsAfter.find((row) => row.textContent?.includes("Alpha Player"))!;
  assert.equal(alphaRowAfter, alphaRow);
  assert.equal(rowsAfter[0], rowsBefore[1]);
  assert.equal(rowsAfter[1], rowsBefore[0]);
  assert.deepEqual(moves, [...trade, moveA, moveC]);
  await act(async () => root.unmount());
  dom.window.close();
});

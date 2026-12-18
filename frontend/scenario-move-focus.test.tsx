import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import ScenarioMoveList from "./components/dime/ScenarioMoveList";
import type { ScenarioMove } from "./lib/capsheet-fixture";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const moves: ScenarioMove[] = [
  { kind: "waive", player: "Alpha Player", season: "2026-27" },
  { kind: "signing", player: "Beta Player", season: "2026-27", amount: 5000000 },
  { kind: "renounce", player: "Gamma Player", season: "2026-27" },
];

async function flush(ms = 30) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
}

function Harness() {
  const [current, setCurrent] = useState(moves);
  return <ScenarioMoveList moves={current} groups={{}} labels={{ describe: move => `${move.kind} ${move.player}` }} onChange={setCurrent} reorderable numbered />;
}

async function mountHarness() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<Harness />));
  await flush();
  return { host, root };
}

test("removing a move restores focus to the neighboring move instead of dropping to body", async () => {
  const { host, root } = await mountHarness();
  const betaRow = [...host.querySelectorAll<HTMLElement>("[data-scenario-move-row]")].find(row => row.textContent?.includes("Beta Player"))!;
  const remove = [...betaRow.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Remove")!;
  remove.focus();
  assert.equal(document.activeElement, remove);
  await act(async () => remove.click());
  await flush();
  const active = document.activeElement as HTMLElement;
  assert.ok(active.matches("[data-scenario-move-row]"), "focus lands on a remaining row");
  assert.match(active.textContent ?? "", /Gamma Player/, "the next row receives context after the middle removal");
  assert.doesNotMatch(host.textContent ?? "", /Beta Player/);
  await act(async () => root.unmount());
  host.remove();
});

test("splitting a grouped trade keeps focus on the first resulting move", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  function TradeHarness() {
    const [current, setCurrent] = useState<ScenarioMove[]>([
      { kind: "trade_out", player: "Alpha Player", season: "2026-27", group: "trade-1" },
      { kind: "trade_in", player: "Beta Player", season: "2026-27", group: "trade-1" },
      { kind: "waive", player: "Gamma Player", season: "2026-27" },
    ]);
    return <ScenarioMoveList moves={current} groups={{ "trade-1": { partner: "DEN" } }} labels={{ describe: move => `${move.kind} ${move.player}` }} onChange={setCurrent} reorderable numbered />;
  }
  await act(async () => root.render(<TradeHarness />));
  await flush();
  const split = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Split")!;
  split.focus();
  await act(async () => split.click());
  await flush();
  const active = document.activeElement as HTMLElement;
  assert.ok(active.matches("[data-scenario-move-row]"), "focus lands on a split move row");
  assert.match(active.textContent ?? "", /Alpha Player/);
  await act(async () => root.unmount());
  host.remove();
});

test("reordering to a boundary moves focus to the enabled reverse control", async () => {
  const { host, root } = await mountHarness();
  const rowNamed = (name: string) => [...host.querySelectorAll<HTMLElement>("[data-scenario-move-row]")].find(row => row.textContent?.includes(name))!;
  const later = () => rowNamed("Alpha Player").querySelector<HTMLButtonElement>('[data-move-action="later"]')!;
  later().focus();
  await act(async () => later().click());
  await flush();
  assert.equal((document.activeElement as HTMLElement).dataset.moveAction, "later");
  await act(async () => (document.activeElement as HTMLButtonElement).click());
  await flush();
  const active = document.activeElement as HTMLButtonElement;
  assert.equal(active.dataset.moveAction, "earlier", "the reverse control stays enabled at the end boundary");
  assert.ok(rowNamed("Alpha Player").contains(active));
  await act(async () => root.unmount());
  host.remove();
});

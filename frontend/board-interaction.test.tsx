import { testDom } from "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { BoardsPanel } from "./components/BoardsPanel";
import { ComparisonBoardEditor } from "./components/ComparisonBoards";
import { boardTemplates, boardsArePersistent, newBoard, saveBoard, type BoardMetric } from "./lib/boards";
import { emptyComparisonBoard } from "./lib/comparison-boards";

const metrics: BoardMetric[] = [
  { id: "ppg", label: "Points", category: "Scoring", unit: "per_game", table: "silver_player_season", column: "PTS", higher_is_better: true, definition: "Points per game." },
  { id: "apg", label: "Assists", category: "Scoring", unit: "per_game", table: "silver_player_season", column: "AST", higher_is_better: true, definition: "Assists per game." },
];

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(testDom.window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new testDom.window.Event("input", { bubbles: true }));
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
    await new Promise(resolve => setTimeout(resolve, 30));
  });
}

test("a failed save can be retried without retyping either kind of board", async () => {
  const { window } = testDom;
  const host = window.document.createElement("div");
  window.document.body.replaceChildren(host);
  window.localStorage.clear();
  Object.assign(globalThis, { localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(host);
  const proto = Object.getPrototypeOf(window.localStorage);
  const write = proto.setItem;
  const previous = globalThis.fetch;
  const attempts: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/metrics")) return Response.json({ ok: true, metrics });
    if (init?.method === "PATCH") {
      attempts.push(JSON.parse(String(init.body)).title);
      return attempts.length === 1 ? new Response(null, { status: 503 }) : Response.json({ ok: true });
    }
    return Response.json({ kind: "comparison_board", title: "Before", payload: emptyComparisonBoard("player") });
  };
  const retry = async () => {
    const button = [...host.querySelectorAll("button")].find(b => b.textContent === "Retry save");
    assert.ok(button);
    await click(button);
    assert.equal(host.querySelector('[role="alert"]'), null);
  };
  try {
    const board = saveBoard(newBoard());
    proto.setItem = () => { throw new Error("quota"); };
    saveBoard({ ...board, title: "Memory edit" });
    await act(async () => root.render(<BoardsPanel boardId={board.id} onOpen={() => {}} onAsk={() => {}} />));
    assert.match(host.textContent!, /lost on reload/);
    proto.setItem = write;
    await retry();
    assert.equal(boardsArePersistent(), true);
    assert.match(window.localStorage.getItem("dime_boards_v1")!, /Memory edit/);
    window.localStorage.setItem("dime_object_token:obj-comparison", "test");
    await act(async () => root.render(<ComparisonBoardEditor objectId="obj-comparison" onOpen={() => {}} />));
    const title = host.querySelector("textarea")!;
    await act(async () => {
      title.focus();
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(title, "After");
      title.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await act(async () => title.blur());
    assert.match(host.textContent!, /could not be saved/);
    await retry();
    assert.deepEqual(attempts, ["After", "After"]);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    proto.setItem = write;
  }
});

test("board setup controls remain mounted and keep focus through multi-add flows", async () => {
  testDom.window.document.body.innerHTML = "<div id='root'></div>";
  testDom.window.localStorage.clear();
  Object.assign(globalThis, { localStorage: testDom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  const board = saveBoard(newBoard(boardTemplates.find(template => template.id === "blank")!));
  let failResolve = true;
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const path = String(input);
    if (path.includes("/api/boards/metrics")) return Response.json({ ok: true, metrics });
    if (path.includes("/api/boards/fill")) return Response.json({ ok: true, players: { "201939": { name: "Stephen Curry", team: "GSW" } }, cells: { "201939": { ppg: { value: 25.5, citation: { table: "silver_player_season", column: "PTS", season: "2025-26", sql: "select fixture", params: [], source: "fixture", fetched_at: "2026-11-20", row_key: { PLAYER_ID: 201939 } } } } } });
    if (path.includes("/api/resolve")) return failResolve ? Response.json({}, { status: 500 }) : Response.json({ rows: { players: [{ id: 201939, full_name: "Stephen Curry" }] } });
    if (path.includes("/api/objects")) return Response.json({ ok: true, objects: [] });
    return Response.json({ ok: true });
  };
  function Harness() {
    const [id, setId] = useState<string | null>(board.id);
    return <BoardsPanel boardId={id} onOpen={setId} onAsk={() => {}} />;
  }
  const host = testDom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Harness />));
    const addPlayer = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Add player"));
    assert.ok(addPlayer);
    await click(addPlayer!);
    const playerSearch = testDom.window.document.querySelector<HTMLInputElement>('input[aria-label="Find a player"]');
    assert.ok(playerSearch);
    await act(async () => {
      setInputValue(playerSearch!, "cur");
      await new Promise(resolve => setTimeout(resolve, 260));
    });
    assert.ok(testDom.window.document.body.textContent?.includes("Player search is unavailable"), "a failed player search is not misreported as an empty result");
    failResolve = false;
    const retrySearch = [...testDom.window.document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Retry");
    assert.ok(retrySearch);
    await click(retrySearch!);
    await act(async () => new Promise(resolve => setTimeout(resolve, 260)));
    const hit = [...testDom.window.document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Stephen Curry"));
    assert.ok(hit);
    hit!.focus();
    await click(hit!);
    assert.equal(testDom.window.document.activeElement, playerSearch, "selecting a player returns focus to the search field instead of dropping it with the removed result");
    const addMetric = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Add metric"));
    assert.ok(addMetric);
    await click(addMetric!);
    const metricSearch = testDom.window.document.querySelector<HTMLInputElement>('input[aria-label="Search metrics"]');
    assert.ok(metricSearch);
    await act(async () => setInputValue(metricSearch!, "points"));
    const addPoints = [...testDom.window.document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent?.startsWith("Add") && button.textContent.includes("Points"));
    assert.ok(addPoints);
    addPoints!.focus();
    await click(addPoints!);
    assert.ok(testDom.window.document.querySelector('[role="dialog"]'), "the metric picker stays open when the first metric completes the board");
    assert.equal(metricSearch!.value, "", "adding a metric clears the search for the next pick");
    assert.equal(testDom.window.document.activeElement, metricSearch, "adding a metric returns focus to the search field");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
  }
});

test("metric picker explains catalog loading and failure instead of opening empty", async () => {
  testDom.window.document.body.innerHTML = "<div id='root'></div>";
  testDom.window.localStorage.clear();
  Object.assign(globalThis, { localStorage: testDom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  const board = saveBoard(newBoard(boardTemplates.find(template => template.id === "blank")!));
  let rejectMetrics: ((error: Error) => void) | null = null;
  let metricCalls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const path = String(input);
    if (path.includes("/api/boards/metrics")) {
      metricCalls += 1;
      if (metricCalls === 1) return new Promise<Response>((_resolve, reject) => { rejectMetrics = reject; });
      return Response.json({ ok: true, metrics });
    }
    if (path.includes("/api/objects")) return Response.json({ ok: true, objects: [] });
    return Response.json({ ok: true });
  };
  function Harness() {
    const [id, setId] = useState<string | null>(board.id);
    return <BoardsPanel boardId={id} onOpen={setId} onAsk={() => {}} />;
  }
  const host = testDom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Harness />));
    const addMetric = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Add metric"));
    assert.ok(addMetric);
    await click(addMetric!);
    assert.ok([...testDom.window.document.querySelectorAll('[role="dialog"]')].some(dialog => dialog.textContent?.includes("Loading metrics")), "a pending catalog has explicit loading feedback");
    assert.ok(rejectMetrics);
    await act(async () => {
      rejectMetrics!(new Error("catalog offline"));
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    const dialog = testDom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog?.textContent?.includes("catalog offline"), "a failed catalog explains itself inside the picker");
    const retry = [...testDom.window.document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Retry");
    assert.ok(retry);
    await click(retry!);
    await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    assert.ok(testDom.window.document.querySelector('input[aria-label="Search metrics"]'), "retry restores the searchable metric catalog");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
  }
});

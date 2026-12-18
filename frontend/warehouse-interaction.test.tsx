import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import WarehouseView from "./components/dime/views/WarehouseView";
import { WarehouseSampleGrid } from "./components/dime/views/warehouse/sample-grid";
import { TableScrollRegion } from "./components/dime/views/warehouse/scroll-region";

const freshness = { state: "recorded" as const, last_fetch: "2026-11-20T12:00:00Z", data_through: "2026-11-19", sources: ["nba_api"], metadata_columns: { fetched_at: true, source: true, season: true } };
const coverage = { season_count: 1, season_min: "2025-26", season_max: "2025-26", data_through: "2026-11-19" };
const columns = [
  { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
  { name: "TEAM", type: "VARCHAR", unit: null, note: null, nullable: true },
  { name: "NET_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
];
const table = (name: string) => ({ name, layer: "silver" as const, row_count: 2, column_count: columns.length, columns, freshness, coverage });
const detail = (name: string) => ({ ok: true, table: name, layer: "silver", count: 2, columns, rows: [
  { PLAYER_NAME: "Draymond Green", TEAM: "GSW", NET_RATING: -12.7 },
  { PLAYER_NAME: "Jaylen Brown", TEAM: "BOS", NET_RATING: 10.7 },
], seasons: ["2025-26"], last_fetch: freshness.last_fetch, data_through: freshness.data_through, sources: ["nba_api"], freshness, coverage, limit: 100, offset: 0, returned: 2 });

async function mount(element: React.ReactElement, fetcher: typeof fetch, check: (host: HTMLElement, dom: JSDOM) => Promise<void>) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const previous = globalThis.fetch;
  globalThis.fetch = fetcher;
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(element));
    await check(host, dom);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
}

test("warehouse table switching preserves the switcher element so focus can return", async () => {
  const fetcher = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/warehouse/tables")) return Response.json({ ok: true, warehouse: {}, layers: { silver: { available: true, table_count: 2 }, gold: { available: false, table_count: 0 } }, tables: [table("silver_advanced"), table("silver_player_game")], metadata_scope: {} });
    if (url.includes("/api/warehouse/tables/")) return Response.json(detail(decodeURIComponent(url.split("/api/warehouse/tables/")[1].split("?")[0])));
    return Response.json({ ok: true });
  };
  await mount(<WarehouseView />, fetcher, async (host, dom) => {
    await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
    const before = host.querySelector<HTMLElement>('[aria-label^="Warehouse table:"]');
    assert.ok(before);
    await act(async () => before!.click());
    const option = [...dom.window.document.querySelectorAll<HTMLElement>('[aria-label="Warehouse table list"] button')].find(button => button.textContent === "Player game");
    assert.ok(option);
    await act(async () => option!.click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
    const after = host.querySelector<HTMLElement>('[aria-label^="Warehouse table:"]');
    assert.ok(after);
    assert.equal(after, before, "the table switcher is not remounted when the selected table changes");
    assert.equal(after?.getAttribute("aria-label"), "Warehouse table: Player game");
  });
});

test("selecting a table from the browser list hands focus to its replacement switcher", async () => {
  const fetcher = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/warehouse/tables")) return Response.json({ ok: true, warehouse: {}, layers: { silver: { available: true, table_count: 2 }, gold: { available: false, table_count: 0 } }, tables: [table("silver_advanced"), table("silver_player_game")], metadata_scope: {} });
    if (url.includes("/api/warehouse/tables/")) return Response.json(detail(decodeURIComponent(url.split("/api/warehouse/tables/")[1].split("?")[0])));
    return Response.json({ ok: true });
  };
  await mount(<WarehouseView />, fetcher, async (host, dom) => {
    await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
    const trigger = host.querySelector<HTMLElement>('[aria-label^="Warehouse table:"]');
    assert.ok(trigger);
    await act(async () => trigger!.click());
    const browseAll = [...dom.window.document.querySelectorAll<HTMLElement>("button")].find(button => button.textContent === "All tables");
    assert.ok(browseAll);
    await act(async () => browseAll!.click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
    const listButton = [...host.querySelectorAll<HTMLElement>("aside button")].find(button => button.textContent?.includes("Player game"));
    assert.ok(listButton);
    listButton!.focus();
    await act(async () => listButton!.click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 50)));
    const active = dom.window.document.activeElement as HTMLElement | null;
    assert.equal(active?.getAttribute("aria-label"), "Warehouse table: Player game", "focus does not disappear with the removed table-list button");
  });
});

test("table scroll regions honor their declared height cap", async () => {
  await mount(<TableScrollRegion label="Fixture rows" maxHeight={288}><div style={{ height: 900 }}>rows</div></TableScrollRegion>, async () => Response.json({}), async host => {
    const region = host.querySelector<HTMLElement>('[role="region"]');
    assert.equal(region?.style.maxHeight, "288px");
  });
});

test("touch row actions use one compliant target and keep pin actions reversible", async () => {
  const originalTouchPoints = globalThis.navigator.maxTouchPoints;
  Object.defineProperty(globalThis.navigator, "maxTouchPoints", { configurable: true, value: 1 });
  try {
    await mount(<WarehouseSampleGrid columns={columns} rows={[{ PLAYER_NAME: "Draymond Green", TEAM: "GSW", NET_RATING: -12.7 }]} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set(["TEAM"]) }} fitted width={318} version={1} sorting={[]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async (host, dom) => {
      const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Actions for Draymond Green"]');
      assert.ok(trigger, "touch rows expose one actions target instead of two undersized icon targets");
      assert.ok(trigger!.className.includes("min-h-11") && trigger!.className.includes("min-w-11"));
      assert.equal(host.querySelector('button[aria-label="Compare Draymond Green"]'), null, "precision-pointer action buttons are not duplicated in the touch row");
      await act(async () => trigger!.click());
      const pin = dom.window.document.querySelector<HTMLElement>('button[aria-label="Pin Draymond Green"]');
      assert.ok(pin);
      await act(async () => pin!.click());
      await act(async () => trigger!.click());
      assert.ok(dom.window.document.querySelector('button[aria-label="Unpin Draymond Green"]'), "the touch menu reflects reversible pin state");
    });
  } finally {
    Object.defineProperty(globalThis.navigator, "maxTouchPoints", { configurable: true, value: originalTouchPoints });
  }
});

test("narrow warehouse grids compress within the viewport instead of hiding the first metric", async () => {
  await mount(<WarehouseSampleGrid columns={columns} rows={[{ PLAYER_NAME: "Draymond Green", TEAM: "GSW", NET_RATING: -12.7 }]} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set(["TEAM"]) }} fitted width={318} version={1} sorting={[{ id: "NET_RATING", desc: false }]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async host => {
    const widths = [...host.querySelectorAll<HTMLElement>("colgroup col")].map(col => Number.parseFloat(col.style.width));
    assert.ok(widths.reduce((sum, width) => sum + width, 0) <= 318.1, `the fitted grid stays inside its 318px viewport (got ${widths.join(",")})`);
    assert.ok(widths[3] >= 72, `the first metric retains enough width for signed values (got ${widths[3]})`);
    assert.ok(widths[1] <= 112.1, `the identity column donates slack before the metric becomes unreadable (got ${widths[1]})`);
  });
});

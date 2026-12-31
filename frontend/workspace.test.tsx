import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { HomeContent, HomeView } from "./components/shell/WorkspaceViews";
import WarehouseView from "./components/dime/views/WarehouseView";
import { splitSmallSamples, WarehouseSampleGrid } from "./components/dime/views/warehouse/sample-grid";
import type { SortingState } from "@tanstack/react-table";
import { tableDisplayName } from "./components/dime/views/warehouse/table-identity";
import { PromptBar } from "./components/ds/PromptBar";
import { ShotsExplorer } from "./components/shell/ShotsExplorer";
import TradesView from "./components/dime/views/TradesView";
import MorningPage from "./components/dime/views/MorningPage";
import MatchupsView from "./components/dime/views/MatchupsView";
import { MatchupDossierSections } from "./components/dime/views/MatchupDossierSections";
import CompareView from "./components/dime/views/CompareView";
import { CompareEmptyState } from "./components/dime/views/compare-starter";
import { playerSlotColor, shortPlayerName } from "./components/dime/views/compare-slots";
import { ComparePlayerStrip } from "./components/dime/views/compare-player-strip";
import { CompareVerdict } from "./components/dime/views/compare-verdict";
import { compareBlockError } from "./components/dime/views/compare-errors";
import DraftView from "./components/dime/views/DraftView";
import type { HomeSnapshot } from "./lib/warehouse";
import { loadMatchupGameEvidence } from "./lib/matchup-game-evidence";
import type { MatchupDossierData, TeamMatchupSource } from "./lib/matchup-dossier";
import { TEAM_COLORS } from "./lib/team-colors";

const snapshot: HomeSnapshot = { date: "2026-11-19", schedule: { available: false, table: "silver_scoreboard", games: [], next_date: null, seasons: [], last_fetch: null }, snapshot: { table: "silver_team_ratings", season: "2025-26", rows: [{ TEAM_NAME: "Boston", GP: 82, NET_RATING: 10.3 }], last_fetch: "2026-04-13" } };
const warehouseFreshness = { state: "recorded" as const, last_fetch: "2026-04-13", data_through: "2026-04-12", sources: ["test"], metadata_columns: { fetched_at: true, source: true, season: true } };
const warehouseCoverage = { season_count: 1, season_min: "2025-26", season_max: "2025-26", data_through: "2026-04-12" };
const warehouseTableFixture = (name: string, columns: { name: string; type: string; unit: string | null; note: string | null; nullable: boolean | null }[] = []) => ({ name, layer: "silver" as const, row_count: 3, column_count: columns.length, columns, freshness: warehouseFreshness, coverage: warehouseCoverage });
const warehouseDetailFixture = (overrides: Record<string, unknown> = {}) => ({ ok: true, table: "silver_advanced", layer: "silver", count: 3, columns: [], rows: [], seasons: ["2025-26"], last_fetch: "2026-04-13", data_through: "2026-04-12", sources: ["test"], freshness: warehouseFreshness, coverage: warehouseCoverage, limit: 25, offset: 0, returned: 0, ...overrides });
const warehouseCatalogFixture = (tables: ReturnType<typeof warehouseTableFixture>[]) => ({ ok: true, warehouse: {}, layers: { silver: { available: true, table_count: tables.length }, gold: { available: false, table_count: 0 } }, tables, metadata_scope: {} });

async function mount(element: React.ReactElement, fetcher: typeof fetch, check: (host: HTMLElement, dom: JSDOM) => Promise<void>, url = "http://localhost") {
  const dom = new JSDOM("<div id='root'></div>", { url });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  const previous = globalThis.fetch;
  globalThis.fetch = fetcher;
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try { await act(async () => root.render(element)); await check(host, dom); }
  finally { await act(async () => root.unmount()); globalThis.fetch = previous; dom.window.close(); }
}

test("Home distinguishes absent and empty schedules, renders next date and cites real snapshots", () => {
  const html = renderToStaticMarkup(<HomeContent data={snapshot} />);
  assert.match(html, /No games today/); assert.match(html, /Schedule data is unavailable/); assert.match(html, /silver_team_ratings/); assert.match(html, /2025-26/); assert.match(html, /2026-04-13/); assert.match(html, /\+10.3/); assert.doesNotMatch(html, /Sample data|injur/i);
  const scheduled = { ...snapshot, schedule: { ...snapshot.schedule, available: true, next_date: "2026-11-20" } };
  assert.match(renderToStaticMarkup(<HomeContent data={scheduled} />), /Next scheduled date: 2026-11-20/);
  const games = { ...snapshot, schedule: { ...snapshot.schedule, available: true, games: [{ GAME_ID: "1", VISITOR_TEAM_ABBREVIATION: "BOS", HOME_TEAM_ABBREVIATION: "NYK", _season: "2026-27", GAME_STATUS_TEXT: "7:30 PM" }] } };
  const slate = renderToStaticMarkup(<HomeContent data={games} />);
  assert.match(slate, /BOS at NYK/); assert.match(slate, /silver_scoreboard/); assert.match(slate, /2026-27/); assert.doesNotMatch(slate, /No games today/);
  const calendar = { ...snapshot, schedule: { ...snapshot.schedule, available: true, table: "silver_schedule", games: [{ id: "2", name: "Atlanta Hawks at Toronto Raptors", date: "2026-11-20T01:30Z", _season: "2026-27" }] } };
  const calendarHtml = renderToStaticMarkup(<HomeContent data={calendar} />);
  assert.match(calendarHtml, /Atlanta Hawks at Toronto Raptors/); assert.match(calendarHtml, /8:30 PM ET/); assert.match(calendarHtml, /silver_schedule/);
  assert.match(renderToStaticMarkup(<HomeContent data={{ ...snapshot, snapshot: { ...snapshot.snapshot, rows: [] } }} />), /No team ratings are available/);
});

test("Home errors never substitute invented data", async () => {
  await mount(<HomeView onAsk={() => {}} />, async () => new Response("offline", { status: 503 }), async host => {
    assert.match(host.textContent!, /League data could not be loaded/); assert.match(host.textContent!, /No sample data is shown/); assert.ok(host.querySelector('[role="alert"]'));
  });
});

test("Data uses actual schema and types for arbitrary silver tables, including empty and error states", async () => {
  const calls: string[] = [];
  await mount(<WarehouseView />, async input => {
    const url = String(input); calls.push(url);
    const columns = [
      { name: "NET_RATING", type: "DECIMAL(10,2)", unit: null, note: null, nullable: true },
      { name: "GP", type: "INTEGER", unit: null, note: null, nullable: true },
      { name: "MIN", type: "DOUBLE", unit: "minutes_per_game", note: null, nullable: true },
    ];
    if (url.endsWith("/api/warehouse/tables")) return Response.json(warehouseCatalogFixture(["silver_advanced", "silver_empty", "silver_broken"].map(name => warehouseTableFixture(name, columns))));
    if (url.includes("silver_broken")) return new Response("offline", { status: 500 });
    if (url.includes("/warehouse/tables/")) return Response.json(warehouseDetailFixture({ columns, rows: url.includes("silver_empty") ? [] : [{ NET_RATING: 10.3, GP: 8, MIN: 4.2 }], returned: url.includes("silver_empty") ? 0 : 1 }));
    return Response.json({ ok: true, revision: "revision" });
  }, async (host, dom) => {
    const openColumns = async () => {
      const button = host.querySelector<HTMLElement>("button[aria-label^=\"Columns,\"]");
      assert.ok(button, "columns menu trigger renders");
      await act(async () => button!.click());
    };
    assert.match(host.textContent!, /10.3/); assert.match(host.textContent!, /through Apr 12/); assert.doesNotMatch(host.textContent!, /2026-04-12/);
    const initialHeaders = [...host.querySelectorAll("thead th")].map(header => header.textContent ?? "");
    const ratingIndex = initialHeaders.findIndex(text => text.includes("NET RTG"));
    const gamesIndex = initialHeaders.findIndex(text => text.includes("GP"));
    const minutesIndex = initialHeaders.findIndex(text => text.includes("MIN/G"));
    assert.ok(ratingIndex >= 0 && gamesIndex > ratingIndex && minutesIndex > ratingIndex, "the rating family leads and bookkeeping context is demoted behind it");
    assert.match(host.textContent!, /3 rows/, "the toolbar keeps a persistent row-count anchor after loading finishes");
    const dataTrigger = host.querySelector<HTMLElement>('button[aria-label*="Show source and freshness details"]');
    assert.ok(dataTrigger, "provenance detail lives behind one quiet disclosure trigger");
    assert.equal(dataTrigger?.textContent, "", "rows, source, and freshness stay as plain metadata rather than control copy");
    assert.match(dataTrigger?.getAttribute("aria-label") ?? "", /3 rows, Test, through Apr 12, 2026/, "the information affordance announces the coupled provenance summary");
    assert.ok(dataTrigger?.querySelector("svg"), "the provenance popover opens from a compact information affordance");
    const sampleToggle = host.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label^="Include small samples"]');
    assert.equal(sampleToggle?.closest("section"), dataTrigger?.closest("section"), "the small-sample filter lives in the grid control row");
    assert.ok(sampleToggle && dataTrigger && Boolean(sampleToggle.compareDocumentPosition(dataTrigger) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING), "the small-sample filter precedes the provenance control");
    assert.equal(sampleToggle?.checked, true, "small samples are included by default");
    assert.match(sampleToggle?.closest("label")?.textContent ?? "", /under 150 total min/, "the sample threshold stays visible inline");
    await act(async () => sampleToggle!.click());
    assert.doesNotMatch(host.textContent!, /10\.3/, "turning the filter off removes small-sample rows");
    assert.match(host.textContent!, /All rows are small samples/, "an all-filtered grid explains its empty state");
    await act(async () => sampleToggle!.click());
    assert.match(host.textContent!, /10\.3/, "turning the filter back on restores the row");
    await act(async () => dataTrigger!.click());
    assert.match(document.body.textContent!, /Data through/);
    const fetchedRow = [...document.querySelectorAll<HTMLElement>("dd")].find(item => item.textContent?.includes("Apr 13, 2026"));
    assert.ok(fetchedRow?.className.includes("text-orange"), "a fetch stale beyond the refresh cycle carries the warm tone in the provenance detail");
    assert.ok(fetchedRow?.textContent?.includes("ago"), "relative age appears with the exact fetch time in the provenance detail");
    await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await act(async () => new Promise(resolve => setTimeout(resolve, 180)));
    assert.equal(host.querySelector('input[aria-label="Filter columns in this table"]'), null, "column filtering lives inside the columns popover rather than the toolbar");
    await openColumns();
    assert.ok(document.querySelector('input[aria-label="Filter columns in this table"]'), "the columns popover owns the column filter field");
    assert.match(document.body.textContent!, /3 of 3 columns/, "the column count rides inside the columns popover rather than the toolbar trigger");
    assert.match(document.body.textContent!, /DECIMAL\(10,2\)/);
    assert.equal(host.querySelector("h1")?.textContent, "Advanced metrics"); assert.match(host.textContent!, /Player impact/); assert.doesNotMatch(host.textContent!, /silver_advanced/); assert.equal(host.querySelector<HTMLElement>('[aria-label="Copy table name silver_advanced"]')?.title, "silver_advanced");
    assert.equal(host.querySelector('[aria-label="Back to all warehouse tables"]'), null, "the table switcher owns table escape without a duplicate header back-link");
    assert.ok(calls.some(url => url.includes("/warehouse/tables/silver_advanced"))); assert.ok(!calls.some(url => url.includes("/datasets/advanced")));
    const tableOption = (label: string) => [...document.querySelectorAll<HTMLElement>('[aria-label="Warehouse table list"] button')].find(button => button.textContent?.includes(label));
    assert.equal(host.querySelector<HTMLElement>('[aria-label^="Warehouse table:"]')?.getAttribute("aria-label"), "Warehouse table: Advanced metrics", "the table switcher announces the natural table name rather than the warehouse slug");
    await act(async () => host.querySelector<HTMLElement>('[aria-label^="Warehouse table:"]')!.click());
    const emptyOption = tableOption("Empty");
    assert.equal(emptyOption?.title.includes("silver_empty"), false, "table picker metadata does not expose the raw slug");
    await act(async () => emptyOption!.click());
    assert.match(host.textContent!, /No rows match this selection/);
    await openColumns();
    assert.match(document.body.textContent!, /DECIMAL/);
    await act(async () => host.querySelector<HTMLElement>('[aria-label^="Warehouse table:"]')!.click());
    await act(async () => tableOption("Broken")!.click());
    assert.match(host.textContent!, /Could not load this table/);
    await act(async () => host.querySelector<HTMLElement>('[aria-label^="Warehouse table:"]')!.click());
    await act(async () => tableOption("All tables")!.click());
    assert.ok(host.querySelector('input[aria-label="Search tables and columns"]'), "the switcher menu returns to the complete table browser");
  });
});

test("Warehouse sample grid renders only data columns with a contained scrollbar", async () => {
  const columns = Array.from({ length: 9 }, (_, index) => ({ name: `c${index + 1}`, type: "VARCHAR", unit: null, note: null, nullable: true }));
  const row = Object.fromEntries(columns.map((column, index) => [column.name, index === 8 ? "hidden-value" : `value-${index}`]));
  await mount(<WarehouseSampleGrid columns={columns.slice(0, 8)} rows={[row]} shape={{ playerNameCol: null, teamCols: new Set<string>() }} fitted width={900} version={1} sorting={[]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async host => {
    assert.equal(host.querySelector('input[aria-label*="vertical scroll"]'), null);
    const region = host.querySelector('[role="region"]') as HTMLElement;
    assert.equal(host.querySelector('input[type="range"]'), null, "scrolling stays on the region itself without slider furniture");
    assert.ok(region.style.maxHeight, "sample grid owns a viewport-bounded vertical scrollport");
    assert.ok(region.className.includes("overflow-auto"), "sample grid scrolls vertically inside the region");
    const cells = [...host.querySelectorAll("tbody tr:first-child td")];
    assert.equal(cells.length, 9);
    assert.equal(cells[0]?.textContent, "1", "the grid carries a persistent ordinal position");
    assert.equal(cells.at(-1)?.textContent, "value-7");
    assert.doesNotMatch(host.textContent!, /hidden-value/);
    assert.doesNotMatch(host.textContent!, /C9/);
    const tableWidth = Number.parseFloat(host.querySelector("table")?.style.width ?? "0");
    assert.ok(tableWidth < 899, `fitted grid keeps surplus width at the trailing edge instead of stretching columns (got ${tableWidth})`);
    assert.ok(host.querySelector("tbody tr:first-child td")?.className.includes("border-b"), "dense rows carry hairline horizontal separators");
    assert.equal(host.querySelector("thead th button > span:first-child")?.childElementCount, 1, "headers without any scale hint stay on one compact line");
  });
});

test("Warehouse expanded sample grid keeps identity width tight and leaves trailing slack", async () => {
  const columns = [
    { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
    { name: "TEAM", type: "VARCHAR", unit: null, note: null, nullable: true },
    { name: "GP", type: "INTEGER", unit: null, note: null, nullable: true },
    { name: "MIN", type: "DOUBLE", unit: "minutes_per_game", note: null, nullable: true },
    { name: "NET_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
  ];
  const rows = [
    { PLAYER_NAME: "Alpha Wing", TEAM: "BOS", GP: 62, MIN: 31.4, NET_RATING: 7.4 },
    { PLAYER_NAME: "Shai Gilgeous-Alexander", TEAM: "OKC", GP: 74, MIN: 34.1, NET_RATING: 14.7 },
  ];
  await mount(<WarehouseSampleGrid columns={columns} rows={rows} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set<string>(["TEAM"]) }} fitted={false} width={900} version={1} sorting={[]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async host => {
    const widths = [...host.querySelectorAll<HTMLElement>("colgroup col")].map(col => Number.parseFloat(col.style.width ?? "0"));
    const total = widths.reduce((sum, width) => sum + width, 0);
    assert.equal(widths[0], 48, "the ordinal column stays compact while holding two accessible row actions");
    assert.ok(widths[1] <= 176, `identity column stays capped near long-name content width (got ${widths[1]})`);
    assert.ok(widths[2] < 100, `team column does not absorb numeric slack (got ${widths[2]})`);
    assert.ok(total < 600, `unneeded width remains at the trailing edge instead of opening interior moats (got ${total})`);
  });
});

test("Warehouse fraction columns render as percentages with curated labels", async () => {
  const columns = [
    { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
    { name: "E_OFF_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
    { name: "W_PCT", type: "DOUBLE", unit: "fraction_0_1", note: null, nullable: true },
  ];
  await mount(<WarehouseSampleGrid columns={columns} rows={[{ PLAYER_NAME: "Wing A", W_PCT: 0.537, E_OFF_RATING: 118.4 }]} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set<string>() }} fitted width={900} version={1} sorting={[]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async host => {
    const winHeader = [...host.querySelectorAll<HTMLElement>("thead th")].find(th => th.textContent?.includes("W%"));
    assert.ok(winHeader, "fraction columns use a rate label");
    assert.equal(winHeader?.querySelector("button > span:first-child > span:first-child")?.textContent, "W%");
    assert.match(winHeader?.textContent ?? "", /%/, "the percent scale stays attached to the label");
    assert.deepEqual([...host.querySelectorAll('thead th[scope="colgroup"]')].map(header => header.textContent), ["Impact", "Context"], "the analytical groups are named above the metric labels");
    assert.equal(host.querySelectorAll("thead tr").length, 2, "labels and scales share one persistent metric row below the group row");
    assert.match(host.textContent!, /Est\. OFF RTG\/100/);
    assert.match(host.textContent!, /\/100/, "the rating scale remains visible in its own header");
    assert.match(host.textContent!, /53\.7/);
    assert.doesNotMatch(host.textContent!, /0\.537/);
    assert.doesNotMatch(host.textContent!, /0–1/);
    const columnWidths = [...host.querySelectorAll<HTMLElement>("colgroup col")].map(col => Number.parseFloat(col.style.width ?? "0"));
    const tableWidth = Number.parseFloat(host.querySelector("table")?.style.width ?? "0");
    assert.ok(Math.abs(columnWidths.reduce((sum, width) => sum + width, 0) - tableWidth) < 2, "column widths sum to the table width");
  });
});
test("Warehouse sample grid sorts rows on header click with descending-first numerics", async () => {
  const columns = [
    { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
    { name: "NET_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
  ];
  const rows = [
    { PLAYER_NAME: "Alpha Wing", NET_RATING: 2.1 },
    { PLAYER_NAME: "Bravo Guard", NET_RATING: 9.4 },
    { PLAYER_NAME: "Charlie Big", NET_RATING: -3.2 },
  ];
  function Harness() {
    const [sorting, setSorting] = useState<SortingState>([]);
    return <WarehouseSampleGrid columns={columns} rows={rows} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set<string>() }} fitted width={900} version={1} sorting={sorting} onSortingChange={setSorting} sortable />;
  }
  await mount(<Harness />, async () => Response.json({}), async host => {
    const firstColumnValues = () => [...host.querySelectorAll("tbody tr td:nth-child(2)")].map(cell => cell.textContent);
    assert.deepEqual(firstColumnValues(), ["Alpha Wing", "Bravo Guard", "Charlie Big"]);
    const ratingHeader = [...host.querySelectorAll<HTMLElement>("thead th button")].find(button => button.textContent?.includes("NET RTG"));
    assert.ok(ratingHeader, "numeric header renders a sort control");
    await act(async () => ratingHeader!.click());
    assert.deepEqual(firstColumnValues(), ["Bravo Guard", "Alpha Wing", "Charlie Big"], "first numeric click sorts descending");
    await act(async () => ratingHeader!.click());
    assert.deepEqual(firstColumnValues(), ["Charlie Big", "Alpha Wing", "Bravo Guard"], "second click sorts ascending");
    const sortedTh = [...host.querySelectorAll("thead th")].find(th => th.getAttribute("aria-sort") === "ascending");
    assert.ok(sortedTh, "aria-sort exposes the active sort direction");
    assert.ok(ratingHeader!.querySelector("svg"), "active sort caret renders inline with the column label");
    const idleHeader = [...host.querySelectorAll<HTMLElement>("thead th button")].find(button => button.textContent?.includes("Player"));
    assert.ok(idleHeader, "text header renders a sort control");
    const idleCaret = [...idleHeader!.querySelectorAll("svg")].find(svg => !(svg.parentElement?.className.includes("absolute") ?? true));
    assert.equal(idleCaret, undefined, "inactive sort hints stay out of the label layout");
  });
});

test("Warehouse sample grid applies full metric scales with analytical width hierarchy", async () => {
  const columns = [
    { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
    { name: "GP", type: "INTEGER", unit: "games_played", note: null, nullable: true },
    { name: "MIN", type: "DOUBLE", unit: "minutes_per_game", note: null, nullable: true },
    { name: "PTS", type: "DOUBLE", unit: null, note: null, nullable: true },
    { name: "NET_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
  ];
  const rows = [{ PLAYER_ID: 1, PLAYER_NAME: "Alpha Wing", GP: 72, MIN: 34.2, PTS: 21.4, NET_RATING: 4.1 }];
  await mount(<WarehouseSampleGrid columns={columns} rows={rows} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set<string>() }} fitted width={760} version={1} sorting={[]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async host => {
    const headers = [...host.querySelectorAll<HTMLElement>("thead th")];
    const gamesHeader = headers.find(th => th.textContent?.includes("GP"));
    const minHeader = headers.find(th => th.textContent?.includes("MIN/G"));
    const ratingHeader = headers.find(th => th.textContent?.includes("NET RTG"));
    assert.ok(gamesHeader, "games use the standard compact label");
    assert.ok(minHeader?.textContent?.includes("/G"), "the per-game scale rides inline in the persistent header");
    assert.ok(ratingHeader?.textContent?.includes("/100"), "the rating scale is persistently visible without schema archaeology");
    assert.equal(host.querySelectorAll("thead tr").length, 2, "the fragmented scale tier is consolidated into the metric row below the group row");
    assert.equal(minHeader?.querySelector("button > span:first-child > span:first-child")?.textContent, "MIN/G");
    assert.doesNotMatch(host.textContent!, /minutes_per_game/, "raw unit slugs stay in schema metadata");
    assert.equal(minHeader?.title, "", "headers do not depend on browser-native slug tooltips");
    assert.equal(minHeader?.querySelector("button")?.getAttribute("aria-description"), "Minutes per game", "accessible labels do not repeat a scale already inside the metric name");
    assert.equal(host.querySelector("tbody img"), null, "dense warehouse rows omit tiny headshot strips");
    const allWidths = [...host.querySelectorAll<HTMLElement>("colgroup col")].map(col => Number.parseFloat(col.style.width ?? "0"));
    const playerWidth = allWidths[1];
    const gpWidth = allWidths[2];
    const minutesWidth = allWidths[3];
    const pointsWidth = allWidths[4];
    const ratingWidth = allWidths[5];
    assert.ok(gpWidth < minutesWidth && gpWidth < ratingWidth, `games played stays the most compact rhythm in the row (got GP ${gpWidth}, MIN ${minutesWidth}, NET ${ratingWidth})`);
    assert.ok(ratingWidth > pointsWidth, `the key rating column carries more analytical territory than production counts (got PTS ${pointsWidth}, NET ${ratingWidth})`);
    assert.ok(playerWidth <= 176, `the identity column stays capped near content width (got player ${playerWidth})`);
    const filledWidth = allWidths.reduce((sum, width) => sum + width, 0);
    assert.ok(filledWidth < 759, `surplus width remains at the trailing edge instead of inflating the column rhythm (got ${filledWidth})`);
  });
});
test("Warehouse compressed grid surrenders text slack before numeric pitch", async () => {
  const columns = [
    { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
    ...Array.from({ length: 7 }, (_, index) => ({ name: `NET_RATING_${index}`, type: "DOUBLE", unit: null, note: null, nullable: true })),
  ];
  const row: Record<string, unknown> = { PLAYER_NAME: "Giannis Antetokounmpo" };
  columns.slice(1).forEach(column => { row[column.name] = 4.1; });
  await mount(<WarehouseSampleGrid columns={columns} rows={[row]} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set<string>() }} fitted width={680} version={1} sorting={[]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async host => {
    const widths = [...host.querySelectorAll<HTMLElement>("colgroup col")].map(col => Number.parseFloat(col.style.width ?? "0"));
    assert.ok(widths[1] <= 152.5, `the identity column yields its slack first under compression (got ${widths[1]})`);
    assert.ok(Math.min(...widths.slice(2)) >= 56, `numeric columns keep their scanning floor (got ${widths.slice(2)})`);
    assert.ok(Math.max(...widths.slice(2)) < 78, `numeric columns compress as one rhythm after text slack is spent (got ${widths.slice(2)})`);
  });
});

test("Warehouse sample grid keeps scales attached to exact compact metric headers", async () => {
  const columns = [
    { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
    { name: "NET_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
    { name: "OFF_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
    { name: "DEF_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
    { name: "PIE", type: "DOUBLE", unit: null, note: null, nullable: true },
    { name: "TS_PCT", type: "DOUBLE", unit: "fraction_0_1", note: null, nullable: true },
    { name: "EFG_PCT", type: "DOUBLE", unit: "fraction_0_1", note: null, nullable: true },
    { name: "USG_PCT", type: "DOUBLE", unit: "fraction_0_1", note: null, nullable: true },
  ];
  const rows = [{ PLAYER_NAME: "Alpha Wing", NET_RATING: 4.1, OFF_RATING: 118.4, DEF_RATING: 114.3, TS_PCT: 0.585, EFG_PCT: 0.542, USG_PCT: 0.284, PIE: 0.149 }];
  await mount(<WarehouseSampleGrid columns={columns} rows={rows} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set<string>() }} fitted width={1100} version={1} sorting={[]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async (host, dom) => {
    assert.deepEqual([...host.querySelectorAll('thead th[scope="colgroup"]')].map(header => header.textContent), ["Impact", "Shooting"], "the analytical groups are named above the metric labels");
    const headerRows = host.querySelectorAll("thead tr");
    assert.equal(headerRows.length, 2, "labels and scales share one persistent metric row below the group row");
    const labelRow = headerRows[1];
    const headerNamed = (label: string) => [...labelRow!.querySelectorAll<HTMLElement>("th")].find(th => th.textContent?.includes(label));
    for (const label of ["NET RTG", "OFF RTG", "DEF RTG"]) {
      assert.ok(headerNamed(label)?.textContent?.includes("/100"), `${label} keeps its scale attached`);
    }
    for (const label of ["TS%", "eFG%", "USG%"]) {
      const header = headerNamed(label);
      assert.ok(header, `${label} header renders in exact metric language`);
    }
    assert.ok(headerNamed("PIE"), "impact uses its standard compact label");
    assert.equal([...labelRow!.querySelectorAll<HTMLElement>("th")].some(th => th.className.split(/\s+/).includes("border-l")), false, "scale families scan without vertical tick furniture");
    assert.equal(headerNamed("TS%")?.querySelector("button")?.getAttribute("aria-description"), "True shooting percentage, percent scale", "TS exposes its full metric name accessibly");
    assert.equal(headerNamed("PIE")?.querySelector("button")?.getAttribute("aria-description"), "Player impact estimate, 0 to 1 scale", "PIE exposes its full metric name and scale accessibly");
    const tsButton = headerNamed("TS%")?.querySelector("button");
    const pointerEnter = new dom.window.Event("pointerenter") as PointerEvent;
    Object.assign(pointerEnter, { pointerType: "mouse", pointerId: 1, buttons: 0 });
    await act(async () => { tsButton!.dispatchEvent(pointerEnter); });
    await act(async () => new Promise(resolve => setTimeout(resolve, 160)));
    assert.match(document.body.textContent!, /True shooting percentage/, "hovering the header still exposes the complete definition in Dime's tooltip");
  });
});
test("Warehouse sample grid keeps adjacent unit scales visible without exposing raw metadata", async () => {
  const columns = [
    { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
    { name: "MIN", type: "DOUBLE", unit: "minutes_per_game", note: null, nullable: true },
    { name: "POSS", type: "DOUBLE", unit: "possessions_per_game", note: null, nullable: true },
    ...Array.from({ length: 7 }, (_, index) => ({ name: `m${index}`, type: "DOUBLE", unit: null, note: null, nullable: true })),
  ];
  const row: Record<string, unknown> = { PLAYER_NAME: "Alpha Wing", MIN: 34.2, POSS: 101.3 };
  columns.slice(3).forEach(column => { row[column.name] = 1.5; });
  await mount(<WarehouseSampleGrid columns={columns} rows={[row]} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set<string>() }} fitted width={520} version={1} sorting={[]} onSortingChange={() => {}} sortable />, async () => Response.json({}), async host => {
    assert.doesNotMatch(host.textContent!, /\u2026|&hellip;/, "no ellipsis anywhere in header microcopy");
    assert.equal((host.querySelector("thead")?.textContent?.match(/\/G/g) ?? []).length, 2, "minutes and possessions each carry the per-game scale in their own persistent header");
    const labelRow = host.querySelector("thead tr:last-child");
    const possHeader = [...labelRow!.querySelectorAll<HTMLElement>("th")].find(th => th.textContent?.includes("POSS/G"));
    const minHeader = [...labelRow!.querySelectorAll<HTMLElement>("th")].find(th => th.textContent?.includes("MIN/G"));
    assert.ok(minHeader);
    assert.equal(possHeader?.title, "", "browser-native slug tooltips are gone");
    assert.doesNotMatch(host.textContent!, /possessions_per_game|minutes_per_game/, "raw unit slugs stay in schema metadata, not the visible header");
  });
});
test("Warehouse table labels render as natural language rather than slugs", () => {
  assert.equal(tableDisplayName({ name: "silver_pts_leaders", layer: "silver" }), "PTS leaders");
  assert.equal(tableDisplayName({ name: "silver_pts_leaders_prev", layer: "silver" }), "Previous PTS leaders");
  assert.ok(!tableDisplayName({ name: "silver_pts_leaders_prev", layer: "silver" }).includes("_"));
});

test("Ask explains supported provider keys and prevents form and keyboard sends without models", async () => {
  let sent = 0;
  const props = { value: "Question", onChange() {}, onSend() { sent++; }, onStop() {}, busy: false, models: [], model: null, onModelChange() {}, onRetry() {}, providers: ["gemini", "nvidia", "openrouter", "mistral", "cerebras"] };
  await mount(<PromptBar {...props} />, async () => Response.json({}), async (host, dom) => {
    assert.match(host.textContent!, /until a model provider is connected/);
    assert.match(host.textContent!, /follow the setup guide/);
    assert.doesNotMatch(host.textContent!, /backend\/\.env/);
    assert.doesNotMatch(host.textContent!, /GEMINI_API_KEY/);
    assert.match(host.querySelector("a")!.href, /dime#connect-a-model/);
    assert.equal(host.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.disabled, true);
    await act(async () => { host.querySelector("textarea")!.focus(); host.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); host.querySelector("textarea")!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    assert.equal(sent, 0);
  });
  const previousEnv = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "development" });
  try {
    await mount(<PromptBar {...props} />, async () => Response.json({}), async (host) => {
      assert.match(host.textContent!, /until a model provider is connected/);
      assert.match(host.textContent!, /Operator setup/);
      for (const key of ["GEMINI_API_KEY", "NVIDIA_NIM_API_KEY", "OPENROUTER_API_KEY", "MISTRAL_API_KEY", "CEREBRAS_API_KEY"]) assert.match(host.textContent!, new RegExp(key));
      assert.match(host.textContent!, /Restart the Node analyst backend/);
    });
  } finally { Object.assign(process.env, { NODE_ENV: previousEnv }); }
  const enabled = renderToStaticMarkup(<PromptBar {...props} models={[{ id: "gemini:flash", label: "Flash", available: true }]} model="gemini:flash" />);
  assert.doesNotMatch(enabled, /no models are configured/);
  const error = renderToStaticMarkup(<PromptBar {...props} modelError />); assert.match(error, /Dime couldn’t load the model list/); assert.doesNotMatch(error, /no models are configured/);
});

test("Shots explorer renders exact zone accuracy and league deltas", async () => {
  const previous = globalThis.fetch;
  await mount(<ShotsExplorer season="2025-26" initialPlayer="2544" />, async input => {
    const url = String(input);
    if (url.includes("/api/shots/chart")) return Response.json({
      ok: true,
      scope: { player: "LeBron James" },
      zones: [
        { zone: "rim", x: 0, y: 1, att: 365, makes: 260, pct: 71.2, league_pct: 67.1, delta_pp: 4.1, label: "rim-C" },
        { zone: "atb_3", x: -3.2, y: 22.2, att: 280, makes: 109, pct: 38.9, league_pct: 35, delta_pp: 3.9, label: "atb_3-L" },
      ],
      meta: { source: "warehouse silver_shots", season: "2025-26" },
    });
    return Response.json({ ok: false, error: "unexpected request" }, { status: 500 });
  }, async (host, dom) => {
    await act(async () => host.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
    assert.match(host.textContent!, /LeBron James/);
    assert.match(host.textContent!, /260\/365/);
    assert.match(host.textContent!, /71\.2%/);
    assert.match(host.textContent!, /67\.1%/);
    assert.match(host.textContent!, /\+4\.1 pp/);
    assert.match(host.textContent!, /warehouse silver_shots/);
  });
  globalThis.fetch = previous;
});

test("Trades renders the backend's readable domain error on HTTP 422", async () => {
  await mount(<TradesView />, async input => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url).searchParams.get("team");
      const players = abbr === "DAL" ? [{ name: "Luka Doncic", salary: 49.8 }] : [{ name: "Karl-Anthony Towns", salary: 57.1 }];
      return Response.json({ ok: true, team: abbr, season: "2026-27", players, picks: [], meta: { source: "salary_records", season: "2026-27" } });
    }
    return Response.json({ ok: false, error: "Salary data lists Luka with LAL, not DAL" }, { status: 422 });
  }, async host => {
    await act(async () => [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Luka"))!.click());
    await act(async () => [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Towns"))!.click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 50)));
    assert.match(host.textContent!, /Salary data lists Luka with LAL, not DAL/);
    assert.doesNotMatch(host.textContent!, /Could not reach the backend/);
    const roster = host.querySelector('[aria-label="DAL roster"]')!;
    const selected = [...roster.querySelectorAll("button")].find(item => item.textContent?.includes("Luka"))!;
    assert.equal(selected.getAttribute("aria-pressed"), "true");
    assert.match(selected.getAttribute("title") ?? "", /Remove Luka Doncic/);
    assert.match(host.querySelector('[aria-live="polite"]')?.getAttribute("class") ?? "", /max-md:sticky/);
    assert.doesNotMatch(host.querySelector('[aria-label="DAL roster"]')?.getAttribute("class") ?? "", /max-h-32/);
  });
});

test("Trades hydrates a seeded construction into the interactive builder and evaluates it", async () => {
  const seed = {
    legs: [
      { from: "DAL", to: "MIL", players: ["Klay Thompson"], picks: [{ year: 2029, round: 1 }] },
      { from: "MIL", to: "DAL", players: ["Kyle Kuzma"] },
    ],
    season: "2026-27",
  };
  let legsPosted: unknown = null;
  await mount(<TradesView seed={seed} />, async (input, init) => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url).searchParams.get("team");
      return Response.json({ ok: true, team: abbr, season: "2026-27", players: [{ name: "Klay Thompson", salary: 16.6 }, { name: "Kyle Kuzma", salary: 15.0 }], picks: [], meta: { source: "salary_records", season: "2026-27" } });
    }
    if (url.includes("/trade/legs")) {
      legsPosted = JSON.parse(String(init?.body)).legs;
      return Response.json({ ok: true, rows: [{ team: "DAL", matching_ok: true }, { team: "MIL", matching_ok: true }], legal: false, issues: ["Stepien rule"] });
    }
    return Response.json({ ok: false, error: "unexpected" }, { status: 422 });
  }, async host => {
    await act(async () => new Promise(resolve => setTimeout(resolve, 120)));
    assert.match(host.textContent!, /Klay Thompson/, "seeded player appears in the builder");
    assert.match(host.textContent!, /Kyle Kuzma/, "second-side player appears");
    assert.deepEqual(legsPosted, [seed.legs[0], { ...seed.legs[1], picks: [] }]);
    assert.match(host.textContent!, /Not legal/);
    assert.match(host.textContent!, /Stepien rule/);
  });
});

test("Trades keeps invalid manual exception input visible with honest validation", async () => {
  await mount(<TradesView />, async input => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url).searchParams.get("team");
      return Response.json({ ok: true, team: abbr, season: "2026-27", players: [{ name: "Rotation Player", salary: 12.0 }], picks: [], meta: { source: "salary_records", season: "2026-27" } });
    }
    return Response.json({ ok: true });
  }, async (host, dom) => {
    const inputFor = () => host.querySelector<HTMLInputElement>('input[aria-label*="exception amount"]');
    const typeAmount = async (value: string) => {
      const input = inputFor()!;
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set! as (this: HTMLInputElement, next: string) => void;
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
    };
    await act(async () => new Promise(resolve => setTimeout(resolve, 80)));
    const roster = host.querySelector('[aria-label="DAL roster"]')!;
    await act(async () => [...roster.querySelectorAll("button")].find(item => item.textContent?.includes("Rotation Player"))!.click());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Add exception")!.click());
    await typeAmount("abc");
    await act(async () => inputFor()!.closest("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
    assert.ok(inputFor(), "invalid input keeps the manual-entry form open");
    assert.match(host.textContent!, /positive exception amount/);
    assert.doesNotMatch(host.textContent!, /ordinary exception/);
    await typeAmount("4.5");
    await act(async () => inputFor()!.closest("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
    assert.equal(inputFor(), null);
    assert.match(host.textContent!, /\$4\.5M ordinary exception/);
  });
});

test("Morning page renders blocks with provenance and degrades missing tables", async () => {
  const morning = {
    ok: true, team: "NYK", season: "2025-26",
    blocks: {
      last_result: { ok: true, game: { date: "2026-04-12", home: "NYK", away: "CHA", home_pts: 110, away_pts: 96, result: "W", opponent: "CHA" }, provenance: { table: "silver_scoreboard", as_of: "2026-09-11T05:50:59Z" } },
      next_game: { ok: true, game: { date: "2026-04-13T00:30Z", name: "Utah Jazz at New York Knicks", short_name: "UTAH @ NY", season_type: "Regular Season", opponent: "UTA" }, provenance: { table: "silver_schedule", as_of: "2026-09-10T05:37:42Z" } },
      opponent: { ok: true, row: { team: "Utah Jazz", wins: 22, losses: 60, win_pct: 0.268, playoff_rank: 15, l10: "1-9", conference: "West" }, name: "Utah Jazz", provenance: { table: "silver_standings", as_of: "2026-09-07T20:26:48Z" } },
      standings: { ok: true, row: { team: "New York Knicks", wins: 53, losses: 29, win_pct: 0.646, playoff_rank: 3, l10: "6-4", conference: "East" }, projection: { projected_wins: 44.5, projected_losses: 37.5, make_playoffs_pct: 0.92, win_title_pct: 0.03 }, pace_wins: 53.0, provenance: { table: "silver_standings + silver_preseason_projections", as_of: "2026-09-07T20:26:48Z" } },
      injuries: { ok: true, rows: [{ display_name: "New York Knicks", injuries: [{ status: "Day-To-Day", shortComment: "Diawara (finger) didn't play in Friday's game.", athlete: { displayName: "Mohamed Diawara" } }] }], provenance: { table: "silver_injuries", as_of: null } },
      news: { ok: false, rows: [], error: "silver_news not in warehouse", provenance: { table: "silver_news", as_of: null } },
      cap: { ok: true, row: { team: "NYK", payroll: 201332759, room_under_apron2: 5537241, over_tax: true }, meta: { apron1: 178132000, apron2: 206870000 }, provenance: { table: "silver_salaries", as_of: "2026-09-07" } },
    },
  };
  await mount(<MorningPage />, async input => {
    const url = String(input);
    if (url.includes("/morning")) return Response.json(morning);
    return Response.json({ ok: true });
  }, async host => {
    assert.match(host.textContent!, /W\s*CHA 96 @ NYK 110/);
    assert.match(host.textContent!, /Utah Jazz at New York Knicks/);
    assert.match(host.textContent!, /22-60, West #15/);
    assert.match(host.textContent!, /53 wins pace vs 44\.5 projected/);
    assert.match(host.textContent!, /\$201\.3M/);
    assert.match(host.textContent!, /Mohamed Diawara/);
    assert.match(host.textContent!, /Day-To-Day/);
    assert.doesNotMatch(host.textContent!, /player\s*listed/);
    assert.match(host.textContent!, /silver_news not in warehouse/);
    assert.match(host.textContent!, /Scoreboard, as of Sep 11, 2026/);
    assert.match(host.textContent!, /Exact sourcesilver_scoreboard/);
    assert.match(host.textContent!, /Salary records/);
    assert.match(host.textContent!, /Exact sourcesilver_salaries/);
    assert.ok(host.querySelectorAll("button").length > 3);
  });
});

test("Morning page shows the backend error without substituting data", async () => {
  await mount(<MorningPage />, async () => Response.json({ ok: false, error: "warehouse unreachable" }, { status: 422 }), async host => {
    assert.match(host.textContent!, /couldn't be loaded/);
    assert.ok(host.querySelector('[role="alert"]'));
  });
});

test("Matchup comparison uses paired values and explicit edges", async () => {
  const team = (abbr: string, net: number, pace = 100) => ({ abbr, name: `${abbr} Team`, record: "10-5", net_rating: net, off_rating: 110, def_rating: 110, pace, ts_pct: 58, fg3_pct: 37, form: ["W", "L", "W", "W", "L", "W", "L", "W", "W", "L"], injuries: null });
  await mount(<MatchupsView />, async input => {
    if (String(input).includes("/matchups")) return Response.json({ ok: true, date: "2026-10-21", season: "2026-27", games: [{ id: "g1", away: team("AAA", 0), home: team("BBB", 10, 103), time: "7:00 pm ET", network: "", date: "2026-10-21" }] });
    return Response.json({ ok: true });
  }, async host => {
    assert.match(host.textContent!, /Net rating/);
    assert.equal(host.querySelectorAll('[role="meter"]').length, 0, "paired values replace positional meter tracks");
    assert.equal(host.querySelectorAll('[title*="scale:"]').length, 0, "no hidden heterogeneous scale survives in tooltips");
    const row = (label: string) => [...host.querySelectorAll("tbody tr")].find(node => node.textContent?.includes(label));
    const cells = (label: string) => [...(row(label)?.children ?? [])].map(node => node.textContent);
    assert.deepEqual(cells("Net rating"), ["Net rating", "0.0", "BBB +10.0", "+10.0"]);
    assert.deepEqual(cells("Pace"), ["Pace", "100.0", "3.0 apart", "103.0"]);
    assert.deepEqual(cells("3P%"), ["3P%", "37.0%", "Even", "37.0%"]);
    assert.match(host.textContent!, /Ratings per 100 possessions, pace per 48 minutes/);
    assert.doesNotMatch(host.textContent!, /Higher is better/);
    assert.equal(host.querySelectorAll('ol[aria-label*="results"]').length, 0, "form renders as a muted textual summary rather than saturated tiles");
    const summaries = [...host.querySelectorAll('span[aria-label*="wins"]')];
    assert.equal(summaries.length, 2, "each team anchors its own form summary");
    assert.deepEqual(summaries.map(node => node.textContent), ["3–2 last 5", "3–2 last 5"], "the summary compresses the record for the last five games");
    assert.ok(summaries.every(node => node.className.includes("text-ink-3") && !node.className.includes("bg-")), "form summaries stay muted and carry no saturated furniture");
    assert.doesNotMatch(host.textContent!, /oldest → newest|latest/);
  });
});

test("Matchup availability normalizes statuses and removes feed fragments", async () => {
  const team = (abbr: string, injuries: string[]) => ({ abbr, name: `${abbr} Team`, record: "10-5", net_rating: 4, off_rating: 116, def_rating: 111, pace: 100, ts_pct: 58, fg3_pct: 37, form: ["W"], injuries });
  await mount(<MatchupsView />, async input => {
    const url = String(input);
    if (url.includes("/matchups")) return Response.json({ ok: true, date: "2026-12-05", season: "2025-26", games: [{ id: "g1", away: team("BOS", [
      "Jayson Tatum (knee) is questionable for Friday's game against Detroit.",
      "Jaylen Brown (ankle) is out and will be re-evaluated in two weeks.",
      "Luka Dončić is questionable for Friday's game.",
    ]), home: team("DET", [
      "Cade Cunningham (hip) is day-to-day.",
      "Jalen Duren (ankle) is doubtful for Friday's game.",
    ]), time: "7:00 pm ET", network: "", date: "2026-12-05" }] });
    if (url.includes("/api/objects")) return Response.json({ objects: [] });
    if (url.includes("/api/scout-dossier") || url.includes("/api/shots/chart")) return Response.json({ ok: false, error: "unavailable" });
    return Response.json({ ok: true });
  }, async host => {
    const text = host.textContent!;
    assert.match(text, /Availability/);
    assert.doesNotMatch(text, /out & doubtful/);
    assert.match(text, /Questionable/);
    assert.match(text, /Day-to-day/);
    assert.match(text, /Doubtful/);
    assert.match(text, /Will be re-evaluated in two weeks\./);
    assert.match(text, /Luka Dončić/);
    assert.doesNotMatch(text, /is questionable|is out|is day-to-day|is doubtful/);
    assert.doesNotMatch(text, /for Friday's game/);
  });
});

test("Four factors pairs each attack with the opposing defense", () => {
  const source = (team: string, offense: Record<string, number>, defense: Record<string, number>): TeamMatchupSource => ({
    team,
    scout: { ok: true, sections: { four_factors: { rows: { offense, defense } } } },
    scoutError: null,
    shots: null,
    shotError: null,
  });
  const data: MatchupDossierData = {
    season: "2026-27",
    teamA: source("BOS", { efg_pct: 0.565, tov_pct: 0.14, oreb_pct: 0.286, ftr: 0.255 }, { efg_pct: 0.531, tov_pct: 0.139, oreb_pct: 0.255, ftr: 0.228 }),
    teamB: source("DET", { efg_pct: 0.548, tov_pct: 0.132, oreb_pct: 0.312, ftr: 0.271 }, { efg_pct: 0.552, tov_pct: 0.128, oreb_pct: 0.276, ftr: 0.249 }),
  };
  const html = renderToStaticMarkup(<MatchupDossierSections payload={{ team_a: "BOS", team_b: "DET", season: "2026-27" }} data={data} />);
  const dom = new JSDOM(html);
  const document = dom.window.document;
  assert.equal(document.querySelectorAll("table").length, 0, "four factors is a purpose-built comparison visual rather than a spreadsheet");
  assert.deepEqual([...document.querySelectorAll('[role="list"]')].map(node => node.getAttribute("aria-label")), ["Four factors comparison for BOS and DET"]);
  const rows = [...document.querySelectorAll('[role="listitem"]')];
  assert.equal(rows.length, 4, "each factor renders exactly once");
  assert.equal(rows.filter(row => row.textContent?.includes("DefenseAttack")).length, 4, "axis polarity anchors repeat on every panel so no chart reads without orientation");
  const laneText = (row: Element) => [...row.querySelectorAll("[aria-hidden] > div")].map(node => node.textContent);
  assert.deepEqual(laneText(rows[0]), ["DefenseAttack", "BOSBOS attack+1.356.5% 55.2%", "DETDET attack+1.754.8% 53.1%"], "the shared axis is compact and each lane names the winning side and magnitude");
  assert.equal(rows[0].querySelectorAll('span[style*="--lane-color"]').length, 0, "no lane element paints team color into the data region");
  const labelDots = [...rows[0].querySelectorAll('span[style*="--team-dot"]')];
  assert.equal(labelDots.length, 2, "team color is reserved for the small identity dot beside each lane label");
  assert.ok(labelDots[0].getAttribute("style")?.includes(TEAM_COLORS.BOS), "the first lane label carries the first team's identity color");
  assert.ok(labelDots[1].getAttribute("style")?.includes(TEAM_COLORS.DET), "the second lane label carries the second team's identity color");
  assert.equal(rows[0].textContent?.includes("56.5% off vs 55.2% def"), false, "the redundant off-versus-def caption is removed from the visual row");
  assert.match(rows[0].textContent ?? "", /BOS attack 56\.5% versus DET defense 55\.2%: BOS attack leads by 1\.3 percentage points\./, "screen readers receive the first pairing explicitly");
  assert.match(rows[0].textContent ?? "", /DET attack 54\.8% versus BOS defense 53\.1%: DET attack leads by 1\.7 percentage points\./, "screen readers receive the reverse pairing explicitly");
  assert.match(rows[1].textContent ?? "", /DET defense leads by 1\.2 percentage points/, "turnover edges name the defense when the attack loses the lower-is-better comparison");
  assert.match(rows[1].textContent ?? "", /lower is better for the attack/, "the inverted turnover direction is declared at the factor row");
  const bars = [...document.querySelectorAll('[role="listitem"] span')].filter(node => node.className.split(" ").includes("bg-ink") && node.getAttribute("style")?.includes("width:"));
  assert.equal(bars.length, 8, "each team lane carries its own stem");
  assert.equal(bars.every(node => node.className.includes("h-[3px]")), true, "stems read as dense data strokes sitting on a quiet track");
  const dots = [...document.querySelectorAll('[role="listitem"] span[class*="size-3"]')];
  assert.equal(dots.length, 8, "each lane terminates its stem in a high-mass dot");
  assert.equal(dots.every(node => node.className.split(" ").includes("bg-ink")), true, "terminals encode position in neutral ink so green-red pairings never read as winner-loser valence");
  const negativeBar = bars[2] as HTMLElement;
  assert.equal(parseFloat(negativeBar.style.left) < 50, true, "a negative edge extends left of the zero axis");
  const zeroLines = [...document.querySelectorAll('[role="listitem"] span[class*="w-px"]')];
  assert.equal(zeroLines.length, 8, "each lane carries one zero reference");
  assert.equal(zeroLines.every(node => node.className.includes("inset-y-0") && node.className.includes("bg-ink-3") && !node.className.includes("/50")), true, "the zero baseline is a full-height solid axis rather than a faint tick");
  assert.equal(document.querySelectorAll('[role="listitem"] [class*="border-l"]').length, 0, "the comparison drops spreadsheet vertical rules");
  assert.equal([...document.querySelectorAll('[role="listitem"] p')].filter(node => node.className.includes("mt-1")).length, 0, "raw-rate captions no longer add a third line to every row");
  const sectionText = document.querySelector("section")!.textContent ?? "";
  assert.doesNotMatch(sectionText, /attack, defense|Upper bar|lower bar|right of center favors|edge pp, right favors attack/, "no cryptic or instruction-manual legend remains");
  assert.match(rows[0].className, /border-t/, "each factor forms one bounded row-level evidence unit");
  assert.doesNotMatch(sectionText, /Rates: attack \/ opponent defense|Left favors defense, right favors attack/, "slash punctuation and detached direction copy stay out of the visual");
  assert.match(sectionText, /shared ±7 pp scale/, "the shared numeric scale is declared compactly");
  assert.equal((sectionText.match(/\bpp\b/g) ?? []).length, 1, "the pp unit is declared once on the shared scale rather than repeating on every row");
  assert.equal((sectionText.match(/DET attack\+5\.7/g) ?? []).length, 1, "the largest edge appears once rather than repeating in a takeaway strip");
  assert.doesNotMatch(sectionText, /Offensive rebound %DET attack \+5\.7/, "no ranked strip consumes the lead position above the factor charts");
  assert.equal(rows[0].querySelector('[aria-hidden] span[style*="calc("]'), null, "edge values occupy a fixed column rather than floating beyond the bar");
  dom.window.close();
  const evenFactors = { offense: { efg_pct: 0.55, tov_pct: 0.14, oreb_pct: 0.28, ftr: 0.25 }, defense: { efg_pct: 0.55, tov_pct: 0.14, oreb_pct: 0.28, ftr: 0.25 } };
  const evenHtml = renderToStaticMarkup(<MatchupDossierSections payload={{ team_a: "BOS", team_b: "DET", season: "2026-27" }} data={{ season: "2026-27", teamA: source("BOS", evenFactors.offense, evenFactors.defense), teamB: source("DET", evenFactors.offense, evenFactors.defense) }} />);
  const evenDocument = new JSDOM(evenHtml).window.document;
  assert.equal((evenDocument.querySelector("section")?.textContent?.match(/Even/g) ?? []).length, 8, "an exactly even edge is named rather than disappearing");
  assert.equal(evenDocument.querySelectorAll('[role="listitem"] span[class*="size-3"]').length, 8, "an even edge still places its lane terminal at zero");
  assert.equal([...evenDocument.querySelectorAll('[role="listitem"] span')].filter(node => node.className.split(" ").includes("bg-ink") && node.getAttribute("style")?.includes("width:")).length, 0, "an even edge does not invent a stem");
  const partialHtml = renderToStaticMarkup(<MatchupDossierSections payload={{ team_a: "BOS", team_b: "DET", season: "2026-27" }} data={{ ...data, teamB: { ...data.teamB, scout: null, scoutError: "unavailable" } }} />);
  assert.match(partialHtml, /Matchup evidence is unavailable\./, "a one-sided factor snapshot never renders hollow comparison lanes");
});

test("Rotation lineups translate source sample tiers and provenance into plain language", () => {
  const source = (team: string): TeamMatchupSource => ({
    team,
    scout: { ok: true, sections: {
      top_lineups: { rows: [{ group: "First unit", min: 42, plus_minus: 4.5, sample: "thin" }] },
      injuries: { rows: [
        { player: "Jayson Tatum", status: "Questionable", injury: "knee", detail: "Tatum (knee) is questionable for Friday's game." },
        { player: "Jaylen Brown", status: "Out", injury: "ankle", return_estimate: "will be re-evaluated in two weeks" },
      ] },
    }, provenance: { sources: [{ table: "silver_team_scout", as_of: "2026-12-05" }] } },
    scoutError: null,
    shots: null,
    shotError: null,
  });
  const html = renderToStaticMarkup(<MatchupDossierSections payload={{ team_a: "BOS", team_b: "DET", season: "2026-27" }} data={{ season: "2026-27", teamA: source("BOS"), teamB: source("DET") }} />);
  assert.match(html, /Small sample/, "the rendering layer translates the backend's thin-sample tier");
  assert.doesNotMatch(html, />thin</, "raw sample-tier identifiers stay out of the interface");
  assert.match(html, /No key-player information is available/, "missing player evidence names the user-facing information rather than database rows");
  assert.match(html, /Jayson Tatum \(knee\).*Questionable/, "structured dossier injuries render as normalized availability");
  assert.match(html, /Will be re-evaluated in two weeks\./, "structured recovery detail survives without feed scaffolding");
  assert.doesNotMatch(html, /is questionable|for Friday's game/, "structured dossier injuries do not leak raw feed fragments");
  assert.doesNotMatch(html, /rotation rows|injury rows|No injury information/, "database row language and stale availability copy stay out of the interface");
  assert.match(html, /Evidence for both teams comes from team scouting data as of Dec 5, 2026/, "provenance reads as a grammatical evidence sentence");
  assert.doesNotMatch(html, /draws? on|source coverage/i, "provenance avoids editorial and database-coverage phrasing");
});

test("Matchup dossier follows the selected game until compare is customized", async () => {
  const team = (abbr: string) => ({ abbr, name: `${abbr} Team`, record: "10-5", net_rating: 4, off_rating: 116, def_rating: 111, pace: 100, ts_pct: 58, fg3_pct: 37, form: ["W"], injuries: null });
  const game = (id: string, away: string, home: string) => ({ id, away: team(away), home: team(home), time: "7:00 pm ET", network: "", date: "2026-12-05" });
  await mount(<MatchupsView />, async input => {
    const url = String(input);
    if (url.includes("/matchups")) return Response.json({ ok: true, date: "2026-12-05", season: "2026-27", games: [game("g1", "BOS", "DET"), game("g2", "NYK", "LAL")] });
    if (url.includes("/api/objects")) return Response.json({ objects: [] });
    if (url.includes("/api/scout-dossier") || url.includes("/api/shots/chart")) return Response.json({ ok: false, error: "unavailable" });
    return Response.json({ ok: true });
  }, async host => {
    const dossier = () => host.querySelector("#matchup-dossier-heading")?.closest("section")?.textContent ?? "";
    assert.match(dossier(), /Season matchup evidence/);
    const customizeSummary = () => [...host.querySelectorAll("details summary")].find(node => node.textContent?.includes("Customize matchup")) as HTMLElement | undefined;
    const customizeDetails = () => customizeSummary()?.closest("details");
    const openCustomize = async () => {
      if (customizeDetails()?.open) return;
      await act(async () => customizeSummary()!.click());
    };
    assert.ok(customizeSummary(), "customization collapses into one quiet action outside compare mode");
    assert.equal(customizeDetails()?.open, false, "the selectors start closed in game mode");
    assert.match(dossier(), /BOS vs DET, 2026-27/, "the active selection reads as metadata outside the customize control");
    assert.ok(customizeDetails()?.querySelector('button[aria-label="Team A"]'), "the disclosure owns the team controls");
    const switchTo = (away: string) => [...host.querySelectorAll("button")].find(button => button.getAttribute("aria-pressed") !== null && button.textContent?.includes(away));
    await act(async () => switchTo("NYK")!.click());
    assert.match(dossier(), /Season matchup evidence/);
    assert.match(dossier(), /NYK vs LAL, 2026-27/, "the metadata follows the selected game");
    await openCustomize();
    assert.equal(customizeDetails()?.open, true, "the quiet action reveals the controls");
    await act(async () => host.querySelector<HTMLElement>('button[aria-label="Team A"]')!.click());
    const atl = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.includes("ATL"));
    assert.ok(atl);
    await act(async () => atl!.click());
    assert.match(dossier(), /Season matchup evidence/);
    assert.match(dossier(), /ATLvsLAL/);
    assert.equal(customizeDetails()?.open, true, "a customized comparison keeps the open controls in place instead of moving them");
    await act(async () => switchTo("BOS")!.click());
    assert.match(dossier(), /Season matchup evidence/);
    assert.match(dossier(), /ATLvsLAL/);
    await act(async () => host.querySelector<HTMLElement>('button[aria-label="Team B"]')!.click());
    const atlAgain = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.includes("ATL"));
    assert.ok(atlAgain);
    await act(async () => atlAgain!.click());
    assert.match(dossier(), /Choose two different teams\./);
    assert.doesNotMatch(dossier(), /Rotations and lineups/, "an invalid pair clears the prior comparison instead of leaving stale evidence under the warning");
    const reset = [...host.querySelectorAll("button")].find(button => button.textContent === "Use selected game");
    assert.ok(reset);
    await act(async () => reset!.click());
    assert.match(dossier(), /Season matchup evidence/);
    assert.match(dossier(), /BOS vs DET, 2026-27/, "resetting returns to the game context metadata");
    await openCustomize();
    await act(async () => host.querySelector<HTMLElement>('button[aria-label="Season"]')!.click());
    const priorSeason = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.includes("2025-26"));
    assert.ok(priorSeason);
    await act(async () => priorSeason!.click());
    assert.match(dossier(), /BOSvsDETcomparison season2025-26/);
    assert.ok(host.querySelector('button[aria-label="Comparison season"]'), "an intentional cross-season comparison is labeled as an override");
    const resetSeason = [...host.querySelectorAll("button")].find(button => button.textContent === "Use selected game");
    assert.ok(resetSeason);
    await act(async () => resetSeason!.click());
    assert.match(dossier(), /BOS vs DET, 2026-27/);
  });
});

test("Matchup game evidence hides team rows that conflict with the verified final", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ ok: true, rows: { columns: [], rows: [{ TEAM_LINES: [
    { GAME_ID: "g1", TEAM: "BOS", PTS: 110, FGM: 40, FGA: 80, OREB: 8, REB: 40, AST: 20, TOV: 12 },
    { GAME_ID: "g1", TEAM: "DET", PTS: 103, FGM: 39, FGA: 88, OREB: 8, REB: 42, AST: 22, TOV: 15 },
  ], QUARTERS: [], RUNS: [], LEAD: null, PLAYERS: [] }], ms: 1, capped: false } })) as typeof fetch;
  try {
    const evidence = await loadMatchupGameEvidence({ id: "g1", date: "2026-12-05", away: { abbr: "BOS" }, home: { abbr: "DET" }, awayScore: 117, homeScore: 103 });
    assert.equal(evidence.scoreConflict, true);
    assert.equal(evidence.teamLines.length, 0);
    assert.equal(evidence.quarters.length, 0);
  } finally {
    globalThis.fetch = previous;
  }
});

test("Final matchup leads with verified game evidence and a structurally framed postgame dossier", async () => {
  const team = (abbr: string) => ({ abbr, name: `${abbr} Team`, record: "10-5", net_rating: abbr === "BOS" ? 7 : 4, off_rating: 116, def_rating: 111, pace: 100, ts_pct: 58, fg3_pct: 37, form: ["W"], injuries: null });
  const sqlRows = (rows: Record<string, unknown>[]) => Response.json({ ok: true, rows: { columns: [], rows, ms: 1, capped: false } });
  let sqlRequests = 0;
  await mount(<MatchupsView onAsk={() => {}} />, async (input, init) => {
    const url = String(input);
    if (url.includes("/matchups")) return Response.json({ ok: true, date: "2026-12-05", season: "2025-26", games: [{ id: "0022601201", away: team("BOS"), home: team("DET"), time: "Final", network: "Amazon", date: "2026-12-05", away_score: 117, home_score: 103 }] });
    if (url.includes("/sql/rerun")) {
      sqlRequests += 1;
      return sqlRows([{
        TEAM_LINES: [
          { GAME_ID: "0022601201", TEAM: "BOS", PTS: 117, FGM: 44, FGA: 85, FG_PCT: 0.518, FG3M: 15, FG3A: 35, FG3_PCT: 0.429, FTM: 14, FTA: 18, FT_PCT: 0.778, OREB: 9, REB: 45, AST: 28, TOV: 11 },
          { GAME_ID: "0022601201", TEAM: "DET", PTS: 103, FGM: 39, FGA: 88, FG_PCT: 0.443, FG3M: 9, FG3A: 31, FG3_PCT: 0.29, FTM: 16, FTA: 20, FT_PCT: 0.8, OREB: 8, REB: 42, AST: 22, TOV: 15 },
        ],
        QUARTERS: [
          { PERIOD: 1, AWAY_POINTS: 30, HOME_POINTS: 24, AWAY_TOTAL: 30, HOME_TOTAL: 24 },
          { PERIOD: 2, AWAY_POINTS: 25, HOME_POINTS: 28, AWAY_TOTAL: 55, HOME_TOTAL: 52 },
          { PERIOD: 3, AWAY_POINTS: 32, HOME_POINTS: 23, AWAY_TOTAL: 87, HOME_TOTAL: 75 },
          { PERIOD: 4, AWAY_POINTS: 30, HOME_POINTS: 28, AWAY_TOTAL: 117, HOME_TOTAL: 103 },
        ],
        RUNS: [{ TEAM: "BOS", POINTS: 11, START_PERIOD: 3, END_PERIOD: 3, START_CLOCK: "PT06M12.00S", END_CLOCK: "PT02M48.00S" }],
        LEAD: { HOME_LEAD: 4, AWAY_MARGIN: -14, HOME_LEAD_PERIOD: 1, HOME_LEAD_CLOCK: "PT01M00.00S", AWAY_LEAD_PERIOD: 4, AWAY_LEAD_CLOCK: "PT00M32.00S" },
        PLAYERS: [
          { TEAM: "BOS", FIRST_NAME: "Jaylen", FAMILY_NAME: "Brown", PTS: 34, REB: 8, AST: 5, PLUS_MINUS: 13 },
          { TEAM: "DET", FIRST_NAME: "Cade", FAMILY_NAME: "Cunningham", PTS: 27, REB: 5, AST: 8, PLUS_MINUS: -11 },
        ],
      }]);
    }
    if (url.includes("/api/objects")) return Response.json({ objects: [] });
    if (url.includes("/api/scout-dossier") || url.includes("/api/shots/chart")) return Response.json({ ok: false, error: "unavailable" });
    return Response.json({ ok: true });
  }, async host => {
    const text = host.textContent!;
    assert.doesNotMatch(text, /Did the season evidence hold\?/);
    assert.doesNotMatch(text, /BOS won by 14\./, "the scoreboard is not restated as generated prose");
    assert.doesNotMatch(text, /beat its \+3\.0 season edge by 11/, "per-100 season ratings are never subtracted from a single-game margin");
    assert.match(text, /Season net-rating edgeBOS \+3\.0per 100 possessions/, "the season expectation lives in the verdict band with its per-100 unit explicit");
    assert.doesNotMatch(text, /Final margin/, "the tautological margin restatement is removed from the masthead");
    assert.doesNotMatch(text, /Season net edge|Margin vs season edge/, "derived expectation arithmetic no longer occupies the evidence band");
    assert.doesNotMatch(text, /Same direction|Opposite direction/, "no vacuous direction verdict occupies the summary band");
    const verdictBand = [...host.querySelectorAll("dl")].find(node => node.textContent?.includes("Largest quarter edge"));
    assert.ok(verdictBand);
    assert.match(verdictBand.textContent ?? "", /Largest lead/, "the decisive game facts share the verdict band rather than a separate rail");
    const comparisonRow = (label: string) => [...host.querySelectorAll("tbody tr")].find(node => node.textContent?.includes(label));
    const comparisonCells = (label: string) => [...(comparisonRow(label)?.children ?? [])].map(node => node.textContent);
    assert.equal(comparisonRow("Game result"), undefined, "the game result appears once in the strip rather than repeating as a table row");
    assert.deepEqual(comparisonCells("True shooting"), ["True shooting", "Even", "BOS +9.8"]);
    assert.deepEqual(comparisonCells("Three-point shooting"), ["Three-point shooting", "Even", "BOS +13.9"]);
    assert.match(text, /Final-game detail/);
    assert.match(text, /Largest quarter edgeBOS by 9Q3, BOS 32–23 DET/);
    assert.match(text, /Largest runBOS 11–0Q3 6:12–2:48/);
    assert.match(text, /Largest leadBOS by 14Q4 0:32/);
    assert.match(text, /Quarter flow/);
    assert.match(host.querySelector('[aria-label="Final evidence against season expectation"] table')?.className ?? "", /w-full min-w-\[300px\] max-w-\[430px\]/, "the expectation table compresses to narrow viewports before scrolling");
    assert.match(host.querySelector('[aria-label="Quarter scoring table"] table')?.className ?? "", /w-full min-w-\[300px\]/, "the quarter table compresses to narrow viewports before scrolling");
    assert.match(host.querySelector('[aria-label="Final team statistics"] table')?.className ?? "", /w-full min-w-\[300px\] max-w-\[430px\]/, "the team-statistics table compresses to narrow viewports before scrolling");
    assert.match(text, /Jaylen Brown/);
    assert.match(text, /Season matchup evidence/);
    assert.match(text, /BOSvsDETseason2025-26/, "the dossier uses the slate payload season even when the game date implies another season");
    assert.doesNotMatch(text, /BOSvsDETseason2026-27/, "the dossier never derives a contradictory season from the game date");
    assert.ok(text.indexOf("Largest quarter edge") < text.indexOf("Final-game detail"), "the deciding facts lead the detailed evidence");
    assert.ok(text.indexOf("Final-game detail") < text.indexOf("Season matchup evidence"), "final-game evidence leads the neutral season dossier");
    assert.doesNotMatch(text, /Game evidence|Pregame context|Season matchup context/);
    assert.doesNotMatch(text, /Game breakdown|Final-game evidence is primary/);
    assert.doesNotMatch(text, /Final 117–103 on Dec 5, 2026|2026-27 season-long context/);
    assert.match(text, /Four factorsSeason attack-defense edgesMatchup evidence is unavailable\./);
    assert.equal((text.match(/117–103/g) ?? []).length, 1, "the verified score appears once in the continuous dossier");
    assert.match(text, /Evidence sources are unavailable for this matchup/);
    assert.equal([...host.querySelectorAll("p")].some(node => node.textContent?.trim() === "unavailable"), false, "generic backend noise never renders as the evidence detail");
    assert.doesNotMatch(text, /Warehouse tables|sample floor|Sample sufficiency/);
    const askButtons = [...host.querySelectorAll("button")].filter(node => node.textContent?.includes("Ask about"));
    assert.equal(askButtons.length, 1, "one canonical ask action serves the final matchup");
    assert.equal(askButtons[0]?.textContent, "Ask about this game");
    const mastheadGroup = host.querySelector('[role="group"][aria-label="BOS Team at DET Team"]');
    assert.equal(mastheadGroup?.parentElement?.contains(askButtons[0] ?? null), false, "the actions no longer float loose beneath the masthead columns");
    const headerRow = host.querySelector("#matchup-dossier-heading")?.parentElement?.parentElement;
    assert.ok(headerRow?.contains(askButtons[0] ?? null), "the game actions group with the section header they act on");
    assert.ok(headerRow?.contains(host.querySelector('button[aria-label="Matchup actions"]') ?? null), "save and share rides the same stable header position");
    assert.equal(askButtons[0]?.getAttribute("data-variant"), "quiet", "the ask action is demoted to a quiet inline action so evidence outranks chrome");
    assert.equal(host.querySelector('button[aria-label="Matchup actions"]')?.getAttribute("data-variant"), "quiet", "object actions collapse into one quiet overflow button beside the ask action");
    assert.equal([...host.querySelectorAll("details")].some(node => node.textContent?.includes("Season ratings")), false, "the redundant season-ratings disclosure is removed from postgame evidence");
    assert.doesNotMatch(text, /Offensive rating|Defensive rating|Pace/, "the postgame verdict does not duplicate the season table already represented in the dossier");
    assert.equal(sqlRequests, 1);
  });
});

test("Final matchup without detailed evidence names the gap in a compact band", async () => {
  const team = (abbr: string) => ({ abbr, name: `${abbr} Team`, record: "10-5", net_rating: 4, off_rating: 116, def_rating: 111, pace: 100, ts_pct: 58, fg3_pct: 37, form: ["W"], injuries: null });
  await mount(<MatchupsView onAsk={() => {}} />, async (input) => {
    const url = String(input);
    if (url.includes("/matchups")) return Response.json({ ok: true, date: "2026-12-05", season: "2025-26", games: [{ id: "0022609999", away: team("BOS"), home: team("DET"), time: "Final", network: "Amazon", date: "2026-12-05", away_score: 117, home_score: 103 }] });
    if (url.includes("/sql/rerun")) return Response.json({ ok: true, rows: { columns: [], rows: [{}], ms: 1, capped: false } });
    if (url.includes("/api/objects")) return Response.json({ objects: [] });
    if (url.includes("/api/scout-dossier") || url.includes("/api/shots/chart")) return Response.json({ ok: false, error: "unavailable" });
    return Response.json({ ok: true });
  }, async host => {
    assert.doesNotMatch(host.textContent!, /Detailed statistics from this game are not yet available|What decided it\?|Did the season evidence hold\?/);
    assert.doesNotMatch(host.textContent!, /Detailed final-game statistics are unavailable\. The comparison uses the verified final score only\./);
    assert.doesNotMatch(host.textContent!, /Season net-rating edgeBOS \+3\.0per 100/, "the masthead no longer substitutes season evidence for missing final-game detail");
    assert.equal([...host.querySelectorAll("span")].some(node => node.textContent === "Box score unavailable"), false, "the buried masthead chip is gone in favor of an explicit band");
    assert.match(host.textContent!, /Final-game detail is unavailable\./, "the evidence band names the missing final detail explicitly");
    assert.match(host.textContent!, /Season evidence is shown instead\./, "the band declares that season context carries the page instead");
    const finalMasthead = host.querySelector('[role="group"][aria-label="BOS Team at DET Team"]');
    assert.ok(finalMasthead);
    assert.ok((finalMasthead?.textContent?.length ?? 0) > 0, "the masthead still carries the verified score");
    const transition = host.querySelector('section[aria-label="Final result against season expectation"]');
    assert.equal(transition, null, "the absent detail owns no hollow evidence skeleton");
    assert.doesNotMatch(host.textContent!, /BOS won by 14\./);
    assert.doesNotMatch(host.textContent!, /Season net edge|Margin vs season edge/, "no derived arithmetic strip survives without detailed evidence");
    assert.doesNotMatch(host.textContent!, /ExpectationNew edge/, "a matchup with no season edge spends no summary slot on a vacuous verdict");
    const outcomeRow = [...host.querySelectorAll("tbody tr")].find(node => node.textContent?.includes("Game result"));
    assert.equal(outcomeRow, undefined, "a lone game-result row collapses into the verdict band rather than a one-row table");
    assert.doesNotMatch(host.textContent!, /Season ratings before tip-off|What was expected\?/);
    assert.ok(host.textContent!.indexOf("Final-game detail is unavailable.") > -1, "the band renders");
    assert.ok(host.textContent!.indexOf("Final-game detail is unavailable.") < host.textContent!.indexOf("Season matchup evidence"), "the evidence gap is disclosed directly under the masthead before the dossier");
    assert.equal([...host.querySelectorAll('th[scope="row"]')].some(node => node.textContent === "Net rating"), false, "the redundant season table is absent");
  });
});

const compareFixture = {
  ok: true, season: "2025-26",
  players: [
    {
      player_id: 2544, name: "LeBron James", season: "2025-26",
      season_line: { ok: true, row: { season: 2025, age: 40, team: "LAL", gp: 70, mpg: 34.9, ppg: 24.4, rpg: 7.8, apg: 8.2, spg: 1.0, bpg: 0.6, fg_pct: 0.513, fg3_pct: 0.376, ft_pct: 0.782, ts_pct: 0.604, usg_pct: 0.291, off_rating: 112.7, def_rating: 114.0, net_rating: -1.3 }, provenance: { table: "silver_hist_player_seasons", as_of: "2026-09-10T04:33:35Z" } },
      impact: { ok: false, error: "no impact row for 2025-26", provenance: { table: "silver_raptor_player", as_of: "2026-09-09T18:15:44Z" } },
      zones: { ok: true, zones: [{ zone: "Restricted Area", x: 0, y: 1.4, att: 680, makes: 514, pct: 75.6, league_pct: 76.7, delta_pp: -1.1 }], provenance: { table: "silver_shots", as_of: "2026-09-10T19:46:39Z" } },
      contract: { ok: true, row: { team: "LAL", salary: 52000000, contract_type: "MAX", guaranteed: true, player_option: false, team_option: false }, season: "2026-27", provenance: { table: "silver_cap_players", as_of: "2026-09-08T08:05:24Z" } },
      arc: { ok: true, rows: [{ season: 2024, age: 39, gp: 71, pts: 25.7, ts_pct: 0.63, usg_pct: 0.285 }, { season: 2025, age: 40, gp: 70, pts: 24.4, ts_pct: 0.604, usg_pct: 0.291 }], provenance: { table: "silver_hist_player_seasons", as_of: "2026-09-10T04:33:35Z" } },
    },
    {
      player_id: 1628983, name: "Shai Gilgeous-Alexander", season: "2025-26",
      season_line: { ok: true, row: { season: 2025, age: 27, team: "OKC", gp: 76, mpg: 34.2, ppg: 32.7, rpg: 5.0, apg: 6.4, spg: 1.7, bpg: 1.0, fg_pct: 0.519, fg3_pct: 0.375, ft_pct: 0.897, ts_pct: 0.637, usg_pct: 0.339, off_rating: 125.0, def_rating: 106.0, net_rating: 19.0 }, provenance: { table: "silver_hist_player_seasons", as_of: "2026-09-10T04:33:35Z" } },
      impact: { ok: true, raptor_total: 8.4, war_total: 17.2, mp: 2600, rank: 1, of: 450, provenance: { table: "silver_raptor_player", as_of: "2026-09-09T18:15:44Z" } },
      zones: { ok: true, zones: [{ zone: "Restricted Area", x: 0.2, y: 1.9, att: 412, makes: 250, pct: 60.7, league_pct: 76.7, delta_pp: -16.0 }], provenance: { table: "silver_shots", as_of: "2026-09-10T19:46:39Z" } },
      contract: { ok: true, row: { team: "OKC", salary: 40806150, contract_type: "DRK-EXT", guaranteed: true, player_option: false, team_option: false }, season: "2026-27", provenance: { table: "silver_cap_players", as_of: "2026-09-08T08:05:24Z" } },
      arc: { ok: true, rows: [{ season: 2024, age: 26, gp: 75, pts: 30.1, ts_pct: 0.653, usg_pct: 0.33 }, { season: 2025, age: 27, gp: 76, pts: 32.7, ts_pct: 0.637, usg_pct: 0.339 }], provenance: { table: "silver_hist_player_seasons", as_of: "2026-09-10T04:33:35Z" } },
    },
  ],
};

test("compare short names preserve generational suffixes", () => {
  assert.equal(shortPlayerName("Jaren Jackson Jr."), "Jackson Jr.");
  assert.equal(shortPlayerName("Gary Payton II"), "Payton II");
  assert.equal(shortPlayerName("Shai Gilgeous-Alexander"), "Gilgeous-Alexander");
});

test("Compare reopens a link, explains the stats and keeps the remaining player after removal", async () => {
  const pair = "2544:2025-26,1628983:2025-26";
  await mount(<CompareView />, async input => {
    const players = new URL(String(input)).searchParams.get("players");
    return Response.json(players === pair ? compareFixture : { ok: false });
  }, async (host, dom) => {
    assert.match(host.textContent!, /Stat definitions/);
    assert.match(host.textContent!, /True shooting percentage/);
    const saved = () => JSON.parse(dom.window.localStorage.getItem("dime_compare_v1")!);
    assert.deepEqual(saved().map((pick: { name: string }) => pick.name), ["LeBron James", "Shai Gilgeous-Alexander"]);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove LeBron James"]')!.click());
    assert.equal(new URL(dom.window.location.href).searchParams.has("players"), false);
    assert.equal(saved()[0].name, "Shai Gilgeous-Alexander");
  }, `http://localhost/compare?players=${pair}`);
});

test("Compare view renders cited sections for two players", async () => {
  const picks = [
    { id: 2544, name: "LeBron James", season: "2025-26" },
    { id: 1628983, name: "Shai Gilgeous-Alexander", season: "2025-26" },
  ];
  await mount(<CompareView initialPicks={picks} />, async input => {
    const url = String(input);
    if (url.includes("/compare")) {
      assert.match(url, /players=2544%3A2025-26%2C1628983%3A2025-26/);
      return Response.json(compareFixture);
    }
    return Response.json({ ok: true });
  }, async host => {
    assert.match(host.textContent!, /LeBron James/);
    assert.match(host.textContent!, /Shai Gilgeous-Alexander/);
    assert.match(host.textContent!, /24\.4/);
    assert.match(host.textContent!, /32\.7/);
    assert.match(host.textContent!, /RAPTOR 8\.4, #1 of 450, WAR 17\.2/);
    assert.match(host.textContent!, /no impact row for 2025-26/);
    assert.match(host.textContent!, /\$52\.0M maximum contract/);
    assert.match(host.textContent!, /silver_hist_player_seasons/);
    assert.match(host.textContent!, /silver_shots/);
    assert.match(host.textContent!, /Points per game by age/);
  });
});

test("compare player slots keep identity colors categorical and hide the add control at capacity", async () => {
  const fourPlayers = [
    { ...compareFixture.players[0], player_id: 2544, name: "LeBron James" },
    { ...compareFixture.players[1], player_id: 201142, name: "Kevin Durant" },
    { ...compareFixture.players[0], player_id: 203999, name: "Nikola Jokić" },
    { ...compareFixture.players[1], player_id: 203954, name: "Joel Embiid" },
  ];
  assert.notEqual(playerSlotColor(2), playerSlotColor(3));
  assert.notEqual(playerSlotColor(2), "var(--ink)");
  assert.notEqual(playerSlotColor(3), "var(--ink-3)");
  assert.match(playerSlotColor(2), /oklch\(0\.64 0\.17 175\)/);
  assert.match(playerSlotColor(3), /oklch\(0\.64 0\.17 340\)/);
  await mount(
    <ComparePlayerStrip players={fourPlayers} picksFull onSetSeason={() => {}} onRemovePick={() => {}} onAddPick={() => {}} />,
    async () => Response.json({ ok: true }),
    async host => {
      assert.equal(host.querySelector("#compare-player-search"), null, "capacity removes the dead disabled combobox");
      const removeButtons = [...host.querySelectorAll("button[aria-label^='Remove']")];
      assert.equal(removeButtons.length, 4);
      for (const button of removeButtons) assert.match(button.parentElement?.className ?? "", /relative flex min-w-0/, "each remove control lives inside its player slot");
    },
  );
  await mount(
    <ComparePlayerStrip players={fourPlayers.slice(0, 2)} picksFull={false} onSetSeason={() => {}} onRemovePick={() => {}} onAddPick={() => {}} />,
    async () => Response.json({ ok: true }),
    async host => {
      assert.ok(host.querySelector("#compare-player-search"), "open capacity keeps one functional add-player slot");
    },
  );
});

test("compare block errors translate machine noise without inventing detail", () => {
  assert.equal(compareBlockError("warehouse_unreachable", "Season line unavailable"), "warehouse unreachable");
  assert.equal(compareBlockError('{"error_kind":"warehouse_unreachable"}', "Season line unavailable"), "Season line unavailable");
  assert.equal(compareBlockError("no impact row for 2025-26", "No impact rating"), "no impact row for 2025-26");
});

test("compare verdict leads with a grammatical synthesis and ranked detail", () => {
  const players = [
    { ...compareFixture.players[0], player_id: 2544, name: "LeBron James" },
    { ...compareFixture.players[1], player_id: 201142, name: "Kevin Durant" },
    { ...compareFixture.players[0], player_id: 203999, name: "Nikola Jokić" },
    { ...compareFixture.players[1], player_id: 203954, name: "Joel Embiid" },
  ];
  const html = renderToStaticMarkup(<CompareVerdict players={players} metricLeadCounts={[0, 4, 11, 2]} comparableMetricCount={18} tiedMetricCount={1} />);
  assert.match(html, /Jokić<\/span> leads <span class="tabular-nums">11<\/span> of <span class="tabular-nums">18<\/span> metrics/);
  assert.match(html, /Embiid <span class="tabular-nums">2<\/span>/);
  assert.match(html, /Durant <span class="tabular-nums">4<\/span>/);
  assert.match(html, /James <span class="tabular-nums">0<\/span>/);
  assert.match(html, />1<\/span> metric tied/);
  assert.doesNotMatch(html, /of 18 metrics led|1 even/);
  const tiedHtml = renderToStaticMarkup(<CompareVerdict players={players} metricLeadCounts={[0, 6, 6, 2]} comparableMetricCount={18} tiedMetricCount={1} />).replace(/<[^>]+>/g, "");
  assert.match(tiedHtml, /Durant and Jokić each lead 6 of 18 metrics/);
  assert.equal((tiedHtml.match(/Durant/g) ?? []).length, 1, "tied leaders are not repeated in the ranked detail");
});

test("Compare view empty state offers direct slot search and examples", async () => {
  const exampleIds = [203999, 203954, 1641705, 1631096, 1630162, 1628983, 1629029, 1628369, 203076, 203507, 2544, 201142];
  const teaserFixture = {
    ok: true, season: "2025-26",
    players: exampleIds.map(id => ({ player_id: id, season_line: { ok: true, provenance: { table: "silver_player_season", as_of: "2026-04-13T04:00:00Z" }, row: { ppg: id === 203999 ? 27.7 : id === 203954 ? 26.9 : 26.4, rpg: 12.4, apg: 9.0, net_rating: id === 203999 ? 6.4 : id === 203954 ? 8.1 : 5.2 } } })),
  };
  const compareCalls: string[] = [];
  await mount(<CompareView initialPicks={[]} />, async input => {
    const url = String(input);
    if (url.includes("/compare")) {
      compareCalls.push(url);
      return Response.json(teaserFixture);
    }
    return Response.json({ ok: true });
  }, async host => {
    assert.doesNotMatch(host.textContent!, /Player 1/);
    assert.doesNotMatch(host.textContent!, /Player 4/);
    assert.doesNotMatch(host.textContent!, /0 of 4/);
    assert.doesNotMatch(host.textContent!, /Choose two players\.|in one sourced view/);
    const title = host.querySelector("#compare-composer-title");
    assert.equal(title?.textContent, "Compare players");
    assert.equal(title?.classList.contains("sr-only"), false);
    assert.doesNotMatch(host.textContent!, /Season lines, impact, contracts, shooting zones, and age curves/, "the composer does not repeat the comparison premise as furniture copy");
    assert.match(host.textContent!, /Start with a matchup/);
    assert.equal(host.querySelector("details"), null);
    assert.match(host.textContent!, /Player season stats, as of Apr 13, 2026/, "the examples carry one quiet source line at the viewport baseline");
    assert.doesNotMatch(host.textContent!, /silver_player_season/, "the exact warehouse slug stays out of the resting copy");
    const rail = host.querySelector("[aria-labelledby='compare-examples-title']");
    assert.equal(rail?.querySelectorAll("button").length, 4);
    assert.match(host.textContent!, /Jokić/);
    assert.match(host.textContent!, /Embiid/);
    assert.match(host.textContent!, /Wembanyama/);
    assert.match(host.textContent!, /Gilgeous-Alexander/);
    assert.match(host.textContent!, /PTS/);
    assert.match(host.textContent!, /26\.4/);
    const firstExample = rail?.querySelector("button");
    assert.equal(firstExample?.children.length, 6);
    assert.match(firstExample?.children[0]?.textContent ?? "", /Jokić$/, "the left identity column holds only the short athlete form");
    assert.match(firstExample?.children[1]?.textContent ?? "", /^27\.7/, "the left PTS opens its own fixed numeric column");
    assert.match(firstExample?.children[1]?.textContent ?? "", /\+6\.4/, "the net rating rides as the quiet second signal under PTS");
    assert.equal(firstExample?.children[2]?.textContent, "vs", "the central gutter carries one quiet versus axis so the pairing reads as a broadcast matchup");
    const railRows = [...(rail?.querySelectorAll("button") ?? [])];
    assert.equal(railRows.filter(row => row.children[2]?.textContent === "vs").length, 4, "each row carries exactly one central versus axis");
    const leftIdentity = firstExample?.children[0];
    const rightIdentity = firstExample?.children[4];
    assert.match(leftIdentity?.className ?? "", /justify-start/, "the left identity anchors to the row's left edge so the pairing reads as a broadcast matchup");
    assert.match(rightIdentity?.className ?? "", /justify-end/, "the right identity anchors to the row's right edge so both ends stay flush");
    assert.match(firstExample?.children[3]?.textContent ?? "", /^26\.9/, "the right PTS opens its own fixed numeric column");
    assert.match(firstExample?.children[3]?.textContent ?? "", /\+8\.1/, "the trailing scorer can still lead the impact signal");
    assert.match(firstExample?.children[4]?.textContent ?? "", /^Embiid/, "the right identity column holds only the short athlete form");
    const leaderValue = [...firstExample!.querySelectorAll("span")].find(span => span.textContent === "27.7");
    const trailingValue = [...firstExample!.querySelectorAll("span")].find(span => span.textContent === "26.9");
    assert.match(leaderValue?.className ?? "", /font-bold text-ink/, "the leading teaser value carries the stronger emphasis");
    assert.match(trailingValue?.className ?? "", /font-semibold text-ink/, "every primary teaser value carries enough contrast to sell the data");
    const impactLeader = [...firstExample!.querySelectorAll("span")].find(span => span.textContent === "+8.1");
    const impactTrailer = [...firstExample!.querySelectorAll("span")].find(span => span.textContent === "+6.4");
    assert.match(impactLeader?.className ?? "", /font-semibold text-ink-2/, "the impact leader is readable without matching the primary weight");
    assert.match(impactTrailer?.className ?? "", /text-ink-3/, "the impact trailer stays quiet");
    assert.match(rail?.textContent ?? "", /PTS, Net, 2025-26 season lines/);
    assert.doesNotMatch(firstExample?.children[0]?.textContent ?? "", /Nikola Jokić/, "the rail uses the intentionally short athlete form");
    assert.equal(firstExample?.querySelector(".bg-line-strong"), null);
    const rowChevron = firstExample?.querySelector("svg");
    assert.ok(rowChevron, "a trailing chevron marks the row as clickable at rest");
    assert.equal(rowChevron?.closest("[aria-hidden='true']") != null, true, "the chevron is presentational and stays out of the accessibility tree");
    assert.doesNotMatch(firstExample?.children[0]?.textContent ?? "", /PTS/, "the stat unit is declared once in the rail header, not repeated per player");
    const searchInput = host.querySelector<HTMLInputElement>("#compare-player-search");
    assert.equal(searchInput?.placeholder, "First player…");
    assert.equal(searchInput?.getAttribute("aria-label"), "Player 1");
    assert.equal(searchInput?.closest("section")?.getAttribute("aria-labelledby"), "compare-composer-title", "the search input is part of the composer section the page title labels");
    const compareButton = host.querySelector<HTMLButtonElement>("#compare-composer-submit");
    assert.ok(compareButton, "the terminal action is persistent instead of appearing only after two picks");
    assert.equal(compareButton?.disabled, false, "the terminal action stays enabled and validates on click");
    assert.equal(compareButton?.textContent, "Compare", "the terminal action keeps one stable label across states");
    assert.equal(compareButton?.getAttribute("data-variant"), "secondary", "the unavailable action stays quiet until two players are picked");
    assert.doesNotMatch(host.textContent!, /Pick two players|Pick one more player/, "no standing helper restates what the input placeholders already say");
    assert.equal(host.querySelector("[role='alert']")?.textContent == null || !/Add two players/.test(host.querySelector("[role='alert']")?.textContent ?? ""), true, "the validation copy appears only after a click attempt");
    await act(async () => compareButton!.click());
    assert.equal(host.querySelector("[role='alert']")?.textContent, "Add two players to compare.");
    assert.equal(compareCalls.length, 2);
    for (const call of compareCalls) {
      const players = new URL(call).searchParams.get("players")?.split(",") ?? [];
      assert.ok(players.length >= 2 && players.length <= 4, "teaser requests stay within the compare endpoint contract");
    }
  });
});

test("Compare composer starts with two slots and reveals extra players progressively", async () => {
  const twoPicks = [
    { id: 2544, name: "LeBron James", season: "2025-26" },
    { id: 201939, name: "Stephen Curry", season: "2025-26" },
  ];
  await mount(
    <CompareEmptyState picks={twoPicks} onAddPick={() => {}} onRemovePick={() => {}} onCompare={() => {}} onLoadExample={() => {}} />,
    async () => Response.json({ ok: true }),
    async host => {
      assert.doesNotMatch(host.textContent!, /2 of 4 players/);
      assert.equal(host.querySelector<HTMLInputElement>("#compare-player-search"), null, "the optional third search stays collapsed until requested");
      const addThird = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Add a third player");
      assert.ok(addThird, "the third player is disclosed as a lightweight optional action");
      await act(async () => addThird!.click());
      assert.equal(host.querySelector<HTMLInputElement>("#compare-player-search")?.placeholder, "Third player…");
      assert.equal(host.querySelector<HTMLInputElement>("#compare-player-search-slot-3"), null, "the fourth player stays collapsed");
      assert.equal(host.querySelector<HTMLButtonElement>("#compare-composer-submit")?.disabled, false);
      assert.equal(host.querySelector<HTMLButtonElement>("#compare-composer-submit")?.textContent, "Compare");
      assert.equal(host.querySelector<HTMLButtonElement>("#compare-composer-submit")?.getAttribute("data-variant"), "accent", "the action earns the accent treatment once two players exist");
    },
  );
  await mount(
    <CompareEmptyState picks={[...twoPicks, { id: 203999, name: "Nikola Jokić", season: "2025-26" }]} onAddPick={() => {}} onRemovePick={() => {}} onCompare={() => {}} onLoadExample={() => {}} />,
    async () => Response.json({ ok: true }),
    async host => {
      assert.equal(host.querySelector<HTMLInputElement>("#compare-player-search"), null, "the optional fourth search stays collapsed until requested");
      const addFourth = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Add a fourth player");
      assert.ok(addFourth, "the fourth player is disclosed separately");
      await act(async () => addFourth!.click());
      assert.equal(host.querySelector<HTMLInputElement>("#compare-player-search")?.placeholder, "Fourth player…");
    },
  );
});

test("Compare view surfaces the backend error", async () => {
  const picks = [
    { id: 2544, name: "LeBron James", season: "2025-26" },
    { id: 1628983, name: "Shai Gilgeous-Alexander", season: "2025-26" },
  ];
  await mount(<CompareView initialPicks={picks} />, async () => Response.json({ ok: false, error: "warehouse_unreachable" }, { status: 422 }), async host => {
    assert.match(host.textContent!, /The comparison couldn't be loaded/);
  });
});

const draftFixture = {
  ok: true, team: "NYK", season: "",
  blocks: {
    board: { ok: true, season: "2027-28", board: "big_board" as const, order_semantics: "rank" as const, rows: [
      { board_order: 1, pick: 1, name: "AJ Dybantsa", position: "F", school: "BYU", gp: 30, pts: 24.1, reb: 6.8, ast: 3.2, ts_pct: 0.61, usg: 31.0, stats_available: true },
      { board_order: 2, pick: 2, name: "Darryn Peterson", position: "G", school: "Kansas", gp: 28, pts: 21.4, reb: 4.0, ast: 4.8, ts_pct: 0.58, usg: 28.0, stats_available: true },
      { board_order: 3, pick: 3, name: "Nikola Joksimović", position: "G", school: "Mega", gp: null, pts: null, reb: null, ast: null, ts_pct: null, usg: null, stats_available: false },
    ], coverage: { rows: 3, stats_matched: 2, stats_missing: 1 }, provenance: { table: "silver_draft_boards + silver_prospect_stats", as_of: "2026-09-10T04:00:00Z" } },
    free_agents: { ok: true, rows: [
      { name: "Trae Young", team: "ATL", fa_type: "ufa", prior_salary: 45999600, cap_hold: 59799480 },
      { name: "Jalen Williams", team: "OKC", fa_type: "rfa", prior_salary: 6580000, cap_hold: 8554000 },
    ], provenance: { table: "silver_free_agents", as_of: "2026-09-10T05:00:00Z" } },
    cap_room: { ok: true, cap_season: "2028-29", rows: [
      { team: "NYK", cap_season: "2028-29", committed: 178000000, option_salary: 12000000, fa_holds: 30000000, roster_charges: 6000000, projected_room: -2000000 },
      { team: "DET", cap_season: "2028-29", committed: 80000000, option_salary: 0, fa_holds: 9000000, roster_charges: 12000000, projected_room: 75000000 },
    ], provenance: { table: "silver_cap_room", as_of: "2026-09-10T05:10:00Z" } },
    fit: { ok: true, team: "NYK", cap_season: "2028-29",
      gaps: [{ factor: "ball_security", label: "Ball security", value: 0.139, rank: 358, of: 360 }, { factor: "shooting", label: "Shooting", value: 0.557, rank: 344, of: 360 }],
      cap: { cap_season: "2028-29", committed: 178000000, option_salary: 12000000, fa_holds: 30000000, roster_charges: 6000000, projected_room: -2000000 },
      targets: [{ name: "Trae Young", team: "ATL", fa_type: "ufa", prior_salary: 45999600, cap_hold: 59799480, ppg: 25.4, rpg: 2.9, apg: 11.2, spg: 1.1, bpg: 0.1, fg3_pct: 0.354, gp: 76 }],
      errors: [],
      provenance: { table: "silver_team_ratings + silver_cap_room + silver_free_agents + silver_player_season", as_of: "2026-09-08T16:57:36Z" } },
  },
};

test("Draft view renders prospect board, free agents, cap room and fit with provenance", async () => {
  await mount(<DraftView initialTeam="NYK" />, async input => {
    const url = String(input);
    if (url.includes("/draft")) {
      assert.match(url, /team=NYK/);
      return Response.json(draftFixture);
    }
    return Response.json({ ok: true });
  }, async host => {
    const sectionTitles = [...host.querySelectorAll(".draft-workspace section h2")].map(title => title.textContent);
    const fitHeadline = "Ball security is the deepest measured gap";
    assert.ok(sectionTitles.indexOf(fitHeadline) < sectionTitles.indexOf("Big board, 2027-28"), "team judgment precedes the supporting board");
    const fitLead = host.querySelector("#draft-fit-headline");
    assert.equal(fitLead?.textContent, fitHeadline, "the fit panel heading carries the decision claim");
    assert.doesNotMatch(host.textContent!, /No viable shooting targets are available\./, "the viability caveat lives on the gap row instead of floating under the headline");
    assert.doesNotMatch(host.textContent!, /\bTeam fit\b/, "the inventory label is replaced by the decision claim");
    const fitCard = host.querySelector("#draft-fit-headline")!.closest(".rounded-3xl")!;
    const bottomLineMentions = (fitCard.textContent!.match(/−\$32\.0M/g) || []).length;
    assert.equal(bottomLineMentions, 1, "the room-after-holds figure has one home in the fit card");
    assert.ok(![...host.querySelectorAll("#draft-fit-headline ~ p")].some(element => element.textContent?.includes("Room after holds")), "the claim is not pre-spoiled by a duplicated constraint line");
    assert.match(host.textContent!, /Big board, 2027-28/);
    assert.doesNotMatch(host.textContent!, /stats matched/);
    assert.match(host.textContent!, /Stats unavailable for 1 prospect/);
    assert.ok(host.querySelector("button[aria-label='Sort by Rank']"));
    assert.match(host.textContent!, /AJ Dybantsa/);
    assert.match(host.textContent!, /BYU/);
    assert.match(host.textContent!, /61\.0%/);
    assert.match(host.textContent!, /31\.0%/);
    assert.doesNotMatch(host.textContent!, /3100\.0%/);
    assert.match(host.textContent!, /Trae Young/);
    assert.match(host.textContent!, /\$46\.0M/);
    assert.match(host.textContent!, /\$75\.0M/);
    assert.match(host.textContent!, /2028-29 cap room/);
    assert.ok(host.querySelector("button[aria-label='Sort by School / club']"));
    assert.match(host.textContent!, /No college production row/);
    assert.match(host.textContent!, /Cap room equation, 2028-29/);
    const capBand = host.querySelector<HTMLElement>('[aria-label="Cap room equation for 2028-29"]')!;
    assert.ok(capBand, "the cap equation is exposed as a labeled group");
    for (const fragment of ["Cap ceiling", "$194.0M", "Committed salary", "$178.0M", "Pending options", "$12.0M", "Roster charges", "$6.0M", "Active holds", "$30.0M", "Projected room", "Room after holds"]) {
      assert.ok(capBand.textContent!.includes(fragment), `cap equation band carries ${fragment}`);
    }
    const roomFigure = [...capBand.querySelectorAll("span")].find(element => element.textContent === "−$2.0M");
    assert.ok(roomFigure, "the projected room outcome is the equation's intermediate readout");
    assert.doesNotMatch(roomFigure!.className, /clamp/, "the intermediate room outcome does not outrank the bottom line");
    assert.doesNotMatch(roomFigure!.className, /text-red/, "the intermediate negative stays neutral so the bottom line owns the failure tone");
    const retainedFigure = [...capBand.querySelectorAll("span")].find(element => element.textContent === "−$32.0M");
    assert.ok(retainedFigure, "the retained-holds outcome survives in the band");
    assert.doesNotMatch(retainedFigure!.className, /clamp/, "the retained-holds bottom line stays at ledger scale");
    assert.match(retainedFigure!.className, /text-xl/, "the bottom line earns emphasis through one type step");
    assert.match(retainedFigure!.className, /text-red/);
    assert.match(retainedFigure!.closest("div")?.className ?? "", /grid-cols/, "the bottom line keeps the same operator, label and value grid");
    const equationText = capBand.textContent!;
    assert.ok(equationText.indexOf("Projected room") < equationText.indexOf("Active holds"), "the holds adjustment continues below the first result");
    assert.ok(equationText.indexOf("Active holds") < equationText.indexOf("Room after holds"), "the bottom line follows the holds adjustment");
    const fitScroll = host.querySelector<HTMLElement>("[aria-label='New York Knicks fit targets']")!;
    const fitHero = capBand.closest("section");
    assert.ok(fitHero, "the cap equation and target evidence share one fit section");
    assert.match(capBand.className, /\bborder-b\b/, "the cap equation is a compact ledger in the team-fit rail");
    assert.ok(capBand.querySelector(".grid"), "equation terms align as ledger rows rather than a display strip");
    assert.doesNotMatch(host.textContent!, /@container \(min-width: 62rem\)/, "the equation no longer surrenders width to a rail column");
    assert.ok(fitHero!.contains(fitScroll), "the target evidence shares the fit section with the cap equation");
    assert.ok(capBand.compareDocumentPosition(fitScroll) & 4, "the cap equation stays under the gap ledger before target evidence");
    assert.match(host.textContent!, /Pending options, counted as exercised/, "the exercised default rides inline with the options term");
    assert.doesNotMatch(host.textContent!, /\$ millions/, "every equation row carries compact currency instead of a bare-millions header");
    assert.match(host.textContent!, /up to \$12\.0M in relief is offset by recalculated roster charges/, "the declined-option contingency survives as a footnote");
    assert.doesNotMatch(capBand.parentElement?.innerHTML ?? "", /uppercase/);
    assert.doesNotMatch(host.textContent!, /2027 cap room/);
    assert.match(host.textContent!, /Ball security358thof 36013\.9 TOV%/, "the rank is the primary evidence and the raw measurement follows as secondary context");
    assert.doesNotMatch(host.textContent!, /bottom \d+%/, "rank and percentile are one positional encoding, not two");
    assert.equal(host.textContent!.match(/Ranked across 360 team-seasons, 2015-16–2026-27/g)?.length, 1);
    const fitSection = host.querySelector<HTMLElement>("section[aria-labelledby='draft-fit-headline']")!;
    assert.doesNotMatch(fitSection.className, /min-h-|max-h-/, "the fit composition sizes to its evidence instead of a fixed shell");
    const targetTitle = [...host.querySelectorAll("h3")].find(title => title.textContent === "Ball security targets")!;
    assert.match(targetTitle.className, /font-head text-lg/, "the target panel keeps one clear title scale");
    assert.match(targetTitle.parentElement?.textContent ?? "", /1 target, ranked by APG/, "the single-group panel header carries population and sort basis");
    const gapLedgerTitle = [...host.querySelectorAll("h3")].find(title => title.textContent === "Measured roster gaps")!;
    assert.equal(host.querySelector(".draft-fit-group h4"), null, "a single populated group does not add a second header row");
    assert.doesNotMatch(gapLedgerTitle.className, /font-head|text-title/, "child evidence headers stay below panel-title scale");
    assert.doesNotMatch(host.textContent!, /most actionable weakness|No viable shooting targets are available;/, "the lead claim is concise and positive rather than a semicolon-joined caveat");
    assert.doesNotMatch(host.textContent!, /most actionable weakness: 13\.9 TOV%/, "the lead does not restate the ledger stat values");
    assert.equal(host.textContent!.match(/The target board starts/g), null, "no editorial headline remains");
    assert.equal([...host.querySelectorAll(".draft-fit-group header p")].find(element => element.textContent === "1 target"), undefined, "a single populated group does not repeat the card-level count");
    assert.doesNotMatch(host.textContent!, /1 ranked target|cap projection/, "the fit cards do not repeat count or team-context metadata");
    assert.doesNotMatch(host.textContent!, /NBA teams/);
    assert.match(host.textContent!, /ShootingNo viable targets344thof 36055\.7 eFG%/, "the unaddressed shooting gap carries its caveat on its own row");
    assert.doesNotMatch(host.textContent!, /higher is better|lower is better/);
    assert.doesNotMatch(host.textContent!, /worst in the league/);
    assert.doesNotMatch(host.textContent!, /Additional roster gap/);
    assert.doesNotMatch(host.textContent!, /Roster gaps: Ball security, Shooting/);
    assert.doesNotMatch(host.textContent!, /team-season ratings/);
    const boardRegion = host.querySelector<HTMLElement>('[aria-label="2027-28 prospect board"]')!;
    assert.doesNotMatch(boardRegion.parentElement?.className ?? "", /border|rounded|overflow-hidden/);
    assert.match(boardRegion.querySelector("thead th")?.className ?? "", /\bbg-page\b/);
    assert.doesNotMatch(boardRegion.querySelector("tbody")?.className ?? "", /\bbg-surface\b/);
    const fitTeam = host.querySelector<HTMLButtonElement>("button#draft-team");
    assert.ok(fitTeam, "fit team picker uses the design-system listbox trigger");
    assert.equal(host.querySelector("select#draft-team"), null);
    assert.match(fitTeam.className, /\bw-fit\b/);
    assert.match(fitTeam.className, /\bgap-2\b/);
    const ppgHeader = [...host.querySelectorAll("th")].find(column => column.textContent === "PPG");
    assert.doesNotMatch(ppgHeader?.className ?? "", /\bw-36\b/);
    const fitRegion = host.querySelector<HTMLElement>('[aria-label="New York Knicks fit targets"]')!;
    assert.match(fitRegion.className, /\bw-full\b/);
    assert.match(fitRegion.querySelector("table")?.className ?? "", /\bdraft-fit-table\b/);
    assert.match(host.textContent!, /\.draft-fit-table \{\s*width: 100%/, "the fit table spans its panel so no purposeless channel opens beside the evidence");
    assert.match(host.textContent!, /table-layout: auto/, "the auto layout sizes numeric and type columns close to their content");
    assert.doesNotMatch(host.textContent!, /th\.draft-fit-player \{ width: 100%/, "the player column no longer swallows the table's spare width as one empty channel");
    assert.doesNotMatch(host.textContent!, /th\.draft-fit-player \{ width: 15rem/, "the player column is flexible rather than a fixed channel that starves evidence");
    assert.doesNotMatch(host.textContent!, /th\.draft-fit-type \{ width: 18%/, "the type column no longer claims a fixed share of the table width");
    assert.doesNotMatch(host.textContent!, /draft-fit-panel-single/, "a single evidence group grows into its grid track instead of capping at a rail width");
    assert.match(host.textContent!, /\.draft-fit-groups \{\s*display: grid/, "populated groups compose on a responsive grid");
    assert.equal([...host.querySelectorAll("p")].find(element => element.textContent === "No targets are ranked for Shooting."), undefined, "the coverage caveat is not detached below the evidence");
    const caveatCopy = [...host.querySelectorAll("p")].find(element => element.textContent === "No viable targets")!;
    assert.ok(caveatCopy, "the unrepresented shooting gap is disclosed without a fake table");
    assert.match(caveatCopy.closest("div.border-t")?.textContent ?? "", /^Shooting/, "the viability caveat is attached to the shooting gap row");
    assert.equal(caveatCopy.closest(".draft-fit-scroll"), null, "the empty shooting group does not occupy a scrolling table column");
    assert.equal(fitRegion.querySelectorAll(".draft-fit-group").length, 1, "only populated groups claim grid columns");
    assert.doesNotMatch(fitRegion.parentElement?.className ?? "", /draft-fit-fill/, "a sparse target list keeps natural row height instead of inflating one row");
    for (const header of fitRegion.querySelectorAll("th")) assert.doesNotMatch(header.className, /w-\[\d+%\]|\bw-24\b|w-\[5\.75rem\]|\bw-11\b/);
    assert.match(fitRegion.querySelector(".draft-fit-groups")?.className ?? "", /draft-fit-groups/);
    assert.doesNotMatch(host.textContent!, /Ranked by/);
    const targetRow = [...host.querySelectorAll("tr")].find(row => row.textContent?.includes("Trae Young"));
    const fitCells = targetRow?.querySelectorAll("td");
    assert.match(fitCells?.[0]?.className ?? "", /border-b border-line-soft/);
    assert.equal(fitCells?.[0]?.getAttribute("title"), "Trae Young");
    assert.match(fitCells?.[0]?.textContent ?? "", /ATL/);
    assert.doesNotMatch(fitCells?.[0]?.textContent ?? "", /76 GP/, "games played owns a numeric column instead of riding as player metadata");
    const fitHeaders = [...(targetRow?.closest("table")?.querySelectorAll("th") ?? [])].map(column => column.textContent);
    assert.deepEqual(fitHeaders, ["Player", "PPG", "3P", "APG", "GP", "Type", "Prior salary", "Cap hold"], "production, sample, contract context and cap consequence sit beside the player identity");
    assert.equal(fitCells?.[1]?.textContent, "25.4", "the first context column carries the compact PPG value");
    assert.equal(fitCells?.[2]?.textContent, "35.4%", "the second context column carries the compact 3P value");
    assert.doesNotMatch(fitCells?.[1]?.textContent ?? "", /76 GP/, "the context columns stay single compact values");
    assert.equal(fitCells?.[3]?.textContent, "11.2", "the keyed statistic stays compact in its numeric column");
    assert.equal(fitCells?.[4]?.textContent, "76", "the games-played column carries the compact sample size");
    assert.equal(fitCells?.[0]?.querySelector("[class*='team-dot']"), null, "team color is not duplicated beside the team abbreviation");
    assert.equal(fitCells?.[5]?.textContent, "unrestricted", "the type column carries the free-agent type token without repetitive boilerplate");
    assert.equal(fitCells?.[6]?.textContent, "$46.0M", "the prior salary column carries the money as a lean numeric");
    assert.equal(fitCells?.[7]?.textContent, "$59.8M", "a standard active hold carries no repetitive status subline");
    assert.doesNotMatch(host.textContent!, /against ATL's cap/);
    assert.equal([...fitRegion.querySelectorAll("th")].at(-1)?.textContent, "Cap hold", "the numeric evidence ends at the cap consequence");
    assert.match(host.textContent!, /silver_draft_boards/);
    assert.match(host.textContent!, /silver_free_agents/);
    assert.match(host.textContent!, /silver_cap_room/);
    assert.match(host.textContent!, /silver_team_ratings/);
  });
});

test("Draft fit lead selects by measured severity and keeps the coverage caveat attached", async () => {
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    fit: { ...draftFixture.blocks.fit,
      gaps: [
        { factor: "off_rating", label: "Offense", value: 111.2, rank: 344, of: 360 },
        { factor: "shooting", label: "Shooting", value: 0.521, rank: 358, of: 360 },
      ],
      targets: [{ ...draftFixture.blocks.fit.targets[0], fg3_pct: null }],
    },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    assert.equal(host.querySelector("#draft-fit-headline")?.textContent, "Offense is the deepest addressable gap");
    assert.doesNotMatch(host.textContent!, /ranks deeper.*but has no viable targets/, "the deeper-gap caveat lives only on the shooting ledger row instead of repeating under the headline");
    assert.match(host.textContent!, /Top qualified target: Trae Young, 25\.4 PPG/, "the headline detail reinvests in the next decision with the best-proven target");
    const caveat = [...host.querySelectorAll("p")].find(element => element.textContent === "No viable targets");
    assert.match(caveat?.closest("div.border-t")?.textContent ?? "", /^Shooting/, "the viability caveat is attached to the shooting gap row");
    const ledger = [...host.querySelectorAll("h3")].find(title => title.textContent === "Measured roster gaps")!.parentElement!.parentElement!;
    assert.ok((ledger.textContent ?? "").indexOf("Shooting") < (ledger.textContent ?? "").indexOf("Offense"), "the ledger orders gaps by measured severity");
    assert.equal([...host.querySelectorAll("p")].find(element => element.textContent === "No targets are ranked for Shooting."), undefined, "the caveat is not detached below the evidence");
  });
});

test("Draft cap ledger makes projected room the bottom line when holds are unavailable", async () => {
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    fit: { ...draftFixture.blocks.fit, cap: { ...draftFixture.blocks.fit.cap, fa_holds: null } },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    const capBand = host.querySelector<HTMLElement>('[aria-label="Cap room equation for 2028-29"]')!;
    const roomFigure = [...capBand.querySelectorAll("span")].find(element => element.textContent === "−$2.0M");
    assert.match(roomFigure?.className ?? "", /text-xl/, "the unadjusted room becomes the ledger-scale bottom line");
    assert.doesNotMatch(roomFigure?.className ?? "", /clamp/);
    assert.doesNotMatch(capBand.textContent!, /Room after holds/);
  });
});

test("Draft fit promotes discriminating context stats and suppresses flat ones", async () => {
  const target = (name: string, ppg: number, fg3_pct: number, apg: number) => ({
    name, team: "ATL", fa_type: "ufa", prior_salary: 20000000, cap_hold: 30000000,
    ppg, rpg: 4.0, apg, spg: 1.0, bpg: 0.5, fg3_pct, gp: 70,
  });
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    fit: { ...draftFixture.blocks.fit,
      gaps: [],
      targets: [target("Primary Wing", 20.1, 0.38, 1.1), target("Secondary Wing", 16.2, 0.31, 1.3)],
    },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    const fitRegion = host.querySelector<HTMLElement>('[aria-label="New York Knicks fit targets"]')!;
    const primaryRow = [...fitRegion.querySelectorAll("tr")].find(row => row.textContent?.includes("Primary Wing"))!;
    const cells = primaryRow.querySelectorAll("td");
    assert.equal(cells[0].querySelector("span span")?.textContent, "Primary Wing", "the player cell leads with identity");
    assert.match(cells[0].textContent ?? "", /ATL/, "the team abbreviation stays in the player identity");
    assert.doesNotMatch(cells[0].textContent ?? "", /70 GP/, "games played owns a column instead of riding as player metadata");
    assert.equal(cells[1].textContent, "38.0%", "the 3P context column carries the compact value");
    assert.doesNotMatch(cells[1].textContent ?? "", /70 GP/, "the context columns stay single compact values");
    assert.equal(cells[2].textContent, "20.1", "the keyed metric stays compact in its numeric column");
    assert.equal(cells[3].textContent, "70", "the games-played column carries the compact sample size");
    assert.doesNotMatch(fitRegion.textContent!, /APG/, "a flat assist range does not repeat as metadata noise");
    assert.equal(fitRegion.querySelector("[class*='team-dot']"), null, "target rows do not duplicate team color beside team abbreviations");
  });
});

test("Draft fit groups small-sample targets below a labeled divider with dimmed production", async () => {
  const target = (name: string, ppg: number, gp: number | null) => ({
    name, team: "ATL", fa_type: "ufa", prior_salary: 20000000, cap_hold: 30000000,
    ppg, rpg: 4.0, apg: 5.0, spg: 1.0, bpg: 0.5, fg3_pct: 0.37, gp,
  });
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    fit: { ...draftFixture.blocks.fit,
      gaps: [],
      targets: [target("Small Sample Wing", 24.1, 9), target("Proven Wing", 18.2, 64), target("Unsampled Guard", 21.0, null)],
    },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    const fitRegion = host.querySelector<HTMLElement>('[aria-label="New York Knicks fit targets"]')!;
    assert.doesNotMatch(fitRegion.textContent!, /lack a 20-game sample|production figures are unproven/, "the sample caveat is encoded in the rows instead of a detached footnote");
    const divider = [...fitRegion.querySelectorAll("th")].find(cell => cell.textContent?.includes("Small-sample watchlist"));
    assert.ok(divider, "insufficient samples are grouped under an inline label");
    assert.match(divider.textContent ?? "", /Small-sample watchlist, 2 targets, under 20 games, not comparable to the rows above/, "the watchlist carries explicit non-comparability framing");
    const rows = [...fitRegion.querySelectorAll("tbody tr")];
    const provenIndex = rows.findIndex(row => row.textContent?.includes("Proven Wing"));
    const dividerIndex = rows.findIndex(row => row.textContent?.includes("Small-sample watchlist"));
    const smallIndex = rows.findIndex(row => row.textContent?.includes("Small Sample Wing"));
    const unsampledIndex = rows.findIndex(row => row.textContent?.includes("Unsampled Guard"));
    assert.ok(provenIndex < dividerIndex, "proven samples rank ahead of the divider");
    assert.ok(dividerIndex < smallIndex && dividerIndex < unsampledIndex, "small and missing samples fall below the divider");
    const keyIndex = [...fitRegion.querySelectorAll("thead th")].findIndex(cell => cell.textContent === "PPG");
    assert.ok(keyIndex > 0, "the keyed production column is present");
    const smallRow = rows[smallIndex];
    const keyCell = [...smallRow.querySelectorAll("td")][keyIndex];
    assert.match(keyCell.textContent ?? "", /24\.1/, "the keyed stat keeps its value");
    assert.match(keyCell.querySelector("span")?.className ?? "", /text-ink-3/, "the keyed stat is de-emphasized for small samples");
    const provenRow = rows[provenIndex];
    assert.match([...provenRow.querySelectorAll("td")][keyIndex].querySelector("span")?.className ?? "", /text-ink\b/, "proven samples keep full-weight production");
  });
});

test("Draft fit moves cap-hold contingencies into contract metadata", async () => {
  const target = (name: string, extra: Record<string, unknown>) => ({ name, team: "ATL", fa_type: "ufa", prior_salary: 20000000, cap_hold: 30000000, ppg: 20.1, rpg: 4.0, apg: 5.0, spg: 1.0, bpg: 0.5, fg3_pct: 0.37, gp: 70, ...extra });
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    fit: { ...draftFixture.blocks.fit, targets: [
      target("Option Wing", { fa_type: "player_option" }),
      target("Option Guard", { scenario_dependency: "option_decision_required" }),
      target("Uncounted Big", { active_in_baseline: false }),
      target("Standard Forward", {}),
    ] },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    assert.doesNotMatch(host.textContent!, /against ATL's cap/, "the default counted status is not repeated per row");
    assert.doesNotMatch(host.textContent!, /option decision required/, "the option status is not repeated per row");
    assert.doesNotMatch(host.textContent!, /Cap holds? depends? on pending option decisions?/, "the option contingency is not exiled to a prose footnote name list");
    const optionWingRow = [...host.querySelectorAll("tr")].find(row => row.textContent?.includes("Option Wing"))!;
    const optionWingCells = optionWingRow.querySelectorAll("td");
    assert.equal(optionWingRow.querySelector(".draft-fit-type")?.textContent, "pending player option", "a player-option row marks the contingency in contract metadata");
    assert.equal(optionWingCells[optionWingCells.length - 1].textContent, "$30.0M", "the cap-hold value keeps the numeric baseline single-line");
    const optionGuardRow = [...host.querySelectorAll("tr")].find(row => row.textContent?.includes("Option Guard"))!;
    const optionGuardCells = optionGuardRow.querySelectorAll("td");
    assert.match(optionGuardRow.querySelector(".draft-fit-type")?.textContent ?? "", /pending option/, "an option-dependent row marks the contingency in contract metadata");
    assert.equal(optionGuardCells[optionGuardCells.length - 1].textContent, "$30.0M", "the option-dependent cap hold stays on the shared numeric baseline");
    const standardRow = [...host.querySelectorAll("tr")].find(row => row.textContent?.includes("Standard Forward"))!;
    const standardCells = standardRow.querySelectorAll("td");
    assert.equal(standardCells[standardCells.length - 1].textContent, "$30.0M", "a standard counted hold carries no status metadata");
    assert.equal(standardRow.querySelector(".draft-fit-type")?.textContent, "unrestricted", "a standard counted hold carries no contract-status suffix");
    const uncountedRow = [...host.querySelectorAll("tr")].find(row => row.textContent?.includes("Uncounted Big"))!;
    const uncountedCells = uncountedRow.querySelectorAll("td");
    assert.equal(uncountedRow.querySelector(".draft-fit-type")?.textContent, "unrestricted, uncounted hold", "a row whose status differs marks it in contract metadata");
    assert.equal(uncountedCells[uncountedCells.length - 1].textContent, "$30.0M", "the uncounted cap hold stays on the shared numeric baseline");
  });
});

test("Draft board compare selection is explicit and persistent", async () => {
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(draftFixture), async host => {
    assert.doesNotMatch(host.textContent!, /0 of 4 selected/);
    const firstCheckbox = host.querySelector<HTMLInputElement>("input[aria-label='Compare AJ Dybantsa']")!;
    assert.ok(firstCheckbox);
    assert.match(firstCheckbox.className, /control-edge/);
    const compareControl = firstCheckbox.closest("label")!;
    assert.match(compareControl.className, /draft-compare-control/);
    assert.equal(compareControl.getAttribute("data-selected"), "false");
    const compareHeading = [...host.querySelectorAll("th")].find(header => header.textContent === "Compare");
    assert.equal(compareHeading, undefined, "selection does not own a leading compare column");
    assert.equal(host.textContent!.match(/Compare/g)?.length ?? 0, 0, "the scanning edge carries no repetitive compare furniture");
    assert.doesNotMatch(host.textContent!, /Select two to four prospects to compare\./);
    const compareStatus = [...host.querySelectorAll<HTMLElement>('[aria-live="polite"]')].find(element => element.className.includes("sr-only"));
    assert.ok(compareStatus, "the empty comparison live region stays available without occupying visible space");
    assert.equal(compareStatus!.textContent, "");
    const playerCell = [...firstCheckbox.closest("tr")!.querySelectorAll("td")].find(cell => cell.textContent?.includes("AJ Dybantsa"))!;
    assert.ok(playerCell.contains(firstCheckbox), "the row-level compare control lives with the player identity");
    await act(async () => { playerCell.click(); });
    assert.equal(firstCheckbox.checked, false, "the row body is not a hidden selection button");
    assert.doesNotMatch(host.textContent!, /0 of 4 selected/);
    await act(async () => { firstCheckbox.click(); });
    assert.equal(firstCheckbox.checked, true);
    assert.equal(compareControl.getAttribute("data-selected"), "true");
    assert.equal(firstCheckbox.closest("tr")?.getAttribute("aria-selected"), "true");
    assert.match(host.textContent!, /1 of 4 selected/);
  });
});

test("Draft board rank bands are semantic headings when the board is in rank order", async () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    board_order: index + 1,
    pick: index + 1,
    name: `Prospect ${index + 1}`,
    position: "G",
    school: "Test U",
    gp: 20,
    pts: 10,
    reb: 4,
    ast: 3,
    ts_pct: 0.55,
    usg: 22,
    stats_available: true,
  }));
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    board: { ...draftFixture.blocks.board, rows },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    const board = host.querySelector<HTMLElement>('[aria-label="2027-28 prospect board"]')!;
    const headings = [...board.querySelectorAll("tbody th")].map(item => item.textContent);
    assert.deepEqual(headings, ["Ranks 1–10", "Ranks 11–12"]);
    assert.equal(board.querySelectorAll("tbody tr[data-prospect-row]").length, 12);
  });
});

test("Draft board viewport ends on a complete prospect row and its range excludes tier headings", async () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    board_order: index + 1,
    pick: index + 1,
    name: `Prospect ${index + 1}`,
    position: "G",
    school: "Test U",
    gp: 20,
    pts: 10,
    reb: 4,
    ast: 3,
    ts_pct: 0.55,
    usg: 22,
    stats_available: true,
  }));
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    board: { ...draftFixture.blocks.board, rows },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async (host, dom) => {
    const originalRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
    const rect = (top: number, bottom: number) => ({ x: 0, y: top, width: 100, height: bottom - top, top, right: 100, bottom, left: 0, toJSON: () => ({}) }) as DOMRect;
    const rowHeight = (row: Element) => row.hasAttribute("data-prospect-row") ? 30 : 20;
    Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", {
      configurable: true,
      value(this: HTMLElement) {
        if (this.classList.contains("draft-board-scroller")) {
          if (this.style.maxHeight === "none") {
            const contentHeight = 24 + [...this.querySelectorAll("tbody tr")].reduce((sum, row) => sum + rowHeight(row), 0);
            return rect(0, contentHeight);
          }
          const maxHeight = this.style.maxHeight.endsWith("px") ? Number.parseFloat(this.style.maxHeight) : 340;
          return rect(0, maxHeight);
        }
        if (this.tagName === "TR" && this.closest("thead")) return rect(0, 24);
        if (this.tagName === "TR" && this.closest("tbody")) {
          const bodyRows = [...this.closest("table")!.querySelectorAll("tbody tr")];
          const index = bodyRows.indexOf(this);
          const top = 24 + bodyRows.slice(0, index).reduce((sum, row) => sum + rowHeight(row), 0);
          return rect(top, top + rowHeight(this));
        }
        return originalRect.call(this);
      },
    });
    try {
      await act(async () => { dom.window.dispatchEvent(new dom.window.Event("resize")); });
      await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
      const board = host.querySelector<HTMLElement>('[aria-label="2027-28 prospect board"]')!;
      assert.equal(board.style.maxHeight, "344px");
      assert.match(host.textContent!, /Rows 1–10 of 12/);
      assert.doesNotMatch(host.textContent!, /Rows 1–11 of 12/);
      await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Show all 12 rows")!.click(); });
      assert.match(host.textContent!, /All 12 rows/);
      await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Collapse board")!.click(); });
      assert.match(host.textContent!, /Rows 1–10 of 12/);
    } finally {
      Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", { configurable: true, value: originalRect });
    }
  });
});

test("Draft fit diagnoses carry measured values, units and league cohort standing", async () => {
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    fit: { ...draftFixture.blocks.fit,
      gaps: [
        { factor: "off_rating", label: "Offense", value: 112.4, rank: 14, of: 30 },
        { factor: "def_rating", label: "Defense", value: 111.2, rank: 8, of: 30 },
      ],
    },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    assert.match(host.textContent!, /Offense14thof 30112\.4 ORtg/);
    assert.match(host.textContent!, /8thof 30111\.2 DRtg/);
    assert.doesNotMatch(host.textContent!, /higher is better|lower is better/);
    assert.doesNotMatch(host.textContent!, /worst in the league/);
  });
});

test("Draft fit reveals the full target list progressively when one gap dominates", async () => {
  const targets = Array.from({ length: 13 }, (_, index) => ({
    name: `Target ${index + 1}`, team: "ATL", fa_type: "ufa", prior_salary: 10000000 + index * 1000000, cap_hold: 12000000,
    ppg: 18, rpg: 4, apg: 11 - index * 0.5, spg: 1, bpg: 0, fg3_pct: 0.34, gp: 70,
  }));
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    fit: { ...draftFixture.blocks.fit,
      gaps: [{ factor: "ball_security", label: "Ball security", value: 0.139, rank: 22, of: 30 }],
      targets,
    },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    const fitRegion = host.querySelector<HTMLElement>('[aria-label="New York Knicks fit targets"]')!;
    assert.equal(fitRegion.querySelectorAll("tbody tr").length, 12, "the resting table previews most of the target population before disclosure");
    assert.match(fitRegion.parentElement?.className ?? "", /draft-fit-fill/, "a full target cohort distributes the hero panel's vertical space");
    const expand = [...host.querySelectorAll("button")].find(button => button.textContent === "Show all 13 targets")!;
    assert.ok(expand, "the complete target population remains one explicit disclosure away");
    await act(async () => { expand.click(); });
    assert.equal(fitRegion.querySelectorAll("tbody tr").length, 13);
    const collapse = [...host.querySelectorAll("button")].find(button => button.textContent === "Show fewer targets")!;
    assert.ok(collapse);
    await act(async () => { collapse.click(); });
    assert.equal(fitRegion.querySelectorAll("tbody tr").length, 12);
  });
});

test("Draft fit never ranks a target by an unavailable key statistic", async () => {
  const target = (name: string, fg3_pct: number | null, apg: number | null) => ({
    name, team: "ATL", fa_type: "ufa", prior_salary: 10000000, cap_hold: 12000000,
    ppg: 12, rpg: 4, apg, spg: 1, bpg: 0, fg3_pct, gp: 70,
  });
  const fixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    fit: { ...draftFixture.blocks.fit,
      targets: [target("Spacing Wing", 0.402, 2.1), target("Mason Plumlee", null, 8.4), target("Unmeasured Big", null, null)],
    },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(fixture), async host => {
    const fitRegion = host.querySelector<HTMLElement>('[aria-label="New York Knicks fit targets"]')!;
    const groups = [...fitRegion.querySelectorAll(".draft-fit-group")];
    const shooting = groups.find(group => group.textContent?.includes("Shooting"))!;
    const ballSecurity = groups.find(group => group.textContent?.includes("Ball security"))!;
    assert.match(shooting.textContent!, /Spacing Wing/);
    assert.match(shooting.textContent!, /40\.2%/);
    assert.doesNotMatch(shooting.textContent!, /Mason Plumlee|Unmeasured Big/);
    assert.match(ballSecurity.textContent!, /Mason Plumlee/);
    assert.equal([...fitRegion.querySelectorAll(".draft-fit-group header p")].filter(element => element.textContent?.startsWith("1 target, ranked by ")).length, 2, "multiple populated groups keep their distinct row counts and sort basis");
    assert.match(host.textContent!, /1 target can't be ranked: the ranking statistics \(APG, 3P%\) are unavailable\./);
  });
});

test("Draft fit team listbox changes the requested team", async () => {
  const requestedTeams: string[] = [];
  await mount(<DraftView initialTeam="NYK" />, async input => {
    const url = String(input);
    if (url.includes("/draft")) {
      requestedTeams.push(new URL(url).searchParams.get("team") ?? "");
      return Response.json(draftFixture);
    }
    return Response.json({ ok: true });
  }, async (host, dom) => {
    await act(async () => { host.querySelector<HTMLButtonElement>("button#draft-team")!.click(); });
    const option = [...dom.window.document.querySelectorAll<HTMLElement>('[role="option"]')].find(item => item.textContent?.includes("Boston Celtics"));
    assert.ok(option, "team options render in the listbox");
    await act(async () => { option.click(); });
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
    assert.equal(requestedTeams.at(-1), "BOS");
  });
});

test("Draft markdown report uses the exact projected cap season", async () => {
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(draftFixture), async (host, dom) => {
    const blobs: Blob[] = [];
    const originalCreateObjectURL = Object.getOwnPropertyDescriptor(globalThis.URL, "createObjectURL");
    const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(globalThis.URL, "revokeObjectURL");
    const originalAnchorClick = dom.window.HTMLAnchorElement.prototype.click;
    Object.defineProperty(globalThis.URL, "createObjectURL", { configurable: true, value: (blob: Blob) => { blobs.push(blob); return "blob:draft-report"; } });
    Object.defineProperty(globalThis.URL, "revokeObjectURL", { configurable: true, value: () => undefined });
    Object.defineProperty(dom.window.HTMLAnchorElement.prototype, "click", { configurable: true, value: () => undefined });
    try {
      const trigger = [...host.querySelectorAll("button")].find(item => item.getAttribute("aria-label") === "Export report actions")!;
      await act(async () => { trigger.click(); });
      const button = [...dom.window.document.querySelectorAll("button")].find(item => item.textContent === "Report (.md)")!;
      await act(async () => { button.click(); });
      assert.equal(blobs.length, 1);
      const markdown = await blobs[0].text();
      assert.match(markdown, /## 2028-29 cap room/);
      assert.match(markdown, /Cap room equation for 2028-29/);
      assert.match(markdown, /room if retained: −\$32\.0M/);
      assert.match(markdown, /358th among 360 team-seasons, 2015-16–2026-27/);
      assert.doesNotMatch(markdown, /2027 cap room/);
    } finally {
      if (originalCreateObjectURL) Object.defineProperty(globalThis.URL, "createObjectURL", originalCreateObjectURL);
      if (originalRevokeObjectURL) Object.defineProperty(globalThis.URL, "revokeObjectURL", originalRevokeObjectURL);
      Object.defineProperty(dom.window.HTMLAnchorElement.prototype, "click", { configurable: true, value: originalAnchorClick });
    }
  });
});

test("Draft cap-room pin uses the exact projected cap season", async () => {
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(draftFixture), async (host, dom) => {
    const capSection = [...host.querySelectorAll("section")].find(section => section.textContent?.includes("2028-29 cap room"))!;
    const pinButton = capSection.querySelector<HTMLButtonElement>("button[aria-label='Pin 2028-29 cap room to a board']")!;
    await act(async () => { pinButton.click(); });
    const input = dom.window.document.querySelector<HTMLInputElement>("input[aria-label='New board name']");
    assert.ok(input, "pin popover exposes the new-board field");
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "Season board");
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    const create = [...dom.window.document.querySelectorAll("button")].find(item => item.textContent === "Create")!;
    await act(async () => { create.click(); });
    const raw = dom.window.localStorage.getItem("dime_boards_v1");
    assert.ok(raw, "pin is stored locally");
    const stored = JSON.parse(raw) as { boards?: { pins?: { artifact: { title: string } }[] }[] };
    assert.equal(stored.boards?.[0]?.pins?.at(-1)?.artifact.title, "2028-29 cap room");
  });
});

test("Draft view formats prospect per-game stats to one decimal", async () => {
  const precision = { ...draftFixture, blocks: { ...draftFixture.blocks,
    board: { ...draftFixture.blocks.board, rows: [
      { board_order: 1, pick: 1, name: "Precision Prospect", position: "G", school: "Test U", gp: 10, pts: 12.34, reb: 4.06, ast: 3, ts_pct: 0.6, usg: 25.0 },
    ] },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(precision), async host => {
    assert.match(host.textContent!, /Precision Prospect[\s\S]*12\.3[\s\S]*4\.1[\s\S]*3\.0/);
    const pointsCell = [...host.querySelectorAll("td")].find(cell => cell.textContent === "12.3");
    assert.doesNotMatch(pointsCell?.querySelector("span")?.className ?? "", /font-semibold/);
  });
});

test("Draft view labels a mock draft as team-placement picks", async () => {
  const mockFixture = { ...draftFixture, blocks: { ...draftFixture.blocks,
    board: { ...draftFixture.blocks.board, board: "mock_draft" as const, order_semantics: "pick" as const } } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(mockFixture), async host => {
    assert.match(host.textContent!, /Mock draft, 2027-28/);
    assert.ok(host.querySelector("button[aria-label='Sort by Pick']"));
  });
});

test("Draft view degrades per block when tables are missing", async () => {
  const degraded = { ...draftFixture, blocks: { ...draftFixture.blocks,
    board: { ok: false, rows: [], error: "silver_draft_boards not in warehouse", provenance: { table: "silver_draft_boards", as_of: null } },
    free_agents: { ok: false, rows: [], error: "silver_free_agents not in warehouse", provenance: { table: "silver_free_agents", as_of: null } },
  } };
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json(degraded), async host => {
    assert.match(host.textContent!, /silver_draft_boards not in warehouse/);
    assert.match(host.textContent!, /silver_free_agents not in warehouse/);
    assert.match(host.textContent!, /Trae Young/);
    assert.match(host.textContent!, /Ball security358thof 36013\.9 TOV%/);
    assert.doesNotMatch(host.textContent!, /bottom \d+%/, "rank and percentile are one positional encoding, not two");
    assert.doesNotMatch(host.textContent!, /worst in the league/);
    assert.doesNotMatch(host.textContent!, /team-season ratings/);
  });
});

test("Draft view surfaces the backend error", async () => {
  await mount(<DraftView initialTeam="NYK" />, async () => Response.json({ ok: false, error: "warehouse unreachable" }, { status: 422 }), async host => {
    assert.match(host.textContent!, /The draft workspace couldn't be loaded/);
  });
});

test("Shots queries follow asynchronously loaded and subsequently selected seasons", async () => {
  const calls: string[] = [];
  function Seasons() {
    const [season, setSeason] = React.useState("");
    return <><button onClick={() => setSeason("2022-23")}>Loaded season</button><button onClick={() => setSeason("2023-24")}>Selected season</button><ShotsExplorer season={season} initialPlayer="2544" /></>;
  }
  await mount(<Seasons />, async input => { calls.push(String(input)); return Response.json({ ok: true, data: [] }); }, async (host, dom) => {
    const input = host.querySelector<HTMLInputElement>('[aria-label="Shot chart season"]')!;
    assert.equal(input.value, "");
    assert.equal([...host.querySelectorAll("button")].find(button => button.textContent === "Load chart")!.disabled, true);
    for (const [label, season] of [["Loaded season", "2022-23"], ["Selected season", "2023-24"]]) {
      await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === label)!.click());
      assert.equal(input.value, season);
      await act(async () => host.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
      assert.equal(new URL(calls.at(-1)!).searchParams.get("season"), season);
    }
  });
});

test("Warehouse passes loaded seasons and table filter changes to Shots", async () => {
  let resolveDetail!: (response: Response) => void;
  let first = true;
  const detail = warehouseDetailFixture({ table: "silver_shots", seasons: ["2022-23", "2021-22"], count: 0, rows: [], returned: 0 });
  await mount(<WarehouseView />, async input => {
    const url = String(input);
    if (url.endsWith("/api/warehouse/tables")) return Response.json(warehouseCatalogFixture([warehouseTableFixture("silver_shots")]));
    if (url.includes("/warehouse/tables/")) {
      if (first) { first = false; return new Promise<Response>(resolve => { resolveDetail = resolve; }); }
      return Response.json(detail);
    }
    return Response.json({});
  }, async (host, dom) => {
    const input = () => host.querySelector<HTMLSelectElement>('[aria-label="Shot chart season"]')!;
    assert.equal(host.querySelector('[aria-label="Shot chart season"]'), null);
    await act(async () => resolveDetail(Response.json(detail)));
    assert.equal(input().value, "2022-23");
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[aria-label="All seasons"]')!.click();
    });
    const seasonOption = [...dom.window.document.querySelectorAll<HTMLElement>('[role="option"]')].find(item => item.textContent?.includes("2021-22"));
    assert.ok(seasonOption, "season options render in the listbox");
    await act(async () => { seasonOption.click(); });
    assert.equal(input().value, "2021-22");
  });
});

test("Warehouse sample grid dims low-minute noise below qualified rows on stabilized rating sorts", async () => {
  const columns = [
    { name: "PLAYER_NAME", type: "VARCHAR", unit: null, note: null, nullable: true },
    { name: "GP", type: "INTEGER", unit: null, note: null, nullable: true },
    { name: "MIN", type: "DOUBLE", unit: "minutes_per_game", note: null, nullable: true },
    { name: "NET_RATING", type: "DOUBLE", unit: null, note: null, nullable: true },
  ];
  const rows = [
    { PLAYER_NAME: "Koa Peat", GP: 10, MIN: 4.2, NET_RATING: 21.0 },
    { PLAYER_NAME: "Rotation Wing", GP: 30, MIN: 28.0, NET_RATING: 3.0 },
    { PLAYER_NAME: "Malevy Leons", GP: 11, MIN: 5.8, NET_RATING: 18.0 },
  ];
  function Harness() {
    const [sorting, setSorting] = useState<SortingState>([{ id: "NET_RATING", desc: true }]);
    return <WarehouseSampleGrid columns={columns} rows={rows} shape={{ playerNameCol: "PLAYER_NAME", teamCols: new Set<string>() }} fitted width={900} version={1} sorting={sorting} onSortingChange={setSorting} sortable stabilizedDefault />;
  }
  await mount(<Harness />, async () => Response.json({}), async host => {
    const names = [...host.querySelectorAll("tbody tr td:nth-child(2)")].map(cell => cell.textContent);
    assert.deepEqual(names, ["Rotation Wing", "Koa Peat", "Malevy Leons"], "players under 150 total minutes sort below qualified rows even with gaudy ratings");
    const smallSamples = splitSmallSamples(columns, rows);
    assert.equal(smallSamples.legend, "fewer than 150 total minutes", "the sample filter names the minutes floor honestly");
    assert.equal(smallSamples.small.length, 2, "low-minute rows are separable from qualified rows");
    assert.equal(smallSamples.standard.length, 1, "qualified rows remain when small samples are hidden");
    assert.doesNotMatch(host.textContent!, /Dimmed rows/, "the grid no longer pins explanatory copy at the viewport edge");
    const sortedHeader = [...host.querySelectorAll<HTMLElement>("thead tr:last-child th")].find(th => th.textContent?.includes("NET RTG"));
    assert.match(sortedHeader?.className ?? "", /border-accent-ink/, "the active sort reads as a header underline");
    const koaRow = [...host.querySelectorAll("tbody tr")].find(tr => tr.textContent?.includes("Koa Peat"));
    assert.ok(koaRow?.querySelector("td span span")?.className.includes("text-ink-2"), "low-minute player names render in the dimmed treatment");
  });
});

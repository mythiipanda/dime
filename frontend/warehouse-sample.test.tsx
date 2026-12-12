import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { TableDetail, WarehouseColumn } from "./lib/warehouse";
import { SampleSection } from "./components/dime/views/warehouse/sample-section";
import { WarehouseSampleGrid } from "./components/dime/views/warehouse/sample-grid";

function column(name: string, type: string, unit: string | null = null): WarehouseColumn {
  return { name, type, unit, note: null, nullable: true };
}

function detailFixture(): TableDetail {
  const columns = [
    column("player", "VARCHAR"),
    column("team", "VARCHAR"),
    column("gp", "BIGINT"),
    column("min", "DOUBLE", "minutes_per_game"),
    column("net_rating", "DOUBLE", "per_100_possessions"),
    column("off_rating", "DOUBLE", "per_100_possessions"),
    column("ts_pct", "DOUBLE", "pct_0_100"),
    column("efg_pct", "DOUBLE"),
    column("usg", "DOUBLE"),
  ];
  return {
    ok: true,
    table: "silver_player_impact",
    layer: "silver",
    count: 3,
    columns,
    rows: [
      { player: "Aiden Anderson", team: "BOS", gp: 66, min: 31.2, net_rating: 8.4, off_rating: 118.4, ts_pct: 61.2, efg_pct: 55.1, usg: 24.2 },
      { player: "Bryce Barnes", team: "NYK", gp: 4, min: 5.1, net_rating: -2.1, off_rating: 108.3, ts_pct: 49.4, efg_pct: 47.8, usg: 18.5 },
      { player: "Caleb Carter", team: "DEN", gp: 58, min: 24.8, net_rating: 3.2, off_rating: 114.8, ts_pct: 57.6, efg_pct: 53.4, usg: 21.7 },
    ],
    seasons: ["2025-26", "2024-25"],
    last_fetch: "2026-11-28T12:00:00Z",
    data_through: "2026-11-28",
    sources: ["nba_api"],
    freshness: { state: "recorded", last_fetch: "2026-11-28T12:00:00Z", data_through: "2026-11-28", sources: ["nba_api"], metadata_columns: { fetched_at: true, source: true, season: true } },
    coverage: { season_count: 2, season_min: "2024-25", season_max: "2025-26", data_through: "2026-11-28" },
    limit: 100,
    offset: 0,
    returned: 3,
  };
}

async function renderSampleSection(host: HTMLElement, adjust?: (detail: TableDetail) => void) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const detail = detailFixture();
  adjust?.(detail);
  const root = createRoot(host);
  await act(async () => root.render(<SampleSection
    detail={detail}
    season="2025-26"
    onSeasonChange={() => {}}
    query=""
    onQueryChange={() => {}}
    sampleColumns={detail.columns}
    sampleNoise={new Set()}
    sampleShape={{ playerNameCol: "player", teamCols: new Set(["team"]) }}
    showAllColumns={false}
    showTechnical={false}
    onToggleAllColumns={() => {}}
    onToggleTechnical={() => {}}
    variantCount={0}
    showVariants={false}
    onToggleVariants={() => {}}
    settled
    sorting={[]}
    onSortingChange={() => {}}
    schemaColumns={detail.columns}
    schemaHasNotes={false}
    stabilizedDefault={false}
  />));
  return root;
}

test("sample controls keep provenance quiet and units in slim spanners", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = await renderSampleSection(host);
  try {
    const provenanceButton = host.querySelector('button[aria-label*="Show source and freshness details"]');
    assert.ok(provenanceButton);
    assert.equal(provenanceButton.className.includes("ds-field"), false);
    assert.match(provenanceButton.textContent ?? "", /3 rows · NBA API · through Nov 28, 2026/);
    assert.ok(provenanceButton.querySelector("svg"));
    assert.match(host.textContent ?? "", /3 rows/);
    assert.match(host.textContent ?? "", /NBA API/);
    assert.match(host.textContent ?? "", /through Nov 28, 2026/);
    const seasonSelect = host.querySelector<HTMLElement>("#warehouse-season-filter");
    assert.ok(seasonSelect);
    assert.match(seasonSelect.className, /ds-field/, "season renders as a discrete field control");
    assert.match(seasonSelect.className, /h-8/, "season stays on the 32px control grid");
    const columnsButton = host.querySelector<HTMLElement>('button[aria-label^="Columns,"]');
    assert.ok(columnsButton);
    assert.equal(columnsButton.dataset.variant, "secondary", "columns renders as a discrete secondary control");
    assert.equal(columnsButton.textContent?.includes("9/9"), false, "the columns count stays inside the popover instead of crowding the trigger");
    assert.equal(host.querySelector(".bg-inset"), null, "filter controls no longer sit inside one inset lozenge");
    const checkbox = host.querySelector('input[type="checkbox"]');
    assert.ok(checkbox);
    assert.match(checkbox.className, /checked:bg-transparent/);
    assert.doesNotMatch(checkbox.className, /checked:bg-accent/);
    assert.equal(host.querySelectorAll('input[type="range"]').length, 0);
    assert.equal(host.querySelectorAll("thead tr").length, 2, "every unit rides in one slim tier row above the labels");
    const headerText = host.querySelector("thead")?.textContent ?? "";
    const labelRowText = host.querySelector("thead tr:last-child")?.textContent ?? "";
    assert.equal(labelRowText.includes("per game"), false, "units never render below their labels");
    const earlyTierCells = [...host.querySelectorAll("thead tr:first-child th")];
    const soloTier = earlyTierCells.find(cell => cell.textContent === "per game");
    assert.ok(soloTier, "an ungrouped unit rides in the same scale tier above its own column");
    assert.equal(soloTier?.getAttribute("colspan"), null, "a solo unit caps its own column only");
    assert.equal((headerText.match(/per 100/g) ?? []).length, 1, "adjacent ratings state the shared unit once");
    assert.equal((headerText.match(/%/g) ?? []).length, 1, "adjacent shooting percentages state the shared unit once");
    const tierCells = [...host.querySelectorAll<HTMLElement>("thead tr:first-child th")];
    const ratingTier = tierCells.find(cell => cell.textContent === "per 100");
    const shootingTier = tierCells.find(cell => cell.textContent === "%");
    assert.equal(ratingTier?.getAttribute("colspan"), "2", "the rating unit spans both rating columns");
    assert.equal(shootingTier?.getAttribute("colspan"), "3", "the percent unit spans all three shooting columns");
    assert.equal(tierCells.some(cell => cell.className.includes("border-x")), false, "unit spanners stay hairline-only instead of becoming boxed cells");
    const headerNamed = (label: string) => [...host.querySelectorAll<HTMLElement>("thead th")].find(th => th.textContent?.includes(label));
    assert.doesNotMatch(headerNamed("Net Rating")?.className ?? "", /bg-surface/, "the analytical key does not fill the header");
    const firstBodyCells = host.querySelectorAll("tbody tr:first-child td");
    assert.equal([...firstBodyCells].some(cell => cell.className.includes("bg-surface")), false, "sorted priority never paints a body-column slab");
    assert.equal([...firstBodyCells].some(cell => cell.className.split(/\s+/).includes("border-l")), false, "unit spanners are the single column-grouping system");
    assert.equal(host.querySelector("tbody tr:first-child td:first-child")?.textContent, "1", "rows carry ordinal positions");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
test("floorprint columns render signed impact values at one decimal", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const columns = [
    column("player_name", "VARCHAR"),
    column("floorprint", "DOUBLE", "per_100_possessions"),
    column("floorprint_offense", "DOUBLE", "per_100_possessions"),
    column("floorprint_defense", "DOUBLE", "per_100_possessions"),
  ];
  const rows = [
    { player_name: "Aiden Anderson", floorprint: 2.36, floorprint_offense: 1.82, floorprint_defense: 0.54 },
    { player_name: "Bryce Barnes", floorprint: -1.24, floorprint_offense: 0.24, floorprint_defense: -1.48 },
  ];
  const root = createRoot(host);
  try {
    await act(async () => root.render(<WarehouseSampleGrid
      columns={columns}
      rows={rows}
      shape={{ playerNameCol: "player_name", teamCols: new Set() }}
      fitted={false}
      width={900}
      version="fixture"
      sorting={[]}
      onSortingChange={() => {}}
      sortable
    />));
    const text = host.textContent ?? "";
    assert.match(text, /\+2\.4/, "positive Floorprint carries the impact sign");
    assert.match(text, /-1\.2/, "negative Floorprint keeps its sign");
    assert.doesNotMatch(text, /2\.36|-1\.24/, "Floorprint avoids false precision");
    const floorprintHeader = [...host.querySelectorAll<HTMLElement>("th")].find((cell) => cell.textContent?.includes("Floorprint"));
    assert.ok(floorprintHeader, "the Floorprint column header renders");
    assert.match(floorprintHeader?.textContent ?? "", /Floorprint/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("single-season tables omit the redundant season filter", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = await renderSampleSection(host, detail => {
    detail.seasons = ["2025-26"];
    detail.coverage.season_count = 1;
    detail.coverage.season_min = "2025-26";
  });
  try {
    assert.equal(host.querySelector("#warehouse-season-filter"), null);
    assert.ok(host.querySelector('button[aria-label^="Columns,"]'));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

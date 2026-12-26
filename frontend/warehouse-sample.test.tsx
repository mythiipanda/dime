import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { TableDetail, WarehouseColumn } from "./lib/warehouse";
import { SampleSection } from "./components/dime/views/warehouse/sample-section";
import { countFittingColumns, WarehouseSampleGrid } from "./components/dime/views/warehouse/sample-grid";
import { analyticalColumnGroup, analyticalColumnGroupRank } from "./components/dime/views/warehouse/format";

function column(name: string, type: string, unit: string | null = null): WarehouseColumn {
  return { name, type, unit, note: null, nullable: true };
}

function detailFixture(): TableDetail {
  const columns = [
    column("player", "VARCHAR"),
    column("team", "VARCHAR"),
    column("net_rating", "DOUBLE", "per_100_possessions"),
    column("off_rating", "DOUBLE", "per_100_possessions"),
    column("ts_pct", "DOUBLE", "pct_0_100"),
    column("efg_pct", "DOUBLE"),
    column("usg", "DOUBLE"),
    column("gp", "BIGINT"),
    column("min", "DOUBLE", "minutes_per_game"),
  ];
  return {
    ok: true,
    table: "silver_player_impact",
    layer: "silver",
    count: 3,
    columns,
    rows: [
      { player: "Aiden Anderson", player_id: 101, team: "BOS", gp: 66, min: 31.2, net_rating: 8.4, off_rating: 118.4, ts_pct: 61.2, efg_pct: 55.1, usg: 24.2 },
      { player: "Bryce Barnes", player_id: 102, team: "NYK", gp: 4, min: 5.1, net_rating: -2.1, off_rating: 108.3, ts_pct: 49.4, efg_pct: 47.8, usg: 18.5 },
      { player: "Caleb Carter", player_id: 103, team: "DEN", gp: 58, min: 24.8, net_rating: 3.2, off_rating: 114.8, ts_pct: 57.6, efg_pct: 53.4, usg: 21.7 },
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

test("sample controls share one quiet filter system and headers use exact compact metric language", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = await renderSampleSection(host);
  try {
    const provenanceButton = host.querySelector('button[aria-label*="Show source and freshness details"]');
    assert.ok(provenanceButton);
    assert.equal(provenanceButton.className.includes("ds-field"), false);
    assert.equal(provenanceButton.textContent, "", "provenance copy stays plain text rather than becoming a control label");
    assert.match(provenanceButton.getAttribute("aria-label") ?? "", /3 rows, NBA API, through Nov 28, 2026/);
    assert.ok(provenanceButton.querySelector("svg"), "a compact information affordance opens the provenance details");
    assert.match(host.textContent ?? "", /3 rows/);
    assert.match(host.textContent ?? "", /NBA API/);
    assert.match(host.textContent ?? "", /through Nov 28, 2026/);
    const seasonSelect = host.querySelector<HTMLElement>('button[aria-label="Season 2025-26"]');
    assert.ok(seasonSelect);
    assert.match(seasonSelect.className, /h-8/, "season stays on the 32px control grid");
    assert.match(seasonSelect.className, /border-transparent/, "season rests in the same quiet borderless grammar as the other controls");
    assert.match(seasonSelect.textContent ?? "", /Season\s*2025-26/, "season carries its prefix inside the trigger");
    assert.equal(host.querySelector('label[for="warehouse-season-filter"]'), null, "no floating external label breaks the strip");
    assert.ok(host.querySelector('input[aria-label="Filter rows"]'), "the grid owns a quiet row filter");
    const columnsButton = host.querySelector<HTMLElement>('button[aria-label^="Columns,"]');
    assert.ok(columnsButton);
    assert.equal(columnsButton.dataset.variant, "quiet", "columns sits at the same quiet weight as the rest of the filter bar");
    assert.equal(columnsButton.textContent?.includes("9/9"), false, "the columns count stays inside the popover instead of crowding the trigger");
    assert.equal(host.querySelector(".bg-inset"), null, "filter controls no longer sit inside one inset lozenge");
    const smallSamples = host.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label^="Include small samples"]');
    assert.ok(smallSamples, "small samples renders as a compact checkbox state");
    assert.equal(smallSamples.checked, true, "small samples are included by default");
    assert.match(smallSamples.closest("label")?.className ?? "", /h-8/, "the small-samples control shares the strip's one height");
    assert.match(smallSamples.closest("label")?.textContent ?? "", /under 150 total min/, "the sample threshold is visible inline");
    assert.equal(host.querySelectorAll('input[type="range"]').length, 0);
    assert.equal(host.querySelectorAll("thead tr").length, 2, "metric labels sit below a compact analytical group row");
    const groupLabels = [...host.querySelectorAll<HTMLElement>('th[scope="colgroup"]')].map(cell => cell.textContent);
    assert.deepEqual(groupLabels, ["Impact", "Shooting", "Context"], "analytical column groups expose the reading order");
    const headerText = host.querySelector("thead")?.textContent ?? "";
    assert.ok(headerText.includes("MIN/G"), "minutes keep their per-game scale attached inline");
    assert.equal((headerText.match(/\/100/g) ?? []).length, 2, "each rating keeps the shared scale legible in its own header");
    assert.equal((headerText.match(/%/g) ?? []).length, 3, "each shooting rate keeps its percent scale attached");
    const headerNamed = (label: string) => [...host.querySelectorAll<HTMLElement>("thead th")].find(th => th.textContent?.includes(label));
    assert.ok(headerNamed("NET RTG/100"), "ratings use exact compact labels");
    assert.ok(headerNamed("TS%"), "true shooting uses exact metric language");
    assert.ok(headerNamed("eFG%"), "effective field goal percentage uses exact metric language");
    assert.ok(headerNamed("USG%"), "usage uses exact metric language");
    assert.doesNotMatch(headerNamed("NET RTG/100")?.className ?? "", /bg-surface/, "the analytical key does not fill the header");
    assert.equal([...host.querySelectorAll<HTMLElement>("thead th")].some(cell => /\bborder-l\b/.test(cell.className)), false, "the header reserves ink for its own rule, not vertical ticks");
    const firstBodyCells = host.querySelectorAll("tbody tr:first-child td");
    assert.equal([...firstBodyCells].some(cell => cell.className.includes("bg-surface")), false, "sorted priority never paints a body-column slab");
    assert.equal([...firstBodyCells].some(cell => cell.className.split(/\s+/).includes("border-l")), false, "body rows scan horizontally without vertical rules");
    assert.equal(host.querySelector("tbody tr:first-child td:first-child")?.textContent, "1", "rows carry ordinal positions");
    const firstDataRow = host.querySelector("tbody tr:first-child");
    const cellText = (label: string) => {
      const index = [...host.querySelectorAll<HTMLElement>("thead tr:last-child th")].findIndex(th => th.textContent?.includes(label));
      return firstDataRow?.children[index]?.textContent ?? "";
    };
    assert.equal(cellText("GP"), "66", "grouping does not disturb column alignment");
    assert.equal(cellText("TS%"), "61.2", "shooting metrics stay aligned under their group");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
test("field-goal percentage columns use exact percent language", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const columns = [column("player", "VARCHAR"), column("fg", "DOUBLE", "pct_0_100")];
  const root = createRoot(host);
  try {
    await act(async () => root.render(<WarehouseSampleGrid columns={columns} rows={[{ player: "Aiden Anderson", fg: 54.3 }]} shape={{ playerNameCol: "player", teamCols: new Set() }} fitted={false} width={500} version="fixture" sorting={[]} onSortingChange={() => {}} sortable />));
    const header = [...host.querySelectorAll<HTMLElement>("thead th")].find(cell => cell.textContent?.includes("FG"));
    assert.equal(header?.textContent, "FG%");
    assert.doesNotMatch(host.textContent ?? "", /Field Goals/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("fraction display follows the observed column scale when source metadata disagrees", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const columns = [column("player", "VARCHAR"), column("fg_pct", "DOUBLE", "fraction_0_1"), column("tm_tov_pct", "DOUBLE", "fraction_0_1")];
  const rows = [{ player: "Aiden Anderson", fg_pct: 0.543, tm_tov_pct: 10.5 }, { player: "Bryce Barnes", fg_pct: 0.512, tm_tov_pct: 7.6 }];
  const root = createRoot(host);
  try {
    await act(async () => root.render(<WarehouseSampleGrid columns={columns} rows={rows} shape={{ playerNameCol: "player", teamCols: new Set() }} fitted={false} width={700} version="fraction-scale" sorting={[]} onSortingChange={() => {}} sortable />));
    const text = host.textContent ?? "";
    assert.match(text, /54\.3/, "true zero-to-one fractions still render as percentages");
    assert.match(text, /10\.5/, "already-percent values are not multiplied again");
    assert.doesNotMatch(text, /1,050|760/, "misdeclared percent columns do not inflate by two orders of magnitude");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("secondary rate and volume columns join analytical groups without jumping ahead of core context", () => {
  assert.equal(analyticalColumnGroup("ast_pct"), "production");
  assert.equal(analyticalColumnGroupRank("ast_pct"), 4);
  assert.equal(analyticalColumnGroup("fgm"), "volume");
  assert.equal(analyticalColumnGroupRank("fgm"), 4);
  assert.equal(analyticalColumnGroup("pace"), "context");
  assert.equal(analyticalColumnGroupRank("pace"), 3);
  assert.equal(analyticalColumnGroup("net_rating_rank"), "rank");
  assert.equal(analyticalColumnGroupRank("net_rating_rank"), 4);
  assert.equal(analyticalColumnGroupRank("ts_pct"), 1);
});

test("priority column fitting reduces the set before compressing compact metric headers", () => {
  const detail = detailFixture();
  assert.equal(countFittingColumns(detail.columns, detail.rows, 900, 8), 9);
  assert.equal(countFittingColumns(detail.columns, detail.rows, 700, 4), 8);
  assert.equal(countFittingColumns(detail.columns, detail.rows, 0, 8), 8, "the first paint keeps the priority set until the grid measures itself");
});

test("fitted columns keep their content measure instead of stretching into surplus width", async () => {
  const detail = detailFixture();
  const widthsAt = async (width: number) => {
    const host = document.createElement("div");
    document.body.append(host);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const root = createRoot(host);
    await act(async () => root.render(<WarehouseSampleGrid columns={detail.columns} rows={detail.rows} shape={{ playerNameCol: "player", teamCols: new Set(["team"]) }} fitted width={width} version={`width-${width}`} sorting={[]} onSortingChange={() => {}} sortable />));
    const widths = [...host.querySelectorAll<HTMLTableColElement>("colgroup col")].map(col => col.style.width);
    await act(async () => root.unmount());
    host.remove();
    return widths;
  };
  assert.deepEqual(await widthsAt(800), await widthsAt(1100), "surplus viewport width stays at the trailing edge");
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

test("row filter narrows the grid and explains an empty result", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = await renderSampleSection(host);
  try {
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Filter rows"]');
    assert.ok(input);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(input, "bryce");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    assert.match(host.textContent ?? "", /Bryce Barnes/);
    assert.doesNotMatch(host.textContent ?? "", /Aiden Anderson/);
    assert.match(host.textContent ?? "", /1 of 3 rows/, "the provenance count follows the visible row filter");
    await act(async () => {
      setter?.call(input, "missing player");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    assert.match(host.textContent ?? "", /No rows match this filter/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("player rows open detail, support roving keyboard focus, and seed compare from a pin", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  window.localStorage.removeItem("dime_compare_v1");
  window.history.replaceState({}, "", "http://localhost/?tab=data");
  const root = await renderSampleSection(host);
  try {
    const rows = [...host.querySelectorAll<HTMLTableRowElement>("tbody tr")];
    assert.equal(rows[0]?.tabIndex, 0, "the first player row owns the grid tab stop");
    assert.equal(rows[1]?.tabIndex, -1, "other player rows stay out of the tab order");
    await act(async () => {
      rows[0].focus();
      rows[0].dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    await act(async () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())));
    assert.equal(document.activeElement, rows[1], "arrow keys move row focus without 482 tab stops");
    assert.ok(rows[1].querySelector('button[aria-label="Compare Bryce Barnes"]'), "compare is available from the focused row");
    assert.ok(rows[1].querySelector('button[aria-label="Pin Bryce Barnes"]'), "pin is available from the focused row");
    await act(async () => rows[1].dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    assert.equal(new URL(window.location.href).searchParams.get("tab"), "history");
    assert.equal(new URL(window.location.href).searchParams.get("player"), "Bryce Barnes");
    window.history.replaceState({}, "", "http://localhost/?tab=data");
    const pinCaleb = host.querySelector<HTMLElement>('button[aria-label="Pin Caleb Carter"]');
    const compareAiden = host.querySelector<HTMLElement>('button[aria-label="Compare Aiden Anderson"]');
    assert.ok(pinCaleb && compareAiden);
    await act(async () => pinCaleb.click());
    assert.ok(host.querySelector('button[aria-label="Unpin Caleb Carter"]'), "pin state is visible and reversible");
    await act(async () => compareAiden.click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
    const picks = JSON.parse(window.localStorage.getItem("dime_compare_v1") ?? "[]") as { id: number; name: string }[];
    assert.deepEqual(picks.map(pick => pick.id), [101, 103], "compare seeds the row and the pinned reference");
  } finally {
    window.localStorage.removeItem("dime_compare_v1");
    window.history.replaceState({}, "", "http://localhost/");
    await act(async () => root.unmount());
    host.remove();
  }
});

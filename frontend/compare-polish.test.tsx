import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { playerColumnClass } from "./components/dime/views/compare-slots";
import type { ComparePlayer } from "./components/dime/views/compare-types";
import { CompareZonesPanel } from "./components/dime/views/compare-zones-panel";
import { ComparePlayerStrip } from "./components/dime/views/compare-player-strip";
import { CompareArcPanel } from "./components/dime/views/compare-arc-panel";
import { ComparisonTable } from "./components/dime/views/ComparisonTable";
import { buildCompareReport } from "./components/dime/views/compare-report";
import { CompareImpactRows } from "./components/dime/views/compare-sections";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function player(over: Partial<ComparePlayer> = {}): ComparePlayer {
  return {
    player_id: 1,
    name: "Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo",
    season: "2025-26",
    season_line: { ok: true, row: { season: 2025, age: 34, team: "SAS", gp: 82, mpg: 34, ppg: 20, rpg: 10, apg: 4, spg: 1, bpg: 2, fg_pct: 0.5, fg3_pct: 0.35, ft_pct: 0.8, ts_pct: 0.58, usg_pct: 0.24, off_rating: 115, def_rating: 108, net_rating: 7 } },
    impact: { ok: false },
    zones: { ok: true, zones: [{ zone: "Restricted Area", label: "Restricted Area-C", x: 0, y: 2, att: 80, makes: 60, pct: 75.6, league_pct: 66.7, delta_pp: 8.9 }] },
    contract: { ok: false },
    arc: { ok: true, rows: [
      { season: 2024, age: 32, gp: 80, pts: 18.4, ts_pct: 0.57, usg_pct: 0.23 },
      { season: 2025, age: 33, gp: 81, pts: 19.4, ts_pct: 0.58, usg_pct: 0.24 },
    ] },
    ...over,
  };
}

test("compare grids always constrain the mobile column before widening", () => {
  for (const count of [2, 3, 4]) assert.match(playerColumnClass(count), /^grid-cols-1 /);
});

test("zone comparisons format percentages honestly and pin zone identity while scrolling", () => {
  const html = renderToStaticMarkup(<CompareZonesPanel players={[player(), player({ player_id: 2, name: "Jonas Valančiūnas" })]} />);
  assert.match(html, /75\.6%/);
  assert.match(html, /\+8\.9pp/);
  assert.match(html, /scope="row" class="sticky left-0/);
  assert.match(html, /bg-page/);
});

test("season choices dedupe repeated arc seasons", () => {
  const duplicateRows = [
    { season: 2012, age: 20, gp: 70, pts: 8.1, ts_pct: 0.5, usg_pct: 0.2 },
    { season: 2012, age: 20, gp: 70, pts: 8.1, ts_pct: 0.5, usg_pct: 0.2 },
  ];
  const html = renderToStaticMarkup(<ComparePlayerStrip players={[player({ arc: { ok: true, rows: duplicateRows } })]} picksFull onSetSeason={() => {}} onRemovePick={() => {}} onAddPick={() => {}} />);
  assert.equal((html.match(/<option value="2011-12">/g) ?? []).length, 1);
});

test("same-named players do not collide in age-curve React keys", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const errors: unknown[][] = [];
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = (...args: unknown[]) => { errors.push(args); };
  console.warn = () => {};
  const root = createRoot(host);
  try {
    await act(async () => root.render(<CompareArcPanel players={[player(), player()]} />));
    assert.equal(errors.filter(args => String(args[0]).includes("same key")).length, 0);
  } finally {
    await act(async () => root.unmount());
    console.error = originalError;
    console.warn = originalWarn;
    host.remove();
  }
});

test("comparison table long content is constrained to wrap inside readable columns", () => {
  const html = renderToStaticMarkup(<ComparisonTable
    caption="stress comparison"
    rows={[{ key: "summary", label: "Construction with an extremely long metric label", unit: "description", format: "text" }]}
    entities={[{ id: "a", kind: "player", label: "Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo", cells: { summary: { value: "Averylongunbrokenconstructionlabelwithseveralassetsandmathematicaltextthatshouldnotforceanenormouscolumn" } } }]}
  />);
  assert.match(html, /max-w-40 break-words/);
  assert.match(html, /inline-block max-w-40 break-words/);
  assert.match(html, /sm:max-w-64/);
});

test("compare reports never turn missing arc values into zero or null stats", () => {
  const report = buildCompareReport([player({ arc: { ok: true, rows: [{ season: 2025, age: 33, gp: 81, pts: null, ts_pct: null, usg_pct: null }] } })]);
  const line = report.blocks.find(block => block.heading?.includes("age curve"))?.lines?.[0] ?? "";
  assert.match(line, /points unavailable/);
  assert.match(line, /true shooting unavailable/);
  assert.doesNotMatch(line, /null|0\.0% TS/);
});

test("compare impact renders rapm as its own metric and keeps coverage honest", () => {
  const html = renderToStaticMarkup(<CompareImpactRows players={[
    player({ player_id: 1, impact: { ok: true, metric: "rapm", rapm: 4.2, possessions: 3000, rank: 1, of: 2 } }),
    player({ player_id: 2, impact: { ok: false, error: "no impact row for 2026-27", coverage: { status: "no_data", note: "no impact data for 2026-27 — rapm covers through 2025-26", latest_season: "2025-26" } } }),
  ]} />);
  assert.match(html, /RAPM 4\.2 · #1 of 2/);
  assert.doesNotMatch(html, /RAPTOR 4\.2|WAR undefined/);
  assert.match(html, /rapm covers through 2025-26/);
});

import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { SharedNotebookView } from "./components/dime/views/SharedNotebookView";
import { SharedReportView } from "./components/dime/views/SharedScenarioView";
import { ComparePlayerStrip } from "./components/dime/views/compare-player-strip";
import type { ComparePlayer } from "./components/dime/views/compare-types";
import { MetricCompareRows, METRICS, metricComparison } from "./components/dime/views/compare-metrics";
import { PayrollScaleBar } from "./components/dime/views/scenario-payroll";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

async function renderClient(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return {
    html: host.innerHTML,
    async cleanup() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const notebookObject = {
  kind: "notebook",
  title: "Shared evidence notebook",
  payload: {
    cells: [{
      id: "cell-1",
      kind: "sql" as const,
      source: "select player, pts from fixture",
      result: {
        columns: ["player", "pts"],
        rows: [["Fixture Player", 24.5], ["Missing Example", null]],
      },
    }],
  },
  schema_version: 1,
  updated_at: "2026-01-02T12:00:00.000Z",
  archived: false,
};

const reportObject = {
  kind: "report",
  title: "Shared table report",
  payload: {
    sections: [{
      kind: "pin" as const,
      object_id: "pin-1",
      status: "ok" as const,
      captured: {
        object_id: "pin-1",
        kind: "table",
        title: "Captured evidence",
        captured_at: "2026-01-02T12:00:00.000Z",
        payload: {
          columns: ["player", "points"],
          rows: [["Fixture Player", 24.5], ["Missing Example", null]],
        },
      },
    }],
  },
  schema_version: 1,
  updated_at: "2026-01-02T12:00:00.000Z",
  archived: false,
};

function player(): ComparePlayer {
  return {
    player_id: 1,
    name: "Fixture Player",
    season: "2025-26",
    season_line: { ok: true, row: { season: 2025, age: 27, team: "BOS", gp: 72, mpg: 34, ppg: 20, rpg: 6, apg: 5, spg: 1, bpg: 1, fg_pct: 0.5, fg3_pct: 0.4, ft_pct: 0.8, ts_pct: 0.6, usg_pct: 0.25, off_rating: 118, def_rating: 110, net_rating: 8 } },
    impact: { ok: false },
    zones: { ok: false },
    contract: { ok: false },
    arc: { ok: true, rows: [{ season: 2025, age: 27, gp: 72, pts: 20, ts_pct: 0.6, usg_pct: 0.25 }] },
  };
}

test("shared notebook evidence uses sentence-case headers, numeric alignment, and a missing dash", () => {
  const html = renderToStaticMarkup(<SharedNotebookView object={notebookObject} token="token" />);
  const root = document.createElement("div");
  root.innerHTML = html;
  const table = root.querySelector('[role="region"][tabindex="0"] table')!;
  const headers = table.querySelectorAll("th[scope=col]");
  assert.deepEqual(Array.from(headers, item => item.textContent), ["player", "pts"]);
  assert.match(headers[1].className, /text-right/);
  assert.equal(table.querySelector("td.is-numeric")!.textContent, "24.5");
  assert.equal(table.querySelector('[aria-label="Not available"]')!.textContent, "-");
  assert.doesNotMatch(table.innerHTML, /uppercase|NULL/);
});

test("shared report tables align numeric headers with their cells", () => {
  const html = renderToStaticMarkup(<SharedReportView object={reportObject} token="token" />);
  assert.match(html, /text-right[^>]*>points<\/th>/);
  assert.match(html, /text-left[^>]*>player<\/th>/);
  assert.match(html, /text-right tabular-nums[^>]*>24\.5<\/td>/);
  assert.match(html, /overflow-x-auto rounded-control border border-line/);
  assert.doesNotMatch(html, /rounded-md border border-line px-2 py-px/);
});

test("compare places season, removal and player search in the same responsive strip", async () => {
  const rendered = await renderClient(<ComparePlayerStrip players={[player()]} picksFull={false} onSetSeason={() => {}} onRemovePick={() => {}} onAddPick={() => {}} />);
  try {
    const strip = document.querySelector("[data-compare-strip]")!;
    assert.ok(strip.querySelector('[aria-label="Fixture Player season"]'));
    assert.ok(strip.querySelector('[aria-label="Remove Fixture Player"]'));
    assert.ok(strip.querySelector('#compare-player-search'));
    assert.doesNotMatch(rendered.html, /rounded-2xl border border-line bg-surface/);
  } finally {
    await rendered.cleanup();
  }
});

test("compare metric groups are not transformed into all-caps eyebrows", () => {
  const metric = METRICS.find(entry => entry.key === "ppg")!;
  const html = renderToStaticMarkup(<MetricCompareRows
    metricDefs={[metric]}
    playerNames={["Fixture Player", "Second Fixture"]}
    entriesFor={() => [{ value: 20, formatted: "20.0" }, { value: 18, formatted: "18.0" }]}
    valuesFor={() => [20, 18]}
    showGroups
  />);
  assert.equal(metricComparison([20, 18])?.leaderIndex, 0);
  assert.doesNotMatch(html, /uppercase/);
});

test("payroll scale marks stay square and use outlines rather than bespoke shadows", () => {
  const html = renderToStaticMarkup(<PayrollScaleBar payroll={198_000_000} lines={{ cap: 165_000_000, tax: 200_000_000, apron1: 209_000_000, apron2: 221_000_000 }} team="BOS" />);
  assert.doesNotMatch(html, /rounded-full|box-shadow/i);
  assert.match(html, /outline-surface/);
});

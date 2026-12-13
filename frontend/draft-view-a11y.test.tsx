import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

const draftPayload = {
  ok: true,
  team: "NYK",
  season: "2026-27",
  blocks: {
    board: {
      ok: true,
      season: "2026",
      board: "big_board",
      order_semantics: "rank",
      rows: [
        { pick: 1, board_order: 1, name: "Alpha Prospect", position: "G", school: "Duke", age: 19, gp: 10, pts: 12.4, reb: 4.1, ast: 3.2, ts_pct: 0.6, usg: 24.5, stats_available: true },
      ],
      available_seasons: ["2026"],
      coverage: { rows: 1, stats_matched: 1, stats_missing: 0 },
      provenance: { table: "silver_draft_board", as_of: "2026-11-30" },
    },
    free_agents: {
      ok: true,
      rows: [{ name: "Fixture Wing", team: "NYK", fa_type: "unrestricted", prior_salary: 12_000_000, cap_hold: 18_000_000 }],
      provenance: { table: "silver_contracts", as_of: "2026-11-30" },
    },
    cap_room: {
      ok: true,
      cap_season: "2028-29",
      rows: [{ team: "NYK", cap_season: "2028-29", committed: 150_000_000, option_salary: 8_000_000, fa_holds: 18_000_000, roster_charges: 2_000_000, projected_room: 12_000_000 }],
      provenance: { table: "silver_salaries", as_of: "2026-11-30" },
    },
    fit: {
      ok: true,
      team: "NYK",
      cap_season: "2028-29",
      gaps: [],
      cap: { cap_season: "2028-29", committed: 150_000_000, option_salary: 8_000_000, fa_holds: 18_000_000, projected_room: 12_000_000 },
      targets: [{ name: "Fixture Wing", team: "NYK", fa_type: "unrestricted", prior_salary: 12_000_000, cap_hold: 18_000_000, ppg: 14.2, rpg: 5.1, apg: 2.8, spg: 0.8, bpg: 0.4, fg3_pct: 0.38, gp: 70 }],
      errors: [],
      provenance: { table: "silver_player_seasons", as_of: "2026-11-30" },
    },
  },
};

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

test("draft workspace horizontal tables expose named keyboard-focusable scroll regions", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=draft" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/draft?")) return Response.json(draftPayload);
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: DraftView } = await import("./components/dime/views/DraftView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<DraftView onAsk={() => {}} />));
    await flush();
    for (const label of ["2026 prospect board", "New York Knicks fit targets", "2027 free agents", "2028-29 cap room"]) {
      const region = host.querySelector(`[role="region"][aria-label="${label}"]`);
      assert.ok(region, `${label} exposes a named scroll region`);
      assert.equal(region.getAttribute("tabindex"), "0", `${label} is keyboard focusable`);
    }
    const fitRegion = host.querySelector('[role="region"][aria-label="New York Knicks fit targets"]')!;
    const firstFitCells = fitRegion.querySelectorAll("tbody tr:first-child td");
    assert.ok(firstFitCells[0].className.includes("border-b"), "fit rows carry hairline rules");
    assert.equal(firstFitCells[0].getAttribute("title"), "Fixture Wing");
    assert.doesNotMatch(firstFitCells[0].textContent ?? "", /70 GP/, "games played owns a column instead of riding as player metadata");
    assert.doesNotMatch(firstFitCells[1].textContent ?? "", /70 GP/, "the context columns stay single compact values");
    const fitHeaders = [...fitRegion.querySelectorAll("thead th")].map(column => column.textContent);
    assert.ok(fitHeaders.includes("GP"), "games played is a first-class numeric column");
    const gpIndex = fitHeaders.indexOf("GP");
    assert.equal(firstFitCells[gpIndex].textContent, "70", "the games-played column carries the compact value");
    assert.equal(firstFitCells.length, 8, "the fit row keeps player, context statistics, keyed production, games played, contract type, prior salary and cap consequence columns");
    assert.equal(host.querySelector("header")?.querySelector('button[aria-label*="to a board"]'), null, "the workspace header does not pin the board artifact");
    const boardHeading = [...host.querySelectorAll("h2")].find(element => element.textContent?.includes("Big board"));
    assert.ok(boardHeading?.closest("section")?.querySelector('button[aria-label*="to a board"]'), "the board pin lives on the board section");
    const ask = [...host.querySelectorAll("button")].find(element => element.textContent?.trim() === "Scouting brief");
    assert.ok(ask, "the scouting brief action is available");
    assert.equal(ask?.textContent, "Scouting brief");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

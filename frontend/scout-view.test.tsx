import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

test("scout rotation renders per-game points rather than season totals", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=scout" });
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
    if (url.includes("/scout-dossier")) {
      return Response.json({
        ok: true,
        season: "2025-26",
        edge: "Boston holds the narrow net-rating edge.",
        pack: {
          team: { abbrev: "BOS", record: "46-24", net_rating: 5.8, net_rank: 3, off_rating: 119.4, def_rating: 113.6, top_lineups: [{ PLUS_MINUS: 8.4, SAMPLE_TIER: "high" }] },
          opponent: { abbrev: "NYK", record: "43-27", net_rating: 3.9, net_rank: 7, off_rating: 117.8, def_rating: 113.9, injury_count: 2, top_lineups: [{ PLUS_MINUS: 5.6, SAMPLE_TIER: "medium" }] },
        },
        provenance: { warehouse_id: "warehouse-test", sources: [] },
        sections: {
          recent_form: { source: "silver_team_games", rows: { last10_record: "7-3", games: [] } },
          head_to_head: { source: "silver_team_games", rows: { record: "1-0", games: [{ date: "Feb 24, 2026", matchup: "NYK at BOS", wl: "L", pts: 104, opp_pts: 112 }] } },
          four_factors: { source: "silver_team_games", rows: { offense: { efg_pct: 0.55 }, defense: { efg_pct: 0.52 } } },
          injuries: { source: "silver_injury_entries", rows: [{ player: "Mitchell Robinson", status: "Out" }, { player: "Pacome Dadiet", status: "Questionable" }] },
          rotation: {
            source: "rotation_check",
            ok: true,
            rows: {
              tiers: {
                core: [{ PLAYER: "Jaylen Brown", PLAYER_ID: 1627759, GP: 71, MPG: 34.4, PPG: 28.7, PTS: 2037.7 }],
                bench: [],
                fringe: [],
              },
            },
          },
        },
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: ScoutView } = await import("./components/dime/views/ScoutView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScoutView />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const row = Array.from(host.querySelectorAll("tr")).find((candidate) => candidate.textContent?.includes("Jaylen Brown"));
    assert.ok(row, "Jaylen Brown rotation row renders");
    const cells = Array.from(row.querySelectorAll("td")).map((cell) => cell.textContent ?? "");
    assert.equal(cells[0], "34.4");
    assert.match(cells[1], /28\.7$/);
    assert.equal(cells[2], "-");
    assert.ok(row.querySelector('[role="meter"][aria-label="Jaylen Brown points per game"]'), "the PPG bar exposes its meter scale");
    assert.match(host.textContent!, /MPG/);
    assert.match(host.textContent!, /PPG/);
    assert.doesNotMatch(host.textContent!, /2037\.7/);
    assert.match(host.textContent!, /Net edgeBOS \+1\.9/);
    assert.match(host.textContent!, /Rotation shape/);
    assert.match(host.textContent!, /Recent form/);
    assert.doesNotMatch(host.textContent!, /NYK rotation shape/i);
    assert.doesNotMatch(host.textContent!, /NYK four factors/i);
    assert.doesNotMatch(host.textContent!, /NYK shot profile/i);
    assert.ok(host.querySelector("tfoot td[colspan='5']"), "the edge footer uses the remaining comparison width for its context");
    assert.match(host.textContent!, /Last 10NYK 7-3/);
    assert.match(host.textContent!, /Last meetingFeb 24 · NYK 104–112 BOS/);
    assert.match(host.textContent!, /Injury report1 out · 1 questionable/);
    const factorHeaders = Array.from(host.querySelectorAll("th")).filter((cell) => cell.textContent === "Offense" || cell.textContent === "Defense");
    assert.equal(factorHeaders.length, 2, "four-factor headers use plain offensive and defensive labels");
    assert.equal(factorHeaders.every((cell) => cell.querySelector("span") === null), true, "four-factor headers do not carry decorative team dots");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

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
          recent_form: { source: "silver_team_games", as_of: "2026-09-07", rows: { last10_record: "7-3", games: [] } },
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
  const asked: string[] = [];
  try {
    await act(async () => root.render(<ScoutView onAsk={(text) => asked.push(text)} />));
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
    assert.equal(row.querySelector("img"), null, "dense rotation rows do not spend recognition space on tiny headshots");
    assert.match(host.textContent!, /MPG/);
    assert.match(host.textContent!, /PPG/);
    assert.doesNotMatch(host.textContent!, /2037\.7/);
    assert.match(host.textContent!, /Net edgeBOS \+1\.9/);
    assert.doesNotMatch(host.textContent!, /Boston holds the narrow net-rating edge/, "the quantitative edge table carries the story without a narrated headline sentence");
    assert.match(host.textContent!, /Rotation shape/);
    assert.match(host.textContent!, /Recent form/);
    assert.doesNotMatch(host.textContent!, /NYK rotation shape/i);
    assert.doesNotMatch(host.textContent!, /NYK four factors/i);
    assert.doesNotMatch(host.textContent!, /NYK shot profile/i);
    assert.ok(host.querySelector("tfoot td[colspan='5']"), "the edge footer uses the remaining comparison width for its context");
    assert.match(host.textContent!, /Last 10: 7-3/, "recent form owns the last-ten record");
    assert.doesNotMatch(host.textContent!, /Last meeting/, "the hero carries no duplicate fact rail");
    assert.doesNotMatch(host.textContent!, /1 out · 1 questionable/, "injury status counts are not concatenated into hero copy");
    assert.match(host.textContent!, /as of Sep 7/, "provenance renders as a quiet as-of date");
    assert.doesNotMatch(host.textContent!, /updated Sep 7/, "provenance no longer leads with updated");
    assert.doesNotMatch(host.textContent!, /Team games/, "source names stay out of section headers");
    assert.match(host.textContent!, /Offense/, "four-factor legend labels the offense series");
    assert.match(host.textContent!, /Defense/, "four-factor legend labels the defense series");
    const dumbbell = host.querySelector('[role="img"][aria-label*="eFG%"]');
    assert.ok(dumbbell, "four factors render as comparative dumbbells");
    const dumbbellLabel = dumbbell?.getAttribute("aria-label") ?? "";
    assert.match(dumbbellLabel, /offense 55\.0%, defense 52\.0%/, "dumbbell exposes both values to assistive tech");
    assert.match(dumbbellLabel, /scale 45\.0% to 60\.0%/, "the dumbbell scale declares its endpoints");
    assert.match(dumbbellLabel, /better direction: offense higher, defense lower/, "the dumbbell scale declares each better direction");
    assert.equal(dumbbell?.textContent, "45.0%60.0%", "scale endpoints render beside the track");
    assert.match(dumbbell?.parentElement?.textContent ?? "", /→55\.0%/, "the offense value carries its better-direction arrow");
    assert.match(dumbbell?.parentElement?.textContent ?? "", /←52\.0%/, "the defense value carries its better-direction arrow");
    assert.match(host.textContent!, /Arrows point in the better direction/, "the compact legend explains the direction arrows");
    const action = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Create game plan");
    assert.ok(action, "the game-plan action uses terse task language");
    assert.match(action?.closest("div")?.textContent ?? "", /Scouting NYK: rotation, lineups and tendencies/, "the game-plan action sits beside the scouting context line");
    await act(async () => action?.click());
    assert.equal(asked[0], "Create a game plan for BOS against NYK. Cover where NYK is dangerous, where they are vulnerable, and what BOS should attack.");
    assert.doesNotMatch(host.textContent!, /Ask Dime for a game plan/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("scout hero renders honest plus-minus units, percentage factors, and demotes stale injuries", async () => {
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
  const fresh = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const stale = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/scout-dossier")) {
      return Response.json({
        ok: true,
        season: "2025-26",
        edge: "Boston holds the narrow net-rating edge.",
        pack: {
          team: { abbrev: "BOS", record: "46-24", net_rating: 5.8, net_rank: 3, top_lineups: [{ PLUS_MINUS: 80.0, MIN: 312, SAMPLE_TIER: "high" }] },
          opponent: { abbrev: "NYK", record: "43-27", net_rating: 3.9, net_rank: 7, injury_count: 3, top_lineups: [{ PLUS_MINUS: 20.0, MIN: 284, SAMPLE_TIER: "medium" }] },
        },
        provenance: { warehouse_id: "warehouse-test", sources: [] },
        sections: {
          four_factors: { source: "silver_team_games", rows: { offense: { efg_pct: 0.55, ftr: 0.358 }, defense: { efg_pct: 0.52, ftr: 0.201 } } },
          injuries: {
            source: "silver_injury_entries",
            rows: [
              { player: "Mitchell Robinson", status: "Out", date: fresh },
              { player: "Stale Guard", status: "Day-to-day", date: stale },
              { player: "Stale Wing", status: "Day-to-day", date: stale },
            ],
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
    assert.match(host.textContent!, /\+12\.3/, "top unit plus-minus is normalized to a per-48 rate before comparison");
    assert.match(host.textContent!, /in 312 min/, "the minutes base stays visible beside the normalized rate");
    assert.doesNotMatch(host.textContent!, /\+80\.0/, "raw season plus-minus no longer renders as a head-to-head verdict");
    assert.match(host.textContent!, /per 48/, "the column header declares the normalized units");
    assert.match(host.textContent!, /35\.8%/, "free-throw rate renders as a percentage");
    assert.doesNotMatch(host.textContent!, /0\.358/, "free-throw rate no longer renders as a bare decimal");
    const ftrScale = host.querySelector('[role="img"][aria-label*="FTr"]')?.getAttribute("aria-label") ?? "";
    assert.match(ftrScale, /scale 15\.0% to 35\.8%/, "the visible scale expands instead of clipping an outlying value");
    const injurySection = host.textContent!;
    assert.ok(injurySection.includes("Mitchell Robinson"), "current injury stays listed");
    assert.ok(injurySection.includes("2 earlier short-term entries"), "stale short-term entries are demoted into a collapsed group");
    assert.doesNotMatch(injurySection, /1 out · 2 earlier/, "no concatenated injury count copy anywhere on the surface");
    assert.doesNotMatch(injurySection, /0 current/, "injury copy never leads with a zero count");
    const details = host.querySelector("details");
    assert.ok(details && !details.open, "stale entries render collapsed");
    assert.ok(details?.textContent?.includes("Stale Guard"), "demoted entries remain inspectable");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

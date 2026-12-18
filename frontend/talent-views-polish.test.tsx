import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

function installDom(url: string) {
  const dom = new JSDOM("<div id='root'></div>", { url });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    PointerEvent: dom.window.PointerEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  return dom;
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

function keyWarnings(calls: unknown[][]) {
  return calls.filter((args) => String(args[0]).includes("Encountered two children with the same key"));
}

test("awards chase rows tolerate repeated player rows without duplicate-key errors and reserve mobile leader avatar space", async () => {
  const dom = installDom("http://localhost/?tab=awards");
  const previousFetch = globalThis.fetch;
  const previousError = console.error;
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => { errors.push(args); };
  const candidate = (rank: number, player: string) => ({
    rank,
    player,
    team: "NYK",
    score: 2 - rank * 0.1,
    drivers: [{ stat: "ppg", value: 24.5, z: 1.2 }],
    case_for: "leads the pool in ppg at 24.5",
    case_against: "weakest edge is rpg (5.1 vs pool avg 6.2)",
  });
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/awards")) {
      return Response.json({
        ok: true,
        season: "2026-27",
        awards: [{ award: "MVP", ok: true, season: "2026-27", candidates: [candidate(1, "Alpha"), candidate(2, "Jonas Valančiūnas"), candidate(3, "Jonas Valančiūnas"), candidate(4, "Jonas Valančiūnas")] }],
      });
    }
    if (url.includes("/api/warehouse/tables/silver_bbref_awards")) return Response.json({ ok: true, rows: [] });
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: AwardsView } = await import("./components/dime/views/AwardsView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AwardsView />));
    await flush();
    assert.equal(keyWarnings(errors).length, 0);
    const chase = host.querySelector('[aria-label="Chase pack"]');
    assert.equal((chase?.textContent?.match(/Jonas Valančiūnas/g) ?? []).length, 3);
    const raceSelector = host.querySelector('[role="region"][aria-label="Award race selector"]');
    assert.ok(raceSelector?.parentElement?.querySelector(".bg-gradient-to-l"));
    const leader = host.querySelector<HTMLElement>('[aria-label="Alpha projection leader"]');
    assert.ok(leader?.className.includes("grid-cols-[1.75rem_3.5rem_minmax(0,1fr)_4.75rem]"));
  } finally {
    await act(async () => root.unmount());
    console.error = previousError;
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

test("draft evidence tables keep duplicate rows stable and mobile identity columns pinned inside faded scroll regions", async () => {
  const dom = installDom("http://localhost/?tab=draft");
  const previousFetch = globalThis.fetch;
  const previousError = console.error;
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => { errors.push(args); };
  const longName = "Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo";
  const target = {
    name: longName,
    team: "NYK",
    fa_type: "ufa",
    prior_salary: 12_000_000,
    cap_hold: 18_000_000,
    ppg: 14.2,
    rpg: 5.1,
    apg: 2.8,
    spg: 0.8,
    bpg: 0.4,
    fg3_pct: 0.38,
    gp: 70,
  };
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (!url.includes("/api/draft?")) throw new Error(`Unexpected fetch ${url}`);
    return Response.json({
      ok: true,
      team: "NYK",
      season: "2026-27",
      blocks: {
        board: { ok: true, season: "2026", board: "big_board", order_semantics: "rank", rows: [{ pick: 1, board_order: 1, name: "Alpha Prospect", position: "G", school: "Duke", age: 19, gp: 10, pts: 12.4, reb: 4.1, ast: 3.2, ts_pct: 0.6, usg: 24.5, stats_available: true }], available_seasons: ["2026"], coverage: { rows: 1, stats_matched: 1, stats_missing: 0 }, provenance: { table: "silver_draft_board", as_of: "2026-11-30" } },
        free_agents: { ok: true, rows: [target, { ...target }, { ...target, name: "Jonas Valančiūnas", team: "BOS" }], provenance: { table: "silver_contracts", as_of: "2026-11-30" } },
        cap_room: { ok: true, cap_season: "2028-29", rows: [{ team: "NYK", committed: 150_000_000, option_salary: 8_000_000, fa_holds: 18_000_000, roster_charges: 2_000_000, projected_room: 12_000_000 }, { team: "NYK", committed: 151_000_000, option_salary: 8_000_000, fa_holds: 18_000_000, roster_charges: 2_000_000, projected_room: 11_000_000 }], provenance: { table: "silver_salaries", as_of: "2026-11-30" } },
        fit: { ok: true, team: "NYK", cap_season: "2028-29", gaps: [], cap: { cap_season: "2028-29", committed: 150_000_000, option_salary: 8_000_000, fa_holds: 18_000_000, projected_room: 12_000_000 }, targets: [target, { ...target }], errors: [], provenance: { table: "silver_player_seasons", as_of: "2026-11-30" } },
      },
    });
  };
  const { default: DraftView } = await import("./components/dime/views/DraftView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<DraftView />));
    await flush();
    assert.equal(keyWarnings(errors).length, 0);
    const agentsRegion = host.querySelector('[role="region"][aria-label="2027 free agents"]');
    const agentsTable = agentsRegion?.querySelector("table");
    assert.ok(agentsTable?.className.includes("min-w-[38rem]"));
    const firstHead = agentsTable?.querySelector("thead th");
    assert.ok(firstHead?.className.includes("sticky"));
    assert.ok(firstHead?.className.includes("left-0"));
    const firstCell = agentsTable?.querySelector("tbody td");
    assert.ok(firstCell?.className.includes("sticky"));
    assert.ok(firstCell?.className.includes("bg-page"));
    assert.equal(firstCell?.getAttribute("title"), longName);
    assert.ok(firstCell?.querySelector("span")?.className.includes("truncate"));
    assert.ok(agentsRegion?.parentElement?.querySelector(".bg-gradient-to-l"));
    const fitRegion = host.querySelector('[role="region"][aria-label="New York Knicks fit targets"]');
    assert.ok(fitRegion?.parentElement?.querySelector(".bg-gradient-to-l"));
    const roomRegion = host.querySelector('[role="region"][aria-label="2028-29 cap room"]');
    assert.ok(roomRegion?.querySelector("table")?.className.includes("min-w-[35rem]"));
    assert.ok(roomRegion?.querySelector("tbody td")?.className.includes("sticky"));
    assert.ok(roomRegion?.parentElement?.querySelector(".bg-gradient-to-l"));
  } finally {
    await act(async () => root.unmount());
    console.error = previousError;
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});


test("scout recovery actions keep coarse-pointer touch targets", async () => {
  const dom = installDom("http://localhost/?tab=scout");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  const { default: ScoutView } = await import("./components/dime/views/ScoutView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScoutView />));
    await flush();
    for (const label of ["Try again", "Choose another matchup"]) {
      const button = Array.from(host.querySelectorAll("button")).find((candidate) => candidate.textContent === label);
      assert.ok(button?.className.includes("any-pointer-coarse:min-h-11"), `${label} keeps a 44px coarse-pointer target`);
    }
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { act } from "react";

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE_SEASON = {
  season: "2026-27", pay_before: 198_000_000, pay_after: 198_000_000, cap_room: -33_000_000,
  players: [{ player: "Fixture Wing", salary: 30_000_000, option: "team" }],
  roster_before: 14, roster_after: 14, roster_issues: ["fewer than 14 players"],
  hard_cap: "mle apron", hard_cap_violation: "over by $1,200,000", exception_usage: ["mle"],
  trade_exceptions: [{ amount: 4_000_000, kind: "standard", exactness: "exact", status: "open", note: "exp 2027-07-06" }],
  effects: [
    { move: 0, kind: "signing", detail: "sign $12M signing", delta: 12_000_000, exactness: "exact", exception: "mle", disclosure: "one-year projection" },
    { move: 1, kind: "waive_dead", detail: "dead money", delta: 6_000_000, exactness: "proxy", disclosure: "approximate allocation" },
  ],
  moves_in_season: 2, ordering_notes: ["signing ordered before waive"],
  lines: { cap: 164_961_000, tax: 200_428_000, apron1: 209_015_000, apron2: 221_686_000 },
  lines_projected: false,
  coverage_status: "lines_official",
  coverage_disclosure: "lines are official",
  exceptions: [{ exception: "mle", amount: 14_000_000, used: 12_000_000, remaining: 2_000_000, hard_caps: true, exceeds: null, unavailable: false }],
  cap_holds: 30_000_000,
  cap_holds_exactness: "exact",
  cap_hold_details: [{ player: "Fixture Wing", amount: 30_000_000, fa_type: "bird" }],
  dead_money: 6_000_000,
  dead_money_players: [{ player: "Dead Weight", salary: 6_000_000, basis: "stretched" }],
  component_availability: { committed: true, roster_payroll: true, pending_option: true, dead_money: true, cap_holds: true, incomplete_roster_charges: false },
};

const SEASON_KEYS = [
  "coverage_status", "coverage_disclosure", "cap_room", "roster_issues", "hard_cap",
  "hard_cap_violation", "exception_usage", "trade_exceptions", "ordering_notes",
  "lines", "exceptions", "cap_holds", "cap_holds_exactness", "cap_hold_details",
  "dead_money", "dead_money_players", "component_availability", "effects",
] as const;

function perturb(rand: () => number) {
  const season = JSON.parse(JSON.stringify(BASE_SEASON));
  for (const key of SEASON_KEYS) {
    const roll = rand();
    if (roll < 0.3) delete season[key];
    else if (roll < 0.55) season[key] = null;
  }
  season.players = season.players.map((p: Record<string, unknown>) => {
    const copy = { ...p };
    if (rand() < 0.5) delete copy.option;
    return copy;
  });
  if (Array.isArray(season.effects)) {
    season.effects = season.effects.map((e: Record<string, unknown>) => {
      const copy = { ...e };
      if (rand() < 0.5) delete copy.disclosure;
      if (rand() < 0.5) delete copy.exception;
      return copy;
    });
  }
  if (Array.isArray(season.dead_money_players)) {
    season.dead_money_players = season.dead_money_players.map((d: Record<string, unknown>) => {
      const copy = { ...d };
      if (rand() < 0.4) copy.salary = null;
      if (rand() < 0.4) copy.amount_unknown = true;
      if (rand() < 0.4) delete copy.basis;
      return copy;
    });
  }
  if (Array.isArray(season.cap_hold_details)) {
    season.cap_hold_details = season.cap_hold_details.map((h: Record<string, unknown>) => {
      const copy = { ...h };
      if (rand() < 0.4) copy.amount = null;
      return copy;
    });
  }
  return {
    ok: true,
    team: "BOS",
    base_season: "2026-27",
    seasons: [season],
    errors: [],
    warnings: [],
    disclosures: [],
  };
}

test("planner renders without crashing under any combination of absent or null optional keys", async () => {
  const { default: PlannerView } = await import("./components/dime/views/PlannerView");
  const originalFetch = globalThis.fetch;
  let projection: unknown = null;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/cap/projection")) return Response.json(projection);
    return Response.json(null, { status: 404 });
  };
  try {
    for (let seed = 1; seed <= 25; seed++) {
      const rand = mulberry32(seed);
      projection = perturb(rand);
      const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
      Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        HTMLElement: dom.window.HTMLElement,
        Element: dom.window.Element,
        Node: dom.window.Node,
        IS_REACT_ACT_ENVIRONMENT: true,
      });
      const host = dom.window.document.getElementById("root")!;
      const root = createRoot(host);
      let renderError: unknown = null;
      try {
        await act(async () => root.render(<PlannerView />));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 30));
        });
      }
      catch (err) {
        renderError = err;
      }
      assert.equal(renderError, null, `seed ${seed} crashed the planner render: ${String(renderError)}`);
      assert.match(host.textContent ?? "", /Cap planner/, `seed ${seed} produced an empty planner`);
      root.unmount();
    }
  }
  finally {
    globalThis.fetch = originalFetch;
  }
});

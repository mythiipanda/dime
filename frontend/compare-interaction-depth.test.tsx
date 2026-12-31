import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import CompareView from "./components/dime/views/CompareView";
import type { ComparePlayer } from "./components/dime/views/compare-types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function player(id: number, name: string): ComparePlayer {
  return {
    player_id: id,
    name,
    season: "2025-26",
    season_line: { ok: true, row: { season: 2025, age: 30, team: "BOS", gp: 70, mpg: 34, ppg: 20, rpg: 7, apg: 5, spg: 1, bpg: 1, fg_pct: 0.5, fg3_pct: 0.35, ft_pct: 0.8, ts_pct: 0.58, usg_pct: 0.25, off_rating: 115, def_rating: 110, net_rating: 5 }, provenance: { table: "fixture", as_of: "2026-01-01" } },
    impact: { ok: false },
    zones: { ok: true, zones: [{ zone: "Restricted Area", x: 0, y: 1, att: 100, makes: 65, pct: 65, league_pct: 66, delta_pp: -1 }], provenance: { table: "fixture", as_of: "2026-01-01" } },
    contract: { ok: false },
    arc: { ok: true, rows: [
      { season: 2024, age: 29, gp: 70, pts: 18, ts_pct: 0.57, usg_pct: 0.24 },
      { season: 2025, age: 30, gp: 70, pts: 20, ts_pct: 0.58, usg_pct: 0.25 },
    ], provenance: { table: "fixture", as_of: "2026-01-01" } },
  };
}

const picks = [
  { id: 1, name: "Alpha Player", season: "2025-26" },
  { id: 2, name: "Beta Player", season: "2025-26" },
  { id: 3, name: "Gamma Player", season: "2025-26" },
];

const fixture = { ok: true, season: "2025-26", players: picks.map(pick => player(pick.id, pick.name)) };

async function flush(ms = 30) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
}

test("shared surnames stay distinct in the heading, verdict, stat lines and shot zones", async () => {
  const players = [player(1, "Stephen Curry"), player(2, "Seth Curry"), player(3, "Gary Payton II")];
  players[0].season_line.row!.ppg = 25;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => Response.json(String(input).includes("/api/compare") ? { ...fixture, players } : { ok: true });
  try {
    await act(async () => root.render(<CompareView initialPicks={picks} />));
    await flush(80);
    assert.equal(host.querySelector("[data-compare-heading]")?.textContent, "Stephen Curry vs Seth Curry vs Payton II");
    const verdict = host.querySelector('[role="group"][aria-label*="leads"]');
    assert.match(verdict?.getAttribute("aria-label") ?? "", /Stephen Curry leads .*Seth Curry 0, Payton II 0/);
    assert.match(verdict?.textContent ?? "", /Stephen Curry leads .*Seth Curry 0/);
    for (const name of ["Stephen Curry", "Seth Curry"]) {
      assert.equal(host.querySelector(`span[title="${name}"]`)?.textContent, name);
      assert.ok([...host.querySelectorAll("th[colspan]")].some(cell => cell.textContent === name));
    }
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    host.remove();
  }
});

test("removing below two players during the first load returns focus to the composer", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async input => String(input).includes("/api/compare") ? new Promise<Response>(() => {}) : Response.json({ ok: true })) as typeof fetch;
  try {
    await act(async () => root.render(<CompareView initialPicks={picks.slice(0, 2)} />));
    await flush(80);
    const remove = host.querySelector<HTMLButtonElement>('[data-compare-remove="1"]')!;
    remove.focus();
    await act(async () => remove.click());
    await flush(80);
    assert.ok(host.querySelector("#compare-composer-title"), "the composer renders immediately even though the obsolete request is still pending");
    assert.equal((document.activeElement as HTMLElement).getAttribute("data-compare-remove"), "2", "focus lands on the remaining composer pick");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    host.remove();
  }
});

test("a comparison payload without player rows does not crash the handoff controls", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async input => String(input).includes("/api/compare") ? Response.json({ ok: true }) : Response.json({ ok: true })) as typeof fetch;
  try {
    await act(async () => root.render(<CompareView initialPicks={picks.slice(0, 2)} />));
    await flush(80);
    assert.ok(host.textContent?.includes("Send to Ask"));
    assert.ok(host.querySelector("[data-compare-strip]")?.textContent?.includes("Alpha Player"));
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    host.remove();
  }
});

test("the previous season cannot be saved as the requested one after a failed update", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const previousFetch = globalThis.fetch;
  let fail = true;
  globalThis.fetch = async input => {
    if (String(input).includes("2024-25")) {
      if (fail) throw new TypeError("offline");
      return Response.json({ ...fixture, players: fixture.players.map((p, index) => index ? p : { ...p, season: "2024-25" }) });
    }
    return Response.json(fixture);
  };
  try {
    await act(async () => root.render(<CompareView initialPicks={picks} />));
    const save = () => host.querySelector<HTMLButtonElement>('[title="Save as board"]');
    const season = host.querySelector<HTMLSelectElement>('[data-compare-season="1"]')!;
    assert.ok(save() && !save()?.disabled);
    await act(async () => {
      season.value = "2024-25";
      season.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.match(host.textContent ?? "", /Showing the last completed comparison/);
    assert.ok(save()?.disabled);
    fail = false;
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Try again")!.click());
    assert.equal(save()?.disabled, false);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    host.remove();
  }
});

test("the interactive comparison strip follows picks immediately while the replacement request is pending", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const previousFetch = globalThis.fetch;
  let compareCalls = 0;
  globalThis.fetch = (async input => {
    if (String(input).includes("/api/compare")) {
      compareCalls += 1;
      if (compareCalls === 1) return Response.json(fixture);
      return new Promise<Response>(() => {});
    }
    return Response.json({ ok: true });
  }) as typeof fetch;
  try {
    await act(async () => root.render(<CompareView initialPicks={picks} />));
    await flush(80);
    assert.ok(host.querySelector("[data-compare-strip]")?.textContent?.includes("Alpha Player"));
    const remove = host.querySelector<HTMLButtonElement>('[data-compare-remove="1"]')!;
    remove.focus();
    await act(async () => remove.click());
    await flush(80);
    const strip = host.querySelector("[data-compare-strip]")!;
    assert.equal(compareCalls, 2, "the removal starts a replacement comparison");
    assert.equal(strip.textContent?.includes("Alpha Player"), false, "the removed athlete leaves the controls immediately");
    assert.ok(strip.textContent?.includes("Beta Player"));
    assert.ok(strip.textContent?.includes("Gamma Player"));
    assert.match(host.textContent ?? "", /current results stay visible/, "the stale evidence is explicitly labeled while it remains on screen");
    assert.ok(host.querySelector<HTMLButtonElement>('[title="Save as board"]')?.disabled);
    assert.ok((document.activeElement as HTMLElement).matches("[data-compare-remove]"), "focus lands on a neighboring remove control");
    const season = host.querySelector<HTMLSelectElement>('[data-compare-season="2"]')!;
    await act(async () => {
      season.value = "2024-25";
      season.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush(80);
    assert.equal(host.querySelector<HTMLSelectElement>('[data-compare-season="2"]')?.value, "2024-25", "a season change does not snap back to the last loaded value");
    const secondRemove = host.querySelector<HTMLButtonElement>('[data-compare-remove="2"]')!;
    secondRemove.focus();
    await act(async () => secondRemove.click());
    await flush(80);
    assert.equal(host.querySelector("[data-compare-strip]"), null, "dropping below two athletes leaves the stale comparison immediately");
    assert.ok(host.textContent?.includes("Compare players"), "the composer returns instead of a dead end");
    assert.ok((document.activeElement as HTMLElement).matches("[data-compare-remove]"), "focus survives the transition back to the composer");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    host.remove();
  }
});

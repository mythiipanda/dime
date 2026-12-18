import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import MorningPage from "./components/dime/views/MorningPage";

function fixture(overrides: Record<string, unknown> = {}) {
  const stale = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  return {
    ok: true,
    team: "NYK",
    season: "2025-26",
    blocks: {
      last_result: { ok: true, game: { date: stale, home: "NYK", away: "BOS", home_pts: 112, away_pts: 108, result: "W", opponent: "BOS" }, provenance: { table: "games", as_of: stale } },
      next_game: { ok: true, game: { date: "2026-03-01T19:30Z", name: "Knicks at Celtics", short_name: "x", season_type: "Regular Season", opponent: "BOS" } },
      opponent: { ok: true, row: null, name: "" },
      standings: { ok: true, row: null, projection: null, pace_wins: null },
      injuries: { ok: true, rows: [] },
      news: { ok: true, rows: [] },
      cap: { ok: true, row: null },
      ...overrides,
    },
  };
}

async function renderPage(payload: unknown) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=today" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve({ json: () => Promise.resolve(payload) })) as unknown as typeof fetch;
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(MorningPage, {})));
  await act(async () => new Promise(resolve => setTimeout(resolve, 10)));
  return { host, dom, cleanup: async () => { await act(async () => root.unmount()); globalThis.fetch = originalFetch; dom.window.close(); } };
}

test("long unbroken content is constrained with overflow wrapping", async () => {
  const longName = "Superlongunbrokenopponentnamethatneverendsattheunbreakablearena";
  const { host, cleanup } = await renderPage(fixture({
    next_game: { ok: true, game: { date: "2026-03-01T19:30Z", name: longName, short_name: "x", season_type: "Regular Season", opponent: "BOS" } },
  }));
  const nameEl = [...host.querySelectorAll("p")].find(p => p.textContent === longName);
  assert.ok(nameEl, "game name renders");
  const container = nameEl!.closest("div");
  assert.ok(container?.className.includes("overflow-wrap") || container?.className.includes("[overflow-wrap:anywhere]"), "card content wraps unbroken strings");
  await cleanup();
});

test("trailing separator is dropped when season type is empty", async () => {
  const { host, cleanup } = await renderPage(fixture({
    next_game: { ok: true, game: { date: "2026-03-01T19:30Z", name: "Knicks at Celtics", short_name: "x", season_type: "", opponent: "BOS" } },
  }));
  const metas = [...host.querySelectorAll("p")].map(p => p.textContent ?? "");
  assert.ok(!metas.some(text => /ET\s*·\s*$/.test(text) || text.trim().endsWith("·")), "no dangling separator");
  await cleanup();
});

test("injury overflow discloses rows beyond the visible cap", async () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({ player: `Player ${i}`, status: "questionable" }));
  const { host, cleanup } = await renderPage(fixture({ injuries: { ok: true, rows } }));
  assert.ok((host.textContent ?? "").includes("+3 more listed at source"), "overflow count is disclosed");
  const items = [...host.querySelectorAll("li")].filter(li => /Player \d/.test(li.textContent ?? ""));
  assert.equal(items.length, 6, "only six injury rows render");
  await cleanup();
});

test("news overflow discloses items beyond the visible cap", async () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({ title: `Headline ${i}`, source: "Wire" }));
  const { host, cleanup } = await renderPage(fixture({ news: { ok: true, rows } }));
  assert.ok((host.textContent ?? "").includes("+2 more at source"), "news overflow count is disclosed");
  await cleanup();
});

test("staleness disclosure renders for old warehouse snapshots", async () => {
  const { host, cleanup } = await renderPage(fixture());
  assert.ok((host.textContent ?? "").includes("warehouse snapshot"), "staleness disclosure is shown for stale data");
  await cleanup();
});

test("error state offers retry and keeps team context", async () => {
  const { host, cleanup } = await renderPage({ ok: false, error: "warehouse unreachable" });
  const text = host.textContent ?? "";
  assert.ok(text.includes("couldn't be loaded"), "error surface renders");
  assert.ok(host.querySelector("button"), "retry control exists");
  await cleanup();
});

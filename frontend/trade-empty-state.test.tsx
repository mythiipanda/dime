import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import TradesView from "./components/dime/views/TradesView";

const side = (team: string, player: string, out: number) => ({
  team,
  out,
  players: [player],
  payroll: 150000000,
  payroll_after: 150000000,
  allowed_in: 50000000,
  match_rule: "standard matching",
  outgoing_needed: 0,
  over_apron1: false,
  over_apron2: false,
});

test("empty trades surface folds instructions into the wells, keeps the framework disclosure, and has no dead per-side placeholders", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url, "http://x").searchParams.get("team") ?? "DAL";
      const players = abbr === "NYK" ? [{ name: "Josh Hart", salary: 20.9 }] : [{ name: "Kyrie Irving", salary: 39.5 }];
      return Response.json({ ok: true, team: abbr, season: "2026-27", players, picks: [], meta: { source: "salary_records", season: "2026-27" } });
    }
    if (url.includes("/resolve") || url.includes("players")) return Response.json({ ok: true, rows: [] });
    return Response.json({ ok: false }, { status: 422 });
  }) as typeof fetch;
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradesView)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    const text = host.textContent ?? "";
    assert.equal(text.includes("drop or select players on two sides"), false, "the separate instruction card is folded into the wells");
    assert.match(text, /Click players or picks in the roster, or drag them here/);
    assert.match(text, /Evaluation framework/);
    assert.match(text, /Above apron 1 matching is dollar-for-dollar; above apron 2 aggregation is disallowed\. Payroll context: cap, tax and apron lines\./);
    for (const deadCopy of [
      "Trade evaluation pending",
      "Drop players or picks here",
      "or select from the roster below",
      "Salary matching evaluates here",
      "out —",
    ]) assert.equal(text.includes(deadCopy), false, `${deadCopy} is removed`);
    const dropZones = [...host.querySelectorAll("[role='group']")].filter((el) => el.getAttribute("aria-label")?.includes("outgoing package"));
    assert.equal(dropZones.length, 2);
    assert.deepEqual(dropZones.map((zone) => zone.textContent), ["Click players or picks in the roster, or drag them here", "Click players or picks in the roster, or drag them here"], "each flattened lane carries the click-or-drag affordance");
    assert.equal(text.includes("inventory"), false, "schema-language inventory labels are gone");
    for (const [side, abbr, name] of [[0, "DAL", "Dallas Mavericks"], [1, "NYK", "New York Knicks"]] as const) {
      const select = host.querySelector(`#trade-team-${side}`) as HTMLButtonElement | null;
      assert.ok(select, "team selector present");
      assert.equal(select.getAttribute("aria-label"), `Team ${side + 1}`);
      assert.match(select.textContent ?? "", new RegExp(name), "the selector speaks in the real team object name");
      assert.equal(select.parentElement?.textContent?.includes("1 player · 0 picks"), true, "the header carries roster counts as muted metadata");
      assert.match(select.className, /font-semibold/, "the integrated header reads as a header");
      assert.match(select.className, /\bw-fit\b/, "the trigger sizes to the team name");
    }
    const scale = host.querySelector("[data-scale-header] span.relative");
    assert.match(scale?.getAttribute("class") ?? "", /\bw-28\b/);
    assert.match(scale?.getAttribute("class") ?? "", /\bshrink-0\b/);
    assert.equal(scale?.textContent?.includes("$20M"), false, "the narrow roster scale collapses to endpoint labels");
    const row = host.querySelector("[data-roster-row]")!;
    const affordance = [...row.querySelectorAll("span")].find((el) => el.getAttribute("class")?.includes("border-line-soft"));
    assert.match(affordance?.getAttribute("class") ?? "", /\bopacity-0\b/);
    assert.match(affordance?.getAttribute("class") ?? "", /group-hover:opacity-100/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});

test("the composer framework adopts the evaluator's resolved cap lines", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/trade/check")) {
      return Response.json({
        ok: true,
        rows: {
          legal: true,
          issues: [],
          disclaimer: "Estimate only.",
          salary_date: "2026-12-02",
          team_a: side("DAL", "Kyrie Irving", 39500000),
          team_b: side("NYK", "Josh Hart", 20900000),
        },
        meta: {
          cap_lines: { cap: 164961000, tax: 200428000, apron1: 209015000, apron2: 221686000 },
          cap_lines_projected: true,
        },
      });
    }
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url, "http://x").searchParams.get("team") ?? "DAL";
      const players = abbr === "NYK" ? [{ name: "Josh Hart", salary: 20.9 }] : [{ name: "Kyrie Irving", salary: 39.5 }];
      return Response.json({ ok: true, team: abbr, season: "2026-27", players, picks: [], meta: { source: "salary_records", season: "2026-27" } });
    }
    if (url.includes("/resolve") || url.includes("players")) return Response.json({ ok: true, rows: [] });
    return Response.json({ ok: false }, { status: 422 });
  }) as typeof fetch;
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradesView)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    for (const name of ["Kyrie Irving", "Josh Hart"]) {
      const row = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes(name))!;
      await act(async () => row.click());
    }
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    const text = host.textContent ?? "";
    assert.match(text, /cap \$165\.0M · tax \$200\.4M · apron 1 \$209\.0M · apron 2 \$221\.7M · projected lines/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});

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

test("empty trades surface compresses to one slim hint and keeps the framework with the verdict", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url, "http://x").searchParams.get("team") ?? "DAL";
      const players = abbr === "NYK" ? [{ name: "Josh Hart", salary: 20.9 }] : [{ name: "Kyrie Irving", salary: 39.5 }];
      const picks = abbr === "NYK"
        ? [{ year: 2028, round: 1, orig: "NYK" }]
        : [
            { year: 2027, round: 1, orig: "DAL" },
            { year: 2028, round: 1, orig: "DAL" },
            { year: 2029, round: 1, orig: "DAL" },
            { year: 2027, round: 2, orig: "DAL" },
            { year: 2028, round: 2, orig: "DAL" },
          ];
      return Response.json({ ok: true, team: abbr, season: "2026-27", players, picks, meta: { source: "salary_records", season: "2026-27" } });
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
    const composer = host.querySelector("section[aria-label='Trade transaction']");
    assert.ok(composer, "the transaction composer renders");
    const composerText = composer.textContent ?? "";
    const hint = "Click players or picks in a roster, or drag them onto a team";
    assert.equal(composerText.split(hint).length - 1, 1, "the empty composer carries exactly one visible hint");
    assert.equal(composerText.includes("Evaluation framework"), false, "the idle composer does not carry an orphaned framework disclosure");
    assert.equal(composerText.includes("Payroll context"), false, "cap-line context waits for the verdict it explains");
    for (const deadCopy of [
      "Trade evaluation pending",
      "Drop players or picks here",
      "or select from the roster below",
      "Salary matching evaluates here",
      "out —",
    ]) assert.equal(text.includes(deadCopy), false, `${deadCopy} is removed`);
    const dropZones = [...host.querySelectorAll("[role='group']")].filter((el) => el.getAttribute("aria-label")?.includes("outgoing package"));
    assert.equal(dropZones.length, 2);
    assert.deepEqual(dropZones.map((zone) => zone.textContent?.includes("Click players or picks")), [false, false], "the slim lanes do not repeat the hint");
    assert.match(dropZones[0]?.textContent ?? "", /Dallas Mavericks/, "the first lane carries its team selector");
    assert.match(dropZones[1]?.textContent ?? "", /New York Knicks/, "the second lane carries its team selector");
    assert.equal(text.includes("inventory"), false, "schema-language inventory labels are gone");
    const pickStrips = [...host.querySelectorAll("[data-draft-picks]")];
    assert.equal(pickStrips.length, 2, "each roster reserves the same one-line pick strip");
    for (const strip of pickStrips) assert.match(strip.getAttribute("class") ?? "", /\bh-7\b/);
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-chip]").length, 3, "only the leading pick tokens stay visible");
    assert.match(pickStrips[0]?.textContent ?? "", /\+2/, "remaining picks collapse behind a count");
    assert.doesNotMatch(pickStrips[0]?.querySelector("[data-pick-chip]")?.getAttribute("class") ?? "", /\bborder\b/, "pick tokens use the quiet borderless treatment");
    for (const [side, abbr, name, count] of [[0, "DAL", "Dallas Mavericks", "1 player · 5 picks"], [1, "NYK", "New York Knicks", "1 player · 1 pick"]] as const) {
      const select = host.querySelector(`#trade-team-${side}`) as HTMLButtonElement | null;
      assert.ok(select, "team selector present");
      assert.equal(select.getAttribute("aria-label"), `Team ${side + 1}`);
      assert.match(select.textContent ?? "", new RegExp(name), "the selector speaks in the real team object name");
      assert.equal(select.parentElement?.textContent?.includes(count), true, "the header carries roster counts as muted metadata");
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
    const swap = host.querySelector("button[aria-label='Swap teams']") as HTMLButtonElement | null;
    assert.ok(swap, "the seam control is a real swap action");
    await act(async () => swap.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    const swapped = host.querySelector("section[aria-label='Trade transaction']")?.textContent ?? "";
    assert.ok(swapped.indexOf("New York Knicks") < swapped.indexOf("Dallas Mavericks"), "swapping reverses the composer sides");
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

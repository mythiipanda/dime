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

test("empty trades surface teaches package construction and legible draft capital", async () => {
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
            { year: 2027, round: 1, orig: "DAL", protection: "top-3 protected" },
            { year: 2028, round: 1, orig: "DAL" },
            { year: 2029, round: 1, orig: "DAL" },
            { year: 2030, round: 1, orig: "DAL" },
            { year: 2027, round: 2, orig: "DAL" },
            { year: 2028, round: 2, orig: "DAL" },
            { year: 2029, round: 2, orig: "DAL" },
            { year: 2030, round: 2, orig: "DAL" },
            { year: 2031, round: 1, orig: "DAL" },
            { year: 2031, round: 2, orig: "DAL" },
            { year: 2032, round: 1, orig: "DAL" },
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
    assert.equal(composerText.includes(hint), false, "the old detached composer hint remains removed");
    assert.match(composerText, /Dallas sends/, "the first empty slot names its outgoing package");
    assert.match(composerText, /New York sends/, "the second empty slot names its outgoing package");
    assert.equal((composerText.match(/0 players/g) ?? []).length, 0, "empty slots do not impersonate package measurements");
    assert.equal((composerText.match(/\$0\.0M outgoing/g) ?? []).length, 0, "empty slots do not impersonate zero-salary data");
    assert.equal((composerText.match(/Click or drag players and picks here to build the package\./g) ?? []).length, 0, "the duplicated per-slot instruction copy is gone");
    assert.equal((composerText.match(/Click or drag players and picks from the rosters below to build the packages\./g) ?? []).length, 1, "the composer states the building gesture once");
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
    assert.deepEqual(dropZones.map((zone) => zone.textContent?.includes("Click players or picks")), [false, false], "the package slots do not repeat the old hint");
    assert.match(dropZones[0]?.textContent ?? "", /Dallas sends/, "the first slot carries its package label");
    assert.match(dropZones[1]?.textContent ?? "", /New York sends/, "the second slot carries its package label");
    for (const zone of dropZones) assert.match(zone.getAttribute("class") ?? "", /border-dashed/, "empty packages read as drop zones");
    for (const zone of dropZones) assert.match(zone.getAttribute("class") ?? "", /\bh-8\b/, "empty packages collapse to slim one-line strips");
    for (const zone of dropZones) assert.equal((zone.getAttribute("class") ?? "").includes("min-h-18"), false, "empty packages drop the tall void");
    for (const zone of dropZones) assert.equal(zone.textContent?.includes("Click or drag"), false, "slim strips do not repeat the instruction");
    assert.equal(text.includes("inventory"), false, "schema-language inventory labels are gone");
    const pickStrips = [...host.querySelectorAll("[data-draft-picks]")];
    assert.equal(pickStrips.length, 2, "each roster carries a structured draft-pick section");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-chip]").length, 11, "the full pick inventory renders with duplicates merged");
    assert.equal(/\bmore\b/.test(pickStrips[0]?.textContent ?? ""), false, "the ragged overflow count is gone");
    assert.match(pickStrips[0]?.firstElementChild?.getAttribute("class") ?? "", /\bh-9\b/, "the pick inventory is capped to one fixed-height rail");
    const pickRail = pickStrips[0]?.querySelector("[role='group']");
    assert.match(pickRail?.getAttribute("class") ?? "", /\boverflow-x-auto\b/, "overflowing picks stay on one scrolling line");
    assert.equal(pickRail?.getAttribute("tabindex"), "0", "the pick rail can scroll from the keyboard");
    const yearColumns = pickStrips[0]?.querySelectorAll("[data-pick-year]") ?? [];
    assert.equal(yearColumns.length, 6, "each draft year pins an inline group");
    assert.match(yearColumns[0]?.textContent ?? "", /^2027/, "the year label introduces its chips");
    assert.match(yearColumns[0]?.getAttribute("class") ?? "", /\bitems-center\b/, "year groups stay on the single chip line");
    const firstColumnChips = yearColumns[0]?.querySelectorAll("[data-pick-chip]") ?? [];
    assert.equal(firstColumnChips.length, 2, "same-year same-origin duplicates merge into one chip");
    assert.ok([...firstColumnChips].some((chip) => chip.textContent?.includes("2")), "the merged chip carries a count badge");
    const merged = [...firstColumnChips].find((chip) => chip.textContent?.includes("2"));
    assert.match(merged?.getAttribute("aria-label") ?? "", /top-3 protected/, "the merged chip discloses each underlying asset");
    assert.match(pickStrips[0]?.textContent ?? "", /2027/, "pick groups use full years");
    assert.match(pickStrips[0]?.textContent ?? "", /1st/, "pick chips use legible round labels");
    assert.match(pickStrips[0]?.querySelector("[data-pick-chip]")?.getAttribute("class") ?? "", /\bh-7\b/, "pick chips have real hit targets");
    const firstRound = pickStrips[0]?.querySelector("[data-pick-chip][data-round='1']");
    const secondRound = pickStrips[0]?.querySelector("[data-pick-chip][data-round='2']");
    assert.ok(firstRound, "first-round picks are visible");
    assert.ok(secondRound, "second-round picks are visible");
    assert.match(firstRound?.getAttribute("class") ?? "", /\bbg-field\b/, "first-round picks use a filled treatment");
    assert.match(secondRound?.getAttribute("class") ?? "", /\bbg-surface\b/, "second-round picks stay quieter");
    assert.match(firstRound?.getAttribute("style") ?? "", /color-mix/, "first-round picks borrow the team hue");
    assert.equal(secondRound?.getAttribute("style") ?? "", "", "second-round picks do not carry the premium tint");
    assert.match(pickStrips[0]?.textContent ?? "", /7 firsts · 5 seconds/, "the inventory compresses to grouped round counts");
    for (const [side, abbr, name, count] of [[0, "DAL", "Dallas Mavericks", "1 player · 12 picks"], [1, "NYK", "New York Knicks", "1 player · 1 pick"]] as const) {
      const select = host.querySelector(`#trade-team-${side}`) as HTMLButtonElement | null;
      assert.ok(select, "team selector present");
      assert.equal(select.getAttribute("aria-label"), `Team ${side + 1}`);
      assert.match(select.textContent ?? "", new RegExp(name), "the selector speaks in the real team object name");
      assert.equal(select.parentElement?.textContent?.includes(count), true, "the header carries roster counts as muted metadata");
      assert.match(select.className, /font-semibold/, "the integrated header reads as a header");
      assert.match(select.className, /\bw-fit\b/, "the trigger sizes to the team name");
    }
    assert.equal(host.querySelectorAll("[data-salary-scale]").length, 1, "the shared salary domain carries one scale annotation");
    const salaryScale = host.querySelector("[data-salary-scale]")!;
    assert.equal(salaryScale.closest("[role='region']"), null, "the shared scale is hoisted out of the individual roster cards");
    assert.match(salaryScale.textContent ?? "", /Roster salaries/, "the shared axis names the measurement it describes");
    const scale = host.querySelector("[data-salary-scale] span.relative");
    assert.match(scale?.getAttribute("class") ?? "", /\bw-28\b/);
    assert.match(scale?.getAttribute("class") ?? "", /\bshrink-0\b/);
    assert.equal(scale?.textContent?.includes("$20.0M"), false, "the narrow roster scale collapses to endpoint labels");
    const row = host.querySelector("[data-roster-row]")!;
    const meter = row.querySelector("[role='meter']");
    assert.match(meter?.getAttribute("class") ?? "", /\bh-1\b/, "salary bars use the dense geometry");
    assert.equal((meter?.getAttribute("class") ?? "").includes("border-line-soft"), false, "salary bars drop the boxed track");
    assert.match(meter?.getAttribute("class") ?? "", /\bbg-inset\b/, "the salary bar sits on a subtle scale track");
    assert.equal((meter?.getAttribute("class") ?? "").includes("bg-transparent"), false, "small salaries no longer float without a baseline");
    const affordance = [...row.querySelectorAll("span")].find((el) => el.getAttribute("class")?.includes("border-line-soft") && el.getAttribute("class")?.includes("opacity-40"));
    assert.match(affordance?.getAttribute("class") ?? "", /\bopacity-40\b/, "the add affordance remains visible at rest");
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

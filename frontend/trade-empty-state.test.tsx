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
    assert.equal((composerText.match(/Click or drag players and picks from the rosters below to build the packages\./g) ?? []).length, 0, "the detached centered instruction strip is gone");
    assert.equal((composerText.match(/Click or drag from the roster below/g) ?? []).length, 0, "the duplicated per-slot caption is gone");
    assert.equal((composerText.match(/Click players or picks in the rosters below, or drag them onto a team\./g) ?? []).length, 0, "the instruction strip is gone — the wells explain themselves");
    assert.equal([...composer.querySelectorAll("button")].some((button) => button.textContent?.includes("Try an example trade")), false, "the composer carries no bolted-on example strip");
    const menuTrigger = host.querySelector("button[aria-label='Trade builder actions']") as HTMLButtonElement | null;
    assert.ok(menuTrigger, "the builder overflow menu renders");
    await act(async () => menuTrigger.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    const exampleAction = [...dom.window.document.querySelectorAll("button")].find((button) => button.textContent?.includes("Try an example trade"));
    assert.ok(exampleAction, "the example trade is demoted to the overflow menu");
    await act(async () => exampleAction?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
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
    for (const zone of dropZones) assert.match(zone.getAttribute("class") ?? "", /\bborder-dashed\b/, "resting wells read as drop targets before the drag starts");
    for (const zone of dropZones) assert.match(zone.textContent ?? "", /Players or picks/, "resting wells carry a muted placeholder");
    for (const zone of dropZones) assert.equal(zone.textContent?.includes("Drop players or picks here"), false, "the placeholder stays a noun phrase, not a tutorial");
    for (const zone of dropZones) assert.match(zone.getAttribute("class") ?? "", /\bbg-field\b/, "resting packages read as quiet inset rows");
    for (const zone of dropZones) assert.match(zone.getAttribute("class") ?? "", /\bh-8\b/, "empty packages collapse to slim one-line strips");
    for (const zone of dropZones) assert.equal((zone.getAttribute("class") ?? "").includes("min-h-18"), false, "empty packages drop the tall void");
    for (const zone of dropZones) assert.equal(zone.textContent?.includes("Click"), false, "resting slots carry no instruction copy — the composed hint speaks once");
    assert.equal(text.includes("inventory"), false, "schema-language inventory labels are gone");
    const pickStrips = [...host.querySelectorAll("[data-draft-picks]")];
    assert.equal(pickStrips.length, 2, "each roster carries a structured draft-pick section");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-chip]").length, 6, "firsts render individually while crowded seconds collapse behind one quiet disclosure");
    assert.equal(/\bmore\b/.test(pickStrips[0]?.textContent ?? ""), false, "the ragged overflow count is gone");
    assert.equal((pickStrips[0]?.innerHTML ?? "").includes("overflow-x-auto"), false, "the pick inventory never scrolls horizontally");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-edge-fade]").length, 0, "no fade clips pick chips at a rail edge");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-year]").length, 0, "the ticker-rail year columns are gone");
    const roundRows = pickStrips[0]?.querySelectorAll("[data-pick-round]") ?? [];
    assert.equal(roundRows.length, 2, "picks group into one stable row per round");
    assert.match(roundRows[0]?.textContent ?? "", /7 firsts/, "the first-round row labels itself with its count");
    assert.match(roundRows[1]?.textContent ?? "", /5 seconds/, "the second-round row labels itself with its count");
    const firstRoundRowChips = roundRows[0]?.querySelectorAll("[data-pick-chip]") ?? [];
    assert.equal(firstRoundRowChips.length, 6, "every first-round pick renders visible in its row");
    assert.ok([...firstRoundRowChips].every((chip) => chip.getAttribute("data-round") === "1"), "the first row holds only first-round picks");
    assert.equal(roundRows[1]?.querySelectorAll("[data-pick-chip]").length ?? 0, 0, "crowded seconds stay collapsed behind the count chip at rest");
    const disclosure = roundRows[1]?.querySelector("[data-pick-disclosure]") as HTMLButtonElement | null;
    assert.ok(disclosure, "the seconds row carries a single quiet disclosure chip");
    assert.equal(disclosure.getAttribute("aria-expanded"), "false", "the disclosure starts collapsed");
    assert.match(disclosure.getAttribute("aria-label") ?? "", /Show 5 second-round picks/, "the disclosure names what it reveals");
    assert.match(disclosure.textContent ?? "", /2027–31/, "the disclosure spans the pick years without repeating them as chips");
    await act(async () => disclosure.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.equal(disclosure.getAttribute("aria-expanded"), "true", "the disclosure toggles open");
    const secondRoundRowChips = roundRows[1]?.querySelectorAll("[data-pick-chip]") ?? [];
    assert.equal(secondRoundRowChips.length, 5, "every second-round pick renders once disclosed");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-chip]").length, 11, "the full pick inventory renders with duplicates merged once seconds are disclosed");
    const merged = [...firstRoundRowChips].find((chip) => chip.textContent?.includes("2"));
    assert.ok(merged, "same-year same-origin duplicates merge into one chip");
    assert.match(merged?.getAttribute("aria-label") ?? "", /top-3 protected/, "the merged chip discloses each underlying asset");
    assert.match(firstRoundRowChips[0]?.textContent ?? "", /^2027/, "chips carry their full year");
    assert.match(roundRows[0]?.getAttribute("class") ?? "", /\bitems-start\b/, "round rows align as a stable grid");
    assert.match(pickStrips[0]?.querySelector("[data-pick-chip]")?.getAttribute("class") ?? "", /\bh-7\b/, "pick chips have real hit targets");
    const firstRound = pickStrips[0]?.querySelector("[data-pick-chip][data-round='1']");
    const secondRound = pickStrips[0]?.querySelector("[data-pick-chip][data-round='2']");
    assert.ok(firstRound, "first-round picks are visible");
    assert.ok(secondRound, "second-round picks are visible");
    assert.match(firstRound?.getAttribute("class") ?? "", /\bbg-field\b/, "first-round picks use a filled treatment");
    assert.match(secondRound?.getAttribute("class") ?? "", /\bbg-surface\b/, "second-round picks stay quieter");
    assert.equal(firstRound?.getAttribute("style") ?? "", "", "resting first-round picks stay neutral — team tint is reserved for the pressed state");
    assert.equal(secondRound?.getAttribute("style") ?? "", "", "resting second-round picks stay neutral");
    assert.equal((pickStrips[0]?.textContent ?? "").includes("·"), false, "the detached count summary is folded into the round rows");
    for (const [side, abbr, name, count] of [[0, "DAL", "Dallas Mavericks", "1 player · 12 picks"], [1, "NYK", "New York Knicks", "1 player · 1 pick"]] as const) {
      const select = host.querySelector(`#trade-team-${side}`) as HTMLButtonElement | null;
      assert.ok(select, "team selector present");
      assert.equal(select.getAttribute("aria-label"), `Team ${side + 1}`);
      assert.match(select.textContent ?? "", new RegExp(name), "the selector speaks in the real team object name");
      assert.equal(select.parentElement?.textContent?.includes(count), true, "the header carries roster counts as muted metadata");
      assert.match(select.className, /font-semibold/, "the integrated header reads as a header");
      assert.match(select.className, /\bw-fit\b/, "the trigger sizes to the team name");
    }
    assert.equal(host.querySelectorAll("[data-salary-scale]").length, 0, "the redundant floating salary scale legend is removed — rows print exact salaries");
    const rosterRegions = [...host.querySelectorAll("[role='region']")].filter((el) => el.getAttribute("aria-label")?.includes("roster"));
    assert.equal(rosterRegions.length, 2, "each roster column renders");
    assert.ok(rosterRegions[0]?.firstElementChild?.hasAttribute("data-draft-picks"), "the roster column opens on its asset inventory — team identity is owned once by the composer above");
    assert.equal(rosterRegions[0]?.querySelector("[data-pick-round]")?.parentElement?.previousElementSibling, null, "no duplicated identity header sits atop the pick inventory");
    const row = host.querySelector("[data-roster-row]")!;
    const track = row.querySelector("span[class*='h-1']");
    assert.ok(track, "salary bars keep the dense geometry");
    assert.equal(track.getAttribute("aria-hidden"), "true", "the bar is an honest visual adjunct — the exact salary prints beside it");
    assert.equal(row.querySelector("[role='meter']"), null, "no meter semantics float on a non-linear scale");
    assert.equal((track.getAttribute("class") ?? "").includes("border-line-soft"), false, "salary bars drop the boxed track");
    assert.equal((track.getAttribute("class") ?? "").includes("bg-inset"), false, "the salary rail no longer dominates the row — the bar itself is the data");
    const hartRow = [...host.querySelectorAll("[data-roster-row]")].find((el) => el.textContent?.includes("Josh Hart"))!;
    assert.match(hartRow.textContent ?? "", /\$20\.9M/, "the exact salary prints flush beside the bar");
    const hartFill = [...hartRow.querySelectorAll("span")].find((el) => /width:\s*[\d.]+%/.test(el.getAttribute("style") ?? "") && el.className.includes("absolute"));
    const hartWidth = parseFloat((hartFill?.getAttribute("style") ?? "").match(/width:\s*([\d.]+)%/)?.[1] ?? "0");
    assert.ok(hartWidth > 65 && hartWidth < 80, `the sqrt-scaled bar keeps a $20.9M salary visible beside a $39.5M max, got ${hartWidth}%`);
    const affordance = [...row.querySelectorAll("span")].find((el) => el.getAttribute("class")?.includes("border-line-soft") && el.getAttribute("class")?.includes("opacity-40"));
    assert.equal(affordance, undefined, "the per-row plus pseudo-button is gone — the whole row is the control");
    assert.match(row.getAttribute("class") ?? "", /focus-visible:outline-accent/, "the row carries a real focus ring");
    assert.match(row.getAttribute("class") ?? "", /\bhover:bg-hover\b/, "the row itself lifts on hover");
    assert.equal(row.getAttribute("aria-pressed"), "false", "the row exposes its selection state");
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

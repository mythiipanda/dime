import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import TradesView from "./components/dime/views/TradesView";
import { TradePackage } from "./components/dime/views/trades/TradePackage";
import { emptyPackage } from "./components/dime/views/trades/trade-utils";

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

function installTradeFetch() {
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url, "http://x").searchParams.get("team") ?? "DAL";
      const players = abbr === "NYK" ? [{ name: "Josh Hart", salary: 20.9 }] : [{ name: "Kyrie Irving", salary: 39.5 }];
      const picks = abbr === "NYK"
        ? []
        : [
            { year: 2027, round: 1, orig: "DAL" },
            { year: 2027, round: 1, orig: "DAL", protection: "top-3 protected", conditional: true },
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
    if (url.includes("/cap/sheet")) {
      const abbr = new URL(url, "http://x").searchParams.get("team") ?? "DAL";
      const player = abbr === "NYK" ? "Josh Hart" : "Kyrie Irving";
      const salary = abbr === "NYK" ? 20_900_000 : 39_500_000;
      return Response.json({
        ok: true,
        players: [{
          player,
          years: [
            { season: "2026-27", salary, option: null, guaranteed: true },
            { season: "2027-28", salary: salary + 1_100_000, option: null, guaranteed: true },
          ],
        }],
      });
    }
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
    if (url.includes("/resolve") || url.includes("players")) return Response.json({ ok: true, rows: [] });
    return Response.json({ ok: false }, { status: 422 });
  }) as typeof fetch;
  return previous;
}

function domHost() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  return { dom, host: dom.window.document.getElementById("root")! };
}

test("the resting trades surface is one aligned comparison ledger", async () => {
  const { dom, host } = domHost();
  const previous = installTradeFetch();
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradesView)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    const composer = host.querySelector("section[aria-label='Trade transaction']");
    assert.ok(composer, "the transaction composer renders");
    const composerText = composer.textContent ?? "";
    assert.equal(composerText.includes("Click or drag players and picks into the package"), false, "empty packages do not repeat stale instructional copy");
    assert.equal(composerText.includes("Click players or picks"), false, "the composer carries no detached manual instruction strip");
    const dropZones = [...host.querySelectorAll("[data-drop-target]")];
    assert.equal(dropZones.length, 2, "each side still exposes an outgoing-package target");
    assert.deepEqual(dropZones.map((zone) => zone.getAttribute("aria-label")), ["DAL outgoing package", "NYK outgoing package"], "each package stage names its sending side accessibly");
    for (const zone of dropZones) {
      const className = zone.getAttribute("class") ?? "";
      assert.match(className, /\bmin-h-10\b/, "the resting package target has deliberate drop-zone presence");
      const well = zone.querySelector("[data-package-well]");
      assert.ok(well, "the empty package lane renders inside the strip");
      const wellClass = well.getAttribute("class") ?? "";
      assert.match(wellClass, /\bborder-dashed\b/, "the resting empty well keeps the drop-target contour visible before the first drag");
      assert.match(wellClass, /\bborder-material-line-strong\b/, "the resting empty well keeps a quiet dashed edge");
      assert.equal(zone.textContent?.includes("Drop players or picks here"), false, "empty wells do not repeat one imperative placeholder");
      assert.equal(zone.textContent?.includes("click a player"), false, "the concise well leaves the click path to the row affordance");
      assert.equal(/Outgoing\s*\$0/.test(well.textContent ?? ""), false, "an empty ticket never performs zero salary telemetry");
      assert.equal(well.textContent?.includes("Outgoing"), false, "the well drops the redundant direction label");
      assert.match(well.getAttribute("class") ?? "", /\bmin-h-12\b/, "the ticket holds a substantial working height at rest");
    }
    assert.equal(host.textContent?.includes("Picks 12"), false, "team headers do not duplicate inventory telemetry");
    assert.equal(host.textContent?.includes("Picks 1"), false, "team headers do not duplicate inventory telemetry");
    assert.equal(composerText.includes("Available players"), false, "roster filtering does not consume a separate toolbar band");
    assert.equal(host.querySelectorAll("[data-team-header] button[title='Filter and sort players']").length, 0, "team headers stay clear of roster filtering controls");
    assert.equal(host.querySelectorAll("[data-roster-header] button[title='Filter and sort players']").length, 2, "each roster header carries the compressed roster control at its outer edge");
    assert.match(dropZones[0]!.textContent ?? "", /Click or drag Mavericks assets/, "the left empty well names its assets and both addition paths");
    assert.match(dropZones[1]!.textContent ?? "", /Click or drag Knicks assets/, "the right empty well is distinct rather than repeated boilerplate");
    for (const zone of dropZones) {
      const well = zone.querySelector("[data-package-well]")!;
      assert.equal(well.querySelector("svg"), null, "an empty package performs no flow glyph before salary moves");
    }
    const firstWell = dropZones[0]!.querySelector("[data-package-well]");
    const firstStrip = host.querySelector("[data-draft-picks]")!;
    const firstCapitalToggle = firstStrip.querySelector("[data-draft-capital-toggle]");
    assert.ok(firstCapitalToggle, "stocked draft capital exposes one compact control");
    assert.equal(firstWell!.contains(firstCapitalToggle as Element), false, "the draft-capital disclosure sits outside the package well");
    assert.equal(firstCapitalToggle.querySelector("svg")?.getAttribute("class")?.includes("-rotate-90"), false, "the disclosure chevron uses vertical expand semantics rather than a flow direction");
    const capitalToggleClass = firstCapitalToggle.getAttribute("class") ?? "";
    assert.match(capitalToggleClass, /\bborder\b/, "the draft-capital gateway carries button furniture");
    assert.match(capitalToggleClass, /\bbg-material-inset\b/, "the gateway sits in the same inset material family as the pick inventory");
    assert.match(capitalToggleClass, /\btext-ui\b/, "the asset count uses control type rather than footnote type");
    assert.equal(dropZones[1]!.querySelector("[data-draft-capital-toggle]"), null, "an empty pick inventory exposes no dead disclosure");
    assert.equal(dropZones[1]!.textContent?.includes("No picks"), false, "an empty pick inventory does not spend package space on absence copy");

    const pickStrips = [...host.querySelectorAll("[data-draft-picks]")];
    assert.equal(pickStrips.length, 2, "each team carries one draft-capital block");
    for (const strip of pickStrips) {
      assert.equal(strip.querySelectorAll("[data-pick-chip]").length, 0, "unengaged draft capital stays behind one compact disclosure");
    }
    assert.match(pickStrips[0]!.textContent ?? "", /12 picks/, "the collapsed strip keeps the real inventory count visible");
    const capitalToggle = pickStrips[0]!.querySelector("[data-draft-capital-toggle]") as HTMLButtonElement;
    assert.match(capitalToggle.getAttribute("aria-label") ?? "", /12 picks · 7 firsts · 5 seconds/, "the compact control exposes the full inventory breakdown accessibly");
    await act(async () => capitalToggle.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.equal(capitalToggle.getAttribute("aria-expanded"), "true", "draft-capital disclosure opens from its compact control");
    assert.equal(pickStrips[1]!.querySelector("[data-pick-round]"), null, "an empty pick inventory never renders synthetic round lanes");
    const roundRows = [...pickStrips[0]!.querySelectorAll("[data-pick-round]")];
    assert.equal(roundRows.length, 2, "picks group into stable round lanes");
    for (const row of roundRows) assert.match(row.getAttribute("class") ?? "", /\bmin-h-8\b/, "each round lane starts on one fixed-height line");
    const firstRoundChips = [...roundRows[0]!.querySelectorAll("[data-pick-chip]")];
    assert.equal(firstRoundChips.length, 7, "materially different first-round picks remain distinct visible assets");
    for (const chip of firstRoundChips) {
      const className = chip.getAttribute("class") ?? "";
      assert.match(className, /\bh-8\b/, "pick chips use one fixed height");
      assert.match(className, /\bcursor-grab\b/, "pick chips expose their drag behavior");
      assert.equal(className.includes("flex-col"), false, "pick chips never stack two typography lines");
    }
    const protectedChip = firstRoundChips.find((chip) => chip.textContent?.includes("top-3 protected"));
    assert.ok(protectedChip, "protection remains visible decision data");
    assert.match(protectedChip.textContent ?? "", /^2027top-3 protected · conditional$/, "the chip leads with the year and puts all detail in one suffix slot");
    assert.equal(protectedChip.querySelector(".italic"), null, "no second typographic treatment survives inside the chip");
    assert.equal(protectedChip.querySelector(".rounded-full"), null, "no nested pill creates chip noise");
    const protectedChipClass = protectedChip.getAttribute("class") ?? "";
    assert.equal(protectedChipClass.includes("border-dashed"), false, "unselected picks carry no dashed-edge noise");
    assert.equal(/\bborder\b/.test(protectedChipClass), false, "unselected picks carry no outline border");
    assert.match(protectedChipClass, /\brounded-control\b/, "pick tokens are quiet rectangles, not pills");
    assert.equal(roundRows[1]!.querySelectorAll("[data-pick-chip]").length, 0, "crowded seconds start behind one quiet disclosure");
    const disclosure = roundRows[1]!.querySelector("[data-pick-disclosure]") as HTMLButtonElement | null;
    assert.ok(disclosure, "the seconds lane carries a disclosure");
    assert.match(disclosure.textContent ?? "", /2027–2031 · 5 picks/, "the disclosure names the hidden asset span and count in one line");
    await act(async () => disclosure.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.equal(roundRows[1]!.querySelectorAll("[data-pick-chip]").length, 5, "the disclosure reveals every second-round asset inside the fixed block");

    const ledger = host.querySelector("[data-player-ledger-scroll]");
    assert.ok(ledger, "both player inventories live in one shared scroll grid");
    const rosterRegions = [...ledger.querySelectorAll("[role='region']")].filter((el) => el.getAttribute("aria-label")?.includes("roster"));
    assert.equal(rosterRegions.length, 2, "both roster columns share the ledger viewport");
    assert.match(ledger.getAttribute("class") ?? "", /overflow-y-auto/, "the shared ledger supplies the single vertical scroll");
    const rosterHeaders = [...host.querySelectorAll("[data-roster-header]")];
    assert.equal(rosterHeaders.length, 2, "each roster labels its evidence columns");
    assert.equal(rosterHeaders[0]!.firstElementChild?.textContent, "Player", "the left roster leads with its player column");
    assert.equal(rosterHeaders[0]!.lastElementChild?.textContent, "", "the left roster reserves the selection column without a label");
    assert.equal(rosterHeaders[1]!.firstElementChild?.textContent, "Player", "the mirrored header keeps a logical player-first accessibility order");
    assert.match(rosterHeaders[1]!.firstElementChild?.getAttribute("class") ?? "", /\border-4\b/, "the right roster visually moves its player column to the outer edge");
    assert.match(rosterHeaders[0]!.textContent ?? "", /ContractSalary/, "contract and annual salary columns carry visible labels");
    assert.match(rosterHeaders[1]!.children[1]?.getAttribute("class") ?? "", /\border-3\b/, "the mirrored header visually places contract inside the player column");
    assert.match(rosterHeaders[1]!.children[2]?.getAttribute("class") ?? "", /\border-2\b/, "the mirrored header visually places salary at the gutter");
    const rows = [...host.querySelectorAll("[data-roster-row]")];
    assert.equal(rows.length, 2, "the fixture renders one row per side");
    assert.match(rows[0]!.firstElementChild?.textContent ?? "", /Kyrie Irving/, "the left roster keeps identity leading");
    assert.match(rows[1]!.firstElementChild?.textContent ?? "", /Josh Hart/, "the mirrored row keeps a logical player-first accessibility order");
    assert.match(rows[1]!.firstElementChild?.getAttribute("class") ?? "", /\border-4\b/, "the right roster visually mirrors identity to the trailing edge");
    assert.match(rows[1]!.getAttribute("class") ?? "", /grid-cols-\[2.25rem_4.75rem_minmax\(0,1fr\)\]/, "the right roster uses the mirrored compact grid");
    for (const row of rows) {
      assert.match(row.getAttribute("class") ?? "", /\bh-11\b/, "player rows use one fixed cross-seam grid height");
      assert.equal(row.tagName, "BUTTON", "the row is a native keyboard-operable control");
      assert.equal(row.querySelector("span.rounded-full.border"), null, "unpicked rows carry no persistent ornamental plus controls");
      assert.equal(row.querySelector("svg"), null, "unpicked rows reserve iconography for the picked check state");
      const addHint = [...row.querySelectorAll("span")].find((span) => span.textContent === "Add" && span.children.length === 0);
      assert.ok(addHint, "an unpicked row carries one click affordance in its state column");
      assert.match(addHint?.getAttribute("class") ?? "", /\bopacity-0\b/, "the resting row stays clean of repeated add noise");
      assert.match(addHint?.getAttribute("class") ?? "", /group-hover:opacity-100/, "the click affordance reveals on row hover");
      assert.match(addHint?.getAttribute("class") ?? "", /group-focus-visible:opacity-100/, "the click affordance reveals on keyboard focus");
      const avatar = row.querySelector("span[aria-hidden='true']");
      assert.ok(avatar, "every row reserves an avatar box even before imagery resolves");
      assert.match(avatar?.getAttribute("class") ?? "", /\bsize-7\b/, "the avatar box keeps one stable size across loading and error states");
      assert.match(avatar?.textContent ?? "", /^[A-Z]{2}$/, "an unresolved headshot falls back to player initials");
      assert.match(row.getAttribute("class") ?? "", /hover:bg-material-panel/, "the row hover tint carries the click affordance");
      assert.match(row.getAttribute("class") ?? "", /cursor-pointer/, "click is the single primary row affordance");
    }
    const totals = [...host.querySelectorAll("[data-roster-total]")];
    assert.equal(totals.length, 2, "each roster column terminates in an intentional total row");
    const payrollFooter = host.querySelector("[data-payroll-footer]");
    assert.ok(payrollFooter, "the payroll totals share one synchronized footer strip");
    assert.equal(totals.every((total) => payrollFooter.contains(total)), true, "both totals terminate together outside the scrolling rows");
    assert.match(payrollFooter.getAttribute("class") ?? "", /\bsticky\b/, "the payroll footer stays pinned at the ledger foot");
    assert.match(totals[0]!.textContent ?? "", /Total payroll · 1 player/, "the total row labels the aggregate without a dangling noun");
    assert.equal(totals[0]!.textContent?.includes("player · payroll"), false, "the ledger drops the cut-off payroll fragment");
    assert.match(totals[0]!.textContent ?? "", /\$39\.5M/, "the total row sums the column salary");
    assert.match(totals[1]!.textContent ?? "", /\$20\.9M/, "the second column total matches its own ledger");
    for (const total of totals) {
      const salaryCell = [...total.querySelectorAll("span")].find((span) => span.textContent?.startsWith("$"));
      assert.match(salaryCell?.getAttribute("class") ?? "", /\bds-data-lg\b/, "the aggregate steps above row salary type");
      assert.match(salaryCell?.getAttribute("class") ?? "", /\bfont-bold\b/, "the aggregate carries a clear weight step");
    }
    const hartRow = rows.find((row) => row.textContent?.includes("Josh Hart"))!;
    assert.match(hartRow.textContent ?? "", /\$20\.9M/, "the exact salary still prints in the row");
    assert.match(hartRow.textContent ?? "", /2 yr · \$42\.9M/, "the row carries compact contract years and money");
    await act(async () => (hartRow as HTMLButtonElement).click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    assert.equal(hartRow.getAttribute("aria-pressed"), "true", "activating the row selects it into the package");
    const packageTarget = host.querySelector("[data-drop-target][aria-label='NYK outgoing package']");
    assert.match(packageTarget?.textContent ?? "", /Josh Hart/, "the selected asset enters the unified transaction strip");
    assert.match(packageTarget?.textContent ?? "", /Outgoing salary \$20\.9M/, "the populated package reserves a labeled outgoing-salary readout");
    assert.match(packageTarget?.querySelector("[data-package-well]")?.getAttribute("class") ?? "", /\bbg-material-raised\b/, "a populated ticket elevates above the strip as a working document");
    const packageAssets = packageTarget?.querySelector("[aria-label='NYK outgoing assets']");
    assert.match(packageAssets?.firstElementChild?.getAttribute("class") ?? "", /flex-wrap/, "a growing package wraps inside the shared transaction row instead of clipping assets");

    const menuTrigger = host.querySelector("button[aria-label='Trade builder actions']") as HTMLButtonElement | null;
    assert.ok(menuTrigger, "the builder overflow menu renders");
    const addTeam = host.querySelector("button[aria-label='Add team']") as HTMLButtonElement | null;
    assert.ok(addTeam, "add team is exposed as a structural header action");
    const swap = host.querySelector("button[aria-label='Swap teams']") as HTMLButtonElement | null;
    assert.ok(swap, "swap teams is exposed as a structural header action");
    await act(async () => {
      menuTrigger.dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      menuTrigger.click();
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    const overflowText = [...dom.window.document.querySelectorAll("[data-radix-popper-content-wrapper] button")].map((button) => button.textContent).join(" ");
    assert.match(overflowText, /Load saved/, "the overflow keeps the secondary load action");
    assert.equal(overflowText.includes("Swap teams"), false, "swap teams is not buried in the overflow");
    assert.equal(overflowText.includes("Add team"), false, "add team is not buried in the overflow");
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

test("an empty package slot exposes a direct drag-active state", async () => {
  const { dom, host } = domHost();
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradePackage, {
      side: 0,
      pkg: emptyPackage(),
      abbr: "DAL",
      roster: undefined,
      active: true,
      playerIds: {},
      removeItem: () => {},
    })));
    const target = host.querySelector("[data-drop-target]")!;
    const well = target.querySelector("[data-package-well]")!;
    const wellClass = well.getAttribute("class") ?? "";
    assert.match(wellClass, /bg-accent-tint/, "the active well acknowledges the drag state");
    assert.match(wellClass, /border-accent/, "the active well strengthens its edge at the point of release");
    assert.match(wellClass, /border-dashed/, "the active well keeps the drop-target contour explicit");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});


test("a picks-only package performs no salary-flow glyph", async () => {
  const { dom, host } = domHost();
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradePackage, {
      side: 0,
      pkg: { players: [], picks: ["2027|1|DAL||"] },
      abbr: "DAL",
      roster: undefined,
      active: false,
      playerIds: {},
      removeItem: () => {},
    })));
    const well = host.querySelector("[data-package-well]")!;
    assert.equal(well.querySelectorAll("svg").length, 0, "draft capital alone does not masquerade as salary flow");
    assert.equal(well.textContent?.includes("$"), false, "a picks-only package performs no zero salary readout");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("the composer framework adopts the evaluator's resolved cap lines", async () => {
  const { dom, host } = domHost();
  const previous = installTradeFetch();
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

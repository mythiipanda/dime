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
    assert.equal((composerText.match(/Outgoing package/g) ?? []).length, 0, "the resting columns do not repeat identical package headings");
    assert.equal((composerText.match(/0 players/g) ?? []).length, 0, "empty slots do not impersonate package measurements");
    assert.equal((composerText.match(/out\s+\$0/g) ?? []).length, 0, "empty packages suppress the zero outgoing total instead of reading as instrumented telemetry");
    assert.equal((composerText.match(/out\s+\$/g) ?? []).length, 0, "empty packages suppress outgoing money totals instead of reading as instrumented telemetry");
    assert.equal(composerText.includes("out — · in —"), false, "the resting package does not draw a malformed salary-matching equation");
    assert.equal(composerText.includes("Roster salary"), false, "the empty package does not perform a before-after payroll measurement");
    assert.equal(composerText.includes("After the trade"), false, "the empty package reserves blank space instead of a placeholder post-trade value");
    assert.equal((composerText.match(/Click or drag players and picks here to build the package\./g) ?? []).length, 0, "the duplicated per-slot instruction copy is gone");
    assert.equal((composerText.match(/Click or drag players and picks from the rosters below to build the packages\./g) ?? []).length, 0, "the detached centered instruction strip is gone");
    assert.equal((composerText.match(/Click or drag from the roster below/g) ?? []).length, 0, "the duplicated per-slot caption is gone");
    assert.equal((composerText.match(/Click players or picks in the rosters below, or drag them onto a team\./g) ?? []).length, 0, "the instruction strip is gone — the wells explain themselves");
    assert.equal((composerText.match(/Click or drag players and picks here/g) ?? []).length, 0, "the duplicated per-slot drop hint is gone");
    assert.equal((composerText.match(/Click a player or pick in the rosters below to add it, or drag it onto a team\./g) ?? []).length, 0, "the manual instruction strip is removed");
    assert.equal((composer.getAttribute("class") ?? "").includes("border-dashed"), false, "the composer drops the prototype dashed outline");
    assert.equal((composer.getAttribute("class") ?? "").includes("shadow-card"), false, "the composer no longer nests a second card inside the workspace");
    const workspace = host.querySelector("section[aria-labelledby='trade-builder-title']");
    assert.match(workspace?.getAttribute("class") ?? "", /\bbg-material-panel\b/, "the first-run workspace uses the material panel tier");
    assert.match(workspace?.getAttribute("class") ?? "", /\bshadow-material-panel\b/, "the first-run workspace carries the material workspace elevation");
    assert.match(host.textContent ?? "", /Trade builder/, "the compact tool header names the instrument");
    assert.equal(host.textContent?.includes("Build a trade with its consequences in view"), false, "the editorial landing-page hero is removed");
    assert.equal(host.textContent?.includes("Legality, salary matching, payroll change, and roster impact resolve as assets move."), false, "the hero explainer is removed");
    assert.equal(composerText.includes("Select players or picks in a roster, or drag them into a team column."), false, "the detached instruction strip is folded into the drop targets themselves");
    assert.equal(composerText.includes("pending all sides"), false, "the placeholder legality cell is removed");
    assert.equal(composerText.includes("Salary match"), false, "the placeholder salary-match cell is removed");
    assert.equal(composerText.includes("Roster impact"), false, "the placeholder roster-impact cell is removed");
    const exampleCta = [...composer.querySelectorAll("button")].find((button) => button.textContent?.includes("Try a sample trade"));
    assert.equal(exampleCta, undefined, "the arbitrary sample-trade generator is removed");
    assert.equal(composerText.includes("Use an example"), false, "the quiet demoted example button is gone");
    assert.equal([...composer.querySelectorAll("button")].some((button) => button.textContent?.includes("Add team")), false, "add-team stays consolidated in the header overflow");
    assert.equal([...composer.querySelectorAll("button")].some((button) => button.textContent?.includes("Load saved")), false, "load-saved stays consolidated in the header overflow");
    const menuTrigger = host.querySelector("button[aria-label='Trade builder actions']") as HTMLButtonElement | null;
    assert.ok(menuTrigger, "the builder overflow menu renders");
    await act(async () => {
      menuTrigger.dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      menuTrigger.click();
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    const menuText = [...dom.window.document.querySelectorAll("[data-radix-popper-content-wrapper] button")].map((button) => button.textContent ?? "").join(" ");
    assert.match(menuText, /Add team/, "add-team remains available once in the workspace actions");
    assert.match(menuText, /Load saved/, "load-saved remains available once in the workspace actions");
    assert.doesNotMatch(menuText, /sample trade/, "no arbitrary sample generator survives in the workspace actions");
    await act(async () => menuTrigger.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.equal(composerText.includes("Evaluation framework"), false, "the idle composer does not carry an orphaned framework disclosure");
    assert.equal(composerText.includes("Payroll context"), false, "cap-line context waits for the verdict it explains");
    for (const deadCopy of [
      "Trade evaluation pending",
      "or select from the roster below",
      "Salary matching evaluates here",
    ]) assert.equal(text.includes(deadCopy), false, `${deadCopy} is removed`);
    const dropZones = [...host.querySelectorAll("[role='group']")].filter((el) => el.getAttribute("aria-label")?.includes("outgoing package"));
    assert.equal(dropZones.length, 2);
    assert.deepEqual(dropZones.map((zone) => zone.textContent?.includes("Select below or drag here")), [false, false], "empty slots no longer repeat selection instructions");
    assert.deepEqual(dropZones.map((zone) => zone.textContent?.includes("Outgoing package")), [false, false], "empty slots do not repeat identical package labels");
    assert.equal(dropZones[0]?.textContent?.includes("Dallas"), false, "the first slot does not duplicate the team identity above it");
    assert.equal(dropZones[1]?.textContent?.includes("New York"), false, "the second slot does not duplicate the team identity above it");
    for (const zone of dropZones) assert.equal(zone.textContent?.includes("Click or drag players and picks here"), false, "slots drop the repeated guidance — the composer states it once");
    for (const zone of dropZones) assert.equal(zone.textContent?.includes("or click them in the roster below"), false, "the click-path narration is gone — the roster rows are visibly buttons");
    for (const zone of dropZones) assert.equal((zone.getAttribute("class") ?? "").includes("min-h-"), false, "empty slots carry no tall minimum-height void at rest");
    assert.deepEqual(dropZones.map((zone) => zone.textContent?.includes("DAL sends")), [true, false], "the first package stage names its sending side");
    assert.deepEqual(dropZones.map((zone) => zone.textContent?.includes("NYK sends")), [false, true], "the second package stage names its sending side");
    for (const zone of dropZones) assert.equal(zone.textContent?.includes("Click or drag players and picks into the package"), false, "idle slots carry no instructional copy — identical placeholder text never appears twice on one screen");
    assert.deepEqual(dropZones.map((zone) => zone.lastElementChild?.textContent), ["", ""], "the idle receiving trays stay empty — the sends header and dashed strip carry the affordance");
    for (const zone of dropZones) {
      const tray = zone.lastElementChild;
      assert.ok(tray, "the empty slot renders a compact receiving tray instead of blank space");
      assert.match(tray?.getAttribute("class") ?? "", /\bh-9\b/, "the receiving tray stays slim rather than a tall void");
      assert.match(tray?.getAttribute("class") ?? "", /\bbg-material-inset\b/, "the receiving tray reads as a quiet inset surface");
      assert.match(tray?.getAttribute("class") ?? "", /\bborder-dashed\b/, "the receiving tray reads as a slim dashed drop strip");
    }
    for (const zone of dropZones) assert.equal((zone.getAttribute("class") ?? "").includes("shadow-inset-field"), false, "empty slots drop inset box shadow at rest");
    for (const zone of dropZones) assert.equal((zone.getAttribute("class") ?? "").includes("rounded-2xl"), false, "empty slots have no resting box outline or radius");
    for (const zone of dropZones) assert.equal(/—|→/.test(zone.textContent ?? ""), false, "empty slots do not imitate before-after arithmetic");
    for (const zone of dropZones) {
      const tray = zone.lastElementChild;
      assert.equal((tray?.querySelectorAll("svg") ?? []).length, 0, "the fake plus picker hint is gone — the receiving tray promises no action it does not perform");
    }
    for (const zone of dropZones) assert.equal(zone.querySelectorAll("svg").length, 1, "the only icon in the stage is the exchange-direction arrow beside the sends label");
    assert.equal(text.includes("inventory"), false, "schema-language inventory labels are gone");
    const pickStrips = [...host.querySelectorAll("[data-draft-picks]")];
    assert.equal(pickStrips.length, 2, "each roster carries a structured draft-pick section");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-chip]").length, 7, "materially different firsts render as distinct chips while crowded seconds collapse behind one quiet disclosure");
    assert.equal(/\bmore\b/.test(pickStrips[0]?.textContent ?? ""), false, "the ragged overflow count is gone");
    assert.equal((pickStrips[0]?.innerHTML ?? "").includes("overflow-x-auto"), false, "the pick inventory never scrolls horizontally");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-edge-fade]").length, 0, "no fade clips pick chips at a rail edge");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-year]").length, 0, "the ticker-rail year columns are gone");
    const roundRows = pickStrips[0]?.querySelectorAll("[data-pick-round]") ?? [];
    assert.equal(roundRows.length, 2, "picks group into one stable row per round");
    assert.match(roundRows[0]?.textContent ?? "", /^1st round/, "the first-round row labels itself with an explicit ordinal round label");
    assert.match(roundRows[1]?.textContent ?? "", /^2nd round/, "the second-round row labels itself with an explicit ordinal round label");
    assert.doesNotMatch(roundRows[0]?.textContent ?? "", /firsts/, "the round label never pluralizes with its count");
    assert.doesNotMatch(roundRows[1]?.textContent ?? "", /seconds/, "the round label stays stable however many picks it holds");
    const firstRoundRowChips = roundRows[0]?.querySelectorAll("[data-pick-chip]") ?? [];
    assert.equal(firstRoundRowChips.length, 7, "every first-round pick renders visible in its row, protected and unprotected assets unmerged");
    assert.ok([...firstRoundRowChips].every((chip) => chip.getAttribute("data-round") === "1"), "the first row holds only first-round picks");
    assert.equal(roundRows[1]?.querySelectorAll("[data-pick-chip]").length ?? 0, 0, "crowded seconds stay collapsed behind the count chip at rest");
    const disclosure = roundRows[1]?.querySelector("[data-pick-disclosure]") as HTMLButtonElement | null;
    assert.ok(disclosure, "the seconds row carries a single quiet disclosure chip");
    assert.equal(disclosure.getAttribute("aria-expanded"), "false", "the disclosure starts collapsed");
    assert.match(disclosure.getAttribute("aria-label") ?? "", /Show 5 second-round picks/, "the disclosure names what it reveals");
    assert.match(disclosure.textContent ?? "", /2027–2031/, "the disclosure spans the pick years in full, not a compressed range");
    assert.equal((disclosure.getAttribute("class") ?? "").includes("rounded-full"), false, "the disclosure is not pill-shaped like a selectable chip");
    assert.equal((disclosure.getAttribute("class") ?? "").includes("border"), false, "the disclosure drops the chip border — chevron text control, not a token");
    assert.match(disclosure.getAttribute("class") ?? "", /\btext-ink-3\b/, "the disclosure stays quieter than the selectable chips");
    assert.equal(disclosure.firstElementChild?.tagName, "svg", "the disclosure leads with its chevron so expansion reads before content");
    await act(async () => disclosure.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    assert.equal(disclosure.getAttribute("aria-expanded"), "true", "the disclosure toggles open");
    const secondRoundRowChips = roundRows[1]?.querySelectorAll("[data-pick-chip]") ?? [];
    assert.equal(secondRoundRowChips.length, 5, "every second-round pick renders once disclosed");
    assert.equal(pickStrips[0]?.querySelectorAll("[data-pick-chip]").length, 12, "the full pick inventory renders once seconds are disclosed");
    const protectedChip = [...firstRoundRowChips].find((chip) => chip.textContent?.includes("top-3"));
    assert.ok(protectedChip, "protection is visible on the chip itself, not relegated to hover copy");
    assert.match(protectedChip?.getAttribute("aria-label") ?? "", /top-3 protected/, "the protected chip keeps its full asset description for assistive technology");
    assert.match(protectedChip?.getAttribute("aria-label") ?? "", /conditional/, "the protected chip exposes its conditionality to assistive technology");
    assert.equal(protectedChip?.querySelector(".rounded-sm"), null, "protection no longer wears a second pill inside the chip");
    assert.equal(protectedChip?.querySelector(".italic"), null, "no italic token styling survives inside the pick chips");
    const protectionNote = [...(protectedChip?.querySelectorAll("span") ?? [])].find((el) => el.textContent?.includes("top-3"));
    assert.match(protectionNote?.getAttribute("class") ?? "", /\btext-ink-2\b/, "protection prints as legible decision data rather than tertiary microtext");
    assert.match(protectionNote?.getAttribute("class") ?? "", /\bfont-medium\b/, "protection carries the same reading weight as the asset metadata");
    assert.equal(protectedChip?.querySelector(".line-through"), null, "protection no longer strikes through the year — a protected asset is valid inventory, not an invalid one");
    assert.match(protectedChip?.getAttribute("class") ?? "", /\bborder-dashed\b/, "protected firsts use a distinct dashed edge");
    assert.match(protectedChip?.textContent ?? "", /top-3 protected · conditional/, "protection prints in explicit words alongside conditionality, not as a cryptic truncated token");
    const unprotectedTwin = [...firstRoundRowChips].filter((chip) => chip.textContent?.startsWith("2027"));
    assert.equal(unprotectedTwin.length, 2, "the protected and unprotected 2027 firsts never flatten into one lookalike pill");
    for (const chip of unprotectedTwin) assert.equal(chip.querySelector(".rounded-full"), null, "no count badge merges materially different assets");
    for (const chip of firstRoundRowChips) assert.equal(chip.textContent?.includes("DAL"), false, "a pick's own origin is implicit — only foreign origins print on the chip");
    assert.match(firstRoundRowChips[0]?.textContent ?? "", /^2027/, "chips carry their full year");
    assert.match(roundRows[0]?.getAttribute("class") ?? "", /\bitems-start\b/, "round rows align as a stable grid");
    assert.ok([...(roundRows[0]?.querySelectorAll("div") ?? [])].some((el) => el.className.includes("flex-wrap")), "pick chips wrap and size to their content so exceptional assets can expand");
    assert.match(pickStrips[0]?.querySelector("[data-pick-chip]")?.getAttribute("class") ?? "", /\bh-8\b/, "pick chips share one fixed height so the strip forms a clean rhythm");
    assert.match(pickStrips[0]?.querySelector("[data-pick-chip]")?.getAttribute("class") ?? "", /\bwhitespace-nowrap\b/, "every pick chip stays on one line");
    assert.equal(pickStrips[0]?.querySelector("[data-pick-chip]")?.getAttribute("class")?.includes("flex-col"), false, "pick chips never stack a second text line");
    const firstRound = pickStrips[0]?.querySelector("[data-pick-chip][data-round='1']");
    const secondRound = pickStrips[0]?.querySelector("[data-pick-chip][data-round='2']");
    assert.ok(firstRound, "first-round picks are visible");
    assert.ok(secondRound, "second-round picks are visible");
    assert.match(firstRound?.getAttribute("class") ?? "", /\bbg-material-raised\b/, "first-round picks use the raised filled treatment");
    assert.match(secondRound?.getAttribute("class") ?? "", /\bbg-material-panel\b/, "second-round picks stay one material step quieter");
    assert.equal(firstRound?.getAttribute("style") ?? "", "", "resting first-round picks stay neutral — team tint is reserved for the pressed state");
    assert.equal(secondRound?.getAttribute("style") ?? "", "", "resting second-round picks stay neutral");
    assert.doesNotMatch(pickStrips[0]?.textContent ?? "", /\b\d+ picks\b/, "the detached count summary is folded into the round rows");
    for (const [side, abbr, name, picks] of [[0, "DAL", "Dallas Mavericks", 12], [1, "NYK", "New York Knicks", 1]] as const) {
      const select = host.querySelector(`#trade-team-${side}`) as HTMLButtonElement | null;
      assert.ok(select, "team selector present");
      assert.equal(select.getAttribute("aria-label"), `Team ${side + 1}`);
      assert.match(select.textContent ?? "", new RegExp(name), "the selector speaks in the real team object name");
      assert.match(select.className, /font-bold/, "the integrated header reads as a header");
      assert.match(select.className, /\bw-fit\b/, "the trigger sizes to the team name");
      const column = host.querySelector(`[data-team-column='${abbr}']`) as HTMLElement | null;
      assert.ok(column, "each team renders as one continuous column");
      const header = column.querySelector("[data-team-header]") as HTMLElement | null;
      assert.ok(header, "each column opens with its persistent team header");
      assert.match(header.getAttribute("class") ?? "", /\bshrink-0\b/, "the team header stays fixed while the inventory rail scrolls");
      assert.match(header.textContent ?? "", new RegExp(name), "the persistent header carries team identity");
      assert.match(header.textContent ?? "", new RegExp(`Picks\\s*${picks}`), "the persistent header carries the pick count");
      assert.equal((column.textContent?.match(new RegExp(name, "g")) ?? []).length, 1, "team identity appears once in the continuous column");
      assert.equal(header.textContent?.includes("$"), false, "the empty state does not invent a payroll total in the team header");
      assert.ok(header.querySelector("span[style*='background-color']"), "the persistent header carries the team color");
    }
    assert.equal(host.querySelectorAll("[data-salary-scale]").length, 0, "the redundant floating salary scale legend is removed — rows print exact salaries");
    const rosterRegions = [...host.querySelectorAll("[role='region']")].filter((el) => el.getAttribute("aria-label")?.includes("roster"));
    assert.equal(rosterRegions.length, 2, "each roster column renders");
    for (const region of rosterRegions) {
      assert.equal(region.firstElementChild?.textContent?.includes("Dallas Mavericks"), false, "the roster no longer opens with duplicated team chrome");
      assert.equal(region.firstElementChild?.textContent?.includes("New York Knicks"), false, "the roster no longer opens with duplicated team chrome");
    }
    const rosterRail = rosterRegions[0]?.parentElement;
    assert.equal((rosterRail?.getAttribute("class") ?? "").includes("shadow-card"), false, "the roster rail drops nested card chrome inside the material workspace");
    assert.match(rosterRegions[0]?.getAttribute("class") ?? "", /\bmin-h-0\b/, "the roster region participates in the composed fixed-frame rail layout");
    assert.equal(rosterRegions[0]?.querySelector("[data-pick-round]")?.parentElement?.parentElement?.previousElementSibling?.textContent, "Draft capital", "the pick section opens with its plain-language label");
    const pickScroll = rosterRegions[0]?.querySelector("[data-pick-round]")?.parentElement?.parentElement;
    assert.match(pickScroll?.getAttribute("class") ?? "", /\blg:h-26\b/, "the draft-capital block holds one fixed height across both columns so the player tables share a row grid");
    assert.match(pickScroll?.getAttribute("class") ?? "", /\blg:overflow-y-auto\b/, "overflowing pick inventory scrolls inside the fixed block instead of pushing the player tables out of phase");
    for (const region of rosterRegions) {
      assert.match(region.textContent ?? "", /Draft capital/, "each roster names its draft capital section");
      assert.match(region.textContent ?? "", /Available players/, "each roster names its player section");
      assert.ok(region.querySelector("input[aria-label*='Filter']"), "each roster carries a player filter");
      assert.ok(region.querySelector("button[aria-label*='Sort']"), "each roster carries a sort control");
      assert.match(region.firstElementChild?.getAttribute("class") ?? "", /lg:overflow-y-auto/, "desktop players use equal-height inventory rails with intentional overflow");
    }
    assert.doesNotMatch(host.textContent ?? "", /\d+ more players?/, "no hidden-row continuation count remains");
    const row = host.querySelector("[data-roster-row]")!;
    assert.equal(row.querySelector("span[class*='h-1']"), null, "the sqrt-compressed decorative salary bar is gone");
    assert.equal(row.querySelector("[role='meter']"), null, "no meter semantics float on a non-linear scale");
    assert.equal([...row.querySelectorAll("[style]")].some((el) => /width:\s*[\d.]+%/.test(el.getAttribute("style") ?? "")), false, "no pseudo-data width encoding survives in the row");
    const hartRow = [...host.querySelectorAll("[data-roster-row]")].find((el) => el.textContent?.includes("Josh Hart"))!;
    assert.match(hartRow.textContent ?? "", /\$20\.9M/, "the exact salary still prints in the row");
    assert.match(hartRow.textContent ?? "", /2 yr · \$42\.9M/, "the row carries compact contract years and money in its middle band");
    const rosterText = rosterRegions[1]?.textContent ?? "";
    assert.match(rosterText, /Player\s*Contract\s*Salary/, "the roster rows sit under labeled player, contract and salary columns");
    const affordance = [...row.querySelectorAll("span")].find((el) => el.getAttribute("class")?.includes("border-line-soft") && el.getAttribute("class")?.includes("opacity-40"));
    assert.equal(affordance, undefined, "the per-row plus pseudo-button is gone — the whole row is the control");
    const plusIcon = row.querySelector("svg");
    assert.ok(plusIcon, "unpicked rows keep a plain-icon add affordance");
    assert.equal((plusIcon.getAttribute("class") ?? "").includes("opacity-0"), false, "the per-row plus is persistent rather than hover-discovered — the primary add verb is always visible");
    assert.match(plusIcon.getAttribute("class") ?? "", /\btext-ink-3\b/, "the resting plus stays quiet rather than shouting over the data");
    assert.match(plusIcon.getAttribute("class") ?? "", /group-hover:text-accent-ink/, "the plus strengthens to the action color on row hover");
    assert.match(plusIcon.getAttribute("class") ?? "", /group-focus-visible:text-accent-ink/, "the plus strengthens to the action color on keyboard focus");
    assert.match(row.getAttribute("class") ?? "", /focus-visible:outline-accent/, "the row carries a real focus ring");
    assert.match(row.getAttribute("class") ?? "", /\bhover:bg-material-panel\b/, "the row itself lifts on hover");
    assert.equal(row.tagName, "BUTTON", "the row is a native keyboard-operable button");
    assert.equal(row.getAttribute("aria-pressed"), "false", "the row exposes its selection state");
    await act(async () => (row as HTMLButtonElement).click());
    assert.equal(host.querySelector("[data-roster-row]")?.getAttribute("aria-pressed"), "true", "activating the row selects it into the package");
    await act(async () => menuTrigger.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    const swap = [...dom.window.document.querySelectorAll("[data-radix-popper-content-wrapper] button")].find((button) => button.textContent?.includes("Swap teams")) as HTMLButtonElement | undefined;
    assert.ok(swap, "the workspace actions carry one real swap action");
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
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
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
    assert.match(target.textContent ?? "", /Release to add/, "the active target changes its instruction at the point of release");
    assert.match(target.getAttribute("class") ?? "", /outline-accent/, "the active target carries an accent outline");
    assert.equal((target.getAttribute("class") ?? "").includes("bg-material-raised"), false, "the active target does not regress to a raised rectangle");
    assert.match(target.getAttribute("class") ?? "", /rounded-2xl/, "the active target gets a temporary contour only while dragging");
  } finally {
    await act(async () => root.unmount());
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

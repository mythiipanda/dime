import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { act } from "react";
import type { ViewContext } from "./lib/view-context";

function setInputValue(input: HTMLInputElement, value: string, dom: JSDOM) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
  input.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: value.at(-1) ?? "", bubbles: true }));
}

const PROJECTION = {
  ok: true,
  team: "BOS",
  base_season: "2026-27",
  seasons: [
    {
      season: "2026-27", pay_before: 198_000_000, pay_after: 198_000_000, cap_room: -33_000_000,
      players: [
        { player: "Fixture Wing", salary: 30_000_000 },
        { player: "Fixture Guard", salary: 20_000_000, option: "team" },
        { player: "Fixture Minimum", salary: 1_040_000 },
        { player: "Fixture Expiring", salary: 8_000_000 },
      ],
      roster_before: 14, roster_after: 14, roster_issues: [],
      hard_cap: "", hard_cap_violation: "", exception_usage: [],
      effects: [], moves_in_season: 0, ordering_notes: [],
      lines: { cap: 164_961_000, tax: 200_428_000, apron1: 209_015_000, apron2: 221_686_000 },
      lines_projected: false,
      exceptions: [
        { exception: "ntmle", amount: 12_900_000, used: 0, remaining: 12_900_000, hard_caps: false, exceeds: null, unavailable: false },
        { exception: "bae", amount: 4_700_000, used: 0, remaining: 4_700_000, hard_caps: false, exceeds: null, unavailable: false },
      ],
      cap_holds: 34_700_000,
      cap_holds_exactness: "exact",
      cap_hold_details: [
        { player: "Fixture Wing", amount: 32_000_000, fa_type: "Bird" },
        { player: "Fixture Big", amount: 2_700_000, fa_type: "Bird" },
      ],
    },
    {
      season: "2027-28", pay_before: 150_000_000, pay_after: 162_000_000, cap_room: 14_000_000,
      players: [{ player: "Fixture Wing", salary: 30_000_000 }, { player: "Fixture Minimum", salary: 1_040_000 }, { player: "Fixture Expiring", salary: 8_000_000 }],
      roster_before: 10, roster_after: 11, roster_issues: [],
      hard_cap: "mle apron", hard_cap_violation: "", exception_usage: ["mle"],
      effects: [
        { move: 0, kind: "signing", detail: "sign $12M signing", delta: 12_000_000, exactness: "exact", exception: "mle" },
        { move: 1, kind: "waive_dead", detail: "Fixture Guard dead money (approximate allocation)", delta: 6_000_000, exactness: "proxy", disclosure: "per-year guarantee allocations unavailable" },
      ],
      moves_in_season: 2, ordering_notes: [],
      lines: { cap: 176_000_000, tax: 214_000_000, apron1: 223_000_000, apron2: 237_000_000 },
      lines_projected: true,
      exceptions: [
        { exception: "ntmle", amount: 12_900_000, used: 12_000_000, remaining: 900_000, hard_caps: true, exceeds: null, unavailable: false },
      ],
      cap_holds: 35_700_000,
      cap_holds_exactness: "exact",
      cap_hold_details: [
        { player: "Fixture Wing", amount: 33_000_000, fa_type: "Bird" },
        { player: "Fixture Big", amount: 2_700_000, fa_type: "Bird" },
      ],
    },
    {
      season: "2028-29", pay_before: 130_000_000, pay_after: 130_000_000, cap_room: null,
      coverage_status: "beyond_coverage",
      coverage_disclosure: "cap, tax and apron lines for this season are not carried in the warehouse",
      players: [{ player: "Fixture Wing", salary: 30_000_000 }, { player: "Fixture Minimum", salary: 1_040_000 }],
      roster_before: 8, roster_after: 8, roster_issues: [],
      hard_cap: "", hard_cap_violation: null, exception_usage: null,
      effects: [], moves_in_season: 0, ordering_notes: [],
      lines: null,
      lines_projected: false,
    },
  ],
  errors: [],
  warnings: [],
  disclosures: ["signings project as one-year deals"],
};

test("planner grid renders multi-year cells, summaries, effects with exactness, and disclosures", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/cap/projection")) return Response.json(PROJECTION);
    return Response.json(null, { status: 404 });
  };
  try {
    const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      HTMLElement: dom.window.HTMLElement,
      HTMLInputElement: dom.window.HTMLInputElement,
      Element: dom.window.Element,
      Node: dom.window.Node,
      NodeFilter: dom.window.NodeFilter,
      MutationObserver: dom.window.MutationObserver,
      Event: dom.window.Event,
      CustomEvent: dom.window.CustomEvent,
      KeyboardEvent: dom.window.KeyboardEvent,
      MouseEvent: dom.window.MouseEvent,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    const elementProto = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
    elementProto.attachEvent ??= () => {};
    elementProto.detachEvent ??= () => {};
    const { default: PlannerView } = await import("./components/dime/views/PlannerView");
    const { SelectionContext } = await import("./components/shell/ToolAgent");
    const selections: (ViewContext | undefined)[] = [];
    const host = dom.window.document.getElementById("root")!;
    const root = createRoot(host);
    await act(async () => root.render(<SelectionContext.Provider value={selection => selections.push(selection)}><PlannerView /></SelectionContext.Provider>));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    const text = host.textContent!;
    assert.match(text, /Cap planner/);
    assert.equal(selections.at(-1)?.kind, "planner");
    assert.equal(selections.at(-1)?.entities.team, "BOS");
    const seasons = selections.at(-1)?.entities.projection as { season: string; pay_after: number }[];
    assert.equal(seasons[0].pay_after, 198_000_000);
    assert.deepEqual(seasons.map(entry => entry.season), PROJECTION.seasons.map(entry => entry.season));
    assert.match(text, /Fixture Wing/);
    assert.match(text, /\$30\.0M/);
    assert.match(text, /\$2\.4M below tax/);
    assert.match(text, /\$14\.0M below cap/);
    assert.equal((text.match(/lines not projected/g) ?? []).length, 0, "the backend shorthand fragment is gone from beyond-coverage rows");
    assert.doesNotMatch(text, /Published|Projected(?!\w)|Payroll only/, "the coverage taxonomy eyebrow bands are removed");
    const beyondMeters = host.querySelectorAll('[role="meter"][aria-label*="unavailable"]');
    assert.ok(beyondMeters.length > 0, "the fixture exercises beyond-coverage seasons");
    for (const beyondMeter of beyondMeters) {
      assert.doesNotMatch(beyondMeter.parentElement?.textContent ?? "", /figures not yet published|not yet published/, "beyond-coverage rows no longer repeat the unpublished note inline");
    }
    assert.equal((text.match(/not yet published/g) ?? []).length, 1, "one footnote carries the unpublished coverage explanation for the section");
    assert.match(text, /Cap, tax and apron lines for this season are not yet published\./, "the footnote names what is missing without repeating itself per row");
    assert.doesNotMatch(text, /payroll only/, "the telegraphic provenance sublabel is replaced by the inline coverage annotation");
    assert.match(text, /projected figures are estimates/, "one concise legend annotation covers projected coverage");
    assert.doesNotMatch(text, /Cap, tax and apron figures are estimated for projected seasons/, "the long coverage explanation sentence is collapsed");
    assert.doesNotMatch(text, /Beyond published league figures|Projected league figures|Salary cap, luxury tax and apron amounts/, "coverage labels no longer interrupt the rows with explanatory blocks");
    assert.equal(host.querySelector('[aria-label="About missing cap, tax and apron figures"]'), null, "the coverage explanation does not hide inside a detached popover");
    assert.doesNotMatch(text, /projected lines/, "season identity stays free of data-model jargon");
    assert.doesNotMatch(text, /Line math|projection coverage|Cap lines aren’t projected yet/, "backend construction vocabulary stays out of the coverage copy");
    assert.match(text, /hard-capped at the first apron/, "the hard-cap chip names the binding line rather than the internal trigger");
    assert.doesNotMatch(text, /mle apron|mle_apron/, "raw lowercase enum strings never leak into display copy");
    assert.match(text, /approximate/);
    assert.match(text, /per-year guarantee allocations unavailable/);
    assert.match(text, /one-year deals/);
    const payrollScrollRegion = host.querySelector('[role="region"][aria-label="Cap planner payroll projection"]');
    assert.ok(payrollScrollRegion, "the payroll ledger exposes a named scroll region");
    assert.equal(payrollScrollRegion.getAttribute("tabindex"), "0", "the payroll ledger is keyboard focusable");
    assert.equal(host.querySelector('[role="region"][aria-label="Exception usage by season"]'), null, "exceptions no longer squeeze into a horizontally scrolling matrix inside the narrow rail");
    const exceptionsSection = host.querySelector("#planner-exceptions-title")?.closest("section")!;
    const exceptionsText = exceptionsSection.textContent ?? "";
    assert.match(exceptionsText, /\$12\.9M/, "exception amounts use the surface's fixed-tenth money precision");
    assert.match(exceptionsText, /\$0\.9M/, "sub-million exception remainders use the same millions unit as their totals");
    assert.match(exceptionsText, /\$0\.9M\s*\$12\.0M used\s*hard cap/, "a used exception keeps its remainder, use and consequence visible in the cell");
    assert.doesNotMatch(exceptionsText, /left\b/, "the ragged multi-line left/of stack is removed");
    assert.doesNotMatch(exceptionsText, /\$13M|\$5M(?! left)/, "exception amounts never strip trailing zeros");
    const exceptionsMatrix = exceptionsSection.querySelector("table");
    assert.equal(exceptionsMatrix?.getAttribute("aria-label"), "Available exception amounts by mechanism and season", "exceptions use one compact mechanism-by-season matrix");
    assert.deepEqual([...exceptionsMatrix.querySelectorAll("thead th")].map((cell) => cell.textContent), ["Mechanism", "2026–27", "2027–28"], "seasons become compact matrix columns");
    assert.deepEqual([...exceptionsMatrix.querySelectorAll("tbody th")].map((cell) => cell.textContent), ["Non-tax MLE", "Bi-annual"], "each mechanism uses one plain-language row label");
    assert.equal(exceptionsMatrix.querySelector("[title]"), null, "no exception meaning or value hides inside a hover-only tooltip");
    assert.match(exceptionsMatrix.textContent ?? "", /hard cap/, "the hard-cap consequence stays visible in its affected cell");
    assert.equal(exceptionsSection.querySelector('[role="group"]'), null, "exceptions no longer repeat one grouped block per season");
    const capHoldsSection = host.querySelector("#planner-capholds-title")?.closest("section")!;
    assert.ok(capHoldsSection, "cap holds render as a labeled rail section");
    assert.equal(host.querySelector('[role="region"][aria-label="Cap holds by season"]'), null, "cap holds no longer use a horizontally compressed scroll matrix");
    const capHoldsTable = capHoldsSection.querySelector("table")!;
    assert.equal(capHoldsTable.getAttribute("aria-label"), "Cap hold amounts by player and season", "cap holds use one compact player-by-season matrix");
    assert.deepEqual([...capHoldsTable.querySelectorAll("thead th")].map((cell) => cell.textContent), ["Player", "2026–27", "2027–28"], "seasons become shared matrix columns");
    assert.deepEqual([...capHoldsTable.querySelectorAll("tbody th")].map((cell) => cell.textContent), ["Fixture WingBird rights", "Fixture BigBird rights"], "each player owns one row with its rights context");
    const capHoldsText = capHoldsTable.textContent ?? "";
    assert.match(capHoldsText, /Fixture WingBird rights\s*\$32\.0M\s*\$33\.0M/, "changing cap-hold amounts align under their season columns");
    assert.equal((capHoldsText.match(/\$2\.7M/g) ?? []).length, 2, "equal amounts remain visible in each season without repeating season-range prose");
    assert.doesNotMatch(capHoldsText, /per year|2026–28/, "the matrix removes repeated range-and-rate prose");
    assert.match(capHoldsText, /Total\s*\$34\.7M\s*\$35\.7M/, "season totals align in the same columns");
    const renounceTrigger = [...host.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "Renounce cap holds for Fixture Wing");
    assert.ok(renounceTrigger, "renounce actions remain keyboard-accessible from each player row");
    await act(async () => renounceTrigger.click());
    assert.match(host.ownerDocument.body.textContent ?? "", /Renounce in 2026–27/, "season-specific renounce actions stay available without cell hover");
    await act(async () => renounceTrigger.click());
    const payrollRegion = host.querySelector('[role="region"][aria-label="Cap planner payroll projection"]')!;
    const minimumRow = [...payrollRegion.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Fixture Minimum"));
    assert.match(minimumRow?.textContent ?? "", /\$3\.0M/, "the row total sums the displayed ledger amounts");
    assert.doesNotMatch(minimumRow?.textContent ?? "", /\$3\.1M/, "the row total does not sum hidden pre-rounding amounts");
    const ledgerTable = payrollRegion.querySelector("table")!;
    assert.equal(ledgerTable.style.minWidth, "648px", "the ledger keeps its compact financial-instrument floor before scrolling");
    assert.ok(ledgerTable.className.includes("w-full"), "the ledger fills its column so no dead void opens beside it");
    const seasonHeaderWidths = [...ledgerTable.querySelectorAll("thead th")].slice(1, -1).map((th) => th.className);
    assert.ok(seasonHeaderWidths.every((name) => !name.includes("w-[104px]")), "season columns distribute slack instead of pinning to a fixed pixel width");
    const expiringRow = [...payrollRegion.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Fixture Expiring"));
    assert.match(expiringRow?.textContent ?? "", /FA 2028/, "rows ending inside the horizon carry contract context in the player column");
    const guardRow = [...payrollRegion.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Fixture Guard"));
    assert.doesNotMatch(guardRow?.textContent ?? "", /FA 2027/, "a final-year option suppresses the free-agent annotation");
    const guardOptionCell = guardRow?.querySelector("td");
    assert.ok(!guardOptionCell?.className.includes("pl-[var(--table-numeric-inset)]"), "the detached left marker lane is removed");
    assert.ok(guardOptionCell?.className.includes("pr-[var(--table-cell-x)]"), "the numeric amount keeps the system's flush cell edge");
    assert.equal(guardOptionCell?.querySelector("span.absolute"), null, "nothing floats free of the amount inside an option cell");
    const guardMarker = [...(guardOptionCell?.querySelectorAll("span") ?? [])].find((span) => span.className.includes("w-[var(--table-marker-width)]"));
    assert.ok(guardMarker, "the option marker renders inline beside its amount");
    assert.ok(guardMarker?.className.includes("ml-[var(--table-marker-gap)]"), "the option marker binds to its amount as an inline suffix");
    assert.equal(guardMarker?.getAttribute("aria-hidden"), "true", "the terse marker code stays out of the accessible name");
    assert.match(guardMarker?.textContent ?? "", /^TO$/, "the team-option marker reads as a quiet uppercase suffix");
    const markerParent = guardMarker?.parentElement;
    assert.ok(markerParent?.textContent?.includes("team option"), "the option meaning is spelled out for assistive technology");
    assert.match(markerParent?.textContent ?? "", /\$[\d.]+M\s*TO/, "amount and marker form one continuous scanning unit");
    const wingRow = [...payrollRegion.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Fixture Wing"));
    assert.doesNotMatch(wingRow?.textContent ?? "", /FA 202\d/, "contracts running to the horizon end carry no annotation");
    const scenarioHeading = [...host.querySelectorAll("h3")].find((heading) => heading.textContent === "Scenario");
    const scenarioPanel = scenarioHeading?.closest("section");
    assert.ok(scenarioPanel, "the scenario rail renders with zero moves");
    assert.doesNotMatch(scenarioPanel.textContent ?? "", /\$2\.4M\s*below the luxury tax|2026-27 baseline/, "the scenario rail does not restate the season strip's baseline headroom");
    assert.doesNotMatch(scenarioPanel.textContent ?? "", /Current roster|baseline projection|No moves yet|Baseline projection|The current roster is unchanged|0 moves|Project signings/, "the editing zero state drops filler and procedural copy");
    assert.equal(scenarioPanel.querySelector(".shadow-hairline"), null, "the signing action is not boxed inside a decorative card");
    assert.equal(scenarioPanel.querySelector(".bg-material-inset"), null, "the zero state is one quiet action rather than an inset placeholder card");
    assert.deepEqual([...host.querySelectorAll("h2")].map((heading) => heading.textContent), ["Multi-season payroll", "Payroll ledger"], "display type is reserved for the two principal ledger sections");
    const rail = scenarioPanel.closest("aside");
    assert.equal(rail?.getAttribute("aria-label"), "Scenario and cap availability", "scenario, exceptions, holds and effects compose one subordinate rail");
    for (const heading of [...(rail?.querySelectorAll("h3") ?? [])]) {
      assert.ok(heading.className.includes("text-ui"), `${heading.textContent} uses the rail's compact heading scale`);
      assert.ok(!heading.className.includes("font-head"), `${heading.textContent} does not compete with the display sections`);
    }
    const initialSigningTrigger = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("Sign a free agent"));
    assert.ok(initialSigningTrigger, "the zero state offers one signing action");
    assert.equal(initialSigningTrigger.getAttribute("data-variant"), "secondary", "the signing action joins the same quiet action hierarchy as row edits");
    assert.equal(initialSigningTrigger.querySelector("svg"), null, "the disclosure toggle carries no menu chevron");
    assert.equal(initialSigningTrigger.getAttribute("aria-expanded"), "true", "the zero state is the composer itself, open as the working instrument");
    const zeroStateInput = host.querySelector<HTMLInputElement>('input[placeholder="Free agent name"]');
    assert.ok(zeroStateInput && scenarioPanel.contains(zeroStateInput), "the zero state opens the signing composer rather than narrating it");
    assert.notEqual(dom.window.document.activeElement, zeroStateInput, "the default-open composer does not steal keyboard focus on load");
    await act(async () => initialSigningTrigger.click());
    assert.equal(scenarioPanel.querySelector('input[placeholder="Free agent name"]'), null, "the trigger collapses the composer");
    await act(async () => initialSigningTrigger.click());
    const playerInput = host.querySelector<HTMLInputElement>('input[placeholder="Free agent name"]');
    const salaryInput = scenarioPanel.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
    assert.ok(scenarioPanel.querySelector('input[placeholder="12"]') == null, "the salary field carries no placeholder masquerading as a prefilled value");
    assert.ok(playerInput && scenarioPanel.contains(playerInput), "the signing action reveals player entry in the scenario tray");
    assert.equal(dom.window.document.activeElement, playerInput, "opening the composer moves keyboard focus into its first field");
    assert.ok(salaryInput && scenarioPanel.contains(salaryInput), "the composer keeps salary entry in the scenario tray");
    const addSigning = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("Add signing"));
    assert.ok(addSigning, "the composer exposes its submit action");
    assert.equal(addSigning.disabled, true, "the composer submit stays unavailable until the required terms exist");
    const rowActions = [...payrollRegion.querySelectorAll<HTMLButtonElement>('button[aria-label^="Actions for"]')];
    assert.equal(rowActions.length, 4, "each payroll row exposes its action menu");
    assert.ok(rowActions.every((button) => button.parentElement?.className.includes("opacity-0")), "row actions stay out of the scanning column at rest");
    assert.ok(rowActions.every((button) => button.parentElement?.className.includes("any-pointer-coarse:opacity-100")), "row actions remain visible on touch devices");
    assert.ok(rowActions.every((button) => button.className.includes("ds-button-icon")), "row actions use a square icon-button hit area");
    assert.ok(rowActions.every((button) => button.parentElement?.className.includes("group-hover:opacity-100")), "row actions reveal on row hover");
    assert.ok(rowActions.every((button) => button.parentElement?.className.includes("group-focus-within:opacity-100")), "row actions strengthen when keyboard focus enters the row");
    assert.ok(rowActions.every((button) => !button.parentElement?.className.includes("pointer-events-none")), "visible row actions never become pointer-inert");
    assert.ok(rowActions.every((button) => button.getAttribute("aria-haspopup") === "dialog"), "row actions expose a keyboard-operable menu button");
    await act(async () => {
      playerInput.focus();
      setInputValue(playerInput, "Harness Wing", dom);
      salaryInput.focus();
      setInputValue(salaryInput, "4", dom);
    });
    await act(async () => addSigning.click());
    assert.equal((selections.at(-1)?.entities.moves as unknown[]).length, 1);
    assert.match(scenarioPanel.textContent ?? "", /1 move/, "submitting the composer advances the persistent scenario count");
    assert.match(scenarioPanel.textContent ?? "", /Harness Wing/, "the submitted signing joins the scenario tray");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const signingTrigger = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("Sign a free agent"));
    assert.ok(signingTrigger, "a signing action remains available after the first move");
    assert.equal(signingTrigger.getAttribute("aria-expanded"), "false", "additional signing entry starts collapsed");
    assert.equal(dom.window.document.activeElement, signingTrigger, "closing the composer returns keyboard focus to its trigger");
    assert.equal(payrollRegion.querySelectorAll('span[style*="width"]').length, 0, "unscaled in-cell proportional fills are removed");
    const meter = host.querySelector('[role="meter"][aria-label*="salary cap"]');
    assert.ok(meter, "payroll meters declare the salary-cap reference");
    assert.doesNotMatch(text, /cap lines/, "the detached threshold ledger is removed");
    const thresholdKey = host.querySelector('[aria-label="Threshold key"]');
    assert.ok(thresholdKey, "one compact key beside the scale explains the threshold marks");
    assert.deepEqual([...thresholdKey.children].map((child) => child.textContent), ["cap", "tax", "apron 1", "apron 2"], "the key carries identities once while values stay at their positions");
    const firstSeasonRow = meter.parentElement?.parentElement;
    const barColumn = meter.parentElement;
    const payrollCard = host.querySelector("h2")?.parentElement;
    const legendChips = payrollCard?.querySelectorAll("[class*='h-2.5'][class*='rounded-full']") ?? [];
    assert.equal(legendChips.length, 0, "the remote swatch legend is removed in favor of direct position labels");
    assert.match(barColumn?.textContent ?? "", /tax \$200\.4M/, "the first season direct-labels only its decision threshold with identity and value");
    for (const value of ["\\$165\\.0M", "\\$209\\.0M", "\\$221\\.7M"]) {
      assert.doesNotMatch(firstSeasonRow?.textContent ?? "", new RegExp(`${value}(?!\\d)`), "non-decision thresholds stay as keyed marks instead of stacked labels");
    }
    const meterLabel = meter.getAttribute("aria-label") ?? "";
    for (const pattern of [/\$165\.0M salary cap/, /\$200\.4M tax line/, /\$209\.0M first apron/, /\$221\.7M second apron/]) {
      assert.match(meterLabel, pattern, `the first season keeps ${pattern} in its accessible meter description`);
    }
    assert.equal(meter.querySelectorAll('[style*="width"]').length, 1, "a quiet magnitude track fills the number line from zero to the payroll endpoint");
    assert.equal(meter.querySelectorAll('[class*="w-[3px]"][class*="bg-ink"]').length, 1, "one squared payroll endpoint cap carries the season position");
    const endpoint = meter.querySelector<HTMLElement>('[class*="w-[3px]"][class*="bg-ink"]');
    assert.ok(endpoint, "the payroll endpoint reads as a squared terminal cap rather than a slider thumb");
    assert.equal(endpoint.className.includes("rounded-full"), false, "the endpoint is not control-shaped");
    assert.equal(endpoint.className.includes("border"), false, "the endpoint carries no thumb ring");
    assert.equal(endpoint.style.boxShadow, "", "the endpoint carries no page-colored halo");
    const meterChildren = [...meter.children];
    const tickNodes = [...meter.querySelectorAll('[class*="w-[2px]"]')];
    assert.ok(meterChildren.indexOf(endpoint) < Math.min(...tickNodes.map((tick) => meterChildren.indexOf(tick))), "threshold ticks paint above the endpoint");
    assert.equal(meter.querySelectorAll('[class*="w-[2px]"]').length, 4, "threshold ticks read as quiet number-line marks");
    assert.equal(meter.parentElement?.querySelector('[class*="origin-left"]'), null, "threshold labels do not use hairline leader lines");
    assert.ok(endpoint.className.includes("bg-ink"), "the payroll endpoint stays neutral while the adjacent text carries status");
    const tickColors = new Set([...meter.querySelectorAll<HTMLElement>('[class*="w-[2px]"]')].map((tick) => tick.style.backgroundColor));
    assert.equal(tickColors.size, 4, "threshold ticks differentiate cap, tax and apron semantics by color");
    const heroColumn = firstSeasonRow?.querySelector(".md\\:text-right");
    assert.doesNotMatch(heroColumn?.textContent ?? "", /apron 2|cap \$165/, "the hero column no longer duplicates the dense threshold microtext the track now labels directly");
    assert.equal([...host.querySelectorAll("button")].some((button) => (button.getAttribute("aria-label") ?? "").includes("details for 20")), false, "threshold values stay out of floating popover triggers");
    assert.match(text, /\$198\.0M/, "the payroll figure uses the planner's standardized precision");
    assert.equal((text.match(/\$0(?![\d.])/g) ?? []).length, 1, "the shared payroll scale exposes its minimum once");
    assert.equal((text.match(/\$125M/g) ?? []).length, 0, "the compressed scale omits midpoint microcopy");
    for (const label of ["$50M", "$100M", "$150M", "$200M"]) {
      assert.equal((text.match(new RegExp(`\\${label}(?!\\d)`, "g")) ?? []).length, 1, `${label} labels the regular major grid series`);
    }
    assert.equal((text.match(/\$250M/g) ?? []).length, 1, "the shared payroll scale exposes its maximum once");
    const meters = host.querySelectorAll('[role="meter"][aria-label*="salary cap"]');
    const secondMeterLabel = meters[1]?.getAttribute("aria-label") ?? "";
    for (const pattern of [/\$176\.0M salary cap/, /\$214\.0M tax line/, /\$223\.0M first apron/, /\$237\.0M second apron/]) {
      assert.match(secondMeterLabel, pattern, `the second season keeps ${pattern} in its accessible meter description`);
    }
    assert.match(meters[1]?.closest("div.py-1\\.5")?.textContent ?? meters[1]?.parentElement?.parentElement?.textContent ?? "", /cap \$176\.0M/, "every covered season direct-labels its own decision threshold");
    assert.doesNotMatch(text, /vs prior season|\(\+\$11\.0M\)/, "year-over-year telemetry stays out of the threshold axis");
    assert.equal((text.match(/\$165\.0M/g) ?? []).length, 0, "the first season cap value stays out of the row when it is not decision-relevant");
    assert.equal((text.match(/\$200\.4M/g) ?? []).length, 1, "the first season tax value is direct-labeled once at its position");
    assert.equal((text.match(/\$176\.0M/g) ?? []).length, 1, "the second season cap value is direct-labeled once at its own position");
    assert.equal((text.match(/apron 1/g) ?? []).length, 1, "the apron 1 identity appears once in the shared color key");
    assert.equal((text.match(/apron 2/g) ?? []).length, 1, "the apron 2 identity appears once in the shared color key");
    assert.doesNotMatch(text, /shared scale/i, "detached tactical scale furniture is removed");
    assert.ok(scenarioPanel.contains(signingTrigger), "the scenario tray owns the signing action");
    await act(async () => root.unmount());
  }
  finally {
    globalThis.fetch = originalFetch;
  }
});

test("planner projection failure uses a centered recovery composition with the design-system retry", async () => {
  const originalFetch = globalThis.fetch;
  let projectionRequests = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/cap/projection")) {
      projectionRequests += 1;
      return Response.json(null, { status: 503 });
    }
    return Response.json(null, { status: 404 });
  };
  try {
    const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      HTMLElement: dom.window.HTMLElement,
      HTMLInputElement: dom.window.HTMLInputElement,
      Element: dom.window.Element,
      Node: dom.window.Node,
      NodeFilter: dom.window.NodeFilter,
      MutationObserver: dom.window.MutationObserver,
      Event: dom.window.Event,
      CustomEvent: dom.window.CustomEvent,
      KeyboardEvent: dom.window.KeyboardEvent,
      MouseEvent: dom.window.MouseEvent,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    const { default: PlannerView } = await import("./components/dime/views/PlannerView");
    const host = dom.window.document.getElementById("root")!;
    const root = createRoot(host);
    await act(async () => root.render(<PlannerView />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    const surface = host.firstElementChild;
    assert.ok(surface?.classList.contains("flex"), "the planner canvas distributes its failure state through the available height");
    assert.ok(surface?.classList.contains("flex-col"), "the planner canvas keeps a vertical recovery composition");
    const alert = host.querySelector('[role="alert"]');
    assert.ok(alert, "the failure state renders an accessible alert");
    assert.ok(alert?.classList.contains("flex-1"), "the recovery composition consumes the remaining canvas rather than stopping at the top");
    assert.match(alert?.textContent ?? "", /The cap projection couldn't be completed/);
    assert.match(alert?.textContent ?? "", /Your scenario is saved/);
    assert.equal(alert?.querySelector("h2")?.textContent, "The cap projection couldn't be completed");
    const retry = [...host.querySelectorAll("button")].find((button) => button.textContent === "Try again");
    assert.ok(retry, "recovery offers a retry action");
    assert.ok(retry.classList.contains("ds-button"), "retry uses the design-system button");
    assert.equal(retry.classList.contains("font-bold"), false, "retry does not carry the removed hand-rolled weight treatment");
    await act(async () => retry.click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    assert.equal(projectionRequests, 2, "retry runs the same projection again");
    await act(async () => root.unmount());
  }
  finally {
    globalThis.fetch = originalFetch;
  }
});

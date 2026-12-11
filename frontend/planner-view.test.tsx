import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { act } from "react";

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
      cap_holds: 32_000_000,
      cap_holds_exactness: "exact",
      cap_hold_details: [{ player: "Fixture Wing", amount: 32_000_000, fa_type: "Bird" }],
    },
    {
      season: "2027-28", pay_before: 150_000_000, pay_after: 162_000_000, cap_room: 14_000_000,
      players: [{ player: "Fixture Wing", salary: 30_000_000 }, { player: "Fixture Minimum", salary: 1_040_000 }],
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
      cap_holds: 33_000_000,
      cap_holds_exactness: "exact",
      cap_hold_details: [{ player: "Fixture Wing", amount: 33_000_000, fa_type: "Bird" }],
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
    const { default: PlannerView } = await import("./components/dime/views/PlannerView");
    const host = dom.window.document.getElementById("root")!;
    const root = createRoot(host);
    await act(async () => root.render(<PlannerView />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    const text = host.textContent!;
    assert.match(text, /Cap planner/);
    assert.match(text, /Fixture Wing/);
    assert.match(text, /\$30\.0M/);
    assert.match(text, /over cap/);
    assert.match(text, /\$14\.0M room/);
    assert.equal((text.match(/lines not projected/g) ?? []).length, 0, "the backend shorthand fragment is gone from beyond-coverage rows");
    assert.match(text, /Payroll only after 2027-28/, "the payroll-only group gets an explicit section heading");
    assert.ok(host.querySelector('[aria-label="About missing cap, tax and apron figures"]'), "the coverage explanation exposes an accessible popover trigger");
    assert.match(text, /Projected cap, tax and aprons/, "projection provenance moves to a plain-language footnote");
    assert.doesNotMatch(text, /projected lines/, "season identity stays free of data-model jargon");
    assert.doesNotMatch(text, /Line math|projection coverage|Cap lines aren’t projected yet/, "backend construction vocabulary stays out of the coverage copy");
    assert.match(text, /hard-capped/);
    assert.match(text, /approximate/);
    assert.match(text, /per-year guarantee allocations unavailable/);
    assert.match(text, /one-year deals/);
    for (const label of ["Cap planner payroll projection", "Exception usage by season", "Cap holds by season"]) {
      const region = host.querySelector(`[role="region"][aria-label="${label}"]`);
      assert.ok(region, `${label} exposes a named scroll region`);
      assert.equal(region.getAttribute("tabindex"), "0", `${label} is keyboard focusable`);
    }
    const exceptionsRegion = host.querySelector('[role="region"][aria-label="Exception usage by season"]')!;
    const exceptionsText = exceptionsRegion.textContent ?? "";
    assert.match(exceptionsText, /\$12\.9M/, "exception amounts use the surface's fixed-tenth money precision");
    assert.match(exceptionsText, /\$900K left/, "sub-million exception remainders degrade to compact thousands");
    assert.doesNotMatch(exceptionsText, /\$13M|\$5M(?! left)/, "exception amounts never strip trailing zeros");
    const exceptionHeaders = [...exceptionsRegion.querySelectorAll("thead th")].map((th) => th.textContent);
    assert.deepEqual(exceptionHeaders, ["Exception", "2026-27", "2027-28"], "seasons without exception data drop out of the exceptions table");
    assert.ok(exceptionsRegion.querySelector("thead th span")?.classList.contains("sr-only"), "the redundant visible entity header is accessibly preserved but visually removed");
    assert.equal(exceptionsRegion.querySelector("table")?.style.width, "100%", "the exceptions table fills the rail so every module shares one alignment edge");
    assert.equal(exceptionsRegion.querySelector("table")?.style.minWidth, "17.5rem", "the exceptions table keeps its compact financial-instrument floor");
    const capHoldsRegion = host.querySelector('[role="region"][aria-label="Cap holds by season"]')!;
    assert.ok(capHoldsRegion.querySelector("thead th span")?.classList.contains("sr-only"), "the cap-hold entity header is accessibly preserved but visually removed");
    assert.equal(capHoldsRegion.querySelector("table")?.style.width, "100%", "the cap-holds table fills the rail so every module shares one alignment edge");
    assert.equal(capHoldsRegion.querySelector("table")?.style.minWidth, "20.5rem", "the cap-holds table keeps its compact financial-instrument floor");
    const capHoldRow = [...capHoldsRegion.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Fixture Wing"));
    assert.deepEqual([...capHoldRow?.querySelectorAll("td") ?? []].map((cell) => cell.firstElementChild?.textContent), ["$32.0M", "$33.0M"], "cap-hold values stay keyed to their player and seasons");
    const payrollRegion = host.querySelector('[role="region"][aria-label="Cap planner payroll projection"]')!;
    const minimumRow = [...payrollRegion.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Fixture Minimum"));
    assert.match(minimumRow?.textContent ?? "", /\$3\.0M/, "the row total sums the displayed ledger amounts");
    assert.doesNotMatch(minimumRow?.textContent ?? "", /\$3\.1M/, "the row total does not sum hidden pre-rounding amounts");
    assert.equal(payrollRegion.querySelector("table")?.style.width, "100%", "the ledger flexes to the available planner column");
    assert.equal(payrollRegion.querySelector("table")?.style.minWidth, "584px", "the ledger keeps its compact financial-instrument floor before horizontal scrolling");
    const signingTrigger = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("Sign a free agent"));
    assert.ok(signingTrigger, "signing workflow is present as a ledger toolbar action");
    assert.equal(signingTrigger.getAttribute("aria-expanded"), "false", "the signing workflow starts collapsed");
    await act(async () => signingTrigger.click());
    assert.equal(signingTrigger.getAttribute("aria-expanded"), "true", "the toolbar action opens the signing workflow");
    assert.ok(host.querySelector('input[placeholder="Free agent name"]'), "the signing form renders below the ledger toolbar");
    await act(async () => signingTrigger.click());
    assert.equal(signingTrigger.getAttribute("aria-expanded"), "false", "the toolbar action collapses the signing workflow");
    assert.ok(Boolean(signingTrigger.compareDocumentPosition(payrollRegion) & Node.DOCUMENT_POSITION_FOLLOWING), "signing workflow precedes the payroll reference grid");
    assert.equal(payrollRegion.querySelectorAll('span[style*="width"]').length, 0, "unscaled in-cell proportional fills are removed");
    const meter = host.querySelector('[role="meter"][aria-label*="salary cap"]');
    assert.ok(meter, "payroll meters declare the salary-cap reference");
    assert.doesNotMatch(text, /cap lines/, "the detached threshold ledger is removed");
    const firstSeasonRow = meter.parentElement?.parentElement;
    const barColumn = meter.parentElement;
    assert.match(barColumn?.textContent ?? "", /tax\s*\$200\.4M/, "the first season labels only its next decision threshold beneath the payroll bar");
    assert.doesNotMatch(barColumn?.textContent ?? "", /cap\s*\$165\.0M|apron 1\s*\$209\.0M|apron 2\s*\$221\.7M/, "non-decision threshold amounts leave the row-level label strip");
    const heroColumn = firstSeasonRow?.querySelector(".md\\:text-right");
    assert.doesNotMatch(heroColumn?.textContent ?? "", /\$165\.0M|\$200\.4M|apron/, "the hero column carries only payroll and over-cap status");
    const firstThresholdTrigger = [...host.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "luxury tax details for 2026-27");
    assert.ok(firstThresholdTrigger, "the decision threshold exposes exact line detail");
    await act(async () => {
      firstThresholdTrigger.click();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    const firstDetailText = host.ownerDocument.body.textContent ?? "";
    assert.match(firstDetailText, /salary cap\s*\$165\.0M/, "the complete threshold enumeration moves into popover detail");
    assert.match(firstDetailText, /first apron\s*\$209\.0M/, "the popover retains exact first-apron detail");
    assert.match(firstDetailText, /second apron\s*\$221\.7M/, "the popover retains exact second-apron detail");
    await act(async () => {
      firstThresholdTrigger.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.match(text, /\$198\.0M/, "the payroll figure uses the planner's standardized precision");
    assert.equal((text.match(/\$0(?![\d.])/g) ?? []).length, 1, "the shared payroll scale exposes its minimum once");
    assert.equal((text.match(/\$125M/g) ?? []).length, 0, "the compressed scale omits midpoint microcopy");
    assert.equal((text.match(/\$250\.0M/g) ?? []).length, 1, "the shared payroll scale exposes its maximum once");
    assert.match(text, /cap\s*\$176\.0M/, "the second season labels its own next decision threshold beside its rail");
    const meters = host.querySelectorAll('[role="meter"][aria-label*="salary cap"]');
    assert.doesNotMatch(meters[1]?.parentElement?.textContent ?? "", /apron 1\s*\$223\.0M|tax\s*\$214\.0M|apron 2\s*\$237\.0M/, "the second season does not repeat its non-decision threshold amounts inline");
    const secondThresholdTrigger = [...host.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "salary cap details for 2027-28");
    assert.ok(secondThresholdTrigger, "the second season decision threshold exposes exact line detail");
    await act(async () => {
      secondThresholdTrigger.click();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    const secondDetailText = host.ownerDocument.body.textContent ?? "";
    assert.match(secondDetailText, /first apron\s*\$223\.0M/, "the second season popover retains exact first-apron detail");
    assert.match(secondDetailText, /salary cap\s*\$176\.0M\s*\+\$11\.0M vs prior season/, "year-over-year deltas are demoted to popover detail");
    assert.doesNotMatch(text, /\(\+\$11\.0M\)(?! )/, "inline label strips drop the telemetry-style delta runs");
    assert.equal((text.match(/cap \$165\.0M/g) ?? []).length, 0, "non-decision line values are not annotated inline");
    assert.equal((text.match(/tax\s*\$200\.4M/g) ?? []).length, 1, "only the first row's decision threshold keeps an inline amount");
    assert.equal((text.match(/cap\s*\$176\.0M/g) ?? []).length, 1, "only the second row's decision threshold keeps an inline amount");
    await act(async () => {
      secondThresholdTrigger.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.doesNotMatch(text, /shared scale/i, "detached tactical scale furniture is removed");
    assert.ok(Boolean(meter.compareDocumentPosition(signingTrigger) & Node.DOCUMENT_POSITION_FOLLOWING), "payroll projection cards own the top band ahead of the signing workflow");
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

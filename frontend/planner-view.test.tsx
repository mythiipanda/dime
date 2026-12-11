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
    for (const label of ["Cap planner payroll projection", "Exception usage by season"]) {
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
    const capHoldsGroup = host.querySelector('[role="group"][aria-label="Cap holds by season"]')!;
    assert.ok(capHoldsGroup, "cap holds keep an accessible group label");
    assert.equal(host.querySelector('[role="region"][aria-label="Cap holds by season"]'), null, "cap holds no longer use a horizontally compressed scroll matrix");
    assert.equal(capHoldsGroup.querySelector("table"), null, "cap holds are stacked season chips rather than a clipped table");
    const capHoldsText = capHoldsGroup.textContent ?? "";
    assert.ok(capHoldsText.indexOf("2026-27") < capHoldsText.indexOf("$32.0M"), "the first cap-hold amount stays keyed to its season");
    assert.ok(capHoldsText.indexOf("2027-28") < capHoldsText.indexOf("$33.0M"), "the second cap-hold amount stays keyed to its season");
    assert.match(capHoldsText, /2026-27 total\s*\$32\.0M/, "season totals remain visible without horizontal overflow");
    const renounceTrigger = [...host.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "Renounce cap holds for Fixture Wing");
    assert.ok(renounceTrigger, "renounce actions remain keyboard-accessible from each player row");
    await act(async () => renounceTrigger.click());
    assert.match(host.ownerDocument.body.textContent ?? "", /Renounce in 2026-27/, "season-specific renounce actions stay available without cell hover");
    await act(async () => renounceTrigger.click());
    const payrollRegion = host.querySelector('[role="region"][aria-label="Cap planner payroll projection"]')!;
    const minimumRow = [...payrollRegion.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Fixture Minimum"));
    assert.match(minimumRow?.textContent ?? "", /\$3\.0M/, "the row total sums the displayed ledger amounts");
    assert.doesNotMatch(minimumRow?.textContent ?? "", /\$3\.1M/, "the row total does not sum hidden pre-rounding amounts");
    assert.equal(payrollRegion.querySelector("table")?.style.width, "100%", "the ledger flexes to the available planner column");
    assert.equal(payrollRegion.querySelector("table")?.style.minWidth, "584px", "the ledger keeps its compact financial-instrument floor before horizontal scrolling");
    const signingTrigger = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("Sign a free agent"));
    assert.ok(signingTrigger, "signing workflow is present as a planner header action");
    assert.equal(signingTrigger.getAttribute("aria-expanded"), "false", "the signing workflow starts collapsed");
    await act(async () => signingTrigger.click());
    assert.equal(signingTrigger.getAttribute("aria-expanded"), "true", "the header action opens the signing workflow");
    assert.ok(host.querySelector('input[placeholder="Free agent name"]'), "the signing form renders directly below the planner header");
    await act(async () => signingTrigger.click());
    assert.equal(signingTrigger.getAttribute("aria-expanded"), "false", "the header action collapses the signing workflow");
    assert.ok(Boolean(signingTrigger.compareDocumentPosition(payrollRegion) & Node.DOCUMENT_POSITION_FOLLOWING), "the header action precedes the payroll reference grid");
    assert.equal(payrollRegion.querySelectorAll('span[style*="width"]').length, 0, "unscaled in-cell proportional fills are removed");
    const meter = host.querySelector('[role="meter"][aria-label*="salary cap"]');
    assert.ok(meter, "payroll meters declare the salary-cap reference");
    assert.doesNotMatch(text, /cap lines/, "the detached threshold ledger is removed");
    assert.equal(host.querySelector('[aria-label="Cap, tax and apron legend"]'), null, "the redundant threshold legend is removed");
    const firstSeasonRow = meter.parentElement?.parentElement;
    const barColumn = meter.parentElement;
    for (const pattern of [/cap\s*\$165\.0M/, /tax\s*\$200\.4M/, /apron 1\s*\$209\.0M/, /apron 2\s*\$221\.7M/]) {
      assert.match(barColumn?.textContent ?? "", pattern, `the first season directly labels ${pattern}`);
    }
    assert.ok(meter.querySelectorAll('[class*="w-[3px]"]').length >= 4, "threshold and payroll markers use legible geometry");
    const heroColumn = firstSeasonRow?.querySelector(".md\\:text-right");
    assert.doesNotMatch(heroColumn?.textContent ?? "", /\$165\.0M|\$200\.4M|apron/, "the hero column carries only payroll and over-cap status");
    assert.equal([...host.querySelectorAll("button")].some((button) => (button.getAttribute("aria-label") ?? "").includes("details for 20")), false, "threshold values are stable labels rather than floating popover triggers");
    assert.match(text, /\$198\.0M/, "the payroll figure uses the planner's standardized precision");
    assert.equal((text.match(/\$0(?![\d.])/g) ?? []).length, 1, "the shared payroll scale exposes its minimum once");
    assert.equal((text.match(/\$125M/g) ?? []).length, 0, "the compressed scale omits midpoint microcopy");
    assert.equal((text.match(/\$250\.0M/g) ?? []).length, 1, "the shared payroll scale exposes its maximum once");
    const meters = host.querySelectorAll('[role="meter"][aria-label*="salary cap"]');
    const secondBarColumn = meters[1]?.parentElement;
    for (const pattern of [/cap\s*\$176\.0M/, /tax\s*\$214\.0M/, /apron 1\s*\$223\.0M/, /apron 2\s*\$237\.0M/]) {
      assert.match(secondBarColumn?.textContent ?? "", pattern, `the second season directly labels ${pattern}`);
    }
    assert.doesNotMatch(text, /vs prior season|\(\+\$11\.0M\)/, "year-over-year telemetry stays out of the threshold axis");
    assert.equal((text.match(/cap\s*\$165\.0M/g) ?? []).length, 1, "the first season cap label appears once");
    assert.equal((text.match(/tax\s*\$200\.4M/g) ?? []).length, 1, "the first season tax label appears once");
    assert.equal((text.match(/cap\s*\$176\.0M/g) ?? []).length, 1, "the second season cap label appears once");
    assert.doesNotMatch(text, /shared scale/i, "detached tactical scale furniture is removed");
    assert.ok(Boolean(signingTrigger.compareDocumentPosition(meter) & Node.DOCUMENT_POSITION_FOLLOWING), "the planner header owns the signing action ahead of the projection content");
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

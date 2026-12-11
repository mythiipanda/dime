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
  const { default: PlannerView } = await import("./components/dime/views/PlannerView");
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
      Element: dom.window.Element,
      Node: dom.window.Node,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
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
    assert.equal((text.match(/Cap, tax and apron lines aren’t available beyond 2027-28/g) ?? []).length, 1, "one explicit coverage explanation groups the beyond-coverage seasons");
    assert.ok(host.querySelector('[aria-label="About missing cap, tax and apron lines"]'), "the coverage explanation exposes an accessible popover trigger");
    assert.doesNotMatch(text, /Line math|projection coverage|Cap lines aren’t projected yet/, "backend construction vocabulary stays out of the coverage copy");
    assert.match(text, /hard-capped/);
    assert.match(text, /projected/);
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
    assert.match(exceptionsText, /\$0\.9M left/, "partially used exceptions keep fixed-tenth precision on the remainder");
    assert.doesNotMatch(exceptionsText, /\$13M|\$5M(?! left)/, "exception amounts never strip trailing zeros");
    const exceptionHeaders = [...exceptionsRegion.querySelectorAll("thead th")].map((th) => th.textContent);
    assert.deepEqual(exceptionHeaders, ["Exception", "2026-27", "2027-28"], "seasons without exception data drop out of the exceptions table");
    const payrollRegion = host.querySelector('[role="region"][aria-label="Cap planner payroll projection"]')!;
    const minimumRow = [...payrollRegion.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes("Fixture Minimum"));
    assert.match(minimumRow?.textContent ?? "", /\$3\.0M/, "the row total sums the displayed ledger amounts");
    assert.doesNotMatch(minimumRow?.textContent ?? "", /\$3\.1M/, "the row total does not sum hidden pre-rounding amounts");
    assert.equal(payrollRegion.querySelector("table")?.style.width, "584px", "the ledger keeps a fitted width instead of stretching across the page");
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
    assert.match(meter.parentElement?.textContent ?? "", /cap\s*\$165\.0M/, "the cap stays direct-labeled beside the first-season payroll rail");
    assert.doesNotMatch(meter.parentElement?.textContent ?? "", /tax\s*\$200\.4M|apron 1\s*\$209\.0M|apron 2\s*\$221\.7M/, "inactive first-season thresholds stay out of the dense inline strip");
    const firstStrip = meter.parentElement?.querySelector("[title]");
    assert.match(firstStrip?.getAttribute("title") ?? "", /apron 2 \$221\.7M/, "the complete threshold enumeration moves to hover inspect");
    assert.match(text, /\$198\.0M/, "the payroll figure uses the planner's standardized precision");
    assert.equal((text.match(/\$0(?![\d.])/g) ?? []).length, 1, "the shared payroll scale exposes its minimum once");
    assert.equal((text.match(/\$125M/g) ?? []).length, 0, "the compressed scale omits midpoint microcopy");
    assert.equal((text.match(/\$250\.0M/g) ?? []).length, 1, "the shared payroll scale exposes its maximum once");
    assert.match(text, /cap\s*\$176\.0M/, "the second season keeps its own cap-line value beside its rail");
    const meters = host.querySelectorAll('[role="meter"][aria-label*="salary cap"]');
    const secondStrip = meters[1]?.parentElement?.querySelector("[title]");
    assert.match(secondStrip?.getAttribute("title") ?? "", /apron 1 \$223\.0M/, "the second season's full enumeration includes its own first-apron value on hover");
    assert.match(secondStrip?.getAttribute("title") ?? "", /cap \$176\.0M \(\+\$11\.0M vs prior season\)/, "year-over-year deltas are demoted to the hover enumeration");
    assert.doesNotMatch(text, /\(\+\$11\.0M\)(?! )/, "inline label strips drop the telemetry-style delta runs");
    assert.doesNotMatch(meters[1]?.parentElement?.textContent ?? "", /apron 1\s*\$223\.0M/, "inactive second-season aprons stay out of the dense inline strip");
    assert.equal((text.match(/cap \$165\.0M/g) ?? []).length, 1, "line values are annotated once per season rather than repeated in a legend grid");
    assert.doesNotMatch(text, /shared scale/i, "detached tactical scale furniture is removed");
    assert.ok(Boolean(meter.compareDocumentPosition(signingTrigger) & Node.DOCUMENT_POSITION_FOLLOWING), "payroll projection cards own the top band ahead of the signing workflow");
    root.unmount();
  }
  finally {
    globalThis.fetch = originalFetch;
  }
});

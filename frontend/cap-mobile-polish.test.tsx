import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { capSheetFixture } from "./lib/capsheet-fixture";
import { CapGrid } from "./components/dime/views/cap-grid";
import LeagueCapView from "./components/dime/views/LeagueCapView";

function leaguePayload() {
  const teamRow = (team: string) => ({
    team,
    team_name: `${team} Fixture`,
    ok: true,
    payroll: 190000000,
    payroll_rank: 1,
    cap_room: -25000000,
    tax_room: 9000000,
    room_under_apron2: 30000000,
    cap_status: "over_cap",
    component_status: { status: "complete", incomplete_components: [], coverage: {} },
    exceptions: { operating_mode: "over_cap", usage_ledger_status: "missing", usage_detail: "missing", mechanisms: {} },
    active_tpes: { status: "unavailable", rows: [], count: 0, detail: "unavailable", source: "fixture" },
    expiring_contracts: {
      status: "available",
      fa_year: 2027,
      rows: [{ player: "Example Wing", fa_type: "UFA", prior_salary: 12000000, cap_hold_estimate: 18000000, money_unit: "usd" }],
      count: 1,
      type_counts: { UFA: 1 },
      known_salary_total: 12000000,
      unknown_salary_count: 0,
      true_zero: false,
      source: "fixture",
    },
    salary_proxy: { missing_inputs: [] },
    source: "fixture",
    salary_date: "2026-11-20T04:21:55Z",
  });
  return {
    ok: true,
    season: "2026-27",
    team_count: 2,
    money_unit: "usd_dollars",
    lines: { cap: 164961000, tax: 200428000, apron1: 209015000, apron2: 221686000, projected: false, exact: true, source: "fixture" },
    meta: { basis: "fixture", expiring_source: "fixture" },
    rows: [teamRow("BOS"), teamRow("MEM")],
  };
}

function installDom() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=cap" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  return dom.window.document.getElementById("root")!;
}

test("cap grid current-season header uses an occluding background accent instead of a collapsed border", async () => {
  const host = installDom();
  const root = createRoot(host);
  const seasons = ["2026-27", "2027-28"];
  try {
    await act(async () => root.render(
      <CapGrid
        sheet={capSheetFixture}
        seasons={seasons}
        includePending={false}
        yearTotals={() => null}
        optionDecision={() => undefined}
        optionToggled={() => {}}
        removedFromSeason={() => null}
        moveAdded={() => {}}
      />,
    ));
    const headers = [...host.querySelectorAll("thead th")];
    const current = headers.find((th) => th.textContent?.includes("2026-27"))!;
    assert.doesNotMatch(current.className, /border-b-2/);
    assert.doesNotMatch(current.className, /border-accent/);
    assert.match((current as HTMLElement).style.backgroundImage, /var\(--accent\)/);
    assert.match((current as HTMLElement).style.backgroundSize, /100% 2px/);
    const other = headers.find((th) => th.textContent?.includes("2027-28"))!;
    assert.match(other.className, /bg-page/);
    const playerHeader = headers[0];
    assert.match(playerHeader.className, /sticky/);
    assert.match(playerHeader.className, /z-40/);
  } finally {
    await act(async () => root.unmount());
  }
});

test("cap grid mobile scroll hint and pinned player column are present", async () => {
  const host = installDom();
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <CapGrid
        sheet={capSheetFixture}
        seasons={["2026-27"]}
        includePending={false}
        yearTotals={() => null}
        optionDecision={() => undefined}
        optionToggled={() => {}}
        removedFromSeason={() => null}
        moveAdded={() => {}}
      />,
    ));
    assert.match(host.textContent!, /Swipe sideways for all seasons/);
    const region = host.querySelector("[aria-label='Cap sheet season grid']")!;
    assert.ok(region, "scroll region exists");
    const stickyCells = [...host.querySelectorAll("tbody td")].filter((td) => td.className.includes("sticky"));
    assert.ok(stickyCells.length > 0, "pinned player column cells exist");
    assert.ok(stickyCells.every((td) => td.className.includes("bg-page")), "pinned cells are opaque");
    Object.defineProperty(region.querySelector("thead"), "offsetHeight", { value: 45 });
    Object.defineProperty(region.querySelector("thead th"), "offsetWidth", { value: 156 });
    await act(async () => { window.dispatchEvent(new window.Event("resize")); });
    const { scrollPaddingTop, scrollPaddingLeft } = (region as HTMLElement).style;
    assert.ok(parseInt(scrollPaddingTop, 10) >= 45);
    assert.ok(parseInt(scrollPaddingLeft, 10) >= 156);
    const action = region.querySelector<HTMLButtonElement>("tbody button")!;
    let scroll: ScrollIntoViewOptions | boolean | undefined;
    action.scrollIntoView = options => { scroll = options; };
    await act(async () => action.focus());
    assert.deepEqual(scroll, { block: "nearest", inline: "nearest" });
  } finally {
    await act(async () => root.unmount());
  }
});

test("league cap explorer tables expose a right-edge continuation fade for horizontal scroll", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=league" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    PopStateEvent: dom.window.PopStateEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json(leaguePayload());
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LeagueCapView />));
    const region = host.querySelector("[aria-label='League cap explorer table']")!;
    assert.ok(region, "scroll region exists");
    const wrapper = region.parentElement!;
    assert.match(wrapper.className, /relative/);
    const fades = [...wrapper.children].filter((node) => node instanceof dom.window.HTMLElement && node.className.includes("bg-gradient-to-l"));
    assert.equal(fades.length, 1, "one right-edge continuation fade wraps the league table");
    await act(async () =>
      [...host.querySelectorAll("button")].find((button) => button.textContent === "BOS")!.click(),
    );
    const expiringRegion = host.querySelector("[aria-label*='Expiring contracts']")!;
    assert.ok(expiringRegion, "expiring scroll region exists");
    const expiringWrapper = expiringRegion.parentElement!;
    const expiringFades = [...expiringWrapper.children].filter((node) => node instanceof dom.window.HTMLElement && node.className.includes("bg-gradient-to-l"));
    assert.equal(expiringFades.length, 1, "one right-edge continuation fade wraps the expiring table");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});

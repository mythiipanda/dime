import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import LeagueCapView from "./components/dime/views/LeagueCapView";

function explorerPayload() {
  return {
    ok: true,
    season: "2026-27",
    team_count: 2,
    money_unit: "usd_dollars",
    lines: {
      cap: 164961000,
      tax: 200428000,
      apron1: 209015000,
      apron2: 221686000,
      projected: false,
      exact: true,
      source: "cap_history_source_data",
    },
    meta: {
      basis: "cap_sheet_rows per team",
      expiring_source: "silver_free_agents",
    },
    rows: [
      {
        team: "BOS",
        team_name: "Boston Celtics",
        ok: true,
        payroll: 190904217,
        payroll_rank: 3,
        cap_room: -25943217,
        tax_room: 9523783,
        room_under_apron2: 30781783,
        over_tax: false,
        over_apron1: false,
        over_apron2: false,
        cap_status: "over_cap",
        component_status: {
          status: "partial",
          incomplete_components: ["dead_money"],
          coverage: {
            dead_money: {
              status: "incomplete",
              detail: "1 dead-money row(s) with unknown amounts",
            },
          },
        },
        exceptions: {
          operating_mode: "over_cap_non_taxpayer",
          usage_ledger_status: "missing",
          usage_detail: "usage ledger missing",
          mechanisms: {
            ntmle: {
              amount: 15044000,
              money_unit: "usd_dollars",
              max_years: 4,
              label: "non-taxpayer mid-level exception",
              status: "potentially_available",
              detail: "prior-use ledger missing",
              hard_cap: "first apron",
            },
            tmle: {
              amount: 6051000,
              money_unit: "usd_dollars",
              max_years: 2,
              label: "taxpayer mid-level exception",
              status: "not_available_in_mode",
              detail:
                "taxpayer MLE applies to teams operating over the tax line",
              hard_cap: "second apron",
            },
          },
        },
        active_tpes: {
          status: "unavailable",
          rows: [],
          count: 0,
          detail:
            "no warehouse table tracks active traded-player-exception inventory",
          source: "warehouse inventory absent",
        },
        expiring_contracts: {
          status: "available",
          fa_year: 2027,
          rows: [
            {
              player: "Example Wing",
              fa_type: "UFA",
              prior_salary: 12000000,
              cap_hold_estimate: 18000000,
              money_unit: "usd_dollars",
            },
          ],
          count: 1,
          type_counts: { UFA: 1 },
          known_salary_total: 12000000,
          unknown_salary_count: 0,
          true_zero: false,
          source: "silver_free_agents",
          as_of: "2026-11-20",
        },
        source: "basketball-reference contracts",
        salary_date: "2026-11-20T04:21:55Z",
        salary_proxy: { missing_inputs: ["exception_inventory_and_usage"] },
      },
      {
        team: "MEM",
        team_name: "Memphis Grizzlies",
        ok: true,
        payroll: 151000000,
        payroll_rank: 30,
        cap_room: 13961000,
        tax_room: 49428000,
        room_under_apron2: 70686000,
        over_tax: false,
        over_apron1: false,
        over_apron2: false,
        cap_status: "below_cap",
        component_status: { status: "complete", incomplete_components: [], coverage: {} },
        exceptions: {
          operating_mode: "below_cap",
          usage_ledger_status: "missing",
          usage_detail: "usage ledger missing",
          mechanisms: {
            room_exception: {
              amount: 9366000,
              money_unit: "usd_dollars",
              max_years: 3,
              label: "mid-level exception for room teams",
              status: "potentially_available",
              detail: "prior-use ledger missing",
            },
            ntmle: {
              amount: 15044000,
              money_unit: "usd_dollars",
              max_years: 4,
              label: "non-taxpayer mid-level exception",
              status: "not_available_in_mode",
              detail: "room teams use the room exception",
            },
            tmle: {
              amount: 6051000,
              money_unit: "usd_dollars",
              max_years: 2,
              label: "taxpayer mid-level exception",
              status: "not_available_in_mode",
              detail: "taxpayer MLE applies to teams operating over the tax line",
            },
          },
        },
        expiring_contracts: { status: "available", fa_year: 2027, rows: [], count: 0 },
      },
    ],
  };
}

test("League cap explorer renders honest detail and hands team context to the trade machine", async () => {
  const dom = new JSDOM("<div id='root'></div>", {
    url: "http://localhost/?tab=league",
  });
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
  globalThis.fetch = async () => Response.json(explorerPayload());
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LeagueCapView />));
    assert.match(host.textContent!, /Cap, apron and exceptions/);
    assert.match(host.textContent!, /\$165\.0M/);
    const memRow = [...host.querySelectorAll("tr")].find((row) =>
      row.textContent?.includes("MEM"),
    )!;
    assert.match(memRow.textContent!, /Room/);
    assert.match(host.querySelector("tbody td")!.className, /sticky/);
    assert.match(host.querySelector("tbody td")!.className, /bg-inherit/);
    assert.match(host.querySelector("tbody tr")!.className, /bg-surface/);
    const bos = [...host.querySelectorAll("button")].find(button => button.textContent === "BOS")!;
    const cells = bos.closest("tr")!.cells;
    assert.match(cells[2].textContent!, /^−\$/);
    assert.ok(cells[2].classList.contains("whitespace-nowrap"));
    assert.ok(cells[3].classList.contains("whitespace-nowrap"));
    bos.focus();
    await act(async () => bos.click());
    await new Promise<void>(resolve => dom.window.setTimeout(resolve));
    assert.equal(dom.window.document.activeElement, host.querySelector("aside h2"));
    assert.equal(bos.getAttribute("aria-pressed"), "true");
    assert.match(host.textContent!, /TPE inventory unavailable/);
    assert.match(host.textContent!, /Example Wing/);
    assert.match(host.textContent!, /Partial payroll composition/);
    const handoff = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Open in Trade machine"),
    )!;
    await act(async () => handoff.click());
    const destination = new URL(dom.window.location.href);
    assert.equal(destination.pathname, "/trades");
    assert.equal(destination.searchParams.has("tab"), false);
    assert.equal(
      new URL(dom.window.location.href).searchParams.get("team"),
      "BOS",
    );
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});


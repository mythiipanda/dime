import { testDom } from "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import ScenarioSimulatorView from "./components/dime/views/ScenarioSimulatorView";
import { formatMoneyCompact } from "./lib/money";
import { SelectionContext } from "./components/shell/ToolAgent";
import type { ViewContext } from "./lib/view-context";

test("money compact keeps fixed one-decimal millions, thousands below a million, sign before dollar", () => {
  assert.equal(formatMoneyCompact(15_000_000), "$15.0M");
  assert.equal(formatMoneyCompact(58_500_000), "$58.5M");
  assert.equal(formatMoneyCompact(59_000_000), "$59.0M");
  assert.equal(formatMoneyCompact(500_000), "$500K");
  assert.equal(formatMoneyCompact(450_000), "$450K");
  assert.equal(formatMoneyCompact(-45_000_000), "−$45.0M");
  assert.equal(formatMoneyCompact(-450_000), "−$450K");
});

async function type(element: Element, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set! as (this: Element, value: string) => void;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 30));
  });
}


function mockResolveFetch() {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/resolve")) {
      const query = decodeURIComponent(url.split("q=")[1] ?? "").toLowerCase();
      const players = [
        { id: 1, full_name: "Nikola Jokic", is_active: true },
        { id: 2, full_name: "Jayson Tatum", is_active: true },
        { id: 3, full_name: "Veteran Minimum", is_active: true },
      ].filter(player => player.full_name.toLowerCase().includes(query));
      return Response.json({ rows: { players } });
    }
    if (url.includes("/api/objects/obj-scenario")) {
      return Response.json({
        object_id: "obj-scenario",
        kind: "cap_scenario",
        title: "Denver scenario",
        payload: { team: "DEN", season: "2026-27", moves: [], groups: {}, surface: "scenario_simulator" },
        schema_version: 1,
        created_at: "2026-12-02T00:00:00Z",
        updated_at: "2026-12-02T00:00:00Z",
        archived: false,
        read_token: "read-token",
      });
    }
    return Response.json({ ok: true });
  };
  return previousFetch;
}

async function searchAndPick(host: Element, inputId: string, query: string, resultText: string) {
  const input = host.querySelector(`#${inputId}`)!;
  await type(input, query);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
  await act(async () => {
    [...document.querySelectorAll("button")].find(button => button.getAttribute("role") === "option" && button.textContent?.includes(resultText))!.click();
    await new Promise(resolve => setTimeout(resolve, 30));
  });
}

async function chooseMoveType(host: Element, label: string) {
  await act(async () => {
    [...host.querySelectorAll("button")].find(button => button.getAttribute("role") === "radio" && button.textContent === label)!.click();
    await new Promise(resolve => setTimeout(resolve, 30));
  });
}

function selectTrigger(host: Element, label: string) {
  return [...host.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === label)!;
}

async function chooseSelect(host: Element, label: string, value: string) {
  await act(async () => {
    selectTrigger(host, label).click();
    await new Promise(resolve => setTimeout(resolve, 40));
  });
  await act(async () => {
    [...document.querySelectorAll("button")].find(button => button.getAttribute("role") === "option" && button.textContent === value)!.click();
    await new Promise(resolve => setTimeout(resolve, 40));
  });
}

function mountHost(path: string) {
  const dom = testDom;
  dom.window.history.replaceState({}, "", path);
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  dom.window.localStorage.clear();
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  return { dom, host: dom.window.document.getElementById("root")! };
}

test("scenario simulator keeps partner state aligned when the base team changes", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = mockResolveFetch();
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    assert.equal(host.querySelectorAll("select").length, 0);
    await chooseSelect(host, "Team", "Denver Nuggets");
    await searchAndPick(host, "scenario-outgoing-search", "jokic", "Nikola Jokic");
    await searchAndPick(host, "scenario-incoming-search", "tatum", "Jayson Tatum");
    const laneGroup = host.querySelector("[aria-label='Team sends']")!;
    const laneHeader = laneGroup.firstElementChild!;
    assert.doesNotMatch(laneGroup.className, /rounded-xl|shadow|bg-surface/, "each trade lane is a flat column rather than a card nested inside the composer panel");
    assert.doesNotMatch(laneGroup.className, /\bborder\b/, "the outgoing lane carries no box chrome of its own");
    const partnerLane = host.querySelector("[aria-label='Partner sends']")!;
    assert.match(partnerLane.className, /sm:border-l/, "a single hairline rule separates the receive column from the send column on wide layouts");
    assert.doesNotMatch(partnerLane.className, /rounded-xl|shadow|bg-surface/, "the partner lane is flat rather than a nested card");
    assert.doesNotMatch(laneHeader.className, /border-b/, "the flat lane separates team row from asset slot with whitespace rather than another hairline");
    assert.ok([...laneGroup.querySelectorAll(".bg-material-inset")].every(element => element.closest("button, input, [role='textbox'], .bg-field") === element || element.className.includes("bg-field")), "the only inset tones inside a lane are its controls, never a nested well");
    assert.ok(laneHeader.querySelector("button[aria-label='Team']"), "the compact team picker sits in the lane heading");
    const outgoingComposer = laneGroup.querySelector("#scenario-outgoing-search")!;
    assert.ok(outgoingComposer, "the player composer sits directly inside the lane");
    const assetRemove = [...laneGroup.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === "Remove Nikola Jokic")!;
    assert.ok(assetRemove.compareDocumentPosition(outgoingComposer) & 4, "the asset rows sit above the composer");
    const swap = [...host.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === "Swap teams") as HTMLButtonElement;
    await act(async () => {
      swap.click();
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    assert.ok(host.querySelector("[aria-label='Team sends']")!.textContent?.includes("Jayson Tatum"), "swap preserves the transaction by moving the received player into the new team lane");
    assert.ok(host.querySelector("[aria-label='Partner sends']")!.textContent?.includes("Nikola Jokic"), "swap moves the original outgoing player into the new partner lane");
    await act(async () => {
      swap.click();
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    const outgoingBefore = host.querySelector("#scenario-outgoing-search");
    const incomingBefore = host.querySelector("#scenario-incoming-search");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move"))!.click());
    assert.doesNotMatch(host.textContent!, /Choose a different partner team/);
    assert.match(host.textContent!, /Send Nikola Jokic/);
    assert.equal(selectTrigger(host, "Partner").textContent, "Atlanta Hawks");
    assert.notEqual(host.querySelector("#scenario-outgoing-search"), outgoingBefore);
    assert.notEqual(host.querySelector("#scenario-incoming-search"), incomingBefore);
    assert.equal((host.querySelector("#scenario-outgoing-search") as HTMLInputElement).value, "");
    assert.equal((host.querySelector("#scenario-incoming-search") as HTMLInputElement).value, "");
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator initializes partner away from the team URL parameter", async () => {
  const { dom, host } = mountHost("/?tab=scenarios&team=DEN");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    assert.equal(selectTrigger(host, "Team").textContent, "Denver Nuggets");
    assert.equal(selectTrigger(host, "Partner").textContent, "Atlanta Hawks");
    await act(async () => {
      selectTrigger(host, "Partner").click();
      await new Promise(resolve => setTimeout(resolve, 40));
    });
    const partnerOptions = [...document.querySelectorAll("button")].filter(button => button.getAttribute("role") === "option").map(button => button.textContent);
    assert.equal(partnerOptions.includes("Denver Nuggets"), false);
    await act(async () => {
      [...document.querySelectorAll("button")].find(button => button.getAttribute("role") === "option" && button.textContent === "Atlanta Hawks")!.click();
      await new Promise(resolve => setTimeout(resolve, 40));
    });
  } finally {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator realigns partner after hydrating an object team", async () => {
  const { dom, host } = mountHost("/?tab=scenarios&object=obj-scenario");
  dom.window.localStorage.setItem("dime_object_token:obj-scenario", "owner-token");
  const previousFetch = mockResolveFetch();
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<ScenarioSimulatorView />);
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    assert.equal(selectTrigger(host, "Team").textContent, "Denver Nuggets");
    assert.equal(selectTrigger(host, "Partner").textContent, "Atlanta Hawks");
    await searchAndPick(host, "scenario-outgoing-search", "jokic", "Nikola Jokic");
    await searchAndPick(host, "scenario-incoming-search", "tatum", "Jayson Tatum");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move"))!.click());
    assert.doesNotMatch(host.textContent!, /Choose a different partner team/);
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});


test("scenario composer keeps the optional date collapsed and validates an incomplete move in place", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = mockResolveFetch();
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    const dateDetails = [...host.querySelectorAll("details")].find(element => element.textContent?.includes("Evaluation date"));
    assert.ok(dateDetails, "evaluation date is demoted into a collapsed control");
    assert.equal(dateDetails!.open, false);
    assert.match(dateDetails!.textContent!, /Today/);
    const dateInput = dateDetails!.querySelector("input[type='date']") as HTMLInputElement;
    assert.match(dateInput.value, /^\d{4}-\d{2}-\d{2}$/, "the date is explicitly today rather than an empty native placeholder");
    const addButton = [...host.querySelectorAll("button")].find(button => button.textContent === "Add move") as HTMLButtonElement;
    assert.equal(addButton.disabled, false, "the primary action stays live and validates on submit");
    assert.equal(addButton.dataset.variant, "accent", "the committed move action carries the single accent hierarchy");
    assert.match(addButton.className, /text-page/, "accent sizing classes cannot merge away the button foreground");
    assert.match(addButton.className, /text-ui/, "the primary action keeps its intended UI type scale");
    const moveTypeControl = host.querySelector(".ds-segmented")!;
    assert.match(moveTypeControl.className, /w-fit/, "move-type control sizes to its options rather than reading as a table header");
    assert.equal(moveTypeControl.className.includes("grid-cols"), false);
    const composerHeader = moveTypeControl.parentElement!.parentElement!;
    assert.ok(composerHeader.contains(dateDetails!), "move type and evaluation date share one compact metadata row");
    assert.match(composerHeader.className, /justify-between/, "the metadata row uses the composer width instead of leaving dead space beside move type");
    assert.doesNotMatch(host.textContent!, /Choose at least one player for the team to send\./);
    await act(async () => {
      addButton.click();
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    assert.match(host.textContent!, /Choose at least one player for the team to send\./);
    assert.match(host.textContent!, /Choose at least one player for the partner to send\./);
    assert.equal(dom.window.document.activeElement, host.querySelector("#scenario-outgoing-search"), "submit moves focus to the first field that needs input");
    const outgoingLane = host.querySelector("[aria-label='Team sends']")!;
    const incomingLane = host.querySelector("[aria-label='Partner sends']")!;
    assert.ok(outgoingLane.textContent?.includes("Boston Celtics"), "the outgoing lane carries team selection in its own heading");
    assert.ok(incomingLane.textContent?.includes("Denver Nuggets"), "the incoming lane carries partner selection in its own heading");
    assert.equal((outgoingLane.textContent!.match(/Boston Celtics/g) ?? []).length, 1, "the outgoing lane states the team identity once");
    assert.equal((incomingLane.textContent!.match(/Denver Nuggets/g) ?? []).length, 1, "the partner lane states the team identity once");
    assert.equal((outgoingLane.querySelector("input") as HTMLInputElement).placeholder, "Player to send…", "the outgoing lane keeps the trade direction legible");
    assert.equal((incomingLane.querySelector("input") as HTMLInputElement).placeholder, "Player to send…", "the incoming lane keeps the trade direction legible");
    const outgoingSearch = host.querySelector("#scenario-outgoing-search")!;
    const incomingSearch = host.querySelector("#scenario-incoming-search")!;
    const lanePair = host.querySelector("[data-trade-lanes]")!;
    assert.ok(lanePair, "the two trade lanes compose as one flat exchange");
    assert.ok(lanePair.contains(outgoingSearch), "the outgoing search lives in the exchange");
    assert.ok(lanePair.contains(incomingSearch), "the incoming search lives in the exchange");
    assert.equal(lanePair.className.includes("border"), false, "the exchange grid carries no redundant outer box around its two team columns");
    assert.equal(lanePair.className.includes("grid-cols-1"), true, "narrow layouts stack the columns at full width");
    assert.equal(lanePair.className.includes("sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"), true, "wider layouts sit the columns beside a real swap control");
    assert.equal(lanePair.className.includes("sm:items-stretch"), true, "the exchange lanes stretch as one row so their columns share the same team-row baseline");
    assert.ok([...outgoingLane.querySelectorAll(".bg-material-inset")].every(element => element.closest("button, input, [role='textbox'], .bg-field") === element || element.className.includes("bg-field")), "the only inset tones inside an empty lane are its controls, never a nested well");
    assert.equal(outgoingLane.className.includes("min-h-"), false, "an empty lane collapses to its composer instead of holding a fixed-height void");
    assert.ok(outgoingLane.contains(outgoingSearch), "the player search composes directly inside the lane");
    const outgoingSearchTrigger = outgoingSearch.closest(".bg-field")!;
    assert.ok(outgoingSearchTrigger, "the flat lane still gives the search control its own field affordance");
    assert.match(outgoingSearchTrigger.className, /rounded-control/, "the player search shares the builder control radius");
    assert.doesNotMatch(outgoingSearchTrigger.className, /rounded-full|rounded-2xl/, "the player search carries no conflicting radius classes");
    assert.match(outgoingLane.textContent!, /Team sends/, "the outgoing lane uses the team-send label pair");
    assert.match(incomingLane.textContent!, /Partner sends/, "the partner lane uses the same send point of view");
    assert.match(outgoingLane.textContent!, /Team/, "the team control keeps a visible persistent label after selection");
    assert.match(incomingLane.textContent!, /Partner/, "the partner control keeps a visible persistent label after selection");
    assert.match(outgoingLane.textContent!, /Players/, "the player field keeps a visible persistent label instead of relying on the placeholder");
    const swapSeat = [...lanePair.children].find(child => child.querySelector("[aria-label='Swap teams']"))!;
    const swap = [...host.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === "Swap teams") as HTMLButtonElement;
    assert.ok(swap, "the swap action is a keyboard-accessible control");
    assert.equal(swap.type, "button");
    assert.equal(swap.textContent, "", "the swap control is icon-forward instead of a second accent-weight pill");
    assert.equal(swap.dataset.variant, "quiet", "the swap control reads lighter than either lane control it serves");
    assert.match(swap.className, /rounded-full/, "the swap control is a compact circular reversal glyph");
    const swapSpacer = swapSeat.firstElementChild!;
    assert.match(swapSpacer.className, /invisible/, "a label-metric spacer aligns the swap glyph with the team-select row it reverses");
    assert.match(swapSpacer.className, /text-meta/, "the spacer shares the field-label metrics so alignment tracks the typography");
    await act(async () => {
      swap.click();
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    assert.equal(selectTrigger(host, "Team").textContent, "Denver Nuggets", "swap makes the partner the scenario team");
    assert.equal(selectTrigger(host, "Partner").textContent, "Boston Celtics", "swap moves the original team to the partner lane");
    await act(async () => {
      swap.click();
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    assert.equal(selectTrigger(host, "Team").textContent, "Boston Celtics");
    assert.equal(selectTrigger(host, "Partner").textContent, "Denver Nuggets");
    await act(async () => {
      dateDetails!.querySelector("summary")!.click();
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    assert.equal(dateDetails!.open, true, "the date remains editable on demand");
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator carries the displayed payroll basis and unresolved trade into Ask", async () => {
  const missing = "BOS salary matching depends on unknown salary amounts";
  const selections: (ViewContext | undefined)[] = [];
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/resolve")) {
      const query = decodeURIComponent(url.split("q=")[1] ?? "").toLowerCase();
      const players = [
        { id: 1, full_name: "Nikola Jokic", is_active: true },
        { id: 2, full_name: "Jayson Tatum", is_active: true },
      ].filter(player => player.full_name.toLowerCase().includes(query));
      return Response.json({ rows: { players } });
    }
    if (url.includes("/scenarios/simulate")) {
      const season = (name: string, payroll: number, roster: number, projected: boolean) => ({
        season: name,
        pay_before: payroll,
        pay_after: payroll,
        cap_room: -20_000_000,
        players: [{ player: "Jordan Walsh", salary: 2_406_205, option: "team" }],
        dead_money_players: [{ player: "Ron Harper Jr.", salary: null, amount_unknown: true }],
        roster_before: roster,
        roster_after: roster,
        roster_issues: [],
        hard_cap: "none",
        hard_cap_violation: null,
        exception_usage: null,
        effects: [],
        moves_in_season: 1,
        ordering_notes: [],
        lines: { cap: 154_000_000, tax: 187_000_000, apron1: 195_000_000, apron2: 207_000_000 },
        lines_projected: projected,
      });
      return Response.json({
        ok: true,
        steps: [{
          index: 0,
          kind: "trade",
          label: "trade Nikola Jokic for Jayson Tatum",
          group: null,
          move_indices: [0, 1],
          validation: { ok: true, active_hard_caps: ["first apron"] },
          projection: { ok: true, seasons: [season("2026-27", 210_000_000, 14, false), season("2027-28", 218_000_000, 13, true)], warnings: [], disclosures: [] },
          trade_legality: {
            ok: true, legal: null, possible_issues: [missing],
            rows: [{ team: "BOS", matching_ok: null }, { team: "DEN", matching_ok: true }],
          },
          notes: [],
        }],
        disclosures: [],
      });
    }
    return Response.json({ ok: true });
  };
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SelectionContext.Provider value={selection => selections.push(selection)}><ScenarioSimulatorView /></SelectionContext.Provider>));
    await searchAndPick(host, "scenario-outgoing-search", "jokic", "Nikola Jokic");
    await searchAndPick(host, "scenario-incoming-search", "tatum", "Jayson Tatum");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move"))!.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
    const matrix = host.querySelector("[aria-label='Multi-year projection']")!;
    const selected = selections.at(-1);
    assert.equal(selected?.kind, "scenario_simulator");
    assert.equal(selected?.entities.payroll_after, 210_000_000);
    assert.deepEqual(selected?.entities.evaluations, [{
      kind: "trade", move_indices: [0, 1], status: "Unresolved", issues: [], legal: null,
      possible_issues: [missing], active_hard_caps: ["first apron"],
    }]);
    const basis = String(selected?.entities.payroll_basis);
    assert.match(basis, /1 team option \(\$2,406,205\)/);
    assert.match(basis, /Dead money for Ron Harper Jr\. is unknown/);
    assert.ok(host.textContent!.includes(basis));
    assert.match(host.textContent!, /Assumes a hard cap at the first apron/);
    assert.match(matrix.textContent!, /At least ≥\$210\.0M/);
    assert.match(JSON.stringify(selected?.entities.moves), /Nikola Jokic.*Jayson Tatum/);
    assert.match(String(selected?.entities.evaluation_date), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal((matrix.textContent?.match(/Payroll/g) ?? []).length, 1);
    assert.equal(host.querySelectorAll("table tbody tr").length, 2);
    assert.equal(host.querySelectorAll("table thead th").length, 7);
    assert.match(host.textContent!, /2026-27/);
    assert.match(host.textContent!, /official lines/);
    assert.match(host.textContent!, /projected lines/);
    assert.doesNotMatch(host.textContent!, /hard-capped at the none/, "an inactive hard-cap enum does not become a false warning");
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator qualifies a clean league-baseline trade when scenario evaluation needs attention", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/resolve")) {
      const query = decodeURIComponent(url.split("q=")[1] ?? "").toLowerCase();
      const players = [
        { id: 1, full_name: "Nikola Jokic", is_active: true },
        { id: 2, full_name: "Jayson Tatum", is_active: true },
      ].filter(player => player.full_name.toLowerCase().includes(query));
      return Response.json({ rows: { players } });
    }
    if (url.includes("/scenarios/simulate")) {
      return Response.json({
        ok: true,
        steps: [{
          index: 0,
          kind: "trade",
          label: "trade Nikola Jokic for Jayson Tatum",
          group: null,
          move_indices: [0, 1],
          validation: { ok: false, errors: ["first apron hard cap prohibits the transaction"], restrictions: [], hard_cap_triggers: [] },
          projection: {
            ok: true,
            seasons: [{
              season: "2026-27",
              pay_before: 210_000_000,
              pay_after: 210_000_000,
              cap_room: -20_000_000,
              players: [],
              roster_before: 14,
              roster_after: 14,
              roster_issues: [],
              hard_cap: "",
              hard_cap_violation: null,
              exception_usage: null,
              effects: [],
              moves_in_season: 1,
              ordering_notes: [],
              lines: { cap: 154_000_000, tax: 187_000_000, apron1: 195_000_000, apron2: 207_000_000 },
              lines_projected: false,
            }],
            warnings: [],
            disclosures: [],
          },
          trade_legality: {
            ok: true,
            legal: true,
            issues: [],
            rows: [
              { team: "DEN", matching_ok: true, issues: [] },
              { team: "BOS", matching_ok: true, issues: [] },
            ],
          },
          notes: [],
        }],
        disclosures: [],
      });
    }
    return Response.json({ ok: true });
  };
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    await searchAndPick(host, "scenario-outgoing-search", "jokic", "Nikola Jokic");
    await searchAndPick(host, "scenario-incoming-search", "tatum", "Jayson Tatum");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move"))!.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
    assert.match(host.textContent!, /Needs attention/);
    assert.match(host.textContent!, /Legal at the league baseline/);
    const validationSection = host.querySelector("section[aria-label='Validation']");
    assert.ok(validationSection);
    assert.match(validationSection.textContent!, /first apron hard cap prohibits the transaction/);
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator rejects non-numeric years of service instead of serializing a silent null", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = mockResolveFetch();
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    await chooseMoveType(host, "Sign");
    const inputFor = (label: string) => [...host.querySelectorAll("label")].find(candidate => candidate.textContent?.includes(label))?.querySelector("input");
    await searchAndPick(host, "scenario-player-search", "veteran", "Veteran Minimum");
    await type(inputFor("Year-one salary")!, "4.0");
    await type(inputFor("Years of service")!, "abc");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move"))!.click());
    assert.match(host.textContent!, /Years of service must be a whole number, zero or more\./);
    assert.doesNotMatch(host.textContent!, /sign Veteran Minimum/);
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator keeps uncovered projection seasons as full rows with aligned empty metrics", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/resolve")) {
      const query = decodeURIComponent(url.split("q=")[1] ?? "").toLowerCase();
      const players = [
        { id: 1, full_name: "Nikola Jokic", is_active: true },
        { id: 2, full_name: "Jayson Tatum", is_active: true },
      ].filter(player => player.full_name.toLowerCase().includes(query));
      return Response.json({ rows: { players } });
    }
    if (url.includes("/scenarios/simulate")) {
      const season = (name: string, payroll: number, roster: number, projected: boolean, lined: boolean) => ({
        season: name,
        pay_before: payroll,
        pay_after: payroll,
        cap_room: -20_000_000,
        players: [],
        roster_before: roster,
        roster_after: roster,
        roster_issues: [],
        hard_cap: "",
        hard_cap_violation: null,
        exception_usage: null,
        effects: [],
        moves_in_season: 1,
        ordering_notes: [],
        ...(lined ? { lines: { cap: 154_000_000, tax: 187_000_000, apron1: 195_000_000, apron2: 207_000_000 }, lines_projected: projected } : {}),
      });
      return Response.json({
        ok: true,
        steps: [{
          index: 0,
          kind: "trade",
          label: "trade Nikola Jokic for Jayson Tatum",
          group: null,
          move_indices: [0, 1],
          validation: { ok: true },
          projection: { ok: true, seasons: [season("2026-27", 210_000_000, 14, false, true), season("2027-28", 218_000_000, 13, true, true), season("2028-29", 200_000_000, 12, true, false), season("2029-30", 195_000_000, 12, true, false)], warnings: [], disclosures: [] },
          trade_legality: null,
          notes: [],
        }],
        disclosures: [],
      });
    }
    return Response.json({ ok: true });
  };
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    await searchAndPick(host, "scenario-outgoing-search", "jokic", "Nikola Jokic");
    await searchAndPick(host, "scenario-incoming-search", "tatum", "Jayson Tatum");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move"))!.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
    const headers = [...host.querySelectorAll("table thead th")].map(cell => cell.textContent ?? "");
    assert.ok(headers.includes("Payroll"));
    assert.ok(headers.includes("Tax"));
    assert.ok(headers.includes("Roster"));
    assert.equal(host.querySelectorAll("table tbody tr").length, 4);
    const rowHeaders = [...host.querySelectorAll("table tbody th")].map(cell => cell.textContent ?? "");
    assert.ok(rowHeaders.some(text => text.includes("2026-27") && text.includes("official lines")));
    assert.ok(rowHeaders.some(text => text.includes("2027-28") && text.includes("projected lines")));
    assert.ok(rowHeaders.some(text => text.includes("2028-29") && text.includes("lines not projected")));
    assert.ok(rowHeaders.some(text => text.includes("2029-30") && text.includes("lines not projected")));
    const region = host.querySelector("[aria-label='Multi-year projection']")!;
    assert.equal((region.textContent!.match(/lines not projected/g) ?? []).length, 2);
    assert.match(host.textContent!, /\$200\.0M/);
    assert.match(host.textContent!, /\$195\.0M/);
    const bodyText = host.querySelector("table tbody")!.textContent!;
    assert.equal((bodyText.match(/–/g) ?? []).length, 8, "uncovered seasons keep one aligned empty marker in each financial metric cell");
    assert.doesNotMatch(host.textContent!, /Line math unavailable beyond projection coverage/);
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator labels unknown dead money amounts and duplicate roster identities", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/cap/projection")) {
      return Response.json({
        ok: true,
        seasons: [{
          season: "2026-27",
          pay_before: 150_000_000,
          pay_after: 150_000_000,
          cap_room: null,
          players: [
            { player: "Jayson Tatum", salary: 54_000_000, option: "none" },
            { player: "Ron Harper Jr.", salary: 3_200_000, option: "none" },
          ],
          roster_before: 14,
          roster_after: 14,
          roster_issues: [],
          hard_cap: "none",
          hard_cap_violation: null,
          exception_usage: null,
          effects: [],
          moves_in_season: 0,
          ordering_notes: [],
          lines: { cap: 141_000_000, tax: 171_000_000, apron1: 179_000_000, apron2: 189_000_000 },
          lines_projected: false,
          dead_money_players: [
            { player: "Ron Harper Jr.", salary: null, amount_unknown: true, basis: "partial guarantee" },
            { player: "Old Stretch", salary: 2_100_000 },
          ],
        }],
        errors: [],
        warnings: [],
        disclosures: [],
      });
    }
    return Response.json({ ok: true });
  };
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<ScenarioSimulatorView />);
      await new Promise(resolve => setTimeout(resolve, 120));
    });
    assert.match(host.textContent!, /\$54\.0M/);
    assert.match(host.textContent!, /\$3\.2M/);
    assert.match(host.textContent!, /Dead money/);
    assert.match(host.textContent!, /amount unknown, partial guarantee/);
    assert.match(host.textContent!, /also on active roster/);
    assert.match(host.textContent!, /Old Stretch/);
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("first-run cap position composes payroll concentration and a landmark-anchored cap-line scale", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/cap/projection")) {
      return Response.json({
        ok: true,
        seasons: [{
          season: "2026-27",
          pay_before: 190_000_000,
          pay_after: 190_000_000,
          cap_room: null,
          players: [
            { player: "Jayson Tatum", salary: 54_000_000, option: "none" },
            { player: "Jaylen Brown", salary: 49_000_000, option: "none" },
            { player: "Jrue Holiday", salary: 30_000_000, option: "none" },
            { player: "Kristaps Porzingis", salary: 29_000_000, option: "none" },
            { player: "Derrick White", salary: 28_000_000, option: "none" },
            { player: "Sam Hauser", salary: 10_000_000, option: "none" },
          ],
          roster_before: 14,
          roster_after: 14,
          roster_issues: [],
          hard_cap: "none",
          hard_cap_violation: null,
          exception_usage: null,
          effects: [],
          moves_in_season: 0,
          ordering_notes: [],
          lines: { cap: 154_000_000, tax: 187_000_000, apron1: 195_000_000, apron2: 207_000_000 },
          lines_projected: false,
          cap_hold_details: [],
          dead_money_players: [],
        }, {
          season: "2027-28",
          pay_before: 198_000_000,
          pay_after: 198_000_000,
          cap_room: null,
          players: [],
          roster_before: 13,
          roster_after: 13,
          roster_issues: [],
          hard_cap: "none",
          hard_cap_violation: null,
          exception_usage: null,
          effects: [],
          moves_in_season: 0,
          ordering_notes: [],
          lines: { cap: 160_000_000, tax: 198_000_000, apron1: 212_000_000, apron2: 224_000_000 },
          lines_projected: true,
          cap_hold_details: [],
          dead_money_players: [],
        }],
        errors: [],
        warnings: [],
        disclosures: [],
      });
    }
    return Response.json({ ok: true });
  };
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<ScenarioSimulatorView />);
      await new Promise(resolve => setTimeout(resolve, 120));
    });
    assert.match(host.textContent!, /Payroll concentration/);
    const restingComposition = host.querySelector("section[aria-labelledby='scenario-resting-title']")!;
    assert.doesNotMatch(restingComposition.className, /min-h-\[calc\(100dvh/, "the resting composition sizes to its content instead of forcing a viewport-height void");
    assert.doesNotMatch(restingComposition.className, /grid/, "the resting composition is a horizontal stack, not a stretched column grid that opens a dead void beside the builder");
    assert.ok(restingComposition.className.includes("mx-auto") && restingComposition.className.includes("max-w-"), "the resting composition caps its working measure instead of stretching the full surface width");
    assert.ok(!restingComposition.className.includes("my-auto"), "the working instrument starts at the page top instead of floating as a vertically centered hero");
    assert.match(host.querySelector("#scenario-resting-title")!.className, /ds-page-title/, "the resting builder carries a real page-title hierarchy instead of a meta-scale ordinal");
    assert.equal(host.querySelector("#scenario-resting-title")!.tagName, "H1", "the visible builder title is the document heading rather than a hidden duplicate");
    const baselineStrip = restingComposition.querySelector("aside")!;
    assert.ok(baselineStrip.className.includes("bg-material-inset"), "the baseline strip fills the composition width as an inset band instead of a floating card");
    assert.ok(restingComposition.compareDocumentPosition(baselineStrip) & Node.DOCUMENT_POSITION_FOLLOWING, "the baseline strip sits beneath the builder so neither column can stretch a void into the other");
    const baselineFacts = baselineStrip.querySelector("p")!;
    assert.match(baselineFacts.textContent!, /14 players/, "the resting strip compresses baseline context into small facts");
    assert.doesNotMatch(baselineFacts.textContent!, /\$190\.0M|\$3\.0M over/, "the facts row defers payroll and margin to the visible scale caption instead of stating them twice");
    assert.match(baselineFacts.className, /flex-wrap/, "baseline facts wrap as complete units instead of dangling separators on narrow widths");
    assert.ok([...baselineFacts.querySelectorAll("span")].every(fact => fact.className.includes("whitespace-nowrap")), "each baseline fact stays on one line when the strip wraps");
    assert.doesNotMatch(baselineStrip.textContent!, /Over the tax|Room to tax/, "the visible strip keeps one canonical margin readout instead of duplicating it as a side fact");
    assert.doesNotMatch(baselineStrip.textContent!, /Next payroll|Next tax margin/, "forward seasons read inside the trajectory table instead of floating as detached eyebrow facts");
    const restingTrajectory = baselineStrip.querySelector("section[aria-label='Payroll trajectory before moves']")!;
    assert.ok(restingTrajectory, "the payroll trajectory remains available as baseline evidence");
    assert.match(restingTrajectory.textContent!, /2027-28\$198\.0M/, "the trajectory rows carry each forward season's payroll in place");
    assert.doesNotMatch(restingTrajectory.textContent!, /2026-27\$190\.0M/, "the current season stays in the starting-position cluster instead of repeating inside the forward-season table");
    assert.match(restingTrajectory.textContent!, /\$0\s*even/, "an exact line match is even rather than falsely below the line");
    const ledgerSection = baselineStrip.querySelector("section[aria-label='Roster ledger before moves']")!;
    assert.ok(ledgerSection, "the roster ledger remains available as baseline evidence");
    assert.match(ledgerSection.textContent!, /Jayson Tatum/, "real roster rows fill the baseline detail");
    assert.match(ledgerSection.textContent!, /Show 1 more rows/, "long ledgers compress behind a local row-count disclosure");
    assert.equal([...baselineStrip.querySelectorAll("details")].some(element => element.querySelector("summary")?.textContent?.includes("Baseline detail")), false, "baseline evidence no longer hides behind one whisper-quiet disclosure in the resting state");
    assert.equal(restingTrajectory.closest("details"), null, "the payroll trajectory is visible by default so the idle canvas teaches the cap position");
    assert.equal(ledgerSection.closest("details"), null, "the roster ledger leads with real rows instead of hiding every row behind a disclosure");
    const distribution = host.querySelector("section[aria-label='Payroll concentration']")!;
    assert.ok(distribution, "distribution is a titled, labelled section");
    assert.equal(distribution.closest("details"), null, "payroll concentration is visible by default in the resting composition");
    assert.equal(baselineStrip.querySelector("section[aria-label='Cap lines before moves']")!.closest("details"), null, "the cap-line scale is visible by default in the resting composition");
    assert.ok(restingComposition.compareDocumentPosition(restingTrajectory) & Node.DOCUMENT_POSITION_FOLLOWING, "the revealed baseline evidence fills the resting composition beneath the builder form");
    const rowGrid = distribution.querySelector("ul")!;
    assert.match(rowGrid.className, /w-full/, "the ranked meter composition uses the panel width so no dead channel opens beside the bars");
    assert.doesNotMatch(rowGrid.className, /max-w-/, "the meter rows are not narrower than the section head they sit under");
    assert.match(rowGrid.className, /minmax\(4rem,1fr\)/, "narrow layouts keep a flexible meter column beside each value");
    assert.match(rowGrid.className, /sm:grid-cols-\[minmax\(5rem,9\.5rem\)_minmax\(7rem,1fr\)_max-content\]/, "wider layouts cap the meter so values stay attached to their rows");
    assert.match(distribution.textContent!, /0%30%of payroll/, "the shared scale carries explicit endpoints fitted to the largest share");
    assert.match(distribution.textContent!, /28\.4%/, "rows direct-label payroll share");
    assert.match(distribution.textContent!, /\$54\.0M/, "rows keep the dollar value beside the share");
    assert.doesNotMatch(host.textContent!, /Ordered moves/, "the zero-move composer is the empty state rather than a hollow destination panel");
    assert.doesNotMatch(host.textContent!, /No moves yet\. Add the first one above\./);
    assert.equal((host.textContent!.match(/three moves/g) ?? []).length, 1, "the sequence capacity is stated once in the composed first run");
    assert.doesNotMatch(host.textContent!, /Distance to tax/, "the scale no longer carries a competing heading");
    assert.match(host.textContent!, /\$3\.0M over/, "the tax gap remains the cap position's primary numeric read");
    const trajectoryRegion = host.querySelector("[aria-label='Baseline payroll trajectory']")!;
    const taxMarginCell = [...trajectoryRegion.querySelectorAll("tbody tr")][0].querySelectorAll("td")[1];
    assert.match(taxMarginCell.querySelector("span")!.className, /whitespace-nowrap/, "trajectory margins never wrap their numeric value and qualifier into ragged lines");
    assert.match(taxMarginCell.className, /px-2/, "numeric trajectory columns carry explicit gutters");
    assert.equal(host.querySelector("[data-payroll-scale-label]"), null, "the scale carries no floating payroll label detached from the marker position");
    assert.equal((baselineStrip.textContent!.match(/\$190\.0M/g) ?? []).length, 1, "the resting strip states payroll once across facts and scale");
    assert.match(host.textContent!, /Cap \$154\.0M/, "the salary cap position is direct-labeled with its value");
    assert.match(host.textContent!, /Tax \$187\.0M/, "the tax position is direct-labeled with its value");
    assert.match(host.textContent!, /Apron 1 \$195\.0M/, "the first apron position is direct-labeled with its value");
    assert.match(host.textContent!, /Apron 2 \$207\.0M/, "the second apron position is direct-labeled with its value");
    const scaleRegion = host.querySelector("[role='img'][aria-label*='luxury tax']")!;
    assert.ok(scaleRegion, "scale is present with an accessible summary");
    assert.equal(scaleRegion.querySelector("svg"), null, "scale does not need leader-line machinery");
    assert.doesNotMatch(scaleRegion.textContent!, /\$190\.0M/, "the axis does not repeat the payroll hero value");
    const tickElements = [...scaleRegion.querySelectorAll("span")].filter(element => element.className.includes("w-[3px]") && element.style.backgroundColor);
    const tickPositions = tickElements.map(element => Number.parseFloat(element.style.left));
    assert.equal(tickPositions.length, 4, "every cap-system landmark remains on the scale");
    assert.ok(tickElements.every(element => element.className.includes("h-[13px]")), "threshold ticks carry enough height to read as instrument marks");
    const zoneSegments = [...scaleRegion.querySelectorAll("span")].filter(element => element.style.width.endsWith("%") && element.style.backgroundColor.includes("color-mix"));
    assert.ok(zoneSegments.length >= 4, "cap, tax and apron zones are encoded on the track itself");
    assert.ok(Math.min(...tickPositions) < 10, "the salary cap anchors the left end of the scale");
    assert.ok(Math.max(...tickPositions) > 90, "the second apron anchors the right end of the scale");
    const needle = scaleRegion.querySelector("[data-payroll-needle]")!;
    assert.ok(needle, "payroll carries one dominant needle marker");
    assert.ok(needle.className.includes("inset-y-0"), "the payroll needle spans the full scale height as the dominant element");
    assert.ok(needle.className.includes("w-[5px]"), "the payroll needle is wider than any threshold tick");
    assert.equal(scaleRegion.querySelector(".size-\\[9px\\]"), null, "the payroll marker no longer mimics a draggable slider thumb");
    assert.ok(zoneSegments.every(segment => tickPositions.some(position => Math.abs(position - Number.parseFloat(segment.style.left)) < 0.5)), "zone bands begin at cap-system landmarks rather than imitating slider progress from the payroll needle");
    assert.match(baselineStrip.textContent!, /Tax \$187\.0M/, "the stable threshold legend states the tax line exactly");
    const marginCaption = baselineStrip.querySelector("[data-payroll-margin]")!;
    assert.equal(marginCaption.textContent, "$190.0M$3.0M over the tax", "payroll and its nearest-line margin travel together in the scale caption");
    assert.ok(marginCaption instanceof HTMLElement && !marginCaption.style.left && !marginCaption.style.right, "the payroll caption is a deliberate typographic element rather than a positioned tooltip");
    assert.doesNotMatch(marginCaption.innerHTML, /rounded-lg|border-line|shadow-hairline|bg-surface/, "the payroll caption wears no floating-tooltip chrome");
    assert.match(marginCaption.querySelector("span")!.className, /ds-data-hero/, "the payroll figure reads as a data-hero value");
    const scaleBar = baselineStrip.querySelector("[role='img']")!;
    assert.ok(marginCaption.compareDocumentPosition(scaleBar) & Node.DOCUMENT_POSITION_FOLLOWING, "the caption sits above the bar it headlines");
    const positionedLabels = [...baselineStrip.querySelectorAll("span")].filter(element => element.className.includes("absolute") && /^(Cap|Tax|Apron)/.test(element.textContent ?? "") && element.style.left.endsWith("%"));
    assert.equal(positionedLabels.length, 4, "each cap-system landmark is direct-labeled once at its own axis position");
    for (const label of positionedLabels) {
      const tickPosition = tickPositions.reduce((closest, candidate) => Math.abs(candidate - Number.parseFloat(label.style.left)) < Math.abs(closest - Number.parseFloat(label.style.left)) ? candidate : closest, tickPositions[0]);
      assert.ok(Math.abs(Number.parseFloat(label.style.left) - tickPosition) < 0.5, `the ${label.textContent} label anchors to its tick position instead of floating in a detached legend row`);
    }
    const legendRow = [...baselineStrip.querySelectorAll("span")].find(element => element.className.includes("flex-wrap") && /Cap\s*\$/.test(element.textContent ?? "") && !element.className.includes("absolute"));
    assert.equal(legendRow, undefined, "threshold values no longer read in a left-packed legend row detached from the positions they describe");
    assert.equal(tickElements.length, 4, "the colored ticks stay on the scale so the positioned labels resolve to their marks");
    const trajectoryHeaders = [...trajectoryRegion.querySelectorAll("thead th")].map(cell => cell.textContent ?? "");
    assert.ok(trajectoryHeaders.includes("vs. tax"), "the tax column header names the margin the cells carry");
    assert.ok(trajectoryHeaders.includes("vs. apron 1"), "the apron column header names the margin the cells carry");
    assert.ok(!trajectoryHeaders.includes("Tax"), "bare threshold names no longer head margin columns");
    assert.doesNotMatch(trajectoryRegion.textContent!, /official lines/, "official lines are the unmarked default rather than repeated shorthand");
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("resting scenarios surface lists saved scenarios as a way back into prior work", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const project = { id: "a".repeat(32), name: "Boston", member_object_ids: ["obj-live"], member_thread_ids: [], created_at: "", updated_at: "" };
  const other = { ...project, id: "b".repeat(32), name: "Elsewhere", member_object_ids: ["obj-elsewhere"] };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/api/objects?")) {
      return Response.json({
        objects: [
          { object_id: "obj-live", kind: "cap_scenario", title: "BOS multi-move scenario, 2026-27", created_at: "2026-12-01T00:00:00Z", updated_at: new Date(2026, 11, 2, 12).toISOString(), archived: false },
          { object_id: "obj-archived", kind: "cap_scenario", title: "DEN multi-move scenario, 2026-27", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", archived: true },
          { object_id: "obj-elsewhere", kind: "cap_scenario", title: "Alternative plan", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-03T00:00:00Z", archived: false },
          { object_id: "obj-custom", kind: "cap_scenario", title: "forked scenario copy", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-03T00:00:00Z", archived: false },
        ],
      });
    }
    return Response.json({ ok: true });
  };
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<ScenarioSimulatorView project={project} projects={[project, other]} />);
      await new Promise(resolve => setTimeout(resolve, 150));
    });
    const rail = host.querySelector("section[aria-label='Your scenarios']")!;
    assert.ok(rail, "the resting surface offers a way back into prior scenarios");
    const bostonRow = [...rail.querySelectorAll("a")].find(link => link.textContent?.includes("Boston Celtics"))!;
    assert.doesNotMatch(rail.textContent!, /Alternative plan/);
    assert.equal(new URL(bostonRow.href).searchParams.get("project"), project.id);
    assert.ok(bostonRow, "a saved scenario row names its team in plain language");
    assert.match(bostonRow.textContent!, /2026-27/, "the row carries the scenario season");
    assert.match(bostonRow.textContent!, /Dec 2/, "the row carries the last-saved date");
    assert.equal(new URL(bostonRow.href, "https://x.test").searchParams.get("object"), "obj-live", "the row links back into the saved scenario");
    assert.equal([...rail.querySelectorAll("a")].some(link => link.textContent?.includes("Denver")), false, "archived scenarios stay out of the rail");
    assert.ok([...rail.querySelectorAll("a")].some(link => link.textContent?.includes("forked scenario copy")), "titles outside the canonical format still render verbatim");
    assert.doesNotMatch(rail.textContent!, /multi-move scenario/, "the row copy drops the repeated machine-generated title filler");
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("resting scenarios surface stays honest when no prior scenarios exist", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("/api/objects?")) return Response.json({ objects: [] });
    return Response.json({ ok: true });
  };
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<ScenarioSimulatorView />);
      await new Promise(resolve => setTimeout(resolve, 150));
    });
    assert.equal(host.querySelector("section[aria-label='Your scenarios']"), null, "a first-time user sees no hollow rail or fabricated rows");
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});
test("opening a saved scenario is read-only until an edit, and a failed edit blocks sharing and closing", async () => {
  const { dom, host } = mountHost("/scenarios?object=obj-boston");
  const object = {
    object_id: "obj-boston", kind: "cap_scenario", read_token: "read", title: "Boston",
    payload: {
      team: "BOS", season: "2026-27", surface: "scenario_simulator", groups: { t: { partner: "DEN" } },
      moves: [{ kind: "trade_out", player: "Derrick White", group: "t" }, { kind: "trade_in", player: "Aaron Gordon", group: "t" }],
    },
  };
  dom.window.localStorage.setItem("dime_object_token:obj-boston", "owner");
  const writes: unknown[] = [];
  const before = globalThis.fetch;
  let fail = true;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/objects/obj-boston")) {
      if (init?.method === "PATCH") {
        writes.push(JSON.parse(String(init.body)));
        if (fail) return new Response(null, { status: 503 });
      }
      return Response.json(object);
    }
    return Response.json({ ok: true, steps: [] });
  };
  const root = createRoot(host);
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label)!;
  async function close() {
    const saves: Promise<boolean>[] = [];
    dom.window.dispatchEvent(new dom.window.CustomEvent("dime:prepare-close", {
      detail: { waitUntil: (save: Promise<boolean>) => saves.push(save) },
    }));
    return Promise.all(saves);
  }
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
    assert.ok(button("Edit"));
    assert.equal(writes.length, 0);
    await act(async () => button("Edit").click());
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    assert.equal(selectTrigger(host, "Partner").textContent, "Denver Nuggets");
    assert.equal(selectTrigger(host, "Team"), undefined, "an existing roster always belongs to the same team");
    assert.equal(host.querySelector('[aria-label="Swap teams"]'), null);
    await chooseSelect(host, "Partner", "Atlanta Hawks");
    await act(async () => button("Cancel").click());
    assert.deepEqual(await close(), []);
    assert.equal(writes.length, 0);
    await act(async () => button("Edit").click());
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    assert.equal(selectTrigger(host, "Partner").textContent, "Denver Nuggets");
    await chooseSelect(host, "Partner", "Atlanta Hawks");
    await act(async () => button("Save changes").click());
    assert.ok(button("Share").disabled);
    await act(async () => assert.deepEqual(await close(), [false]));
    assert.equal(writes.length, 1);
    assert.ok(button("Share").disabled);
    assert.deepEqual(await close(), [false]);
    assert.equal(writes.length, 1);
    fail = false;
    await act(async () => button("Retry").click());
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1], writes[0]);
    const { payload } = writes[0] as { payload: typeof object.payload };
    assert.equal(payload.moves.length, 2);
    assert.deepEqual(payload.moves.map(move => move.player), ["Derrick White", "Aaron Gordon"]);
    assert.deepEqual(Object.values(payload.groups), [{ partner: "ATL" }]);
    assert.equal(button("Share").disabled, false);
    assert.deepEqual(await close(), []);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = before;
    dom.window.document.body.innerHTML = "";
  }
});

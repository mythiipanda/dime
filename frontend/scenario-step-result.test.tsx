import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JSDOM } from "jsdom";
import type { SimulationStep } from "./lib/scenario-simulator";

function seasonFixture(overrides: Record<string, unknown> = {}) {
  return {
    season: "2026-27",
    pay_before: 190000000,
    pay_after: 191000000,
    cap_room: -26000000,
    players: [],
    roster_before: 14,
    roster_after: 14,
    roster_issues: [],
    hard_cap: "",
    hard_cap_violation: null,
    exception_usage: [],
    effects: [],
    moves_in_season: 1,
    ordering_notes: [],
    lines: { cap: 164961000, tax: 200428000, apron1: 209015000, apron2: 221686000 },
    lines_projected: false,
    ...overrides,
  };
}

function stepFixture(overrides: Record<string, unknown> = {}): SimulationStep {
  return {
    index: 0,
    kind: "trade",
    label: "trade Outgoing for Incoming",
    group: "g1",
    move_indices: [0, 1],
    validation: { ok: true, errors: [], restrictions: [], hard_cap_triggers: [] },
    projection: { ok: true, seasons: [seasonFixture()], errors: [], warnings: [], disclosures: [] },
    trade_legality: {
      ok: true,
      legal: true,
      issues: [],
      rows: [
        { team: "BOS", matching_ok: true, issues: [] },
        { team: "DEN", matching_ok: true, issues: [] },
      ],
      evaluation_scope: "league_baseline_at_evaluation_date",
    },
    notes: [],
    ...overrides,
  } as unknown as SimulationStep;
}

async function renderStep(step: SimulationStep) {
  const { default: ScenarioStepResult } = await import("./components/dime/ScenarioStepResult");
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
  const root: Root = createRoot(host);
  await act(async () => root.render(<ScenarioStepResult step={step} />));
  return { host, root };
}

test("a prohibited trade surfaces evaluator issues and never earns a green evaluated badge", async () => {
  const step = stepFixture({
    projection: { ok: false, error: "warehouse unavailable" },
    trade_legality: {
      ok: true,
      legal: false,
      issues: ["BOS takes back too much under the standard matching rule"],
      rows: [{ team: "BOS", matching_ok: false, issues: ["too much incoming"] }],
    },
  });
  const { host, root } = await renderStep(step);
  const text = host.textContent ?? "";
  assert.match(text, /needs attention/);
  assert.equal([...host.querySelectorAll("span")].some(node => node.textContent === "evaluated"), false);
  assert.match(text, /Trade evaluator: prohibited or incomplete at the league baseline/);
  assert.match(text, /BOS takes back too much/);
  assert.match(text, /earlier scenario moves are not included/);
  assert.match(text, /warehouse unavailable/);
  assert.match(text, /Multi-year projection unavailable/);
  const badge = [...host.querySelectorAll("span")].find(node => node.textContent === "needs attention");
  assert.ok(badge?.className.includes("text-red"));
  act(() => root.unmount());
});

test("an incomplete trade construction is red even without validation or projection errors", async () => {
  const step = stepFixture({
    validation: { ok: true, errors: [], restrictions: [], hard_cap_triggers: [] },
    trade_legality: { ok: false, error: "full two-team legality needs the partner team's three-letter abbreviation" },
  });
  const { host, root } = await renderStep(step);
  assert.match(host.textContent ?? "", /needs attention/);
  assert.equal([...host.querySelectorAll("span")].some(node => node.textContent === "evaluated"), false);
  assert.match(host.textContent ?? "", /partner team's three-letter abbreviation/);
  act(() => root.unmount());
});

test("malformed projection seasons render honest unavailable values without crashing", async () => {
  const step = stepFixture({
    projection: { ok: true, seasons: [{ season: "2026-27", lines: null }], errors: [], warnings: "bad-shape" },
  });
  const { host, root } = await renderStep(step);
  const text = host.textContent ?? "";
  assert.match(text, /2026-27/);
  assert.match(text, /unavailable/);
  assert.match(text, /lines unavailable/);
  assert.match(text, /needs attention/);
  assert.equal([...host.querySelectorAll("span")].some(node => node.textContent === "evaluated"), false);
  act(() => root.unmount());
});

test("mixed valid and malformed projection rows force attention instead of a green badge", async () => {
  const step = stepFixture({
    projection: { ok: true, seasons: [seasonFixture(), null, "malformed-row"], errors: [], warnings: [], disclosures: [] },
  });
  const { host, root } = await renderStep(step);
  assert.match(host.textContent ?? "", /needs attention/);
  assert.equal([...host.querySelectorAll("span")].some(node => node.textContent === "evaluated"), false);
  act(() => root.unmount());
});

test("warehouse-truncated projections force attention and surface projection disclosures", async () => {
  const truncated = ["2028-29", "2029-30"];
  const step = stepFixture({
    projection: {
      ok: true,
      seasons: [seasonFixture(), seasonFixture({ season: "2027-28" })],
      errors: [],
      warnings: [],
      disclosures: ["seasons beyond warehouse salary coverage are excluded: 2028-29, 2029-30"],
      meta: {
        requested_seasons: ["2026-27", "2027-28", ...truncated],
        horizon_seasons: ["2026-27", "2027-28"],
        truncated_seasons: truncated,
      },
    },
  });
  const { host, root } = await renderStep(step);
  const text = host.textContent ?? "";
  assert.match(text, /needs attention/);
  assert.equal([...host.querySelectorAll("span")].some(node => node.textContent === "evaluated"), false);
  assert.match(text, /Projection method disclosures/);
  assert.match(text, /seasons beyond warehouse salary coverage are excluded: 2028-29, 2029-30/);
  act(() => root.unmount());
});

test("a clean legal trade with complete projections keeps the evaluated badge green", async () => {
  const { host, root } = await renderStep(stepFixture());
  assert.match(host.textContent ?? "", /Trade evaluator: legal at the league baseline/);
  const badge = [...host.querySelectorAll("span")].find(node => node.textContent === "evaluated");
  assert.ok(badge?.className.includes("text-green"));
  act(() => root.unmount());
});

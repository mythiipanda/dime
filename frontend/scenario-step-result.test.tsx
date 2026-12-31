import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import type { SimulationStep } from "./lib/scenario-simulator";
import { reviewStep } from "./lib/scenario-step-results";
import ScenarioEvaluationCard from "./components/dime/views/scenario-evaluation";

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

function renderStep(overrides: Record<string, unknown> = {}) {
  const host = document.createElement("div");
  const step = stepFixture(overrides);
  host.innerHTML = renderToStaticMarkup(<ScenarioEvaluationCard step={step} review={reviewStep(step)} playerIds={{}} />);
  const status = host.querySelector("section[aria-label='Validation'] > div p")!;
  return { text: host.textContent!, status, validation: host.querySelector("section[aria-label='Validation']")!.textContent! };
}

test("the live trade view preserves a blocked deal and the failing projection", () => {
  const { text, status } = renderStep({
    projection: { ok: false, error: "warehouse unavailable" },
    trade_legality: {
      ok: true, legal: false, issues: ["BOS takes back too much under the standard matching rule"],
      rows: [{ team: "BOS", matching_ok: false, issues: ["too much incoming"] }],
    },
  });
  assert.equal(status.textContent, "Blocked");
  assert.match(status.className, /text-red/);
  assert.match(text, /BOS takes back too much/);
  assert.match(text, /earlier scenario moves are not included/i);
  assert.match(text, /warehouse unavailable/);
  assert.match(text, /Multi-year projection unavailable/);
});

test("an incomplete trade preserves the evaluator error without inventing a prohibition", () => {
  const { text, status } = renderStep({
    trade_legality: { ok: false, error: "full two-team legality needs the partner team's three-letter abbreviation" },
  });
  assert.equal(status.textContent, "Needs attention");
  assert.match(text, /partner team's three-letter abbreviation/);
  assert.doesNotMatch(text, /Prohibited|Blocked/);
});

test("a missing metric, corrupt row or truncated horizon prevents a complete verdict", () => {
  for (const seasons of [[{ season: "2026-27", lines: null }], [seasonFixture(), null, "malformed-row"]]) {
    const { text, status } = renderStep({ projection: { ok: true, seasons, errors: [], warnings: "bad-shape" } });
    assert.match(text, /2026-27/);
    assert.equal(status.textContent, "Needs attention");
    assert.match(text, /incomplete season data/i);
    assert.doesNotMatch(text, /NaN|undefined/);
  }
  const { text, status } = renderStep({ projection: {
    ok: true, seasons: [seasonFixture()], errors: [], warnings: [],
    disclosures: ["Seasons beyond warehouse salary coverage are excluded."],
    meta: { truncated_seasons: ["2028-29", "2029-30"] },
  } });
  assert.equal(status.textContent, "Needs attention");
  assert.match(text, /2028-29, 2029-30/);
  assert.match(text, /Seasons beyond warehouse salary coverage/);
});

test("unknown matching preserves both teams, identifies the missing evidence and stays distinct from a failure", () => {
  const missing = "BOS salary matching depends on unknown salary amounts";
  const { text, status, validation } = renderStep({
    trade_legality: {
      ok: true, legal: null, issues: [], possible_issues: [missing],
      rows: [{ team: "BOS", matching_ok: null, possible_issues: [missing] }, { team: "DEN", matching_ok: true }],
    },
  });
  assert.equal(status.textContent, "Unresolved");
  assert.equal(validation.split(missing).length, 2);
  assert.match(text, /BOS: salary matching unresolved/);
  assert.match(text, /DEN: salary matching passes/);
  assert.doesNotMatch(text, /matching fails|prohibited/i);
});

test("a complete baseline trade remains green when only later-year roster slots and cap lines are open", () => {
  const future = seasonFixture({
    season: "2028-29", roster_after: 11, roster_issues: ["roster would be 11 players - must be at 14 within two weeks"],
    lines: null, coverage_status: "beyond_coverage", cap_room: null,
  });
  const { text, status, validation } = renderStep({
    projection: { ok: true, seasons: [seasonFixture(), future], errors: [] },
  });
  assert.match(text, /Legal at the league baseline/);
  assert.equal(status.textContent, "Evaluated");
  assert.match(status.className, /text-green/);
  assert.doesNotMatch(validation, /violation|roster/i);
  assert.doesNotMatch(text, /two weeks/);
  assert.match(text, /future roster/i);
  assert.match(text, /lines not projected/);
});

test("a signing explains the current cap blocker even when the hypothetical projection is complete", () => {
  const reason = "Insufficient cap room for this signing";
  const { text, status, validation } = renderStep({
    kind: "signing", trade_legality: null, label: "sign Chris Paul",
    validation: {
      ok: true, includes_illegal_moves: true, issues: [reason], blocking_issues: [reason],
      restrictions: [{ threshold: "apron", status: "trigger", rule: "Trading cash triggers a hard cap" }],
    },
  });
  assert.equal(status.textContent, "Blocked");
  assert.equal(validation.split(reason).length, 2);
  assert.doesNotMatch(validation, /Trading cash/);
  assert.match(text, /Conditional rules/);
});

test("current roster follow-ups count once and a failed projection never presents an unchanged payroll", () => {
  const note = "The roster would have 13 players";
  const { validation, status } = renderStep({
    kind: "waive", trade_legality: null, label: "waive player",
    validation: { ok: true, issues: [note], roster_issues: [note] },
    projection: { ok: true, seasons: [seasonFixture({ roster_issues: [note] })], errors: [] },
  });
  assert.equal(validation.split(note).length, 2);
  assert.equal(status.textContent, "Needs attention");
  const rejected = renderStep({
    kind: "signing", trade_legality: null,
    projection: { ok: true, seasons: [seasonFixture()], errors: [{ move: "0", error: "Already under contract" }] },
  });
  assert.match(rejected.text, /Already under contract/);
  assert.doesNotMatch(rejected.text, /191\.0M/);
});

test("an extension projects future salary without claiming current-year validation", () => {
  const { status, text } = renderStep({
    kind: "extension", label: "extend Derrick White", trade_legality: null, validation: null,
    projection: { ok: true, seasons: [seasonFixture(), seasonFixture({ season: "2027-28", hard_cap: "first apron" })] },
  });
  assert.equal(status.textContent, "Projection only");
  assert.match(text, /2027-28.*Assumes a hard cap at the first apron/);
  assert.doesNotMatch(text, /Blocked|Legal at/);
});

test("a failed trade check is not a ruling and a prohibited hard cap is not a warning", () => {
  const unknown = renderStep({ trade_legality: { ok: false, legal: false, error: "Missing partner data" } });
  assert.equal(unknown.status.textContent, "Needs attention");
  assert.match(unknown.validation, /Missing partner data/);
  const blocked = renderStep({
    kind: "signing", trade_legality: null,
    validation: { ok: true, hard_cap_triggers: [{ status: "prohibited", apron: "second apron" }] },
  });
  assert.equal(blocked.status.textContent, "Blocked");
  assert.match(blocked.validation, /second apron/);
});

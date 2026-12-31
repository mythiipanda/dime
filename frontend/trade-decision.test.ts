import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { evidenceCells } from "./lib/notebook-evidence";
import { tradeDraftScope } from "./lib/trade-draft";
import { hydrateLegs } from "./components/dime/views/trades/hydrate";
import { readTradeSession, updateTradeSession, writeTradeSession, type TradeSession } from "./components/dime/views/trades/trade-session";
import { comparisonProblem, decisionEvidence, decisionRows, tradeAlternative, type TradeDraft } from "./components/dime/views/trades/trade-decision";
import type { Assets, CheckState } from "./components/dime/views/trades/trade-types";

const roster: Assets = {
  state: "ready", season: "2026-27", source: "salary_records + silver_future_picks",
  players: [{ name: "Alpha", salary: 26 }],
  picks: [{ year: 2028, round: 1, orig: "DAL", protection: "Top 3", conditional: true, summary: "" }],
};
const draft: TradeDraft = {
  season: roster.season, inventory: [],
  ...hydrateLegs([{ from: "BOS", to: "DAL", players: ["Alpha"] }, { from: "DAL", to: "BOS", players: ["Beta"] }]),
};
const salary = {
  team: "BOS", out: 26_000_000, players: ["Alpha"], payroll: null, payroll_known: 198_722_406,
  payroll_after: null, payroll_after_known: 179_757_122, allowed_in: 30_000_000,
  outgoing_needed: 0, match_rule: "salary matching", over_apron1: false, over_apron2: null,
};
const check: CheckState = {
  state: "ok", rows: {
    legal: null, issues: [], possible_issues: ["Partial salary records"], salary_date: "2026-12-14T07:30:17Z",
    team_a: salary, team_b: { ...salary, team: "DAL", out: 7_034_716, players: ["Beta"] },
    disclaimer: "Salary estimate only.", checks: [{ rule: "Stepien", checked: false }],
  },
};
const revised: TradeDraft = {
  season: roster.season, inventory: [{ team: "BOS", amount: 8_000_000, kind: "ordinary" }],
  ...hydrateLegs([
    { from: "DAL", to: "BOS", players: ["Beta"] },
    { from: "BOS", to: "DAL", players: ["Alpha"] },
    { from: "BOS", to: "NYK", picks: roster.picks },
  ]),
};
const legs: CheckState = {
  state: "ok-legs", legal: false, issues: ["BOS would violate the Stepien rule"], disclaimer: "Year-level pick checks.",
  salary_date: "2026-12-14", checks: [{ rule: "Stepien", checked: true }],
  rows: [{ team: "DAL", payroll_after: 123 }, { team: "BOS", payroll_before_known: 198_722_406, payroll_after_known: 179_757_122 }],
};

test("decision evidence keeps one team's payroll floors, violations, pick terms and assumptions", () => {
  const a = tradeAlternative(draft, check, roster, "BOS")!;
  const b = tradeAlternative(revised, legs, roster, "BOS")!;
  assert.equal(comparisonProblem(a, b), null);
  const rows = decisionRows(a, b);
  assert.deepEqual(rows.find(row => row.label === "Payroll")?.values, ["At least $198,722,406", "At least $179,757,122", "At least $179,757,122"]);
  assert.deepEqual(rows.find(row => row.label === "Trade check")?.values, ["No trade", "Unknown", "Illegal"]);
  const evidence = decisionEvidence(a, b, ["Keep the pick", "Use the exception"]);
  const [cell] = evidenceCells(evidence, true, new Date("2026-12-21T19:40:00Z"));
  assert.equal(cell.kind, "markdown");
  for (const term of [
    "BOS", "2026-27", "Alpha", "Beta", "BOS → NYK", "2028 R1 (via DAL), top 3, conditional", "$8,000,000",
    "Unknown", "Partial salary records", "Illegal", "BOS would violate the Stepien rule",
    "Keep the pick", "Use the exception", "Not checked", "Stepien", "2026-12-14", "Captured 2026-12-21 19:40 UTC",
  ]) assert.ok(cell.source.includes(term), term);
  assert.doesNotMatch(cell.source, /2026-12-14T|\$123\b|undefined|\[object/);
});

test("two proposals must be evaluated, distinct, and anchored to the same team and season", () => {
  const a = tradeAlternative(draft, check, roster, "BOS")!;
  assert.equal(tradeAlternative(draft, { state: "loading" }, roster, "BOS"), null);
  assert.equal(tradeAlternative(draft, { state: "error", error: "Unavailable" }, roster, "BOS"), null);
  assert.equal(tradeAlternative(draft, { ...legs, rows: [] }, roster, "BOS"), null);
  assert.equal(tradeAlternative(draft, check, roster, "NYK"), null);
  assert.match(comparisonProblem(a, a)!, /change|revise/i);
  const swapped = { ...draft, teams: draft.teams.slice().reverse(), pkgs: draft.pkgs.slice().reverse() };
  assert.match(comparisonProblem(a, tradeAlternative(swapped, check, roster, "BOS")!)!, /change|revise/i);
  assert.ok(comparisonProblem(a, tradeAlternative(draft, check, undefined, "DAL")!));
  assert.ok(comparisonProblem(a, tradeAlternative({ ...draft, season: "2025-26" }, check, undefined, "BOS")!));
  assert.ok(comparisonProblem(a, tradeAlternative(revised, { ...legs, salary_date: "2026-12-15" }, roster, "BOS")!));
  assert.equal(comparisonProblem(a, tradeAlternative({ ...draft, inventory: revised.inventory }, legs, roster, "BOS")!), null);
  const unknown = tradeAlternative(draft, { ...legs, legal: null, rows: [{ team: "BOS" }] }, undefined, "BOS")!;
  assert.equal(decisionRows(unknown, unknown).find(row => row.label === "Payroll")?.values[1], "—");
});

test("an exact payroll and a valid zero stay distinct from a missing amount", () => {
  const exact = { team: "BOS", payroll_before: 205_000_000, payroll_after: 0 };
  const a = tradeAlternative(draft, { ...legs, legal: true, issues: [], rows: [exact] }, roster, "BOS")!;
  const b = tradeAlternative(revised, { ...legs, rows: [{ ...exact, payroll_after: 180_000_000 }] }, roster, "BOS")!;
  const rows = decisionRows(a, b);
  assert.deepEqual(rows.find(row => row.label === "Payroll")?.values, ["$205,000,000", "$0", "$180,000,000"]);
  assert.deepEqual(rows.find(row => row.label === "Trade check")?.values, ["No trade", "Legal", "Illegal"]);
});

test("changing the active proposal discards just its assumption and incompatible drafts end the comparison", () => {
  const session: TradeSession = { slot: "A", team: "BOS", current: revised, kept: draft, notes: ["Original", "Revised"] };
  assert.equal(updateTradeSession(session, structuredClone(revised)), session);
  const edited = updateTradeSession(session, { ...revised, inventory: [] })!;
  assert.deepEqual(edited.notes, ["Original", ""]);
  assert.deepEqual(updateTradeSession(edited, revised)?.notes, ["Original", ""]);
  assert.equal(updateTradeSession(session, { ...revised, season: "2027-28" }), null);
  assert.equal(updateTradeSession(session, { ...revised, teams: ["NYK", "DAL"] }), null);
});

test("tab recovery keeps inputs only and rejects the wrong team, client, project or malformed season", () => {
  const dom = new JSDOM("", { url: "http://localhost/trades" });
  const previous = globalThis.window;
  Object.assign(globalThis, { window: dom.window });
  try {
    const session: TradeSession = { slot: "B", team: "BOS", current: draft, kept: revised, notes: ["Alpha only", "With picks"] };
    const project = "a".repeat(32);
    dom.window.localStorage.setItem("dime_client", "anon:first");
    const scope = tradeDraftScope(project);
    writeTradeSession(scope, session);
    const storage = dom.window.sessionStorage;
    const key = storage.key(0)!;
    assert.doesNotMatch(storage.getItem(key)!, /owner_token|read_token|checkedAt|verdict|payroll/);
    assert.equal(readTradeSession(tradeDraftScope(null), null), null);
    assert.equal(readTradeSession(tradeDraftScope("b".repeat(32)), null), null);
    assert.equal(readTradeSession(scope, "NYK"), null);
    assert.deepEqual(readTradeSession(scope, "BOS"), session);
    dom.window.localStorage.setItem("dime_client", "anon:second");
    assert.equal(readTradeSession(tradeDraftScope(project), null), null);
    storage.setItem(key, JSON.stringify({ ...session, current: { ...draft, season: "2027-28" } }));
    assert.equal(readTradeSession(scope, null), null);
    storage.setItem(key, "{");
    assert.equal(readTradeSession(scope, null), null);
    writeTradeSession(scope, null);
    assert.equal(storage.getItem(key), null);
  } finally {
    Object.assign(globalThis, { window: previous });
    dom.window.close();
  }
});

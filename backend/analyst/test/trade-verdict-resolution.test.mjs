import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { loadArtifactSchemaModule } from "../gen-artifact-types.mjs";
import { resolveTradeVerdict } from "../dist/trade-verdict.js";
import { attachVerdict } from "../test-helpers/verdict-oracle.mjs";
import { corpus } from "../test-helpers/contract-corpus-checker.mjs";

function recordFor(example) {
  return {
    ref: "r1",
    callId: "c1",
    tool: example.tool,
    args: example.args ?? {},
    response: { content: [], structuredContent: example.result ?? example, isError: false },
  };
}

function resolveWith(result, tool, args = {}) {
  const record = { ref: "r1", callId: "c1", tool, args, response: { content: [], structuredContent: result, isError: false } };
  return resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => record);
}

const META = { season: "2026-27", cap_lines: { cap: 160000000, tax: 195000000, apron1: 205000000, apron2: 215000000 } };

function legalityRows() {
  return [
    { team: "BOS", players_out: ["Alpha"], players_in: ["Beta"], outgoing: 16000000, incoming: 15000000, payroll_before: 189000000, payroll_after: 188000000, allowed_incoming: 20000000, match_rule: "standard", matching_ok: true, hard_cap: "", picks_out: [], picks_in: [] },
    { team: "NYK", players_out: ["Beta"], players_in: ["Alpha"], outgoing: 15000000, incoming: 16000000, payroll_before: 170000000, payroll_after: 171000000, allowed_incoming: 19000000, match_rule: "standard", matching_ok: true, hard_cap: "", picks_out: [], picks_in: [] },
  ];
}

test("host output is a verbatim pass-through of the python verdict block on the whole corpus", () => {
  for (const example of corpus.verdict_examples) {
    const out = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => recordFor(example));
    const wire = example.result.verdict;
    assert.ok(wire, `${example.name}: corpus example carries the python verdict block`);
    for (const team of out.teams) {
      const entry = wire.teams.find(candidate => candidate.team === team.team);
      assert.ok(entry, `${example.name}: verdict covers ${team.team}`);
      const pairs = [
        ["payrollAfter", "payroll_after"], ["outgoingMatching", "outgoing_matching"],
        ["matchingMargin", "matching_margin"], ["capRoomAfter", "cap_room_after"],
        ["taxRoomAfter", "tax_room_after"], ["apron1Room", "apron1_room"], ["apron2Room", "apron2_room"],
      ];
      for (const [camel, snake] of pairs) {
        if (entry[snake] === null) assert.ok(!(camel in team), `${example.name}: ${team.team}.${camel} must be absent when the verdict says null`);
        else assert.equal(team[camel], entry[snake], `${example.name}: ${team.team}.${camel} pass-through`);
      }
      assert.equal(team.matchingFailed === true, entry.matching_failed, `${example.name}: matchingFailed pass-through`);
      assert.equal(team.aggregates === true, entry.aggregates, `${example.name}: aggregates pass-through`);
      assert.deepEqual(team.hardCapLines ?? [], entry.hard_cap_lines, `${example.name}: hardCapLines verbatim`);
    }
    if (wire.decisive_margin === null) assert.ok(!("decisiveMargin" in out), `${example.name}: no decisive margin`);
    else {
      assert.equal(out.decisiveMargin.team, wire.decisive_margin.team, `${example.name}: decisive margin team`);
      assert.equal(out.decisiveMargin.rule, wire.decisive_margin.rule, `${example.name}: decisive margin rule`);
      assert.equal(out.decisiveMargin.margin, wire.decisive_margin.margin, `${example.name}: decisive margin dollars`);
    }
  }
});

test("a missing verdict block fails validation instead of being recomputed in the host", () => {
  const result = { legal: true, rows: legalityRows(), issues: [], meta: META };
  assert.throws(() => resolveWith(result, "get_trade_legality"), /missing the resolved verdict block/);
});

test("missing or malformed verdict fields fail validation", () => {
  const rows = legalityRows();
  const base = attachVerdict({ legal: true, rows, issues: [], meta: META }, "get_trade_legality");
  for (const key of ["payroll_after", "outgoing_matching", "matching_margin", "matching_failed", "aggregates", "cap_room_after", "tax_room_after", "apron1_room", "apron2_room", "hard_cap_lines"]) {
    const broken = structuredClone(base);
    delete broken.verdict.teams[0][key];
    assert.throws(() => resolveWith(broken, "get_trade_legality"), new RegExp(key), `missing ${key} must refuse`);
  }
  const wrongTeam = structuredClone(base);
  wrongTeam.verdict.teams[0].team = "ZZZ";
  assert.throws(() => resolveWith(wrongTeam, "get_trade_legality"), /no verdict team row for BOS/);
  const badLines = structuredClone(base);
  badLines.verdict.teams[0].hard_cap_lines = [{ apron: "first apron" }];
  assert.throws(() => resolveWith(badLines, "get_trade_legality"), /malformed/);
  const badMargin = structuredClone(base);
  badMargin.verdict.decisive_margin = { team: "BOS" };
  assert.throws(() => resolveWith(badMargin, "get_trade_legality"), /decisive_margin is malformed/);
  const noMargin = structuredClone(base);
  delete noMargin.verdict.decisive_margin;
  assert.throws(() => resolveWith(noMargin, "get_trade_legality"), /decisive_margin/);
});

test("previously-divergent hard-cap causes resolve to evaluator truth, never host inference", () => {
  const rows = legalityRows();
  rows[0].hard_cap = "second apron";
  rows[0].payroll_after = 214000000;
  rows[0].aggregates = true;
  rows[0].cash_out = 1100000;
  rows[0].hard_cap_causes = { "second apron": ["sign-and-trade"] };
  rows[0].hard_cap_violations = [];
  const result = attachVerdict({ legal: true, rows, issues: [], meta: META }, "get_trade_legality");
  const out = resolveWith(result, "get_trade_legality");
  const line = out.teams[0].hardCapLines[0];
  assert.deepEqual(line.causes, ["sign-and-trade"], "declared evaluator causes win — the old host inference fabricated aggregation/cash causes for this row");
  const undeclaredRows = legalityRows();
  undeclaredRows[0] = { ...undeclaredRows[0], hard_cap: "second apron", payroll_after: 214000000, aggregates: true, cash_out: 1100000, hard_cap_violations: [] };
  const reverdicted = attachVerdict({ legal: true, rows: undeclaredRows, issues: [], meta: META }, "get_trade_legality");
  const changed = resolveWith(reverdicted, "get_trade_legality");
  assert.deepEqual(changed.teams[0].hardCapLines[0].causes, ["aggregation", "sending cash"], "inference fires only undeclared — proving causes are data-driven, not constants");
});

test("matching margin mutation proof: the verdict output tracks the oracle on mutated inputs", () => {
  const rows = legalityRows();
  rows[0].incoming = 24000000;
  rows[0].matching_ok = false;
  const base = attachVerdict({ legal: false, rows, issues: ["BOS takes back too much"], meta: META }, "get_trade_legality");
  const out = resolveWith(base, "get_trade_legality");
  assert.equal(out.teams[0].matchingMargin, 20000000 - 24000000);
  assert.equal(out.decisiveMargin.margin, 20000000 - 24000000);
  const mutatedRows = legalityRows();
  mutatedRows[0].incoming = 24000000;
  mutatedRows[0].matching_ok = false;
  mutatedRows[0].allowed_incoming += 777;
  const mutated = attachVerdict({ legal: false, rows: mutatedRows, issues: ["x"], meta: META }, "get_trade_legality");
  const changed = resolveWith(mutated, "get_trade_legality");
  assert.equal(changed.teams[0].matchingMargin, out.teams[0].matchingMargin + 777, "margin must move with the declared inputs");
});

test("oracle and host agree across a randomized sweep of legality rows", () => {
  let seed = 42;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let trial = 0; trial < 12; trial++) {
    const rows = legalityRows().map(row => ({
      ...row,
      incoming: Math.round(rand() * 30000000),
      allowed_incoming: Math.round(rand() * 40000000),
      payroll_after: 150000000 + Math.round(rand() * 60000000),
      matching_ok: rand() > 0.5,
    }));
    const legal = rand() > 0.5;
    const result = attachVerdict({ legal, rows, issues: [], meta: META }, "get_trade_legality");
    const out = resolveWith(result, "get_trade_legality");
    const verdict = result.verdict;
    rows.forEach((row, index) => {
      const entry = verdict.teams[index];
      const team = out.teams[index];
      if (entry.matching_margin === null) assert.ok(!("matchingMargin" in team), `trial ${trial} null margin stays absent`);
      else assert.equal(team.matchingMargin, entry.matching_margin, `trial ${trial} margin agreement`);
      if (entry.cap_room_after !== null) assert.equal(team.capRoomAfter, entry.cap_room_after, `trial ${trial} cap room agreement`);
      assert.equal(team.matchingFailed === true, entry.matching_failed, `trial ${trial} matching failure agreement`);
    });
  }
});

test("unknown payroll remains tri-state with lower sums and room ceilings", () => {
  const rows = legalityRows();
  rows[0] = {
    ...rows[0],
    payroll_before: null,
    payroll_before_known: 110000000,
    payroll_before_upper_bound: null,
    payroll_after: null,
    payroll_after_known: 110000000,
    payroll_after_upper_bound: null,
    amount_unknown: true,
    payroll_rule_state: "unknown_partial_payroll",
    matching_ok: null,
    hard_cap_violations: null,
    hard_cap_violation_state: "unknown_partial_payroll",
  };
  const result = attachVerdict({ legal: null, rows, issues: [], possible_issues: ["Payroll is incomplete"], meta: META }, "get_trade_legality");
  const out = resolveWith(result, "get_trade_legality");
  assert.equal(out.legal, null);
  assert.deepEqual(out.issues, ["Payroll is incomplete"]);
  const schema = loadArtifactSchemaModule().artifactPayloadSchemas.trade_verdict;
  assert.equal(Value.Check(schema, out), true);
  assert.equal(Value.Check(schema, { ...out, legal: "maybe" }), false);
  const team = out.teams[0];
  assert.equal(team.matchingFailed, null);
  assert.equal(team.matchingMargin, null);
  assert.equal(team.payrollAfter, null);
  assert.equal(team.capRoomAfter, null);
  assert.equal(team.apron1Room, null);
  assert.equal(team.apron2Room, null);
  assert.equal(team.payrollAfterKnown, 110000000);
  assert.equal(team.payrollAfterUpperBound, null);
  assert.equal(team.capRoomAfterUpperBound, 160000000 - 110000000);
  assert.equal(team.apron1RoomUpperBound, 205000000 - 110000000);
  assert.equal(team.apron2RoomUpperBound, 215000000 - 110000000);
});

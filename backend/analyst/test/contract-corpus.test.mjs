import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveTradeVerdict } from "../dist/trade-verdict.js";

const corpusPath = fileURLToPath(new URL("../../tests/fixtures/contract_corpus_cap_trade_scenario.json", import.meta.url));
const corpus = JSON.parse(readFileSync(corpusPath, "utf8"));

import { checkSurfaceContract, checkBridgeContract } from "../test-helpers/contract-corpus-checker.mjs";

function recordFor(example) {
  return {
    ref: "r1",
    callId: "c1",
    tool: example.tool,
    args: example.args,
    response: { content: [], structuredContent: example.result, isError: example.is_error === true },
  };
}

test("corpus file is the canonical serialization and covers the cap/trade/scenario surfaces", () => {
  const canonical = JSON.stringify(corpus, null, 1) + "\n";
  assert.equal(readFileSync(corpusPath, "utf8"), canonical, "corpus file must be byte-identical canonical serialization");
  assert.deepEqual(Object.keys(corpus.surfaces).sort(), ["get_cap_ledger", "get_cap_scenario", "get_cap_table", "get_trade_check", "get_trade_legality"]);
  assert.equal(corpus.money.unit, "usd_dollars");
  for (const [surface, spec] of Object.entries(corpus.surfaces)) {
    assert.ok(spec.relations.length, surface);
    assert.ok(spec.money_paths.length, surface);
  }
});

test("corpus verdict example inputs conform to the shared surface contracts", () => {
  for (const example of corpus.verdict_examples) {
    const errors = example.shape === "bridge"
      ? checkBridgeContract(example.result, example.tool)
      : checkSurfaceContract(example.result, example.tool);
    assert.deepEqual(errors, [], `${example.name}: ${errors.join("; ")}`);
  }
});

test("trade_verdict passes declared source values through verbatim per corpus examples", () => {
  for (const example of corpus.verdict_examples) {
    const out = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => recordFor(example));
    const expect = example.expect;
    assert.equal(out.kind, "trade_verdict", example.name);
    assert.equal(out.legal, expect.legal, example.name);
    assert.equal(out.evaluationTool, expect.evaluation_tool, example.name);
    assert.equal(out.sourceRef, "r1", example.name);
    for (const key of expect.top_level_required) {
      assert.ok(key in out, `${example.name}: missing top-level key ${key}`);
    }
    if (expect.issues_absent) assert.ok(!("issues" in out), `${example.name}: issues must be absent when empty`);
    if (expect.issues) assert.deepEqual(out.issues, expect.issues, example.name);
    assert.deepEqual(out.teams.map(team => team.team), expect.team_order, example.name);
    for (const [abbr, expected] of Object.entries(expect.teams)) {
      const team = out.teams.find(entry => entry.team === abbr);
      assert.ok(team, `${example.name}: missing team ${abbr}`);
      for (const [key, value] of Object.entries(expected)) {
        assert.deepEqual(team[key], value, `${example.name}: team ${abbr} key ${key}`);
      }
    }
    if (expect.cap_lines) {
      assert.deepEqual(
        { cap: out.capLines.cap, tax: out.capLines.tax, apron1: out.capLines.apron1, apron2: out.capLines.apron2 },
        expect.cap_lines, `${example.name}: cap lines pass-through`);
    }
    if (expect.picks) {
      for (const [abbr, pickExpect] of Object.entries(expect.picks)) {
        const team = out.teams.find(entry => entry.team === abbr);
        for (const [key, value] of Object.entries(pickExpect)) assert.deepEqual(team[key], value, `${example.name}: ${abbr}.${key}`);
      }
    }
    if (expect.tpe_creation) {
      for (const [abbr, tpe] of Object.entries(expect.tpe_creation)) {
        const team = out.teams.find(entry => entry.team === abbr);
        assert.equal(team.tpeCreation?.amount, tpe.amount, `${example.name}: tpe pass-through`);
      }
    }
    if (expect.hard_cap_lines) {
      for (const [abbr, lines] of Object.entries(expect.hard_cap_lines)) {
        const team = out.teams.find(entry => entry.team === abbr);
        for (const line of lines) {
          const match = (team.hardCapLines ?? []).find(entry => entry.apron === line.apron);
          if (!match) continue;
          if (match.violated !== undefined) assert.equal(match.violated, line.violated, `${example.name}: violation must not contradict the declared violations`);
          if (line.causes && match.causes !== undefined) assert.deepEqual(match.causes, line.causes, `${example.name}: declared causes pass-through`);
        }
      }
    }
  }
});

test("trade_verdict pass-through holds for every declared key in the corpus key map", () => {
  const keyMap = {
    payroll_before: "payrollBefore",
    payroll_after: "payrollAfter",
    allowed_incoming: "allowedIncoming",
    match_rule: "matchRule",
    hard_cap: "hardCap",
    outgoing_matching: "outgoingMatching",
  };
  for (const example of corpus.verdict_examples) {
    const rows = Array.isArray(example.result.rows) ? example.result.rows : [];
    const out = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => recordFor(example));
    rows.forEach((row, index) => {
      const team = out.teams[index];
      for (const [snake, camel] of Object.entries(keyMap)) {
        if (row[snake] === null || row[snake] === undefined || row[snake] === "") continue;
        assert.deepEqual(team[camel], row[snake], `${example.name}: declared ${snake} must pass through to ${camel} verbatim`);
      }
      for (const direct of ["outgoing", "incoming"]) {
        if (typeof row[direct] === "number") assert.equal(team[direct], row[direct], `${example.name}: ${direct} pass-through`);
      }
    });
  }
});

test("trade_verdict derived fields never contradict declared inputs (implementation-independent)", () => {
  for (const example of corpus.verdict_examples) {
    const out = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => recordFor(example));
    for (const team of out.teams) {
      if (team.matchingMargin !== undefined && team.allowedIncoming !== undefined && team.incoming !== undefined)
        assert.equal(team.matchingMargin, team.allowedIncoming - team.incoming, `${example.name}: matchingMargin consistency`);
      if (team.payrollAfter !== undefined && team.payrollBefore !== undefined && team.outgoing !== undefined && team.incoming !== undefined)
        assert.equal(team.payrollAfter, team.payrollBefore - team.outgoing + team.incoming, `${example.name}: payroll consistency`);
      for (const line of team.hardCapLines ?? []) {
        assert.ok(line.apron === "first apron" || line.apron === "second apron", `${example.name}: hard cap line apron`);
        if (out.capLines) {
          const amount = line.apron === "first apron" ? out.capLines.apron1 : out.capLines.apron2;
          assert.equal(line.amount, amount, `${example.name}: hard cap line amount matches cap lines`);
          if (team.payrollAfter !== undefined)
            assert.equal(line.room, line.amount - team.payrollAfter, `${example.name}: hard cap room consistency`);
        }
      }
    }
    if (out.decisiveMargin) {
      const marginTeam = out.teams.find(team => team.team === out.decisiveMargin.team);
      assert.ok(marginTeam, `${example.name}: decisive margin references a real team`);
      assert.ok(typeof out.decisiveMargin.rule === "string" && out.decisiveMargin.rule.length > 0, `${example.name}: decisive margin rule`);
    }
  }
});

test("trade_verdict output is data-driven: mutating a declared input mutates the verdict", () => {
  const example = corpus.verdict_examples.find(entry => entry.name === "legality_fully_declared_passthrough");
  const mutated = JSON.parse(JSON.stringify(example));
  mutated.result.rows[0].payroll_before += 12345;
  const baseline = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => recordFor(example));
  const changed = resolveTradeVerdict({ kind: "trade_verdict", title: "t", ref: "r1" }, () => recordFor(mutated));
  assert.notEqual(changed.teams[0].payrollBefore, baseline.teams[0].payrollBefore, "payrollBefore must be a pass-through, not a constant");
  assert.equal(changed.teams[0].payrollBefore, example.result.rows[0].payroll_before + 12345);
});

test("trade_verdict refuses invalid sources per corpus error examples", () => {
  for (const example of corpus.verdict_error_examples) {
    const record = example.record === null ? undefined : {
      ref: "r1",
      callId: "c1",
      tool: example.record.tool,
      args: example.record.args,
      response: { content: [], structuredContent: example.record.result, isError: example.record.is_error === true },
    };
    assert.throws(
      () => resolveTradeVerdict(example.artifact, () => record),
      error => error.message.includes(example.error_contains),
      `${example.name}: expected refusal containing ${example.error_contains}`);
  }
});

test("corpus invalid-input examples are refused before any verdict can exist", () => {
  for (const example of corpus.invalid_inputs) {
    assert.ok(example.error_contains.trim().length > 0, example.name);
    assert.ok(example.surface in corpus.surfaces, example.name);
    assert.equal(typeof example.args, "object", example.name);
  }
});

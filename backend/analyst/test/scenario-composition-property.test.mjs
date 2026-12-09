import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { simulateScenario } from "../dist/scenario-simulator.js";

const season = "2026-27";

function tradeUnit(index) {
  return fc.record({
    type: fc.constant("trade"),
    group: fc.constant(`trade-${index}`),
    partner: fc.constantFrom("DEN", "MIA", "NYK"),
    outPlayer: fc.constant(`Trade Out ${index}`),
    inPlayer: fc.constant(`Trade In ${index}`),
    missingPartner: fc.boolean(),
    incomingFirst: fc.boolean(),
  });
}

function singleUnit(index) {
  return fc.record({
    type: fc.constantFrom("signing", "waive", "extension"),
    amount: fc.integer({ min: 100000, max: 20000000 }),
    years: fc.integer({ min: 1, max: 3 }),
    exception: fc.constantFrom("", "mle", "midlevel", "taxpayer_mle", "bi-annual"),
  }).map(raw => ({ ...raw, player: `${raw.type} Player ${index}` }));
}

function unitMoves(unit) {
  if (unit.type === "trade") {
    const outgoing = { kind: "trade_out", player: unit.outPlayer, amount: 10000000 + unit.index * 10, group: unit.group };
    const incoming = { kind: "trade_in", player: unit.inPlayer, amount: 9000000 + unit.index * 10, group: unit.group };
    return unit.incomingFirst ? [incoming, outgoing] : [outgoing, incoming];
  }
  if (unit.type === "signing") {
    const move = { kind: "signing", player: unit.player, amount: unit.amount, years: unit.years };
    if (unit.exception) move.exception = unit.exception;
    else move.mechanism = "cap_room";
    return [move];
  }
  if (unit.type === "extension")
    return [{ kind: "extend", player: unit.player, first_year_amount: unit.amount, years: unit.years }];
  return [{ kind: "waive", player: unit.player }];
}

function unitKind(unit) {
  return unit.type === "trade" ? "trade" : unit.type === "extension" ? "extension" : unit.type;
}

function flatten(units) {
  const moves = [];
  const positions = [];
  units.forEach(unit => {
    const indices = [];
    for (const move of unitMoves(unit)) {
      indices.push(moves.length);
      moves.push(move);
    }
    positions.push(indices);
  });
  return { moves, positions };
}

function tradeLike(kind) {
  return kind === "trade_in" || kind === "trade_out";
}

const expectedMechanismAliases = {
  mle: "ntmle",
  midlevel: "ntmle",
  mid_level: "ntmle",
  non_taxpayer_mle: "ntmle",
  taxpayer_mle: "tmle",
  room: "room_exception",
  bi_annual: "bae",
  biannual: "bae",
};

function expectedValidationMove(move) {
  const next = { ...move };
  delete next.group;
  if (next.kind !== "signing") return next;
  const normalized = String(next.exception ?? "").trim().toLowerCase().replace(/[-\s]/g, "_");
  const exception = expectedMechanismAliases[normalized] ?? normalized;
  delete next.exception;
  if (!next.mechanism && exception) next.mechanism = exception;
  return next;
}

function expectedValidationEntries(units, throughIndex) {
  const entries = [];
  let previousKind = "";
  for (const unit of units.slice(0, throughIndex + 1)) {
    const validatable = unitMoves(unit)
      .map((move, offset) => ({ move, sourceIndex: unit.positions[offset] }))
      .filter(entry => entry.move.kind !== "extend");
    if (!validatable.length) continue;
    if (tradeLike(previousKind) && tradeLike(validatable[0].move.kind))
      entries.push({ move: { kind: "transaction_boundary" }, sourceIndex: null, boundary: true });
    for (const entry of validatable)
      entries.push({ move: expectedValidationMove(entry.move), sourceIndex: entry.sourceIndex, boundary: false });
    previousKind = validatable[validatable.length - 1].move.kind;
  }
  return entries;
}

const scenarioArbitrary = fc.integer({ min: 1, max: 3 }).chain(count => {
  const unitArbitraries = Array.from({ length: count }, (_, index) =>
    fc.boolean().chain(isTrade => isTrade ? tradeUnit(index) : singleUnit(index)));
  return fc.tuple(...unitArbitraries).map(units => units.map((unit, index) => ({ ...unit, index })));
});

async function runScenario(units) {
  const flat = flatten(units);
  units.forEach((unit, index) => { unit.positions = flat.positions[index]; });
  const groups = {};
  for (const unit of units)
    if (unit.type === "trade" && !unit.missingPartner) groups[unit.group] = { partner: unit.partner };
  const calls = [];
  const data = {
    close: async () => {},
    call: async (name, payload) => {
      payload = JSON.parse(JSON.stringify(payload));
      calls.push({ name, payload });
      if (name === "product_cap_projection") return { ok: true, seasons: [] };
      if (name === "product_cap_scenario_eval") {
        const moves = payload.payload.moves;
        const realIndexes = moves.map((move, index) => move.kind === "transaction_boundary" ? null : index)
          .filter(index => index !== null);
        return {
          ok: true,
          errors: moves.map((move, index) => ({
            move: String(index),
            error: move.kind === "transaction_boundary" ? "unknown move kind 'transaction_boundary'" : `failure ${index}`,
          })),
          illegal_move_indices: realIndexes,
          unvalidated_move_indices: realIndexes,
          hard_cap_triggers: realIndexes.map(index => ({ move_index: index, status: "prohibited" })),
          would_be_hard_cap_triggers: realIndexes.map(index => ({ move_index: index, status: "prohibited" })),
          signing_validations: realIndexes.map(index => ({ move_index: index })),
          matching: { evaluation_move_index: realIndexes.at(-1) },
        };
      }
      if (name === "product_trade_legs") return { ok: true, legal: true, issues: [], rows: [] };
      throw new Error(`unexpected ${name}`);
    },
  };
  const input = { team: "BOS", season, moves: flat.moves, groups, evaluation_date: "2026-12-15" };
  const out = await simulateScenario(data, input);
  return { out, calls, flat, input };
}

test("prop: ordered prefixes, boundaries, remapping, and evaluation scope hold for arbitrary unit orders", async () => {
  await fc.assert(fc.asyncProperty(scenarioArbitrary, async units => {
    const { out, calls, flat } = await runScenario(units);
    assert.equal(out.ok, true, JSON.stringify(out).slice(0, 300));
    assert.equal(out.steps.length, units.length);
    units.forEach((unit, index) => {
      assert.equal(out.steps[index].kind, unitKind(unit));
      assert.deepEqual(out.steps[index].move_indices, flat.positions[index]);
    });

    const projections = calls.filter(call => call.name === "product_cap_projection");
    assert.equal(projections.length, units.length + 1);
    units.forEach((_unit, index) => {
      assert.deepEqual(projections[index + 1].payload.payload.moves, flat.moves.slice(0, flat.positions[index].at(-1) + 1));
    });

    const validations = calls.filter(call => call.name === "product_cap_scenario_eval");
    const validationSteps = units.map((_unit, index) => ({ index, entries: expectedValidationEntries(units, index) }))
      .filter(step => step.entries.length > 0);
    assert.equal(validations.length, validationSteps.length);
    validationSteps.forEach((step, callIndex) => {
      assert.deepEqual(validations[callIndex].payload.payload.moves, step.entries.map(entry => entry.move));
      assert.equal(validations[callIndex].payload.payload.evaluation_date, "2026-12-15");
      const validation = out.steps[step.index].validation;
      const realEntries = step.entries.filter(entry => !entry.boundary);
      assert.deepEqual(validation.errors.map(row => row.move), realEntries.map(entry => String(entry.sourceIndex)));
      assert.deepEqual(validation.errors.map(row => row.error), realEntries.map(entry => `failure ${step.entries.indexOf(entry)}`));
      const sourceIndexes = [...new Set(realEntries.map(entry => entry.sourceIndex))].sort((a, b) => a - b);
      assert.deepEqual(validation.illegal_move_indices, sourceIndexes);
      assert.deepEqual(validation.unvalidated_move_indices, sourceIndexes);
      assert.deepEqual(validation.hard_cap_triggers.map(row => row.move_index), realEntries.map(entry => entry.sourceIndex));
      assert.deepEqual(validation.would_be_hard_cap_triggers.map(row => row.move_index), realEntries.map(entry => entry.sourceIndex));
      assert.deepEqual(validation.signing_validations.map(row => row.move_index), realEntries.map(entry => entry.sourceIndex));
      assert.equal(validation.matching.evaluation_move_index, realEntries.at(-1).sourceIndex);
    });

    units.forEach((unit, index) => {
      if (unit.type !== "trade") return;
      assert.equal(out.steps[index].trade_legality.evaluation_scope, "league_baseline_at_evaluation_date");
    });
    assert.ok(out.disclosures.some(disclosure => disclosure.includes("league baseline")));
    assert.ok(out.disclosures.some(disclosure => disclosure.includes("2026-12-15")));
  }), { numRuns: 50 });
});

test("prop: projection prefixes grow monotonically and validation scopes never shrink across steps", async () => {
  await fc.assert(fc.asyncProperty(scenarioArbitrary, async units => {
    const { calls, flat } = await runScenario(units);
    const projections = calls.filter(call => call.name === "product_cap_projection");
    for (let index = 1; index < projections.length; index++) {
      const previous = projections[index - 1].payload.payload.moves;
      const current = projections[index].payload.payload.moves;
      assert.ok(current.length >= previous.length, "projection move lists never shrink");
      assert.deepEqual(current.slice(0, previous.length), previous, `projection ${index} must extend projection ${index - 1} as a strict prefix`);
    }
    assert.deepEqual(projections[0].payload.payload.moves, [], "the baseline projection carries no moves");
    assert.deepEqual(projections.at(-1).payload.payload.moves, flat.moves, "the final projection covers every move exactly once");

    const validations = calls.filter(call => call.name === "product_cap_scenario_eval");
    let highestSourceIndex = -1;
    for (const validation of validations) {
      const positions = validation.payload.payload.moves
        .map((move, position) => ({ move, position }))
        .filter(entry => entry.move.kind !== "transaction_boundary");
      const boundaryPositions = validation.payload.payload.moves
        .map((move, position) => ({ move, position }))
        .filter(entry => entry.move.kind === "transaction_boundary");
      for (const boundary of boundaryPositions) {
        const before = validation.payload.payload.moves[boundary.position - 1];
        const after = validation.payload.payload.moves[boundary.position + 1];
        assert.ok(before && (before.kind === "trade_in" || before.kind === "trade_out"), "a boundary always follows a trade move");
        assert.ok(!after || after.kind === "trade_in" || after.kind === "trade_out", "a boundary is never followed by a non-trade move");
      }
      const moves = validation.payload.payload.moves;
      for (let index = 0; index < moves.length; index++) {
        if (moves[index].kind !== "transaction_boundary") continue;
        assert.ok(index > 0, "a boundary is never the first validated move");
        assert.ok(moves[index + 1]?.kind !== "transaction_boundary", "boundaries never cluster");
      }
      const tradeLikeCount = moves.filter(move => move.kind === "trade_in" || move.kind === "trade_out").length;
      assert.ok(boundaryPositions.length <= Math.max(0, tradeLikeCount - 1), "boundaries never outnumber the trade moves they separate");
      highestSourceIndex = Math.max(highestSourceIndex, positions.length - 1);
    }
  }), { numRuns: 50 });
});

test("prop: composed move coverage is lossless — step indices partition the flattened move list", async () => {
  await fc.assert(fc.asyncProperty(scenarioArbitrary, async units => {
    const { out, flat } = await runScenario(units);
    const allIndices = out.steps.flatMap(step => step.move_indices).sort((a, b) => a - b);
    assert.deepEqual(allIndices, flat.moves.map((_move, index) => index), "steps partition the move list with no drops and no duplicates");
    out.steps.forEach((step, stepIndex) => {
      const kinds = new Set(step.move_indices.map(moveIndex => flat.moves[moveIndex].kind));
      const groups = new Set(step.move_indices.map(moveIndex => flat.moves[moveIndex].group).filter(Boolean));
      assert.ok(groups.size <= 1, `step ${stepIndex} never mixes trade groups`);
      if (step.kind === "trade") {
        assert.ok([...kinds].every(kind => kind === "trade_in" || kind === "trade_out"), `trade step ${stepIndex} only holds trade moves`);
        assert.ok(kinds.has("trade_in") && kinds.has("trade_out"), `trade step ${stepIndex} keeps both sides atomic`);
      }
    });
  }), { numRuns: 50 });
});

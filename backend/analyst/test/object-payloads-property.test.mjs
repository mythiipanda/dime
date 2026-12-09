import test from "node:test";
import assert from "node:assert/strict";
import { Value } from "typebox/value";
import { capScenarioPayloadSchema, capScenarioMoveSchema, tradeScenarioPayloadSchema, boardPayloadSchema, comparisonBoardPayloadSchema, matchupDossierPayloadSchema } from "../dist/object-payloads.js";

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
    };
}

function pick(rand, arr) {
    return arr[Math.floor(rand() * arr.length)];
}

function validMove(rand) {
    const move = { kind: pick(rand, ["sign", "waive", "extend", "trade"]) };
    if (rand() < 0.7)
        move.amount = Math.round(rand() * 50000000);
    if (rand() < 0.5)
        move.player = "Player " + Math.floor(rand() * 100);
    if (rand() < 0.4)
        move.season = "2025-26";
    if (rand() < 0.3)
        move.exception = "tmle";
    return move;
}

function validCapScenario(rand) {
    return {
        team: pick(rand, ["BOS", "LAL", "DEN"]),
        season: "2025-26",
        moves: Array.from({ length: 1 + Math.floor(rand() * 3) }, () => validMove(rand)),
    };
}

test("prop: well-formed cap scenario payloads always validate", () => {
    for (let seed = 1; seed <= 60; seed++) {
        const rand = rng(seed);
        const payload = validCapScenario(rand);
        assert.ok(Value.Check(capScenarioPayloadSchema, payload), `seed ${seed}: ${JSON.stringify(payload).slice(0, 120)}`);
    }
});

test("prop: extra unknown keys always reject (additionalProperties false)", () => {
    for (let seed = 101; seed <= 140; seed++) {
        const rand = rng(seed);
        const payload = validCapScenario(rand);
        payload["injected" + Math.floor(rand() * 1000)] = true;
        assert.equal(Value.Check(capScenarioPayloadSchema, payload), false, `seed ${seed}`);
    }
});

test("prop: moves with unknown keys always reject", () => {
    for (let seed = 201; seed <= 240; seed++) {
        const rand = rng(seed);
        const move = validMove(rand);
        move["bogus" + Math.floor(rand() * 100)] = 1;
        assert.equal(Value.Check(capScenarioMoveSchema, move), false, `seed ${seed}`);
    }
});

test("prop: missing team or season always rejects; present always required-shape", () => {
    for (let seed = 301; seed <= 340; seed++) {
        const rand = rng(seed);
        const payload = validCapScenario(rand);
        const victim = rand() < 0.5 ? "team" : "season";
        const broken = { ...payload };
        delete broken[victim];
        assert.equal(Value.Check(capScenarioPayloadSchema, broken), false, `seed ${seed} missing ${victim}`);
        const empty = { ...payload, [victim]: "" };
        assert.equal(Value.Check(capScenarioPayloadSchema, empty), false, `seed ${seed} empty ${victim}`);
    }
});

test("prop: schema validation is deterministic and non-mutating", () => {
    for (let seed = 401; seed <= 430; seed++) {
        const rand = rng(seed);
        const payload = validCapScenario(rand);
        const snapshot = JSON.stringify(payload);
        const a = Value.Check(capScenarioPayloadSchema, payload);
        const b = Value.Check(capScenarioPayloadSchema, payload);
        assert.equal(a, b);
        assert.equal(JSON.stringify(payload), snapshot, `seed ${seed} validation mutates input`);
    }
});

test("prop: NaN amounts never validate as numbers", () => {
    for (let seed = 501; seed <= 520; seed++) {
        const rand = rng(seed);
        const move = validMove(rand);
        move.amount = NaN;
        const ok = Value.Check(capScenarioMoveSchema, move);
        if (ok)
            assert.fail(`seed ${seed}: NaN amount passed validation — typebox Number accepts NaN?`);
    }
});


test("comparison board payloads validate entity-specific shapes and reject mixed kinds", () => {
    const player = { entity_type: "player", season: "2025-26", entities: [{ id: "p1", kind: "player", player_id: 1628369, label: "Jayson Tatum" }] };
    const lineup = { entity_type: "lineup", season: "2025-26", entities: [{ id: "l1", kind: "lineup", group_id: "-1-2-3-4-5-", label: "Five" }] };
    const trade = { entity_type: "trade", season: "2025-26", entities: [{ id: "t1", kind: "trade", legs: [{ from: "BOS", to: "MIL", players: ["Jayson Tatum"] }] }] };
    assert.equal(Value.Check(comparisonBoardPayloadSchema, player), true);
    assert.equal(Value.Check(comparisonBoardPayloadSchema, lineup), true);
    assert.equal(Value.Check(comparisonBoardPayloadSchema, trade), true);
    assert.equal(Value.Check(comparisonBoardPayloadSchema, { ...player, entities: [{ id: "bad", kind: "lineup", group_id: "x" }] }), true);
    assert.equal(Value.Check(comparisonBoardPayloadSchema, { entity_type: "player", season: "2025-26", entities: [{ id: "p1", kind: "player", player_id: 1, injected: true }] }), false);
    assert.equal(Value.Check(comparisonBoardPayloadSchema, { entity_type: "player", season: "2025-26", entities: Array.from({ length: 7 }, (_, index) => ({ id: String(index), kind: "player", player_id: index + 1 })) }), false);
});

test("matchup dossier payloads validate compact durable workspace intent", () => {
    assert.equal(Value.Check(matchupDossierPayloadSchema, { team_a: "BOS", team_b: "LAL", season: "2025-26" }), true);
    assert.equal(Value.Check(matchupDossierPayloadSchema, { team_a: "BOS", team_b: "LAL", season: "2025-26", injected: true }), false);
    assert.equal(Value.Check(matchupDossierPayloadSchema, { team_a: "BOS", team_b: "LAL" }), false);
});

test("simulator surface marker validates without weakening unknown-key rejection", () => {
  const payload = { team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example Player" }], surface: "scenario_simulator" };
  assert.equal(Value.Check(capScenarioPayloadSchema, payload), true);
  assert.equal(Value.Check(capScenarioPayloadSchema, { ...payload, surface: "other_surface" }), false);
});

test("cap scenario evaluation_date is optional but must be a real calendar date when present", () => {
  const payload = { team: "BOS", season: "2026-27", moves: [{ kind: "waive", player: "Example Player" }] };
  assert.equal(Value.Check(capScenarioPayloadSchema, { ...payload, evaluation_date: "2026-12-15" }), true);
  assert.equal(Value.Check(capScenarioPayloadSchema, { ...payload, evaluation_date: "2024-02-29" }), true);
  assert.equal(Value.Check(capScenarioPayloadSchema, { ...payload, evaluation_date: "12/15/2026" }), false);
  assert.equal(Value.Check(capScenarioPayloadSchema, { ...payload, evaluation_date: "2026-02-31" }), false);
  assert.equal(Value.Check(capScenarioPayloadSchema, { ...payload, evaluation_date: "2026-13-01" }), false);
  assert.equal(Value.Check(capScenarioPayloadSchema, { ...payload, evaluation_date: "2026-02-29" }), false);
});

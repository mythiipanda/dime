import test from "node:test";
import assert from "node:assert/strict";
import { Value } from "typebox/value";
import { capScenarioPayloadSchema, capScenarioMoveSchema, tradeScenarioPayloadSchema, boardPayloadSchema } from "../dist/object-payloads.js";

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

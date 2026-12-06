import test from "node:test";
import assert from "node:assert/strict";
import { deadlinePressureTier, DEADLINE_PRESSURE_DIRECTIVES } from "./dist/pi-execution.js";

test("budget fraction above 50% carries no pressure", () => {
    assert.equal(deadlinePressureTier(1.0), "none");
    assert.equal(deadlinePressureTier(0.75), "none");
    assert.equal(deadlinePressureTier(0.5001), "none");
});

test("crossing below 50% yields the moderate synthesis directive", () => {
    assert.equal(deadlinePressureTier(0.5), "moderate");
    assert.equal(deadlinePressureTier(0.34), "moderate");
    const text = DEADLINE_PRESSURE_DIRECTIVES[deadlinePressureTier(0.4)];
    assert.match(text, /synthesiz/i, "moderate tier directs the model toward synthesis");
});

test("crossing below 25% yields the urgent directive — no new inquiry lines", () => {
    assert.equal(deadlinePressureTier(0.25), "urgent");
    assert.equal(deadlinePressureTier(0.15), "urgent");
    const text = DEADLINE_PRESSURE_DIRECTIVES[deadlinePressureTier(0.2)];
    assert.match(text, /[Ss]top opening new/, "urgent tier forbids opening new lines of inquiry");
    assert.match(text, /submit_answer/, "urgent tier names submit_answer");
});

test("crossing below 10% yields the terminal directive — explicit submit-now instruction", () => {
    assert.equal(deadlinePressureTier(0.1), "terminal");
    assert.equal(deadlinePressureTier(0.01), "terminal");
    assert.equal(deadlinePressureTier(0), "terminal");
    const text = DEADLINE_PRESSURE_DIRECTIVES[deadlinePressureTier(0.05)];
    assert.match(text, /submit_answer NOW/, "terminal tier carries the explicit submit_answer-now instruction");
    assert.match(text, /[Dd]o not call further/, "terminal tier forbids further data tools");
    assert.match(text, /partial answer/i, "terminal tier legitimizes partial answers over silence");
});

test("escalation is monotone — directives grow more direct as budget shrinks", () => {
    const tiers = [1.0, 0.6, 0.4, 0.2, 0.05].map(deadlinePressureTier);
    const order = { none: 0, moderate: 1, urgent: 2, terminal: 3 };
    for (let i = 1; i < tiers.length; i++)
        assert.ok(order[tiers[i]] >= order[tiers[i - 1]], `tier must not de-escalate: ${tiers}`);
    assert.equal(tiers[tiers.length - 1], "terminal");
});

test("every non-none tier is defined and mentions synthesis or submission", () => {
    for (const tier of ["moderate", "urgent", "terminal"]) {
        assert.ok(DEADLINE_PRESSURE_DIRECTIVES[tier], `${tier} directive must exist`);
        assert.match(DEADLINE_PRESSURE_DIRECTIVES[tier], /submit|synthes/i);
    }
});

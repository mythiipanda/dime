import test from "node:test";
import assert from "node:assert/strict";
import { withLowReasoningEffort } from "./dist/pi-context.js";

test("injects reasoning_effort low on a bare payload", () => {
    const init = { body: JSON.stringify({ model: "m", messages: [] }) };
    const out = withLowReasoningEffort(init);
    assert.equal(JSON.parse(out.body).reasoning_effort, "low");
});

test("never clobbers an explicit effort", () => {
    const init = { body: JSON.stringify({ model: "m", reasoning_effort: "high" }) };
    const out = withLowReasoningEffort(init);
    assert.equal(JSON.parse(out.body).reasoning_effort, "high");
});

test("passes through non-json and missing bodies untouched", () => {
    assert.equal(withLowReasoningEffort(undefined), undefined);
    const bad = { body: "not-json" };
    assert.equal(withLowReasoningEffort(bad), bad);
});

test("preserves other payload fields", () => {
    const init = { body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "x" }], stream: true }) };
    const out = JSON.parse(withLowReasoningEffort(init).body);
    assert.equal(out.model, "m");
    assert.equal(out.stream, true);
    assert.equal(out.messages.length, 1);
});

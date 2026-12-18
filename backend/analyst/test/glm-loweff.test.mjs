import test from "node:test";
import assert from "node:assert/strict";

const { withLowReasoningEffortForModelPrefix } = await import("../dist/pi-context.js");

const init = (body) => ({ method: "POST", body: JSON.stringify(body) });

test("glm-model payloads gain reasoning_effort low when unset", () => {
    const out = withLowReasoningEffortForModelPrefix(init({ model: "GLM-5.3-Flash", messages: [] }), "GLM");
    assert.equal(JSON.parse(out.body).reasoning_effort, "low");
});

test("non-glm models pass through untouched", () => {
    const original = init({ model: "DeepSeek-V4-Flash", messages: [] });
    const out = withLowReasoningEffortForModelPrefix(original, "GLM");
    assert.equal(out, original);
});

test("an explicit reasoning_effort is never overridden", () => {
    const out = withLowReasoningEffortForModelPrefix(init({ model: "GLM-5.3-Flash", reasoning_effort: "high", messages: [] }), "GLM");
    assert.equal(JSON.parse(out.body).reasoning_effort, "high");
});

test("non-json bodies and missing init pass through untouched", () => {
    const original = { method: "POST", body: "not json" };
    assert.equal(withLowReasoningEffortForModelPrefix(original, "GLM"), original);
    assert.equal(withLowReasoningEffortForModelPrefix(undefined, "GLM"), undefined);
});

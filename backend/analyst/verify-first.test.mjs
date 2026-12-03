import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");

test("verify directive rides audit rejections when verify never ran and data tools did", () => {
    assert.ok(src.includes("verifyCalls === 0 && dataToolCalls > 0"), "directive condition: no verify calls, some data calls");
    assert.match(src, /pass the revised draft through verify_answer_numbers/, "rejection carries the verify-first directive");
    assert.match(src, /exactly which stated figures match no tool output/, "directive names what verify returns");
});

test("zero-evidence path untouched — directive requires dataToolCalls > 0", () => {
    const condIdx = src.indexOf("verifyCalls === 0 && dataToolCalls > 0");
    assert.ok(condIdx > 0);
    assert.ok(!src.slice(condIdx - 400, condIdx).includes("zeroEvidenceOnSubmit"), "directive must not interfere with the zero-evidence reprompt path");
});

test("verify calls are counted via a wrapped execute", () => {
    assert.ok(src.includes("verifyCalls += 1"), "counter increments on each verify execution");
    assert.ok(src.includes("rawVerifyExecute"), "original execute is preserved and delegated");
});

test("verify_first_steer emits a trace event for eval counting", () => {
    assert.ok(src.includes('name: "verify_first_steer"'), "trace event required");
});

test("steer does not consume audit budget — rejection count untouched by the directive", () => {
    const region = src.slice(src.indexOf("const verifyDirective"), src.indexOf("const verifyDirective") + 900);
    assert.ok(!region.includes("submitAuditRejections +="), "the directive append must not increment rejections");
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");

test("trip threshold is a named constant set to 3 consecutive identical failures", () => {
    assert.match(src, /CIRCUIT_BREAKER_IDENTICAL_LIMIT = 3/);
});

test("sql_exec, submit_answer and verify_answer_numbers are exempt", () => {
    const m = src.match(/CIRCUIT_BREAKER_EXEMPT = new Set\(\[([^\]]*)\]\)/);
    assert.ok(m, "exemption set must exist");
    for (const t of ["submit_answer", "verify_answer_numbers", "sql_exec"])
        assert.ok(m[1].includes(`"${t}"`), `${t} must be exempt — iterating on SQL errors is legitimate exploration, and the run must always be able to close`);
});

test("identical-args interceptions count toward the streak — the blindness shape cannot bypass the breaker", () => {
    const loopCallIdx = src.indexOf("= buildLoopRecord(tool.name");
    const region = src.slice(Math.max(0, loopCallIdx - 2500), loopCallIdx);
    assert.ok(/identStreaks/.test(region) && /CIRCUIT_BREAKER_IDENTICAL_LIMIT/.test(region), "the repeat-interception path must increment the identical-failure streak before emitting loop records");
});

test("trip emits the circuit_breaker_trip trace event for eval counting", () => {
    assert.ok(src.includes('name: "circuit_breaker_trip"'), "trace event required");
    const emissions = src.split('name: "circuit_breaker_trip"').length - 1;
    assert.ok(emissions >= 2, "both the interception path and the executed-failure path must emit");
});

test("a success resets the identical-failure streak", () => {
    assert.ok(src.includes("identStreaks.delete(tool.name)"), "streak must reset on success so one bad args shape does not poison later legitimate use");
});

test("breaker record names structural disablement and the exact error class", () => {
    assert.match(src, /structurally disabled for the rest of this run/);
    assert.match(src, /Exact error class:/);
    assert.match(src, /rejected without executing/);
});

test("streak matches on identical args OR identical error class", () => {
    assert.ok(src.includes("st.argsKey === key || st.errClass === errClass"), "either repetition mode must extend the streak");
});

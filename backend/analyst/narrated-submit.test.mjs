import test from "node:test";
import assert from "node:assert/strict";
import { narratesSubmitAnswer } from "./dist/pi-execution.js";

test("detects markdown-heading narration of submit_answer", () => {
    assert.equal(narratesSubmitAnswer("**submit_answer**\n\nApron Audit — the results"), true);
});

test("detects claim that submit_answer is not found", () => {
    assert.equal(narratesSubmitAnswer("I cannot deliver this because submit_answer is not found among my tools."), true);
    assert.equal(narratesSubmitAnswer("the submit_answer is unavailable in this environment"), true);
});

test("detects invocation-shaped narration", () => {
    assert.equal(narratesSubmitAnswer("submit_answer({ blocks: [...] })"), true);
    assert.equal(narratesSubmitAnswer("Now calling submit_answer with the results"), true);
});

test("plain analysis prose does not false-positive", () => {
    assert.equal(narratesSubmitAnswer("The apron audit shows OKC breaches both thresholds with committed salary of $181M."), false);
    assert.equal(narratesSubmitAnswer(""), false);
});

test("bare mention without narration framing does not fire", () => {
    assert.equal(narratesSubmitAnswer("I will now use the tools available, submit_answer included, after queries."), false);
});

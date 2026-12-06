import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("intercept fires only below the 10% budget threshold and before any submission", () => {
    const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");
    assert.ok(src.includes("FORCED_SYNTHESIS_FRACTION = 0.1"), "terminal threshold must be 10% of run budget");
    const block = src.match(/if \(!tracker\.submitted && tool\.name !== "submit_answer" && remainingMs \/ tracker\.budgetMs <= FORCED_SYNTHESIS_FRACTION\)/);
    assert.ok(block, "intercept condition: unsubmitted, non-submit tool, fraction at or below threshold");
});

test("intercepted tool result is replaced entirely by the terminal synthesis directive", () => {
    const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");
    const region = src.slice(src.indexOf("terminal_synthesis_directive"), src.indexOf("terminal_synthesis_directive") + 1200);
    assert.match(region, /Call submit_answer NOW/, "directive carries the explicit submit-now instruction");
    assert.match(region, /replaced by this directive/, "directive tells the model further calls are futile — persistent replacement");
    assert.match(region, /partial answer with stated gaps is required over no answer/, "partial-over-silence is explicit");
    assert.match(region, /result\.content = \[\{ type: "text", text: JSON\.stringify\(directive\) \}\]/, "the tool result content is replaced wholesale");
});

test("submit_answer itself is never intercepted — the escape hatch stays open", () => {
    const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");
    const cond = src.match(/if \((!tracker\.submitted[^)]*)\)/);
    assert.ok(cond && cond[1].includes('tool.name !== "submit_answer"'), "submit_answer must be excluded from interception or the run can never close");
});

test("intercept emits an observable forced_synthesis_intercept event", () => {
    const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");
    assert.ok(src.includes('name: "forced_synthesis_intercept"'), "intercepts must be visible in the run trace for eval analysis");
});

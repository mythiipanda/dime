import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { elideOldToolResults } from "./dist/pi-context.js";
import { runTimeoutMs } from "./dist/analyst.js";
import { narratesSubmitAnswer, narrationIsProcessOnly, composeNarrationBlocks, normalizeLoopArgs } from "./dist/pi-execution.js";

const toolMessageArb = fc.record({
    role: fc.constant("tool"),
    name: fc.constantFrom("sql_exec", "load_skill", "run_python", "get_injuries"),
    content: fc.string({ maxLength: 3000 })
});
const otherMessageArb = fc.record({
    role: fc.constantFrom("user", "assistant", "system"),
    content: fc.string({ maxLength: 400 })
});

function toolIndexes(messages) {
    const idx = [];
    messages.forEach((m, i) => { if (m && m.role === "tool") idx.push(i); });
    return idx;
}

test("elision preserves message count and order — tool-call/result pairing is structural", () => {
    fc.assert(fc.property(
        fc.array(fc.oneof(toolMessageArb, otherMessageArb), { maxLength: 30 }),
        (messages) => {
            const { messages: out } = elideOldToolResults(messages);
            assert.equal(out.length, messages.length, "elision never drops messages — pair structure intact");
            messages.forEach((m, i) => {
                assert.equal(out[i].role, m.role, "roles never change position or value");
            });
        }
    ));
});

test("elision is crash-free on arbitrary input", () => {
    fc.assert(fc.property(
        fc.array(fc.oneof(fc.constant(null), fc.constant(undefined), fc.integer(), fc.string(), toolMessageArb, fc.constant({})), { maxLength: 20 }),
        (messages) => {
            elideOldToolResults(messages);
        }
    ));
});

test("elided tool messages form a prefix — window monotonicity", () => {
    fc.assert(fc.property(
        fc.array(fc.record({ role: fc.constant("tool"), name: fc.constant("sql_exec"), content: fc.string({ minLength: 600, maxLength: 2000 }) }), { minLength: 1, maxLength: 24 }),
        (messages) => {
            const { messages: out } = elideOldToolResults(messages);
            const idx = toolIndexes(out);
            const elidedPositions = idx.filter(i => typeof out[i].content === "string" && out[i].content.includes("[elided "));
            const positions = elidedPositions.map(i => idx.indexOf(i));
            for (let k = 1; k < positions.length; k++) {
                assert.equal(positions[k], positions[k - 1] + 1, "elided results are a contiguous prefix of the tool-result sequence");
            }
            const lastTool = idx[idx.length - 1];
            if (elidedPositions.length > 0) {
                assert.ok(!elidedPositions.includes(lastTool), "the newest tool result is never elided");
            }
        }
    ));
});

test("load_skill results are never elided regardless of age or size", () => {
    fc.assert(fc.property(
        fc.array(fc.oneof(
            fc.record({ role: fc.constant("tool"), name: fc.constant("load_skill"), content: fc.string({ minLength: 800, maxLength: 3000 }) }),
            fc.record({ role: fc.constant("tool"), name: fc.constant("sql_exec"), content: fc.string({ minLength: 800, maxLength: 3000 }) })
        ), { minLength: 10, maxLength: 20 }),
        (messages) => {
            const { messages: out } = elideOldToolResults(messages);
            messages.forEach((m, i) => {
                if (m.name === "load_skill") {
                    assert.equal(out[i].content, m.content, `load_skill at index ${i} must survive intact`);
                }
            });
        }
    ));
});

test("elided content is strictly shorter and bounded", () => {
    fc.assert(fc.property(
        fc.array(fc.record({ role: fc.constant("tool"), name: fc.constant("sql_exec"), content: fc.string({ minLength: 600, maxLength: 5000 }) }), { minLength: 12, maxLength: 18 }),
        (messages) => {
            const { messages: out } = elideOldToolResults(messages);
            messages.forEach((m, i) => {
                if (typeof out[i].content === "string" && out[i].content.includes("[elided ")) {
                    assert.ok(out[i].content.length < m.content.length, "elision strictly shrinks content");
                    assert.ok(out[i].content.length < 400, `elided content bounded near the 240-char head plus fixed suffix, got ${out[i].content.length}`);
                }
            });
        }
    ));
});

test("runTimeoutMs is finite and positive across arbitrary env input", () => {
    fc.assert(fc.property(
        fc.oneof(fc.constant(undefined), fc.string(), fc.integer().map(String), fc.double({ noNaN: false }).map(String)),
        (raw) => {
            const out = runTimeoutMs({ DIME_V2_RUN_TIMEOUT_S: raw });
            assert.equal(Number.isFinite(out), true, `must be finite, got ${out} from ${raw}`);
            assert.ok(out > 0, "never negative or zero");
            assert.ok(!Number.isNaN(out), "never NaN");
        }
    ));
});

test("submit-audit predicates never throw on arbitrary narration text", () => {
    fc.assert(fc.property(
        fc.string({ maxLength: 2000 }),
        (text) => {
            assert.equal(typeof narratesSubmitAnswer(text), "boolean");
            assert.equal(typeof narrationIsProcessOnly(text), "boolean");
        }
    ));
});

test("process-only trade narration is not salvaged as answer prose", () => {
    const processText = "This is a comprehensive trade evaluation question. Let me load the relevant skills and gather the necessary data about Giannis's contract. Now let me gather the data on the Lakers' current cap situation and tradeable assets.";
    assert.equal(narrationIsProcessOnly(processText), true);
    assert.deepEqual(composeNarrationBlocks([processText]), []);
    assert.equal(narrationIsProcessOnly("Giannis earns $58.5 million this season. The Lakers can match that salary with Reaves, Vanderbilt, Knecht and Looney."), false);
});

test("composeNarrationBlocks never throws and output is bounded", () => {
    fc.assert(fc.property(
        fc.array(fc.string({ maxLength: 1500 }), { maxLength: 10 }),
        (texts) => {
            const blocks = composeNarrationBlocks(texts);
            assert.ok(Array.isArray(blocks));
            assert.ok(blocks.length <= 3, `at most 3 blocks, got ${blocks.length}`);
            for (const b of blocks) {
                assert.equal(typeof b, "string");
            }
        }
    ));
});

test("normalizeLoopArgs is crash-free and deterministic on arbitrary args", () => {
    const arb = fc.oneof(
        { depthFactor: 0.5, maxDepth: 3 },
        fc.string(), fc.integer(), fc.boolean(), fc.constant(null),
        fc.array(fc.string(), { maxLength: 4 }),
        fc.dictionary(fc.string({ maxLength: 8 }), fc.string(), { maxKeys: 5 })
    );
    fc.assert(fc.property(
        arb,
        (args) => {
            const a = normalizeLoopArgs(args);
            const b = normalizeLoopArgs(args);
            assert.deepEqual(a, b, "deterministic — loop detection depends on stable normalization");
        }
    ));
});

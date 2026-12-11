import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateAnswerSubmission } from "../dist/submit-tool.js";

const fixtures = JSON.parse(readFileSync(new URL("./payload-leak-fixtures.json", import.meta.url)));

test("drill-evidence rc4: malformed mixed array rescues prose, drops serialization", () => {
    const validated = validateAnswerSubmission({ blocks: [fixtures.rc4_mixed_malformed] }, () => undefined);
    assert.equal(validated.blocks.length, 1);
    const text = validated.blocks[0].text;
    assert.ok(text.length > 1000, `rescued prose should be substantial, got ${text.length}`);
    assert.match(text, /five.man lineups/i);
    assert.ok(!text.includes('"kind"'), "schema keys must not survive");
    assert.ok(!text.trimStart().startsWith("["), "bracket framing must not survive");
    assert.ok(!text.includes("\\n"), "literal escapes must not survive");
});

test("drill-evidence rc8: truncated array rescues the markdown table prose", () => {
    const validated = validateAnswerSubmission({ blocks: [fixtures.rc8_truncated_array] }, () => undefined);
    const text = validated.blocks[0].text;
    assert.match(text, /Top 5 Scorers/i);
    assert.match(text, /\| Rank \|/);
    assert.ok(!text.includes('"kind"'));
});

test("drill-evidence rc7: object-fragment paste rescues embedded prose only", () => {
    const validated = validateAnswerSubmission({ blocks: [fixtures.rc7_fragment] }, () => undefined);
    const text = validated.blocks[0].text;
    assert.match(text, /silver_lineups/);
    assert.ok(!text.includes('"columns"'), "artifact schema keys must not survive");
    assert.ok(!text.trimStart().startsWith(","), "fragment framing must not survive");
});

test("keys-only payload with no prose-grade content is rejected honestly", () => {
    const keys = '[{"kind": "table", "title": "short", "columns": []}]';
    assert.throws(() => validateAnswerSubmission({ blocks: [keys] }, () => undefined), /no answer prose/);
});

test("ordinary prose and bracketed citations pass through untouched", () => {
    const prose = "The answer is 42.5 with margin 17.8. [1] citation note. ".repeat(4);
    const validated = validateAnswerSubmission({ blocks: [prose] }, () => undefined);
    assert.equal(validated.blocks[0].text, prose.trim());
});

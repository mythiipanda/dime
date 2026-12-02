import assert from "node:assert/strict";
import { test } from "node:test";
import { extractNarratedSubmissionPayload, stripToolCallMarkup, validateAnswerSubmission } from "../dist/submit-tool.js";
import { salvageNarrationSubmission } from "../dist/pi-execution.js";

const FS3_SHAPE = '[[{"text": "The Celtics carry $241.5M in committed 2025-26 salary, leaving them $27.1M below the second apron with almost no midseason flexibility.", "anchors": []}]]';

function assistantMessage(text) {
    return { role: "assistant", content: [{ type: "text", text }] };
}

test("extractNarratedSubmissionPayload recovers the double-array-wrapped dump FS3 captured", () => {
    const parsed = extractNarratedSubmissionPayload(FS3_SHAPE);
    assert.ok(parsed, "nested-wrap payload should parse");
    assert.equal(parsed.blocks.length, 1);
    assert.match(parsed.blocks[0].text, /241\.5M/);
});

test("extractNarratedSubmissionPayload recovers single-array dumps and object shapes", () => {
    const single = extractNarratedSubmissionPayload('[{"text": "Payroll at $241.5M."}]');
    assert.ok(single, "single-array dump should parse");
    assert.equal(single.blocks.length, 1);
    const objectShape = extractNarratedSubmissionPayload('{"blocks": [{"text": "Payroll at $241.5M."}]}');
    assert.ok(objectShape, "canonical object shape still parses");
});

test("salvageNarrationSubmission validates the recovered payload instead of composing raw JSON", () => {
    const submission = salvageNarrationSubmission(
        [assistantMessage(FS3_SHAPE)],
        (input) => {
            try {
                return validateAnswerSubmission(input, () => undefined);
            } catch {
                return undefined;
            }
        }
    );
    assert.ok(submission, "a submission should be recovered");
    const text = submission.blocks.map(b => b.text).join("\n");
    assert.ok(!/"\s*text\s*"\s*:/.test(text) && !text.includes("[{"), `answer text must not contain submission structure, got: ${text.slice(0, 120)}`);
    assert.match(text, /241\.5M/);
});

test("composed fallback strips even a truncated unparseable dump from user-facing prose", () => {
    const truncated = "The Celtics sit $27.1M below the second apron with $241.5M committed across 14 roster spots this season, which constrains every midseason move they can make.\n[[{\"text\": \"Celtics payroll at $241.5M";
    const submission = salvageNarrationSubmission([assistantMessage(truncated)]);
    assert.ok(submission, "fallback composition should produce a submission");
    const text = submission.blocks.map(b => b.text).join("\n");
    assert.ok(!text.includes('"text"') && !text.includes("[{"), `truncated dump must not leak, got: ${text.slice(-120)}`);
    assert.match(text, /27\.1M/);
});

test("stripToolCallMarkup removes embedded dumps but never touches plain prose", () => {
    const prose = "The Celtics are $27.1M below the second apron with $241.5M committed. That leaves minimal flexibility for midseason additions.";
    assert.equal(stripToolCallMarkup(prose), prose);
    const mixed = `Analysis first.\n${FS3_SHAPE}\nClosing note.`;
    const stripped = stripToolCallMarkup(mixed);
    assert.ok(!stripped.includes('"text"'), "embedded dump stripped");
    assert.ok(stripped.includes("Analysis first.") && stripped.includes("Closing note."), "surrounding prose survives");
});

test("validateAnswerSubmission strips a dump pasted inside a submitted block", () => {
    const submission = validateAnswerSubmission(
        { blocks: [{ text: `Real answer with $241.5M committed.\n${FS3_SHAPE}`, anchors: [] }] },
        () => undefined
    );
    assert.equal(submission.blocks.length, 1);
    assert.ok(!submission.blocks[0].text.includes('"text"'), "pasted dump stripped from the block");
    assert.match(submission.blocks[0].text, /241\.5M/);
});

test("stripToolCallMarkup also removes canonical object-shaped dumps", () => {
    const mixed = 'Leading prose with $241.5M committed.\n{"blocks": [{"text": "dumped", "anchors": []}], "artifacts": []}';
    const stripped = stripToolCallMarkup(mixed);
    assert.ok(!stripped.includes('"blocks"'), "object-shaped dump stripped");
    assert.match(stripped, /241\.5M/);
});

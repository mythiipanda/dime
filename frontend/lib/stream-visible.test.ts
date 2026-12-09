import test from "node:test";
import assert from "node:assert/strict";
import { visibleStreamText } from "./stream/events";

const PROSE = "The Celtics carry $241.5M in committed salary this season. ";
const DUMP = '[[{"text": "The Celtics carry $241.5M in committed 2025-26 salary.", "anchors": []}]]';

test("a partial submission marker never renders at any incremental step", () => {
    let raw = "";
    const steps = (PROSE + DUMP).match(/[\s\S]{1,5}/g) ?? [];
    for (const piece of steps) {
        raw += piece;
        const visible = visibleStreamText(raw);
        assert.ok(!visible.includes('"text"'), `step ${raw.length}: marker fragment leaked: ${JSON.stringify(visible.slice(-40))}`);
        assert.ok(!/\[\s*\[?\s*\{/.test(visible), `step ${raw.length}: structure brackets leaked: ${JSON.stringify(visible.slice(-40))}`);
    }
});

test("once the full marker lands, everything from the structure start is hidden", () => {
    const raw = PROSE + DUMP.slice(0, 30);
    const visible = visibleStreamText(raw);
    assert.equal(visible, PROSE);
    assert.ok(!visible.includes("[["), "structure start hidden");
    assert.ok(!visible.includes('"text"'), "marker hidden");
});

test("prose before the dump stays visible, minus only the small holdback tail", () => {
    const raw = PROSE + "Extra analysis sentence here.";
    const visible = visibleStreamText(raw);
    assert.ok(visible.includes("The Celtics carry $241.5M"), "leading prose renders");
    assert.ok(visible.length >= raw.length - 24, "holdback never exceeds 24 chars");
});

test("a truncated dump tail stays hidden", () => {
    const raw = PROSE + 'More prose. [[{"te';
    const visible = visibleStreamText(raw);
    assert.ok(visible.includes("More prose."), "prose survives");
    assert.ok(!visible.includes("[["), "truncated dump tail hidden");
});

test("plain prose with no dump passes through untouched", () => {
    const plain = "The Celtics are $27.1M below the second apron with minimal flexibility.";
    assert.equal(visibleStreamText(plain), plain);
});

test("ordinary prose ending in a quote is not held back", () => {
    const prose = 'The one-line read is "elite defender with limited offensive onus."';
    assert.equal(visibleStreamText(prose), prose);
});

test("object-shaped blocks marker is caught the same way", () => {
    const raw = PROSE + '{"blocks": [{"text": "dump"}]}';
    const visible = visibleStreamText(raw);
    assert.ok(!visible.includes('"blocks"'), "object marker hidden");
});

test("array-of-strings submission payloads never render at any incremental step", () => {
    const dump = '["Mini-RAPM Model Results", "", "### Requested deliverables\\n\\n| Player | Value |"]';
    let raw = "";
    const steps = dump.match(/[\s\S]{1,4}/g) ?? [];
    for (const piece of steps) {
        raw += piece;
        const visible = visibleStreamText(raw);
        assert.ok(!visible.includes('["'), `step ${raw.length}: array serialization leaked: ${JSON.stringify(visible)}`);
        assert.ok(!visible.includes('\\n'), `step ${raw.length}: escaped newline leaked: ${JSON.stringify(visible)}`);
    }
    assert.equal(visibleStreamText(dump), "");
});

test("escaped submission JSON is hidden without parsing it", () => {
    const raw = 'Prose before the payload. {\\"blocks\\": [{\\"text\\": \\"dump\\"}]}';
    assert.equal(visibleStreamText(raw), "Prose before the payload. ");
    const quoted = 'Prose before the payload. "{\\"blocks\\": [{\\"text\\": \\"dump\\"}]}';
    assert.equal(visibleStreamText(quoted), "Prose before the payload. ");
});

test("submission narration and its code fence are part of the hidden payload", () => {
    const raw = '**submit_answer**\n\n```json\n{\n  "blocks": [{ "text": "dump" }]\n}';
    assert.equal(visibleStreamText(raw), "");
    const ready = '**Answer (ready for submission)**\n\n```json!artifact\n[\n  { "text": "dump" }\n]';
    assert.equal(visibleStreamText(ready), "");
});

test("multi-string bracket payloads are suppressed even when they start mid-line", () => {
    const raw = 'Result: ["first block", "second block\\nwith escapes"]';
    assert.equal(visibleStreamText(raw), "Result: ");
    const incomplete = 'Result: ["first block", "second';
    assert.equal(visibleStreamText(incomplete), "Result: ");
});

test("partial artifact JSON is held before its kind marker completes", () => {
    const prefix = "Clean prose first.\n\n";
    const dump = '{ "kind": "table", "title": "serialization noise" }';
    let raw = prefix;
    for (const piece of dump.match(/[\s\S]{1,3}/g) ?? []) {
        raw += piece;
        const visible = visibleStreamText(raw);
        assert.ok(!visible.includes('"kind"'), `artifact fragment leaked at ${raw.length}: ${JSON.stringify(visible.slice(-50))}`);
    }
    assert.equal(visibleStreamText(prefix + dump), prefix);
});

test("escaped array payload fragments stay held between the backslash and quote", () => {
    const dump = String.raw`[{\"text\": \"serialization noise\"}]`;
    let raw = "";
    for (const piece of dump.match(/[\s\S]{1,2}/g) ?? []) {
        raw += piece;
        const visible = visibleStreamText(raw);
        assert.ok(!visible.includes("\\"), `escape fragment leaked at ${raw.length}: ${JSON.stringify(visible)}`);
        assert.ok(!visible.includes("text"), `key fragment leaked at ${raw.length}: ${JSON.stringify(visible)}`);
    }
    assert.equal(visibleStreamText(dump), "");
});

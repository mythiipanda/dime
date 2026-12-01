import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { slimRepeatResult } from "../dist/pi-execution.js";

function priorRecord(text) {
    return {
        ref: "abc123",
        tool: "sql_exec",
        response: {
            isError: false,
            structuredContent: { tool: "sql_exec", ok: true, rows: [{ a: 1 }] },
            content: [{ type: "text", text }],
        },
    };
}

test("replayed interception carries the cached rows, not just the notice", () => {
    const rowsText = '{"tool":"sql_exec","rows":[{"TEAM":"MEM","payroll":151670000}],"row_count":1}';
    const out = slimRepeatResult(priorRecord(rowsText), "reused result of abc123");
    const text = out.content[0].text;
    assert.ok(text.includes("reused result of abc123"), "notice preserved");
    assert.ok(text.includes("151670000"), "cached rows replayed into content");
    assert.ok(text.includes("replayed rows from the cached result"), "replay labeled honestly");
});

test("replay never fabricates rows absent from the cache", () => {
    const out = slimRepeatResult(priorRecord('{"rows":[{"x":42}]}'), "notice");
    assert.ok(!out.content[0].text.includes("151670000"));
    assert.ok(out.content[0].text.includes("42"));
});

test("compacted cache markers never replay as data", () => {
    const compacted = "[compacted tool result — sql_exec, 5000 chars; re-issue the same call to re-fetch in full] head: abc";
    const out = slimRepeatResult(priorRecord(compacted), "notice");
    assert.equal(out.content[0].text, "notice");
});

test("prop: replay output is deterministic and notice always first", () => {
    fc.assert(fc.property(
        fc.string({ minLength: 10, maxLength: 500 }).filter(s => !s.startsWith("[compacted")),
        fc.string({ minLength: 5, maxLength: 80 }),
        (rowsText, notice) => {
            const a = slimRepeatResult(priorRecord(rowsText), notice);
            const b = slimRepeatResult(priorRecord(rowsText), notice);
            assert.deepEqual(a.content, b.content);
            assert.ok(a.content[0].text.startsWith(notice));
            assert.ok(a.content[0].text.includes(rowsText) || rowsText.length === 0);
        },
    ), { numRuns: 60 });
});

test("structuredContent keeps the record identity alongside the notice", () => {
    const out = slimRepeatResult(priorRecord('{"rows":[]}'), "notice");
    assert.equal(out.structuredContent.tool, "sql_exec");
    assert.equal(out.structuredContent.ref, "abc123");
    assert.equal(out.structuredContent.result, "notice");
});

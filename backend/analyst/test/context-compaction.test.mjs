import test from "node:test";
import assert from "node:assert/strict";
import { compactAgedToolResults, compactedResultText } from "../dist/context-compaction.js";

function toolResult(toolName, text, extra = {}) {
    return { role: "toolResult", toolCallId: "id-" + Math.random(), toolName, content: [{ type: "text", text }], isError: false, timestamp: 1, ...extra };
}
function user(text) {
    return { role: "user", content: [{ type: "text", text }] };
}
function assistant(text) {
    return { role: "assistant", content: [{ type: "text", text }] };
}
const big = (n, tag = "x") => tag.repeat(n);

test("recent results stay verbatim regardless of size", () => {
    const msgs = [
        user("task"),
        toolResult("sql_exec", big(5000)),
        assistant("next"),
        toolResult("sql_exec", big(4000)),
        assistant("more"),
        toolResult("run_python", big(3000)),
    ];
    const out = compactAgedToolResults(msgs);
    assert.equal(out[1].content[0].text.length, 5000);
    assert.equal(out[3].content[0].text.length, 4000);
    assert.equal(out[5].content[0].text.length, 3000);
});

test("aged large results compact into a structured payload with tool name and size", () => {
    const msgs = [
        toolResult("sql_exec", big(5000), { toolCallId: "tc-1" }),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const out = compactAgedToolResults(msgs);
    const text = out[0].content[0].text;
    assert.ok(text.length < 900, `compacted length ${text.length}`);
    assert.match(text, /"tool":"sql_exec"/);
    assert.match(text, /"original_chars":5000/);
    assert.match(text, /retrieval/);
    assert.ok(!text.includes("re-issue the same call to re-fetch"), "the contradictory re-issue instruction is gone");
});

test("compacted payload carries ref, row count, columns and read_source retrieval", () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ player: "P" + i, pts: i, min: 30 }));
    const body = JSON.stringify({ ok: true, rows, row_count: 40, meta: { note: "x".repeat(4000) } });
    const msgs = [
        toolResult("sql_exec", body, { toolCallId: "tc-ref" }),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const out = compactAgedToolResults(msgs, { resolveRef: () => "ref-abc-123" });
    const text = out[0].content[0].text;
    assert.match(text, /"ref":"ref-abc-123"/);
    assert.match(text, /"row_count":40/);
    assert.match(text, /"columns":\["player","pts","min"\]/);
    assert.match(text, /tools\.read_source/);
    assert.match(text, /ref-abc-123/);
    assert.match(text, /inside codemode/);
    assert.match(text, /duplicate guard intercepts/);
});

test("ledger ref resolution falls back to refs embedded in the result text", () => {
    const body = JSON.stringify({ ref: "embedded-ref-9", rows: [{ a: 1 }], row_count: 1, pad: "y".repeat(4000) });
    const msgs = [
        toolResult("sql_exec", body),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const out = compactAgedToolResults(msgs);
    assert.match(out[0].content[0].text, /"ref":"embedded-ref-9"/);
});

test("evidence cited in the live draft stays uncompressed", () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ player: "P" + i, pts: i }));
    const body = JSON.stringify({ ok: true, rows, row_count: 40, meta: { note: "x".repeat(4000) } });
    const msgs = [
        toolResult("sql_exec", body, { toolCallId: "tc-cited" }),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const cited = compactAgedToolResults(msgs, {
        resolveRef: () => "cited-ref",
        citedRefs: () => new Set(["cited-ref"]),
    });
    assert.equal(cited[0].content[0].text, body, "cited evidence must stay verbatim");
    const uncited = compactAgedToolResults(msgs, {
        resolveRef: () => "cited-ref",
        citedRefs: () => new Set(["someone-else"]),
    });
    assert.match(uncited[0].content[0].text, /compacted tool result/);
});

test("small results never compact regardless of age", () => {
    const msgs = [
        toolResult("sql_exec", big(1199)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const out = compactAgedToolResults(msgs);
    assert.equal(out[0].content[0].text.length, 1199);
});

test("reference-bearing tools never compact", () => {
    for (const name of ["load_skill", "warehouse_schema", "submit_answer", "verify_answer_numbers", "run_status"]) {
        const msgs = [
            toolResult(name, big(6000)),
            toolResult("sql_exec", big(100)),
            toolResult("sql_exec", big(100)),
            toolResult("sql_exec", big(100)),
        ];
        const out = compactAgedToolResults(msgs);
        assert.equal(out[0].content[0].text.length, 6000, `${name} must stay verbatim`);
    }
});

test("non-toolResult messages are byte-identical — cache stability of the conversation spine", () => {
    const msgs = [
        { role: "system", content: [{ type: "text", text: big(3000, "sys") }] },
        user("the original task"),
        assistant("reasoning and tool calls"),
        toolResult("sql_exec", big(5000)),
        assistant("more reasoning"),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const out = compactAgedToolResults(msgs);
    assert.equal(out[0], msgs[0]);
    assert.equal(out[1], msgs[1]);
    assert.equal(out[2], msgs[2]);
    assert.equal(out[4], msgs[4]);
});

test("idempotent and deterministic across repeated application", () => {
    const msgs = [
        toolResult("sql_exec", big(5000)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const once = compactAgedToolResults(msgs);
    const twice = compactAgedToolResults(once);
    assert.deepEqual(JSON.stringify(once), JSON.stringify(twice));
    const again = compactAgedToolResults(msgs);
    assert.equal(JSON.stringify(once), JSON.stringify(again));
});

test("image-bearing results never compact", () => {
    const msgs = [
        toolResult("get_shot_chart", big(5000), { content: [{ type: "image", data: "x" }, { type: "text", text: big(5000) }] }),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const out = compactAgedToolResults(msgs);
    assert.notEqual(out[0].content[0].type, undefined);
    assert.equal(out[0].content.length, 2);
});

test("error results compact like normal ones — failed reconnaissance is superseded too", () => {
    const msgs = [
        toolResult("sql_exec", big(5000), { isError: true }),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
        toolResult("sql_exec", big(100)),
    ];
    const out = compactAgedToolResults(msgs);
    assert.match(out[0].content[0].text, /compacted tool result/);
});

test("compactedResultText carries size and head deterministically", () => {
    const text = compactedResultText("run_python", "abcdef".repeat(100), 10);
    assert.match(text, /run_python/);
    assert.match(text, /"original_chars":600/);
    assert.ok(text.includes("head: abcdefabcd".slice(0, 16)) || text.includes("head: abcdefabc"));
});

test("compactedResultText without a ledger ref gives a no-ref retrieval path", () => {
    const text = compactedResultText("run_python", "z".repeat(2000), 10);
    assert.match(text, /no source ref was recorded/);
    assert.ok(!text.includes("tools.read_source"));
});

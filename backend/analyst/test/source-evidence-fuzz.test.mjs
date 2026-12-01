import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { sourceEvidenceCard } from "../dist/python-tools.js";

const junkJson = fc.oneof(
    { depthFactor: 0.3, maxDepth: 4 },
    fc.constant(null),
    fc.integer(),
    fc.double({ noNaN: false }),
    fc.boolean(),
    fc.string({ maxLength: 200 }),
    fc.constant(""),
    fc.constant("\0\0"),
    fc.constant("{not json"),
    fc.constant('{"ok": false'),
    fc.array(fc.oneof(fc.string(), fc.integer(), fc.constant(null)), { maxLength: 8 }),
    fc.dictionary(fc.string({ maxLength: 10 }), fc.oneof(fc.string({ maxLength: 40 }), fc.integer(), fc.constant(null), fc.boolean()), { maxKeys: 6 })
);

const garbageContent = fc.array(
    fc.oneof(
        fc.constant(null),
        fc.record({ type: fc.constant("text"), text: junkJson }),
        fc.record({ type: fc.string({ maxLength: 10 }), text: fc.option(fc.string({ maxLength: 100 }), { nil: undefined }) }),
        fc.integer(),
        fc.string()
    ),
    { maxLength: 5 }
);

const garbageRecord = fc.record({
    ref: fc.oneof(fc.string({ maxLength: 30 }), fc.integer(), fc.constant(null)),
    callId: fc.string({ maxLength: 20 }),
    tool: fc.string({ maxLength: 30 }),
    args: fc.option(fc.dictionary(fc.string({ maxLength: 8 }), junkJson, { maxKeys: 4 }), { nil: undefined }),
    response: fc.record({
        content: garbageContent,
        structuredContent: fc.option(junkJson, { nil: undefined }),
        isError: fc.option(fc.boolean(), { nil: undefined })
    }, { requiredKeys: [] })
});

const jsonRoundTrip = (value) => JSON.parse(JSON.stringify(value));

test("sourceEvidenceCard never throws on adversarial source records", () => {
    fc.assert(fc.property(garbageRecord, (generated) => {
        const record = jsonRoundTrip(generated);
        const card = sourceEvidenceCard(record);
        assert.ok(card && typeof card === "object", "card must always be an object");
        assert.ok(typeof card.tool === "string" || card.tool !== undefined, "tool key survives");
    }), { numRuns: 400 });
});

test("truncated/non-JSON python stdout degrades to raw text never a crash", () => {
    const truncations = [
        '{"ok": true, "rows": [{"a": 1',
        '{"ok": tru',
        "{",
        "\\x00\\x01binary",
        "a".repeat(5000),
        '{"ok":false,"error":"x"}{"second":"json"}',
    ];
    for (const text of truncations) {
        const card = sourceEvidenceCard({
            ref: "r1", callId: "c1", tool: "sql_exec",
            response: { content: [{ type: "text", text }], isError: false }
        });
        assert.ok(card && typeof card === "object", `truncated input crashed: ${text.slice(0, 30)}`);
    }
});

test("structuredContent garbage shapes never crash evidence building", () => {
    fc.assert(fc.property(junkJson, (generated) => {
        const structured = jsonRoundTrip(generated);
        const card = sourceEvidenceCard({
            ref: "r1", callId: "c1", tool: "get_comps",
            response: { content: [], structuredContent: structured, isError: false }
        });
        assert.ok(card && typeof card === "object");
    }), { numRuns: 300 });
});

test("missing/null response pieces never crash", () => {
    const degenerates = [
        { ref: "r", callId: "c", tool: "t", response: {} },
        { ref: "r", callId: "c", tool: "t", response: { content: null } },
        { ref: "r", callId: "c", tool: "t", response: { content: [null, null] } },
        { ref: "r", callId: "c", tool: "t", response: { content: [{ type: "text" }] } },
    ];
    for (const record of degenerates) {
        try {
            const card = sourceEvidenceCard(record);
            assert.ok(card && typeof card === "object");
        } catch (error) {
            assert.fail(`degenerate record threw: ${error.message}`);
        }
    }
});

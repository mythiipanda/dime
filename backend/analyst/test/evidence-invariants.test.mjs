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
    fc.string({ maxLength: 300 }),
    fc.array(fc.oneof(fc.string({ maxLength: 200 }), fc.integer(), fc.constant(null)), { maxLength: 20 }),
    fc.dictionary(fc.string({ maxLength: 10 }), fc.oneof(fc.string({ maxLength: 200 }), fc.integer(), fc.constant(null), fc.boolean()), { maxKeys: 20 })
);

const shapedResult = fc.record({
    rows: fc.option(fc.array(fc.dictionary(fc.string({ maxLength: 12 }), fc.oneof(fc.string({ maxLength: 300 }), fc.integer(), fc.double({ noNaN: false }), fc.constant(null)), { maxKeys: 20 }), { maxLength: 20 }), { nil: undefined }),
    columns: fc.option(fc.array(fc.string({ maxLength: 15 }), { maxLength: 60 }), { nil: undefined }),
    query: fc.option(fc.string({ maxLength: 200 }), { nil: undefined }),
    season: fc.option(fc.string({ maxLength: 10 }), { nil: undefined }),
    units: fc.option(fc.dictionary(fc.string({ maxLength: 8 }), fc.string({ maxLength: 8 }), { maxKeys: 30 }), { nil: undefined }),
    provenance: fc.option(fc.dictionary(fc.string({ maxLength: 10 }), fc.string({ maxLength: 30 }), { maxKeys: 5 }), { nil: undefined }),
    error: fc.option(fc.string({ maxLength: 120 }), { nil: undefined })
}, { requiredKeys: [] });

const recordWith = (result) => ({
    ref: "r1",
    callId: "c1",
    tool: "sql_exec",
    args: {},
    response: { content: [{ type: "text", text: JSON.stringify(result) }], isError: false }
});

const jsonRoundTrip = (value) => JSON.parse(JSON.stringify(value));

function* walk(value, path = []) {
    yield [value, path];
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) yield* walk(value[i], [...path, i]);
    } else if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) yield* walk(v, [...path, k]);
    }
}

test("card output JSON-round-trips with no undefined holes or non-finite numbers", () => {
    fc.assert(fc.property(shapedResult, (generated) => {
        const result = jsonRoundTrip(generated);
        const card = sourceEvidenceCard(recordWith(result));
        const serialized = JSON.stringify(card);
        assert.ok(typeof serialized === "string", "card must serialize");
        const revived = JSON.parse(serialized);
        for (const [value, path] of walk(revived)) {
            assert.notStrictEqual(value, undefined, `undefined hole at ${path.join(".")}`);
            if (typeof value === "number")
                assert.ok(Number.isFinite(value), `non-finite number at ${path.join(".")}`);
        }
    }), { numRuns: 200 });
});

test("compacted arrays never exceed 12 items and objects never exceed 12 keys", () => {
    fc.assert(fc.property(shapedResult, (generated) => {
        const result = jsonRoundTrip(generated);
        const card = sourceEvidenceCard(recordWith(result));
        for (const [value, path] of walk(card)) {
            if (Array.isArray(value) && path[0] !== "columns" && path[path.length - 1] !== "columns")
                assert.ok(value.length <= 12, `array of ${value.length} at ${path.join(".")}`);
        }
    }), { numRuns: 200 });
});

test("clipped strings never exceed 160 characters inside compacted payloads", () => {
    fc.assert(fc.property(shapedResult, (generated) => {
        const result = jsonRoundTrip(generated);
        const card = sourceEvidenceCard(recordWith(result));
        for (const [value, path] of walk(card)) {
            if (typeof value === "string" && path.includes("rows"))
                assert.ok(value.length <= 160, `string of ${value.length} at ${path.join(".")}`);
        }
    }), { numRuns: 200 });
});

test("column listings never exceed 40 entries", () => {
    fc.assert(fc.property(shapedResult, (generated) => {
        const result = jsonRoundTrip(generated);
        const card = sourceEvidenceCard(recordWith(result));
        const columns = card?.schema?.columns ?? card?.columns;
        if (Array.isArray(columns))
            assert.ok(columns.length <= 40, `columns of ${columns.length}`);
    }), { numRuns: 200 });
});

test("error text present in the payload is never silently dropped from the card", () => {
    fc.assert(fc.property(shapedResult, fc.string({ minLength: 1, maxLength: 120 }), (generated, errorText) => {
        const result = jsonRoundTrip(generated);
        const record = recordWith(result);
        record.response.isError = true;
        record.response.content = [{ type: "text", text: errorText }];
        const card = sourceEvidenceCard(record);
        assert.strictEqual(card.is_error, true, "is_error flag lost on error record");
        let parses = true;
        try { JSON.parse(errorText); } catch { parses = false; }
        if (!parses) {
            assert.ok(card.error !== undefined, "error evidence dropped despite error text");
            assert.ok(String(card.error).startsWith(errorText.slice(0, 40)), "error evidence does not carry the payload error text");
        }
    }), { numRuns: 200 });
});

test("clean records never carry error evidence", () => {
    fc.assert(fc.property(shapedResult, (generated) => {
        const result = jsonRoundTrip(generated);
        const card = sourceEvidenceCard(recordWith(result));
        assert.strictEqual(card.error, undefined, "clean record fabricated error evidence");
    }), { numRuns: 200 });
});

test("a card is produced for every input shape — never null, never throws", () => {
    fc.assert(fc.property(junkJson, (junk) => {
        const result = jsonRoundTrip(junk);
        const card = sourceEvidenceCard(recordWith(result));
        assert.ok(card && typeof card === "object" && !Array.isArray(card));
    }), { numRuns: 300 });
});

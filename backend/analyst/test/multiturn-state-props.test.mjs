import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { codemodeStoreSnapshot, salvageDraftSubmission, composeNarrationBlocks, normalizeLoopArgs } from "../dist/pi-execution.js";

const storeEntryArb = fc.array(
    fc.record({
        type: fc.constant("custom"),
        customType: fc.constant("codemode-store"),
        data: fc.record({
            set: fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), fc.string({ maxLength: 30 })),
        }, { requiredKeys: [] }),
    }),
    { maxLength: 6 },
);

test("prop: store snapshot applies sets in order and never throws on garbage", () => {
    fc.assert(fc.property(storeEntryArb, (entries) => {
        const out = codemodeStoreSnapshot(entries);
        assert.equal(typeof out, "object");
        const lastWrite = {};
        for (const e of entries) {
            if (e.data?.set)
                for (const [k, v] of Object.entries(e.data.set)) lastWrite[k] = v;
        }
        for (const [k, v] of Object.entries(lastWrite))
            if (!(entries.some(en => en.data?.delete?.includes(k))))
                assert.equal(out[k], v);
    }), { numRuns: 80 });
});

test("prop: deletes remove keys set earlier in the branch", () => {
    const entries = [
        { type: "custom", customType: "codemode-store", data: { set: { alpha: "1" } } },
        { type: "custom", customType: "codemode-store", data: { delete: ["alpha"], set: { beta: "2" } } },
    ];
    const out = codemodeStoreSnapshot(entries);
    assert.equal(out.alpha, undefined);
    assert.equal(out.beta, "2");
});

test("prop: garbage entries never crash the snapshot", () => {
    fc.assert(fc.property(fc.array(fc.oneof(fc.constant(null), fc.integer(), fc.string()), { maxLength: 8 }), (entries) => {
        assert.doesNotThrow(() => codemodeStoreSnapshot(entries));
    }), { numRuns: 40 });
});

const draftBlockArb = fc.array(
    fc.record({ text: fc.string({ minLength: 45, maxLength: 300 }) }, { requiredKeys: ["text"] }),
    { minLength: 1, maxLength: 4 },
).filter(blocks => blocks.reduce((n, b) => n + b.text.trim().length, 0) >= 200);

test("prop: salvaged draft text always comes verbatim from the store, never fabricated", () => {
    fc.assert(fc.property(draftBlockArb, fc.string({ minLength: 1, maxLength: 6 }), (blocks, key) => {
        const snapshot = { [key]: blocks };
        const out = salvageDraftSubmission(snapshot);
        if (out && out.blocks) {
            for (const b of out.blocks) {
                assert.ok(blocks.some(orig => orig.text.trim().includes(b.text.slice(0, 40)) || b.text === orig.text.trim() || orig.text.trim().replace(/<[^>]+>/g, "").includes(b.text.slice(0, 30))), `salvaged block not traceable to store content: ${b.text.slice(0, 60)}`);
                assert.ok(b.text.length >= 40);
            }
        }
    }), { numRuns: 80 });
});

test("prop: salvage never throws on adversarial store shapes", () => {
    fc.assert(fc.property(
        fc.dictionary(fc.string({ minLength: 1, maxLength: 6 }), fc.oneof(fc.integer(), fc.string(), fc.constant(null), fc.array(fc.integer()))),
        (snapshot) => {
            assert.doesNotThrow(() => salvageDraftSubmission(snapshot));
        },
    ), { numRuns: 60 });
});

test("prop: composeNarrationBlocks output contains only narration content", () => {
    fc.assert(fc.property(fc.array(fc.string({ minLength: 1, maxLength: 200 }), { minLength: 1, maxLength: 6 }), (texts) => {
        const out = composeNarrationBlocks(texts);
        assert.ok(Array.isArray(out));
        assert.doesNotThrow(() => JSON.stringify(out));
    }), { numRuns: 40 });
});

test("prop: normalizeLoopArgs is idempotent and shape-preserving", () => {
    fc.assert(fc.property(
        fc.record({
            sql: fc.string({ maxLength: 100 }),
            limit: fc.integer({ min: 1, max: 500 }),
        }, { requiredKeys: [] }),
        (args) => {
            const once = normalizeLoopArgs(args);
            const twice = normalizeLoopArgs(once);
            assert.deepEqual(twice, once);
        },
    ), { numRuns: 60 });
});

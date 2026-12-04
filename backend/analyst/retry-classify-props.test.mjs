import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { classifyFailureKind } from "./dist/pi-execution.js";

test("classifyFailureKind never throws on arbitrary evidence and returns a bounded kind", () => {
    const errorArb = fc.oneof(
        fc.string({ maxLength: 500 }).map(message => new Error(message)),
        fc.string({ maxLength: 500 }),
        fc.constant(null),
        fc.constant(undefined),
        fc.integer(),
        fc.record({ message: fc.string({ maxLength: 200 }) })
    );
    const sessionArb = fc.oneof(
        fc.constant(null),
        fc.constant(undefined),
        fc.record({
            messages: fc.array(fc.record({
                role: fc.constantFrom("assistant", "user", "toolResult"),
                errorMessage: fc.oneof(fc.string({ maxLength: 300 }), fc.constant(undefined), fc.integer())
            }), { maxLength: 8 })
        })
    );
    fc.assert(fc.property(
        fc.string({ minLength: 1, maxLength: 30 }),
        errorArb,
        sessionArb,
        fc.oneof(fc.constant(undefined), fc.string({ maxLength: 200 })),
        (kind, error, session, extra) => {
            const out = classifyFailureKind(kind, error, session, extra);
            assert.equal(typeof out, "string");
            if (kind !== "model") {
                assert.equal(out, kind, "non-model kinds pass through unchanged");
            } else {
                assert.ok(out === "model" || out === "quota", `model failures classify to model-or-quota only, got ${out}`);
            }
        }
    ));
});

test("classifyFailureKind detects rate-limit evidence deterministically", () => {
    fc.assert(fc.property(
        fc.constantFrom("rate limit exceeded", "Error 429 too many requests", "quota exceeded for the day"),
        (evidence) => {
            const a = classifyFailureKind("model", new Error(evidence), null);
            const b = classifyFailureKind("model", new Error(evidence), null);
            assert.equal(a, b, "same evidence, same verdict");
            assert.equal(a, "quota", `rate-limit evidence must classify as quota: ${evidence}`);
        }
    ));
});

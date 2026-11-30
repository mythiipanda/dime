import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { parseBody, HttpError } from "./dist/http.js";
import { validationDetails, validationDetail } from "./dist/http-validation.js";
import { analystRequestSchema } from "./dist/analyst.js";

const adversarial = fc.oneof(
    { depthFactor: 0.4, maxDepth: 5 },
    fc.constant(null),
    fc.constant(undefined),
    fc.integer(),
    fc.double({ noNaN: false }),
    fc.string({ maxLength: 2000 }),
    fc.constant(""),
    fc.constant("\0\0\0"),
    fc.constant("__proto__"),
    fc.array(fc.oneof(fc.string(), fc.constant(null), fc.integer()), { maxLength: 20 }),
    fc.dictionary(fc.string({ maxLength: 20 }), fc.oneof(fc.string({ maxLength: 300 }), fc.constant(null), fc.integer(), fc.boolean()), { maxKeys: 12 }),
    fc.constant({ q: null }), fc.constant({ q: 42 }), fc.constant({ q: [] }),
    fc.constant({ q: "x", thread: "t" }),
    fc.constant({ __proto__: { q: "x" }, q: "ok" }),
    fc.constant({ q: "ok", constructor: "evil", prototype: "evil" })
);

test("parseBody on adversarial input only ever throws HttpError 422, never a host crash", () => {
    fc.assert(fc.property(
        adversarial,
        (input) => {
            try {
                parseBody(analystRequestSchema, input);
            } catch (err) {
                assert.ok(err instanceof HttpError, `non-HttpError escape: ${err?.constructor?.name}: ${err?.message?.slice?.(0, 120)}`);
                assert.equal(err.status, 422, `validation failures are 422, got ${err.status}`);
                assert.ok(Array.isArray(err.detail), "detail is a list of validation issues");
                for (const d of err.detail) {
                    assert.ok(typeof d.type === "string" && d.type.length > 0);
                    assert.ok(Array.isArray(d.loc));
                    assert.ok(typeof d.msg === "string");
                    assert.equal(typeof d.url, "string", "pydantic-style error url present");
                }
                return;
            }
        }
    ));
});

test("parseBody accepts well-formed analyst requests unchanged", () => {
    fc.assert(fc.property(
        fc.record({
            q: fc.string({ minLength: 1, maxLength: 500 }).filter(s => s.trim().length > 0),
            model: fc.constant(undefined)
        }),
        (input) => {
            const out = parseBody(analystRequestSchema, input);
            assert.equal(out.q, input.q, "valid input passes through untouched");
        }
    ));
});

test("validationDetails output is deterministic and JSON-serializable", () => {
    fc.assert(fc.property(
        adversarial,
        (input) => {
            const a = validationDetails(analystRequestSchema, input);
            const b = validationDetails(analystRequestSchema, input);
            assert.deepEqual(a, b, "same input, same details");
            for (const d of a) {
                const round = JSON.parse(JSON.stringify(d));
                assert.ok(round.type && round.msg, "details survive serialization with their keys");
            }
        }
    ));
});

test("validationDetails never throws on deeply nested or pathological input", () => {
    const nested = fc.oneof(
        fc.constant(JSON.parse('{"q":' + '['.repeat(200) + '1' + ']'.repeat(200) + '}')),
        fc.constant({ q: "x", context: { entities: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i])) } }),
        fc.constant({ q: "💯".repeat(500) }),
        fc.constant({ q: "x", extra_unknown_field: { deep: { deeper: [1, 2, { deepest: "x" }] } } })
    );
    fc.assert(fc.property(nested, (input) => {
        validationDetails(analystRequestSchema, input);
    }));
});

test("validationDetail output always carries the pydantic shape", () => {
    fc.assert(fc.property(
        fc.string({ maxLength: 40 }),
        fc.array(fc.oneof(fc.string({ maxLength: 20 }), fc.integer()), { maxLength: 6 }),
        fc.string({ maxLength: 200 }),
        fc.oneof(fc.string(), fc.constant(null), fc.integer(), fc.constant({ a: 1 })),
        (type, loc, msg, input) => {
            const d = validationDetail(type, loc, msg, input);
            assert.equal(typeof d.type, "string");
            assert.ok(Array.isArray(d.loc));
            assert.equal(typeof d.msg, "string");
            assert.ok(d.url.startsWith("https://errors.pydantic.dev/"), "error-catalog url format stable");
        }
    ));
});

test("validation failures carry 4xx semantics — never unhandled 500-shaped output", () => {
    fc.assert(fc.property(
        adversarial,
        (input) => {
            try {
                parseBody(analystRequestSchema, input);
            } catch (err) {
                if (err instanceof HttpError) {
                    assert.ok(err.status >= 400 && err.status < 500, `client-input failures are 4xx not 5xx, got ${err.status}`);
                    JSON.stringify(err.detail);
                }
            }
        }
    ));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { encodeEvent } from "./dist/analyst.js";
import { validateAnswerArtifact } from "./dist/artifact-schemas.js";
import { validateObjectPayload } from "./dist/object-store.js";
import { compactAgedToolResults, compactedResultText } from "./dist/context-compaction.js";

function parseSse(frame) {
    const lines = frame.split("\n");
    assert.equal(lines[0].startsWith("event: "), true);
    assert.equal(lines[1].startsWith("data: "), true);
    assert.equal(lines[2], "");
    return { type: lines[0].slice(7), data: JSON.parse(lines[1].slice(6)) };
}

const jsonValue = fc.oneof(
    { depthFactor: 0.5, maxDepth: 3 },
    fc.string(), fc.integer(), fc.boolean(), fc.constant(null),
    fc.array(fc.string(), { maxLength: 4 }),
    fc.dictionary(fc.string({ maxLength: 8 }), fc.oneof(fc.string(), fc.integer(), fc.constant(null)), { maxKeys: 4 })
);

test("encodeEvent framing round-trips with no field loss", () => {
    fc.assert(fc.property(
        fc.constantFrom("answer", "status", "tool_call", "failure", "ping", "graph_end"),
        jsonValue,
        (type, data) => {
            const frame = encodeEvent({ type, data });
            assert.ok(frame.endsWith("\n\n"), "frames end with a blank line");
            const dataLines = frame.split("\n").filter(l => l.startsWith("data: "));
            assert.equal(dataLines.length, 1, "exactly one data line per frame — embedded newlines would break SSE");
            const parsed = parseSse(frame);
            assert.equal(parsed.type, type);
            assert.deepEqual(parsed.data, JSON.parse(JSON.stringify(data)), "round-trip preserves the JSON-serializable content");
        }
    ));
});

test("encodeEvent serialized JSON never carries NaN or Infinity literals", () => {
    const dirty = fc.oneof(
        fc.double({ noNaN: false }),
        fc.constant(NaN),
        fc.constant(Infinity),
        fc.constant(-Infinity),
        fc.array(fc.double({ noNaN: false }), { maxLength: 6 }),
        fc.dictionary(fc.string({ maxLength: 6 }), fc.double({ noNaN: false }), { maxKeys: 4 })
    );
    fc.assert(fc.property(
        dirty,
        (data) => {
            const frame = encodeEvent({ type: "status", data });
            const dataLine = frame.split("\n").find(l => l.startsWith("data: "));
            assert.ok(!dataLine.includes("NaN"), `NaN must not appear in serialized frames: ${dataLine}`);
            assert.ok(!/(?<![a-zA-Z])Infinity/.test(dataLine), `Infinity must not appear in serialized frames: ${dataLine}`);
        }
    ));
});

test("encodeEvent does not crash on odd payload shapes", () => {
    fc.assert(fc.property(
        fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.string(), fc.constant([]), jsonValue),
        (data) => {
            encodeEvent({ type: "status", data });
        }
    ));
});

const knownKinds = ["table", "compare", "chart", "histogram", "shot_chart", "scatter", "timeline", "player_card", "team_card", "memo", "trade_verdict", "cap_summary"];

test("validateAnswerArtifact throws Error-typed failures only, never crashes with TypeError on malformed input", () => {
    fc.assert(fc.property(
        fc.constantFrom(...knownKinds),
        jsonValue,
        (kind, extra) => {
            const artifact = { kind, ...(typeof extra === "object" && extra !== null && !Array.isArray(extra) ? extra : { junk: extra }) };
            try {
                validateAnswerArtifact(artifact, 0);
            } catch (err) {
                assert.ok(err instanceof Error, `non-Error throw for ${kind}: ${err}`);
                assert.equal(err.constructor, Error, `throw must be a plain Error with a resubmission hint, not a host crash type: ${err.constructor.name}`);
            }
        }
    ));
});

test("validateAnswerArtifact passes unknown kinds through untouched", () => {
    fc.assert(fc.property(
        fc.string({ minLength: 1 }).filter(s => !knownKinds.includes(s)),
        jsonValue,
        (kind, extra) => {
            const artifact = { kind, extra };
            const out = validateAnswerArtifact(artifact, 0);
            assert.equal(out, artifact, "unknown kinds are returned as-is for the drop-with-warning path");
        }
    ));
});

test("validateAnswerArtifact accepts well-formed table artifacts unchanged", () => {
    fc.assert(fc.property(
        fc.array(fc.record({ key: fc.string({ minLength: 1, maxLength: 10 }).filter(s => /^[a-z][a-z0-9_]*$/.test(s)), label: fc.string({ minLength: 1, maxLength: 10 }) }), { minLength: 1, maxLength: 4 }),
        fc.integer({ min: 1, max: 4 }),
        (columns, nrows) => {
            const rows = Array.from({ length: nrows }, () => columns.map(() => null));
            const artifact = { kind: "table", title: "t", columns, rows };
            const out = validateAnswerArtifact(artifact, 0);
            assert.deepEqual(out.rows, rows, "row-count fidelity: valid rows pass through unchanged");
        }
    ));
});

test("validateObjectPayload never throws on arbitrary input", () => {
    fc.assert(fc.property(
        fc.oneof(fc.string(), fc.integer(), fc.constant(null), fc.constant(undefined), jsonValue),
        fc.string({ maxLength: 20 }),
        (payload, kind) => {
            const out = validateObjectPayload(kind, payload);
            assert.ok(out === null || typeof out === "string", "returns null-or-string, never throws");
        }
    ));
});

test("validateObjectPayload rejection is deterministic", () => {
    fc.assert(fc.property(
        jsonValue,
        (payload) => {
            const a = validateObjectPayload("note", payload);
            const b = validateObjectPayload("note", payload);
            assert.equal(a, b, "same input, same verdict — no hidden state");
        }
    ));
});

test("compactAgedToolResults is crash-free and idempotent on arbitrary message lists", () => {
    const messageArb = fc.record({
        role: fc.constantFrom("user", "assistant", "toolResult"),
        toolName: fc.constantFrom("sql_exec", "load_skill", "submit_answer", "get_injuries"),
        content: fc.array(fc.record({ type: fc.constant("text"), text: fc.string({ maxLength: 3000 }) }), { maxLength: 2 }),
        timestamp: fc.integer()
    });
    fc.assert(fc.property(
        fc.array(messageArb, { maxLength: 12 }),
        (messages) => {
            const once = compactAgedToolResults(messages);
            const twice = compactAgedToolResults(once);
            assert.equal(once.length, messages.length, "message-count fidelity — compaction never drops messages");
            assert.deepEqual(twice, once, "compaction is idempotent — running it twice changes nothing");
            for (const m of once) {
                JSON.stringify(m);
            }
        }
    ));
});

test("compactedResultText output stays bounded and carries the original length", () => {
    fc.assert(fc.property(
        fc.string({ maxLength: 20 }),
        fc.string({ maxLength: 5000 }),
        fc.integer({ min: 0, max: 300 }),
        (toolName, text, headChars) => {
            const out = compactedResultText(toolName, text, headChars);
            assert.ok(out.includes(String(text.length)), "original length disclosed");
            assert.ok(out.length <= headChars + 200, "compacted output bounded by head budget plus fixed framing");
        }
    ));
});

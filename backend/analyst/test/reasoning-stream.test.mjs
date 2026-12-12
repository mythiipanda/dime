import test from "node:test";
import assert from "node:assert/strict";
import { analystEventFrom } from "../dist/pi-execution.js";
import { encodeEvent } from "../dist/analyst.js";

test("thinking_delta maps to a reasoning event carrying the delta text", () => {
    const mapped = analystEventFrom({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta", delta: "first I check the warehouse coverage", contentIndex: 0, partial: {} },
    });
    assert.deepEqual(mapped, { type: "reasoning", text: "first I check the warehouse coverage" });
});

test("text_delta still drops — no regression to the deliberate text-streaming suppression", () => {
    const mapped = analystEventFrom({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "answer text", contentIndex: 0, partial: {} },
    });
    assert.equal(mapped, undefined);
});

test("reasoning events serialize as SSE reasoning frames", () => {
    const frame = encodeEvent({ type: "reasoning", data: { text: "thinking step" } });
    assert.ok(frame.startsWith("event: reasoning\n"), frame.slice(0, 40));
    assert.ok(frame.includes('"text":"thinking step"'));
});

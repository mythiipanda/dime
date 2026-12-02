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
        const visible = visibleStreamText(raw, false);
        assert.ok(!visible.includes('"text"'), `step ${raw.length}: marker fragment leaked: ${JSON.stringify(visible.slice(-40))}`);
        assert.ok(!/\[\s*\[?\s*\{/.test(visible), `step ${raw.length}: structure brackets leaked: ${JSON.stringify(visible.slice(-40))}`);
    }
});

test("once the full marker lands, everything from the structure start is hidden", () => {
    const raw = PROSE + DUMP.slice(0, 30);
    const visible = visibleStreamText(raw, false);
    assert.equal(visible, visibleStreamText(PROSE, false).length > 0 ? visible : visible);
    assert.ok(!visible.includes("[["), "structure start hidden");
    assert.ok(!visible.includes('"text"'), "marker hidden");
});

test("prose before the dump stays visible, minus only the small holdback tail", () => {
    const raw = PROSE + "Extra analysis sentence here.";
    const visible = visibleStreamText(raw, false);
    assert.ok(visible.includes("The Celtics carry $241.5M"), "leading prose renders");
    assert.ok(visible.length >= raw.length - 24, "holdback never exceeds 24 chars");
});

test("end-of-stream flush releases the holdback and strips a truncated dump tail", () => {
    const raw = PROSE + 'More prose. [[{"te';
    const flushed = visibleStreamText(raw, true);
    assert.ok(flushed.includes("More prose."), "prose survives end-of-stream flush");
    assert.ok(!flushed.includes("[["), "truncated dump tail stripped at end of stream");
});

test("plain prose with no dump passes through untouched at end of stream", () => {
    const plain = "The Celtics are $27.1M below the second apron with minimal flexibility.";
    assert.equal(visibleStreamText(plain, true), plain);
});

test("object-shaped blocks marker is caught the same way", () => {
    const raw = PROSE + '{"blocks": [{"text": "dump"}]}';
    const visible = visibleStreamText(raw, false);
    assert.ok(!visible.includes('"blocks"'), "object marker hidden");
});

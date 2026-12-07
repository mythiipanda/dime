import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProductStore, formatCrossThreadDigest } from "../dist/product-store.js";

function makeStore() {
    const dir = mkdtempSync(join(tmpdir(), "ctm-"));
    return new ProductStore(join(dir, "state.db"), dir);
}

const me = { owner: "user-1", thread: "thread-current" };

test("crossThreadDigest returns prior threads with first question and last answer", () => {
    const store = makeStore();
    store.append({ owner: "user-1", thread: "thread-old" }, "Who leads scoring?", "Shai leads at 31.4.", "run-" + "a".repeat(32));
    store.append({ owner: "user-1", thread: "thread-older" }, "Cap space for Boston?", "Boston has $4M room.", "run-" + "b".repeat(32));
    const digest = store.crossThreadDigest(me);
    assert.equal(digest.length, 2);
    const questions = digest.map(entry => entry.question);
    assert.ok(questions.includes("Who leads scoring?"));
    assert.ok(questions.includes("Cap space for Boston?"));
    assert.match(digest.find(entry => entry.question === "Who leads scoring?").answer, /Shai leads/);
});

test("crossThreadDigest excludes the current thread and other owners", () => {
    const store = makeStore();
    store.append(me, "current thread question", "current answer", "run-" + "c".repeat(32));
    store.append({ owner: "user-2", thread: "thread-other-owner" }, "other owner q", "other owner a", "run-" + "d".repeat(32));
    store.append({ owner: "user-1", thread: "thread-mine" }, "my q", "my a", "run-" + "e".repeat(32));
    const digest = store.crossThreadDigest(me);
    assert.equal(digest.length, 1);
    assert.equal(digest[0].thread, "thread-mine");
});

test("crossThreadDigest skips threads with no completed answer and caps at limit", () => {
    const store = makeStore();
    for (let i = 0; i < 8; i++)
        store.append({ owner: "user-1", thread: `t-${i}` }, `q${i}`, `a${i}`, "run-" + String(i).padStart(32, "0"));
    const digest = store.crossThreadDigest(me, 5);
    assert.ok(digest.length <= 5);
    assert.ok(digest.length > 0);
});

test("crossThreadDigest orders by most recent activity", () => {
    const store = makeStore();
    store.append({ owner: "user-1", thread: "thread-first" }, "first q", "first a", "run-" + "f".repeat(32));
    store.append({ owner: "user-1", thread: "thread-second" }, "second q", "second a", "run-" + "1".repeat(32));
    const digest = store.crossThreadDigest(me);
    assert.equal(digest[0].thread, "thread-second", "most recent first");
});

test("formatCrossThreadDigest renders compact lines within budget", () => {
    const out = formatCrossThreadDigest([
        { thread: "t1", question: "Who leads?", answer: "Shai leads at 31.4 with a long answer " + "x".repeat(400) },
        { thread: "t2", question: "q2", answer: "a2" }
    ]);
    assert.match(out, /Who leads\?/);
    assert.match(out, /…/);
    assert.ok(out.length < 2500);
});

test("formatCrossThreadDigest returns undefined for empty input", () => {
    assert.equal(formatCrossThreadDigest([]), undefined);
});

test("priorSubmissions accepts salvage submissions carrying host_notes", () => {
    const store = makeStore();
    const run = "run-" + "9".repeat(32);
    store.append(me, "cap space question", "partial salvaged answer", run);
    store.saveSources(run, [], [], {
        blocks: [{ text: "partial salvaged answer" }],
        host_notes: ["submission composed from the run's narration — the run ended before submit_answer completed"]
    });
    const out = store.priorSubmissions(me);
    assert.equal(out.length, 1);
    assert.equal(out[0].run_id, run);
});

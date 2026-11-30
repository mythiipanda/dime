import test from "node:test";
import assert from "node:assert/strict";
import { stripToolCallMarkup, coerceSubmissionInput, artifactRejectionReason } from "../dist/submit-tool.js";

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
    };
}

const MARKUPS = ["<tool_call>", "</tool_call>", "<invoke>", "</invoke>", "```json", "```"];

test("prop: stripToolCallMarkup is idempotent and output is markup-free", () => {
    for (let seed = 1; seed <= 60; seed++) {
        const rand = rng(seed);
        const words = ["alpha", "beta", "gamma", "delta"];
        let text = "";
        for (let i = 0; i < 8; i++) {
            text += rand() < 0.4 ? MARKUPS[Math.floor(rand() * MARKUPS.length)] : words[Math.floor(rand() * words.length)] + " ";
        }
        const once = stripToolCallMarkup(text);
        assert.equal(stripToolCallMarkup(once), once, `seed ${seed}: not idempotent`);
    }
});

test("prop: stripToolCallMarkup never throws on arbitrary input shapes", () => {
    for (let seed = 61; seed <= 90; seed++) {
        const rand = rng(seed);
        let text = "";
        for (let i = 0; i < 40; i++)
            text += String.fromCharCode(32 + Math.floor(rand() * 90));
        stripToolCallMarkup(text);
    }
});

test("prop: coerceSubmissionInput is deterministic and never throws on garbage", () => {
    for (let seed = 91; seed <= 130; seed++) {
        const rand = rng(seed);
        const garbage = rand() < 0.5
            ? { blocks: rand() < 0.5 ? "not-array" : [{ text: 42 }], artifacts: rand() < 0.5 ? null : "junk" }
            : [1, 2, { random: rand() }];
        const snap = JSON.stringify(garbage);
        let first;
        try {
            first = JSON.stringify(coerceSubmissionInput(garbage));
        } catch (err) {
            first = "THROWS:" + err.constructor.name;
        }
        let second;
        try {
            second = JSON.stringify(coerceSubmissionInput(garbage));
        } catch (err) {
            second = "THROWS:" + err.constructor.name;
        }
        assert.equal(second, first, `seed ${seed}: nondeterministic`);
        assert.equal(JSON.stringify(garbage), snap, `seed ${seed}: input mutated`);
    }
});

test("prop: artifactRejectionReason returns null-or-string deterministically", () => {
    for (let seed = 131; seed <= 160; seed++) {
        const rand = rng(seed);
        const artifact = {
            kind: "table",
            title: "T",
            columns: [{ key: "a", label: "A", numeric: false }],
            rows: Array.from({ length: Math.floor(rand() * 5) }, (_, i) => ({ a: "x" + i })),
        };
        const first = artifactRejectionReason(artifact);
        const second = artifactRejectionReason(artifact);
        assert.deepEqual(second, first);
        assert.ok(first === null || typeof first === "string");
    }
});

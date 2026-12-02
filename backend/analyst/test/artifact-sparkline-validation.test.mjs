import test from "node:test";
import assert from "node:assert/strict";
import { validateAnswerArtifact } from "../dist/artifact-schemas.js";

const base = {
    kind: "table",
    title: "Leaders",
    columns: [
        { key: "player", label: "Player" },
        { key: "form", label: "Recent form", sparkline: true }
    ]
};

test("sparkline columns accept finite number arrays in object rows", () => {
    const artifact = { ...base, rows: [{ player: "A", form: [1, 2, 3, 4, 5] }] };
    assert.doesNotThrow(() => validateAnswerArtifact(artifact, 0));
});

test("sparkline columns accept finite number arrays in array rows", () => {
    const artifact = { ...base, rows: [["A", [1.5, 2.5, 3.5]]] };
    assert.doesNotThrow(() => validateAnswerArtifact(artifact, 0));
});

test("sparkline columns accept null cells", () => {
    const artifact = { ...base, rows: [{ player: "A", form: null }] };
    assert.doesNotThrow(() => validateAnswerArtifact(artifact, 0));
});

test("number arrays are rejected in columns not declared sparkline", () => {
    const artifact = { kind: "table", title: "T", columns: [{ key: "a", label: "A" }], rows: [[[1, 2, 3]]] };
    assert.throws(() => validateAnswerArtifact(artifact, 0), /sparkline: true/);
});

test("non-finite values inside sparkline arrays are rejected", () => {
    const artifact = { ...base, rows: [{ player: "A", form: [1, NaN, 3] }] };
    assert.throws(() => validateAnswerArtifact(artifact, 0), /Invalid table artifact/);
    const inf = { ...base, rows: [{ player: "A", form: [1, Infinity] }] };
    assert.throws(() => validateAnswerArtifact(inf, 0), /Invalid table artifact/);
});

test("sparkline arrays shorter than two points are rejected", () => {
    const artifact = { ...base, rows: [{ player: "A", form: [7] }] };
    assert.throws(() => validateAnswerArtifact(artifact, 0), /Invalid table artifact/);
});

test("object rows missing the sparkline key are still rejected", () => {
    const artifact = { ...base, rows: [{ player: "A" }] };
    assert.throws(() => validateAnswerArtifact(artifact, 0), /missing column 'form'/);
});

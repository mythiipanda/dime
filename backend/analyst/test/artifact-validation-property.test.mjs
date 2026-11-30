import test from "node:test";
import assert from "node:assert/strict";
import { validateAnswerArtifact } from "../dist/artifact-schemas.js";

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
    };
}

function validTable(rand) {
    const nCols = 2 + Math.floor(rand() * 3);
    const columns = Array.from({ length: nCols }, (_, i) => ({ key: "c" + i, label: "Col" + i, numeric: i > 0 }));
    const rows = Array.from({ length: 1 + Math.floor(rand() * 8) }, (_, i) => {
        const row = { c0: "Row" + i };
        for (let c = 1; c < nCols; c++)
            row["c" + c] = Math.round(rand() * 1000) / 10;
        return row;
    });
    return { kind: "table", title: "T", columns, rows };
}

function validCompare(rand) {
    return {
        kind: "compare",
        title: "C",
        aName: "A",
        bName: "B",
        rows: Array.from({ length: 1 + Math.floor(rand() * 5) }, (_, i) => ({ label: "L" + i, a: Math.round(rand() * 100) / 10, b: Math.round(rand() * 100) / 10 })),
    };
}

test("prop: well-formed tables and compares never throw and pass through", () => {
    for (let seed = 1; seed <= 50; seed++) {
        const rand = rng(seed);
        for (const artifact of [validTable(rand), validCompare(rand)]) {
            const out = validateAnswerArtifact(artifact, 0);
            assert.equal(out.kind, artifact.kind);
        }
    }
});

test("prop: rows missing a declared column key always throw", () => {
    for (let seed = 51; seed <= 90; seed++) {
        const rand = rng(seed);
        const artifact = validTable(rand);
        const victim = artifact.rows[Math.floor(rand() * artifact.rows.length)];
        const key = artifact.columns[artifact.columns.length - 1].key;
        delete victim[key];
        assert.throws(() => validateAnswerArtifact(artifact, 0), /Invalid table artifact/);
    }
});

test("prop: non-finite chart values always throw", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
        const artifact = {
            kind: "chart",
            title: "C",
            series: [{ name: "s", values: [1, bad, 3] }],
        };
        assert.throws(() => validateAnswerArtifact(artifact, 2), /Invalid chart artifact/);
    }
});

test("prop: unknown kinds pass through untouched", () => {
    for (let seed = 91; seed <= 110; seed++) {
        const artifact = { kind: "unknown_kind_" + seed, arbitrary: { nested: [1, 2, 3] } };
        const out = validateAnswerArtifact(artifact, 0);
        assert.deepEqual(out, artifact);
    }
});

test("prop: validation never mutates the input artifact", () => {
    for (let seed = 111; seed <= 130; seed++) {
        const rand = rng(seed);
        const artifact = validTable(rand);
        const snap = JSON.stringify(artifact);
        try {
            validateAnswerArtifact(artifact, 0);
        } catch {
        }
        assert.equal(JSON.stringify(artifact), snap);
    }
});

test("prop: missing required fields on known kinds always throw deterministically", () => {
    for (const artifact of [
        { kind: "compare", title: "x" },
        { kind: "table", title: "x" },
        { kind: "chart", title: "x" },
        { kind: "compare", title: "x", aName: "a", bName: "b", rows: "not-array" },
    ]) {
        assert.throws(() => validateAnswerArtifact(artifact, 0));
        assert.throws(() => validateAnswerArtifact(artifact, 0));
    }
});

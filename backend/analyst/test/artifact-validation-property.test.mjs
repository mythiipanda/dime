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

test("prop: non-finite table cells always throw", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
        for (const shape of ["object", "array"]) {
            const artifact = {
                kind: "table",
                title: "T",
                columns: [{ key: "c0", label: "Name" }, { key: "c1", label: "Val", numeric: true }],
                rows: shape === "object" ? [{ c0: "x", c1: bad }] : [["x", bad]],
            };
            assert.throws(() => validateAnswerArtifact(artifact, 1), /Invalid table artifact/, `non-finite ${shape} cell accepted`);
        }
    }
});

test("prop: array rows with wrong cell count always throw, right count never throws", () => {
    for (let seed = 131; seed <= 160; seed++) {
        const rand = rng(seed);
        const nCols = 2 + Math.floor(rand() * 3);
        const columns = Array.from({ length: nCols }, (_, i) => ({ key: "c" + i, label: "C" + i }));
        const good = Array.from({ length: nCols }, (_, i) => i);
        const artifact = { kind: "table", title: "T", columns, rows: [good] };
        assert.doesNotThrow(() => validateAnswerArtifact(artifact, 0));
        const bad = good.slice(0, nCols - 1);
        assert.throws(() => validateAnswerArtifact({ ...artifact, rows: [bad] }, 0), /Invalid table artifact/);
        const long = [...good, 99];
        assert.throws(() => validateAnswerArtifact({ ...artifact, rows: [long] }, 0), /Invalid table artifact/);
    }
});

test("prop: row count of emitted table matches input rows exactly", () => {
    for (let seed = 161; seed <= 190; seed++) {
        const rand = rng(seed);
        const artifact = validTable(rand);
        const out = validateAnswerArtifact(artifact, 0);
        assert.equal(out.rows.length, artifact.rows.length);
    }
});

test("prop: chart series values render no nan when validation passes", () => {
    for (let seed = 191; seed <= 220; seed++) {
        const rand = rng(seed);
        const artifact = {
            kind: "chart",
            title: "C",
            series: [{ name: "s", values: Array.from({ length: 3 + Math.floor(rand() * 5) }, () => Math.round(rand() * 100) / 10) }],
        };
        const out = validateAnswerArtifact(artifact, 0);
        const rendered = JSON.stringify(out);
        assert.ok(!rendered.includes("NaN") && !rendered.includes("Infinity"), "non-finite leaked into validated artifact");
    }
});

test("prop: object cells that are arrays or objects always throw", () => {
    for (const badCell of [[1, 2], { nested: true }, undefined]) {
        const artifact = {
            kind: "table",
            title: "T",
            columns: [{ key: "c0", label: "A" }, { key: "c1", label: "B" }],
            rows: [{ c0: "x", c1: badCell }],
        };
        assert.throws(() => validateAnswerArtifact(artifact, 0), /Invalid table artifact/);
    }
});

test("prop: all-null chart series always throws, single non-null anywhere passes", () => {
    const allNull = { kind: "chart", title: "C", series: [{ name: "s", values: [null, null, null] }] };
    assert.throws(() => validateAnswerArtifact(allNull, 0), /Invalid chart artifact/);
    for (let pos = 0; pos < 3; pos++) {
        const values = [null, null, null];
        values[pos] = 5;
        const artifact = { kind: "chart", title: "C", series: [{ name: "s", values }] };
        assert.doesNotThrow(() => validateAnswerArtifact(artifact, 0));
    }
});

test("prop: xLabels length mismatching series values always throws, matching never throws", () => {
    for (let seed = 221; seed <= 250; seed++) {
        const rand = rng(seed);
        const n = 2 + Math.floor(rand() * 5);
        const values = Array.from({ length: n }, () => Math.round(rand() * 100) / 10);
        const labels = Array.from({ length: n }, (_, i) => "x" + i);
        const good = { kind: "chart", title: "C", series: [{ name: "s", values }], xLabels: labels };
        assert.doesNotThrow(() => validateAnswerArtifact(good, 0));
        const off = rand() < 0.5 ? labels.slice(0, n - 1) : [...labels, "extra"];
        const bad = { ...good, xLabels: off };
        assert.throws(() => validateAnswerArtifact(bad, 0), /Invalid chart artifact/);
    }
});

test("prop: chart without xLabels never throws on axis grounds", () => {
    const artifact = { kind: "chart", title: "C", series: [{ name: "s", values: [1, 2, 3] }] };
    assert.doesNotThrow(() => validateAnswerArtifact(artifact, 0));
});

test("percentile charts require one bounded aligned series with exact value labels", () => {
    const valid = {
        kind: "chart",
        title: "C",
        variant: "percentile",
        xLabels: ["Scoring", "Playmaking", "Rebounding"],
        series: [{ name: "s", values: [86, 74, null], valueLabels: ["24.6 pts", "7.2 ast", null] }],
        marks: [{ value: 50, label: "Median" }],
    };
    assert.deepEqual(validateAnswerArtifact(valid, 0), valid);
    for (const artifact of [
        { ...valid, series: [{ name: "s", values: [86, 74, null] }] },
        { ...valid, series: [{ name: "s", values: [104, 74, null], valueLabels: ["24.6 pts", "7.2 ast", null] }] },
        { ...valid, series: [valid.series[0], valid.series[0]] },
        { ...valid, xLabels: ["Scoring"] },
    ]) assert.throws(() => validateAnswerArtifact(artifact, 0), /Invalid chart artifact/);
});

test("chart valueLabels align with values whenever supplied", () => {
    const valid = { kind: "chart", title: "C", series: [{ name: "s", values: [1, null], valueLabels: ["1 pt", null] }] };
    assert.doesNotThrow(() => validateAnswerArtifact(valid, 0));
    const bad = { kind: "chart", title: "C", series: [{ name: "s", values: [1, null], valueLabels: ["1 pt"] }] };
    assert.throws(() => validateAnswerArtifact(bad, 0), /valueLabels must align one-to-one/);
});

test("scatter labelFew is accepted as boolean density metadata", () => {
    const valid = { kind: "scatter", title: "S", xLabel: "X", yLabel: "Y", points: [{ label: "A", x: 1, y: 2, labelFew: true }] };
    assert.deepEqual(validateAnswerArtifact(valid, 0), { ...valid, xMid: 1, yMid: 2 });
    const bad = { kind: "scatter", title: "S", xLabel: "X", yLabel: "Y", points: [{ label: "A", x: 1, y: 2, labelFew: "yes" }] };
    assert.throws(() => validateAnswerArtifact(bad, 0), /Invalid scatter artifact/);
});

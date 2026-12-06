import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { validateAnswerArtifact, normalizeScatterReferenceLines } from "../dist/artifact-schemas.js";

const pointArb = fc.record({
    label: fc.string({ minLength: 1, maxLength: 12 }),
    x: fc.double({ min: -100, max: 100, noNaN: true }),
    y: fc.double({ min: -100, max: 100, noNaN: true }),
});

test("prop: scatter without xMid/yMid gets exact cohort arithmetic means", () => {
    fc.assert(fc.property(fc.array(pointArb, { minLength: 1, maxLength: 30 }), (points) => {
        const artifact = { kind: "scatter", title: "t", xLabel: "x", yLabel: "y", points: points.map(p => ({ ...p })) };
        const out = validateAnswerArtifact(artifact, 0);
        const meanX = points.reduce((a, p) => a + p.x, 0) / points.length;
        const meanY = points.reduce((a, p) => a + p.y, 0) / points.length;
        assert.ok(Math.abs(out.xMid - meanX) < 1e-9, `xMid ${out.xMid} != mean ${meanX}`);
        assert.ok(Math.abs(out.yMid - meanY) < 1e-9, `yMid ${out.yMid} != mean ${meanY}`);
    }), { numRuns: 60 });
});

test("prop: model-supplied xMid/yMid are never overridden", () => {
    fc.assert(fc.property(fc.array(pointArb, { minLength: 1, maxLength: 20 }), fc.double({ min: -50, max: 50, noNaN: true }), fc.double({ min: -50, max: 50, noNaN: true }), (points, xm, ym) => {
        const artifact = { kind: "scatter", title: "t", xLabel: "x", yLabel: "y", xMid: xm, yMid: ym, points };
        const out = validateAnswerArtifact(artifact, 0);
        assert.equal(out.xMid, xm);
        assert.equal(out.yMid, ym);
    }), { numRuns: 40 });
});

test("prop: injection is deterministic and points are never mutated", () => {
    fc.assert(fc.property(fc.array(pointArb, { minLength: 1, maxLength: 20 }), (points) => {
        const snapshot = JSON.parse(JSON.stringify(points));
        const artifact = { kind: "scatter", title: "t", xLabel: "x", yLabel: "y", points: points.map(p => ({ ...p })) };
        const a = normalizeScatterReferenceLines({ ...artifact, points: artifact.points.map(p => ({ ...p })) });
        const b = normalizeScatterReferenceLines({ ...artifact, points: artifact.points.map(p => ({ ...p })) });
        assert.equal(a.xMid, b.xMid);
        assert.equal(a.yMid, b.yMid);
        assert.deepEqual(JSON.parse(JSON.stringify(points)), snapshot);
    }), { numRuns: 40 });
});

test("scatter validation still accepts the artifact and other kinds are untouched", () => {
    const out = validateAnswerArtifact({ kind: "scatter", title: "t", xLabel: "x", yLabel: "y", points: [{ label: "a", x: 2, y: 4 }] }, 0);
    assert.equal(out.xMid, 2);
    assert.equal(out.yMid, 4);
    const table = validateAnswerArtifact({ kind: "table", title: "t", columns: [{ key: "a", label: "A" }], rows: [[1]] }, 0);
    assert.equal(table.xMid, undefined);
});

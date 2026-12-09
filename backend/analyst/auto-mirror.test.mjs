import test from "node:test";
import assert from "node:assert/strict";
import { autoMirrorArtifacts, collectVerbatimRowNumbers } from "./dist/verify-answer.js";

const claim = (values, context) => ({ values, raw: String(values[0]), context });

function tableArtifact(rows) {
    return [{ kind: "table", title: "t", columns: [
        { key: "player", label: "Player" },
        { key: "ts", label: "TS%", numeric: true },
        { key: "fga", label: "FGA", numeric: true }
    ], rows }];
}

test("exact verbatim figure injects into the matching entity row's empty metric column", () => {
    const artifacts = tableArtifact([{ player: "Giannis Antetokounmpo", fga: 359 }]);
    const input = { blocks: [], artifacts };
    const missing = [claim([41.2], "Giannis Antetokounmpo posted 41.2% true shooting")];
    const result = autoMirrorArtifacts(input, missing, [41.2, 359]);
    assert.equal(result.mirrored, 1);
    assert.equal(result.artifacts[0].rows[0].ts, 41.2);
});

test("derived figures are excluded — value not verbatim in tool results never injects", () => {
    const artifacts = tableArtifact([{ player: "Giannis Antetokounmpo" }]);
    const input = { blocks: [], artifacts };
    const missing = [claim([41.2], "Giannis Antetokounmpo posted 41.2% true shooting")];
    const result = autoMirrorArtifacts(input, missing, [359, 20.6, 20.6]);
    assert.equal(result.mirrored, 0, "41.2 as a sum/mean of evidence must not inject — only verbatim presence counts");
});

test("occupied cells are never overwritten", () => {
    const artifacts = tableArtifact([{ player: "Giannis Antetokounmpo", ts: 40.0 }]);
    const input = { blocks: [], artifacts };
    const missing = [claim([41.2], "Giannis Antetokounmpo posted 41.2% true shooting")];
    const result = autoMirrorArtifacts(input, missing, [41.2]);
    assert.equal(result.mirrored, 0);
    assert.equal(result.artifacts[0].rows[0].ts, 40.0);
});

test("ambiguous entity match (two rows) flags instead of injecting — wrong-row is worse than rejection", () => {
    const artifacts = tableArtifact([{ player: "Giannis Antetokounmpo" }, { player: "Giannis Antetokounmpo Jr" }]);
    const input = { blocks: [], artifacts };
    const missing = [claim([41.2], "Giannis Antetokounmpo posted 41.2% true shooting")];
    const result = autoMirrorArtifacts(input, missing, [41.2]);
    assert.equal(result.mirrored, 0);
});

test("unidentifiable metric column flags instead of guessing", () => {
    const artifacts = tableArtifact([{ player: "Giannis Antetokounmpo" }]);
    const input = { blocks: [], artifacts };
    const missing = [claim([41.2], "Giannis Antetokounmpo was at 41.2 in the span")];
    const result = autoMirrorArtifacts(input, missing, [41.2]);
    assert.equal(result.mirrored, 0);
});

const pctClaim = (values, context) => ({ values, raw: `${values[0]}%`, context });

test("percent mirror picks the ratio form when sibling cells are ratio-scale — 63.7 vs 0.637 regression pin", () => {
    const artifacts = tableArtifact([
        { player: "Giannis Antetokounmpo" },
        { player: "Other Player", ts: 0.612, fga: 300 }
    ]);
    const input = { blocks: [], artifacts };
    const missing = [pctClaim([63.7, 0.637], "Giannis Antetokounmpo posted 63.7% true shooting")];
    const result = autoMirrorArtifacts(input, missing, [63.7, 0.637, 359]);
    assert.equal(result.mirrored, 1);
    assert.equal(result.artifacts[0].rows[0].ts, 0.637, "ratio-scale column must receive 0.637, never 63.7");
});

test("percent mirror picks the percent form when sibling cells are percent-scale", () => {
    const artifacts = tableArtifact([
        { player: "Giannis Antetokounmpo" },
        { player: "Other Player", ts: 61.2, fga: 300 }
    ]);
    const input = { blocks: [], artifacts };
    const missing = [pctClaim([63.7, 0.637], "Giannis Antetokounmpo posted 63.7% true shooting")];
    const result = autoMirrorArtifacts(input, missing, [63.7, 0.637, 359]);
    assert.equal(result.mirrored, 1);
    assert.equal(result.artifacts[0].rows[0].ts, 63.7);
});

test("percent mirror refuses injection when only the wrong-scale form is verbatim", () => {
    const artifacts = tableArtifact([
        { player: "Giannis Antetokounmpo" },
        { player: "Other Player", ts: 0.612, fga: 300 }
    ]);
    const input = { blocks: [], artifacts };
    const missing = [pctClaim([63.7, 0.637], "Giannis Antetokounmpo posted 63.7% true shooting")];
    const result = autoMirrorArtifacts(input, missing, [63.7, 359]);
    assert.equal(result.mirrored, 0, "injecting 63.7 into a ratio column is the regression — flag instead");
    assert.equal(result.artifacts[0].rows[0].ts, undefined);
});

test("percent mirror is deterministic when the column has no sibling values", () => {
    const artifacts = tableArtifact([{ player: "Giannis Antetokounmpo" }]);
    const input = { blocks: [], artifacts };
    const missing = [pctClaim([63.7, 0.637], "Giannis Antetokounmpo posted 63.7% true shooting")];
    const first = autoMirrorArtifacts(input, missing, [63.7, 0.637]);
    const second = autoMirrorArtifacts(input, missing, [63.7, 0.637]);
    assert.equal(first.mirrored, 1);
    assert.equal(first.artifacts[0].rows[0].ts, second.artifacts[0].rows[0].ts);
});

test("collectVerbatimRowNumbers reads only rows payloads, not metadata", () => {
    const record = {
        ref: "r1", tool: "sql_exec",
        response: {
            isError: false,
            structuredContent: { ref: "r1", tool: "sql_exec", result: { rows: [{ pts: 33.5 }], row_count: 999 }, isError: false },
            content: []
        }
    };
    const values = collectVerbatimRowNumbers([record]);
    assert.ok(values.includes(33.5));
    assert.ok(!values.includes(999), "row_count metadata is not a row value");
});

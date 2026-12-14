import test from "node:test";
import assert from "node:assert/strict";
import { slimSqlExecContextText } from "../dist/pi-execution.js";

test("run_python context drops exact stdout and workspace duplicates and bounds stdout", () => {
    const stdout = `summary\n${"x".repeat(9000)}`;
    const files = Array.from({ length: 30 }, (_, i) => `artifact-${i}.json`);
    const copy = {
        tool: "run_python",
        ok: true,
        rows: [{ printed: stdout, out: { answer: 42 }, workspace_files: files }],
        stdout,
        workspace_files: files,
        meta: { source: "warehouse", workspace_files: files }
    };
    const original = JSON.parse(JSON.stringify(copy));
    const slim = JSON.parse(slimSqlExecContextText("run_python", copy));
    assert.equal(slim.rows[0].printed, undefined);
    assert.equal(slim.rows[0].workspace_files, undefined);
    assert.deepEqual(slim.rows[0].out, { answer: 42 });
    assert.equal(slim.meta.workspace_files, undefined);
    assert.equal(slim.workspace_files.length, 20);
    assert.equal(slim.workspace_files_omitted, 10);
    assert.ok(slim.stdout.length < 3800);
    assert.ok(slim.stdout.includes("chars"));
    assert.ok(JSON.stringify(slim).length < JSON.stringify(original).length * 0.25);
    assert.deepEqual(copy, original);
});

test("small run_python results keep their answer payload without truncation markers", () => {
    const copy = {
        tool: "run_python",
        ok: true,
        rows: [{ printed: "", out: { mean_ts: 0.586, cohort: 151 }, workspace_files: [] }],
        stdout: "",
        workspace_files: [],
        meta: { source: "warehouse", workspace_files: [] }
    };
    const slim = JSON.parse(slimSqlExecContextText("run_python", copy));
    assert.deepEqual(slim.rows[0].out, { mean_ts: 0.586, cohort: 151 });
    assert.equal(JSON.stringify(slim).includes("__context_truncated"), false);
});

test("run_python structured row collections are bounded with explicit omission markers", () => {
    const copy = {
        tool: "run_python",
        ok: true,
        rows: Array.from({ length: 200 }, (_, i) => ({ player: `player ${i}`, usg: 20 + i / 100, ts: 55 + i / 100, note: "n".repeat(90) })),
        stdout: "compact summary",
        workspace_files: [],
        meta: { source: "warehouse" }
    };
    const slim = JSON.parse(slimSqlExecContextText("run_python", copy));
    assert.ok(slim.rows.length < copy.rows.length);
    assert.equal(slim.rows.at(-1).__context_truncated.kind, "rows");
    assert.ok(JSON.stringify(slim.rows).length < 7000);
    assert.equal(slim.stdout, "compact summary");
});

test("run_python unexpected row shapes fail open without row rewriting", () => {
    const copy = {
        tool: "run_python",
        ok: true,
        rows: [1, 2, 3],
        stdout: "scalar shape",
        meta: "unexpected"
    };
    const slim = JSON.parse(slimSqlExecContextText("run_python", copy));
    assert.deepEqual(slim.rows, [1, 2, 3]);
    assert.equal(slim.stdout, "scalar shape");
    assert.equal(slim.meta, "unexpected");
});


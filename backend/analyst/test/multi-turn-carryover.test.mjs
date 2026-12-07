import test from "node:test";
import assert from "node:assert/strict";
import { priorSourceTool } from "../dist/pi-context.js";

function makeRecord(ref, result, isError = false, tool = "sql_exec") {
    return {
        ref,
        callId: `call-${ref}`,
        tool,
        response: {
            content: isError ? [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result) }] : [],
            structuredContent: result,
            isError,
        },
    };
}

test("read_source resolves a valid ref to the full prior result with ref and tool identity", async () => {
    const rows = { rows: [{ player: "Jokic", pts: 30 }], sql: "SELECT 1" };
    const tool = priorSourceTool([makeRecord("src-1", rows)]);
    const out = await tool.execute("c1", { ref: "src-1" });
    assert.equal(out.structuredContent.ref, "src-1");
    assert.equal(out.structuredContent.tool, "sql_exec");
    assert.deepEqual(out.structuredContent.result.rows, rows.rows);
    assert.equal(out.structuredContent.isError, false);
    assert.ok(out.structuredContent.evidence, "evidence card present for downstream verification");
});

test("read_source never crosses refs — each ref returns only its own record", async () => {
    const tool = priorSourceTool([
        makeRecord("src-a", { rows: [{ team: "DEN" }] }),
        makeRecord("src-b", { rows: [{ team: "OKC" }] }),
    ]);
    const a = await tool.execute("c1", { ref: "src-a" });
    const b = await tool.execute("c2", { ref: "src-b" });
    assert.equal(a.structuredContent.result.rows[0].team, "DEN");
    assert.equal(b.structuredContent.result.rows[0].team, "OKC");
});

test("read_source rejects unknown refs deterministically instead of fabricating", async () => {
    const tool = priorSourceTool([makeRecord("src-real", { rows: [] })]);
    for (const bad of ["src-fake", "", " ", "SRC-REAL", "src-real-", "null", "undefined"]) {
        await assert.rejects(
            tool.execute("cx", { ref: bad }),
            /Unknown conversation source ref/,
            `ref ${JSON.stringify(bad)} must reject`,
        );
    }
});

test("read_source surfaces error records as errors with the original message in content", async () => {
    const tool = priorSourceTool([makeRecord("src-err", "Binder Error: no column x", true)]);
    const out = await tool.execute("c1", { ref: "src-err" });
    assert.equal(out.structuredContent.isError, true);
    assert.match(out.content[0].text, /Binder Error/);
});

test("read_source non-error records expose results in structuredContent, not content text", async () => {
    const big = { rows: Array.from({ length: 50 }, (_, i) => ({ i })) };
    const tool = priorSourceTool([makeRecord("src-big", big)]);
    const out = await tool.execute("c1", { ref: "src-big" });
    assert.equal(out.content.length, 0);
    assert.equal(out.structuredContent.result.rows.length, 50);
});

test("read_source output schema keeps the artifact reference chain intact across turns", async () => {
    const seasonal = { rows: [{ season: "2025-26", team: "BOS" }], season: "2025-26" };
    const tool = priorSourceTool([
        makeRecord("turn1-cap", { payroll: 195.4, team: "BOS" }, false, "cba_cap"),
        makeRecord("turn1-stats", seasonal),
    ]);
    const cap = await tool.execute("c1", { ref: "turn1-cap" });
    assert.equal(cap.structuredContent.tool, "cba_cap");
    const stats = await tool.execute("c2", { ref: "turn1-stats" });
    assert.equal(stats.structuredContent.result.season, "2025-26");
});

test("read_source with a live catalogue hydrates refs added after tool creation", async () => {
    const records = [makeRecord("prior-1", { rows: [{ a: 1 }] })];
    const tool = priorSourceTool(() => records);
    await assert.rejects(tool.execute("c1", { ref: "run-1" }), /Unknown conversation source ref/);
    records.push(makeRecord("run-1", { rows: [{ player: "Wembanyama", pts: 41 }] }));
    const out = await tool.execute("c2", { ref: "run-1" });
    assert.equal(out.structuredContent.ref, "run-1");
    assert.deepEqual(out.structuredContent.result.rows, [{ player: "Wembanyama", pts: 41 }]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectDirectData } from "../dist/direct-data.js";
import { resolvePython, probePythonBridge } from "../dist/host.js";

function bridgePids() {
    try {
        return execFileSync("pgrep", ["-P", String(process.pid), "-f", "python_tools.py"], { encoding: "utf8" })
            .trim().split("\n").filter(Boolean).map(Number);
    }
    catch {
        return [];
    }
}

function pythonOrSkip(t) {
    const python = resolvePython({});
    try {
        probePythonBridge(python);
        return python;
    }
    catch {
        t.skip("python bridge interpreter unavailable");
        return null;
    }
}

async function callOrDomainError(data) {
    try {
        await data.call("product_freshness", {});
        return "ok";
    }
    catch (error) {
        return String(error.message ?? error);
    }
}

test("dead python bridge is respawned and the next call recovers", async (t) => {
    const python = pythonOrSkip(t);
    if (!python)
        return;
    const dir = mkdtempSync(join(tmpdir(), "dime-supervision-"));
    const warehouse = join(dir, "warehouse.duckdb");
    writeFileSync(warehouse, "");
    const data = await connectDirectData({ python, cwd: dir, env: { DIME_WAREHOUSE: warehouse } });
    const first = await callOrDomainError(data);
    assert.ok(!first.includes("closed"), `bridge answers before kill: ${first}`);
    const before = bridgePids();
    assert.ok(before.length > 0, "bridge process is running");
    for (const pid of before)
        process.kill(pid, "SIGKILL");
    await new Promise(resolve => setTimeout(resolve, 300));
    const recovered = await callOrDomainError(data);
    assert.ok(!recovered.toLowerCase().includes("client is closed") && !recovered.toLowerCase().includes("connection closed"), `recovered after kill, got: ${recovered}`);
    const after = bridgePids();
    assert.ok(after.some(pid => !before.includes(pid)), "a fresh bridge pid is serving");
    await data.close();
});

test("honest domain errors do not trigger a reconnect", async (t) => {
    const python = pythonOrSkip(t);
    if (!python)
        return;
    const dir = mkdtempSync(join(tmpdir(), "dime-supervision-"));
    const warehouse = join(dir, "warehouse.duckdb");
    writeFileSync(warehouse, "");
    const data = await connectDirectData({ python, cwd: dir, env: { DIME_WAREHOUSE: warehouse } });
    const before = bridgePids();
    await callOrDomainError(data);
    await new Promise(resolve => setTimeout(resolve, 200));
    const after = bridgePids();
    assert.deepEqual(after.sort(), before.sort(), "same bridge keeps serving after domain errors");
    await data.close();
});

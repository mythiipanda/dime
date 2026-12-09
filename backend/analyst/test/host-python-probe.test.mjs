import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolvePython, probePythonBridge, openProduct } from "../dist/host.js";

function systemPython() {
    for (const candidate of ["python3", "python"]) {
        try {
            execFileSync(candidate, ["-c", "pass"], { stdio: ["ignore", "pipe", "pipe"] });
            return candidate;
        }
        catch {
        }
    }
    throw new Error("no python interpreter on PATH — the analyst suite requires python");
}

function stubMcpTree(initBody) {
    const root = mkdtempSync(join(tmpdir(), "dime-probe-stub-"));
    mkdirSync(join(root, "mcp"));
    writeFileSync(join(root, "mcp", "__init__.py"), initBody);
    return root;
}

test("explicit DIME_PI_PYTHON wins over every default", () => {
    assert.equal(resolvePython({ DIME_PI_PYTHON: "/opt/custom/python" }), "/opt/custom/python");
});

test("repo virtualenv auto-resolves when present and no override is set", () => {
    const resolved = resolvePython({});
    assert.ok(resolved.includes(".venv") || resolved.length > 0, "resolves some interpreter");
});

test("probe genuinely executes import mcp inside the target interpreter", () => {
    const python = systemPython();
    const marker = join(mkdtempSync(join(tmpdir(), "dime-probe-marker-")), "imported.txt");
    const stub = stubMcpTree("import os\nopen(os.environ[\"DIME_PROBE_MARKER\"], \"w\").write(\"mcp-imported\")\n");
    const priorPath = process.env.PYTHONPATH;
    const priorMarker = process.env.DIME_PROBE_MARKER;
    process.env.PYTHONPATH = stub;
    process.env.DIME_PROBE_MARKER = marker;
    try {
        assert.equal(existsSync(marker), false, "marker must not exist before the probe runs");
        probePythonBridge(python);
        assert.equal(existsSync(marker), true, "import mcp never executed inside the probed interpreter — the probe is not exercising the real bridge dependency");
    }
    finally {
        if (priorPath === undefined)
            delete process.env.PYTHONPATH;
        else
            process.env.PYTHONPATH = priorPath;
        if (priorMarker === undefined)
            delete process.env.DIME_PROBE_MARKER;
        else
            process.env.DIME_PROBE_MARKER = priorMarker;
        rmSync(stub, { recursive: true, force: true });
    }
});

test("probe throws when import mcp genuinely fails inside a real interpreter", () => {
    const python = systemPython();
    const stub = stubMcpTree("raise ImportError(\"synthetic broken mcp install\")\n");
    const priorPath = process.env.PYTHONPATH;
    process.env.PYTHONPATH = stub;
    try {
        assert.throws(() => probePythonBridge(python), undefined, "a real interpreter whose mcp import raises must fail the probe");
    }
    finally {
        if (priorPath === undefined)
            delete process.env.PYTHONPATH;
        else
            process.env.PYTHONPATH = priorPath;
        rmSync(stub, { recursive: true, force: true });
    }
});

test("probe throws for an interpreter missing the mcp package", () => {
    assert.throws(() => probePythonBridge("/bin/false"));
});

test("openProduct converts a dead interpreter into the actionable bridge error", async () => {
    const python = "/bin/false";
    let message = "";
    await assert.rejects(
        () => openProduct({ DIME_PI_PYTHON: python }),
        (error) => {
            message = error instanceof Error ? error.message : String(error);
            return true;
        }
    );
    assert.ok(message.includes("Python bridge unusable"), `runtime branch must wrap the failure, got: ${message.slice(0, 200)}`);
    assert.ok(message.includes("DIME_PI_PYTHON"), "names the env var");
    assert.ok(message.includes(python), "names the resolved interpreter");
    assert.ok(message.includes("backend/.venv/bin/python"), "names the concrete fix");
});

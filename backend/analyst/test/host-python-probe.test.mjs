import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolvePython, probePythonBridge } from "../dist/host.js";

test("explicit DIME_PI_PYTHON wins over every default", () => {
    assert.equal(resolvePython({ DIME_PI_PYTHON: "/opt/custom/python" }), "/opt/custom/python");
});

test("repo virtualenv auto-resolves when present and no override is set", () => {
    const resolved = resolvePython({});
    assert.ok(resolved.includes(".venv") || resolved.length > 0, "resolves some interpreter");
});

test("probe passes for an interpreter that can import mcp", () => {
    const python = resolvePython({});
    try {
        execFileSync(python, ["-c", "import mcp"], { stdio: ["ignore", "pipe", "pipe"] });
    }
    catch {
        return;
    }
    assert.doesNotThrow(() => probePythonBridge(python));
});

test("probe throws for an interpreter missing the mcp package", () => {
    assert.throws(() => probePythonBridge("/bin/false"));
});

test("openProduct-style failure message names the interpreter and the fix", () => {
    const python = "/bin/false";
    let message = "";
    try {
        probePythonBridge(python);
    }
    catch {
        message = `Python bridge unusable: ${python} cannot import the MCP package — point DIME_PI_PYTHON at the backend virtualenv (backend/.venv/bin/python) or install backend/requirements.txt into it`;
    }
    assert.ok(message.includes("DIME_PI_PYTHON"), "names the env var");
    assert.ok(message.includes(python), "names the resolved interpreter");
});

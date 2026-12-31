import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeBridgeProcess } from "../dist/pi-terminal.js";

const spawnIdleBridgeLike = () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)", "python_tools.py"], { stdio: "ignore" });
    return child;
};

const spawnIdleNonBridge = () => spawn("sleep", ["60"], { stdio: "ignore" });

const exitedWithin = (child, ms) => new Promise(resolve => {
    let done = false;
    const finish = value => {
        if (!done) {
            done = true;
            clearTimeout(timer);
            resolve(value);
        }
    };
    const timer = setTimeout(() => finish(false), ms);
    timer.unref();
    child.once("exit", () => finish(true));
});

const stillAliveAfter = async (child, ms) => {
    const exited = await Promise.race([
        new Promise(resolve => child.once("exit", () => resolve(true))),
        new Promise(resolve => setTimeout(() => resolve(false), ms)),
    ]);
    return !exited;
};

test("closeBridgeProcess kills a bridge process even when close resolves without terminating it", async () => {
    const child = spawnIdleBridgeLike();
    await new Promise(resolve => child.once("spawn", resolve));
    const exitWatch = exitedWithin(child, 3000);
    await closeBridgeProcess({ close: () => undefined, pid: child.pid, timeoutMs: 2000 });
    assert.equal(await exitWatch, true);
});

test("closeBridgeProcess kills a bridge process when close hangs past the timeout", async () => {
    const child = spawnIdleBridgeLike();
    await new Promise(resolve => child.once("spawn", resolve));
    const exitWatch = exitedWithin(child, 3000);
    await closeBridgeProcess({ close: () => new Promise(() => undefined), pid: child.pid, timeoutMs: 120 });
    assert.equal(await exitWatch, true);
});

test("closeBridgeProcess does not kill a process whose cmdline is not the python bridge", async () => {
    const child = spawnIdleNonBridge();
    await new Promise(resolve => child.once("spawn", resolve));
    await closeBridgeProcess({ close: () => undefined, pid: child.pid, timeoutMs: 120 });
    assert.equal(await stillAliveAfter(child, 500), true);
    await closeBridgeProcess({ close: () => new Promise(() => {}), pid: child.pid, timeoutMs: 60 });
    assert.equal(await stillAliveAfter(child, 120), true);
    child.kill("SIGKILL");
});

test("closeBridgeProcess returns quietly when the process already exited on its own", async () => {
    const child = spawn("true", [], { stdio: "ignore" });
    await new Promise(resolve => child.once("exit", resolve));
    await closeBridgeProcess({ close: () => undefined, pid: child.pid, timeoutMs: 120 });
});

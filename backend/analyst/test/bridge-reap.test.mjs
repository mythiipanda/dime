import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeBridgeProcess } from "../dist/pi-terminal.js";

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

test("closeBridgeProcess kills the process even when close resolves without terminating it", async () => {
    const child = spawn("sleep", ["60"], { stdio: "ignore" });
    await new Promise(resolve => child.once("spawn", resolve));
    const exitWatch = exitedWithin(child, 3000);
    await closeBridgeProcess({ close: () => undefined, pid: child.pid, timeoutMs: 2000 });
    assert.equal(await exitWatch, true);
});

test("closeBridgeProcess kills the process when close hangs past the timeout", async () => {
    const child = spawn("sleep", ["60"], { stdio: "ignore" });
    await new Promise(resolve => child.once("spawn", resolve));
    const exitWatch = exitedWithin(child, 3000);
    await closeBridgeProcess({ close: () => new Promise(() => undefined), pid: child.pid, timeoutMs: 120 });
    assert.equal(await exitWatch, true);
});

test("closeBridgeProcess returns quietly when the process already exited on its own", async () => {
    const child = spawn("true", [], { stdio: "ignore" });
    await new Promise(resolve => child.once("exit", resolve));
    await closeBridgeProcess({ close: () => undefined, pid: child.pid, timeoutMs: 120 });
});

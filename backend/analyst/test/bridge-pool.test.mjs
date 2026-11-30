import test from "node:test";
import assert from "node:assert/strict";
import { acquirePythonTools, prefetchPythonTools, enableBridgePrefetch } from "../dist/bridge-pool.js";

enableBridgePrefetch();

const OPTS = { python: "/bin/python", cwd: "/tmp", env: { DIME_WAREHOUSE: "/tmp/w.duckdb" } };
const OPTS2 = { python: "/bin/python", cwd: "/tmp", env: { DIME_WAREHOUSE: "/tmp/other.duckdb" } };

function fakeConnect(delayMs = 5, fail = false) {
    const calls = [];
    const fn = opts => {
        calls.push(opts);
        return new Promise((resolve, reject) => setTimeout(() => fail ? reject(new Error("spawn died")) : resolve({ pid: 1, fake: true }), delayMs));
    };
    fn.calls = calls;
    return fn;
}

test("prefetched bridge is reused with zero additional spawns", async () => {
    const connect = fakeConnect();
    prefetchPythonTools(OPTS, connect);
    await new Promise(r => setTimeout(r, 20));
    const bridge = await acquirePythonTools(OPTS, connect);
    assert.equal(bridge.fake, true);
    assert.equal(connect.calls.length, 1);
});

test("cold acquire without prefetch spawns fresh", async () => {
    const connect = fakeConnect();
    const bridge = await acquirePythonTools(OPTS2, connect);
    assert.equal(bridge.fake, true);
    assert.equal(connect.calls.length, 1);
});

test("failed prefetch falls back to a cold spawn", async () => {
    const failing = fakeConnect(5, true);
    prefetchPythonTools(OPTS, failing);
    await new Promise(r => setTimeout(r, 20));
    const healthy = fakeConnect();
    const bridge = await acquirePythonTools(OPTS, healthy);
    assert.equal(bridge.fake, true);
    assert.equal(healthy.calls.length, 1);
});

test("warehouse-scoped keys never cross-reuse", async () => {
    const connect = fakeConnect();
    prefetchPythonTools(OPTS, connect);
    await new Promise(r => setTimeout(r, 20));
    await acquirePythonTools(OPTS2, connect);
    assert.equal(connect.calls.length, 2);
});

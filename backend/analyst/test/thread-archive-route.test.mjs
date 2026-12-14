import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";

function fixture(call) {
    const root = mkdtempSync(join(tmpdir(), "dime-thread-archive-"));
    const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") };
    const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
    const data = { close: async () => {}, call };
    const server = createProductServer({ env, data, analyst, manifest: {} });
    return { server, root };
}

async function listen(server) {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${server.address().port}`;
}

test("thread archive route validates input and forwards the owner-scoped archive flag", async () => {
    const calls = [];
    const { server, root } = fixture(async (name, args) => {
        calls.push([name, args]);
        return { ok: true, archived: args.archived, archived_at: "2026-01-01T00:00:00+00:00", thread: { id: args.thread, archived: args.archived } };
    });
    try {
        const base = await listen(server);
        const response = await fetch(`${base}/api/threads/thread-1/archive`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ client: "anon:test", archived: true }),
        });
        assert.equal(response.status, 200);
        assert.deepEqual(calls, [["product_archive_thread", { thread: "thread-1", owner: "anon:test", archived: true }]]);
        const body = await response.json();
        assert.equal(body.archived, true);

        for (const payload of [{ client: "anon:test" }, { client: "anon:test", archived: "yes" }, { archived: true }]) {
            const rejected = await fetch(`${base}/api/threads/thread-1/archive`, {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(payload),
            });
            assert.equal(rejected.status, 422);
            assert.ok("detail" in await rejected.json());
        }
        assert.equal(calls.length, 1, "invalid payloads never reach the store");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("thread archive route propagates store not-found status", async () => {
    const { server, root } = fixture(async () => ({ ok: false, status: 404, error: "thread not found" }));
    try {
        const base = await listen(server);
        const response = await fetch(`${base}/api/threads/missing/archive`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ client: "anon:test", archived: false }),
        });
        assert.equal(response.status, 404);
        const body = await response.json();
        assert.equal(body.ok, false);
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("threads listing route forwards the archived scope parameter", async () => {
    const calls = [];
    const { server, root } = fixture(async (name, args) => {
        calls.push([name, args]);
        return { ok: true, threads: [] };
    });
    try {
        const base = await listen(server);
        const response = await fetch(`${base}/api/threads?client=anon:test&archived=only&query=apron`);
        assert.equal(response.status, 200);
        assert.deepEqual(calls, [["product_threads", { owner: "anon:test", query: "apron", archived: "only", width: 120 }]]);
        calls.length = 0;
        const narrow = await fetch(`${base}/api/threads?client=anon:test&archived=only&query=apron&width=48`);
        assert.equal(narrow.status, 200);
        assert.deepEqual(calls, [["product_threads", { owner: "anon:test", query: "apron", archived: "only", width: 48 }]]);
        calls.length = 0;
        const clamped = await fetch(`${base}/api/threads?client=anon:test&width=5000`);
        assert.equal(clamped.status, 200);
        assert.deepEqual(calls, [["product_threads", { owner: "anon:test", query: "", archived: "", width: 200 }]]);
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("thread detail route returns one owner-scoped row keyed by thread id", async () => {
    const calls = [];
    const { server, root } = fixture(async (name, args) => {
        calls.push([name, args]);
        if (args.thread === "missing") return { ok: true, thread: null };
        return { ok: true, thread: { id: args.thread, title: "Boston second apron constraints", archived: true, archived_at: "2026-01-01T00:00:00+00:00" } };
    });
    try {
        const base = await listen(server);
        const response = await fetch(`${base}/api/threads/thread-9?client=anon:test`);
        assert.equal(response.status, 200);
        assert.deepEqual(calls, [["product_thread_detail", { thread: "thread-9", owner: "anon:test" }]]);
        const body = await response.json();
        assert.equal(body.thread.title, "Boston second apron constraints");
        assert.equal(body.thread.archived, true);
        calls.length = 0;
        const missing = await fetch(`${base}/api/threads/missing?client=anon:test`);
        assert.equal(missing.status, 200, "unknown threads resolve as a null row rather than console-noise 404s");
        assert.equal((await missing.json()).thread, null);
        const nested = await fetch(`${base}/api/threads/thread-9/runs?client=anon:test`);
        assert.equal(nested.status, 200);
        assert.deepEqual(calls[calls.length - 1][0], "product_runs", "the detail route never swallows the runs route");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";

function fixture(call) {
    const root = mkdtempSync(join(tmpdir(), "dime-thread-rename-"));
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

test("thread rename route validates input and forwards the owner-scoped override", async () => {
    const calls = [];
    const { server, root } = fixture(async (name, args) => {
        calls.push([name, args]);
        return { ok: true, title: args.title, thread: { id: args.thread, title: args.title } };
    });
    try {
        const base = await listen(server);
        const response = await fetch(`${base}/api/threads/thread-1`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ client: "anon:test", title: "Boston apron constraints" }),
        });
        assert.equal(response.status, 200);
        assert.deepEqual(calls, [["product_rename_thread", { thread: "thread-1", owner: "anon:test", title: "Boston apron constraints" }]]);
        const body = await response.json();
        assert.equal(body.thread.title, "Boston apron constraints");

        for (const title of ["", "   \n\t  ", "x".repeat(121)]) {
            const rejected = await fetch(`${base}/api/threads/thread-1`, {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ client: "anon:test", title }),
            });
            assert.equal(rejected.status, 422);
            assert.ok("detail" in await rejected.json());
        }
        assert.equal(calls.length, 1, "invalid titles never reach the store");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("thread rename route propagates store not-found and validation statuses", async () => {
    for (const status of [404, 422]) {
        const { server, root } = fixture(async () => ({ ok: false, status, error: status === 404 ? "thread not found" : "title required" }));
        try {
            const base = await listen(server);
            const response = await fetch(`${base}/api/threads/missing`, {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ client: "anon:test", title: "Replacement title" }),
            });
            assert.equal(response.status, status);
            const body = await response.json();
            assert.equal(body.ok, false);
        } finally {
            server.close();
            rmSync(root, { recursive: true, force: true });
        }
    }
});

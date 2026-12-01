import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProductServer } from "../dist/http.js";

function fixture(streamImpl) {
    const root = mkdtempSync(join(tmpdir(), "dime-stream-test-"));
    const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") };
    const server = createProductServer({ env, data: { close: async () => {}, call: async () => ({ ok: true }) }, analyst: { stream: streamImpl }, manifest: {} });
    return { server, root };
}

async function listen(server) {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${server.address().port}`;
}

function parseEvents(text) {
    return text.split("\n\n").filter(Boolean).map(block => {
        const ev = block.split("\n").find(l => l.startsWith("event:"));
        const line = block.split("\n").find(l => l.startsWith("data:"));
        return ev && line ? { type: ev.slice(6).trim(), data: JSON.parse(line.slice(5)) } : null;
    }).filter(Boolean);
}

test("mid-stream exception yields stream_error failure then terminal graph_end", async () => {
    async function* throwing() {
        yield { type: "graph_start", data: {} };
        yield { type: "token", data: { text: "hi" } };
        throw new Error("provider exploded mid-stream");
    }
    const { server, root } = fixture(throwing);
    try {
        const base = await listen(server);
        const response = await fetch(base + "/api/v2/chat/stream?q=test&thread=t1", { headers: { "x-dime-client": "probe" } });
        const events = parseEvents(await response.text());
        const types = events.map(e => e.type);
        const failure = events.find(e => e.type === "failure");
        assert.ok(failure, "failure event must be emitted");
        assert.equal(failure.data.kind, "stream_error");
        assert.ok(failure.data.message.includes("provider exploded"));
        assert.equal(types[types.length - 1], "graph_end", "stream must terminate with graph_end");
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

test("normal completion does not double-emit terminal events", async () => {
    async function* normal() {
        yield { type: "graph_start", data: {} };
        yield { type: "graph_end", data: {} };
    }
    const { server, root } = fixture(normal);
    try {
        const base = await listen(server);
        const response = await fetch(base + "/api/v2/chat/stream?q=test&thread=t2", { headers: { "x-dime-client": "probe" } });
        const types = parseEvents(await response.text()).map(e => e.type);
        assert.equal(types.filter(t => t === "graph_end").length, 1);
        assert.ok(!types.includes("failure"));
    } finally {
        server.close();
        rmSync(root, { recursive: true, force: true });
    }
});

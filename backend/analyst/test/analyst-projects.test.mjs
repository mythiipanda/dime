import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";
import { WorkspaceStore } from "../dist/catalog-stores.js";

async function workspaceApi(t) {
    const root = mkdtempSync(join(tmpdir(), "dime-project-"));
    const env = { DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"), DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_OBJECT_STORE: join(root, "objects.sqlite") };
    const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No model used"); } });
    const server = createProductServer({ env, analyst, data: {}, manifest: {} });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        rmSync(root, { recursive: true, force: true });
    });
    const request = async (method, path, body, owner = "anon:one") => {
        const headers = { "content-type": "application/json", "x-dime-owner": owner };
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers, body: JSON.stringify(body) });
        return { status: response.status, data: await response.json() };
    };
    return { request, projects: new WorkspaceStore(env.DIME_WORKSPACE_STORE) };
}

test("a project starts once, keeps work after concurrent edits and never reveals another owner's content", async t => {
    const { request, projects } = await workspaceApi(t);
    const first = { name: "Roster", owner: "anon:one", if_empty: true };
    const created = await request("POST", "workspaces", first);
    const id = created.data.id;
    assert.equal(created.status, 201);
    assert.equal((await request("POST", "workspaces", first)).data.id, id);
    const stale = projects.get(id);
    const notebook = await request("POST", "objects", { kind: "notebook", title: "Free agency", payload: { cells: [] }, project_id: id });
    assert.equal(notebook.status, 201);
    projects.update(stale, { add_thread_ids: ["cap", "cap"] });
    const renamed = await request("PATCH", "workspaces/" + id, { name: "Summer roster" });
    assert.equal(renamed.data.name, "Summer roster");
    const index = (await request("GET", "workspaces")).data.workspaces;
    assert.equal(index.length, 1);
    assert.deepEqual(index[0].member_thread_ids, ["cap"]);
    assert.deepEqual(index[0].member_object_ids, [notebook.data.object_id]);
    assert.equal(JSON.stringify(index).includes("token"), false);
    assert.deepEqual((await request("GET", "workspaces", undefined, "anon:two")).data.workspaces, []);
    assert.equal((await request("GET", "workspaces/" + id, undefined, "anon:two")).status, 401);
    const second = await request("POST", "workspaces", { name: "Scouting", owner: "anon:one" });
    const misplaced = { q: "Check the apron", project_id: second.data.id, client: "anon:one", thread: "cap" };
    assert.equal((await request("POST", "v2/chat/stream", misplaced)).status, 409);
    assert.deepEqual(projects.get(second.data.id).member_thread_ids, []);
    const foreign = await request("POST", "workspaces", { owner: "anon:two", name: "Other" }, "anon:two");
    assert.equal((await request("PATCH", "workspaces/" + foreign.data.id, { add_object_ids: [notebook.data.object_id] }, "anon:two")).status, 404);
    assert.equal((await request("POST", "objects", { kind: "notebook", title: "Outside", payload: { cells: [] }, project_id: id }, "anon:two")).status, 404);
    assert.equal((await request("POST", "v2/chat/stream", { q: "Read", project_id: id, thread: "cap", client: "anon:two" }, "anon:two")).status, 404);
});

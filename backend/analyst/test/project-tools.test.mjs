import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Value } from "typebox/value";
import { WorkspaceStore } from "../dist/catalog-stores.js";
import { ObjectStore, ObjectRevisionConflict } from "../dist/object-store.js";
import { IntegrationStore } from "../dist/integration-store.js";
import { ProjectSession } from "../dist/project-session.js";
import { createProjectTools } from "../dist/project-tools.js";
import { createCompileNotebookTool } from "../dist/compile-notebook-tool.js";
import { sourceRecordSchema } from "../dist/python-tools.js";

const owner = "anon:analyst";

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), "dime-work-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const workspaces = new WorkspaceStore(join(root, "projects.sqlite"));
    const sources = new IntegrationStore(join(root, "sources.sqlite"));
    const objects = new ObjectStore(join(root, "objects.sqlite"));
    const first = workspaces.create("Opponents", owner).workspace;
    const other = workspaces.create("Offseason", owner).workspace;
    const foreign = workspaces.create("Other", "anon:other").workspace;
    const session = new ProjectSession(owner, first.id, "run-1", { workspaces, sources, objects });
    const events = [], edits = [], results = new Map();
    const tools = createProjectTools(session, "Write the scout", results, () => [...results.values()],
        event => events.push(event), link => edits.push(link));
    const run = async (name, args) => {
        const reply = await tools.find(tool => tool.name === name).execute("tool", args);
        return JSON.parse(reply.content[0].text);
    };
    return { session, sources, objects, workspaces, first, other, foreign, events, edits, run };
}

test("the agent finds other projects and reads a selected revision as citable evidence without granting remote access", async t => {
    const { run, other, foreign, events, sources, session } = fixture(t);
    const input = { project_id: other.id, kind: "csv", title: "Bench", url: "https://example.org/private", selection: "CSV", columns: ["PTS"], rows: [{ PTS: 0 }] };
    const original = sources.save(owner, input);
    sources.save(owner, { ...input, rows: [{ PTS: 8 }] }, original);
    const stranger = sources.save("anon:other", { ...input, project_id: foreign.id });
    const index = await run("find_project_work", {});
    assert.deepEqual(index.items.map(item => item.id), [original.id]);
    assert.equal(index.items[0].revision, 2);
    assert.equal(index.projects.some(p => p.id === foreign.id), false);
    const detail = await run("read_project_work", { kind: "source", id: original.id, revision: 1 });
    assert.deepEqual(detail.result.rows, [{ PTS: 0 }]);
    assert.equal(detail.result.table, `src_${original.id}_v1`);
    assert.equal(JSON.stringify(detail).includes("example.org"), false);
    const source = events.find(event => event.type === "source").record;
    assert.equal(detail.ref, source.ref);
    assert.equal(Value.Check(sourceRecordSchema, source), true);
    await assert.rejects(run("read_project_work", { id: stranger.id, kind: "source" }), /unavailable/);
    assert.throws(() => new ProjectSession(owner, foreign.id, "run-2", session.services), /unavailable/);
});

test("agent reads distinguish failed refreshes from current evidence", async t => {
    const { run, first, objects, workspaces } = fixture(t);
    const origin = { table: "src_" + "a".repeat(32), id: "a".repeat(32), title: "Bench", revision: 2, project_id: first.id, row_count: 40, updated_at: "2026-12-02" };
    const result = { columns: ["salary"], rows: [[123]], offset: 25, total_rows: 40, tables: [origin.table], sources: [origin] };
    const cell = { id: "a", kind: "sql", source: "SELECT salary FROM " + origin.table, result };
    const cells = [cell, { ...cell, id: "b", error: "Source unavailable", error_kind: "unavailable" }];
    const doc = objects.create({ owner, title: "Payroll", kind: "notebook", payload: { cells } });
    workspaces.update(first, { add_object_ids: [doc.object_id] });
    const read = await run("read_project_work", { id: doc.object_id, kind: "object" });
    const [current, previous] = read.result.cells;
    assert.deepEqual(current.rows, [[123]]);
    assert.equal(current.offset, 25);
    assert.equal(current.total_rows, 40);
    assert.deepEqual(current.tables, [origin.table]);
    assert.deepEqual(current.sources, [origin]);
    assert.equal(previous.error, "Source unavailable");
    assert.equal(previous.error_kind, "unavailable");
    assert.equal(previous.rows, undefined);
});

test("agent edits preserve reruns and other cells, save an attributed revision and refuse stale or cross-project edits", async t => {
    const { run, first, other, objects, workspaces, edits } = fixture(t);
    const result = { columns: ["PTS"], rows: [[0]] };
    const cells = [{ kind: "markdown", source: "Manual note", id: "a" }, { kind: "sql", source: "SELECT 0 AS PTS", id: "b", result }];
    const doc = objects.create({ owner, title: "Notebook", kind: "notebook", payload: { cells } });
    workspaces.update(first, { add_object_ids: [doc.object_id] });
    const read = await run("read_project_work", { id: doc.object_id, kind: "object" });
    assert.equal(JSON.stringify(read).includes(doc.owner_token), false);
    const dashboard = { title: "Bench points", display: "metric" };
    const edit = { id: doc.object_id, revision: read.result.revision, changes: [{ cell_id: "b", dashboard }, { kind: "markdown", source: "Review the bench." }] };
    const outcome = await run("edit_notebook", edit);
    assert.equal(outcome.revision, 2);
    assert.equal(edits[0].object_id, doc.object_id);
    const updated = objects.get(doc.object_id);
    assert.deepEqual(updated.payload.cells.slice(0, 2), [cells[0], { ...cells[1], dashboard }]);
    assert.equal(updated.payload.cells[2].source, "Review the bench.");
    assert.equal(objects.list(owner)[0].dashboard_cells, 1);
    const history = objects.versions(doc.object_id);
    assert.equal(history[0].actor, "agent");
    assert.equal(history[0].run_id, "run-1");
    await assert.rejects(run("edit_notebook", edit), ObjectRevisionConflict);
    assert.equal(objects.versions(doc.object_id).length, history.length);
    await run("edit_notebook", { ...edit, revision: 2, changes: [{ cell_id: "b", source: "SELECT 1 AS PTS" }] });
    assert.equal(objects.get(doc.object_id).payload.cells[1].result, undefined);
    const outside = objects.create({ owner, title: "Outside", kind: "notebook", payload: { cells } });
    workspaces.update(other, { add_object_ids: [outside.object_id] });
    await assert.rejects(run("edit_notebook", { ...edit, id: outside.object_id }), /Switch/);
});

test("a compiled dashboard is part of its notebook and records its originating run", async t => {
    const { first, workspaces, objects, session } = fixture(t);
    const tool = createCompileNotebookTool(() => ({ owner, thread: "one" }), objects, () => [], "Write the scout",
        item => session.capture(item.object_id), "run-1");
    const dashboard = { title: "Key findings", display: "auto" };
    await tool.execute("one", { title: "Game plan", cells: [{ kind: "markdown", source: "Pressure the ball.", dashboard }] });
    const [id] = workspaces.get(first.id).member_object_ids;
    assert.deepEqual(objects.get(id).payload.cells[0].dashboard, dashboard);
    assert.equal(objects.versions(id)[0].run_id, "run-1");
});

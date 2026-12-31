import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createAnalyst } from "../dist/analyst.js";
import { WorkspaceStore } from "../dist/catalog-stores.js";
import { connectDirectData } from "../dist/direct-data.js";
import { resolvePython, warehouseInventoryWarehousePath } from "../dist/host.js";
import { createProductServer } from "../dist/http.js";
import { readFileTable } from "../dist/integration-files.js";
import { IntegrationStore } from "../dist/integration-store.js";
import { ProjectSession } from "../dist/project-session.js";
import { runProjectSql } from "../dist/project-sql.js";
import { createProjectTools } from "../dist/project-tools.js";
import { createCompileNotebookTool } from "../dist/compile-notebook-tool.js";

function projectEnvironment() {
    const cwd = mkdtempSync(join(tmpdir(), "dime-project-sql-"));
    const python = resolvePython(process.env);
    const env = {
        PATH: process.env.PATH, HOME: cwd, OPENBLAS_NUM_THREADS: "1",
        DIME_WAREHOUSE: join(cwd, "warehouse.duckdb"),
        DIME_STATE_DB: join(cwd, "state.duckdb"),
        DIME_CONVERSATION_STORE: join(cwd, "chat.sqlite"),
        DIME_PROJECT_STORE: join(cwd, "projects.sqlite"),
        DIME_WORKSPACE_STORE: join(cwd, "workspaces.sqlite"),
        DIME_OBJECT_STORE: join(cwd, "objects.sqlite"),
        DIME_INTEGRATION_STORE: join(cwd, "sources.sqlite"),
        DIME_PI_PRIVATE_DIR: join(cwd, "private"),
        DIME_PI_SOURCES_DIR: join(cwd, "evidence"),
        DIME_RUN_JOURNAL_DIR: join(cwd, "journal"),
    };
    return { cwd, python, env };
}

test("notebook and agent queries join authorized source revisions with warehouse rows through the real bridge", async t => {
    const { cwd, python, env } = projectEnvironment();
    execFileSync(python, ["-B", "-c", `
import duckdb, os
with duckdb.connect(os.environ["DIME_WAREHOUSE"]) as db:
    db.execute("CREATE TABLE silver_standings AS SELECT 'BOS' AS team, 55 AS wins")
`], { cwd, env });
    const original = readFileSync(env.DIME_WAREHOUSE);
    const data = await connectDirectData({ python, cwd, env });
    const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("Unexpected provider"); }, saveChat: async () => {}, saveRun: async () => {} });
    const server = createProductServer({ env, python, data, analyst, manifest: {} });
    t.after(async () => {
        server.close();
        await data.close();
        rmSync(cwd, { recursive: true, force: true });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const api = "http://127.0.0.1:" + server.address().port + "/api";
    const post = async (path, body, owner, headers = {}) => {
        const response = await fetch(api + path, {
            method: "POST", headers: { "Content-Type": "application/json", ...(owner && { "x-dime-owner": owner }), ...headers },
            body: JSON.stringify(body),
        });
        return { status: response.status, body: await response.json() };
    };
    const owner = "anon:project-analyst";
    const stranger = "anon:different-analyst";
    const projects = new WorkspaceStore(env.DIME_WORKSPACE_STORE);
    const a = projects.create("Roster", owner).workspace.id;
    const b = projects.create("Scouting", owner).workspace.id;
    const other = projects.create("Other", stranger).workspace.id;
    const store = new IntegrationStore(env.DIME_INTEGRATION_STORE);
    const snapshot = (project_id, grade) => ({
        project_id, title: "Fictional grades", kind: "csv", url: null, selection: "",
        columns: ["team", "grade"], rows: [{ team: "BOS", grade }],
    });
    const first = store.save(owner, snapshot(a, 5));
    const current = store.save(owner, snapshot(a, 9), first);
    const otherProject = store.save(owner, snapshot(b, 6));
    const unrelated = store.save(stranger, snapshot(other, 11));
    const wrongProject = store.save(owner, snapshot(other, 12));
    const table = "src_" + current.id;
    const sql = `SELECT team, s.grade - old.grade AS change, wins
        FROM ${table} s JOIN ${table}_v1 old USING (team)
        JOIN silver_standings USING (team)`;
    const response = await post("/sql/rerun", { sql, offset: 0, limit: 25 }, owner);
    assert.equal(response.status, 200);
    assert.equal(response.body.ok, true, response.body.error);
    assert.deepEqual(response.body.rows.rows, [{ team: "BOS", change: 4, wins: 55 }]);
    assert.deepEqual(response.body.rows.tables, ["silver_standings", table, table + "_v1"]);
    assert.deepEqual(response.body.rows.sources.map(ref => [ref.table, ref.revision]), [[table, 2], [table + "_v1", 1]]);
    assert.equal(response.body.rows.sources[0].rows, undefined);
    const project = new ProjectSession(owner, a, "compare", { workspaces: projects, sources: store, data });
    const tools = createProjectTools(project, "Compare grades.", new Map(), () => [], () => {}, () => {});
    const query = tools.find(tool => tool.name === "query_project_source");
    await assert.rejects(query.execute("unpinned", { sql }), /version/i);
    const pinned = sql.replace("FROM " + table, "FROM " + table + "_v2");
    const compared = JSON.parse((await query.execute("compare", { sql: pinned })).content[0].text);
    assert.deepEqual(compared.result.rows, response.body.rows.rows);
    assert.match(compared.evidence.provenance.source, /Fictional grades · v1/);
    assert.match(compared.evidence.provenance.source, /Fictional grades · v2/);
    assert.match(compared.evidence.provenance.source, /silver_standings/);
    const crossProject = `SELECT s.grade, t.grade AS scouting FROM ${table} s JOIN src_${otherProject.id} t USING (team)`;
    const allowedProjectIds = new Set([a, b]);
    const agent = await runProjectSql(data, store, { owner, allowedProjectIds }, { sql: crossProject });
    assert.deepEqual(agent.rows, [{ grade: 9, scouting: 6 }]);
    assert.equal((await runProjectSql(data, store, { owner, project_id: a }, { sql: crossProject })).ok, false);
    assert.equal((await post("/sql/rerun", { sql: crossProject }, owner)).body.ok, true);
    assert.equal((await post("/sql/rerun", { sql })).status, 401);
    assert.equal((await post("/sql/rerun", { sql }, owner, { Origin: "https://untrusted.invalid" })).status, 403);
    assert.equal((await post("/sql/rerun", { sql, source_tables: {} }, owner)).status, 422);
    for (const denied of [`src_${unrelated.id}`, `src_${wrongProject.id}`, table + "_v99"]) {
        const result = await post("/sql/rerun", { sql: "SELECT * FROM " + denied }, owner);
        assert.equal(result.body.ok, false);
        assert.equal(result.body.error_kind, "validation");
        assert.deepEqual(result.body.rows, {});
    }
    const mutation = await post("/sql/rerun", { sql: "DELETE FROM " + table }, owner);
    assert.equal(mutation.body.error_kind, "read_only");
    assert.deepEqual(readFileSync(env.DIME_WAREHOUSE), original);
    assert.deepEqual(store.get(owner, first.id).rows, current.rows);
});

test("a selected CSV reaches the analyst and saves its checked rows and revision in imports-only mode", async t => {
    const { cwd, python, env } = projectEnvironment();
    env.DIME_IMPORTS_ONLY = "1";
    let data;
    t.after(async () => {
        await data?.close();
        rmSync(cwd, { recursive: true, force: true });
    });
    env.DIME_WAREHOUSE = warehouseInventoryWarehousePath(env);
    execFileSync(python, ["-I", "-B", fileURLToPath(new URL("../imports_only.py", import.meta.url)), env.DIME_WAREHOUSE], { cwd, env });
    data = await connectDirectData({ python, cwd, env });
    const owner = "anon:import-analyst";
    const project_id = new WorkspaceStore(env.DIME_WORKSPACE_STORE).create("Rotation", owner).workspace.id;
    const store = new IntegrationStore(env.DIME_INTEGRATION_STORE);
    const csv = async grade => ({
        project_id, title: "Fictional grades", kind: "csv", url: null,
        ...await readFileTable(python, "csv", Buffer.from(`team,grade,salary\nBOS,${grade},3.5\nNYK,10,4\n`))
    });
    const first = store.save(owner, await csv(5));
    store.save(owner, await csv(9), first);
    const table = "src_" + first.id;
    const selected = `SELECT team, grade FROM ${table}_v1 WHERE team = 'BOS'`;
    const context = { kind: "source", summary: "Grades", entities: {
        analysis: "ranking", source_id: first.id, revision: 1, project_id, table: table + "_v1",
        label: "team", metric: "grade", selected: ["BOS"], selection_sql: selected,
    } };
    let turn;
    const calls = [];
    const analyst = createAnalyst({
        env, python, data: { call(...args) { calls.push(args[0]); return data.call(...args); } },
        resolveModel: () => ({ provider: "fixture", model: "fixture", contextWindow: 1000, maxTokens: 100 }),
        execution: { async *stream(input) { turn = input; yield { type: "client_abort" }; } },
        saveChat: async () => {}, saveRun: async () => {},
    });
    const request = { q: "Save the selected grades.", thread: "grades", client: owner, project_id, context };
    for await (const event of analyst.stream(request)) assert.notEqual(event.type, "failure");
    assert.equal(turn.q, request.q);
    assert.ok(turn.prompt.includes(selected));
    assert.deepEqual(turn.compile.project.selection, context);
    assert.deepEqual(calls, [], "selection_sql is untrusted context, never an implicit tool invocation");
    const { project, objects } = turn.compile;
    const results = new Map();
    const evidence = () => [...results.values()];
    const tools = createProjectTools(project, "Save the selected grades.", results, evidence, () => {}, () => {});
    const run = async (name, args) => JSON.parse((await tools.find(tool => tool.name === name).execute("tool", args)).content[0].text);
    const query = sql => run("query_project_source", { sql });
    await assert.rejects(query("SELECT * FROM " + table), /version|revision/i);
    const queried = await query(selected);
    assert.deepEqual(queried.result.rows, [{ team: "BOS", grade: 5 }]);
    assert.equal(queried.evidence.provenance.source, "Fictional grades · v1");
    const compile = createCompileNotebookTool(() => ({ owner, thread: "grades" }), objects, evidence,
        "Save the selected grades.", item => project.capture(item.object_id), "graded");
    const pin = { title: "Team grades", display: "table" };
    const cells = [
        { kind: "markdown", source: "Opening grades." },
        { kind: "sql", source: selected, dashboard: pin },
    ];
    const compiled = await compile.execute("save", { title: "Grades", cells });
    const id = compiled.details?.object_id;
    assert.ok(id, compiled.content[0].text);
    const saved = () => objects.get(id).payload.cells[1];
    const before = saved();
    assert.deepEqual(before.result.rows, [["BOS", 5]]);
    assert.deepEqual(before.result.tables, [table + "_v1"]);
    assert.equal(before.result.sources[0].revision, 1);
    assert.ok(Number.isFinite(Date.parse(before.ran_at)));
    const rejected = await compile.execute("save", { title: "Unverified",
        cells: [...cells, { kind: "sql", source: selected.replace("'BOS'", "'bos'") }] });
    assert.match(rejected.content[0].text, /query_project_source/);
    assert.equal(objects.list(owner).length, 1);
    await run("read_project_work", { id, kind: "object" });
    const next = selected.replace("_v1", "_v2");
    const edit = () => run("edit_notebook", { id, revision: 1, changes: [{ cell_id: before.id, source: next }] });
    await assert.rejects(edit(), /query_project_source/);
    assert.deepEqual(saved(), before);
    await query(next);
    await edit();
    assert.deepEqual(saved().result.rows, [["BOS", 9]]);
    assert.equal(saved().result.sources[0].revision, 2);
    assert.deepEqual(saved().dashboard, pin);
});

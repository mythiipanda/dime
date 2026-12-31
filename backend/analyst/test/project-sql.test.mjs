import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAnalyst } from "../dist/analyst.js";
import { WorkspaceStore } from "../dist/catalog-stores.js";
import { connectDirectData } from "../dist/direct-data.js";
import { resolvePython } from "../dist/host.js";
import { createProductServer } from "../dist/http.js";
import { IntegrationStore } from "../dist/integration-store.js";
import { runProjectSql } from "../dist/project-sql.js";

test("notebook and agent queries join authorized source revisions with warehouse rows through the real bridge", async t => {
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
    };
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

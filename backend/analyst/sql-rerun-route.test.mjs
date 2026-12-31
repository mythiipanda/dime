import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "./dist/analyst.js";
import { createProductServer } from "./dist/http.js";

function fixture(call) {
  const root = mkdtempSync(join(tmpdir(), "dime-sql-route-"));
  const env = {
    ...process.env,
    DIME_CONVERSATION_STORE: join(root, "chat.sqlite"),
    DIME_PROJECT_STORE: join(root, "projects.sqlite"),
    DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite"),
    DIME_OBJECT_STORE: join(root, "objects.sqlite"),
  };
  const data = { close: async () => {}, call };
  const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
  const server = createProductServer({ env, data, analyst, manifest: {} });
  return { server, root };
}

test("sql rerun route forwards pagination and returns typed execution errors", async () => {
  const calls = [];
  const { server, root } = fixture(async (op, args) => {
    calls.push({ op, args });
    if (String(args.sql).includes("DELETE")) return { ok: false, error: "write operations are not allowed", error_kind: "read_only", error_type: "SqlReadonlyError" };
    return { ok: true, tables: args.sql === "SELECT 1" ? [] : ["silver_standings"], columns: ["TEAM"], rows: [{ TEAM: "OKC" }], ms: 8, capped: true, bytes_capped: false, total_rows: 30, offset: args.offset, limit: args.limit, returned_rows: 1 };
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${url}/api/sql/rerun`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sql: "SELECT TEAM FROM silver_standings", offset: 25, limit: 25 }) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.rows.total_rows, 30);
    assert.equal(body.rows.offset, 25);
    assert.equal(body.rows.limit, 25);
    assert.equal(body.rows.capped, true);
    assert.deepEqual(body.rows.tables, ["silver_standings"]);
    assert.deepEqual(calls.at(-1).args, { sql: "SELECT TEAM FROM silver_standings", offset: 25, limit: 25 });

    const literal = await fetch(`${url}/api/sql/rerun`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sql: "SELECT 1" }) });
    assert.deepEqual((await literal.json()).rows.tables, []);

    const mutation = await fetch(`${url}/api/sql/rerun`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sql: "DELETE FROM silver_standings", offset: 0, limit: 25 }) });
    const failure = await mutation.json();
    assert.equal(failure.ok, false);
    assert.equal(failure.error_kind, "read_only");
    assert.equal(failure.error_type, "SqlReadonlyError");

    const invalid = await fetch(`${url}/api/sql/rerun`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sql: "SELECT 1", offset: -1, limit: 25 }) });
    assert.equal(invalid.status, 422);
    const envelope = await invalid.json();
    assert.ok(Array.isArray(envelope.detail));
  }
  finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

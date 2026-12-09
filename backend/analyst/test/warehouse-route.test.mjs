import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAnalyst } from "../dist/analyst.js";
import { createProductServer } from "../dist/http.js";

test("Warehouse route contract: catalog, paginated detail, validation and OpenAPI", async () => {
  const root = mkdtempSync(join(tmpdir(), "dime-warehouse-route-"));
  const env = { ...process.env, DIME_CONVERSATION_STORE: join(root, "chat.sqlite"), DIME_PROJECT_STORE: join(root, "projects.sqlite"), DIME_WORKSPACE_STORE: join(root, "workspaces.sqlite") };
  const calls = [];
  const data = { close: async () => {}, call: async (name, args) => {
    calls.push({ name, args });
    if (name === "product_warehouse_catalog") return { ok: true, tables: [], layers: { silver: { available: false, table_count: 0 }, gold: { available: false, table_count: 0 } }, metadata_scope: {} };
    if (name === "product_table_detail") return args.table === "silver_missing" ? { ok: false, error: "Table not found" } : { ok: true, table: args.table, rows: [], columns: [], count: 0, seasons: [], offset: args.offset, limit: args.limit };
    return { ok: true };
  } };
  const analyst = createAnalyst({ env, resolveModel: () => { throw new Error("No provider required"); }, saveChat: async () => {}, saveRun: async () => {} });
  const server = createProductServer({ env, data, analyst, manifest: {} });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const catalog = await fetch(url + "/api/warehouse/tables");
    assert.equal(catalog.status, 200);
    assert.equal((await catalog.json()).ok, true);
    assert.deepEqual(calls.pop(), { name: "product_warehouse_catalog", args: {} });
    const detail = await fetch(url + "/api/warehouse/tables/silver_players?season=2025-26&offset=25&limit=25");
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).offset, 25);
    assert.deepEqual(calls.pop(), { name: "product_table_detail", args: { table: "silver_players", season: "2025-26", offset: 25, limit: 25 } });
    assert.equal((await fetch(url + "/api/warehouse/tables/gold_player_metrics?offset=0&limit=100")).status, 200);
    assert.deepEqual(calls.pop().args, { table: "gold_player_metrics", season: "", offset: 0, limit: 100 });
    assert.equal((await fetch(url + "/api/warehouse/tables/silver_missing")).status, 404);
    const before = calls.length;
    for (const path of ["/api/warehouse/tables/bronze_players", "/api/warehouse/tables/silver_players%3bdrop", "/api/warehouse/tables/silver_players?offset=-1", "/api/warehouse/tables/silver_players?offset=1.5", "/api/warehouse/tables/silver_players?limit=0", "/api/warehouse/tables/silver_players?limit=101", "/api/warehouse/tables/silver_players?season=bad"]) assert.equal((await fetch(url + path)).status >= 400, true, path);
    assert.equal(calls.length, before);
    const spec = await (await fetch(url + "/openapi.json")).json();
    assert.ok(spec.paths["/api/warehouse/tables"]);
    const detailSpec = spec.paths["/api/warehouse/tables/{table}"].get;
    assert.equal(detailSpec.parameters.find(parameter => parameter.name === "offset").schema.minimum, 0);
    assert.equal(detailSpec.parameters.find(parameter => parameter.name === "limit").schema.maximum, 100);
    assert.equal(detailSpec.parameters.find(parameter => parameter.name === "table").schema.pattern, "^(silver|gold)_[a-z0-9_]+$");
    console.log("Warehouse route contracts: catalog, pagination, gold/silver table validation, errors and OpenAPI passed");
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); rmSync(root, { recursive: true, force: true }); }
});

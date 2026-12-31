import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { dataEnvironment, productPaths } from "../dist/analyst.js";
import { openProduct, resolvePython, warehouseInventoryWarehousePath } from "../dist/host.js";
import { createProductServer } from "../dist/http.js";

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), "dime-imports-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const python = resolvePython(process.env);
    const env = {
        PATH: process.env.PATH, HOME: root, DIME_PI_PYTHON: python, DIME_IMPORTS_ONLY: "1",
        DIME_PI_PRIVATE_DIR: join(root, "private"), DIME_PI_SOURCES_DIR: join(root, "evidence"),
        DIME_RUN_JOURNAL_DIR: join(root, "runs"), DIME_STATE_DB: join(root, "state.duckdb"),
        DIME_WAREHOUSE: join(root, "normal.duckdb"), DIME_PROJECT_STORE: join(root, "projects.db"),
        DIME_CONVERSATION_STORE: join(root, "chat.db"), DIME_WORKSPACE_STORE: join(root, "workspaces.db"),
        DIME_OBJECT_STORE: join(root, "objects.db"), DIME_INTEGRATION_STORE: join(root, "sources.db"),
    };
    execFileSync(python, ["-I", "-B", "-c", "import duckdb,sys; db = duckdb.connect(sys.argv[1]); db.execute('CREATE TABLE silver_standings AS SELECT 33 AS wins'); db.close()", env.DIME_WAREHOUSE]);
    return { root, env, reserved: join(env.DIME_PI_PRIVATE_DIR, "imports-only", "warehouse.duckdb"), normal: readFileSync(env.DIME_WAREHOUSE) };
}

test("imports-only boot isolates the configured warehouse and identifies the mode consistently", async t => {
    const { root, env, reserved, normal } = fixture(t);
    assert.equal(productPaths(env).warehouse, reserved);
    assert.equal(warehouseInventoryWarehousePath(env), reserved);
    assert.equal(dataEnvironment(env, root).DIME_WAREHOUSE, reserved);
    assert.equal(productPaths({ ...env, DIME_IMPORTS_ONLY: "0" }).warehouse, env.DIME_WAREHOUSE);
    const product = await openProduct(env);
    const server = createProductServer({ ...product, env, manifest: {} });
    try {
        await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
        const url = "http://127.0.0.1:" + server.address().port + "/api";
        assert.equal((await (await fetch(url + "/health")).json()).imports_only, true);
        assert.equal((await fetch(url + "/warehouse/basis")).status, 503);
        const catalog = await (await fetch(url + "/warehouse/tables")).json();
        assert.deepEqual(catalog.tables, []);
        assert.equal(catalog.warehouse.warehouse_id, "imports-only");
        const identity = await product.data.call("product_warehouse_identity", {});
        assert.equal(identity.warehouse.warehouse_id, "imports-only");
        assert.equal((await product.data.call("product_rerun", { sql: "SELECT * FROM silver_standings" })).ok, false);
        assert.equal((await fetch(url + "/healthz")).status, 503);
        assert.equal(existsSync(join(root, "warehouse-inventory.json")), false);
        assert.equal(existsSync(env.DIME_WAREHOUSE + ".sha256cache"), false);
        assert.deepEqual(readFileSync(env.DIME_WAREHOUSE), normal);
    } finally {
        server.close();
        await product.data.close();
    }
});

test("imports-only startup rejects a redirected warehouse file without opening it", async t => {
    const { env, reserved, normal } = fixture(t);
    mkdirSync(dirname(reserved), { recursive: true });
    symlinkSync(env.DIME_WAREHOUSE, reserved);
    await assert.rejects(openProduct(env), /imports-only/);
    assert.deepEqual(readFileSync(env.DIME_WAREHOUSE), normal);
});

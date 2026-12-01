import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, rm, mkdir, utimes } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ensureWarehouseInventory } from "./dist/host.js";

test("ensureWarehouseInventory no-ops when the warehouse is missing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dime-inv-"));
    try {
        ensureWarehouseInventory("python", { DIME_WAREHOUSE: join(dir, "absent.duckdb") });
        assert.equal(existsSync(join(dir, "warehouse-inventory.json")), false);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("ensureWarehouseInventory skips a fresh inventory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dime-inv-"));
    try {
        const wh = join(dir, "warehouse.duckdb");
        const inv = join(dir, "warehouse-inventory.json");
        await writeFile(wh, "warehouse");
        await writeFile(inv, "{}");
        const past = new Date(Date.now() - 60000);
        await utimes(wh, past, past);
        ensureWarehouseInventory("definitely-not-a-python", { DIME_WAREHOUSE: wh });
        assert.equal(readFileSync(inv, "utf8"), "{}");
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("ensureWarehouseInventory rebuilds a stale inventory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dime-inv-"));
    try {
        const wh = join(dir, "warehouse.duckdb");
        const inv = join(dir, "warehouse-inventory.json");
        await writeFile(wh, "warehouse");
        await writeFile(inv, "stale");
        const past = new Date(Date.now() - 60000);
        await utimes(inv, past, past);
        const marker = join(dir, "marker");
        const sitedir = join(dir, "site");
        await mkdir(sitedir);
        await writeFile(join(sitedir, "sitecustomize.py"), `from pathlib import Path\nPath(${JSON.stringify(marker)}).write_text("built")\n`);
        ensureWarehouseInventory("python", { DIME_WAREHOUSE: wh, PYTHONPATH: sitedir });
        assert.equal(existsSync(marker), true);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("ensureWarehouseInventory survives a failing builder without throwing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dime-inv-"));
    try {
        const wh = join(dir, "warehouse.duckdb");
        await writeFile(wh, "warehouse");
        ensureWarehouseInventory("definitely-not-a-python", { DIME_WAREHOUSE: wh });
        assert.equal(existsSync(join(dir, "warehouse-inventory.json")), false);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

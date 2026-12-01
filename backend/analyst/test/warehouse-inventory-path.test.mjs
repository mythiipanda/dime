import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { warehouseInventoryScriptPath, warehouseInventoryWarehousePath } from "../dist/host.js";
import { productPaths } from "../dist/analyst.js";

test("warehouseInventoryScriptPath resolves an existing build_warehouse_inventory.py", () => {
    const script = warehouseInventoryScriptPath();
    assert.ok(script, "script path must resolve from the dist runtime layout");
    assert.ok(script.replaceAll("\\", "/").endsWith("backend/scripts/build_warehouse_inventory.py"), `expected backend/scripts location, got ${script}`);
    assert.ok(existsSync(script), `resolved script must exist on disk: ${script}`);
});

test("warehouseInventoryWarehousePath matches the product warehouse default", () => {
    assert.equal(warehouseInventoryWarehousePath({}), productPaths({}).warehouse);
});

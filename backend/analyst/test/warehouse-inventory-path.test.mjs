import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { warehouseInventoryScriptPath } from "../dist/host.js";

test("warehouseInventoryScriptPath resolves an existing build_warehouse_inventory.py", () => {
    const script = warehouseInventoryScriptPath();
    assert.ok(script, "script path must resolve from the dist runtime layout");
    assert.ok(script.endsWith(join("backend", "scripts", "build_warehouse_inventory.py")), `expected backend/scripts location, got ${script}`);
    assert.ok(existsSync(script), `resolved script must exist on disk: ${script}`);
});

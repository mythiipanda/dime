import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmp = await mkdtemp(join(tmpdir(), "dime-guard-"));
const inventoryPath = join(tmp, "inventory.json");
await writeFile(inventoryPath, JSON.stringify({
  tables: Object.fromEntries(["silver_advanced", "silver_rapm", "silver_player_season"].map(t => [t, { seasons: {} }])),
}));
process.env.DIME_WAREHOUSE_INVENTORY = inventoryPath;

const { renderSystemPrompt } = await import("../dist/routing-prompt.generated.js");
const { loadWarehouseInventory } = await import("../dist/verify-answer.js");

test("documented tables absent from the warehouse inventory are detectable for prompt correction", () => {
  const inv = loadWarehouseInventory();
  assert.ok(inv, "inventory must load from the env override");
  const rendered = renderSystemPrompt("2026-27");
  const documented = new Set(rendered.match(/\b(?:silver|gold)_[a-z0-9_]+/g) ?? []);
  const missing = [...documented].filter(t => !t.endsWith("_") && !(t in inv.tables)).sort();
  assert.ok(missing.includes("silver_player_impact"), `guard must catch the Floorprint routing target: ${missing}`);
  assert.ok(!missing.some(t => t.endsWith("_")), "templated wildcard tokens must not false-positive");
});

test("runtime systemPrompt appends the availability correction when tables are missing", async () => {
  const { systemPrompt } = await import("../dist/runtime.js");
  const prompt = systemPrompt();
  assert.ok(prompt.includes("Warehouse availability correction"), "correction note present");
  assert.ok(prompt.includes("silver_player_impact"), "names the missing table");
  assert.ok(prompt.includes("never query them"), "instructs the model not to query");
});

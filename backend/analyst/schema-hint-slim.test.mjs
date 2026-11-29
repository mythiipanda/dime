import test from "node:test";
import assert from "node:assert/strict";
import { slimSchemaHint } from "./dist/pi-execution.js";

function hint(tables) {
  return {
    referenced_tables: Object.fromEntries(tables.map(t => [t, Array.from({ length: 30 }, (_, i) => `col${i}`)])),
    table_constants: Object.fromEntries(tables.map(t => [t, { season_type: "regular-season" }])),
    missing_column: "TEAM",
    tables_with_column: ["silver_x.team"],
  };
}

test("first hint for a table passes through unmodified", () => {
  const seen = new Set();
  const h = hint(["silver_salaries"]);
  const before = JSON.stringify(h);
  assert.equal(slimSchemaHint(h, seen), false);
  assert.equal(JSON.stringify(h), before);
  assert.ok(seen.has("silver_salaries"));
});

test("second hint referencing the same table drops the repeated column payload", () => {
  const seen = new Set();
  slimSchemaHint(hint(["silver_salaries"]), seen);
  const h2 = hint(["silver_salaries"]);
  assert.equal(slimSchemaHint(h2, seen), true);
  assert.equal(h2.referenced_tables, undefined);
  assert.equal(h2.table_constants, undefined);
  assert.match(String(h2.columns_already_in_context), /silver_salaries/);
  assert.equal(h2.missing_column, "TEAM", "error-specific guidance survives slimming");
  assert.ok(JSON.stringify(h2).length < 400, `slimmed hint stays small, got ${JSON.stringify(h2).length}`);
});

test("mixed hints keep only the not-yet-injected tables", () => {
  const seen = new Set();
  slimSchemaHint(hint(["silver_salaries"]), seen);
  const h2 = hint(["silver_salaries", "silver_rapm"]);
  assert.equal(slimSchemaHint(h2, seen), true);
  assert.deepEqual(Object.keys(h2.referenced_tables), ["silver_rapm"]);
  assert.deepEqual(Object.keys(h2.table_constants), ["silver_rapm"]);
});

test("hints without referenced_tables are untouched", () => {
  const seen = new Set();
  const h = { parameter_error: { rule: "x" } };
  assert.equal(slimSchemaHint(h, seen), false);
  assert.equal(h.parameter_error.rule, "x");
});

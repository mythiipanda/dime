import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cyclesInGraph, findImportCycles, importGraph, runImportCycleCheck } from "../check-import-cycles.mjs";
import { analystContextSchema, canonicalArgsKey, normalizeLoopArgs } from "../dist/pi-execution.js";
import { analystContextSchema as leafContextSchema } from "../dist/pi-events.js";
import { canonicalArgsKey as leafCanonicalArgsKey, normalizeLoopArgs as leafNormalizeLoopArgs } from "../dist/pi-shared.js";

test("npm check and test wire the import cycle gate before validation", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.scripts.check, /^node check-import-cycles\.mjs && /);
  assert.match(pkg.scripts.test, /^node check-import-cycles\.mjs && /);
});

test("host TypeScript graph has no import cycles", () => {
  assert.deepEqual(findImportCycles(new URL("..", import.meta.url).pathname), []);
});

test("cycle detector fails on a two-module type-import cycle", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dime-cycle-"));
  try {
    const a = join(dir, "a.ts");
    const b = join(dir, "b.ts");
    await writeFile(a, "import type { B } from \"./b.js\";\nexport type A = B;\n");
    await writeFile(b, "import type { A } from \"./a.js\";\nexport type B = A;\n");
    const cycles = findImportCycles(dir);
    assert.equal(cycles.length, 1);
    assert.deepEqual(cycles[0], [a, b, a]);
  }
  finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("cycle detector parses multiline imports and re-exports without inventing package edges", () => {
  const a = join(tmpdir(), "cycle-fixture", "a.ts");
  const b = join(tmpdir(), "cycle-fixture", "b.ts");
  const c = join(tmpdir(), "cycle-fixture", "c.ts");
  const reader = file => ({
    [a]: "import {\n  value\n} from \"./b.js\";\nimport { Type } from \"typebox\";\nexport { value };\n",
    [b]: "export const value = 1;\nexport { type C } from \"./c.js\";\n",
    [c]: "export type C = string;\n",
  })[file] ?? "";
  const graph = importGraph([a, b, c], reader);
  assert.deepEqual(graph.get(a), [b]);
  assert.deepEqual(graph.get(b), [c]);
  assert.deepEqual(cyclesInGraph(graph), []);
});

test("runImportCycleCheck returns failure when any cycle is present", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dime-cycle-cli-"));
  const originalError = console.error;
  const errors = [];
  console.error = line => errors.push(String(line));
  try {
    await writeFile(join(dir, "a.ts"), 'import "./b.js";\n');
    await writeFile(join(dir, "b.ts"), 'import "./a.js";\n');
    assert.equal(runImportCycleCheck(dir), 1);
    assert.match(errors.join("\n"), /import cycle check failed/);
    assert.match(errors.join("\n"), /a\.ts > b\.ts > a\.ts/);
  }
  finally {
    console.error = originalError;
    await rm(dir, { recursive: true, force: true });
  }
});

test("pi-execution preserves the shared helper and schema exports", () => {
  assert.equal(canonicalArgsKey, leafCanonicalArgsKey);
  assert.equal(normalizeLoopArgs, leafNormalizeLoopArgs);
  assert.equal(analystContextSchema, leafContextSchema);
  assert.equal(canonicalArgsKey(normalizeLoopArgs({ team_id: "den", season: "2024" })), canonicalArgsKey({ team: "tid:1610612743", season: "2024-25" }));
});

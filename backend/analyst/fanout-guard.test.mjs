import assert from "node:assert/strict";
import { test } from "node:test";
import { createFanoutGuard } from "./dist/pi-execution.js";

test("named domain tools are hard-blocked at the fan-out threshold", () => {
  const guard = createFanoutGuard();
  for (let i = 0; i < 7; i++) assert.equal(guard.check("get_standings").blocked, false, `call ${i + 1} allowed`);
  const eighth = guard.check("get_standings");
  assert.equal(eighth.blocked, true);
  assert.equal(eighth.count, 8);
  assert.equal(guard.check("get_standings").blocked, true, "stays blocked");
});

test("sql_exec, run_python and web tools are never fan-out blocked", () => {
  const guard = createFanoutGuard();
  for (const tool of ["sql_exec", "run_python", "web_search", "web_fetch", "warehouse_schema", "load_skill", "run_status", "codemode", "submit_answer", "verify_answer_numbers"]) {
    for (let i = 0; i < 12; i++) assert.equal(guard.check(tool).blocked, false, `${tool} call ${i + 1}`);
  }
});

test("each tool is counted independently", () => {
  const guard = createFanoutGuard();
  for (let i = 0; i < 5; i++) {
    guard.check("get_standings");
    guard.check("get_team_hub");
  }
  assert.equal(guard.check("get_standings").blocked, false);
  assert.equal(guard.check("get_team_hub").blocked, false);
});

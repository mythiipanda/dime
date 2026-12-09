import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const STEER_VOCABULARY = /\bSTOP\b|submit_answer|run_python|your next action|re-issuing|recovery_hint|do not send|pivot to/i;

test("guard interception error copy carries no instruction-to-model vocabulary", async () => {
  const src = readFileSync(new URL("../pi-runtime-policy.ts", import.meta.url), "utf8");
  const helperMatch = src.match(/function userGuardError[\s\S]*?\n}/);
  assert.ok(helperMatch, "userGuardError helper exists");
  const copies = [...helperMatch[0].matchAll(/case "[^"]+": return "([^"]+)";/g)].map(m => m[1]);
  assert.ok(copies.length >= 6, "every guard kind has user-facing copy");
  for (const copy of copies) {
    assert.ok(!STEER_VOCABULARY.test(copy), `copy must not contain steer vocabulary: ${copy}`);
    assert.ok(copy.length <= 72, `copy must fit a tool chip inline: ${copy}`);
  }
});

test("guard emit sites route through userGuardError, not raw payload text", () => {
  const src = readFileSync(new URL("../pi-execution.ts", import.meta.url), "utf8");
  const guardEmits = src.match(/emit\(\{ type: "tool_result", name: tool\.name, status: "fail", error: userGuardError/g) ?? [];
  assert.ok(guardEmits.length >= 9, `expected at least 9 guard emit sites using userGuardError, found ${guardEmits.length}`);
  const steerLeak = /status: "fail", error,\s*\.\.\.\(traceResults/.test(src);
  assert.ok(!steerLeak, "no emit passes the raw steer error const into the SSE");
});

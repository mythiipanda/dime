import test from "node:test";
import assert from "node:assert/strict";
import { userGuardError } from "../dist/pi-execution.js";

const STEER_VOCABULARY = /\bSTOP\b|submit_answer|run_python|your next action|re-issuing|recovery_hint|do not send|pivot to/i;

test("every guard kind renders user-facing copy free of steer vocabulary", () => {
  for (const kind of ["repeat", "repeat_stop", "ceiling", "ceiling_stop", "gate", "breaker", "fanout"]) {
    const copy = userGuardError(kind);
    assert.ok(copy.length > 10 && copy.length <= 72, `chip-fit copy for ${kind}`);
    assert.ok(!STEER_VOCABULARY.test(copy), `no steer vocabulary in ${kind}: ${copy}`);
  }
});

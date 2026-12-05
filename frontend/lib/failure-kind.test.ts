import test from "node:test";
import assert from "node:assert/strict";
import { failureKindFromMessage } from "./stream/labels";
import { failureCopy } from "./stream/labels";

test("429 rate-limit copy maps to rate_limited kind", () => {
  assert.equal(failureKindFromMessage("Too many requests. Wait a minute and try again."), "rate_limited");
});

test("live-window ceiling copy maps to timeout kind", () => {
  assert.equal(failureKindFromMessage("This run is taking longer than the live window, but it continues on the server - reload this thread in a few minutes to see the completed answer."), "timeout");
});

test("5xx status maps to provider_error, other statuses to startup", () => {
  assert.equal(failureKindFromMessage("Chat failed with status 502. Try again."), "provider_error");
  assert.equal(failureKindFromMessage("Chat failed with status 400. Try again."), "startup");
});

test("connection failures stay connection kind", () => {
  assert.equal(failureKindFromMessage("Could not reach the Dime backend. Check your connection and try again."), "connection");
  assert.equal(failureKindFromMessage("The live connection dropped before the run completed."), "interrupted");
  assert.equal(failureKindFromMessage("The live connection ended before the run completed."), "interrupted");
  assert.equal(failureKindFromMessage("No response from the server for 90s. The backend may be down - try again in a moment."), "connection");
});

test("every classified kind has dedicated failure copy", () => {
  for (const kind of ["rate_limited", "timeout", "provider_error", "startup", "connection", "interrupted"]) {
    const copy = failureCopy(kind);
    assert.ok(copy.title.length > 0);
    assert.notEqual(copy.title, "The analysis failed", `kind ${kind} should not fall through to the generic card`);
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { railDate } from "./thread-titles";

test("rail dates format like the rest of the product and reject junk", () => {
  const formatted = railDate("2026-03-04T15:00:00.000Z");
  assert.match(formatted!, /^[A-Z][a-z]{2} \d{1,2}$/);
  assert.equal(railDate("not-a-date"), null);
  assert.equal(railDate(undefined), null);
});

test("same-day threads stamp with the time of day so rows distinguish themselves", () => {
  const morning = new Date();
  morning.setHours(9, 14, 0, 0);
  const evening = new Date();
  evening.setHours(21, 47, 0, 0);
  const a = railDate(morning.toISOString());
  const b = railDate(evening.toISOString());
  assert.match(a!, /^\d{1,2}:\d{2}\s?[AP]M$/);
  assert.notEqual(a, b, "distinct times on the same day must not collapse into one stamp");
});

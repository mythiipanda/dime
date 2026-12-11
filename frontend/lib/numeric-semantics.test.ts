import test from "node:test";
import assert from "node:assert/strict";
import { formatMeasure, measureColumnProfile, measureHeaderLabel, parseMeasure } from "./numeric-semantics";

test("compact currency keeps its display scale but sorts in normalized dollars", () => {
  assert.equal(parseMeasure("$900K")?.sortValue, 900_000);
  assert.equal(parseMeasure("$12.5M")?.sortValue, 12_500_000);
  assert.equal(parseMeasure("$1.2B")?.sortValue, 1_200_000_000);
  const profile = measureColumnProfile(["$900K", "$12.5M"], "salary", "Salary");
  assert.equal(profile.numeric, true);
  assert.equal(measureHeaderLabel("Salary", profile), "Salary");
  assert.equal(formatMeasure("$900K", profile)?.text, "$900K");
  assert.equal(formatMeasure("$12.5M", profile)?.text, "$12.5M");
});

test("mixed non-percent units stay attached to their values without collapsing unit meaning", () => {
  const profile = measureColumnProfile(["31 pts", "2 x"], "rate", "Rate");
  assert.equal(profile.mixedUnits, true);
  assert.equal(formatMeasure("31 pts", profile)?.text, "31\u00a0pts");
  assert.equal(formatMeasure("2 x", profile)?.text, "2\u00a0x");
});

test("identifiers are not inferred as measures", () => {
  const profile = measureColumnProfile([1628369, 1627759], "player_id", "Player ID");
  assert.equal(profile.numeric, false);
});

test("generic change columns keep signed numerals without semantic valence color", () => {
  const profile = measureColumnProfile(["+4.2", "-1.8"], "usage_change", "Usage change");
  assert.equal(profile.signed, true);
  assert.equal(profile.semanticSign, false);
  assert.equal(formatMeasure("+4.2", profile)?.tone, "neutral");
});

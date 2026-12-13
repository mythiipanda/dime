import test from "node:test";
import assert from "node:assert/strict";
import { excerptWidth, fitExcerptToWidth } from "./search-excerpt";

const measure = (text: string, weight = 400) => Array.from(text).length * (weight >= 650 ? 6.8 : 6.2);

test("fitExcerptToWidth trims surrounding context before the matched phrase", () => {
  const text = "…the opening cap explanation runs for several words before the second apron threshold and then keeps going with trailing detail…";
  const start = text.indexOf("second apron");
  const end = start + "second apron".length;
  const fitted = fitExcerptToWidth(text, start, end, 150, measure);
  assert.equal(fitted.text.slice(fitted.matchStart, fitted.matchEnd), "second apron");
  assert.ok(fitted.text.startsWith("…"));
  assert.ok(fitted.text.endsWith("…"));
  assert.ok(excerptWidth(fitted, measure) <= 150);
  assert.ok(fitted.matchStart < start, "leading context is trimmed first");
});

test("fitExcerptToWidth keeps the complete match even in a narrow row", () => {
  const text = "…a very long lead-in eventually reaches the second apron near the end of a much longer answer…";
  const start = text.indexOf("second apron");
  const fitted = fitExcerptToWidth(text, start, start + 12, 100, measure);
  assert.equal(fitted.text.slice(fitted.matchStart, fitted.matchEnd), "second apron");
  assert.ok(excerptWidth(fitted, measure) <= 100);
});

test("fitExcerptToWidth leaves a fitting excerpt unchanged", () => {
  const text = "the second apron applies";
  const start = text.indexOf("second apron");
  const fitted = fitExcerptToWidth(text, start, start + 12, 180, measure);
  assert.deepEqual(fitted, { text, matchStart: start, matchEnd: start + 12 });
});

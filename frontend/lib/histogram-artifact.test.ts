import assert from "node:assert/strict";
import test from "node:test";
import { summarizeHistogram } from "../components/dime/ArtifactChart";

test("histogram summary names shape, spread, outliers, and honest missing gaps", () => {
  const summary = summarizeHistogram([
    { start: 10, end: 12.5, count: 2 },
    { start: 12.5, end: 15, count: 8 },
    { start: 15, end: 17.5, count: 14 },
    { start: 17.5, end: 20, count: 9 },
    { start: 20, end: 22.5, count: null },
    { start: 22.5, end: 25, count: 1 },
  ]);
  assert.match(summary, /Distribution is/);
  assert.match(summary, /highest-frequency bin is 15–17\.5/);
  assert.match(summary, /middle half/);
  assert.match(summary, /populated bins span 10 to 25/);
  assert.match(summary, /missing and shown as a gap, not zero/);
});

test("histogram summary does not invent counts for an empty distribution", () => {
  assert.equal(summarizeHistogram([{ start: 0, end: 1, count: null }, { start: 1, end: 2, count: null }]), "No populated bins are available.");
});

test("histogram labels keep precise bin edges while summary quantiles stay readable", () => {
  const summary = summarizeHistogram([
    { start: 15.125, end: 17.625, count: 3 },
    { start: 17.625, end: 20.125, count: 9 },
  ]);
  assert.match(summary, /highest-frequency bin is 17\.625–20\.125/);
  assert.match(summary, /middle half of available observations falls roughly from 17\.63 to 19\.29/);
});

test("histogram summary sorts bins before estimating quantiles", () => {
  const summary = summarizeHistogram([
    { start: 20, end: 30, count: 1 },
    { start: 0, end: 10, count: 8 },
    { start: 10, end: 20, count: 1 },
  ]);
  assert.match(summary, /middle half of available observations falls roughly from 3\.13 to 9\.38/);
  assert.match(summary, /populated bins span 0 to 30/);
});

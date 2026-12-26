import assert from "node:assert/strict";
import { test } from "node:test";
import { collisionAwareTitles, railDate } from "./thread-titles";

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

const REAVES_TITLE = "How much cap space can the Lakers create without moving Austin Reaves?";
const LEBRON_TITLE = "How much cap space can the Lakers create without moving LeBron James?";
const CELTICS_TITLE = "How much cap space can the Celtics create without moving Derrick White?";
const testMeasure = (text: string, weight = 400) => Array.from(text).length * (weight >= 650 ? 6.5 : 6);

test("collision-aware titles shorten only a hidden shared opening at a word boundary", () => {
  const titles = collisionAwareTitles([REAVES_TITLE, LEBRON_TITLE], 120, testMeasure, [650, 400]);
  assert.equal(titles[0], "…without moving Austin Reaves?");
  assert.equal(titles[1], "…without moving LeBron James?");
  assert.ok(titles.every(title => title.startsWith("…without moving")), "the opening is shortened after a complete word");
  assert.notEqual(titles[0], titles[1]);
});

test("collision-aware titles leave visibly distinct openings complete", () => {
  const titles = collisionAwareTitles([REAVES_TITLE, CELTICS_TITLE], 120, testMeasure, [650, 400]);
  assert.equal(titles[0], REAVES_TITLE);
  assert.equal(titles[1], CELTICS_TITLE);
});

test("collision-aware titles leave fully fitting short titles intact in either ordering", () => {
  const short = "Lakers cap space";
  const longer = "Lakers cap space 2026";
  for (const pair of [[short, longer], [longer, short]]) {
    const titles = collisionAwareTitles(pair, 400, testMeasure, [400, 400]);
    assert.deepEqual(titles, pair, "titles that already fit must not be shortened");
    assert.ok(titles.every(title => !title.startsWith("…")), "no ellipsis mangling when nothing truncates");
  }
});

test("collision-aware titles still shorten a shared opening when one label truncates", () => {
  const short = "How much cap space can the Lakers create";
  const longer = "How much cap space can the Lakers create without moving LeBron James?";
  const titles = collisionAwareTitles([short, longer], 120, testMeasure, [400, 400]);
  assert.notEqual(titles[1], longer, "the truncated label is still disambiguated");
});

test("collision-aware titles need measurement and never split identical titles apart", () => {
  assert.deepEqual(collisionAwareTitles([REAVES_TITLE, LEBRON_TITLE], 0, testMeasure), [REAVES_TITLE, LEBRON_TITLE]);
  assert.deepEqual(collisionAwareTitles([REAVES_TITLE, LEBRON_TITLE], 120, null), [REAVES_TITLE, LEBRON_TITLE]);
  assert.deepEqual(collisionAwareTitles([REAVES_TITLE, REAVES_TITLE], 120, testMeasure), [REAVES_TITLE, REAVES_TITLE]);
});

test("a prompt extended with another sentence keeps the question and the new instruction legible", () => {
  const question = "Which player led the league in assists per game last season?";
  const extra = "Show the top five in a table.";
  for (const pair of [[question, question + " " + extra], [question + " " + extra, question]]) {
    const titles = collisionAwareTitles(pair, 120, testMeasure);
    assert.deepEqual(titles, pair.map(title => title === question ? question : extra));
  }
});

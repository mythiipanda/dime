import assert from "node:assert/strict";
import { test } from "node:test";
import { distinguishingTitle, railTitles, railDate, truncateAtWordBoundary } from "./thread-titles";

const CAP_QUESTIONS = [
  "How much cap space can the Lakers create in 2026-27?",
  "How much cap space can the Celtics create in 2026-27?",
  "How much cap space can the Knicks create in 2026-27?",
  "How much cap space can the Suns create in 2026-27?",
];

test("shared opening phrases strip to the discriminating entity tail", () => {
  const titles = railTitles(CAP_QUESTIONS);
  assert.equal(titles[0].text, "…Lakers create in 2026-27?");
  assert.equal(titles[1].text, "…Celtics create in 2026-27?");
  assert.ok(titles.every((title) => title.stripped));
  assert.equal(new Set(titles.map((title) => title.text)).size, CAP_QUESTIONS.length);
});

test("unique labels keep their full text", () => {
  const titles = railTitles(["Who won MVP in 1998?", "Compare Luka and Tatum this season"]);
  assert.equal(titles[0].text, "Who won MVP in 1998?");
  assert.equal(titles[0].stripped, false);
  assert.equal(titles[1].text, "Compare Luka and Tatum this season");
});

test("a lone conversation is never stripped", () => {
  const titles = railTitles([CAP_QUESTIONS[0]]);
  assert.equal(titles[0].text, CAP_QUESTIONS[0]);
  assert.equal(titles[0].stripped, false);
});

test("identical labels are left intact so dates carry the distinction", () => {
  const titles = railTitles(["Lakers cap space?", "Lakers cap space?"]);
  assert.equal(titles[0].text, "Lakers cap space?");
  assert.equal(titles[1].text, "Lakers cap space?");
});

test("mixed lists strip only the rows that collide", () => {
  const titles = railTitles([...CAP_QUESTIONS.slice(0, 2), "Who leads the league in scoring?"]);
  assert.equal(titles[0].stripped, true);
  assert.equal(titles[1].stripped, true);
  assert.equal(titles[2].stripped, false);
});

test("the cut never lands mid-word", () => {
  const a = "How much cap space can the Lakers create in 2026-27?";
  const b = "How much cap space can the Lakershield scenario work?";
  const title = distinguishingTitle(a, [b]);
  assert.match(title.text, /^…?\S+/);
  assert.ok(!title.text.startsWith("…Lakersh"));
  const stripped = title.text.replace(/^…/, "");
  assert.ok(a.includes(stripped), "tail is a verbatim slice of the original");
});

test("word-boundary truncation fits the measured width", () => {
  const measure = (text: string) => text.length * 6;
  const out = truncateAtWordBoundary(measure, "How much cap space can the Lakers create", 90);
  assert.equal(out, "How much cap…");
  assert.ok(measure(out) <= 90);
});

test("word-boundary truncation leaves fitting text untouched", () => {
  const measure = (text: string) => text.length * 6;
  const short = "Lakers cap space";
  assert.equal(truncateAtWordBoundary(measure, short, 500), short);
  assert.equal(truncateAtWordBoundary(measure, short, 0), short);
});

test("a single overlong word falls back to css ellipsis rather than an empty row", () => {
  const measure = (text: string) => text.length * 6;
  const out = truncateAtWordBoundary(measure, "Supercalifragilisticexpialidocious", 30);
  assert.equal(out, "Supercalifragilisticexpialidocious");
});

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

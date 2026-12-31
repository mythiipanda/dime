import test from "node:test";
import assert from "node:assert/strict";
import { answerContentEmpty, cleanseAnswerText, normalizeAnswerText, unescapeTransportOnce } from "./stream/sanitize";

const COMPARE_JSON = JSON.stringify({
  kind: "compare",
  title: "Jayson Tatum vs Jaylen Brown",
  aName: "Tatum",
  bName: "Brown",
  rows: [{ label: "Points per game", a: 27.1, b: 23.4 }],
});

test("transport-escaped newlines are unescaped exactly once", () => {
  const raw = "The Celtics lead the East.\\n\\n### Key numbers\\n\\n| Player | PTS |\\n| --- | --- |\\n| Tatum | 27.1 |";
  const out = unescapeTransportOnce(raw);
  assert.ok(out.includes("\n\n### Key numbers"), "headings restored to line starts");
  assert.ok(!out.includes("\\n"), "no literal escape sequences remain");
  assert.ok(out.includes("| Tatum | 27.1 |"), "table rows intact");
});

test("clean prose without escapes passes through untouched", () => {
  const prose = "The Celtics are $27.1M below the second apron.\n\nThey have minimal flexibility.";
  assert.equal(unescapeTransportOnce(prose), prose);
  assert.equal(normalizeAnswerText(prose), prose);
});

test("a single inline escaped mention with real newlines present is left alone", () => {
  const prose = "Use \\n in the pattern.\n\nSecond paragraph here.";
  assert.equal(unescapeTransportOnce(prose), prose);
});

test("a raw compare artifact envelope is stripped from prose and recovered as an artifact", () => {
  const raw = `Both wings grade out as primary creators.\n\n${COMPARE_JSON}`;
  const out = cleanseAnswerText(raw);
  assert.equal(out.text, "Both wings grade out as primary creators.");
  assert.equal(out.artifacts.length, 1);
  assert.equal(out.artifacts[0].kind, "compare");
  assert.equal(out.artifacts[0].title, "Jayson Tatum vs Jaylen Brown");
  assert.equal(out.noiseSuppressed, true);
});

test("a fenced artifact envelope is removed along with its fence", () => {
  const raw = `Summary first.\n\n\`\`\`json\n${COMPARE_JSON}\n\`\`\``;
  const out = cleanseAnswerText(raw);
  assert.equal(out.text, "Summary first.");
  assert.equal(out.artifacts.length, 1);
  assert.ok(!out.text.includes("```"), "fence stripped");
});

test("escaped transport envelope containing an artifact still yields the artifact", () => {
  const inner = `Prose here.\\n\\n${COMPARE_JSON.replace(/"/g, '\\"')}`;
  const out = cleanseAnswerText(inner);
  assert.ok(!out.text.includes("\\n"), "no escape sequences survive");
  assert.ok(!out.text.includes('"kind"'), "no raw JSON in visible text");
  assert.equal(out.artifacts.length, 1);
});

test("unparseable payload noise is quarantined without reaching the text", () => {
  const raw = 'Analysis complete.\n\n{"kind": "compare", "title": broken json,,,}';
  const out = cleanseAnswerText(raw);
  assert.ok(!out.text.includes('"kind"'), "broken payload hidden");
  assert.ok(!out.text.includes("{"), "no braces leak");
});

test("submission blocks arrays are recovered as prose instead of dumped", () => {
  const dump = '[[{"text": "Recovered paragraph one.", "anchors": []}, {"text": "Recovered paragraph two.", "anchors": []}]]';
  const out = cleanseAnswerText(`Verdict first.\n\n${dump}`);
  assert.ok(out.text.includes("Recovered paragraph one."), "block text salvaged");
  assert.ok(out.text.includes("Recovered paragraph two."), "second block salvaged");
  assert.ok(!out.text.includes('"anchors"'), "no serialization noise");
});

test("markdown structure survives sanitization byte-for-byte when clean", () => {
  const md = "## Heading\n\nBody copy with **bold** and a [link](https://example.com).\n\n- one\n- two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |";
  const out = cleanseAnswerText(md);
  assert.equal(out.text, md);
  assert.equal(out.noiseSuppressed, false);
  assert.equal(out.artifacts.length, 0);
});

test("prose quoting braces without keys is not treated as a payload", () => {
  const prose = "The shape of the deal { salary in, salary out } stays legal.";
  assert.equal(cleanseAnswerText(prose).text, prose);
});

test("a bare JSON payload with quoted keys at line start is quarantined even without envelope keys", () => {
  const raw = 'The Celtics lead the East.\n\n{"rows": [{"player": "Jayson Tatum", "pts": 27.1}, {"player": "Jaylen Brown", "pts": 23.4}]}';
  const out = cleanseAnswerText(raw);
  assert.equal(out.text, "The Celtics lead the East.");
  assert.equal(out.noiseSuppressed, true);
  assert.ok(!out.text.includes('"rows"'), "no raw JSON keys in visible text");
});

test("a bare JSON array dump at line start is quarantined", () => {
  const raw = 'Summary line.\n\n[{"player": "Tatum", "pts": 27.1}, {"player": "Brown", "pts": 23.4}]';
  const out = cleanseAnswerText(raw);
  assert.equal(out.text, "Summary line.");
  assert.ok(!out.text.includes('"player"'), "array payload hidden");
});

test("inline brace mentions inside a sentence are not quarantined", () => {
  const prose = "The shape of the deal { salary in, salary out } stays legal.";
  assert.equal(cleanseAnswerText(prose).text, prose);
});

test("a noisy mixed payload leaks no machine syntax: escapes, envelopes, and bare dumps all stripped", () => {
  const raw = 'Verdict: the deal works.\\n\\n{"kind": "compare", "title": "A vs B", "rows": []}\\n\\n{"unexpected": {"nested": "machine output", "more": [1, 2, 3]}}';
  const out = cleanseAnswerText(raw);
  assert.ok(!/\\n/.test(out.text), "no escaped newlines survive");
  assert.ok(!out.text.includes('"kind"'), "no envelope keys");
  assert.ok(!out.text.includes('"unexpected"'), "no bare payload keys");
  assert.ok(!out.text.includes("{"), "no braces leak");
  assert.ok(out.text.includes("Verdict: the deal works."), "prose survives");
});

test("answerContentEmpty treats whitespace-only structured blocks as empty", () => {
  const carry = { submission: { blocks: [{ text: "  ", anchors: [] }] } } as never;
  assert.equal(answerContentEmpty("", carry, []), true);
  assert.equal(answerContentEmpty("Answer", carry, []), false);
});
test("source references use a readable version in prose and retain the exact identifier in code", () => {
  const table = "src_0123456789abcdef0123456789abcdef_v12";
  const prose = "From the options ledger (" + table + ").";
  const sql = "\n\n```sql\nSELECT * FROM (" + table + ");\n```";
  assert.equal(normalizeAnswerText(prose + sql), "From the options ledger (version 12)." + sql);
});

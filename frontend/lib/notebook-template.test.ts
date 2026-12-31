import test from "node:test";
import assert from "node:assert/strict";
import { makeTemplate, readTemplate, templateCells, writeTemplate } from "./notebook-template";
import { newNotebook, validCell, type Notebook } from "./notebooks";
import type { SourceSummary } from "./integrations";

const previous: SourceSummary = {
  id: "a".repeat(32), project_id: "b".repeat(32), title: "Contracts", revision: 2,
  kind: "csv", selection: "", row_count: 4, columns: ["Salary"], url: "https://private.invalid/contracts",
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
};
const table = "src_" + previous.id;
const project = "e".repeat(32);
const source = { ...previous, id: "d".repeat(32), project_id: project, revision: 4 };
const query = `SELECT 'dime_input_1' AS label, SUM("Salary") FROM "${table.toUpperCase()}_V2" -- dime_input_1`;
const book: Notebook = {
  ...newNotebook("Roster"),
  id: "old-book",
  cells: [
    { id: "old-sql", kind: "sql", source: query,
      dashboard: { title: "Payroll", display: "bar", label_column: "label", value_column: "total", wide: true },
      ran_at: previous.updated_at, error: "earlier error",
      result: { sources: [{ ...previous, table: table + "_v2" }], columns: ["Salary"], rows: [[95001]] } },
    { id: "old-note", kind: "markdown", source: `Watch [Film note · version 2](/sources?source=${previous.id}&sourceRevision=2&project=${previous.project_id})` },
    { id: "old-ask", kind: "ask", source: "Best options?", result: { answer: "Confidential reply" } },
  ],
};

test("a template carries SQL and dashboard choices without the source, results, workspace IDs or chat", () => {
  const text = writeTemplate(makeTemplate(book, false));
  assert.doesNotMatch(text, /old-|95001|Confidential|Film note|Best options|earlier error|ran_at|private\.invalid|[a-f0-9]{32}/);
  const template = readTemplate(text);
  assert.equal(template.cells.length, 1);
  assert.deepEqual(template.inputs, [{ title: "Contracts", revision: 2 }]);
  const [first] = templateCells(template, project, [{ source, revision: 4 }]);
  const [second] = templateCells(template, project, [{ source, revision: 4 }]);
  assert.ok(validCell(first));
  assert.equal(first.source, `SELECT 'dime_input_1' AS label, SUM("Salary") FROM "src_${source.id}_v4" -- dime_input_1`);
  assert.deepEqual(first.dashboard, book.cells[0].dashboard);
  assert.notEqual(first.id, second.id);
  assert.equal(book.cells[0].source, query);
});

test("notes and prompts are opt-in and contain no film links or previous replies", () => {
  const text = writeTemplate(makeTemplate(book, true));
  const template = readTemplate("\uFEFF" + text);
  assert.equal(template.cells[1].source, "Watch Film note · version 2");
  assert.deepEqual(template.cells[2], { kind: "ask", source: "Best options?" });
  assert.doesNotMatch(text, /Confidential|sources\?|[a-f0-9]{32}/);
});

test("a pinned baseline and a floating alias stay distinct and each target version is fixed", () => {
  const template = makeTemplate({ ...book, cells: [
    ...book.cells, { id: "joins", kind: "sql", source: `SELECT * FROM ${table} JOIN ${table}_v2 USING (Player)` },
  ] }, false);
  assert.equal(template.inputs.length, 2);
  const latest = { source, revision: 4 };
  assert.throws(() => templateCells(template, project, [latest, latest]), /different source or version/);
  const cells = templateCells(template, project, [{ source, revision: 2 }, latest]);
  assert.equal(cells[1].source, `SELECT * FROM src_${source.id}_v4 JOIN src_${source.id}_v2 USING (Player)`);
});

test("source selection must come from the destination project at an existing version", () => {
  const template = makeTemplate(book, false);
  for (const choices of [[], [{ source: previous, revision: 2 }], [{ source, revision: 5 }], [{ source, revision: 0 }], [{ source, revision: 2.5 }]]) {
    assert.throws(() => templateCells(template, project, choices), /Choose a saved/);
  }
});

test("warehouse-only queries remain unchanged and do not request a local source", () => {
  const sql = "/* prior season */ SELECT * FROM silver_salaries";
  const template = makeTemplate({ ...book, cells: [{ id: "warehouse", kind: "sql", source: sql }] }, false);
  assert.deepEqual(readTemplate(writeTemplate(template)).inputs, []);
  assert.equal(templateCells(template, project, [])[0].source, sql);
});

test("rejects invalid versions, unexpected fields, stored results, local IDs and bad mappings", () => {
  const template = makeTemplate(book, false);
  const base = { ...template, inputs: [] };
  const query = { kind: "sql", source: "SELECT 1" };
  for (const invalid of [
    { ...base, version: 2 }, { ...template, read_token: "grant" }, { ...base, title: "" }, { ...base, cells: [] },
    { ...template, inputs: [{ title: "Source", path: "/private" }] },
    { ...template, inputs: [{ title: "Source", revision: -1 }] },
    { ...template, cells: [query] }, { ...base, cells: Array(41).fill(query) },
    ...[
      { ...query, source: "SELECT * FROM dime_input_1" }, { ...query, source: "SELECT * FROM " + table },
      { ...query, source: "SELECT * FROM dime_input_0" },
      { ...query, source: "x".repeat(8001) }, { ...query, kind: "html" }, { ...query, result: { rows: [[1]] } },
      { ...query, dashboard: { title: "Value", display: "metric", payload: "extra" } },
      { ...query, dashboard: { title: "Value", display: "code" } },
    ].map(cell => ({ ...base, cells: [cell] })),
  ]) assert.throws(() => readTemplate(JSON.stringify(invalid)));
  assert.throws(() => readTemplate(writeTemplate(template).replace('{"format"', '{"__proto__":{},"format"')));
  assert.throws(() => readTemplate(" ".repeat(250001)), /250 KB/);
  assert.throws(() => readTemplate("not JSON"), /\.dime\.json/);
});

test("the four-source limit applies to each query, not an entire workbook", () => {
  const names = ["a", "b", "c", "d", "e"].map(letter => "src_" + letter.repeat(32));
  const single = makeTemplate({ ...book, cells: [{ id: "all", kind: "sql", source: "SELECT * FROM " + names.join(", ") }] }, false);
  assert.throws(() => writeTemplate(single), /four tables/);
  const cells = names.map((name, index) => ({ kind: "sql" as const, source: "SELECT * FROM " + name, id: String(index) }));
  const separate = makeTemplate({ ...book, cells }, false);
  assert.equal(readTemplate(writeTemplate(separate)).inputs.length, 5);
});

test("does not silently rewrite a local ID inside a literal or a reserved SQL alias", () => {
  const build = (sql: string) => writeTemplate(makeTemplate({
    ...book, cells: [{ id: "query", kind: "sql", source: sql }],
  }, false));
  assert.throws(() => build(`SELECT '${table}' FROM ${table}`), /workspace IDs/);
  assert.throws(() => build(`SELECT 1 AS dime_input_1 FROM ${table}`), /Rename/);
  assert.throws(() => build(`SELECT * FROM ${table} /* comment */`), /quoting/);
});

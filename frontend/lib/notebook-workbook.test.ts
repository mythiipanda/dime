import assert from "node:assert/strict";
import test from "node:test";
import { workbookSheets, writeWorkbook } from "./notebook-workbook";
import type { Notebook } from "./notebooks";

const date = "2026-12-02T16:27:00Z";
const id = "a".repeat(32);
const table = `src_${id}_v2`;
const sample: Notebook = {
  id: "book", revision: 4, title: "Boston review", created_at: date, updated_at: date,
  cells: [
    { id: "note", kind: "markdown", source: "Private unpinned thought" },
    {
      id: "pay", kind: "sql", source: `select * from ${table}`, ran_at: date,
      dashboard: { title: "Minutes / pay [plan]: a long sheet title?", display: "table" },
      result: {
        columns: ["Player", "Jersey", "Salary ($)", "Option", "Notes", "ID"], total_rows: 137, offset: 25,
        rows: [["Nikola Jokić", "001", 1250.75, false, null, 1234567890123456], ["=2+3", "22", -128, true, "x < y & z", 1]],
        sources: [{ id, title: "Rotation.csv", project_id: "hidden", revision: 2, row_count: 137, table, updated_at: date }],
      },
    },
    { id: "late", kind: "ask", source: "Explain the gap", result: { answer: "Two fewer minutes." },
      dashboard: { title: "Rotation", display: "auto" } },
  ],
};

test("a dashboard workbook contains pinned results with exact types, portable queries and page boundaries", async () => {
  const sheets = workbookSheets(sample, true, date);
  assert.equal(sheets.length, 2);
  const index = JSON.stringify(sheets[0].data);
  assert.ok(index.includes("Version 4") && index.includes("Rotation.csv · v2"));
  assert.ok(index.includes("Rows 26–27 of 137") && index.includes("Two fewer minutes."));
  assert.ok(!index.includes("Private unpinned thought") && !index.includes(id));
  const result = sheets[1];
  assert.equal(result.stickyRowsCount, 1);
  assert.deepEqual(result.autoFilter, { from: { row: 1, column: 1 }, to: { row: 3, column: 6 } });
  const values = result.data[1].map(cell => typeof cell === "object" && cell && "value" in cell ? cell.value : cell);
  assert.deepEqual(values, ["Nikola Jokić", "001", 1250.75, false, null, "1234567890123456"]);
  const formats = result.data.slice(1).map(row => {
    const salary = row[2];
    return salary && typeof salary === "object" && "format" in salary ? salary.format : null;
  });
  assert.deepEqual(formats, ["#,##0.00", "#,##0"]);
  const literal = result.data[2][0];
  assert.ok(literal && typeof literal === "object" && "type" in literal && literal.type === String && literal.value === "=2+3");
  const file = await writeWorkbook(sample, true);
  assert.equal(file.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(await file.slice(0, 2).text(), "PK");
});

test("notebook export keeps notes, warnings and clear sheet names for duplicate results", () => {
  const duplicate = { ...sample.cells[1], id: "duplicate", error: "Source changed" };
  const sheets = workbookSheets({ ...sample, cells: [...sample.cells, duplicate] }, false, date);
  const summary = JSON.stringify(sheets[0].data);
  assert.match(summary, /Private unpinned thought/);
  assert.match(summary, /Showing the previous result/);
  assert.equal(new Set(sheets.map(s => s.sheet)).size, 3);
  for (const { sheet } of sheets) {
    assert.ok(sheet.length <= 31);
    assert.doesNotMatch(sheet, /[\/\\?*:\[\]]/);
  }
});

test("an oversized field stops the download with a lossless alternative", () => {
  const cell = { ...sample.cells[1], result: { columns: ["text"], rows: [["X".repeat(32768)]] } };
  assert.throws(() => workbookSheets({ ...sample, cells: [cell] }, true, date), /offline snapshot/);
});

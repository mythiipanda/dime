import assert from "node:assert/strict";
import test from "node:test";
import { projectForItem, projectItems, type Project } from "./analyst-projects";
import { cellCsv, dashboardData, metricText, notebookDocument, shownRows } from "./dashboard";
import { exportDocumentHtml, exportDocumentMarkdown } from "./export-document";
import { answerEvidence, evidenceCells } from "./notebook-evidence";
import { newNotebook, type NotebookCell } from "./notebooks";
import { payrollCells } from "./payroll-notebook";
import { sourceContext, type SourceSnapshot } from "./integrations";

const captured = "2026-12-05T14:12:00.000Z";
const roster: SourceSnapshot = {
  title: "Options", project_id: "a".repeat(32), id: "b".repeat(32), revision: 3,
  kind: "csv", selection: "", url: null, row_count: 1, created_at: captured, updated_at: captured,
  columns: ["Name", 'Salary "USD"'], rows: [{ Name: "Wing", 'Salary "USD"': 14200000 }],
};

test("a payroll plan uses one source revision and escapes user-defined column names", () => {
  const mapping = { player: "Name", salary: 'Salary "USD"' };
  const cells = payrollCells(roster, { ...mapping, threshold: 16400000 });
  assert.equal(cells.length, 4);
  for (const cell of cells) {
    assert.ok(cell.source.includes("src_" + roster.id + "_v3"));
    assert.ok(cell.source.includes('"Salary ""USD"""'));
  }
  assert.ok(cells[1].source.includes("16400000 - SUM"));
  assert.equal(payrollCells(roster, mapping).length, 3);
  assert.throws(() => payrollCells(roster, { ...mapping, threshold: 2.5 }), /whole-dollar/);
  assert.throws(() => payrollCells({ ...roster, rows: [{ Name: "Wing", 'Salary "USD"': null }] }, mapping), /nonnegative/);
});

test("search opens the project that owns each thread or notebook and retains loose items in the first project", () => {
  const first: Project = { id: "a", name: "Scouting", created_at: captured, updated_at: captured, member_thread_ids: ["a1"], member_object_ids: [] };
  const second = { ...first, id: "b", name: "Roster", member_thread_ids: ["b1"], member_object_ids: ["book"] };
  const projects = [first, second];
  assert.equal(projectForItem(projects, first, "object", "book"), second);
  assert.equal(projectForItem(projects, second, "thread", "a1"), first);
  assert.deepEqual(["a1", "b1", "legacy"].filter(projectItems(first, projects, "thread")), ["a1", "legacy"]);
  assert.deepEqual(["a1", "b1", "legacy"].filter(projectItems(second, projects, "thread")), ["b1"]);
});

test("saving a cited answer captures only selected cells, caveats and the original capture time", () => {
  const evidence = answerEvidence("draft", {
    verifiedClaims: 1, verification: "pass", gaps: [], gapsReadable: true,
    sources: [{ label: "Contract list", ref: "s", tool: "query_project_source", args: {}, data: null,
      rows: [{ salary: 1400, private_note: "internal" }, { salary: 500 }], units: { salary: "USD" } }],
    submission: { blocks: [{ text: "Option decision", anchors: [{ ref: "s", row: 0, columns: ["salary"] }] }], omitted: ["Incentives"] },
  });
  const [note] = evidenceCells(evidence, true, new Date(captured));
  assert.equal(note.dashboard?.title, "Option decision");
  assert.match(note.source, /Contract list · row 1 · salary: 1,400 USD/);
  assert.match(note.source, /Not covered\n- Incentives/);
  assert.match(note.source, /2026-12-05 14:12 UTC/);
  assert.doesNotMatch(note.source, /internal|private_note|500|draft/);
  const pages = evidenceCells({ ...evidence, body: "contract ".repeat(2000) }, false, new Date(captured));
  assert.ok(pages.length > 1 && pages.every(page => page.source.length <= 8000 && !page.dashboard));
  assert.equal(pages.reduce((n, page) => n + (page.source.match(/contract/g) ?? []).length, 0), 2000);
});

test("pinning a table answer uses its title rather than a clipped first sentence", () => {
  const answer = "These three options cost a total of $7,818,189 according to the team's contract ledger (src_0123456789abcdef0123456789abcdef_v1).";
  const evidence = answerEvidence(answer, null, "Boston team options");
  const [note] = evidenceCells(evidence, true, new Date(captured));
  assert.equal(note.dashboard?.title, "Boston team options");
  assert.match(note.source, /contract ledger \(version 1\)/);
  assert.doesNotMatch(note.source, /src_/);
});

test("a dashboard never substitutes a different metric after its query changes shape", () => {
  const cell: NotebookCell = { id: "q", kind: "sql", source: "select * from deals",
    dashboard: { display: "bar", value_column: "Salary", title: "Options" },
    result: { columns: ["Player", "Games"], rows: [["A", 6], ["B", 8]], offset: 25, total_rows: 100 } };
  assert.equal(dashboardData(cell).valid, false);
  assert.equal(shownRows(cell), "Rows 26–27 of 100");
  const data = dashboardData({ ...cell, dashboard: { display: "auto", title: "Games" } });
  assert.equal(data.display, "bar");
  assert.deepEqual(data.series, [{ name: "A", value: 6 }, { name: "B", value: 8 }]);
});

test("portable snapshots only include pins and escape spreadsheet formulas, quotes and HTML", () => {
  const book = newNotebook("Offseason");
  const cell: NotebookCell = { id: "totals", kind: "sql", source: "select adjustments", ran_at: captured,
    dashboard: { title: "Cost <script>", display: "table" },
    result: { columns: ["Label", "Delta"], rows: [[' =HYPERLINK("x")', -4], ["a|b", 2]] } };
  book.cells = [cell, { id: "note", kind: "markdown", source: "private scratchpad" }];
  const snapshot = notebookDocument(book, true, captured);
  const html = exportDocumentHtml(snapshot);
  assert.ok(html.includes("Cost &lt;script&gt;") && !html.includes("<script>"));
  assert.ok(html.includes(captured) && !html.includes("private scratchpad"));
  assert.ok(exportDocumentMarkdown(snapshot).includes("a\\|b"));
  assert.equal(cellCsv(cell), '"Label","Delta"\r\n"\' =HYPERLINK(""x"")","-4"\r\n"a|b","2"');
});

test("snapshots show readable calculations and keep exact money, small values and literal IDs", () => {
  const book = newNotebook("Shooting");
  const rate = 0.417 * 100;
  const gap = rate - 0.376 * 100;
  const comparison: NotebookCell = {
    id: "rates", kind: "sql", source: "SELECT * FROM wings",
    dashboard: { title: "Shooting", display: "bar", label_column: "ID", value_column: "3P%" },
    result: {
      columns: ["ID", "3P%", "USD millions", "Salary", "Rate", "Zero", "Missing", "Active"],
      rows: [["004", rate, 194.04567891, 123456789012.34, 0.0000000042, 0, null, false]],
    },
  };
  book.cells = [comparison, {
    id: "gap", kind: "sql", source: "SELECT MAX(rate) - MIN(rate) FROM wings",
    dashboard: { title: "Difference", display: "metric" },
    result: { columns: ["Percentage points"], rows: [[gap]] },
  }];
  const snapshot = notebookDocument(book, true, captured);
  assert.deepEqual(snapshot.blocks[0].table?.rows, [["004", "41.7", "194.04567891", "123456789012.34", "0.0000000042", "0", "—", "false"]]);
  assert.deepEqual(snapshot.blocks[0].bars?.values, [rate]);
  assert.deepEqual(snapshot.blocks[1].table?.rows, [["4.1"]]);
  assert.equal(snapshot.blocks[1].metric, "4.1");
  for (const text of [exportDocumentHtml(snapshot), exportDocumentMarkdown(snapshot)]) {
    assert.ok(!text.includes(String(rate)) && !text.includes(String(gap)));
  }
  assert.ok(cellCsv(comparison).includes(String(rate)));
  assert.equal(metricText("Rate", 0.0000000042), "0.0000000042");
  assert.equal(metricText("USD millions", 194.04567891, "exact"), "$194,045,678.91");
});

test("source attachments give Ask the schema and revision without including any file rows", () => {
  const { entities } = sourceContext(roster);
  assert.deepEqual(entities.columns, roster.columns);
  assert.equal(entities.row_count, roster.row_count);
  assert.equal(entities.table, `src_${roster.id}_v3`);
  assert.ok(!JSON.stringify(entities).includes("Wing"));
  const columns = Array.from({ length: 50 }, (_, i) => `${i}${'"'.repeat(76)}`);
  const wide = sourceContext({ ...roster, columns });
  assert.equal(wide.entities.columns, undefined);
  assert.equal(wide.entities.table, entities.table);
});

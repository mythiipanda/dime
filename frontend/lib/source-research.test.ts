import assert from "node:assert/strict";
import test from "node:test";
import { rankTable, researchCells, researchColumns, type Ranking } from "./source-research";
import type { SourceSnapshot } from "./integrations";

function sheet(rows: SourceSnapshot["rows"]): SourceSnapshot {
  return {
    title: "League leaders", kind: "csv", project_id: "a".repeat(32), id: "b".repeat(32), revision: 3,
    selection: "", url: null, updated_at: "2026-12-10", created_at: "2026-12-08",
    rows, columns: Object.keys(rows[0]), row_count: rows.length,
  };
}

const view: Ranking = { label: "Player", metric: "Points", order: "Highest", search: "", limit: 5, page: 0, filters: [] };

test("identifiers, status, years and missing values do not masquerade as comparison measures", () => {
  const data = sheet([
    { ID: 80, Player: "One", Status: "Starter", Year: 2025, Points: -3 },
    { ID: 2, Player: "Two", Status: "Bench", Year: 2026, Points: 0 },
    { ID: 9, Player: "Three", Status: "Bench", Year: 2025, Points: null },
    { ID: 90, Player: null, Status: "Starter", Year: 2026, Points: 18 },
  ]);
  const columns = researchColumns(data);
  assert.deepEqual(columns.labels, ["Player"]);
  assert.deepEqual(columns.metrics, ["Points"]);
  assert.deepEqual([...columns.groups.keys()], ["Status", "Year"]);
  const { matches, omitted } = rankTable(data, view);
  assert.deepEqual(matches.map(row => [row.name, row.value]), [["Two", 0], ["One", -3]]);
  assert.equal(omitted, 2);
});

test("rankings compare numbers instead of formatted text and reject mixed units", () => {
  const data = sheet([
    { Player: "One", Points: "+17", Rate: "5%", Cost: "$8,000", Other: "24,000", Mixed: "31%", Code: "123" },
    { Player: "Two", Points: "−1", Rate: "45.5%", Cost: "$42,000.50", Other: "200", Mixed: 31, Code: "345" },
  ]);
  assert.deepEqual(researchColumns(data).metrics, ["Points", "Rate", "Cost", "Other"]);
  assert.deepEqual(rankTable(data, { ...view, metric: "Rate" }).rows.map(row => row.value), [45.5, 5]);
  assert.deepEqual(rankTable(data, { ...view, metric: "Cost" }).rows.map(row => row.value), [42000.5, 8000]);
  assert.deepEqual(rankTable(data, { ...view, order: "Lowest" }).rows.map(row => row.value), [-1, 17]);
  const cost = researchCells(data, { ...view, metric: "Cost" }, []);
  assert.equal(cost[0].dashboard?.value_column, "Cost ($)");
  assert.match(cost[0].source, /CAST\(.+ AS DOUBLE\)/);
  assert.match(cost[1].source, /SELECT \*/);
});

test("multiple filters resolve traded players and the saved chart uses exactly that slice", () => {
  const data = sheet([
    { Player: "O'Neal", Team: "BOS", Season: 2025, Points: 22 },
    { Player: "O'Neal", Team: "NYK", Season: 2025, Points: 12 },
    { Player: "O'Neal", Team: "BOS", Season: 2026, Points: 17 },
    { Player: "Durant", Team: "BOS", Season: 2026, Points: 20 },
  ]);
  assert.throws(() => researchCells(data, view, ["O'Neal"]), /distinct/);
  const filters = [{ column: "Team", value: "BOS" }, { column: "Season", value: 2026 }];
  const current = { ...view, filters, search: "dura" };
  const selected = ["O'Neal", "Durant"];
  assert.deepEqual(rankTable(data, current).matches.map(item => item.rank), [1]);
  for (const cell of researchCells(data, current, selected)) {
    assert.ok(cell.source.includes(`src_${data.id}_v3`));
    assert.match(cell.source, /"Team" = 'BOS'\s+AND "Season" = 2026/);
    assert.match(cell.source, /"Player" IN \('Durant', 'O''Neal'\)/);
    assert.doesNotMatch(cell.source, /dura'/);
  }
  assert.throws(() => researchCells(data, { ...view, filters: [{ column: "Season", value: 2016 }] }, []), /filter/);
});

test("a page of ranked players and accent-insensitive search save the same range that is visible", () => {
  const data = sheet(Array.from({ length: 14 }, (_, i) => ({ Player: "Jokić " + (i + 1), Points: i })));
  const page = { ...view, page: 1, search: "jokic" };
  const { visible } = rankTable(data, page);
  assert.deepEqual(visible.map(row => row.rank), [6, 7, 8, 9, 10]);
  const cells = researchCells(data, page, []);
  for (const cell of cells) {
    assert.match(cell.source, /STRIP_ACCENTS/);
    assert.match(cell.source, /LIMIT 5 OFFSET 5/);
  }
  assert.throws(() => researchCells(data, { ...page, page: 4 }, []), /matching rows/);
  assert.throws(() => researchCells(data, page, data.rows.slice(0, 5).map(row => String(row.Player))), /four distinct/);
});

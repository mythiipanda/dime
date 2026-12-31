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

test("common missing markers omit just that observation, preserve zero, and stay out of the saved ranking", () => {
  const data = sheet([
    { Player: "Élan", Points: "1,024", Rate: "42.25%", Net: "+4", Invalid: "1,23" },
    { Player: "Lu", Points: "—", Rate: "N/A", Net: "DNP", Invalid: 10 },
    { Player: "郭 琪", Points: 0, Rate: "0%", Net: "−5", Invalid: 0 },
    { Player: "Rey", Points: null, Rate: null, Net: null, Invalid: 8 },
    { Player: "Grand total", Points: 1024, Rate: "42.25%", Net: -1, Invalid: 18 },
  ]);
  assert.deepEqual(researchColumns(data).metrics, ["Points", "Rate", "Net"]);
  const result = rankTable(data, view);
  assert.deepEqual(result.rows.map(row => [row.name, row.value]), [["Élan", 1024], ["郭 琪", 0]]);
  assert.equal(result.omitted, 2);
  assert.equal(result.totals, 1);
  for (const cell of researchCells(data, view, [])) {
    assert.match(cell.source, /TRY_CAST\(.+ AS DOUBLE\) IS NOT NULL/);
    assert.match(cell.source, /"Player" NOT IN \('Grand total'\)/);
  }
});

test("dates and team abbreviations filter repeated names, and a mixed season column uses text matches", () => {
  const data = sheet([
    { Player: "Élan  Dù", Tm: "EC", "Match date": "2026-05-01", Season: 2026, Points: 24 },
    { Player: "E\u0301lan Dù", Tm: "WK", "Match date": "2026-05-05", Season: "2025-26", Points: 21 },
    { Player: "Lu", Tm: "EC", "Match date": "2026-05-01", Season: "2026", Points: 0 },
  ]);
  const fields = researchColumns(data);
  assert.deepEqual(fields.labels, ["Player"]);
  assert.deepEqual([...fields.groups.keys()], ["Tm", "Match date", "Season"]);
  assert.deepEqual(rankTable(data, view).rows.map(row => row.unique), [false, false, true]);
  const filtered = { ...view, filters: [{ column: "Season", value: "2026" }] };
  assert.deepEqual(rankTable(data, filtered).rows.map(row => row.value), [24, 0]);
  assert.match(researchCells(data, filtered, [])[0].source, /"Season" = '2026'/);
});

test("numeric Excel percentages stay raw until the analyst chooses the scale, including the saved difference", () => {
  const data = sheet([{ Player: "A", "FG%": 0.4225 }, { Player: "B", "FG%": 0.5775 }]);
  const raw = { ...view, metric: "FG%" };
  assert.deepEqual(rankTable(data, raw).rows.map(row => row.value), [0.5775, 0.4225]);
  assert.equal(researchCells(data, raw, [])[0].dashboard?.value_column, "FG% (raw)");
  const fraction = { ...raw, percentage: "fraction" as const };
  assert.deepEqual(rankTable(data, fraction).rows.map(row => row.value), [57.75, 42.25]);
  const [chart, gap, table] = researchCells(data, fraction, ["A", "B"]);
  assert.equal(chart.dashboard?.value_column, "FG%");
  assert.match(chart.source, /\* 100/);
  assert.match(gap.source, /\* 100.+AS "Percentage points"/);
  assert.match(table.source, /SELECT \* REPLACE \(\("FG%" \* 100\) AS "FG%"\)/);
  const points = { ...raw, percentage: "points" as const };
  assert.equal(researchCells(data, points, [])[0].dashboard?.value_column, "FG%");
  assert.doesNotMatch(researchCells(data, points, [])[0].source, /\* 100/);
  const marked = sheet([{ Player: "A", "FG%": "42%" }, { Player: "B", "FG%": "57%" }]);
  assert.throws(() => researchCells(marked, fraction, []), /percentage/i);
});

test("a USD header resolves mixed numeric and dollar cells without rescaling millions or unmarked columns", () => {
  const data = sheet([
    { Player: "A", "Budget USD": 12000.5, "USD millions": 1.25, Other: 12000.5, Rate: ".42" },
    { Player: "B", "Budget USD": "$4,000.25", "USD millions": 2, Other: "$4,000.25", Rate: "-.02" },
    { Player: "C", "Budget USD": "$-100.05", "USD millions": 3, Other: "-$100.05", Rate: "+.3" },
  ]);
  const { formats } = researchColumns(data);
  assert.equal(formats.get("Budget USD")?.unit, "$");
  assert.equal(formats.get("Budget USD")?.heading, "Budget USD");
  assert.equal(formats.get("USD millions")?.unit, "");
  assert.equal(formats.has("Other"), false);
  assert.deepEqual(rankTable(data, { ...view, metric: "Budget USD" }).rows.map(row => row.value), [12000.5, 4000.25, -100.05]);
  assert.deepEqual(rankTable(data, { ...view, metric: "Rate" }).rows.map(row => row.value), [.42, .3, -.02]);
});

import assert from "node:assert/strict";
import test from "node:test";
import { contractMapping, contracts, contractGroups, money } from "./contracts";
import { payrollCells } from "./payroll-notebook";
import type { SourceSnapshot } from "./integrations";

function sheet(rows: SourceSnapshot["rows"]): SourceSnapshot {
  return {
    title: "December", kind: "csv", project_id: "a".repeat(32), id: "b".repeat(32), revision: 4,
    selection: "", url: null, updated_at: "2026-12-10", created_at: "2026-12-08",
    rows, columns: Object.keys(rows[0]), row_count: rows.length,
  };
}

test("salary units and player identity stay explicit from the roster to a dashboard", () => {
  const data = sheet([
    { Player_ID: 223, Player: "Bennett", "Salary ($M)": 15.3 },
    { Player_ID: 400, Player: "Adams", "Salary ($M)": 13.5 },
  ]);
  const fields = contractMapping(data);
  assert.equal(fields.player, "Player");
  assert.equal(fields.units, "millions");
  assert.equal(contracts(data, fields).cents, 2_880_000_000);
  const cells = payrollCells(data, fields);
  assert.match(cells[0].source, /DECIMAL\(24, 8\)\) \* 1000000/);
  assert.equal(cells[1].dashboard?.label_column, "Player");
  assert.equal(cells[1].dashboard?.value_column, "Salary ($M)");
  assert.throws(() => contracts(data, { ...fields, player: "Player_ID" }), /IDs/);
});

test("the analyst picks a unit for an ambiguous salary, including a column of zeros", () => {
  const data = sheet([{ playerName: "Ellis", Salary: 0 }, { playerName: "Wing", Salary: 7.2 }]);
  const fields = contractMapping(data);
  assert.equal(fields.units, "");
  assert.throws(() => contracts(data, fields), /salary unit/);
  assert.equal(contracts(data, { ...fields, units: "thousands" }).cents, 720_000);
  assert.equal(contracts(data, { ...fields, units: "dollars" }).cents, 720);
  assert.equal(money(7.2), "$7.20");
  const multiple = sheet([{ Name: "Lee", "Base salary": 2_000, "Cap hit": 3_000 }]);
  assert.equal(contractMapping(multiple).salary, "");
});

test("a roster must resolve to one team and one season and include each player only once", () => {
  const data = sheet([
    { Player: "Ward", Team: "ATL", Year: 2025, Salary: 900_000 },
    { Player: "Ward", Team: "ATL", Year: 2026, Salary: 1_100_000 },
    { Player: "Banks", Team: "BOS", Year: 2026, Salary: 2_000_000 },
  ]);
  const fields = contractMapping(data);
  assert.deepEqual(contractGroups(data).map(g => g.options), [["ATL", "BOS"], [2025, 2026]]);
  assert.throws(() => contracts(data, fields), /one team/);
  assert.throws(() => contracts(data, { ...fields, filters: { Team: "ATL" } }), /one year/);
  const selected = { ...fields, filters: { Team: "ATL", Year: "2026" } };
  assert.equal(contracts(data, selected).cents, 110_000_000);
  assert.ok(payrollCells(data, selected).every(cell => cell.source.includes(`"Team" = 'ATL' AND "Year" = 2026`)));
  assert.throws(() => contracts(data, { ...fields, filters: { Team: "BOS", Year: "2025" } }), /No contracts/);
  data.rows.push({ ...data.rows[1], Player: " ward " });
  assert.throws(() => contracts(data, selected), /more than once/);
});

test("the saved plan includes only the checked player names from the referenced revision", () => {
  const data = sheet([
    { Player: "O'Neil", Salary: "$1,500,032.27", Status: "Team option" },
    { Player: "King", Salary: "$2,000,000", Status: "Signed" },
  ]);
  const fields = { ...contractMapping(data), units: "dollars" as const };
  const result = contracts(data, fields);
  assert.equal(result.cents, 350_003_227);
  assert.deepEqual(result.items.map(item => item.option), [true, false]);
  const cells = payrollCells(data, { ...fields, included: ["O'Neil"], threshold: 4_000_000 });
  const sql = cells.filter(cell => cell.kind === "sql");
  assert.equal(sql.length, 4);
  assert.ok(sql.every(cell => cell.source.includes(`src_${data.id}_v4 WHERE "Player" IN ('O''Neil')`)));
  assert.ok(sql.every(cell => !cell.source.includes("King")));
  assert.throws(() => payrollCells(data, { ...fields, included: ["Not a player"] }), /Choose players/);
  assert.throws(() => payrollCells(data, { ...fields, included: [] }), /Choose players/);
});

test("invalid, missing or fractional-cent values cannot silently change a cost", () => {
  for (const value of [-1, null, "", NaN, true, "3,45", "2M", ".05%", 1.001, "0.0001", Number.MAX_SAFE_INTEGER]) {
    const data = sheet([{ Player: "Wing", Salary: value }]);
    assert.throws(() => contracts(data, { ...contractMapping(data), units: "dollars" }), /salary for Wing/);
  }
  for (const name of ["", null, "10203", 4102]) {
    const data = sheet([{ Player: name, Salary: 25_000 }]);
    assert.throws(() => contracts(data, contractMapping(data)), /player name/);
  }
});

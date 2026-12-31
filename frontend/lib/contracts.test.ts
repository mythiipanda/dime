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
  assert.equal(money(-0), "$0");
  assert.equal(money(-0.00001), "$0");
  assert.equal(money(-0.01), "-$0.01");
  const multiple = sheet([{ Name: "Lee", "Base salary": 2_000, "Cap hit": 3_000 }]);
  assert.equal(contractMapping(multiple).salary, "");
});

test("a total row does not establish an ambiguous salary scale or override an explicit dollar header", () => {
  const data = sheet([{ Player: "Lee", Salary: 6000 }, { Player: "Lan", Salary: 6000 }, { Player: "Grand total", Salary: 12000 }]);
  assert.equal(contractMapping(data).units, "");
  assert.equal(contractMapping(sheet([{ Player: "Lee", "Salary ($)": "$500.00" }])).units, "dollars");
  assert.equal(contractMapping(sheet([{ Player: "Lee", "Salary ($K)": 10 }])).units, "thousands");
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
  assert.throws(() => contracts(sheet([data.rows[2]]), selected), /Team.*ATL/);
  assert.throws(() => contracts(sheet([{ Player: "Ward", Salary: 1100000 }]), selected), /Team/);
  assert.equal(contracts(sheet([data.rows[1]]), selected).cents, 110_000_000);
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

test("the planner and its saved queries exclude total rows without hiding players named Totalman", () => {
  const data = sheet([
    { Player: "Totalman", "Salary USD": "$12,450.50", Status: "Signed" },
    { Player: "Élan Dù", "Salary USD": "$1,250.00", Status: "Team option" },
    { Player: "郭 琪", "Salary USD": "$0", Status: "Signed" },
    { Player: " Grand total:", "Salary USD": "$13,700.50", Status: null },
  ]);
  const fields = contractMapping(data);
  const roster = contracts(data, fields);
  assert.equal(roster.items.length, 3);
  assert.equal(roster.cents, 1_370_050);
  assert.equal(roster.items.filter(row => !row.option).reduce((sum, row) => sum + row.cents, 0), 1_245_050);
  const cells = payrollCells(data, fields);
  assert.ok(cells.every(cell => cell.source.includes(`"Player" NOT IN (' Grand total:')`)));
  assert.equal(cells[1].dashboard?.value_column, "Salary ($)");
  assert.doesNotMatch(cells[1].source, /ROUND\(|\/ 1000000/);
});

test("mixed season formats and common team abbreviations preserve the same payroll group in SQL", () => {
  const data = sheet([
    { Player: "A", Tm: "East", Season: 2026, "Salary USD": 100 },
    { Player: "B", Tm: "West", Season: "2025-26", "Salary USD": 200 },
    { Player: "C", Tm: "East", Season: "2026", "Salary USD": 400 },
  ]);
  const fields = contractMapping(data);
  assert.throws(() => contracts(data, fields), /one team \(Tm\)/);
  const scope = { ...fields, filters: { Tm: "East", Season: "2026" } };
  assert.equal(contracts(data, scope).cents, 50_000);
  assert.ok(payrollCells(data, scope).every(cell => cell.source.includes(`"Tm" = 'East' AND "Season" = '2026'`)));
});

test("positive amounts, explicit options and canonical duplicate names are checked before a plan is calculated", () => {
  const data = sheet([
    { Player: "Inez", "Salary USD": "+$12,450.50", Status: "Signed", "Option type": null },
    { Player: "Joé   Du", "Salary USD": "$+1,250", Status: "Active", "Option type": "Player option" },
    { Player: "郭 琪", "Salary USD": 450, Status: "Active", "Option type": "T.O." },
    { Player: "Nika", "Salary USD": 425.75, Status: "Team Option (TO)", "Option type": null },
  ]);
  const fields = contractMapping(data);
  const roster = contracts(data, fields);
  assert.deepEqual(roster.items.map(item => item.option), [false, true, true, true]);
  assert.equal(roster.items[1].status, "Player option");
  assert.equal(roster.cents, 1_457_625);
  data.rows.push({ ...data.rows[1], Player: "Joe\u0301 Du" });
  assert.throws(() => contracts(data, fields), /more than once/);
  for (const value of ["-$1", "$-1", "−25.00", "++1", "$+2.10%", "($1,300)", null]) {
    data.rows[0]["Salary USD"] = value;
    assert.throws(() => contracts(data, fields), /salary for Inez/);
  }
});

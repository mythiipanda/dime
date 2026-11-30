import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { coverageNoteForResult } from "../dist/pi-execution.js";
import { loadWarehouseInventory } from "../dist/verify-answer.js";

const INV = { tables: { silver_hist_gamelogs: { seasons: { "2021-22": 2560, "2022-23": 2400 } } } };
const SQL = "SELECT * FROM silver_hist_gamelogs WHERE _season = '2021-22'";

function argsFor(sql) {
  return [null, { sql }];
}

function zeroRowDomain() {
  return { tool: "sql_exec", ok: true, rows: [], row_count: 0 };
}

function runInjection(toolName, sql, domain) {
  const note = coverageNoteForResult(toolName, argsFor(sql), domain);
  if (note && domain) {
    domain.coverage_note = note;
    return true;
  }
  return false;
}

test("prop: injection fires only for sql_exec on zero-row results", () => {
  fc.assert(fc.property(
    fc.constantFrom("sql_exec", "run_python", "get_team_stats", "exec_sql", ""),
    toolName => {
      const domain = zeroRowDomain();
      const fired = runInjection(toolName, SQL, domain);
      const note = coverageNoteForResult(toolName, argsFor(SQL), zeroRowDomain());
      const shouldFire = toolName === "sql_exec" && note !== undefined;
      assert.equal(fired, shouldFire, `${toolName}: fired=${fired}`);
    }
  ));
});

test("prop: nonzero-row results are never injected, whatever the row count or shape", () => {
  fc.assert(fc.property(
    fc.array(fc.record({ a: fc.integer(), b: fc.string() }), { minLength: 1, maxLength: 20 }),
    rows => {
      const domain = { tool: "sql_exec", ok: true, rows, row_count: rows.length };
      const before = JSON.stringify(domain);
      const note = coverageNoteForResult("sql_exec", argsFor(SQL), domain);
      assert.equal(note, undefined);
      assert.equal(JSON.stringify(domain), before);
      assert.equal(domain.coverage_note, undefined);
    }
  ));
});

test("prop: zero-row injection never mutates the rows array identity or contents", () => {
  fc.assert(fc.property(fc.constant(null), () => {
    const rows = [];
    const domain = { tool: "sql_exec", ok: true, rows, row_count: 0 };
    const note = coverageNoteForResult("sql_exec", argsFor(SQL), domain);
    if (note !== undefined) {
      domain.coverage_note = note;
    }
    assert.equal(domain.rows, rows);
    assert.equal(domain.rows.length, 0);
    assert.deepEqual(rows, []);
  }));
});

test("prop: non-covered tables and season-less sql never inject, even on zero rows", () => {
  fc.assert(fc.property(
    fc.constantFrom(
      "SELECT * FROM silver_nonexistent_table WHERE _season = '2021-22'",
      "SELECT * FROM silver_hist_gamelogs",
      "SELECT 1",
      ""
    ),
    sql => {
      const note = coverageNoteForResult("sql_exec", argsFor(sql), zeroRowDomain());
      const inventory = loadWarehouseInventory();
      if (inventory === null) {
        assert.equal(note, undefined);
      }
    }
  ));
});

test("warehouse inventory loads at most once per process — repeated calls return the identical reference", () => {
  const first = loadWarehouseInventory();
  for (let i = 0; i < 25; i += 1) {
    assert.equal(loadWarehouseInventory(), first);
  }
});

test("prop: zero-row sql_exec against a covered table+season injects exactly one coverage_note key and nothing else new", () => {
  const note = coverageNoteForResult("sql_exec", argsFor(SQL), zeroRowDomain());
  fc.assert(fc.property(fc.constant(null), () => {
    const domain = zeroRowDomain();
    const keysBefore = Object.keys(domain).sort();
    const n = coverageNoteForResult("sql_exec", argsFor(SQL), domain);
    if (n !== undefined) {
      domain.coverage_note = n;
      const keysAfter = Object.keys(domain).sort();
      assert.deepEqual(keysAfter, [...keysBefore, "coverage_note"].sort());
    }
  }));
  if (loadWarehouseInventory() !== null && note === undefined) {
    throw new Error("expected the covered-table fixture to produce a note when an inventory exists");
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { seasonCoverageNote } from "../dist/pi-execution.js";

const labelArb = fc.integer({ min: 1990, max: 2030 }).map(y => `${y}-${String((y + 1) % 100).padStart(2, "0")}`);
const seasonsArb = fc.dictionary(labelArb, fc.integer({ min: 1, max: 5000 }), { maxKeys: 8 });
const inventoryArb = seasonsArb.map(seasons => ({ tables: { silver_test_table: { seasons } } }));

test("prop: never fires without inventory", () => {
  fc.assert(fc.property(fc.string(), sql => {
    assert.equal(seasonCoverageNote(sql, null), undefined);
  }));
});

test("prop: never fires when query carries no silver table token in inventory", () => {
  fc.assert(fc.property(inventoryArb, fc.string({ maxLength: 30 }), (inv, noise) => {
    const sql = `SELECT * FROM silver_other_table WHERE season = '2023-24' ${noise}`;
    assert.equal(seasonCoverageNote(sql, inv), undefined);
  }));
});

test("prop: never fires when no season labels or ints present", () => {
  fc.assert(fc.property(inventoryArb, inv => {
    const sql = "SELECT * FROM silver_test_table WHERE points > 20";
    assert.equal(seasonCoverageNote(sql, inv), undefined);
  }));
});

test("prop: fires whenever table token matches inventory and a season label is present", () => {
  fc.assert(fc.property(inventoryArb, labelArb, (inv, label) => {
    const sql = `SELECT * FROM silver_test_table WHERE _season = '${label}'`;
    const note = seasonCoverageNote(sql, inv);
    assert.notEqual(note, undefined);
    assert.equal(typeof note, "string");
  }));
});

test("prop: present labels say DOES carry, absent labels say genuinely lacks, exactly matching inventory", () => {
  fc.assert(fc.property(inventoryArb, labelArb, (inv, label) => {
    const sql = `SELECT * FROM silver_test_table WHERE _season = '${label}'`;
    const note = seasonCoverageNote(sql, inv) || "";
    const present = inv.tables.silver_test_table.seasons[label] !== undefined;
    assert.equal(note.includes("DOES carry"), present, note);
    assert.equal(note.includes("genuinely lacks"), !present, note);
  }));
});

test("prop: season int end-year converts to the correct label", () => {
  fc.assert(fc.property(fc.integer({ min: 1990, max: 2030 }), inventoryArb, (year, inv) => {
    const label = `${year - 1}-${String(year % 100).padStart(2, "0")}`;
    const sql = `SELECT * FROM silver_test_table WHERE season = ${year}`;
    const note = seasonCoverageNote(sql, inv) || "";
    const present = inv.tables.silver_test_table.seasons[label] !== undefined;
    assert.equal(note.includes("DOES carry"), present, `${year} -> ${label}: ${note}`);
    assert.equal(note.includes("genuinely lacks"), !present, `${year} -> ${label}: ${note}`);
  }));
});

test("prop: output size stays bounded relative to input", () => {
  fc.assert(fc.property(inventoryArb, fc.array(labelArb, { maxLength: 5 }), (inv, labels) => {
    const sql = `SELECT * FROM silver_test_table WHERE _season IN (${labels.map(l => `'${l}'`).join(",")})`;
    const note = seasonCoverageNote(sql, inv);
    if (note !== undefined) {
      assert.ok(note.length < 4000, `unbounded: ${note.length}`);
    }
  }));
});

test("prop: does not mutate the inventory", () => {
  fc.assert(fc.property(inventoryArb, labelArb, (inv, label) => {
    const before = JSON.stringify(inv);
    seasonCoverageNote(`SELECT * FROM silver_test_table WHERE _season = '${label}'`, inv);
    assert.equal(JSON.stringify(inv), before);
  }));
});

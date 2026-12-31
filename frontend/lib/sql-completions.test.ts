import assert from "node:assert/strict";
import test from "node:test";
import type { SourceSummary } from "./integrations";
import { sourceTables, sqlCompletions, type SqlTable } from "./sql-completions";

const source: SourceSummary = {
  id: "a".repeat(32), title: "Boston contracts", project_id: "home", revision: 3,
  kind: "csv", selection: "", url: null, created_at: "2026-01-01", updated_at: "2026-01-02", row_count: 5,
  columns: ["Player", "Cap hit", 'Coach "grade"', "order", "3PT%"],
};
const latest = `src_${source.id}`;
const pinned = `${latest}_v3`;
const schema: SqlTable[] = [
  ...sourceTables([source]),
  { name: "gold_player_game", row_count: 42, columns: [{ name: "pts", type: "DOUBLE" }, { name: "player" }] },
];

function complete(sql: string, tables = schema) {
  const caret = sql.indexOf("|");
  const text = sql.replace("|", "");
  return sqlCompletions(text, caret, tables).map(item => ({
    ...item, applied: text.slice(0, item.start) + item.value + text.slice(item.end),
  }));
}

test("FROM and JOIN discover friendly titles and insert only a safe table identifier", () => {
  for (const prefix of ["SELECT * FROM ", "select * from gold_player_game g JOIN "]) {
    const rows = complete(prefix + "Boston con| AS team");
    assert.deepEqual(rows.map(row => [row.label, row.detail, row.applied]), [
      [source.title, "Latest", prefix + latest + " AS team"],
      [source.title, "Pinned v3", prefix + pinned + " AS team"],
    ]);
  }
  assert.deepEqual(complete("FROM src_|").map(row => row.value), [latest, pinned]);
  assert.deepEqual(complete(`FROM ${latest}|`), []);
  assert.deepEqual(complete(`FROM ${latest}_v|`).map(row => row.value), [pinned]);
  assert.deepEqual(complete("FROM |", sourceTables([source])).map(row => row.value), [latest, pinned]);
  assert.deepEqual(sourceTables([{ ...source, id: "x; DROP TABLE x" }]), []);
});

test("source suggestions stay out of comments and quoted string literals", () => {
  for (const sql of ["SELECT 'Boston con|", "SELECT 'Coach''s player|", "SELECT 1 -- FROM Bos|", "SELECT 1 /* Boston|"]) {
    assert.deepEqual(complete(sql), []);
  }
  assert.equal(complete("SELECT 'player' FROM Bos|")[0].value, latest);
});

test("imported columns quote punctuation, keywords and embedded quotes, including at a caret mid-query", () => {
  const from = ` FROM ${pinned} AS c`;
  assert.equal(complete("SELECT c.ca|" + from)[0].applied, 'SELECT c."Cap hit"' + from);
  assert.equal(complete('SELECT "Cap h|"'+ from)[0].applied, 'SELECT "Cap hit"' + from);
  assert.equal(complete('SELECT "Coach ""g|' + from)[0].value, '"Coach ""grade"""');
  assert.equal(complete(`SELECT ${latest}.or|`)[0].value, '"order"');
  assert.equal(complete(`SELECT ${pinned}.3p|`)[0].value, '"3PT%"');
  assert.deepEqual(complete(`SELECT ${latest}_v2.|`), []);
});

test("the active project comes first and warehouse suggestions work independently", () => {
  const other = { ...source, id: "b".repeat(32), project_id: "away", title: "Dallas" };
  assert.equal(sourceTables([other, source], "home")[0].name, latest);
  assert.equal(complete("SELECT * FROM gol|")[0].value, "gold_player_game");
  assert.deepEqual(complete("SELECT gold_player_game.pt|").map(item => [item.value, item.detail]), [["pts", "DOUBLE"]]);
  assert.equal(complete("SELECT pla| FROM gold_player_game")[0].value, "player");
  assert.deepEqual(complete("SELECT * FROM |", []), []);
});

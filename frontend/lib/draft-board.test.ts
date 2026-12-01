import test from "node:test";
import assert from "node:assert/strict";
import { formatDraftValue, rankedBoardEntries, sortDraftRows, type DraftBoardRow } from "./draft-board";

const rows: DraftBoardRow[] = [
  { pick: 1, board_order: 1, name: "Alpha", position: "G", school: "Duke", gp: 10, pts: 12, reb: 4, ast: 3, ts_pct: 0.6, usg: 25, stats_available: true },
  { pick: 2, board_order: 2, name: "Beta", position: "F", school: "Kansas", gp: 10, pts: 20, reb: 8, ast: 2, ts_pct: 0.55, usg: 31, stats_available: true },
  { pick: 3, board_order: 3, name: "Missing", position: "C", school: "Overseas", gp: null, pts: null, reb: null, ast: null, ts_pct: null, usg: null, stats_available: false },
];

test("sortDraftRows sorts numeric metrics descending and keeps missing values last", () => {
  const sorted = sortDraftRows(rows, { key: "pts", direction: "desc" });
  assert.deepEqual(sorted.map(row => row.name), ["Beta", "Alpha", "Missing"]);
});

test("sortDraftRows sorts board order ascending", () => {
  const sorted = sortDraftRows([...rows].reverse(), { key: "board_order", direction: "asc" });
  assert.deepEqual(sorted.map(row => row.board_order), [1, 2, 3]);
});

test("formatDraftValue preserves missing values as dashes instead of zeroes", () => {
  assert.equal(formatDraftValue(rows[2], "pts"), "-");
  assert.equal(formatDraftValue(rows[0], "ts_pct"), "60.0%");
  assert.equal(formatDraftValue(rows[0], "usg"), "25.0%");
});

test("rankedBoardEntries carries coverage into shareable notes", () => {
  const entries = rankedBoardEntries(rows);
  assert.equal(entries[2].note?.includes("college stats missing"), true);
});

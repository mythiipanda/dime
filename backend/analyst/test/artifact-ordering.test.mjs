import test from "node:test";
import assert from "node:assert/strict";
import { validateAnswerSubmission } from "../dist/submit-tool.js";

const columns = [
    { key: "rank", label: "Rank", numeric: true },
    { key: "player", label: "Player" },
    { key: "team", label: "Team" },
    { key: "pts", label: "PTS", numeric: true },
    { key: "gp", label: "GP", numeric: true },
    { key: "ppg", label: "PPG", numeric: true }
];

const totalOrderedRows = [
    { rank: 1, player: "Luka Dončić", team: "LAL", pts: 681, gp: 19, ppg: 35.8 },
    { rank: 2, player: "Shai Gilgeous-Alexander", team: "OKC", pts: 639, gp: 20, ppg: 31.95 },
    { rank: 3, player: "Victor Wembanyama", team: "SAS", pts: 617, gp: 20, ppg: 30.85 },
    { rank: 4, player: "Jalen Brunson", team: "NYK", pts: 544, gp: 21, ppg: 25.9 },
    { rank: 5, player: "Giannis Antetokounmpo", team: "MIA", pts: 540, gp: 19, ppg: 28.4 }
];

function validateWithTable(text, rows, extraColumns = columns, title = "NBA scoring leaders") {
    return validateAnswerSubmission({
        blocks: [{ text }],
        artifacts: [{ kind: "table", title, columns: extraColumns, rows }]
    }, () => undefined);
}

test("scoring leader table rows are reordered by headline PPG instead of copied total points order", () => {
    const out = validateWithTable(
        "Top NBA scorers this season, ordered by points per game; total points are shown for context.",
        structuredClone(totalOrderedRows)
    );
    const rows = out.artifacts[0].rows;
    assert.deepEqual(rows.map(row => row.player), [
        "Luka Dončić",
        "Shai Gilgeous-Alexander",
        "Victor Wembanyama",
        "Giannis Antetokounmpo",
        "Jalen Brunson"
    ]);
    assert.deepEqual(rows.map(row => row.rank), [1, 2, 3, 4, 5]);
    for (let index = 1; index < rows.length; index += 1)
        assert.ok(rows[index].ppg <= rows[index - 1].ppg);
});

test("array-shaped table rows are reordered and positional ranks rewritten in place", () => {
    const arrayRows = [
        [1, "Jalen Brunson", "NYK", 544, 21, 25.9],
        [2, "Giannis Antetokounmpo", "MIA", 540, 19, 28.4]
    ];
    const out = validateWithTable(
        "Giannis Antetokounmpo holds the higher scoring average in the NBA scoring race.",
        arrayRows
    );
    assert.deepEqual(out.artifacts[0].rows, [
        [1, "Giannis Antetokounmpo", "MIA", 540, 19, 28.4],
        [2, "Jalen Brunson", "NYK", 544, 21, 25.9]
    ]);
});

test("explicit total-points answers keep total-point ordering", () => {
    const inputRows = structuredClone(totalOrderedRows);
    const out = validateWithTable(
        "Jalen Brunson is ahead of Giannis Antetokounmpo in total points this season, though Giannis has the higher PPG.",
        inputRows
    );
    assert.deepEqual(out.artifacts[0].rows, inputRows);
});

test("non-positional source ranks stay attached to their rows instead of being renumbered", () => {
    const rows = [
        { ...totalOrderedRows[3], rank: 4 },
        { ...totalOrderedRows[4], rank: 5 }
    ];
    const out = validateWithTable(
        "The scoring leaders slice is ordered by PPG.",
        rows
    );
    assert.deepEqual(out.artifacts[0].rows.map(row => [row.player, row.rank]), [
        ["Giannis Antetokounmpo", 5],
        ["Jalen Brunson", 4]
    ]);
});

test("markdown tables promoted into artifacts receive the same ordering invariant", () => {
    const out = validateAnswerSubmission({
        blocks: [{ text: "Top NBA scorers this season, ordered by points per game.\n\n| Rank | Player | PTS | PPG |\n| --- | --- | ---: | ---: |\n| 1 | Jalen Brunson | 544 | 25.9 |\n| 2 | Giannis Antetokounmpo | 540 | 28.4 |" }]
    }, () => undefined);
    assert.equal(out.artifacts.length, 1);
    assert.deepEqual(out.artifacts[0].rows.map(row => row.player), ["Giannis Antetokounmpo", "Jalen Brunson"]);
});

test("prop: seeded total-sorted scoring boards always emit descending rate order", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
        const count = 3 + (seed % 4);
        const rateKey = ["ppg", "points_per_game", "PTS_PER_GAME"][seed % 3];
        const propColumns = [
            { key: "rank", label: "Rank", numeric: true },
            { key: "player", label: "Player" },
            { key: "pts", label: "PTS", numeric: true },
            { key: rateKey, label: seed % 2 ? "Points per game" : "PPG", numeric: true }
        ];
        const rows = Array.from({ length: count }, (_, index) => ({
            rank: index + 1,
            player: `Player ${seed}-${index}`,
            pts: 1000 - index * (20 + seed),
            [rateKey]: 20 + index
        }));
        const text = seed % 2
            ? "Top NBA scorers this season."
            : "The scoring leaders are ordered by points per game.";
        const out = validateWithTable(text, rows, propColumns);
        const values = out.artifacts[0].rows.map(row => row[rateKey]);
        assert.deepEqual(values, [...values].sort((a, b) => b - a), `seed ${seed}`);
        assert.deepEqual(out.artifacts[0].rows.map(row => row.rank), Array.from({ length: count }, (_, index) => index + 1));
    }
});

test("tables outside a scoring-headline context keep their submitted order", () => {
    const rows = structuredClone(totalOrderedRows.slice(3));
    const out = validateWithTable(
        "These two players are shown for contract context, not as a scoring ranking.",
        rows,
        columns,
        "Contract comparison"
    );
    assert.deepEqual(out.artifacts[0].rows, rows);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { artifactRejectionReason, createSubmitAnswerTool } from "../dist/submit-tool.js";
import { validateAnswerArtifact } from "../dist/artifact-schemas.js";

const DOCUMENTED_KINDS = ["table", "compare", "chart", "histogram", "shot_chart", "scatter", "timeline", "player_card", "team_card", "memo", "trade_verdict", "cap_summary"];

function describedKinds() {
    const tool = createSubmitAnswerTool(() => [], () => {});
    const match = tool.description.match(/Kinds: ([a-z_, ]+)\./);
    assert.ok(match, "submit description must carry a Kinds list");
    return match[1].split(",").map(k => k.trim());
}

test("contract: documented kind list exactly matches the accepted kind set", () => {
    const described = describedKinds();
    assert.deepEqual([...described].sort(), [...DOCUMENTED_KINDS].sort(),
        "drift between submit_answer description and host-accepted kinds — a documented-but-rejected kind is a silent model trap");
});

test("contract: every documented kind passes the rejection guard with a well-formed specimen", () => {
    const specimens = {
        table: { kind: "table", title: "t", columns: [{ key: "a", label: "A" }], rows: [[1]] },
        compare: { kind: "compare", title: "t", aName: "x", bName: "y", rows: [{ label: "l", a: 1, b: 2 }] },
        chart: { kind: "chart", title: "t", series: [{ name: "s", values: [1, 2] }] },
        histogram: { kind: "histogram", title: "t", bins: [{ start: 0, end: 1, count: 2 }, { start: 1, end: 2, count: null }] },
        shot_chart: { kind: "shot_chart", title: "t", zones: [{ x: 0, y: 0, att: 10, pct: 0.5 }] },
        scatter: { kind: "scatter", title: "t", xLabel: "x", yLabel: "y", points: [{ label: "p", x: 1, y: 2 }] },
        timeline: { kind: "timeline", title: "t", events: [{ date: "2022-11-13", label: "Joel Embiid", value: 59, valueLabel: "59 pts · 7 blk" }] },
        player_card: { kind: "player_card", title: "t", ref: "r1", row: 0, metrics: [{ column: "pts", label: "PTS" }] },
        team_card: { kind: "team_card", title: "t", ref: "r1", row: 0, metrics: [{ column: "pts", label: "PTS" }] },
        memo: { kind: "memo", title: "t", sections: [{ heading: "h", body: "b" }] },
        trade_verdict: { kind: "trade_verdict", title: "t", ref: "r1" },
        cap_summary: { kind: "cap_summary", title: "t", ref: "r1" },
    };
    for (const kind of DOCUMENTED_KINDS) {
        assert.ok(specimens[kind], `specimen missing for ${kind}`);
        assert.equal(artifactRejectionReason(specimens[kind]), null,
            `well-formed ${kind} must not be rejected by the guard`);
    }
});

test("contract: unknown kinds are rejected with a named reason", () => {
    assert.match(artifactRejectionReason({ kind: "pie_chart", title: "t" }), /unknown artifact kind/);
    assert.match(artifactRejectionReason({ title: "t" }), /no kind/);
});

test("contract: schema-bearing kinds reject extra keys (additionalProperties false)", () => {
    assert.throws(() => validateAnswerArtifact({
        kind: "table", title: "t",
        columns: [{ key: "a", label: "A" }], rows: [[1]],
        evil_extra: 1
    }, 0), /Invalid table artifact/);
});

test("contract: table rows must align to column count", () => {
    assert.throws(() => validateAnswerArtifact({
        kind: "table", title: "t",
        columns: [{ key: "a", label: "A" }, { key: "b", label: "B" }],
        rows: [[1]]
    }, 0));
});

test("contract: chart rejects all-null series", () => {
    assert.throws(() => validateAnswerArtifact({
        kind: "chart", title: "t",
        series: [{ name: "s", values: [null, null] }]
    }, 0));
});

test("contract: histogram validates contiguous equal-width bins and keeps null counts missing", () => {
    const out = validateAnswerArtifact({
        kind: "histogram", title: "t",
        bins: [
            { start: 2, end: 3, count: null },
            { start: 0, end: 1, count: 4 },
            { start: 1, end: 2, count: 7 },
        ]
    }, 0);
    assert.deepEqual(out.bins.map((bin) => bin.start), [0, 1, 2]);
    assert.equal(out.bins[2].count, null);
    assert.throws(() => validateAnswerArtifact({
        kind: "histogram", title: "t",
        bins: [{ start: 0, end: 1, count: 4 }, { start: 1, end: 2.5, count: 7 }]
    }, 0), /equal width/);
    assert.throws(() => validateAnswerArtifact({
        kind: "histogram", title: "t",
        bins: [{ start: 0, end: 1, count: 4 }, { start: 2, end: 3, count: 7 }]
    }, 0), /contiguous/);
    assert.throws(() => validateAnswerArtifact({
        kind: "histogram", title: "t",
        bins: [{ start: 0, end: 1, count: null }, { start: 1, end: 2, count: null }]
    }, 0), /nothing would render/);
    assert.throws(() => validateAnswerArtifact({
        kind: "histogram", title: "t",
        bins: [{ start: 0, end: 1, count: 1.5 }, { start: 1, end: 2, count: 2 }]
    }, 0), /must be integer/);
});

test("contract: shot_chart normalizes fractional percentages", () => {
    const out = validateAnswerArtifact({
        kind: "shot_chart", title: "t",
        zones: [{ x: 0, y: 0, att: 10, pct: 0.45 }]
    }, 0);
    assert.ok(Array.isArray(out.zones));
});

test("contract: memo without any heading+body section is rejected", () => {
    assert.match(artifactRejectionReason({ kind: "memo", title: "t", sections: [] }), /no sections/);
    assert.match(artifactRejectionReason({ kind: "memo", title: "t", sections: [{ heading: "", body: "" }] }), /no sections/);
});

test("contract: kind casing is exact — capitalized variants are unknown", () => {
    assert.match(artifactRejectionReason({ kind: "Table", title: "t", rows: [] }), /unknown artifact kind/);
    assert.match(artifactRejectionReason({ kind: "TRADE_VERDICT", title: "t" }), /unknown artifact kind/);
});

test("contract: timeline events sort chronologically and require metric annotation", () => {
    const out = validateAnswerArtifact({
        kind: "timeline", title: "t",
        events: [
            { date: "2024-01-26", label: "B", valueLabel: "41 pts · 6 blk" },
            { date: "2022-11-13", label: "A", value: 59, valueLabel: "59 pts · 7 blk" },
        ]
    }, 0);
    assert.deepEqual(out.events.map((event) => event.label), ["A", "B"]);
    assert.throws(() => validateAnswerArtifact({
        kind: "timeline", title: "t",
        events: [{ date: "2022-11-13", label: "A" }]
    }, 0), /metric annotation/);
    assert.throws(() => validateAnswerArtifact({
        kind: "timeline", title: "t",
        events: [{ date: "2022-02-30", label: "A", value: 1 }]
    }, 0), /real ISO calendar date/);
});

import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { compactAgedToolResults, compactedResultText } from "../dist/context-compaction.js";
import { validateAnswerArtifact } from "../dist/artifact-schemas.js";

const textBlock = (text) => ({ type: "text", text });
const toolNameArb = fc.constantFrom("sql_exec", "run_python", "get_player_season", "load_skill", "warehouse_schema", "submit_answer", "web_search");
const bigTextArb = fc.string({ minLength: 1200, maxLength: 6000 });
const smallTextArb = fc.string({ maxLength: 400 });

function toolResult(toolName, text) {
    return { role: "toolResult", toolCallId: "id-" + toolName + "-" + text.length, toolName, content: [textBlock(text)], isError: false, timestamp: 1 };
}
const userMsg = (text) => ({ role: "user", content: [textBlock(text)] });
const asstMsg = (text) => ({ role: "assistant", content: [textBlock(text)] });

const transcriptArb = fc.array(
    fc.oneof(
        fc.tuple(toolNameArb, bigTextArb).map(([t, x]) => toolResult(t, x)),
        fc.tuple(toolNameArb, smallTextArb).map(([t, x]) => toolResult(t, x)),
        smallTextArb.map(userMsg),
        smallTextArb.map(asstMsg),
    ),
    { minLength: 1, maxLength: 14 },
);

test("prop: compaction preserves message count, order and roles", () => {
    fc.assert(fc.property(transcriptArb, (msgs) => {
        const out = compactAgedToolResults(msgs);
        assert.equal(out.length, msgs.length);
        for (let i = 0; i < msgs.length; i++)
            assert.equal(out[i].role, msgs[i].role);
    }), { numRuns: 60 });
});

test("prop: compaction never touches non-toolResult messages", () => {
    fc.assert(fc.property(transcriptArb, (msgs) => {
        const out = compactAgedToolResults(msgs);
        for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].role !== "toolResult")
                assert.deepEqual(out[i], msgs[i]);
        }
    }), { numRuns: 60 });
});

test("prop: the most recent tool results always stay verbatim", () => {
    fc.assert(fc.property(transcriptArb, fc.integer({ min: 1, max: 5 }), (msgs, keep) => {
        const out = compactAgedToolResults(msgs, { keepRecentResults: keep });
        const resultIdx = msgs.map((m, i) => m.role === "toolResult" ? i : -1).filter(i => i >= 0);
        for (const i of resultIdx.slice(-keep))
            assert.deepEqual(out[i], msgs[i]);
    }), { numRuns: 60 });
});

test("prop: compacted output never exceeds original text length and never fabricates content", () => {
    fc.assert(fc.property(transcriptArb, (msgs) => {
        const out = compactAgedToolResults(msgs);
        for (let i = 0; i < msgs.length; i++) {
            const orig = (msgs[i].content ?? []).map(b => b.text ?? "").join("");
            const compact = (out[i].content ?? []).map(b => b.text ?? "").join("");
            assert.ok(compact.length <= Math.max(orig.length, 400), `compacted text grew: ${orig.length} -> ${compact.length}`);
            if (compact !== orig) {
                assert.ok(compact.startsWith("[compacted tool result"));
                assert.ok(orig.includes(compact.split("head: ")[1] ?? ""), "head content must be a substring of the original");
            }
        }
    }), { numRuns: 60 });
});

test("prop: compaction is idempotent", () => {
    fc.assert(fc.property(transcriptArb, (msgs) => {
        const once = compactAgedToolResults(msgs);
        const twice = compactAgedToolResults(once);
        assert.deepEqual(twice.map(m => (m.content ?? []).map(b => b.text ?? "").join("")),
            once.map(m => (m.content ?? []).map(b => b.text ?? "").join("")));
    }), { numRuns: 60 });
});

test("prop: never-compact tools keep verbatim results no matter how old or large", () => {
    fc.assert(fc.property(bigTextArb, (text) => {
        const msgs = [
            toolResult("submit_answer", text),
            toolResult("load_skill", text),
            toolResult("sql_exec", text),
            toolResult("sql_exec", text),
            toolResult("sql_exec", text),
            toolResult("sql_exec", text),
        ];
        const out = compactAgedToolResults(msgs, { keepRecentResults: 1 });
        assert.equal(out[0].content[0].text, text);
        assert.equal(out[1].content[0].text, text);
    }), { numRuns: 20 });
});

test("prop: compactedResultText carries the original length and a real head substring", () => {
    fc.assert(fc.property(toolNameArb, fc.string({ minLength: 300, maxLength: 4000 }), fc.integer({ min: 10, max: 300 }), (tool, text, head) => {
        const out = compactedResultText(tool, text, head);
        assert.ok(out.includes(`"original_chars":${text.length}`));
        const headPart = out.split("head: ").slice(1).join("head: ");
        assert.equal(headPart, text.slice(0, head));
    }), { numRuns: 60 });
});

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
    };
}

function validChart(rand) {
    const n = 1 + Math.floor(rand() * 6);
    const xLabels = rand() < 0.5 ? Array.from({ length: n }, (_, i) => "x" + i) : undefined;
    const seriesCount = 1 + Math.floor(rand() * 2);
    const series = Array.from({ length: seriesCount }, (_, s) => ({
        name: "s" + s,
        values: Array.from({ length: n }, () => rand() < 0.2 ? null : Math.round(rand() * 1000) / 10),
    }));
    if (series.every(s => s.values.every(v => v === null)))
        series[0].values[0] = 1;
    return { kind: "chart", title: "C", series, ...(xLabels ? { xLabels } : {}) };
}

function validShotChart(rand) {
    const zones = Array.from({ length: 1 + Math.floor(rand() * 8) }, () => ({
        x: Math.round(rand() * 500) / 10 - 25,
        y: Math.round(rand() * 470) / 10,
        att: 1 + Math.floor(rand() * 100),
        pct: Math.round(rand() * 1000) / 10,
    }));
    return { kind: "shot_chart", title: "S", zones };
}

function validScatter(rand) {
    const points = Array.from({ length: 2 + Math.floor(rand() * 10) }, (_, i) => ({
        label: "p" + i,
        x: Math.round(rand() * 1000) / 10,
        y: Math.round(rand() * 1000) / 10,
    }));
    return { kind: "scatter", title: "Sc", xLabel: "x axis", yLabel: "y axis", points };
}

test("prop: well-formed chart artifacts across all series shapes never throw", () => {
    for (let seed = 1; seed <= 40; seed++) {
        const artifact = validChart(rng(seed));
        const out = validateAnswerArtifact(artifact, 0);
        assert.equal(out.kind, "chart");
    }
});

test("prop: well-formed shot_chart and scatter artifacts never throw", () => {
    for (let seed = 41; seed <= 80; seed++) {
        const rand = rng(seed);
        for (const artifact of [validShotChart(rand), validScatter(rand)]) {
            const out = validateAnswerArtifact(artifact, 0);
            assert.equal(out.kind, artifact.kind);
        }
    }
});

test("prop: chart xLabels/series length mismatch always throws, alignment never throws", () => {
    for (let seed = 81; seed <= 110; seed++) {
        const rand = rng(seed);
        const artifact = validChart(rand);
        if (!artifact.xLabels) artifact.xLabels = artifact.series[0].values.map((_, i) => "x" + i);
        const n = artifact.xLabels.length;
        artifact.series.push({ name: "bad", values: Array.from({ length: n + 1 }, () => 1) });
        assert.throws(() => validateAnswerArtifact(artifact, 0), /xLabels/);
    }
});

test("prop: shot_chart fraction pct normalization rescales into (0, 100] and is idempotent", () => {
    for (let seed = 111; seed <= 140; seed++) {
        const rand = rng(seed);
        const zones = Array.from({ length: 3 }, () => ({
            x: 0, y: 0, att: 10,
            pct: 0.01 + rand() * 0.98,
        }));
        const artifact = { kind: "shot_chart", title: "S", zones };
        const once = validateAnswerArtifact(structuredClone(artifact), 0);
        for (const z of once.zones) {
            assert.ok(z.pct > 1, `fraction pct ${z.pct} not rescaled`);
            assert.ok(z.pct <= 100);
        }
        const twice = validateAnswerArtifact(structuredClone(once), 0);
        assert.deepEqual(twice.zones.map(z => z.pct), once.zones.map(z => z.pct));
    }
});

test("prop: scatter missing labels or non-finite coords always throw", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
        const artifact = { kind: "scatter", title: "S", xLabel: "x", yLabel: "y", points: [{ label: "p", x: bad, y: 1 }] };
        assert.throws(() => validateAnswerArtifact(artifact, 0), /Invalid scatter artifact/);
    }
});

function validTimeline(rand) {
    const count = 1 + Math.floor(rand() * 8);
    const events = Array.from({ length: count }, (_, i) => {
        const time = Date.UTC(2020, Math.floor(rand() * 12), 1 + Math.floor(rand() * 28));
        return {
            date: new Date(time).toISOString().slice(0, 10),
            label: "p" + i,
            value: Math.round(rand() * 1000) / 10,
        };
    });
    return { kind: "timeline", title: "T", events };
}

test("prop: well-formed timeline artifacts sort chronologically and never throw", () => {
    for (let seed = 141; seed <= 180; seed++) {
        const artifact = validTimeline(rng(seed));
        const out = validateAnswerArtifact(artifact, 0);
        assert.equal(out.kind, "timeline");
        const dates = out.events.map((event) => event.date);
        assert.deepEqual(dates, [...dates].sort());
    }
});

test("prop: timeline events without metric annotation always throw", () => {
    for (let seed = 181; seed <= 200; seed++) {
        const artifact = validTimeline(rng(seed));
        for (const event of artifact.events) delete event.value;
        assert.throws(() => validateAnswerArtifact(artifact, 0), /metric annotation/);
    }
});

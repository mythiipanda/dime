import test from "node:test";
import assert from "node:assert/strict";
import { phantomArtifactNarrations, auditAnswerNumbers } from "../dist/verify-answer.js";

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
    };
}

const KINDS = ["table", "scatter", "chart", "compare", "memo"];
const WORDS = ["the", "analysis", "shows", "net", "rating", "points", "per", "possession", "team", "player", "season", "share", "rebounds", "assists", "pace", "league", "average", "report", "summary", "evidence"];

function proseWithoutNarration(rand, sentences) {
    const out = [];
    for (let i = 0; i < sentences; i++) {
        const n = 4 + Math.floor(rand() * 8);
        const words = [];
        for (let j = 0; j < n; j++)
            words.push(WORDS[Math.floor(rand() * WORDS.length)]);
        out.push(words.join(" ") + " with value " + Math.round(rand() * 1000) / 10 + ".");
    }
    return out.join("\n");
}

test("prop: prose without artifact narration never flags, any payload", () => {
    for (let seed = 1; seed <= 60; seed++) {
        const rand = rng(seed);
        const text = proseWithoutNarration(rand, 2 + Math.floor(rand() * 5));
        const artifacts = rand() < 0.5 ? [] : [{ kind: KINDS[Math.floor(rand() * KINDS.length)], title: "t" }];
        assert.deepEqual(phantomArtifactNarrations(text, artifacts), [], `seed ${seed} text: ${text.slice(0, 120)}`);
    }
});

test("prop: narrated kind present in payload never flags", () => {
    for (let seed = 101; seed <= 160; seed++) {
        const rand = rng(seed);
        const kind = KINDS[Math.floor(rand() * KINDS.length)];
        const shape = rand();
        let text;
        if (shape < 0.4)
            text = `**${kind[0].toUpperCase() + kind.slice(1)} Artifact (kind: ${kind})** — columns follow`;
        else if (shape < 0.8)
            text = `See the ${kind} Artifact for the full breakdown.`;
        else
            text = `the ${kind} below shows the split`;
        const emitted = rand() < 0.5
            ? [{ kind, title: "t" }]
            : [];
        const finalText = emitted.length === 0 ? text + `\n\`\`\`json\n{"kind": "${kind}", "title": "x"}\n\`\`\`` : text;
        assert.deepEqual(phantomArtifactNarrations(finalText, emitted), [], `seed ${seed} kind ${kind}`);
    }
});

test("prop: narrated kind absent from payload always flags exactly that kind", () => {
    for (let seed = 201; seed <= 260; seed++) {
        const rand = rng(seed);
        const kind = KINDS[Math.floor(rand() * KINDS.length)];
        const other = KINDS.filter(k => k !== kind && k !== "chart")[Math.floor(rand() * (KINDS.length - 2))];
        const text = `**${kind[0].toUpperCase() + kind.slice(1)} Artifact** — as described`;
        const artifacts = rand() < 0.5 ? [] : [{ kind: other, title: "t" }];
        const flags = phantomArtifactNarrations(text, artifacts);
        assert.ok(flags.includes(kind), `seed ${seed} expected ${kind} flagged, got ${flags}`);
    }
});

test("prop: inline spec with quoted kind counts as emission and suppresses the flag", () => {
    for (const kind of KINDS) {
        const text = `**${kind} Artifact** — the breakdown\n\n\`\`\`json\n{\n  "kind": "${kind}",\n  "title": "real spec"\n}\n\`\`\``;
        assert.deepEqual(phantomArtifactNarrations(text, []), [], `${kind} inline spec should satisfy`);
    }
});

test("prop: determinism — same input always yields identical output", () => {
    for (let seed = 301; seed <= 330; seed++) {
        const rand = rng(seed);
        const kind = KINDS[Math.floor(rand() * KINDS.length)];
        const text = proseWithoutNarration(rand, 3) + `\n**${kind} Artifact** here`;
        const a = phantomArtifactNarrations(text, []);
        const b = phantomArtifactNarrations(text, []);
        assert.deepEqual(a, b);
    }
});

test("prop: chart narration is satisfied by line/bar/area/pie inline spec kinds", () => {
    for (const spec of ["line", "bar", "area", "pie"]) {
        const text = `the chart below tracks the trend\n{"kind": "${spec}", "title": "t"}`;
        assert.deepEqual(phantomArtifactNarrations(text, []), [], `${spec} should satisfy chart narration`);
    }
});

test("audit integration: phantom narration surfaces in NumericAudit and empty when absent", () => {
    const phantomInput = {
        blocks: [{ text: "**Table Artifact** — columns: player, value\nThe mean was 4.2 across the cohort of 30 players." }],
        artifacts: [],
    };
    const flagged = auditAnswerNumbers(phantomInput, [], "make a table of results");
    assert.ok((flagged.phantom_artifact_narrations ?? []).includes("table"), "audit should surface phantom table");
    const cleanInput = {
        blocks: [{ text: "The mean was 4.2 across the cohort of 30 players." }],
        artifacts: [{ kind: "table", title: "t", columns: [{ key: "v", label: "V", numeric: true }], rows: [{ v: 4.2 }] }],
    };
    const clean = auditAnswerNumbers(cleanInput, [], "make a table of results");
    assert.deepEqual(clean.phantom_artifact_narrations ?? [], []);
});

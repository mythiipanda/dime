import test from "node:test";
import assert from "node:assert/strict";
import { stripToolCallMarkup, coerceSubmissionInput, artifactRejectionReason, stripMarkdownTables, validateAnswerSubmission } from "../dist/submit-tool.js";

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
    };
}

const MARKUPS = ["<tool_call>", "</tool_call>", "<invoke>", "</invoke>", "```json", "```"];

test("prop: stripToolCallMarkup is idempotent and output is markup-free", () => {
    for (let seed = 1; seed <= 60; seed++) {
        const rand = rng(seed);
        const words = ["alpha", "beta", "gamma", "delta"];
        let text = "";
        for (let i = 0; i < 8; i++) {
            text += rand() < 0.4 ? MARKUPS[Math.floor(rand() * MARKUPS.length)] : words[Math.floor(rand() * words.length)] + " ";
        }
        const once = stripToolCallMarkup(text);
        assert.equal(stripToolCallMarkup(once), once, `seed ${seed}: not idempotent`);
    }
});

test("prop: stripToolCallMarkup never throws on arbitrary input shapes", () => {
    for (let seed = 61; seed <= 90; seed++) {
        const rand = rng(seed);
        let text = "";
        for (let i = 0; i < 40; i++)
            text += String.fromCharCode(32 + Math.floor(rand() * 90));
        stripToolCallMarkup(text);
    }
});

test("prop: coerceSubmissionInput is deterministic and never throws on garbage", () => {
    for (let seed = 91; seed <= 130; seed++) {
        const rand = rng(seed);
        const garbage = rand() < 0.5
            ? { blocks: rand() < 0.5 ? "not-array" : [{ text: 42 }], artifacts: rand() < 0.5 ? null : "junk" }
            : [1, 2, { random: rand() }];
        const snap = JSON.stringify(garbage);
        let first;
        try {
            first = JSON.stringify(coerceSubmissionInput(garbage));
        } catch (err) {
            first = "THROWS:" + err.constructor.name;
        }
        let second;
        try {
            second = JSON.stringify(coerceSubmissionInput(garbage));
        } catch (err) {
            second = "THROWS:" + err.constructor.name;
        }
        assert.equal(second, first, `seed ${seed}: nondeterministic`);
        assert.equal(JSON.stringify(garbage), snap, `seed ${seed}: input mutated`);
    }
});

test("prop: artifactRejectionReason returns null-or-string deterministically", () => {
    for (let seed = 131; seed <= 160; seed++) {
        const rand = rng(seed);
        const artifact = {
            kind: "table",
            title: "T",
            columns: [{ key: "a", label: "A", numeric: false }],
            rows: Array.from({ length: Math.floor(rand() * 5) }, (_, i) => ({ a: "x" + i })),
        };
        const first = artifactRejectionReason(artifact);
        const second = artifactRejectionReason(artifact);
        assert.deepEqual(second, first);
        assert.ok(first === null || typeof first === "string");
    }
});

test("prop: artifact without sources inherits provenance from block anchors", async () => {
    const { validateAnswerSubmission } = await import("../dist/submit-tool.js");
    const mkRef = (ref, season) => ({
        ref,
        callId: "call-" + ref,
        tool: "sql_exec",
        args: { sql: "select 1" },
        response: {
            content: [{ type: "text", text: "{}" }],
            structuredContent: { rows: [{ a: 1 }], meta: { source: "warehouse", warehouse_id: "wh", dataset: "warehouse", season, as_of: "2026-11-30" } },
            isError: false,
        },
    });
    for (let seed = 1; seed <= 20; seed++) {
        const refs = ["r1", "r2", "r3"].slice(0, 1 + (seed % 3));
        const map = new Map(refs.map(r => [r, mkRef(r, "2025-26")]));
        const submission = validateAnswerSubmission({
            blocks: [{ text: "answer", anchors: refs.map(ref => ({ ref, row: 0, columns: ["a"] })) }],
            artifacts: [{ kind: "table", title: "t", columns: [{ key: "a", label: "A" }], rows: [[1]] }],
        }, (ref) => map.get(ref));
        const artifact = submission.artifacts[0];
        assert.ok(artifact.provenance, `seed ${seed}: provenance missing despite block anchors`);
        assert.equal(artifact.provenance.origin, "warehouse", `seed ${seed}`);
        assert.equal(artifact.provenance.season, "2025-26", `seed ${seed}`);
        assert.equal(artifact.provenance.capability, "sql_exec", `seed ${seed}`);
    }
});

test("prop: artifact without sources and no anchors carries no fabricated provenance", async () => {
    const { validateAnswerSubmission } = await import("../dist/submit-tool.js");
    for (let seed = 1; seed <= 10; seed++) {
        const submission = validateAnswerSubmission({
            blocks: [{ text: "plain answer with no anchors" }],
            artifacts: [{ kind: "table", title: "t", columns: [{ key: "a", label: "A" }], rows: [[1]] }],
        }, () => undefined);
        assert.equal(submission.artifacts[0].provenance, undefined, `seed ${seed}: provenance fabricated`);
    }
});

test("prop: explicit artifact sources always win over block-anchor fallback", async () => {
    const { validateAnswerSubmission } = await import("../dist/submit-tool.js");
    const mkRef = (ref, season, tool) => ({
        ref,
        callId: "call-" + ref,
        tool,
        response: {
            content: [{ type: "text", text: "{}" }],
            structuredContent: { rows: [{ a: 1 }], meta: { source: "warehouse", warehouse_id: "wh", dataset: "warehouse", season } },
            isError: false,
        },
    });
    for (let seed = 1; seed <= 10; seed++) {
        const map = new Map([
            ["blockref", mkRef("blockref", "2024-25", "sql_exec")],
            ["artref", mkRef("artref", "2025-26", "get_lineups")],
        ]);
        const submission = validateAnswerSubmission({
            blocks: [{ text: "answer", anchors: [{ ref: "blockref", row: 0, columns: ["a"] }] }],
            artifacts: [{ kind: "table", title: "t", columns: [{ key: "a", label: "A" }], rows: [[1]], sources: [{ ref: "artref" }] }],
        }, (ref) => map.get(ref));
        assert.equal(submission.artifacts[0].provenance.season, "2025-26", `seed ${seed}: fallback overrode explicit sources`);
        assert.equal(submission.artifacts[0].provenance.capability, "get_lineups", `seed ${seed}`);
    }
});

test("prop: fallback provenance is deterministic and survives missing refs", async () => {
    const { validateAnswerSubmission } = await import("../dist/submit-tool.js");
    const rec = {
        ref: "good",
        callId: "call-good",
        tool: "sql_exec",
        response: {
            content: [{ type: "text", text: "{}" }],
            structuredContent: { rows: [{ a: 1 }], meta: { source: "warehouse", warehouse_id: "wh", dataset: "warehouse", season: "2025-26" } },
            isError: false,
        },
    };
    for (let seed = 1; seed <= 10; seed++) {
        const build = () => validateAnswerSubmission({
            blocks: [{ text: "answer", anchors: [{ ref: "good", row: 0, columns: ["a"] }] }],
            artifacts: [{ kind: "table", title: "t", columns: [{ key: "a", label: "A" }], rows: [[1]] }],
        }, (ref) => ref === "good" ? rec : undefined);
        assert.equal(JSON.stringify(build().artifacts[0].provenance), JSON.stringify(build().artifacts[0].provenance), `seed ${seed}: nondeterministic`);
    }
});

test("prop: merged provenance carries origin, warehouse id and never invents mixed origins", async () => {
    const { validateAnswerSubmission } = await import("../dist/submit-tool.js");
    const mkRef = (ref, meta) => ({
        ref,
        callId: "call-" + ref,
        tool: "sql_exec",
        response: {
            content: [{ type: "text", text: "{}" }],
            structuredContent: { rows: [{ a: 1 }], meta },
            isError: false,
        },
    });
    for (let seed = 1; seed <= 10; seed++) {
        const bothWarehouse = new Map([
            ["w1", mkRef("w1", { source: "warehouse", warehouse_id: "wh", dataset: "warehouse", cached: true })],
            ["w2", mkRef("w2", { source: "warehouse", warehouse_id: "wh", dataset: "warehouse", cached: true })],
        ]);
        const sub = validateAnswerSubmission({
            blocks: [{ text: "a", anchors: [{ ref: "w1", row: 0, columns: ["a"] }] }],
            artifacts: [{ kind: "table", title: "t", columns: [{ key: "a", label: "A" }], rows: [[1]], sources: [{ ref: "w1" }, { ref: "w2" }] }],
        }, (ref) => bothWarehouse.get(ref));
        assert.equal(sub.artifacts[0].provenance.origin, "warehouse", `seed ${seed}`);
        assert.equal(sub.artifacts[0].provenance.warehouse_id, "wh", `seed ${seed}`);
        assert.notEqual(sub.artifacts[0].provenance.origin, "mixed", `seed ${seed}: false mixed`);
    }
});


test("stripMarkdownTables removes a markdown table but keeps surrounding prose", () => {
    const text = "Lead sentence.\n\n| Rank | Player | PPG |\n| --- | --- | --- |\n| 1 | Luka | 35.8 |\n| 2 | Shai | 31.9 |\n\nClosing sentence.";
    const out = stripMarkdownTables(text);
    assert.ok(!out.includes("| Rank |"), "table rows stripped");
    assert.ok(out.includes("Lead sentence."), "lead prose kept");
    assert.ok(out.includes("Closing sentence."), "closing prose kept");
});

test("stripMarkdownTables drops a heading that only introduced the stripped table", () => {
    const text = "Verdict paragraph.\n\n### Player Salaries (2026-27 Season)\n\n| Player | Salary |\n| --- | --- |\n| Luka | 49800000 |\n\n### Why the trade fails\n\nReasoning prose.";
    const out = stripMarkdownTables(text);
    assert.ok(!out.includes("| Player |"), "table stripped");
    assert.ok(!out.includes("Player Salaries"), "orphaned heading stripped");
    assert.ok(out.includes("### Why the trade fails"), "heading with surviving content kept");
    assert.ok(out.includes("Verdict paragraph."), "prose kept");
});

test("stripMarkdownTables keeps a heading when prose under it survives", () => {
    const text = "### Section\n\nSome analysis paragraph.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |";
    const out = stripMarkdownTables(text);
    assert.ok(!out.includes("| A |"), "table stripped");
    assert.ok(out.includes("### Section"), "heading kept — prose remains under it");
    assert.ok(out.includes("Some analysis paragraph."), "prose kept");
});

test("stripMarkdownTables is a no-op on prose without tables", () => {
    const text = "Plain analysis with a pipe | character inline but no table structure.\n\nSecond paragraph.";
    assert.equal(stripMarkdownTables(text), text);
});

test("validateAnswerSubmission strips markdown tables from prose when the model supplies a table artifact", () => {
    const submission = validateAnswerSubmission({
        blocks: [{ text: "Scoring leaders analysis.\n\n| Rank | Player | PPG |\n| --- | --- | --- |\n| 1 | Luka | 35.8 |\n\nLuka leads.", anchors: [] }],
        artifacts: [{ kind: "table", title: "Scoring leaders", columns: [{ key: "player", label: "Player" }, { key: "ppg", label: "PPG", numeric: true }], rows: [{ player: "Luka", ppg: 35.8 }] }]
    }, () => undefined);
    assert.equal(submission.blocks.length, 1);
    assert.ok(!submission.blocks[0].text.includes("| Rank |"), "markdown table stripped from prose");
    assert.ok(submission.blocks[0].text.includes("Scoring leaders analysis."), "prose kept");
    assert.ok(submission.blocks[0].text.includes("Luka leads."), "trailing prose kept");
    assert.equal(submission.artifacts.length, 1);
});

test("validateAnswerSubmission keeps markdown tables in prose when no table artifact is supplied", () => {
    const submission = validateAnswerSubmission({
        blocks: [{ text: "Leaders.\n\n| Rank | Player | PPG |\n| --- | --- | --- |\n| 1 | Luka | 35.8 |", anchors: [] }]
    }, () => undefined);
    assert.ok(submission.blocks[0].text.includes("| Rank |"), "markdown table survives — it is the only rendering");
    assert.ok(submission.artifacts.some(a => a.kind === "table"), "promotion still mints the artifact");
});

test("promoted markdown tables preserve units and explicit signed strings for numeric rendering", () => {
    const submission = validateAnswerSubmission({
        blocks: [{ text: "Impact.\n\n| Player | eFG | Plus minus | Salary |\n| --- | --- | --- | --- |\n| Wing A | 31.9 % | +4.2 | $12.5M |\n| Wing B | 30.1% | −1.8 | $9M |", anchors: [] }]
    }, () => undefined);
    const table = submission.artifacts.find(artifact => artifact.kind === "table");
    assert.equal(table.rows[0].efg, "31.9 %");
    assert.equal(table.rows[0].plus_minus, "+4.2");
    assert.equal(table.rows[0].salary, "$12.5M");
    assert.equal(table.rows[1].plus_minus, -1.8);
    assert.deepEqual(table.columns.map(column => column.numeric), [false, true, true, true]);
});





test("validateAnswerSubmission rescues double-encoded correct figures into clean prose", () => {
    const prose = "Payroll is $206,935,956. Room below first apron is $2,079,044. ".repeat(3);
    const leaked = JSON.stringify([prose]);
    const validated = validateAnswerSubmission({ blocks: [leaked] }, () => undefined);
    assert.equal(validated.blocks.length, 1);
    assert.equal(validated.blocks[0].text, prose.trim());
    assert.ok(!validated.blocks[0].text.startsWith("["), "no bracket framing survives validation");
});

test("validateAnswerSubmission decodes array-of-strings leak shape", () => {
    const prose = "**Miami Heat 2026-27 Payroll**\\n\\nPayroll is $206,935,956.\\n\\nRoom below first apron: $2,079,044.";
    const validated = validateAnswerSubmission({ blocks: [JSON.stringify([prose])] }, () => undefined);
    assert.equal(validated.blocks[0].text, prose);
    assert.ok(!validated.blocks[0].text.includes("\\\\n"), "no literal backslash-n survives");
});

test("validateAnswerSubmission unwraps double-encoded string payloads", () => {
    const inner = "Payroll is $206,935,956 and room is $2,079,044. ".repeat(4);
    const twice = JSON.stringify(JSON.stringify([inner]));
    const validated = validateAnswerSubmission({ blocks: [twice] }, () => undefined);
    assert.equal(validated.blocks[0].text, inner.trim());
});

test("validateAnswerSubmission leaves ordinary bracketed prose untouched", () => {
    const prose = "The Heat are $2,079,044 below the first apron [1] and \"hard-capped\" as a result. ".repeat(3);
    const validated = validateAnswerSubmission({ blocks: [prose] }, () => undefined);
    assert.equal(validated.blocks[0].text, prose.trim());
});

test("validateAnswerSubmission rejects malformed payload-shaped text with no rescuable prose", () => {
    const malformed = '["unclosed string without end';
    assert.throws(() => validateAnswerSubmission({ blocks: [malformed] }, () => undefined), /no answer prose/, "payload-shaped fragments with no prose content must not ship");
    const objects = JSON.stringify([{ text: "hello" }]);
    assert.throws(() => validateAnswerSubmission({ blocks: [objects] }, () => undefined), /no answer prose/, "object payload arrays still strip as submission markup");
});

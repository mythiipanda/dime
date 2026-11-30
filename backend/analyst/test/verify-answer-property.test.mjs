import test from "node:test";
import assert from "node:assert/strict";
import { auditAnswerNumbers } from "../dist/verify-answer.js";

function makeSourceRecord(ref, rows, tool = "sql_exec") {
    const result = { rows };
    return {
        ref,
        callId: "call-" + ref,
        tool,
        response: {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
            isError: false,
        },
    };
}

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
    };
}

function genEvidence(rand, nRows) {
    const rows = [];
    for (let i = 0; i < nRows; i++) {
        rows.push({
            player: "Player" + i,
            pts: Math.round(rand() * 350) / 10,
            ts_pct: Math.round(rand() * 1000) / 1000 + 0.4,
            gp: 20 + Math.floor(rand() * 62),
            salary: 1000000 + Math.floor(rand() * 40000000),
        });
    }
    return rows;
}

test("prop: figures taken verbatim from evidence are never flagged unsupported", () => {
    for (let seed = 1; seed <= 40; seed++) {
        const rand = rng(seed);
        const rows = genEvidence(rand, 3 + Math.floor(rand() * 4));
        const sources = [makeSourceRecord("s" + seed, rows)];
        const row = rows[Math.floor(rand() * rows.length)];
        const audit = auditAnswerNumbers(
            { blocks: [{ text: `Player scored ${row.pts} points on ${row.ts_pct} true shooting over ${row.gp} games.` }] },
            sources
        );
        const unsupported = audit.unsupported.map((c) => c.raw);
        assert.ok(!unsupported.includes(String(row.pts)), `seed ${seed}: evidence pts ${row.pts} flagged`);
        assert.ok(!unsupported.includes(String(row.ts_pct)), `seed ${seed}: evidence ts ${row.ts_pct} flagged`);
        assert.ok(!unsupported.includes(String(row.gp)), `seed ${seed}: evidence gp ${row.gp} flagged`);
    }
});

test("prop: invented figures far from all evidence values are always flagged", () => {
    for (let seed = 101; seed <= 140; seed++) {
        const rand = rng(seed);
        const rows = genEvidence(rand, 3);
        const sources = [makeSourceRecord("s" + seed, rows)];
        let invented = Math.round((rand() * 30 + 7000) * 100) / 100;
        const candidates = [];
        for (const key of ["pts", "ts_pct", "gp", "salary"]) {
            const values = rows.map((row) => row[key]);
            const sum = values.reduce((a, b) => a + b, 0);
            candidates.push(...values, sum, sum / values.length, Math.max(...values), Math.min(...values), Math.max(...values) - Math.min(...values));
        }
        const collides = (v) => candidates.some((x) =>
            [1, 100, 1000, 0.01, 0.001].some((k) => Math.abs(x * k - v) / Math.max(Math.abs(v), 1) < 0.03));
        while (collides(invented))
            invented = Math.round((invented * 1.37 + 991) * 100) / 100;
        const audit = auditAnswerNumbers(
            { blocks: [{ text: `The model estimate landed at ${invented} wins above replacement.` }] },
            sources
        );
        const unsupported = audit.unsupported.map((c) => c.raw);
        assert.ok(unsupported.includes(String(invented)), `seed ${seed}: invented ${invented} not flagged`);
    }
});

test("prop: audit is deterministic and never mutates inputs", () => {
    for (let seed = 201; seed <= 220; seed++) {
        const rand = rng(seed);
        const rows = genEvidence(rand, 4);
        const sources = [makeSourceRecord("s" + seed, rows)];
        const input = { blocks: [{ text: `pts ${rows[0].pts} invented 7777.77 gp ${rows[1].gp}` }] };
        const snap = JSON.stringify(input) + "|" + JSON.stringify(sources);
        const first = auditAnswerNumbers(input, sources);
        for (let i = 0; i < 3; i++) {
            const again = auditAnswerNumbers(input, sources);
            assert.deepEqual(again, first);
        }
        assert.equal(JSON.stringify(input) + "|" + JSON.stringify(sources), snap);
    }
});

test("prop: percent-form evidence values back percent claims in prose", () => {
    for (let seed = 301; seed <= 320; seed++) {
        const rand = rng(seed);
        const ts = Math.round((rand() * 0.3 + 0.45) * 1000) / 1000;
        const rows = [{ player: "X", ts_pct: ts, pts: 20.5, gp: 60, salary: 5000000 }];
        const sources = [makeSourceRecord("s" + seed, rows)];
        const pct = Math.round(ts * 1000) / 10;
        const audit = auditAnswerNumbers(
            { blocks: [{ text: `True shooting hit ${pct}% this season.` }] },
            sources
        );
        const unsupported = audit.unsupported.map((c) => c.raw);
        assert.ok(!unsupported.includes(pct + "%"), `seed ${seed}: ${pct}% flagged though evidence ts_pct=${ts}`);
    }
});

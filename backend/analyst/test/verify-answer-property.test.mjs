import test from "node:test";
import assert from "node:assert/strict";
import { auditAnswerNumbers } from "../dist/verify-answer.js";
import fc from "fast-check";
import { numbersClose, resolveMirrorValue, claimSupportedByEntries } from "../dist/verify-numeric.js";
const finiteNum = fc.double({ min: -1e8, max: 1e8, noNaN: true });

test("prop: exact-scale identity always matches for every scale class", () => {
    fc.assert(fc.property(finiteNum, value => {
        for (const raw of [String(value), `${value}%`, `$${value}`])
            assert.equal(claimSupportedByEntries({ values: [value], raw, context: "the figure" }, [{ value }]), true);
    }), { numRuns: 200 });
});

test("prop: numbersClose is symmetric and reflexive", () => {
    fc.assert(fc.property(finiteNum, finiteNum, (a, b) => {
        assert.equal(numbersClose(a, b), numbersClose(b, a));
        assert.equal(numbersClose(a, a), true);
    }), { numRuns: 300 });
});

test("prop: bare-class matching never accepts x1e3 or x1e6 scale-shifted evidence", () => {
    const scaled = fc.double({ min: 1, max: 1e5, noNaN: true });
    fc.assert(fc.property(scaled, fc.constantFrom(1e3, 1e6), (value, shift) => {
        const shifted = value * shift;
        if (numbersClose(value, shifted))
            return;
        assert.equal(claimSupportedByEntries({ values: [value], raw: String(value), context: "the figure" }, [{ value: shifted }]), false,
            `bare ${value} must not match ${shifted}`);
    }), { numRuns: 300 });
});

test("prop: money-class matching accepts the x1e6 suffix shift by construction", () => {
    const dollars = fc.double({ min: 1, max: 200, noNaN: true });
    fc.assert(fc.property(dollars, millions => {
        assert.equal(claimSupportedByEntries({ values: [millions], raw: `$${millions}M`, context: "the figure" }, [{ value: millions * 1e6 }]), true);
    }), { numRuns: 100 });
});

test("prop: percent-class matching accepts the ratio-to-percent conversion", () => {
    const ratio = fc.double({ min: 0.05, max: 0.95, noNaN: true });
    fc.assert(fc.property(ratio, value => {
        assert.equal(claimSupportedByEntries({ values: [value * 100], raw: `${value * 100}%`, context: "the figure" }, [{ value }]), true);
    }), { numRuns: 100 });
});

test("prop: resolveMirrorValue only ever returns verbatim candidates or null", () => {
    const candidates = fc.array(fc.double({ min: 0.01, max: 100, noNaN: true }), { minLength: 1, maxLength: 3 });
    const siblings = fc.array(fc.double({ min: 0.01, max: 100, noNaN: true }), { maxLength: 5 });
    fc.assert(fc.property(candidates, siblings, fc.boolean(), (exact, sibs, pct) => {
        const picked = resolveMirrorValue(exact, sibs, pct);
        if (picked === null)
            return;
        assert.ok(exact.includes(picked), "the mirror never invents a non-verbatim figure");
    }), { numRuns: 300 });
});

test("prop: ratio-scale mirror columns always take the ratio form", () => {
    const ratioSiblings = fc.array(fc.double({ min: 0.3, max: 0.9, noNaN: true }), { minLength: 1, maxLength: 4 });
    fc.assert(fc.property(ratioSiblings, sibs => {
        assert.equal(resolveMirrorValue([63.7, 0.637], sibs, true), 0.637);
    }), { numRuns: 100 });
});

test("prop: cross-metric rejection holds for any points evidence against a rebounds claim", () => {
    const stat = fc.double({ min: 5, max: 45, noNaN: true });
    fc.assert(fc.property(stat, value => {
        const entries = [{ value, key: "pts", rowText: "Luka Doncic" }];
        assert.equal(claimSupportedByEntries({ values: [value], raw: String(value), context: `Luka Doncic grabbed ${value} rebounds` }, entries), false);
        const reboundEntries = [{ value, key: "reb", rowText: "Luka Doncic" }];
        assert.equal(claimSupportedByEntries({ values: [value], raw: String(value), context: `Luka Doncic grabbed ${value} rebounds` }, reboundEntries), true);
    }), { numRuns: 100 });
});

test("prop: scale classification is total over arbitrary tokens and percent-driven", () => {
    fc.assert(fc.property(fc.string({ maxLength: 30 }), raw => {
        const entries = [{ value: 0.5 }];
        const supported = claimSupportedByEntries({ values: [50], raw, context: "the figure" }, entries);
        if (raw.includes("%"))
            assert.equal(supported, true, "percent-bearing tokens convert x100 against ratio evidence");
        else
            assert.equal(supported, false, "bare and money tokens never convert x100");
    }), { numRuns: 300 });
});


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

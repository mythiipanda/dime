import assert from "node:assert/strict";
import { test } from "node:test";
import { composeNarrationBlocks, narrationIsProcessOnly } from "../dist/pi-execution.js";
import { auditSurrenderClaims } from "../dist/verify-answer.js";

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function pick(rand, arr) {
    return arr[Math.floor(rand() * arr.length)];
}

const PROCESS_STARTS = [
    "Now let me compose the final answer with the results.",
    "Next I will run the query to confirm the figures.",
    "Let me check the table once more before submitting.",
    "I will now call submit_answer with the verified rows.",
    "Now I proceed to compile the blocks for submission.",
    "Let me retry the failed query with corrected columns.",
];
const TEAMS = ["OKC", "DEN", "WAS", "BOS", "MIN", "NYK", "LAL", "HOU"];
const METRICS = ["net rating", "defensive rating", "possessions", "minutes", "expected value units", "picks"];
function substantiveSentence(rand) {
    const v1 = (rand() * 40 - 20).toFixed(1);
    const v2 = Math.floor(rand() * 3000 + 200);
    const v3 = (rand() * 30 + 5).toFixed(1);
    return `${pick(rand, TEAMS)} posted a ${v1} ${pick(rand, METRICS)} over ${v2} possessions with ${v3} per-100 across the stretch`;
}
function substantiveText(rand, sentences = 2) {
    const parts = [];
    for (let i = 0; i < sentences; i++)
        parts.push(substantiveSentence(rand) + ".");
    parts.push("The full board confirms the same ordering across every split examined in this run.");
    return parts.join(" ");
}
function processOnlyText(rand) {
    const n = 1 + Math.floor(rand() * 2);
    const parts = [];
    for (let i = 0; i < n; i++)
        parts.push(pick(rand, PROCESS_STARTS));
    return parts.join(" ") + " Let me continue running the remaining steps required to finish the composition pipeline and submit everything now.";
}
const isProcessOnlyOutput = narrationIsProcessOnly;
const SURRENDER_PHRASES = [
    "I was unable to retrieve the lineup data from the warehouse tools",
    "The warehouse appears to have limited coverage for this season",
    "The following sub-questions remain uncovered",
];
function makeEvidenceSource() {
    const rows = [{ team: "OKC", net: 11.5, poss: 3200 }, { team: "DEN", net: 9.1, poss: 2800 }];
    return {
        ref: "r1",
        callId: "call-r1",
        tool: "sql_exec",
        response: { content: [{ type: "text", text: JSON.stringify({ rows }) }], structuredContent: { rows }, isError: false },
    };
}

test("property: process-only texts never survive composition", () => {
    for (let seed = 1; seed <= 200; seed++) {
        const rand = mulberry32(seed);
        const texts = [];
        const n = 2 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++)
            texts.push(rand() < 0.5 ? processOnlyText(rand) : substantiveText(rand));
        const out = composeNarrationBlocks(texts);
        for (const block of out)
            assert.equal(isProcessOnlyOutput(block), false, `seed ${seed}: process-only block survived: ${block.slice(0, 80)}`);
    }
});

test("property: input of only process narration composes to nothing", () => {
    for (let seed = 201; seed <= 260; seed++) {
        const rand = mulberry32(seed);
        const texts = [processOnlyText(rand), processOnlyText(rand)];
        assert.deepEqual(composeNarrationBlocks(texts), [], `seed ${seed}: process-only input produced output`);
    }
});

test("property: chronological order holds and no containment duplicates", () => {
    for (let seed = 301; seed <= 500; seed++) {
        const rand = mulberry32(seed);
        const texts = [];
        const indexOf = new Map();
        const n = 2 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) {
            const t = substantiveText(rand) + ` Marker${i}end.`;
            texts.push(t);
            indexOf.set(t, i);
        }
        const out = composeNarrationBlocks(texts);
        const positions = out.map(block => {
            for (const [t, i] of indexOf)
                if (t.includes(block.slice(0, 60)) || block.includes(t.slice(0, 60)))
                    return i;
            return -1;
        });
        for (let k = 1; k < positions.length; k++)
            assert.ok(positions[k] < positions[k - 1], `seed ${seed}: not chronological (input-index descending): ${positions}`);
        for (let a = 0; a < out.length; a++)
            for (let b = a + 1; b < out.length; b++)
                assert.ok(!out[a].includes(out[b]) && !out[b].includes(out[a]), `seed ${seed}: containment duplicate`);
    }
});

test("property: the 8000-char cap always holds", () => {
    for (let seed = 501; seed <= 620; seed++) {
        const rand = mulberry32(seed);
        const texts = [];
        for (let i = 0; i < 4; i++)
            texts.push((substantiveText(rand, 4) + " ").repeat(1 + Math.floor(rand() * 12)));
        const out = composeNarrationBlocks(texts);
        assert.ok(out.join("").length <= 8000, `seed ${seed}: cap violated at ${out.join("").length}`);
    }
});

test("property: composition is deterministic", () => {
    for (let seed = 701; seed <= 800; seed++) {
        const rand = mulberry32(seed);
        const texts = [];
        const n = 2 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++)
            texts.push(rand() < 0.4 ? processOnlyText(rand) : substantiveText(rand));
        assert.deepEqual(composeNarrationBlocks(texts), composeNarrationBlocks(texts), `seed ${seed}: nondeterministic`);
    }
});

test("property: surrender language survives composition and fires the audit against evidence", () => {
    for (let seed = 901; seed <= 1000; seed++) {
        const rand = mulberry32(seed);
        const surrender = `${pick(rand, SURRENDER_PHRASES)}, so the answer relies on partial figures only. ` + substantiveText(rand);
        const texts = [surrender, substantiveText(rand)];
        const out = composeNarrationBlocks(texts);
        assert.ok(out.length > 0, `seed ${seed}: nothing composed`);
        const submission = { blocks: out.map(text => ({ text, anchors: [] })) };
        const flags = auditSurrenderClaims(submission, [makeEvidenceSource()]);
        const joined = out.join(" ");
        if (joined.match(/unable to retrieve|limited coverage|remain uncovered/))
            assert.ok(flags.length > 0, `seed ${seed}: surrender language in composition evaded the audit`);
    }
});
